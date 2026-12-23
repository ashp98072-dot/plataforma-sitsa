// MIL-ACEL-CIERRE-01 P0-B (R09) — Respaldo y restauración COMPLETOS del esquema consolidado de Milenium con datos SINTÉTICOS.
// Laboratorio DESECHABLE: instancia ORIGEN (con los datos de los recorridos consolidados) → mariadb-dump → instancia DESTINO INDEPENDIENTE (otro servidor).
// No toca respaldos de negocio ni servidores de producción. NO es una recuperación acreditada de producción.
//
// Uso (CI):    R09_ORIGEN_PORT=3417 R09_DESTINO_PORT=3418 R09_BASE=<nombre> R09_DUMP_MODO=docker R09_IMAGEN=<imagen 11.8.9> R09_EXIGIR_11_8_9=SI node scripts/ci/integracion/respaldo-restauracion-lab.mjs
// Uso (local): R09_ORIGEN_PORT=3416 R09_DESTINO_PORT=3407 R09_BASE=<nombre> node scripts/ci/integracion/respaldo-restauracion-lab.mjs     (mariadb-dump y mariadb locales)
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, statSync, openSync, closeSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import mysql from 'mysql2/promise';

const env = (k, d) => process.env[k] ?? d;
const HOST = '127.0.0.1';
const PO = Number(env('R09_ORIGEN_PORT', 0)), PD = Number(env('R09_DESTINO_PORT', 0));
const BASE = env('R09_BASE', '');
const SALIDA = resolve(env('R09_SALIDA', 'artifacts/r09'));
const MODO = env('R09_DUMP_MODO', 'local');          // local | docker
const IMAGEN = env('R09_IMAGEN', '');
if (!PO || !PD || PO === PD) throw Error('R09: defina R09_ORIGEN_PORT y R09_DESTINO_PORT distintos (dos instancias independientes).');
if (!/^mil04_lab_[a-f0-9]{32}$/.test(BASE)) throw Error('R09: R09_BASE debe ser una base desechable del laboratorio (mil04_lab_<hex32>).');
if (MODO === 'docker' && !IMAGEN) throw Error('R09: R09_IMAGEN requerida con R09_DUMP_MODO=docker.');
const nombreOk = n => n === BASE || /^r09_[a-z0-9_]{3,40}$/.test(n);
mkdirSync(SALIDA, { recursive: true });

const informe = { base: BASE, inicio: new Date().toISOString(), versiones: {}, tiempos: {}, respaldo: {}, controles: [], fallas: [] };
const ms = t0 => Math.round(performance.now() - t0);
const ok = (id, descripcion, cumple, detalle = '') => { informe.controles.push({ id, descripcion, cumple: Boolean(cumple), detalle: String(detalle).slice(0, 600) }); if (!cumple) informe.fallas.push(id); console.log(`${cumple ? 'OK   ' : 'FALLA'} ${id} ${descripcion}${detalle && !cumple ? ' → ' + String(detalle).slice(0, 300) : ''}`); };
const sha256 = f => createHash('sha256').update(readFileSync(f)).digest('hex');

const con = (port, db) => mysql.createConnection({ host: HOST, port, user: 'root', password: '', database: db, multipleStatements: false });
const Q = async (c, s, p = []) => (await c.query(s, p))[0];

// ---------- dump / restore mediante el cliente OFICIAL de la misma versión (docker con la imagen fijada en CI) ----------
function ejecutar(args, { entrada, salida } = {}) {
  const fdIn = entrada ? openSync(entrada, 'r') : 'ignore', fdOut = salida ? openSync(salida, 'w') : 'pipe';
  try {
    const r = MODO === 'docker'
      ? spawnSync('docker', ['run', '--rm', '-i', '--network', 'host', IMAGEN, ...args], { stdio: [fdIn, fdOut, 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28 })
      : spawnSync(args[0], args.slice(1), { stdio: [fdIn, fdOut, 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28 });
    return { status: r.status, stderr: r.stderr ?? '', stdout: r.stdout ?? '' };
  } finally { if (typeof fdIn === 'number') closeSync(fdIn); if (typeof fdOut === 'number') closeSync(fdOut); }
}
const cli = (bin) => (MODO === 'docker' ? bin : env(bin === 'mariadb-dump' ? 'R09_DUMP_CLI' : 'R09_CLI', bin));
function respaldar(db, archivo) {
  if (!nombreOk(db)) throw Error('Base no desechable');
  return ejecutar([cli('mariadb-dump'), '--no-defaults', '-h', HOST, '-P', String(PO), '-uroot', '--single-transaction', '--routines', '--triggers', '--events', '--hex-blob', '--default-character-set=utf8mb4', '--skip-lock-tables', db], { salida: archivo });
}
function restaurar(db, archivo) {
  if (!nombreOk(db)) throw Error('Base no desechable');
  return ejecutar([cli('mariadb'), '--no-defaults', '-h', HOST, '-P', String(PD), '-uroot', '--default-character-set=utf8mb4', db], { entrada: archivo });
}
/** Control previo a restaurar: huella SHA-256 del manifiesto + marcador de volcado completo. */
function verificarRespaldo(archivo, manifiesto) {
  const txt = readFileSync(archivo, 'utf8');
  const completo = /-- Dump completed on /.test(txt.slice(-400));
  const huella = sha256(archivo);
  return { completo, huella, coincide: huella === manifiesto.sha256, tamano: statSync(archivo).size === manifiesto.bytes };
}

// ---------- inventario / huellas ----------
async function tablasBase(c, db) { return (await Q(c, "SELECT table_name n FROM information_schema.tables WHERE table_schema=? AND table_type='BASE TABLE' ORDER BY 1", [db])).map(r => r.n); }
async function inventario(c, db) {
  const f = async (s) => (await Q(c, s, [db])).map(r => JSON.stringify(Object.values(r))).sort();
  return {
    tablas: await tablasBase(c, db),
    columnas: await f("SELECT table_name, column_name, column_type, is_nullable, COALESCE(column_default,'∅'), extra, COALESCE(collation_name,'') FROM information_schema.columns WHERE table_schema=? ORDER BY 1,2"),
    indices: await f("SELECT table_name, index_name, seq_in_index, column_name, non_unique, COALESCE(sub_part,0) FROM information_schema.statistics WHERE table_schema=? ORDER BY 1,2,3"),
    restricciones: await f("SELECT table_name, constraint_name, constraint_type FROM information_schema.table_constraints WHERE table_schema=? ORDER BY 1,2"),
    clavesForaneas: await f("SELECT constraint_name, table_name, referenced_table_name, update_rule, delete_rule FROM information_schema.referential_constraints WHERE constraint_schema=? ORDER BY 1,2"),
    disparadores: await f("SELECT trigger_name, event_manipulation, action_timing, event_object_table, MD5(action_statement) FROM information_schema.triggers WHERE trigger_schema=? ORDER BY 1"),
    rutinas: await f("SELECT routine_name, routine_type, MD5(routine_definition) FROM information_schema.routines WHERE routine_schema=? ORDER BY 1"),
    vistas: await f("SELECT table_name, MD5(view_definition) FROM information_schema.views WHERE table_schema=? ORDER BY 1"),
  };
}
async function conteos(c, tablas) { const o = {}; for (const t of tablas) o[t] = Number((await Q(c, `SELECT COUNT(*) n FROM \`${t}\``))[0].n); return o; }
/** Huella de contenido por tabla: XOR y suma de MD5 por fila sobre las columnas NO generadas (CHECKSUM TABLE incluye columnas VIRTUAL y varía entre instancias aun con filas idénticas). */
async function huellas(c, tablas, db) {
  const o = {};
  for (const t of tablas) {
    const cols = await Q(c, "SELECT column_name n, data_type d FROM information_schema.columns WHERE table_schema=? AND table_name=? AND (extra NOT LIKE '%VIRTUAL%' AND extra NOT LIKE '%GENERATED%') ORDER BY ordinal_position", [db, t]);
    if (!cols.length) { o[t] = 'sin-columnas'; continue; }
    const expr = cols.map(k => /blob|binary/i.test(k.d) ? `IFNULL(HEX(\`${k.n}\`),'∅')` : `IFNULL(CAST(\`${k.n}\` AS CHAR),'∅')`).join(", '\u0001', ");
    const r = (await Q(c, `SELECT COUNT(*) n, BIT_XOR(CAST(CONV(SUBSTR(MD5(CONCAT(${expr})),1,16),16,10) AS UNSIGNED)) x, SUM(CAST(CONV(SUBSTR(MD5(CONCAT(${expr})),17,8),16,10) AS UNSIGNED)) s FROM \`${t}\``))[0];
    o[t] = `${r.n}:${r.x}:${r.s}`;
  }
  return o;
}
async function autoIncrement(c, db) { return Object.fromEntries((await Q(c, "SELECT table_name n, auto_increment a FROM information_schema.tables WHERE table_schema=? AND auto_increment IS NOT NULL ORDER BY 1", [db])).map(r => [r.n, String(r.a)])); }
/** Saldos por empresa/entidad/cuenta del Mayor y totales (conteo + suma de CADA columna decimal) por (tabla, empresa): auxiliares, bancos, CxC, CxP, tesorería… */
async function saldosContables(c, db) {
  const mayor = (await Q(c, "SELECT empresa_id e, entidad_id n, cuenta_id k, ROUND(SUM(debe),2) d, ROUND(SUM(haber),2) h FROM cont_asiento_detalle GROUP BY 1,2,3 ORDER BY 1,2,3")).map(r => `${r.e}|${r.n}|${r.k}|${r.d}|${r.h}`);
  const descuadrados = Number((await Q(c, "SELECT COUNT(*) n FROM (SELECT asiento_id FROM cont_asiento_detalle GROUP BY asiento_id HAVING ROUND(SUM(debe)-SUM(haber),2)<>0) x"))[0].n);
  const tot = (await Q(c, "SELECT ROUND(SUM(debe),2) d, ROUND(SUM(haber),2) h, COUNT(*) n FROM cont_asiento_detalle"))[0];
  const conEmpresa = (await Q(c, "SELECT DISTINCT t.table_name n FROM information_schema.tables t JOIN information_schema.columns k ON k.table_schema=t.table_schema AND k.table_name=t.table_name AND k.column_name='empresa_id' WHERE t.table_schema=? AND t.table_type='BASE TABLE' ORDER BY 1", [db])).map(r => r.n);
  const aux = {};
  for (const t of conEmpresa) {
    const dec = (await Q(c, "SELECT column_name n FROM information_schema.columns WHERE table_schema=? AND table_name=? AND data_type='decimal' ORDER BY 1", [db, t])).map(r => r.n);
    const sumas = dec.map(d => `ROUND(COALESCE(SUM(\`${d}\`),0),4) AS \`s_${d}\``).join(', ');
    const filas = await Q(c, `SELECT empresa_id AS e, COUNT(*) AS n${sumas ? ', ' + sumas : ''} FROM \`${t}\` GROUP BY empresa_id ORDER BY empresa_id`);
    aux[t] = filas.map(r => JSON.stringify(Object.values(r)));
  }
  return { mayor, descuadrados, tot: JSON.stringify(tot), aux };
}
async function integridadReferencial(c, db) {
  const fks = await Q(c, "SELECT k.constraint_name cn, k.table_name t, k.column_name col, k.referenced_table_name rt, k.referenced_column_name rcol, k.ordinal_position pos FROM information_schema.key_column_usage k WHERE k.table_schema=? AND k.referenced_table_name IS NOT NULL ORDER BY 1,2,6", [db]);
  const g = new Map(); for (const r of fks) { const id = `${r.t}|${r.cn}`; if (!g.has(id)) g.set(id, { t: r.t, rt: r.rt, cols: [] }); g.get(id).cols.push([r.col, r.rcol]); }
  let verificadas = 0; const huerfanas = [];
  for (const [id, f] of g) {
    const on = f.cols.map(([a, b]) => `c.\`${a}\` <=> p.\`${b}\``).join(' AND '), nn = f.cols.map(([a]) => `c.\`${a}\` IS NOT NULL`).join(' AND ');
    const n = Number((await Q(c, `SELECT COUNT(*) n FROM \`${f.t}\` c LEFT JOIN \`${f.rt}\` p ON ${on} WHERE ${nn} AND p.\`${f.cols[0][1]}\` IS NULL`))[0].n);
    verificadas++; if (n) huerfanas.push(`${id}:${n}`);
  }
  return { verificadas, huerfanas };
}
async function aislamiento(c) {
  // Ninguna fila de contabilidad apunta a una entidad de OTRA empresa (par empresa/entidad inexistente en cont_entidades).
  const cruzadas = {};
  for (const t of ['cont_asientos', 'cont_asiento_detalle', 'cont_cuentas', 'cont_periodos', 'cont_ejercicios']) {
    cruzadas[t] = Number((await Q(c, `SELECT COUNT(*) n FROM \`${t}\` x LEFT JOIN cont_entidades e ON e.id=x.entidad_id AND e.empresa_id=x.empresa_id WHERE e.id IS NULL`))[0].n);
  }
  // Cuentas del detalle pertenecen a la misma empresa/entidad que el asiento.
  const detalleAjeno = Number((await Q(c, "SELECT COUNT(*) n FROM cont_asiento_detalle d JOIN cont_cuentas k ON k.id=d.cuenta_id WHERE k.empresa_id<>d.empresa_id OR k.entidad_id<>d.entidad_id"))[0].n);
  return { cruzadas, detalleAjeno };
}
const dif = (a, b) => { const sa = new Set(a), sb = new Set(b); return { soloOrigen: a.filter(x => !sb.has(x)), soloDestino: b.filter(x => !sa.has(x)) }; };
function compararObjetos(a, b) { const m = {}; for (const k of Object.keys(a)) { const d = Array.isArray(a[k]) ? dif(a[k], b[k]) : null; if (d && (d.soloOrigen.length || d.soloDestino.length)) m[k] = { soloOrigen: d.soloOrigen.slice(0, 5), soloDestino: d.soloDestino.slice(0, 5), nOrigen: d.soloOrigen.length, nDestino: d.soloDestino.length }; } return m; }
function igualesMapa(a, b) { const claves = new Set([...Object.keys(a), ...Object.keys(b)]); return [...claves].filter(k => String(a[k]) !== String(b[k])); }

async function crearBaseDestino(admin, nombre, origenAdmin) {
  if (!nombreOk(nombre)) throw Error('Base no desechable');
  const [cs] = await Q(origenAdmin, "SELECT default_character_set_name cs, default_collation_name co FROM information_schema.schemata WHERE schema_name=?", [BASE]);
  await admin.query(`DROP DATABASE IF EXISTS \`${nombre}\``);
  await admin.query(`CREATE DATABASE \`${nombre}\` CHARACTER SET ${cs.cs} COLLATE ${cs.co}`);
}
async function medirBase(c, db) {
  const inv = await inventario(c, db);
  return { inv, conteos: await conteos(c, inv.tablas), huellas: await huellas(c, inv.tablas, db), ai: await autoIncrement(c, db), saldos: await saldosContables(c, db) };
}
const sumaFilas = o => Object.values(o).reduce((s, n) => s + n, 0);

// =========================================================================================================================================
const adminO = await con(PO), adminD = await con(PD);
try {
  const vO = (await Q(adminO, 'SELECT VERSION() v, @@hostname h, @@datadir d'))[0], vD = (await Q(adminD, 'SELECT VERSION() v, @@hostname h, @@datadir d'))[0];
  informe.versiones = { origen: vO.v, destino: vD.v };
  ok('R09-00a', 'las dos instancias son independientes (puerto, y host o directorio de datos distintos)', PO !== PD && (vO.h !== vD.h || vO.d !== vD.d), `${vO.h}:${vO.d} vs ${vD.h}:${vD.d}`);
  if (env('R09_EXIGIR_11_8_9') === 'SI') ok('R09-00b', 'ambas instancias son MariaDB 11.8.9', /^11\.8\.9-MariaDB/.test(vO.v) && /^11\.8\.9-MariaDB/.test(vD.v), `${vO.v} / ${vD.v}`);
  const existeDestino = Number((await Q(adminD, 'SELECT COUNT(*) n FROM information_schema.schemata WHERE schema_name=?', [BASE]))[0].n);
  ok('R09-00c', 'el destino NO contiene la base de origen antes de restaurar (instancia limpia)', existeDestino === 0);

  const O = await con(PO, BASE);
  const m0 = await medirBase(O, BASE);
  informe.origen = { tablas: m0.inv.tablas.length, filas: sumaFilas(m0.conteos), indices: m0.inv.indices.length, clavesForaneas: m0.inv.clavesForaneas.length, disparadores: m0.inv.disparadores.length, asientos: m0.conteos.cont_asientos ?? null, lineasMayor: m0.conteos.cont_asiento_detalle ?? null };
  ok('R09-01', 'el origen contiene datos sintéticos de todos los dominios (empresas, facturas, cobros, CxP, bancos, tesorería, asientos, fiscal, autorizaciones, historial)', ['empresas', 'fact_facturas', 'fact_cobros', 'cxp_facturas', 'cont_asientos', 'cont_asiento_detalle', 'cont_cuentas', 'cont_fiscal_asignaciones'].every(t => (m0.conteos[t] ?? 0) > 0) && m0.inv.tablas.length > 100, JSON.stringify({ t: m0.inv.tablas.length, f: informe.origen.filas }));
  const dominios = { empresas: ['empresas', 'cont_entidades'], facturas: ['fact_facturas'], cobros: ['fact_cobros'], cxp: ['cxp_facturas'], bancos: ['tes_cuentas_bancarias'], tesoreria: ['tes_cheques', 'tes_desembolsos'], asientos: ['cont_asientos'], fiscal: ['cont_fiscal_asignaciones'], autorizaciones: ['cont_autorizaciones_contenido_lab'] };
  informe.dominios = Object.fromEntries(Object.entries(dominios).map(([k, ts]) => [k, ts.map(t => `${t}=${m0.conteos[t] ?? 'ausente'}`)]));

  // ---------- respaldo ----------
  const archivo = join(SALIDA, 'respaldo.sql');
  let t0 = performance.now(); const rd = respaldar(BASE, archivo); informe.tiempos.respaldoMs = ms(t0);
  ok('R09-02a', 'mariadb-dump termina sin error', rd.status === 0, rd.stderr);
  const manifiesto = { sha256: sha256(archivo), bytes: statSync(archivo).size, base: BASE, tablas: m0.inv.tablas.length, versionOrigen: vO.v };
  writeFileSync(join(SALIDA, 'respaldo.manifiesto.json'), JSON.stringify(manifiesto, null, 2));
  informe.respaldo = manifiesto;
  const v0 = verificarRespaldo(archivo, manifiesto);
  ok('R09-02b', 'el respaldo íntegro pasa la verificación previa (huella SHA-256, tamaño y marcador de volcado completo)', v0.completo && v0.coincide && v0.tamano);

  // ---------- restauración en la instancia independiente ----------
  await crearBaseDestino(adminD, BASE, adminO);
  t0 = performance.now(); const rr = restaurar(BASE, archivo); informe.tiempos.restauracionMs = ms(t0);
  ok('R09-03', 'la restauración termina sin error en la instancia independiente', rr.status === 0, rr.stderr);
  const D = await con(PD, BASE);
  t0 = performance.now(); const m1 = await medirBase(D, BASE); informe.tiempos.verificacionMs = ms(t0);

  // (1) estructura
  const dEst = compararObjetos(m0.inv, m1.inv);
  ok('R09-04', 'tablas, columnas, índices, restricciones, claves foráneas, disparadores, rutinas y vistas idénticos', Object.keys(dEst).length === 0, JSON.stringify(dEst));
  informe.estructura = { tablas: m1.inv.tablas.length, indices: m1.inv.indices.length, restricciones: m1.inv.restricciones.length, clavesForaneas: m1.inv.clavesForaneas.length, disparadores: m1.inv.disparadores.length };
  // (2) conteos y huellas
  const dc = igualesMapa(m0.conteos, m1.conteos), dh = igualesMapa(m0.huellas, m1.huellas);
  ok('R09-05a', `conteos de filas idénticos en las ${m0.inv.tablas.length} tablas (${sumaFilas(m0.conteos)} filas)`, dc.length === 0, dc.slice(0, 8).join(','));
  ok('R09-05b', 'huella de contenido (XOR/suma de MD5 por fila, columnas no generadas) idéntica en todas las tablas', dh.length === 0, dh.slice(0, 8).join(','));
  // (3) integridad referencial
  const ir = await integridadReferencial(D, BASE), ir0 = await integridadReferencial(O, BASE);
  informe.integridad = { verificadas: ir.verificadas, huerfanasRestaurada: ir.huerfanas.length, huerfanasOrigen: ir0.huerfanas.length };
  ok('R09-06', `integridad referencial: ${ir.verificadas} claves foráneas verificadas; la restauración no crea huérfanos (restaurada = origen)`, ir.verificadas === m1.inv.clavesForaneas.length && JSON.stringify(ir.huerfanas) === JSON.stringify(ir0.huerfanas), `${ir.huerfanas} vs ${ir0.huerfanas}`);
  informe.integridad.huerfanasSembradas = ir0.huerfanas;   // preexistentes en el ORIGEN: el laboratorio siembra auxiliares sintéticos con FOREIGN_KEY_CHECKS=0 (auxOrigen); NO las crea la restauración
  const nuevos = ir.huerfanas.filter(x => !ir0.huerfanas.includes(x));
  ok('R09-06b', 'ninguna clave foránea tiene huérfanos distintos de los sembrados con FK desactivada en el origen sintético', nuevos.length === 0 && ir0.huerfanas.every(x => /^cxp_anticipo_devolucion_lab\|/.test(x)), ir0.huerfanas.join(','));
  // (4)(5) saldos, Mayor y auxiliares
  ok('R09-07a', 'saldos del Mayor por empresa/entidad/cuenta idénticos', JSON.stringify(m0.saldos.mayor) === JSON.stringify(m1.saldos.mayor), `${m0.saldos.mayor.length} vs ${m1.saldos.mayor.length}`);
  ok('R09-07b', 'partida doble: cero asientos descuadrados y totales debe/haber idénticos al origen', m1.saldos.descuadrados === 0 && m0.saldos.descuadrados === 0 && m0.saldos.tot === m1.saldos.tot, `${m1.saldos.descuadrados} ${m0.saldos.tot} ${m1.saldos.tot}`);
  const auxDif = Object.keys(m0.saldos.aux).filter(t => JSON.stringify(m0.saldos.aux[t]) !== JSON.stringify(m1.saldos.aux[t]));
  ok('R09-07c', `auxiliares y subsidiarias (conteo y sumas decimales por empresa) idénticos en ${Object.keys(m0.saldos.aux).length} tablas con empresa_id`, auxDif.length === 0, auxDif.slice(0, 6).join(','));
  // (6) historial
  const hist = m0.inv.tablas.filter(t => /(historial|bitacora|auditoria|evento|log|trazab|hist)/i.test(t));
  const histDif = hist.filter(t => m0.conteos[t] !== m1.conteos[t] || m0.huellas[t] !== m1.huellas[t]);
  informe.historial = { tablas: hist.length, filas: hist.reduce((s, t) => s + m0.conteos[t], 0) };
  ok('R09-08', `historial/bitácoras conservados (${hist.length} tablas, ${informe.historial.filas} filas, mismas huellas)`, hist.length > 0 && histDif.length === 0, histDif.join(','));
  // (9) aislamiento
  const ai0 = await aislamiento(O), ai1 = await aislamiento(D);
  ok('R09-09', 'aislamiento entre empresas: sin filas contables en entidades ajenas y sin cuentas ajenas en el detalle (igual que el origen)', JSON.stringify(ai0) === JSON.stringify(ai1) && Object.values(ai1.cruzadas).every(n => n === 0) && ai1.detalleAjeno === 0, JSON.stringify(ai1));
  const empresas = (await Q(D, 'SELECT id FROM empresas ORDER BY id')).map(r => r.id);
  ok('R09-09b', 'hay más de una empresa y cada una conserva su propio Mayor', empresas.length >= 2 && new Set(m1.saldos.mayor.map(x => x.split('|')[0])).size >= 2, JSON.stringify(empresas));
  // (8) continuidad de escritores: contadores AUTO_INCREMENT preservados
  const aiDif = igualesMapa(m0.ai, m1.ai);
  ok('R09-10a', `contadores AUTO_INCREMENT preservados (${Object.keys(m1.ai).length} tablas): los escritores continúan sin reutilizar ni saltar identificadores`, aiDif.length === 0, aiDif.slice(0, 8).join(','));
  await D.end();

  // (7) idempotencia: restaurar el MISMO respaldo otra vez (misma base) y en una base nueva → mismas huellas
  t0 = performance.now(); const rr2 = restaurar(BASE, archivo); informe.tiempos.reRestauracionMs = ms(t0);
  const D2 = await con(PD, BASE); const m2 = await medirBase(D2, BASE); await D2.end();
  ok('R09-11a', 'restaurar el mismo respaldo dos veces sobre la misma base es idempotente (mismas huellas y conteos)', rr2.status === 0 && igualesMapa(m1.huellas, m2.huellas).length === 0 && igualesMapa(m1.conteos, m2.conteos).length === 0 && JSON.stringify(m1.saldos.mayor) === JSON.stringify(m2.saldos.mayor), rr2.stderr);
  await crearBaseDestino(adminD, 'r09_idem', adminO);
  const rr3 = restaurar('r09_idem', archivo); const D3 = await con(PD, 'r09_idem'); const m3 = await medirBase(D3, 'r09_idem'); await D3.end();
  ok('R09-11b', 'restaurar en una base nueva produce las mismas huellas', rr3.status === 0 && igualesMapa(m1.huellas, m3.huellas).length === 0 && igualesMapa(m1.conteos, m3.conteos).length === 0, rr3.stderr);
  await adminD.query('DROP DATABASE IF EXISTS `r09_idem`');

  // (10) respaldos corruptos o incompletos
  const trunc = join(SALIDA, 'respaldo-truncado.sql'), flip = join(SALIDA, 'respaldo-alterado.sql');
  const buf = readFileSync(archivo);
  writeFileSync(trunc, buf.subarray(0, Math.floor(buf.length * 0.55)));
  const corte = Buffer.from(buf); const pos = corte.indexOf(Buffer.from('INSERT INTO `cont_asiento_detalle`'));
  const trozo = corte.subarray(pos, pos + 20000).toString('latin1'), mm = /(\d)\.\d\d,/.exec(trozo);   // un importe decimal dentro de una fila del Mayor
  if (pos < 0 || !mm) throw Error('R09: no se halló un importe del Mayor para alterar');
  const idx = pos + mm.index; corte[idx] = corte[idx] === 0x39 ? 0x31 : corte[idx] + 1;   // un solo dígito cambiado, misma longitud
  writeFileSync(flip, corte);
  const vt = verificarRespaldo(trunc, manifiesto), vf = verificarRespaldo(flip, manifiesto);
  ok('R09-12a', 'el control previo RECHAZA el respaldo truncado (huella, tamaño y marcador de volcado completo)', !vt.coincide && !vt.tamano && !vt.completo);
  ok('R09-12b', 'el control previo RECHAZA el respaldo alterado (misma longitud, un dígito cambiado: solo la huella lo detecta)', !vf.coincide && vf.tamano && vf.completo);
  // si alguien lo restaurara a pesar del control: nunca sobre la base buena, y la verificación posterior lo detecta
  for (const [id, f] of [['trunc', trunc], ['alt', flip]]) {
    const nombre = `r09_corrupto_${id}`; await crearBaseDestino(adminD, nombre, adminO);
    const rc = restaurar(nombre, f); const Dc = await con(PD, nombre); let detectado = rc.status !== 0;
    if (!detectado) { const mc = await medirBase(Dc, nombre); detectado = igualesMapa(m1.huellas, mc.huellas).length > 0 || igualesMapa(m1.conteos, mc.conteos).length > 0 || JSON.stringify(mc.saldos.mayor) !== JSON.stringify(m1.saldos.mayor); }
    await Dc.end(); await adminD.query(`DROP DATABASE IF EXISTS \`${nombre}\``);
    ok(`R09-12c-${id}`, `restaurar a la fuerza el respaldo ${id === 'trunc' ? 'truncado' : 'alterado'} en una base de prueba se DETECTA (error del cliente o huellas/saldos distintos)`, detectado, `estado cliente=${rc.status}`);
  }
  const D4 = await con(PD, BASE); const m4 = await medirBase(D4, BASE); await D4.end();
  ok('R09-12d', 'la base restaurada buena NO se alteró durante las pruebas de respaldos corruptos', igualesMapa(m1.huellas, m4.huellas).length === 0);

  // tiempos y tamaño
  informe.tiempos.tamanoRespaldoBytes = manifiesto.bytes;
  informe.tiempos.filasTotales = sumaFilas(m0.conteos);
  await O.end();
} catch (e) { ok('R09-ERR', 'el arnés terminó sin excepción', false, e?.stack ?? e); }
finally {
  if (env('R09_CONSERVAR_DESTINO') !== 'SI') await adminD.query(`DROP DATABASE IF EXISTS \`${BASE}\``).catch(() => {});   // el destino es desechable; se conserva solo para la prueba de continuidad de escritores
  for (const n of ['r09_idem', 'r09_corrupto_trunc', 'r09_corrupto_alt']) await adminD.query(`DROP DATABASE IF EXISTS \`${n}\``).catch(() => {});
  await adminO.end().catch(() => {}); await adminD.end().catch(() => {});
}
informe.fin = new Date().toISOString();
writeFileSync(join(SALIDA, 'informe.json'), JSON.stringify(informe, null, 2));
const t = informe.tiempos;
console.log(`\nR09: ${informe.controles.length - informe.fallas.length}/${informe.controles.length} controles · respaldo ${t.respaldoMs} ms · restauración ${t.restauracionMs} ms · verificación ${t.verificacionMs} ms · ${t.filasTotales} filas · ${t.tamanoRespaldoBytes} bytes · ${informe.versiones.origen} → ${informe.versiones.destino}`);
process.exitCode = informe.fallas.length ? 1 : 0;
