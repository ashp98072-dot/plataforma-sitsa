// MIL-ACEL-20 P5 — Arnés consolidado: instala los esquemas oficiales y de laboratorio de AMBAS líneas (Claude y Codex) en UNA base DESECHABLE y reporta qué archivos aplican y cuáles no.
// No fusiona ramas ni toca datos reales. Uso (local):  ARN_DB_SOCKET=/tmp/mdb.sock node scripts/ci/integracion/arnes-consolidado.mjs [--extra=<dir con SQL de la otra línea>] [--salida=<json>]
// CI: ARN_DB_PORT=3412 ARN_EXIGIR_11_8_9=SI
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';

const arg = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => a.slice(2).split('=')));
const socketPath = process.env.ARN_DB_SOCKET, port = Number(process.env.ARN_DB_PORT || 0);
if (!socketPath && !port) throw Error('Defina ARN_DB_SOCKET o ARN_DB_PORT (base DESECHABLE).');
const conf = socketPath ? { socketPath } : { host: '127.0.0.1', port };
const manifiesto = JSON.parse(readFileSync('ci/integracion/esquema-consolidado.json', 'utf8'));
const db = `arn_${crypto.randomBytes(8).toString('hex')}`;
// Los SQL de laboratorio llevan disparadores con cuerpo: se envían por el controlador (sentencias múltiples), igual que en las pruebas del motor.
const aplicar = async (archivo) => { const c = await mysql.createConnection({ ...conf, user: 'root', password: '', database: db, multipleStatements: true }); try { await c.query(readFileSync(archivo, 'utf8')); return { ok: true, error: '' }; } catch (e) { return { ok: false, error: `${e.code ?? ''} ${String(e.message).slice(0, 160)}` }; } finally { await c.end(); } };
const cli = (archivoOTexto, { esTexto = false, fuerza = false, fkOff = false } = {}) => {
  const args = ['--no-defaults', ...(process.env.ARN_SIN_TLS === 'SI' ? ['--skip-ssl'] : []), ...(socketPath ? ['-S', socketPath] : ['-h', '127.0.0.1', '-P', String(port)]), '-uroot', ...(fuerza ? ['--force'] : []), db];
  const entrada = (fkOff ? 'SET FOREIGN_KEY_CHECKS=0;\n' : '') + (esTexto ? archivoOTexto : readFileSync(archivoOTexto, 'utf8'));
  const r = spawnSync(process.env.ARN_MARIADB_CLI || 'mariadb', args, { input: entrada, encoding: 'utf8', maxBuffer: 1 << 26 });
  return { ok: r.status === 0, error: (r.stderr || '').split('\n').filter(l => /^ERROR/.test(l)).slice(0, 3).join(' | ') };
};
const admin = await mysql.createConnection({ ...conf, user: 'root', password: '' });
const informe = { base: db, version: '', archivos: [], reintentos: [], faltantes: [], tablas: 0 };
try {
  const [[v]] = await admin.query('SELECT VERSION() v'); informe.version = v.v;
  if (process.env.ARN_EXIGIR_11_8_9 === 'SI' && !/^11\.8\.9-MariaDB/.test(v.v)) throw Error(`Se exige MariaDB 11.8.9 (hay ${v.v})`);
  if (!/^arn_[a-f0-9]{16}$/.test(db)) throw Error('Nombre de base no desechable');
  await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`));
  const lista = [...manifiesto.oficial, ...manifiesto.laboratorio].map(x => (typeof x === 'string' ? { archivo: x } : x));
  if (arg.extra) for (const f of readdirSync(arg.extra).filter(f => f.endsWith('.sql')).sort()) lista.push({ archivo: join(arg.extra, f), extra: true });
  const pendientes = [];
  for (const it of lista) {
    if (!existsSync(it.archivo)) { informe.archivos.push({ archivo: it.archivo, estado: 'AUSENTE' }); continue; }
    const r = it.fuerza ? cli(it.archivo, it) : await aplicar(it.archivo);
    informe.archivos.push({ archivo: it.archivo, estado: r.ok ? 'OK' : (it.fuerza ? 'PARCIAL' : 'FALLA'), error: r.error || undefined, extra: it.extra || undefined });
    if (!r.ok && !it.fuerza) pendientes.push(it);
  }
  for (const it of pendientes) {                           // segundo pase: dependencias cruzadas entre archivos
    const r = await aplicar(it.archivo);
    informe.reintentos.push({ archivo: it.archivo, estado: r.ok ? 'OK_AL_REINTENTAR' : 'FALLA', error: r.error || undefined });
  }
  // el esquema oficial cargado con --force deja fuera las tablas con FK a tablas creadas después: se vuelven a crear las que falten desde schema.sql
  const schema = readFileSync('sql/schema.sql', 'utf8');
  const [tr] = await admin.query('SELECT table_name n FROM information_schema.tables WHERE table_schema=?', [db]);
  const existentes = new Set(tr.map(x => String(x.n).toLowerCase()));
  for (const m of schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(/g)) {
    if (existentes.has(m[1].toLowerCase())) continue;
    const i = m.index, j = schema.indexOf(';\n', i), r = cli(schema.slice(i, j + 1), { esTexto: true, fkOff: true });
    if (!r.ok) informe.faltantes.push({ tabla: m[1], error: r.error });
  }
  const [[n]] = await admin.query('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=?', [db]); informe.tablas = Number(n.n);
  informe.resumen = { ok: informe.archivos.filter(a => a.estado === 'OK').length, parcial: informe.archivos.filter(a => a.estado === 'PARCIAL').length, falla: informe.reintentos.filter(a => a.estado === 'FALLA').length, ausentes: informe.archivos.filter(a => a.estado === 'AUSENTE').length, tablasOficialesFaltantes: informe.faltantes.length };
} finally { await admin.query(`DROP DATABASE IF EXISTS \`${db}\``).catch(() => {}); await admin.end(); }
const salida = arg.salida || 'artifacts/arnes-consolidado/informe.json';
mkdirSync(dirname(salida), { recursive: true }); writeFileSync(salida, JSON.stringify(informe, null, 2));
console.log(JSON.stringify(informe.resumen), 'tablas:', informe.tablas, 'versión:', informe.version);
for (const a of [...informe.archivos.filter(a => a.estado !== 'OK'), ...informe.reintentos.filter(a => a.estado === 'FALLA')]) console.log(a.estado, a.archivo, a.error ?? '');
for (const f of informe.faltantes) console.log('TABLA OFICIAL NO CREADA', f.tabla, f.error);
process.exitCode = informe.resumen.falla || informe.resumen.ausentes ? 1 : 0;
