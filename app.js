import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

// Proyecto "Track Arboles". La llave publicable es pública por diseño; los datos
// están protegidos por RLS (solo el admin ve las tablas de gastos).
const SUPABASE_URL = 'https://acqmfaakzseuoyvgbefo.supabase.co';
const SUPABASE_KEY = 'sb_publishable_ega_HKrtq6J3uL7N_HiZ_A_EqxopwK9';
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, storageKey: 'zg-auth' } });

const COLS = 'id,fecha,negocio,subcategoria_id,proveedor_rfc,proveedor_nombre,descripcion,subtotal,iva,ieps,total,iva_estimado,tiene_factura,cfdi_uuid,origen,revisar,notas';
const $ = (s) => document.querySelector(s);
const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const fmt = (n) => money.format(Number(n) || 0);
const fmt0 = (n) => money.format(Math.round(Number(n) || 0)).replace(/\.00$/, '');
const today = () => new Date().toLocaleDateString('en-CA');
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (s) => { const v = parseFloat(String(s ?? '').replace(/[$,\s]/g, '')); return isNaN(v) ? null : v; };
const r2 = (n) => Math.round(n * 100) / 100;

const S = { cats: {}, subs: {}, subList: [], provs: {}, provByName: {}, yearRows: null, sheet: null, rSel: null, ingresos: null, isheet: null };

// ---------- utilidades ----------
function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}
const subOf = (id) => S.subs[id];
const catOf = (id) => S.subs[id] && S.cats[S.subs[id].categoria_id];
const icon = (g) => subOf(g.subcategoria_id)?.icono || catOf(g.subcategoria_id)?.icono || '•';
const subName = (id) => subOf(id)?.nombre || 'Sin concepto';
const ivaEst = (total, subId) => { const t = Number(subOf(subId)?.tasa_iva ?? 0.16); return r2(total - total / (1 + t)); };

// ---------- cola sin conexión ----------
const Q_KEY = 'zg-queue';
const queue = () => JSON.parse(localStorage.getItem(Q_KEY) || '[]');
const setQueue = (q) => { localStorage.setItem(Q_KEY, JSON.stringify(q)); showSync(); };
function showSync() {
  const n = queue().length, el = $('#sync');
  el.textContent = `${n} sin enviar`; el.classList.toggle('hidden', n === 0);
}
async function flushQueue() {
  const q = queue(); if (!q.length || !navigator.onLine) return;
  const rest = [];
  for (const row of q) {
    const { error } = await sb.from('gastos').insert(row);
    if (error) rest.push(row);
  }
  setQueue(rest);
  if (rest.length < q.length) { toast(`Se enviaron ${q.length - rest.length} gastos pendientes`); S.yearRows = null; refreshCurrent(); }
}
window.addEventListener('online', flushQueue);

// ---------- auth ----------
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin();
  try { await loadCatalogs(); } catch (e) { return showLogin(e.message); }
  if (!S.subList.length) return showLogin('Esta cuenta no tiene acceso a los gastos.');
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  showSync(); flushQueue(); renderQuick(); renderToday(); initFilters(); initIngresos();
}
function showLogin(msg = '') {
  $('#app').classList.add('hidden'); $('#login').classList.remove('hidden');
  $('#login-error').textContent = msg;
}
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#login-error').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('#login-email').value.trim(), password: $('#login-pass').value });
  if (error) return ($('#login-error').textContent = 'Correo o contraseña incorrectos');
  boot();
});
$('#btn-logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

async function loadCatalogs() {
  const [c, s, p] = await Promise.all([
    sb.from('gasto_categorias').select('*').order('orden'),
    sb.from('gasto_subcategorias').select('*').order('orden'),
    sb.from('gasto_proveedores').select('*'),
  ]);
  for (const r of [c, s, p]) if (r.error) throw r.error;
  S.cats = Object.fromEntries(c.data.map((x) => [x.id, x]));
  S.subs = Object.fromEntries(s.data.map((x) => [x.id, x]));
  S.subList = s.data.slice().sort((a, b) => (S.cats[a.categoria_id].orden - S.cats[b.categoria_id].orden) || (a.orden - b.orden));
  S.provs = Object.fromEntries(p.data.map((x) => [x.rfc, x]));
  S.provByName = Object.fromEntries(p.data.map((x) => [x.nombre.toLowerCase(), x]));
  $('#prov-list').innerHTML = p.data.map((x) => `<option value="${esc(x.nombre)}">`).join('');
  $('#s-sub').innerHTML = '<option value="">— Elige concepto —</option>' + Object.values(S.cats).sort((a, b) => a.orden - b.orden).map((cat) =>
    `<optgroup label="${esc(cat.icono + ' ' + cat.nombre)}">${S.subList.filter((x) => x.categoria_id === cat.id)
      .map((x) => `<option value="${x.id}">${esc(x.nombre)}</option>`).join('')}</optgroup>`).join('');
}

// ---------- pestañas ----------
let currentTab = 'capturar';
const TITLES = { capturar: 'Capturar', gastos: 'Gastos', reportes: 'Reportes', ingresos: 'Ingresos', facturas: 'Facturas' };
document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => {
  currentTab = b.dataset.tab;
  document.querySelectorAll('.tabbar button').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== 'tab-' + currentTab));
  $('#title').textContent = TITLES[currentTab];
  refreshCurrent(); window.scrollTo(0, 0);
}));
function refreshCurrent() {
  if (currentTab === 'capturar') renderToday();
  if (currentTab === 'gastos') renderGastos();
  if (currentTab === 'reportes') renderReportes();
  if (currentTab === 'ingresos') renderIngresos();
}

// ---------- capturar ----------
function renderQuick() {
  $('#quick-grid').innerHTML = S.subList.filter((x) => x.rapido).map((x) =>
    `<button class="tile" data-sub="${x.id}"><b>${x.icono || '•'}</b>${esc(x.nombre)}</button>`).join('');
  $('#picker-list').innerHTML = Object.values(S.cats).sort((a, b) => a.orden - b.orden).map((cat) =>
    `<div class="pick-cat">${esc(cat.icono + ' ' + cat.nombre)}</div><div class="pick-grid">${S.subList
      .filter((x) => x.categoria_id === cat.id).map((x) => `<button data-sub="${x.id}">${x.icono || ''} ${esc(x.nombre)}</button>`).join('')}</div>`).join('');
}
$('#quick-grid').addEventListener('click', (e) => { const b = e.target.closest('[data-sub]'); if (b) openSheet({ subId: +b.dataset.sub }); });
$('#btn-mas').addEventListener('click', () => $('#picker').classList.remove('hidden'));
$('#picker-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sub]'); if (!b) return;
  $('#picker').classList.add('hidden'); openSheet({ subId: +b.dataset.sub });
});
document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', () => el.closest('.sheet').classList.add('hidden')));

async function renderToday() {
  const { data, error } = await sb.from('gastos').select(COLS).eq('fecha', today()).order('creado_en', { ascending: false });
  const pend = queue().filter((r) => r.fecha === today()).map((r) => ({ ...r, _pend: true }));
  $('#today-list').innerHTML = error ? '' : [...pend, ...data].map(rowHtml).join('') || '<div class="row muted">Sin gastos hoy</div>';
}
function rowHtml(g) {
  const badge = g._pend ? '<span class="badge">sin enviar</span>'
    : g.revisar ? '<span class="badge">revisar</span>'
    : g.tiene_factura ? '<span class="badge ok">factura</span>' : '';
  const sub = g.proveedor_nombre || g.descripcion || '';
  return `<div class="row" data-id="${g.id || ''}"><div class="ic">${icon(g)}</div>
    <div class="tx"><div>${esc(subName(g.subcategoria_id))}${badge}</div><small>${esc(sub)}${g.negocio === 'Personal' ? ' · Personal' : ''}</small></div>
    <div class="amt">${fmt(g.total)}<small>IVA ${fmt(g.iva)}</small></div></div>`;
}

// ---------- hoja de captura / edición ----------
function setNegocio(v) { S.sheet.negocio = v; document.querySelectorAll('#s-negocio button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }
$('#s-negocio').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setNegocio(b.dataset.v); });

function openSheet({ subId, gasto }) {
  const g = gasto || {};
  S.sheet = { gasto };
  const sid = gasto ? g.subcategoria_id : subId;
  $('#sheet-title').textContent = gasto ? 'Editar gasto' : subName(sid);
  $('#s-total').value = gasto ? g.total : '';
  $('#s-sub').value = sid ?? '';
  $('#s-fecha').value = g.fecha || today();
  $('#s-prov').value = g.proveedor_nombre || '';
  $('#s-desc').value = g.descripcion || '';
  $('#s-iva').value = gasto && !g.iva_estimado ? g.iva : '';
  $('#s-notas').value = g.notas || '';
  $('#s-recordar').checked = false;
  $('#s-more').open = !!gasto;
  $('#s-factura-info').textContent = g.cfdi_uuid ? `Factura ${g.cfdi_uuid} · RFC ${g.proveedor_rfc || ''}` : '';
  $('#s-revisar').textContent = g.revisar ? '⚠️ ' + g.revisar + ' — al guardar se marca como revisado.' : '';
  $('#s-revisar').classList.toggle('hidden', !g.revisar);
  $('#s-delete').classList.toggle('hidden', !gasto);
  setNegocio(g.negocio || subOf(sid)?.negocio_default || 'Zestori');
  updateIvaInfo();
  $('#sheet').classList.remove('hidden');
  if (!gasto) $('#s-total').focus(); // síncrono para que iOS abra el teclado
}
function updateIvaInfo() {
  const t = num($('#s-total').value) || 0, sid = +$('#s-sub').value, manual = num($('#s-iva').value);
  const fact = S.sheet?.gasto?.cfdi_uuid;
  const iva = manual ?? (fact ? S.sheet.gasto.iva : ivaEst(t, sid));
  $('#s-iva-info').textContent = t ? `Subtotal ${fmt(t - iva)} · IVA ${fmt(iva)}${manual == null && !fact ? ' (estimado)' : ''}` : ' ';
}
['#s-total', '#s-iva'].forEach((s) => $(s).addEventListener('input', updateIvaInfo));
$('#s-sub').addEventListener('change', () => {
  updateIvaInfo();
  const s = subOf(+$('#s-sub').value);
  if (!S.sheet.gasto && s) { $('#sheet-title').textContent = s.nombre; setNegocio(s.negocio_default); }
});
$('#s-prov').addEventListener('change', () => {
  const p = S.provByName[$('#s-prov').value.trim().toLowerCase()];
  if (p && !S.sheet.gasto) {
    if (p.subcategoria_default_id) { $('#s-sub').value = p.subcategoria_default_id; $('#sheet-title').textContent = subName(p.subcategoria_default_id); }
    if (p.negocio_default) setNegocio(p.negocio_default);
    updateIvaInfo();
  }
});

$('#sheet-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const total = num($('#s-total').value);
  if (!total) return toast('Escribe el monto');
  if (!+$('#s-sub').value) return toast('Elige el concepto');
  const g = S.sheet.gasto, sid = +$('#s-sub').value, manual = num($('#s-iva').value);
  const provName = $('#s-prov').value.trim(), prov = S.provByName[provName.toLowerCase()];
  const keepFactIva = g?.cfdi_uuid && manual == null && Number(g.total) === total;
  const iva = manual ?? (keepFactIva ? Number(g.iva) : ivaEst(total, sid));
  const row = {
    fecha: $('#s-fecha').value, negocio: S.sheet.negocio, subcategoria_id: sid,
    proveedor_nombre: provName || null, proveedor_rfc: prov?.rfc ?? g?.proveedor_rfc ?? null,
    descripcion: $('#s-desc').value.trim() || null, notas: $('#s-notas').value.trim() || null,
    total, iva, subtotal: r2(total - iva), iva_estimado: manual == null && !keepFactIva, revisar: null,
  };
  if (!g) Object.assign(row, { origen: 'app', tiene_factura: false });
  $('#sheet').classList.add('hidden');
  if (!g) {
    const { error } = navigator.onLine ? await sb.from('gastos').insert(row) : { error: { offline: true } };
    if (error) { setQueue([...queue(), row]); toast(`Sin conexión: se guardó en el iPhone y se enviará después`, 3000); }
    else toast(`${subOf(sid).icono || ''} ${fmt(total)} guardado`);
  } else {
    const { error } = await sb.from('gastos').update(row).eq('id', g.id);
    if (error) return toast('Error: ' + error.message, 4000);
    toast('Cambios guardados');
  }
  if ($('#s-recordar').checked && row.proveedor_rfc) {
    await sb.from('gasto_proveedores').update({ subcategoria_default_id: sid, negocio_default: row.negocio }).eq('rfc', row.proveedor_rfc);
    S.provs[row.proveedor_rfc] = { ...S.provs[row.proveedor_rfc], subcategoria_default_id: sid, negocio_default: row.negocio };
  }
  S.yearRows = null; refreshCurrent();
});
$('#s-delete').addEventListener('click', async () => {
  const g = S.sheet.gasto;
  if (!confirm(`¿Eliminar ${subName(g.subcategoria_id)} por ${fmt(g.total)}? No se puede deshacer.`)) return;
  const { error } = await sb.from('gastos').delete().eq('id', g.id);
  $('#sheet').classList.add('hidden');
  toast(error ? 'Error: ' + error.message : 'Gasto eliminado');
  S.yearRows = null; refreshCurrent();
});
async function openById(id) {
  const { data } = await sb.from('gastos').select(COLS).eq('id', id).single();
  if (data) openSheet({ gasto: data });
}
['#today-list', '#gastos-list', '#pend-box', '#xml-result', '#i-xml-result'].forEach((s) => $(s).addEventListener('click', (e) => {
  const r = e.target.closest('.row[data-id]'); if (r && r.dataset.id) openById(r.dataset.id);
}));

// ---------- gastos ----------
function initFilters() {
  const now = new Date(), ym = today().slice(0, 7);
  $('#f-mes').value = ym;
  const opts = [`<option value="Y${now.getFullYear()}">Año ${now.getFullYear()}</option>`];
  for (let i = 0; i < 15; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    opts.push(`<option value="M${d.toLocaleDateString('en-CA').slice(0, 7)}">${MESES[d.getMonth()]} ${d.getFullYear()}</option>`);
  }
  opts.push(`<option value="Y${now.getFullYear() - 1}">Año ${now.getFullYear() - 1}</option>`);
  $('#r-periodo').innerHTML = opts.join(''); $('#r-periodo').value = 'M' + ym;
  $('#x-periodo').innerHTML = opts.join(''); $('#x-periodo').value = 'M' + ym;
}
const range = (p) => {
  if (p[0] === 'Y') return [`${p.slice(1)}-01-01`, `${p.slice(1)}-12-31`];
  const [y, m] = p.slice(1).split('-').map(Number);
  return [`${p.slice(1)}-01`, new Date(y, m, 0).toLocaleDateString('en-CA')];
};
$('#f-mes').addEventListener('change', renderGastos);
$('#f-negocio').addEventListener('change', renderGastos);
async function renderGastos() {
  const [a, b] = range('M' + ($('#f-mes').value || today().slice(0, 7)));
  let q = () => { let x = sb.from('gastos').select(COLS).gte('fecha', a).lte('fecha', b).order('fecha', { ascending: false }).order('creado_en', { ascending: false }); const n = $('#f-negocio').value; return n ? x.eq('negocio', n) : x; };
  const [rows, pend] = await Promise.all([fetchAll(q), sb.from('gastos').select(COLS).not('revisar', 'is', null).order('fecha')]);
  const pr = pend.data || [];
  $('#pend-box').innerHTML = pr.length ? `<div class="card pend"><h3>⚠️ Por revisar (${pr.length})</h3><p class="muted">No cuentan en reportes hasta que los revises.</p><div class="list">${pr.map(rowHtml).join('')}</div></div>` : '';
  const ok = rows.filter((g) => !g.revisar), sumF = (arr, f) => arr.reduce((s, g) => s + Number(g[f] || 0), 0);
  const conF = ok.filter((g) => g.tiene_factura), sinF = ok.filter((g) => !g.tiene_factura);
  const [yy, mm] = ($('#f-mes').value || today().slice(0, 7)).split('-'), neg = $('#f-negocio').value;
  const porNeg = neg ? '' : ['Zestori', 'Personal'].map((n) => linea(n, sumF(ok.filter((g) => g.negocio === n), 'total'), 'sub')).join('');
  $('#gastos-sum').innerHTML = `<div class="card icard"><h3>Gastos${neg ? ' ' + neg : ''} · ${MESES_L[+mm - 1].toLowerCase()} ${yy}</h3>
    ${linea('Gasto sin IVA', sumF(ok, 'subtotal'))}
    ${linea('IVA pagado (con factura)', sumF(conF, 'iva'))}
    ${sinF.length ? linea('IVA estimado (sin factura)', sumF(sinF, 'iva')) : ''}
    ${linea('Total del mes', sumF(ok, 'total'), 'sep big')}${porNeg}
    <p class="muted small">${ok.length} gastos · ${conF.length} con factura · ${sinF.length} sin factura${rows.length > ok.length ? ` · ${rows.length - ok.length} por revisar (no suman)` : ''}</p></div>`;
  let html = '', day = '';
  for (const g of rows) {
    if (g.fecha !== day) { day = g.fecha; const d = new Date(day + 'T12:00'); html += `<div class="day">${d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })}</div>`; }
    html += rowHtml(g);
  }
  $('#gastos-list').innerHTML = html || '<div class="row muted">Sin gastos en este mes</div>';
}

// ---------- reportes ----------
$('#r-periodo').addEventListener('change', () => { S.rSel = null; renderReportes(); });
$('#r-negocio').addEventListener('change', () => { S.rSel = null; renderReportes(); });
async function yearRows() {
  if (S.yearRows) return S.yearRows;
  const y = new Date().getFullYear() - 1;
  S.yearRows = await fetchAll(() => sb.from('gastos').select('fecha,negocio,subcategoria_id,subtotal,total,iva,tiene_factura').is('revisar', null).gte('fecha', `${y}-01-01`).order('id'));
  return S.yearRows;
}
async function renderReportes() {
  const all = await yearRows(), neg = $('#r-negocio').value, [a, b] = range($('#r-periodo').value);
  const rows = all.filter((g) => (!neg || g.negocio === neg));
  const per = rows.filter((g) => g.fecha >= a && g.fecha <= b);
  const sum = (arr, f = 'total') => arr.reduce((s, g) => s + Number(g[f] || 0), 0);
  const byTipo = (t) => per.filter((g) => catOf(g.subcategoria_id)?.tipo === t);
  const k = [
    ['Total', sum(per)],
    neg === 'Zestori' ? ['Operativo', sum(byTipo('operativo'))] : ['Gastos', per.length],
    neg === 'Zestori' ? ['Financiero', sum(byTipo('financiero'))] : null,
    ['IVA facturado', sum(per.filter((g) => g.tiene_factura), 'iva')],
    ['IVA sin factura (est.)', sum(per.filter((g) => !g.tiene_factura), 'iva')],
    neg === 'Zestori' ? ['Gastos', per.length] : null,
  ].filter(Boolean);
  const ing = await ingresosRows();
  const enP = (x) => x.estatus === 'pagada' && x.fecha_pago >= a && x.fecha_pago <= b;
  const cob = bloque(ing.filter((x) => x.tipo !== 'nomina' && enP(x))), pen = bloque(ing.filter((x) => x.tipo === 'nomina' && enP(x)));
  const facI = bloque(ing.filter((x) => x.tipo !== 'nomina' && x.estatus !== 'cancelada' && x.fecha >= a && x.fecha <= b));
  const gSin = sum(per, 'subtotal'), neto = cob.sub + pen.sub - gSin;
  $('#r-ing').innerHTML = `<div class="card icard decl"><h3>Ingresos y neto</h3>
    ${linea('Honorarios cobrados (sin IVA)', cob.sub)}
    ${linea('Pensión IMSS (bruta)', pen.sub)}
    ${linea('Total de ingresos', cob.sub + pen.sub, 'sep')}
    ${linea(`Gastos ${neg || 'totales'} (sin IVA)`, -gSin)}
    ${linea('Ingreso neto', neto, `sep big ${neto < 0 ? 'neg' : ''}`)}
    <p class="muted small">Facturado en el periodo ${fmt(facI.sub)} sin IVA · Depositado ${fmt(cob.total + pen.total)}</p></div>`;
  $('#r-kpis').innerHTML = k.map(([l, v]) => `<div class="kpi"><small>${l}</small><b>${l === 'Gastos' ? v : fmt0(v)}</b></div>`).join('');

  const cats = {};
  for (const g of per) {
    const c = catOf(g.subcategoria_id); const key = c?.id ?? 0;
    cats[key] ??= { c, total: 0, subs: {} };
    cats[key].total += Number(g.total);
    cats[key].subs[g.subcategoria_id] = (cats[key].subs[g.subcategoria_id] || 0) + Number(g.total);
  }
  const list = Object.values(cats).sort((x, y) => y.total - x.total), max = list[0]?.total || 1;
  $('#r-cats').innerHTML = list.map((x) => {
    const id = x.c?.id ?? 0, sel = S.rSel?.cat === id;
    const subs = sel ? `<div class="subs">${Object.entries(x.subs).sort((p, q) => q[1] - p[1]).map(([sid, v]) =>
      `<div data-sub="${sid}"><span>${esc(subName(+sid))}</span><span>${nf(v)}</span></div>`).join('')}</div>` : '';
    return `<div class="bar ${sel ? 'sel' : ''}" data-cat="${id}"><div class="top"><span>${esc((x.c?.icono || '') + ' ' + (x.c?.nombre || 'Sin categoría'))}</span><span>${nf(x.total)}</span></div>
      <div class="track"><div class="fill" style="width:${(x.total / max) * 100}%"></div></div>${subs}</div>`;
  }).join('') || '<p class="muted">Sin gastos en el periodo</p>';

  // tendencia 12 meses
  const sel = S.rSel, months = [], now = new Date();
  for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push(d.toLocaleDateString('en-CA').slice(0, 7)); }
  const match = (g) => !sel ? (neg !== 'Zestori' || catOf(g.subcategoria_id)?.tipo === 'operativo')
    : sel.sub ? g.subcategoria_id === sel.sub : (catOf(g.subcategoria_id)?.id ?? 0) === sel.cat;
  const vals = months.map((m) => sum(rows.filter((g) => g.fecha.startsWith(m) && match(g))));
  const mx = Math.max(...vals, 1);
  $('#r-trend-name').textContent = '· ' + (!sel ? (neg === 'Zestori' ? 'gasto operativo' : 'total') : sel.sub ? subName(sel.sub) : (S.cats[sel.cat]?.nombre || ''));
  $('#r-trend').innerHTML = vals.map((v, i) => `<div class="col"><em>${v ? (v >= 1000 ? Math.round(v / 1000) + 'k' : Math.round(v)) : ''}</em><i style="height:${(v / mx) * 100}%"></i><span>${MESES[+months[i].slice(5) - 1]}</span></div>`).join('');
}
$('#r-cats').addEventListener('click', (e) => {
  const s = e.target.closest('[data-sub]');
  if (s) { S.rSel = { ...S.rSel, sub: +s.dataset.sub }; return renderReportes(); }
  const b = e.target.closest('[data-cat]'); if (!b) return;
  const id = +b.dataset.cat; S.rSel = S.rSel?.cat === id && !S.rSel.sub ? null : { cat: id }; renderReportes();
});

// ---------- ingresos (facturas emitidas) ----------
const MI_RFC = 'LIOJ600329AGA';
const ICOLS = 'id,cfdi_uuid,tipo,exento,descuento,serie,folio,fecha,cliente_rfc,cliente_nombre,concepto,subtotal,iva,ret_isr,ret_iva,total,metodo_pago,estatus,fecha_pago,notas';
const EST = { pagada: '✅', pendiente: '⏳', cancelada: '✖️' };
const MESES_L = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const fdia = (d) => d ? new Date(d + 'T12:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : '';
const folioDe = (x) => [x.serie, x.folio].filter(Boolean).join('-') || 'S/F';

function initIngresos() {
  const now = new Date();
  // Las declaraciones vencen el 17: hasta esa fecha se muestra el mes anterior.
  const ref = now.getDate() <= 17 ? new Date(now.getFullYear(), now.getMonth() - 1, 1) : now;
  $('#i-mes').innerHTML = '<option value="0">Todo el año</option>' + MESES_L.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
  const y = now.getFullYear();
  $('#i-anio').innerHTML = [y, y - 1].map((v) => `<option>${v}</option>`).join('');
  $('#i-mes').value = ref.getMonth() + 1; $('#i-anio').value = ref.getFullYear();
}
$('#i-mes').addEventListener('change', renderIngresos);
$('#i-anio').addEventListener('change', renderIngresos);

async function ingresosRows() {
  if (!S.ingresos) S.ingresos = await fetchAll(() => sb.from('ingresos').select(ICOLS).order('fecha', { ascending: false }).order('folio', { ascending: false }));
  return S.ingresos;
}
const tot = (arr, f) => arr.reduce((s, x) => s + Number(x[f] || 0), 0);
function bloque(arr) {
  return { n: arr.length, sub: tot(arr, 'subtotal'), iva: tot(arr, 'iva'), isr: tot(arr, 'ret_isr'), riva: tot(arr, 'ret_iva'), total: tot(arr, 'total') };
}
const nf = (n) => Math.round(Number(n) || 0).toLocaleString('es-MX');
const linea = (l, v, cls = '') => `<div class="ln ${cls}"><span>${l}</span><span>${fmt(v)}</span></div>`;

async function renderIngresos() {
  const todas = await ingresosRows(), gs = await yearRows();
  const rows = todas.filter((x) => x.tipo !== 'nomina'), nom = todas.filter((x) => x.tipo === 'nomina');
  const y = $('#i-anio').value, m = +$('#i-mes').value;
  const pre = m ? `${y}-${String(m).padStart(2, '0')}` : y;
  const nombre = m ? `${MESES_L[m - 1].toLowerCase()} ${y}` : y;
  const vig = rows.filter((x) => x.estatus !== 'cancelada');
  const fact = bloque(vig.filter((x) => x.fecha.startsWith(pre)));
  const cob = bloque(rows.filter((x) => x.estatus === 'pagada' && x.fecha_pago?.startsWith(pre)));
  const canc = rows.filter((x) => x.estatus === 'cancelada' && x.fecha.startsWith(pre)).length;
  const ivaGastos = gs.filter((g) => g.fecha.startsWith(pre) && g.negocio === 'Zestori' && g.tiene_factura).reduce((s, g) => s + Number(g.iva), 0);

  let html = `<div class="card icard decl"><h3>Para tu declaración · ${esc(nombre)}</h3><p class="muted">Lo que te pagaron en el periodo (base de flujo de efectivo).</p>
    ${linea('Ingresos cobrados (sin IVA)', cob.sub, 'big')}
    ${linea('IVA cobrado (trasladado)', cob.iva)}
    ${linea('ISR que te retuvieron', cob.isr)}
    ${linea('IVA que te retuvieron', cob.riva)}
    ${linea('IVA cobrado menos retenido', cob.iva - cob.riva, 'sep')}
    ${linea('Depositado en tu cuenta', cob.total)}
    <p class="muted small">${cob.n} factura(s) cobrada(s). Referencia: IVA de gastos Zestori con factura en el periodo ${fmt(ivaGastos)}.</p></div>`;
  const pen = bloque(nom.filter((x) => x.fecha_pago?.startsWith(pre)));
  if (pen.n || !m) {
    const ded = tot(nom.filter((x) => x.fecha_pago?.startsWith(pre)), 'descuento');
    html += `<div class="card icard"><h3>🏛️ Pensión IMSS (nómina) · ${esc(nombre)}</h3>
      ${linea('Pensión bruta', pen.sub)}${ded ? linea('Deducciones del IMSS', -ded) : ''}${pen.isr ? linea('ISR retenido', -pen.isr) : ''}
      ${linea('Depositado en tu cuenta', pen.total, 'sep')}
      <p class="muted small">${pen.n} recibo(s). Exenta según el recibo: no va en la declaración mensual, sí en la anual.</p></div>`;
  }
  if (m) {
    const acum = bloque(rows.filter((x) => x.estatus === 'pagada' && x.fecha_pago >= `${y}-01-01` && x.fecha_pago <= `${pre}-31`));
    html += `<div class="card icard"><h3>Acumulado enero–${MESES_L[m - 1].toLowerCase()}</h3>
      ${linea('Ingresos cobrados', acum.sub)}${linea('ISR retenido', acum.isr)}${linea('IVA retenido', acum.riva)}</div>`;
  }
  html += `<div class="card icard"><h3>Facturado en ${esc(nombre)}</h3><p class="muted">Por fecha de emisión, sin canceladas.</p>
    ${linea('Subtotal', fact.sub)}${linea('IVA', fact.iva)}${linea('ISR retenido', fact.isr)}${linea('IVA retenido', fact.riva)}
    ${linea('Total a recibir', fact.total, 'sep')}
    <p class="muted small">${fact.n} factura(s)${canc ? ` · ${canc} cancelada(s)` : ''}</p></div>`;
  if (!m) {
    const meses = [...Array(12)].map((_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
    html += `<div class="card icard"><h3>Mes por mes · ${y}</h3><div class="itable"><div class="th"><span>Mes</span><span>Facturado</span><span>Cobrado</span><span>ISR ret.</span><span>IVA ret.</span><span>Pensión</span></div>
      ${meses.map((mm, i) => {
        const f = bloque(vig.filter((x) => x.fecha.startsWith(mm))), c = bloque(rows.filter((x) => x.estatus === 'pagada' && x.fecha_pago?.startsWith(mm)));
        const pn = bloque(nom.filter((x) => x.fecha_pago?.startsWith(mm)));
        if (!f.n && !c.n && !pn.n) return '';
        return `<div class="tr" data-mes="${i + 1}"><span>${MESES[i]}</span><span>${nf(f.sub)}</span><span>${nf(c.sub)}</span><span>${nf(c.isr)}</span><span>${nf(c.riva)}</span><span>${nf(pn.sub)}</span></div>`;
      }).join('')}
      <div class="tr tot"><span>Total</span><span>${nf(fact.sub)}</span><span>${nf(cob.sub)}</span><span>${nf(cob.isr)}</span><span>${nf(cob.riva)}</span><span>${nf(pen.sub)}</span></div></div>
      <p class="muted small">En pesos. Facturado y cobrado sin IVA; pensión bruta. Toca un mes para verlo.</p></div>`;
  }
  $('#i-resumen').innerHTML = html;

  const pend = rows.filter((x) => x.estatus === 'pendiente').sort((a, b) => a.fecha.localeCompare(b.fecha));
  $('#i-pend').innerHTML = pend.length ? `<div class="card pend"><h3>⏳ Por cobrar (${pend.length}) · ${fmt(tot(pend, 'total'))}</h3>
    <p class="muted">Tócala para marcarla como pagada o cancelada.</p><div class="list">${pend.map(irowHtml).join('')}</div></div>` : '';
  const lista = todas.filter((x) => x.fecha.startsWith(pre));
  $('#i-list-title').textContent = `Facturas y recibos · ${nombre}`;
  $('#i-list').innerHTML = lista.map(irowHtml).join('') || '<div class="row muted">Sin facturas ni recibos</div>';
}
function irowHtml(x) {
  if (x.tipo === 'nomina') return `<div class="row" data-ing="${x.id}"><div class="ic">🏛️</div>
    <div class="tx"><div>Pensión IMSS</div><small>Recibo ${esc(x.folio || '')} · pagada ${fdia(x.fecha_pago)}</small></div>
    <div class="amt">${fmt(x.total)}<small>bruta ${fmt(x.subtotal)}</small></div></div>`;
  const st = x.estatus === 'pagada' ? `pagada ${fdia(x.fecha_pago)}` : x.estatus;
  return `<div class="row ${x.estatus === 'cancelada' ? 'canc' : ''}" data-ing="${x.id}"><div class="ic">${EST[x.estatus]}</div>
    <div class="tx"><div>${esc(x.cliente_nombre || x.cliente_rfc)}</div><small>${esc(folioDe(x))} · ${fdia(x.fecha)} · ${st}</small></div>
    <div class="amt">${fmt(x.total)}<small>sin IVA ${fmt(x.subtotal)}</small></div></div>`;
}
$('#i-resumen').addEventListener('click', (e) => { const r = e.target.closest('[data-mes]'); if (r) { $('#i-mes').value = r.dataset.mes; renderIngresos(); window.scrollTo(0, 0); } });
['#i-list', '#i-pend', '#xml-result', '#i-xml-result'].forEach((s) => $(s).addEventListener('click', (e) => {
  const r = e.target.closest('[data-ing]'); if (r) openIngreso(r.dataset.ing);
}));

function setEstatus(v) {
  S.isheet.estatus = v;
  document.querySelectorAll('#i-estatus button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  $('#i-fpago-l').classList.toggle('hidden', v !== 'pagada');
  if (v === 'pagada' && !$('#i-fpago').value) $('#i-fpago').value = S.isheet.x.metodo_pago === 'PUE' ? S.isheet.x.fecha : today();
}
$('#i-estatus').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setEstatus(b.dataset.v); });
async function openIngreso(id) {
  const x = (await ingresosRows()).find((r) => r.id === id); if (!x) return;
  S.isheet = { x };
  const nomina = x.tipo === 'nomina';
  $('#i-estatus').classList.toggle('hidden', nomina);
  $('#i-title').textContent = nomina ? 'Recibo de pensión' : 'Factura ' + folioDe(x);
  $('#i-info').innerHTML = nomina ? `<div class="card icard"><b>${esc(x.cliente_nombre || '')}</b><div class="muted small">Recibo ${esc(x.folio || '')} · ${esc(x.concepto || '')}</div>
    ${linea('Pensión bruta', x.subtotal)}${Number(x.descuento) ? linea('Deducciones del IMSS', -x.descuento) : ''}${Number(x.ret_isr) ? linea('ISR retenido', -x.ret_isr) : ''}
    ${linea('Depositado', x.total, 'sep')}<div class="muted small">Exento: ${fmt(x.exento)}</div></div>` : `<div class="card icard"><b>${esc(x.cliente_nombre || '')}</b><div class="muted small">${esc(x.cliente_rfc || '')} · ${fdia(x.fecha)} · ${esc(x.metodo_pago || '')}</div>
    <div class="muted small">${esc(x.concepto || '')}</div>
    ${linea('Subtotal', x.subtotal)}${linea('IVA', x.iva)}${linea('ISR retenido', -x.ret_isr)}${linea('IVA retenido', -x.ret_iva)}${linea('Total', x.total, 'sep')}</div>`;
  $('#i-fpago').value = x.fecha_pago || '';
  $('#i-notas').value = x.notas || '';
  setEstatus(x.estatus);
  $('#isheet').classList.remove('hidden');
}
$('#isheet-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { x, estatus } = S.isheet;
  const fecha_pago = estatus === 'pagada' ? $('#i-fpago').value : null;
  if (estatus === 'pagada' && !fecha_pago) return toast('Pon la fecha de pago');
  if (estatus === 'cancelada' && x.estatus !== 'cancelada' && !confirm(`¿Marcar ${folioDe(x)} como cancelada? Ya no contará en ingresos.`)) return;
  const upd = { estatus, fecha_pago, notas: $('#i-notas').value.trim() || null, actualizado_en: new Date().toISOString() };
  const { error } = await sb.from('ingresos').update(upd).eq('id', x.id);
  if (error) return toast('Error: ' + error.message, 4000);
  Object.assign(x, upd);
  $('#isheet').classList.add('hidden');
  toast(`${EST[estatus]} ${folioDe(x)} ${estatus}`);
  renderIngresos();
});

async function importIngreso(f, file) {
  if (f.tipo === 'P') {
    const out = [];
    for (const p of f.pagos) {
      const { data, error } = await sb.from('ingresos').update({ estatus: 'pagada', fecha_pago: p.fecha, actualizado_en: new Date().toISOString() })
        .eq('cfdi_uuid', p.uuid).neq('estatus', 'cancelada').select('id,serie,folio');
      if (error) return { file: file.name, msg: '❌ ' + error.message };
      out.push(data?.[0] ? `✅ ${folioDe(data[0])} pagada el ${fdia(p.fecha)}` : `⚠️ No encontré la factura ${p.uuid.slice(0, 8)}… (súbela primero)`);
    }
    S.ingresos = null;
    return { file: file.name, msg: out.join(' · ') || '⚠️ Complemento sin documentos relacionados' };
  }
  if (f.tipo !== 'I') return { file: file.name, msg: `↪︎ Comprobante tipo ${f.tipo} emitido por ti: no se registró` };
  const { data: dup } = await sb.from('ingresos').select('id').eq('cfdi_uuid', f.uuid).maybeSingle();
  if (dup) return { file: file.name, msg: `✓ Ya estaba: ingreso ${folioDe(f)} ${fmt(f.total)}`, ing: dup.id };
  const row = {
    cfdi_uuid: f.uuid, serie: f.serie || null, folio: f.folio || null, fecha: f.fecha, cliente_rfc: f.recRfc, cliente_nombre: f.recNombre,
    concepto: f.conceptos, subtotal: f.subtotal, descuento: f.descuento, iva: f.iva, ret_isr: f.retIsr, ret_iva: f.retIva, total: f.total,
    metodo_pago: f.metodo, forma_pago: f.forma, estatus: 'pendiente',
  };
  const { data, error } = await sb.from('ingresos').insert(row).select('id').single();
  if (error) return { file: file.name, msg: '❌ ' + error.message };
  S.ingresos = null;
  return { file: file.name, msg: `💰 Ingreso ${folioDe(f)}: ${f.recNombre} ${fmt(f.total)} · por cobrar (tócala al pagarte)`, ing: data.id };
}

async function importNomina(f, file) {
  if (!f.uuid || !f.nomina) return { file: file.name, msg: '❌ Recibo de nómina sin timbre o sin complemento' };
  const { data: dup } = await sb.from('ingresos').select('id').eq('cfdi_uuid', f.uuid).maybeSingle();
  if (dup) return { file: file.name, msg: `✓ Ya estaba: recibo de ${f.nombre}`, ing: dup.id };
  const n = f.nomina, fp = n.fechaPago || f.fecha, mes = n.fin || fp;
  const esIMSS = /SEGURO SOCIAL/i.test(f.nombre);
  const row = {
    cfdi_uuid: f.uuid, tipo: 'nomina', serie: f.serie || null, folio: f.folio || null, fecha: fp, cliente_rfc: f.rfc, cliente_nombre: f.nombre,
    concepto: `${esIMSS ? 'Pensión IMSS' : 'Nómina'} ${MESES[+mes.slice(5, 7) - 1]} ${mes.slice(0, 4)}`,
    subtotal: f.subtotal, descuento: f.descuento, iva: 0, ret_isr: r2(n.isr), ret_iva: 0, total: f.total, exento: r2(n.exento),
    estatus: 'pagada', fecha_pago: fp, notas: n.otrasDed ? 'Deducciones: ' + n.otrasDed : null,
  };
  const { data, error } = await sb.from('ingresos').insert(row).select('id').single();
  if (error) return { file: file.name, msg: '❌ ' + error.message };
  S.ingresos = null;
  return { file: file.name, msg: `🏛️ ${row.concepto}: depositado ${fmt(f.total)} (bruta ${fmt(f.subtotal)})`, ing: data.id };
}

$('#btn-icsv').addEventListener('click', async () => {
  const y = $('#i-anio').value, rows = (await ingresosRows()).filter((x) => x.fecha.startsWith(y) || x.fecha_pago?.startsWith(y));
  const head = ['Tipo', 'Folio', 'Fecha', 'Cliente', 'RFC', 'Concepto', 'Subtotal', 'IVA', 'Ret ISR', 'Ret IVA', 'Total', 'Método', 'Estatus', 'Fecha pago', 'Exento', 'Notas', 'UUID'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.slice().reverse().map((x) => [x.tipo === 'nomina' ? 'Pensión/nómina' : 'Honorarios', folioDe(x), x.fecha, x.cliente_nombre, x.cliente_rfc, x.concepto, x.subtotal, x.iva, x.ret_isr, x.ret_iva, x.total, x.metodo_pago, x.estatus, x.fecha_pago, x.exento, x.notas, x.cfdi_uuid].map(q).join(','));
  const blob = new Blob(['﻿' + [head.map(q).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ingresos-${y}.csv`; a.click();
});

// ---------- datos para la declaración mensual (mismos campos del SAT) ----------
const DCOLS = 'id,fecha,negocio,proveedor_nombre,uso_cfdi,forma_pago,metodo_pago,subtotal,descuento,iva,total,base_tasa0,base_exento,cfdi_uuid,tipo_comprobante';
// El SAT muestra pesos sin centavos: redondea los valores y trunca el IVA acreditable.
const ent = (n) => Math.round(Number(n) || 0).toLocaleString('es-MX');
const T = (n) => Math.trunc(Number(n) || 0);
const acr0 = (y, m) => `${y}-${String(m).padStart(2, '0')}-01`;
const campo = (l, v, cls = '') => `<div class="ln ${cls}"><span>${l}</span><span>${typeof v === 'string' ? v : ent(v)}</span></div>`;
const fila = (g, v) => `<div class="ln sub"><span>${fdia(g.fecha)} · ${esc((g.proveedor_nombre || '').slice(0, 28))}</span><span>${fmt(v)}</span></div>`;
// Tarifa mensual del art. 96 LISR para 2026 (Anexo 8 RMF 2026): [límite inferior, cuota fija, % sobre excedente].
// En los pagos provisionales se acumula: límites y cuotas por el número de meses.
const TARIFA_ISR = [[0.01, 0, 1.92], [844.60, 16.22, 6.40], [7168.52, 420.95, 10.88], [12598.03, 1011.68, 16.00],
  [14644.65, 1339.14, 17.92], [17533.65, 1856.84, 21.36], [35362.84, 5665.16, 23.52], [55736.69, 10457.09, 30.00],
  [106410.51, 25659.23, 32.00], [141880.67, 37009.69, 34.00], [425642.00, 133488.54, 35.00]];
function isrCausado(base, meses) {
  if (base <= 0) return 0;
  let r = TARIFA_ISR[0];
  for (const t of TARIFA_ISR) if (base >= t[0] * meses) r = t;
  return r[1] * meses + (base - r[0] * meses) * r[2] / 100;
}

async function datosDeclaracion(y, m) {
  const pre = `${y}-${String(m).padStart(2, '0')}`, a = `${pre}-01`, b = new Date(y, m, 0).toLocaleDateString('en-CA'), a0 = `${y}-01-01`;
  const [ing, gy, pg] = await Promise.all([
    ingresosRows(),
    fetchAll(() => sb.from('gastos').select(DCOLS).eq('tiene_factura', true).gte('fecha', a0).lte('fecha', b).order('fecha')),
    sb.from('gasto_pagos').select('doc_uuid,fecha_pago,imp_pagado,iva_pagado').gte('fecha_pago', a0).lte('fecha_pago', b),
  ]);
  const pagos = pg.data || [];
  let ppdY = [];
  if (pagos.length) {
    const { data } = await sb.from('gastos').select(DCOLS).in('cfdi_uuid', [...new Set(pagos.map((p) => p.doc_uuid))]);
    const byU = Object.fromEntries((data || []).map((g) => [g.cfdi_uuid, g]));
    ppdY = pagos.map((p) => { const g = byU[p.doc_uuid]; if (!g) return null;
      const fr = Number(g.total) ? p.imp_pagado / g.total : 0;
      return { ...g, fecha: p.fecha_pago, subtotal: g.subtotal * fr, descuento: (g.descuento || 0) * fr, iva: p.iva_pagado ?? g.iva * fr,
        base_tasa0: g.base_tasa0 * fr, base_exento: g.base_exento * fr, _pago: true }; }).filter(Boolean);
  }
  // Reglas con las que el SAT precarga el IVA acreditable (cuadradas contra sep, oct y nov 2026):
  // uso G, no en efectivo, PUE por fecha de la factura y PPD por fecha de su complemento de pago.
  const usoG = (g) => (g.uso_cfdi || '').startsWith('G');
  const cuenta = (g) => usoG(g) && g.forma_pago !== '01';
  const delMes = (g) => g.fecha >= a && g.fecha <= b;
  const pueY = gy.filter((g) => g.metodo_pago !== 'PPD');
  const acrY = [...pueY.filter(cuenta), ...ppdY.filter(usoG)];
  const acr = acrY.filter(delMes), gm = gy.filter(delMes), pagosMes = pagos.filter((p) => p.fecha_pago >= a);
  const fuera = [
    ...gm.filter((g) => g.metodo_pago !== 'PPD' && !usoG(g) && Number(g.iva)).map((g) => [g, `uso ${g.uso_cfdi || '—'}`]),
    ...gm.filter((g) => g.metodo_pago !== 'PPD' && usoG(g) && g.forma_pago === '01' && (Number(g.iva) || Number(g.base_tasa0))).map((g) => [g, 'pagada en efectivo']),
    ...gm.filter((g) => g.metodo_pago === 'PPD' && !pagosMes.some((p) => p.doc_uuid === g.cfdi_uuid)).map((g) => [g, 'PPD sin complemento de pago']),
  ];
  const s = (arr, f) => arr.reduce((t, g) => t + Number(g[f] || 0), 0);
  // Honorarios que cuenta el SAT en un periodo: PUE por fecha de la factura (no cancelada), PPD por fecha de pago.
  const honEn = (d1, d2) => ing.filter((x) => x.tipo !== 'nomina' && x.estatus !== 'cancelada' &&
    ((x.metodo_pago !== 'PPD' && x.fecha >= d1 && x.fecha <= d2) || (x.metodo_pago === 'PPD' && x.estatus === 'pagada' && x.fecha_pago >= d1 && x.fecha_pago <= d2)));
  const hon = honEn(a, b);
  const honAnt = m > 1 ? honEn(a0, new Date(y, m - 1, 0).toLocaleDateString('en-CA')) : [];
  return { pre, hon, honAnt, acr, acrY, fuera, s };
}

async function openDeclaracion() {
  const y = +$('#i-anio').value, m = +$('#i-mes').value;
  if (!m) return toast('Elige un mes');
  $('#d-title').textContent = `Declaración ${MESES_L[m - 1].toLowerCase()} ${y}`;
  $('#d-body').innerHTML = '<p class="muted">Calculando…</p>';
  $('#dsheet').classList.remove('hidden');
  const { hon, honAnt, acr, acrY, fuera, s } = await datosDeclaracion(y, m);
  const neto = (arr) => s(arr, 'subtotal') - s(arr, 'descuento');
  const v16 = neto(hon), ivaCargo = s(hon, 'iva'), retIva = s(hon, 'ret_iva'), retIsr = s(hon, 'ret_isr');
  const iva16 = s(acr, 'iva'), b0 = s(acr, 'base_tasa0'), bx = s(acr, 'base_exento');
  const ivaPers = s(acr.filter((g) => g.negocio === 'Personal'), 'iva');
  const exentas = acr.filter((g) => Number(g.base_exento));
  const pendPUE = hon.filter((x) => x.estatus === 'pendiente');
  const res = Math.round(ivaCargo) - Math.round(retIva) - T(iva16);
  // ISR (actividad empresarial y profesional): todo acumulado de enero al mes.
  const ingMes = Math.round(v16), ingAnt = Math.round(neto(honAnt)), ingTot = ingMes + ingAnt;
  const dedMes = Math.round(neto(acr)), dedAnt = Math.round(neto(acrY.filter((g) => g.fecha < acr0(y, m)))), ded = dedMes + dedAnt;
  const dedPers = Math.round(neto(acrY.filter((g) => g.negocio === 'Personal')));
  const base = Math.max(0, ingTot - ded);
  const causado = Math.round(isrCausado(base, m));
  const retMes = Math.round(retIsr), retAnt = Math.round(s(honAnt, 'ret_isr')), retTot = retMes + retAnt;
  const isrCargo = Math.max(0, causado - retTot);
  $('#d-body').innerHTML = `
    <h3 class="d-imp">Impuesto al Valor Agregado</h3>
    <div class="card icard"><h3>IVA a cargo</h3>
      ${campo('Valor de los actos o actividades gravados a la tasa del 16%', v16, 'big')}
      <div class="det">Detalle (CAPTURAR): Otros actos gravados 16% = ${ent(v16)}; intereses 0; regalías 0</div>
      ${campo('Gravados a la tasa del 0% exportación', 0)}
      ${campo('Gravados a la tasa del 0% otros', 0)}
      ${campo('Suma de los actos o actividades gravados', v16, 'sep')}
      ${campo('Exentos', 0)}${campo('No objeto del impuesto', 0)}
      ${campo('IVA a cargo a la tasa del 16%', ivaCargo)}
      ${campo('Cantidad actualizada a reintegrarse derivada del ajuste', 0)}
      ${campo('Total de IVA a cargo', ivaCargo, 'sep big')}
      <div class="det">Los campos que el SAT deja vacíos y en rojo (0% exportación, ajuste) llevan 0.</div>
      <details><summary>${hon.length} factura(s) emitida(s)</summary>${hon.map((x) => `<div class="ln sub"><span>${esc(folioDe(x))} · ${esc((x.cliente_nombre || '').slice(0, 24))}</span><span>${fmt(x.subtotal)}</span></div>`).join('')}</details>
      ${pendPUE.length ? `<div class="warn">⚠️ ${pendPUE.map(folioDe).join(', ')} sigue(n) por cobrar, pero el SAT la(s) cuenta en este mes porque es PUE.</div>` : ''}
    </div>
    <div class="card icard"><h3>IVA acreditable</h3>
      ${campo('Valor de los actos o actividades pagados a la tasa del 16%', iva16 / 0.16, 'big')}
      <div class="det">Detalle (CAPTURAR): intereses 0; regalías 0; otros actos pagados 16% = ${ent(iva16 / 0.16)}</div>
      ${campo('Sujetos al estímulo de la región fronteriza', 0)}
      ${campo('Importación de bienes y servicios a la tasa del 16%', 0)}
      ${campo('Valor de los demás actos o actividades pagados a la tasa del 0%', b0)}
      ${campo('Pagados por los que no se pagará el IVA (exentos)', bx)}
      ${exentas.length ? `<div class="det">Detalle de exentos (CAPTURAR): escribe 0 en todos los campos y reparte esto donde corresponda:${exentas.map((g) => fila(g, g.base_exento)).join('')}</div>` : ''}
      ${campo('IVA de actos o actividades pagados a la tasa del 16%', T(iva16), 'sep')}
      ${campo('IVA trasladado al contribuyente (efectivamente pagado)', T(iva16))}
      <div class="det">Al CAPTURAR: IVA de actos por los que no se está obligado = 0; proporción "Art. 5 de la LIVA" = 1.0000. Así todo el IVA queda acreditable (honorarios 16% y Zestori 0% son gravados).</div>
      ${campo('IVA acreditable', T(iva16))}
      ${campo('Monto acreditable actualizado a incrementar derivado del ajuste', 0)}
      ${campo('Total de IVA acreditable', T(iva16), 'sep big')}
      <p class="muted small">De este IVA, ${fmt(ivaPers)} viene de facturas personales con uso G03. El SAT las precarga, pero en rigor no son acreditables; tú decides si las dejas.</p>
      <details><summary>${acr.length} factura(s) que cuenta el SAT</summary>${acr.map((g) => fila(g, g.iva)).join('')}</details>
      ${fuera.length ? `<details><summary>${fuera.length} que el SAT no cuenta</summary>${fuera.map(([g, why]) => `<div class="ln sub"><span>${fdia(g.fecha)} · ${esc((g.proveedor_nombre || '').slice(0, 20))} · ${why}</span><span>${fmt(g.iva)}</span></div>`).join('')}</details>` : ''}
    </div>
    <div class="card icard decl"><h3>Determinación de IVA (estimada)</h3>
      ${campo('Total de IVA a cargo', ivaCargo)}
      ${campo('(−) IVA retenido', retIva)}
      ${campo('(−) Total de IVA acreditable', T(iva16))}
      ${campo('Otras cantidades a cargo / a favor', 0)}
      ${campo(res >= 0 ? 'Impuesto a cargo' : 'Saldo a favor', Math.abs(res), 'sep big')}
      <p class="muted small">Sin restar saldos a favor de meses anteriores. Si en el SAT te sale distinto, revisa las facturas del detalle.</p>
    </div>

    <h3 class="d-imp">ISR personas físicas. Actividad empresarial y profesional</h3>
    <div class="card icard"><h3>Ingresos</h3>
      ${campo('¿Ingresos en copropiedad o sociedad conyugal?', 'No')}
      ${campo('Ingresos cobrados del mes', ingMes, 'big')}
      ${campo('¿Ingresos a disminuir? / ¿adicionales?', 'No')}
      ${campo('Ingresos del mes', ingMes)}
      ${campo('(−) Ingresos exentos', 0)}
      ${campo('(+) Ingresos de meses anteriores', ingAnt)}
      ${campo('Total de ingresos del periodo', ingTot, 'sep big')}
      <p class="muted small">"Ingresos de meses anteriores" el SAT lo suma de tus declaraciones ya presentadas, no de tus facturas. Si te sale menos, revisa si te falta presentar algún mes o si declaraste un monto distinto.</p>
    </div>
    <div class="card icard"><h3>Deducciones autorizadas</h3>
      ${campo('Gastos de nómina no considerados en el prellenado', 0)}
      ${campo('Compras y gastos facturados del mes', dedMes)}
      <div class="det">Facturas recibidas PUE con uso G pagadas con banco o tarjeta, más lo pagado de facturas PPD con su complemento (sin IVA).</div>
      ${campo('(+) Compras y gastos de meses anteriores', dedAnt)}
      ${campo('(+) Compras y gastos del periodo', ded, 'big')}
      ${campo('(+) Deducción de inversiones del periodo', 0)}
      ${campo('(+) Deducción inmediata de inversiones', 0)}
      ${campo('¿Facilidades administrativas y estímulos?', 'No')}
      ${campo('Total de deducciones autorizadas', ded, 'sep big')}
      <p class="muted small">Igual que con los ingresos, el SAT toma los meses anteriores de tus declaraciones ya presentadas, no de tus facturas. ${fmt(dedPers)} de lo acumulado son gastos personales con uso G03 que el SAT precarga.</p>
    </div>
    <div class="card icard decl"><h3>Determinación de ISR</h3>
      ${campo('Total de ingresos del periodo', ingTot)}
      ${campo('(−) Total de deducciones autorizadas', ded)}
      ${campo('(−) PTU y pérdidas fiscales de ejercicios anteriores', 0)}
      ${campo('Base gravable', base, 'sep')}
      ${campo('Impuesto causado', causado)}
      ${campo('(−) Pagos provisionales efectuados con anterioridad', 0)}
      ${campo('(−) Total de ISR retenido', retTot)}
      <div class="det">Al CAPTURAR el ISR retenido, el SAT trae los meses anteriores y deja vacío "ISR retenido del mes": escribe <b>${ent(retMes)}</b>.<br>Meses anteriores según tus facturas: ${ent(retAnt)}.</div>
      ${campo('Impuesto a cargo', isrCargo, 'sep big')}
      <p class="muted small">${base ? `Impuesto causado con la tarifa 2026 del art. 96 acumulada a ${m} mes(es).` : 'Tus deducciones acumuladas superan tus ingresos, así que no hay ISR a pagar.'} El ISR retenido de más no sale como saldo a favor aquí; se recupera en la declaración anual. La pensión del IMSS no va en esta declaración.</p>
    </div>`;
}
$('#btn-decl').addEventListener('click', openDeclaracion);

// ---------- facturas XML ----------
function parseCfdi(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'Comprobante') throw new Error('No es un CFDI');
  const kids = (el, name) => [...el.children].filter((c) => c.localName === name);
  const at = (el, k) => el?.getAttribute(k) ?? '';
  const em = kids(root, 'Emisor')[0], rc = kids(root, 'Receptor')[0];
  let iva = 0, ieps = 0, retIsr = 0, retIva = 0;
  const imp = kids(root, 'Impuestos')[0];
  if (imp) {
    for (const t of kids(imp, 'Traslados').flatMap((x) => kids(x, 'Traslado'))) {
      if (at(t, 'Impuesto') === '002') iva += +at(t, 'Importe') || 0;
      if (at(t, 'Impuesto') === '003') ieps += +at(t, 'Importe') || 0;
    }
    for (const t of kids(imp, 'Retenciones').flatMap((x) => kids(x, 'Retencion'))) {
      if (at(t, 'Impuesto') === '001') retIsr += +at(t, 'Importe') || 0;
      if (at(t, 'Impuesto') === '002') retIva += +at(t, 'Importe') || 0;
    }
  }
  const concEls = kids(root, 'Conceptos').flatMap((x) => kids(x, 'Concepto'));
  const conceptos = concEls.map((c) => at(c, 'Descripcion').trim());
  let base0 = 0, baseEx = 0;
  for (const t of concEls.flatMap((c) => [...c.getElementsByTagNameNS('*', 'Traslado')])) {
    if (at(t, 'Impuesto') !== '002') continue;
    if (at(t, 'TipoFactor') === 'Exento') baseEx += +at(t, 'Base') || 0;
    else if (at(t, 'TipoFactor') === 'Tasa' && Number(at(t, 'TasaOCuota')) === 0) base0 += +at(t, 'Base') || 0;
  }
  const tfd = doc.getElementsByTagNameNS('*', 'TimbreFiscalDigital')[0];
  const nomEl = doc.getElementsByTagNameNS('*', 'Nomina')[0];
  const nomina = nomEl ? {
    fechaPago: at(nomEl, 'FechaPago').slice(0, 10), fin: at(nomEl, 'FechaFinalPago').slice(0, 10),
    isr: [...doc.getElementsByTagNameNS('*', 'Deduccion')].filter((d) => at(d, 'TipoDeduccion') === '002').reduce((s, d) => s + (+at(d, 'Importe') || 0), 0),
    otrasDed: [...doc.getElementsByTagNameNS('*', 'Deduccion')].filter((d) => at(d, 'TipoDeduccion') !== '002').map((d) => `${at(d, 'Concepto').toLowerCase()} ${fmt(at(d, 'Importe'))}`).join('; '),
    exento: [...doc.getElementsByTagNameNS('*', 'Percepciones')].reduce((s, p) => s + (+at(p, 'TotalExento') || 0), 0),
  } : null;
  const pagos = [...doc.getElementsByTagNameNS('*', 'Pago')].flatMap((p) => [...p.getElementsByTagNameNS('*', 'DoctoRelacionado')]
    .map((d) => {
      const tr = [...d.getElementsByTagNameNS('*', 'TrasladoDR')].filter((t) => at(t, 'ImpuestoDR') === '002');
      return { uuid: at(d, 'IdDocumento').toLowerCase(), fecha: at(p, 'FechaPago').slice(0, 10), imp: +at(d, 'ImpPagado') || 0,
        iva: tr.length ? r2(tr.reduce((s, t) => s + (+at(t, 'ImporteDR') || 0), 0)) : null };
    }));
  return {
    tipo: at(root, 'TipoDeComprobante'), fecha: at(root, 'Fecha').slice(0, 10),
    subtotal: +at(root, 'SubTotal') || 0, descuento: +at(root, 'Descuento') || 0, total: +at(root, 'Total') || 0,
    forma: at(root, 'FormaPago'), metodo: at(root, 'MetodoPago'), uso: at(rc, 'UsoCFDI'),
    rfc: at(em, 'Rfc'), nombre: at(em, 'Nombre'), recRfc: at(rc, 'Rfc'), recNombre: at(rc, 'Nombre'),
    serie: at(root, 'Serie'), folio: at(root, 'Folio'), pagos, nomina, base0: r2(base0), baseEx: r2(baseEx), iva: r2(iva), ieps: r2(ieps), retIsr: r2(retIsr), retIva: r2(retIva),
    conceptos: conceptos.join(' · ').slice(0, 300), uuid: at(tfd, 'UUID').toLowerCase(),
  };
}
const addDays = (d, n) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };

async function importPagoProveedor(f, file) {
  if (!f.uuid || !f.pagos.length) return { file: file.name, msg: '⚠️ Complemento de pago sin documentos' };
  const rows = f.pagos.map((p) => ({ rep_uuid: f.uuid, doc_uuid: p.uuid, fecha_pago: p.fecha, imp_pagado: p.imp, iva_pagado: p.iva }));
  const { error } = await sb.from('gasto_pagos').upsert(rows, { onConflict: 'rep_uuid,doc_uuid', ignoreDuplicates: true });
  if (error) return { file: file.name, msg: '❌ ' + error.message };
  const { data } = await sb.from('gastos').select('proveedor_nombre').in('cfdi_uuid', rows.map((r) => r.doc_uuid));
  return { file: file.name, msg: `💳 Pago de ${f.nombre} del ${fdia(rows[0].fecha_pago)} (${fmt(rows.reduce((s, r) => s + r.imp_pagado, 0))})${data?.length ? '' : ' · sube también la factura PPD'}` };
}

async function importXml(file) {
  let f;
  try { f = parseCfdi(await file.text()); } catch (e) { return { file: file.name, msg: '❌ ' + e.message }; }
  if (f.rfc === MI_RFC) return importIngreso(f, file);
  if (f.tipo === 'N' && f.recRfc === MI_RFC) return importNomina(f, file);
  if (f.tipo === 'P') return importPagoProveedor(f, file);
  if (f.tipo === 'N') return { file: file.name, msg: '↪︎ Nómina de otra persona: no se registró' };
  if (!f.uuid) return { file: file.name, msg: '❌ Sin timbre fiscal (UUID)' };
  const { data: dup } = await sb.from('gastos').select('id').eq('cfdi_uuid', f.uuid).maybeSingle();
  if (dup) return { file: file.name, msg: `✓ Ya estaba: ${f.nombre} ${fmt(f.total)}`, id: dup.id };
  const sg = f.tipo === 'E' ? -1 : 1;
  const fact = {
    proveedor_rfc: f.rfc, proveedor_nombre: f.nombre, subtotal: sg * f.subtotal, descuento: f.descuento,
    iva: sg * f.iva, ieps: sg * f.ieps, ret_isr: f.retIsr, ret_iva: f.retIva, total: sg * f.total,
    iva_estimado: false, tiene_factura: true, cfdi_uuid: f.uuid, tipo_comprobante: f.tipo,
    forma_pago: f.forma, metodo_pago: f.metodo, uso_cfdi: f.uso, base_tasa0: f.base0, base_exento: f.baseEx,
  };
  let prov = S.provs[f.rfc];
  if (!prov) {
    await sb.from('gasto_proveedores').upsert({ rfc: f.rfc, nombre: f.nombre });
    prov = S.provs[f.rfc] = { rfc: f.rfc, nombre: f.nombre };
  }
  // ¿Hay un gasto capturado sin factura con el mismo monto (±$1) y fecha cercana?
  if (sg > 0) {
    const { data: cands } = await sb.from('gastos').select('id,fecha,total,subcategoria_id,negocio,descripcion').is('cfdi_uuid', null)
      .gte('total', f.total - 1).lte('total', f.total + 1).gte('fecha', addDays(f.fecha, -15)).lte('fecha', addDays(f.fecha, 15));
    if (cands?.length) {
      const dist = (c) => Math.abs(new Date(c.fecha) - new Date(f.fecha));
      const c = cands.sort((x, y) => dist(x) - dist(y))[0];
      const { error } = await sb.from('gastos').update({ ...fact, revisar: null }).eq('id', c.id);
      if (error) return { file: file.name, msg: '❌ ' + error.message };
      if (!prov.subcategoria_default_id && c.subcategoria_id) {
        await sb.from('gasto_proveedores').update({ subcategoria_default_id: c.subcategoria_id, negocio_default: c.negocio }).eq('rfc', f.rfc).is('subcategoria_default_id', null);
      }
      return { file: file.name, msg: `🔗 Ligada a tu gasto del ${c.fecha}: ${f.nombre} · IVA exacto ${fmt(f.iva)}`, id: c.id };
    }
  }
  const row = {
    ...fact, fecha: f.fecha, origen: 'factura', descripcion: f.conceptos,
    negocio: prov.negocio_default || 'Zestori', subcategoria_id: prov.subcategoria_default_id || null,
    revisar: prov.subcategoria_default_id ? null : 'Proveedor nuevo: elige el concepto',
  };
  const { data, error } = await sb.from('gastos').insert(row).select('id').single();
  if (error) return { file: file.name, msg: '❌ ' + error.message };
  return { file: file.name, msg: row.revisar ? `⚠️ Nueva, por clasificar: ${f.nombre} ${fmt(f.total)}` : `➕ Nueva: ${f.nombre} ${fmt(f.total)} → ${subName(row.subcategoria_id)}`, id: data.id };
}
async function subirXml(e, res) {
  const files = [...e.target.files]; if (!files.length) return;
  $(res).innerHTML = `<div class="row muted">Procesando ${files.length} archivo(s)…</div>`;
  const out = [];
  for (const file of files) out.push(await importXml(file));
  e.target.value = '';
  $(res).innerHTML = out.map((r) => `<div class="row" ${r.ing ? `data-ing="${r.ing}"` : `data-id="${r.id || ''}"`}><div class="tx"><div>${esc(r.msg)}</div><small>${esc(r.file)}</small></div></div>`).join('');
  S.yearRows = null; S.ingresos = null; await loadCatalogs();
  if (currentTab === 'ingresos') renderIngresos();
}
$('#xml-input').addEventListener('change', (e) => subirXml(e, '#xml-result'));
$('#i-xml').addEventListener('change', (e) => subirXml(e, '#i-xml-result'));

// ---------- exportar CSV ----------
$('#btn-csv').addEventListener('click', async () => {
  const [a, b] = range($('#x-periodo').value);
  const rows = await fetchAll(() => sb.from('gastos').select('*').gte('fecha', a).lte('fecha', b).order('fecha'));
  const head = ['Fecha', 'Negocio', 'Categoría', 'Concepto', 'Proveedor', 'RFC', 'Descripción', 'Subtotal', 'IVA', 'IEPS', 'Ret ISR', 'Ret IVA', 'Total', 'IVA estimado', 'Factura', 'UUID', 'Por revisar', 'Notas'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((g) => [g.fecha, g.negocio, catOf(g.subcategoria_id)?.nombre, subName(g.subcategoria_id), g.proveedor_nombre, g.proveedor_rfc, g.descripcion,
    g.subtotal, g.iva, g.ieps, g.ret_isr, g.ret_iva, g.total, g.iva_estimado ? 'sí' : 'no', g.tiene_factura ? 'sí' : 'no', g.cfdi_uuid, g.revisar, g.notas].map(q).join(','));
  const blob = new Blob(['﻿' + [head.map(q).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const a2 = document.createElement('a'); a2.href = URL.createObjectURL(blob); a2.download = `gastos-${$('#x-periodo').value.slice(1)}.csv`; a2.click();
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
