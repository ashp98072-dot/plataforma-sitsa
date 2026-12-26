// MIL-ACEL-HOSTINGER-03 P1 — Genera el GUION DE PRUEBAS MANUALES por módulo a partir de las comprobaciones que ya ejecutan los recorridos automatizados del artefacto de homologación
// (consolidado-navegador.mjs y capturas-f8.mjs). El guion NO inventa resultados: «Resultado esperado» es, literalmente, lo que el recorrido automatizado exige y supera en CI.
//   node scripts/hostinger/generar-guion-aceptacion.mjs [--verificar]
import { readFileSync, writeFileSync } from 'node:fs';
const arg = process.argv.slice(2), SALIDA = 'docs/MIL-ACEL/aceptacion-homologacion/GUION-PRUEBAS-MANUALES.csv';
const MODULOS = [   // [patrón de la sección, módulo funcional]
  [/CIERRE-11 cierre/, 'Contabilidad — cierre contable'], [/CIERRE-11 canecas/, 'Operaciones de canecas (inventario FIFO)'], [/Proveedores vs Mayor|F06|O05|C02|C06|CIERRE-03 gastos/, 'Compras y Cuentas por Pagar'],
  [/Bancos vs Mayor|G11|E11|G14|D11\/D12/, 'Tesorería y Bancos'], [/Compras y ventas|D05|D01|D04|D24/, 'Facturación y Cuentas por Cobrar'], [/E13|E08|E04/, 'Cuentas por Cobrar (cuotas, compensaciones, crédito)'],
  [/G01|A09|P0-C|A14/, 'Seguridad: permisos, B1 y segregación de funciones'], [/N05|CIERRE-02/, 'Estados financieros'], [/A10|O07|P0-B/, 'Reglas y vigencias fiscales'],
  [/J01|K01|B05|CIERRE-09/, 'Caja chica, fondos, activos y partidas recurrentes'], [/CIERRE-03 recuperación/, 'Facturación — recuperación de certificación (simulada)'],
];
const modulo = (s) => MODULOS.find(([re]) => re.test(s))?.[1] ?? 'Contabilidad — otros';
const CODIGO = {"Contabilidad — cierre contable": "CIE", "Operaciones de canecas (inventario FIFO)": "CAN", "Compras y Cuentas por Pagar": "CXP", "Tesorería y Bancos": "TES", "Facturación y Cuentas por Cobrar": "FAC", "Cuentas por Cobrar (cuotas, compensaciones, crédito)": "CXC", "Seguridad: permisos, B1 y segregación de funciones": "SEG", "Estados financieros": "EST", "Reglas y vigencias fiscales": "FIS", "Caja chica, fondos, activos y partidas recurrentes": "CAJ", "Facturación — recuperación de certificación (simulada)": "REC", "Reportes Semanales → Facturación → CxC → Tesorería → Mayor": "REP", "Contabilidad — otros": "CON"};
const csv = (v) => `"${String(v).replaceAll('"', '""')}"`;
const filas = [];
const nav = readFileSync('scripts/ci/integracion/consolidado-navegador.mjs', 'utf8').split('\n');
let seccion = 'General';
for (const [i, l] of nav.entries()) {
  const s = /enSeccion\('([^']+)'/.exec(l); if (s) seccion = s[1];
  const m = /\bcheck\('((?:[^'\\]|\\.)+)'/.exec(l);
  if (m) filas.push({ mod: modulo(seccion), seccion, texto: m[1].replaceAll("\\'", "'"), ref: `consolidado-navegador.mjs:${i + 1}`, rol: /con92Edicion|segregaci|independiente|no puede autorizar/i.test(l + m[1]) ? 'u92 Autorizador / u94 Aprobador' : 'u91 Contador A' });
}
const f8 = readFileSync('scripts/ci/rep-sem/capturas-f8.mjs', 'utf8').split('\n');
for (const [i, l] of f8.entries()) { const m = /\bmarca\("(I\d+[a-z]?)", .*?, [`"](.+?)[`"]\);?\s*$/.exec(l); if (m) filas.push({ mod: 'Reportes Semanales → Facturación → CxC → Tesorería → Mayor', seccion: `F8 ${m[1]}`, texto: m[2].replace(/\$\{[^}]+\}/g, '…'), ref: `capturas-f8.mjs:${i + 1}`, rol: 'lab.admin / lab.aprobador (REP-SEM)' }); }
const cifras = (t) => [...new Set(t.match(/Q?\s?\d[\d,]*\.\d{2}\b|\bQ\d[\d,]*\b|\b\d{1,3}(?:,\d{3})+\b/g) ?? [])].join(' · ');
const cab = ['ID', 'Módulo', 'Sección del recorrido', 'Rol de ejecución (sugerido)', 'Operación y resultado esperado', 'Cifras de control citadas', 'Resultado obtenido (completar)', 'Aprueba / Rechaza', 'Referencia automatizada'];
const salida = [cab.map(csv).join(',')];
filas.sort((a, b) => a.mod.localeCompare(b.mod, 'es') || a.ref.localeCompare(b.ref, undefined, { numeric: true }));
const contador = {};
for (const f of filas) { const pref = CODIGO[f.mod]; contador[f.mod] = (contador[f.mod] ?? 0) + 1; salida.push([`${pref}-${String(contador[f.mod]).padStart(3, '0')}`, f.mod, f.seccion, f.rol, f.texto, cifras(f.texto), '', '', f.ref].map(csv).join(',')); }
const texto = '\ufeff' + salida.join('\n') + '\n';
if (arg.includes('--verificar')) { const actual = readFileSync(SALIDA, 'utf8'); if (actual !== texto) { console.error('El guion está desactualizado: ejecute node scripts/hostinger/generar-guion-aceptacion.mjs'); process.exit(1); } console.log(`guion vigente (${filas.length} filas)`); }
else { writeFileSync(SALIDA, texto); console.log(`${filas.length} filas en ${SALIDA}`); const por = {}; for (const f of filas) por[f.mod] = (por[f.mod] ?? 0) + 1; console.table(por); }
