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

const S = { cats: {}, subs: {}, subList: [], provs: {}, provByName: {}, yearRows: null, sheet: null, rSel: null };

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
  showSync(); flushQueue(); renderQuick(); renderToday(); initFilters();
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
const TITLES = { capturar: 'Capturar', gastos: 'Gastos', reportes: 'Reportes', facturas: 'Facturas' };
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
['#today-list', '#gastos-list', '#pend-box', '#xml-result'].forEach((s) => $(s).addEventListener('click', (e) => {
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
  const ok = rows.filter((g) => !g.revisar);
  const tot = ok.reduce((s, g) => s + Number(g.total), 0), sinF = ok.filter((g) => !g.tiene_factura).length;
  $('#gastos-sum').innerHTML = `<span>${ok.length} gastos · ${sinF} sin factura</span><b>${fmt(tot)}</b>`;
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
  S.yearRows = await fetchAll(() => sb.from('gastos').select('fecha,negocio,subcategoria_id,total,iva,tiene_factura').is('revisar', null).gte('fecha', `${y}-01-01`).order('id'));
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
      `<div data-sub="${sid}"><span>${esc(subName(+sid))}</span><span>${fmt0(v)}</span></div>`).join('')}</div>` : '';
    return `<div class="bar ${sel ? 'sel' : ''}" data-cat="${id}"><div class="top"><span>${esc((x.c?.icono || '') + ' ' + (x.c?.nombre || 'Sin categoría'))}</span><span>${fmt0(x.total)}</span></div>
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
  const conceptos = kids(root, 'Conceptos').flatMap((x) => kids(x, 'Concepto')).map((c) => at(c, 'Descripcion').trim());
  const tfd = doc.getElementsByTagNameNS('*', 'TimbreFiscalDigital')[0];
  return {
    tipo: at(root, 'TipoDeComprobante'), fecha: at(root, 'Fecha').slice(0, 10),
    subtotal: +at(root, 'SubTotal') || 0, descuento: +at(root, 'Descuento') || 0, total: +at(root, 'Total') || 0,
    forma: at(root, 'FormaPago'), metodo: at(root, 'MetodoPago'), uso: at(rc, 'UsoCFDI'),
    rfc: at(em, 'Rfc'), nombre: at(em, 'Nombre'), iva: r2(iva), ieps: r2(ieps), retIsr: r2(retIsr), retIva: r2(retIva),
    conceptos: conceptos.join(' · ').slice(0, 300), uuid: at(tfd, 'UUID').toLowerCase(),
  };
}
const addDays = (d, n) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };

async function importXml(file) {
  let f;
  try { f = parseCfdi(await file.text()); } catch (e) { return { file: file.name, msg: '❌ ' + e.message }; }
  if (f.tipo === 'P' || f.tipo === 'N') return { file: file.name, msg: `↪︎ ${f.tipo === 'P' ? 'Complemento de pago' : 'Nómina'}: no es gasto` };
  if (!f.uuid) return { file: file.name, msg: '❌ Sin timbre fiscal (UUID)' };
  const { data: dup } = await sb.from('gastos').select('id').eq('cfdi_uuid', f.uuid).maybeSingle();
  if (dup) return { file: file.name, msg: `✓ Ya estaba: ${f.nombre} ${fmt(f.total)}`, id: dup.id };
  const sg = f.tipo === 'E' ? -1 : 1;
  const fact = {
    proveedor_rfc: f.rfc, proveedor_nombre: f.nombre, subtotal: sg * f.subtotal, descuento: f.descuento,
    iva: sg * f.iva, ieps: sg * f.ieps, ret_isr: f.retIsr, ret_iva: f.retIva, total: sg * f.total,
    iva_estimado: false, tiene_factura: true, cfdi_uuid: f.uuid, tipo_comprobante: f.tipo,
    forma_pago: f.forma, metodo_pago: f.metodo, uso_cfdi: f.uso,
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
$('#xml-input').addEventListener('change', async (e) => {
  const files = [...e.target.files]; if (!files.length) return;
  $('#xml-result').innerHTML = `<div class="row muted">Procesando ${files.length} archivo(s)…</div>`;
  const out = [];
  for (const file of files) out.push(await importXml(file));
  e.target.value = '';
  $('#xml-result').innerHTML = out.map((r) => `<div class="row" data-id="${r.id || ''}"><div class="tx"><div>${esc(r.msg)}</div><small>${esc(r.file)}</small></div></div>`).join('');
  S.yearRows = null; await loadCatalogs();
});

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
