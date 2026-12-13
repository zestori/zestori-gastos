# Gastos Zestori

App web (PWA) para capturar gastos desde el iPhone y ver reportes por categoría, mes e IVA.
Sin build: HTML + CSS + JS puro. Datos en Supabase, proyecto **Track Arboles** (`acqmfaakzseuoyvgbefo`).

## Uso
- **Capturar:** toca un concepto (⛽ Gasolina, 🚗 Renta, 👷 Jornales…), escribe el monto y guarda. El IVA se estima con la tasa del concepto.
- **Facturas:** sube los XML del CFDI. Si hay un gasto capturado con el mismo monto (±$1, ±15 días), lo liga y pone el IVA/IEPS exactos; si no, lo crea con el concepto por defecto del proveedor. Proveedor nuevo → queda "Por revisar".
- **Ingresos:** facturas que tú emites (RFC LIOJ600329AGA). Cada una está *pendiente*, *pagada* (con fecha de pago) o *cancelada*. El resumen del mes muestra lo cobrado (base para la declaración: ingresos sin IVA, IVA cobrado, ISR e IVA retenidos), el acumulado del año, lo facturado y lo que falta por cobrar. "Todo el año" muestra la tabla mes por mes. Al subir tu XML emitido entra como pendiente; al subir su complemento de pago (tipo P) se marca pagada con la fecha del pago. Los recibos de nómina que recibes (pensión IMSS, tipo N) también van a Ingresos como `tipo = nomina`: se muestran aparte y no entran en la declaración mensual.
- **Declaración:** en Ingresos, "📄 Datos para la declaración del mes" muestra los campos de la declaración de IVA del SAT (IVA a cargo, IVA acreditable, determinación) y una referencia de ISR. Usa las mismas reglas que la precarga del SAT: facturas recibidas con uso G, no pagadas en efectivo, PUE por fecha de factura y PPD por fecha de su complemento de pago (`gasto_pagos`). Bases de tasa 0% y exentas salen de cada XML (`base_tasa0`, `base_exento`). También muestra el ISR de actividad empresarial y profesional (ingresos acumulados, deducciones de enero al mes, base gravable, impuesto causado con la tarifa 2026 del art. 96 acumulada y el ISR retenido del mes que hay que capturar).
- **Gastos / Reportes:** por mes, Zestori vs Personal, operativo vs financiero, IVA facturado vs estimado, tendencia de 12 meses por categoría o concepto.
- Sin señal, la captura se guarda en el iPhone y se envía al volver la conexión.

## Acceso
Entra con la cuenta de arboles.zestori.mx. Las tablas de gastos solo las puede ver un usuario con rol `admin` en `usuarios_autorizados` (RLS con `private.es_admin()`); nada es público.

## Tablas
`gastos`, `gasto_categorias` (tipo operativo / financiero / personal), `gasto_subcategorias` (`tasa_iva`, `rapido` = botón en la pantalla de captura), `gasto_proveedores` (RFC → concepto y negocio por defecto), vista `gastos_mensual`. `ingresos` (facturas emitidas: `estatus` pendiente/pagada/cancelada, `fecha_pago`).
Para agregar un botón de captura rápida: `update gasto_subcategorias set rapido = true where nombre = '…';`

## Desplegar
Netlify, carpeta raíz (`publish = "."`), sin comando de build.

## Probar local
`python3 -m http.server 8765` y abrir http://localhost:8765
