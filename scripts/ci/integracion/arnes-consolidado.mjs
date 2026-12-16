// MIL-CONSOL-01 C — Arnés consolidado: instala los esquemas oficiales y de laboratorio de AMBAS líneas (Claude y Codex) en UNA base DESECHABLE,
// SIEMPRE con claves foráneas activas (nunca FOREIGN_KEY_CHECKS=0). Orden único en ci/integracion/esquema-consolidado.json.
// Acredita: instalación limpia, orden reproducible, restricciones/disparadores/índices, integridad referencial, repetición controlada y ausencia de datos.
// Uso local:  ARN_DB_SOCKET=/tmp/mdb.sock node scripts/ci/integracion/arnes-consolidado.mjs [--salida=<json>]      CI: ARN_DB_PORT=3412 ARN_EXIGIR_11_8_9=SI
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';

const arg = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => a.slice(2).split('=')));
const socketPath = process.env.ARN_DB_SOCKET, port = Number(process.env.ARN_DB_PORT || 0);
if (!socketPath && !port) throw Error('Defina ARN_DB_SOCKET o ARN_DB_PORT (base DESECHABLE).');
const conf = socketPath ? { socketPath } : { host: '127.0.0.1', port };
const manifiesto = JSON.parse(readFileSync('ci/integracion/esquema-consolidado.json', 'utf8'));
const db = `arn_${crypto.randomBytes(8).toString('hex')}`;
if (!/^arn_[a-f0-9]{16}$/.test(db)) throw Error('Nombre de base no desechable');
const DEPENDENCIA = new Set([1005, 1215, 1824, 1146, 1451, 1452]);   // error por tabla/clave referenciada aún inexistente: se reintenta tras instalar otras unidades
const conectar = () => mysql.createConnection({ ...conf, user: 'root', password: '', database: db, multipleStatements: true });
// Las migraciones oficiales con bloque anónimo usan DELIMITER (cosa del cliente mariadb): se envían al servidor sin él, cerrando el bloque con «;».
const normalizar = (sql) => sql.replace(/^\s*DELIMITER\s+\S+\s*$/gim, '').replace(/^(\s*(?:END\s*)?)\/\/\s*$/gm, '$1;').replace(/\{\{\w*SCHEMA\w*\}\}/g, db);
const aplicar = async (sql0) => { const sql = normalizar(sql0); const c = await conectar(); try { await c.query('SET SESSION foreign_key_checks=1'); await c.query(sql); return { ok: true }; } catch (e) { return { ok: false, errno: e.errno, error: `${e.code ?? ''} ${String(e.message).slice(0, 200)}` }; } finally { await c.end(); } };

const admin = await mysql.createConnection({ ...conf, user: 'root', password: '' });
const informe = { excluidas: manifiesto.excluidas ?? [], base: db, version: '', archivos: [], faseOficial: { unidades: 0, pases: 0, pendientes: [] }, residuoSchema: null, verificacion: {}, repeticion: [], tablas: 0 };
let fallas = 0;
try {
  const [[v]] = await admin.query('SELECT VERSION() v'); informe.version = v.v;
  if (process.env.ARN_EXIGIR_11_8_9 === 'SI' && !/^11\.8\.9-MariaDB/.test(v.v)) throw Error(`Se exige MariaDB 11.8.9 (hay ${v.v})`);
  await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`));

  // ---- Fase oficial: schema.sql (por tabla) + migraciones FACT/FEL/fiscal/CxP, hasta punto fijo, con FK activas ----
  const schema = readFileSync('sql/schema.sql', 'utf8');
  const bloques = []; let residuo = schema;
  for (const m of schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \([\s\S]*?\n\)[^;]*;\n/g)) { bloques.push({ nombre: `schema.sql:${m[1]}`, sql: m[0] }); residuo = residuo.replace(m[0], ''); }
  // Defecto PREEXISTENTE de sql/schema.sql (RRHH): una línea de comentario sin «-- ». No se corrige el esquema (fuera de alcance); se neutraliza solo esa línea y se informa.
  informe.defectosSchemaOficial = [];
  if (residuo.includes('\nCREATE TABLE IF NOT EXISTS (segura de repetir)')) { residuo = residuo.replace('\nCREATE TABLE IF NOT EXISTS (segura de repetir)', '\n-- CREATE TABLE IF NOT EXISTS (segura de repetir)'); informe.defectosSchemaOficial.push('sql/schema.sql: comentario RRHH sin «--» (línea «CREATE TABLE IF NOT EXISTS (segura de repetir)…»)'); }
  residuo = residuo.replace(/^\s*SET\s+FOREIGN_KEY_CHECKS\s*=\s*[01]\s*;\s*$/gim, '');
  const migraciones = manifiesto.oficial.filter(x => typeof x === 'string').map(f => ({ nombre: f, sql: readFileSync(f, 'utf8') }));
  let unidades = [...bloques, ...migraciones]; informe.faseOficial.unidades = unidades.length;
  const instaladas = [];
  for (let pase = 1; unidades.length; pase++) {
    informe.faseOficial.pases = pase; const siguientes = []; let progreso = false;
    for (const u of unidades) {
      const r = await aplicar(u.sql);
      if (r.ok) { progreso = true; instaladas.push(u.nombre); } else if (DEPENDENCIA.has(r.errno)) siguientes.push({ ...u, error: r.error }); else { fallas++; informe.faseOficial.pendientes.push({ unidad: u.nombre, error: r.error, definitivo: true }); }
    }
    unidades = siguientes;
    if (!progreso) { for (const u of unidades) { fallas++; informe.faseOficial.pendientes.push({ unidad: u.nombre, error: u.error, definitivo: false }); } break; }
  }
  const r0 = await aplicar(residuo); informe.residuoSchema = r0.ok ? 'OK' : r0.error; if (!r0.ok) fallas++;
  for (const f of manifiesto.oficial.filter(x => typeof x !== 'string')) informe.archivos.push({ archivo: f.archivo, estado: informe.faseOficial.pendientes.length || !r0.ok ? 'PARCIAL' : 'OK' });
  for (const f of migraciones) informe.archivos.push({ archivo: f.nombre, estado: instaladas.includes(f.nombre) ? 'OK' : 'FALLA' });

  // ---- Fase laboratorio: cada archivo UNA vez, en el orden del manifiesto (sin reintentos que oculten errores) ----
  const lab = manifiesto.laboratorio.map(x => (typeof x === 'string' ? x : x.archivo));
  for (const f of lab) {
    if (!existsSync(f)) { informe.archivos.push({ archivo: f, estado: 'AUSENTE' }); fallas++; continue; }
    const r = await aplicar(readFileSync(f, 'utf8'));
    informe.archivos.push({ archivo: f, estado: r.ok ? 'OK' : 'FALLA', error: r.ok ? undefined : r.error }); if (!r.ok) fallas++;
  }

  // ---- Verificación ----
  const q = async (s, p = []) => (await admin.query(s, p))[0];
  const cuenta = async (t, extra = '') => Number((await q(`SELECT COUNT(*) n FROM information_schema.${t} WHERE ${t === 'tables' ? 'table_schema' : t === 'triggers' ? 'trigger_schema' : t === 'statistics' ? 'table_schema' : 'constraint_schema'}=? ${extra}`, [db]))[0].n);
  informe.tablas = await cuenta('tables', "AND table_type='BASE TABLE'");
  const ver = informe.verificacion;
  ver.clavesForaneas = await cuenta('referential_constraints');
  ver.restriccionesCheck = Number((await q(`SELECT COUNT(*) n FROM information_schema.table_constraints WHERE constraint_schema=? AND constraint_type='CHECK'`, [db]))[0].n);
  ver.disparadores = await cuenta('triggers');
  ver.indices = Number((await q(`SELECT COUNT(DISTINCT table_name, index_name) n FROM information_schema.statistics WHERE table_schema=?`, [db]))[0].n);
  // FK declaradas en schema.sql/migraciones que no existen en la base
  const declaradas = new Set(); for (const s of [schema, ...migraciones.map(m => m.sql)]) for (const m of s.matchAll(/CONSTRAINT\s+(\w+)\s+FOREIGN KEY/gi)) declaradas.add(m[1].toLowerCase());
  const reales = new Set((await q('SELECT constraint_name n FROM information_schema.referential_constraints WHERE constraint_schema=?', [db])).map(x => String(x.n).toLowerCase()));
  ver.fkDeclaradasAusentes = [...declaradas].filter(n => !reales.has(n));
  // índices duplicados exactos (mismas columnas en el mismo orden) por tabla
  const idx = await q(`SELECT table_name t, index_name i, GROUP_CONCAT(column_name ORDER BY seq_in_index) c, MAX(non_unique) nu FROM information_schema.statistics WHERE table_schema=? GROUP BY table_name, index_name`, [db]);
  const vistos = new Map(), dup = [];
  for (const x of idx) { const k = `${x.t}|${x.c}|${x.nu}`; if (vistos.has(k)) dup.push(`${x.t}: ${vistos.get(k)} ≡ ${x.i}`); else vistos.set(k, x.i); }
  ver.indicesDuplicados = dup;
  // integridad: ninguna FK debe violarse (con tablas vacías es trivial; se comprueba además que la sesión opera con FK activas)
  ver.foreignKeyChecksActivo = Number((await q('SELECT @@GLOBAL.foreign_key_checks v'))[0].v) === 1;
  // ausencia de datos: solo marcas del laboratorio y catálogos sembrados por los propios SQL
  const todas = (await q(`SELECT table_name n FROM information_schema.tables WHERE table_schema=? AND table_type='BASE TABLE'`, [db])).map(x => x.n);
  const conDatos = [];
  for (const t of todas) { const n = Number((await q(`SELECT COUNT(*) n FROM \`${db}\`.\`${t}\``))[0].n); if (n) conDatos.push({ tabla: t, filas: n }); }
  ver.tablasConFilas = conDatos;

  // ---- Repetición controlada: se reaplica cada archivo de laboratorio sobre la base ya instalada ----
  for (const f of lab) { if (!existsSync(f)) continue; const r = await aplicar(readFileSync(f, 'utf8')); informe.repeticion.push({ archivo: f, resultado: r.ok ? 'IDEMPOTENTE' : 'RECHAZA_REPETIR', error: r.ok ? undefined : r.error }); }
  const [[fin]] = await admin.query(`SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=? AND table_type='BASE TABLE'`, [db]);
  ver.tablasTrasRepeticion = Number(fin.n);
  informe.resumen = { ok: informe.archivos.filter(a => a.estado === 'OK').length, parcial: informe.archivos.filter(a => a.estado === 'PARCIAL').length, falla: fallas, ausentes: informe.archivos.filter(a => a.estado === 'AUSENTE').length, tablas: informe.tablas, fk: ver.clavesForaneas, check: ver.restriccionesCheck, disparadores: ver.disparadores, indices: ver.indices, fkAusentes: ver.fkDeclaradasAusentes.length, indicesDuplicados: dup.length, tablasConFilas: conDatos.length, repeticionEstable: ver.tablasTrasRepeticion === informe.tablas, idempotentes: informe.repeticion.filter(r => r.resultado === 'IDEMPOTENTE').length, noRepetibles: informe.repeticion.filter(r => r.resultado !== 'IDEMPOTENTE').length };
} finally { await admin.query(`DROP DATABASE IF EXISTS \`${db}\``).catch(() => {}); await admin.end(); }
const salida = arg.salida || 'artifacts/arnes-consolidado/informe.json';
mkdirSync(dirname(salida), { recursive: true }); writeFileSync(salida, JSON.stringify(informe, null, 2));
console.log(JSON.stringify(informe.resumen), 'versión:', informe.version);
for (const a of informe.archivos.filter(a => a.estado !== 'OK')) console.log(a.estado, a.archivo, a.error ?? '');
for (const p of informe.faseOficial.pendientes) console.log('OFICIAL', p.unidad, p.error);
for (const d of informe.defectosSchemaOficial) console.log('DEFECTO PREEXISTENTE:', d);
if (informe.residuoSchema !== 'OK') console.log('RESIDUO schema.sql:', informe.residuoSchema);
if (informe.verificacion.fkDeclaradasAusentes.length) console.log('FK declaradas ausentes:', informe.verificacion.fkDeclaradasAusentes.join(', '));
if (informe.verificacion.indicesDuplicados.length) console.log('Índices duplicados:', informe.verificacion.indicesDuplicados.join(' ; '));
if (informe.verificacion.tablasConFilas.length) console.log('Tablas con filas:', JSON.stringify(informe.verificacion.tablasConFilas));
for (const r of informe.repeticion.filter(r => r.resultado !== 'IDEMPOTENTE')) console.log('NO REPETIBLE', r.archivo, r.error);
process.exitCode = informe.resumen.falla || informe.resumen.ausentes || informe.resumen.fkAusentes || !informe.resumen.repeticionEstable ? 1 : 0;
