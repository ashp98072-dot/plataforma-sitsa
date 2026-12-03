// PRICESMART CIERRE-03 — SONDA de mecanismo (informativa, no es un control de producto): ¿cuándo MariaDB 11.8 devuelve ER_CHECKREAD en el patrón de reclamo de la outbox
// (`SELECT … ORDER BY … LIMIT n FOR UPDATE SKIP LOCKED` + `UPDATE` + COMMIT) con escritores concurrentes? Compara variantes sobre una tabla sintética en una MariaDB EFÍMERA (solo socket Unix).
// No usa datos ni cuentas del proyecto. Imprime un histograma por variante; no afirma nada.
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';

if (process.env.PS_API06A_LAB_ACK !== 'SINTETICO-LOCAL-SIN-PRODUCCION-NI-HOSTINGER') { console.error('Falta el acuse de laboratorio.'); process.exit(2); }
for (const k of Object.keys(process.env)) if (/^(DB_|MYSQL_|MARIADB_)/.test(k)) { console.error('Variable DB_*/MYSQL_*/MARIADB_* presente: se rechaza.'); process.exit(2); }
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-probe-')); const datadir = path.join(root, 'data'); const socket = path.join(root, 'db.sock');
let server = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const conn = () => mysql.createConnection({ socketPath: socket, user: 'root', database: 'probe' });
async function start() {
  const i = cp.spawnSync('/usr/bin/mariadb-install-db', ['--no-defaults', '--basedir=/usr', `--datadir=${datadir}`, '--auth-root-authentication-method=normal', '--skip-test-db'], { encoding: 'utf8' }); if (i.status !== 0) throw new Error('install-db: ' + String(i.stderr).slice(-200));
  server = cp.spawn('/usr/sbin/mariadbd', ['--no-defaults', '--basedir=/usr', `--datadir=${datadir}`, `--socket=${socket}`, `--pid-file=${path.join(root, 'p.pid')}`, '--skip-networking', '--innodb-buffer-pool-size=64M', '--max-connections=100', '--innodb-lock-wait-timeout=3'], { stdio: 'ignore' });
  for (let k = 0; k < 120; k++) { try { const c = await mysql.createConnection({ socketPath: socket, user: 'root' }); await c.query('CREATE DATABASE probe'); await c.end(); return; } catch { await sleep(500); } }
  throw new Error('mariadbd no arrancó');
}
const hist = (m, k) => { m[k] = (m[k] ?? 0) + 1; };
async function variant(name, { begin, select, sessionSql = [] }) {
  const admin = await conn(); await admin.query('DROP TABLE IF EXISTS q'); await admin.query("CREATE TABLE q (id INT PRIMARY KEY, status VARCHAR(8) NOT NULL, next_at DATETIME(6) NOT NULL, attempts INT NOT NULL DEFAULT 0, KEY ix (status, next_at)) ENGINE=InnoDB");
  for (let i = 1; i <= 200; i++) await admin.query("INSERT INTO q VALUES (?, 'PENDING', UTC_TIMESTAMP(6), 0)", [i]);
  const errs = {}; let ok = 0; let isolation = '?'; let stop = false;
  const claimer = async () => {
    const c = await conn(); for (const s of sessionSql) await c.query(s);
    while (!stop) {
      try {
        await begin(c);
        if (isolation === '?') { const [[r]] = await c.query('SELECT @@transaction_isolation AS i, @@innodb_snapshot_isolation AS si'); isolation = `${r.i}/snapshot_isolation=${r.si}`; }
        const [rows] = await c.query(select); for (const r of rows) await c.query("UPDATE q SET status='LEASED', attempts=attempts+1 WHERE id=?", [r.id]);
        await c.commit(); ok++;
      } catch (e) { try { await c.rollback(); } catch { /* */ } hist(errs, `${e.code ?? 'ERR'}`); }
      await sleep(1);
    }
    await c.end();
  };
  const writer = async () => { const c = await conn(); while (!stop) { try { await c.query("UPDATE q SET next_at = UTC_TIMESTAMP(6) WHERE status = 'PENDING'"); await c.query("UPDATE q SET status='PENDING' WHERE status='LEASED' AND id % 3 = 0"); } catch (e) { hist(errs, `writer:${e.code ?? 'ERR'}`); } await sleep(1); } await c.end(); };
  const tasks = [claimer(), claimer(), claimer(), claimer(), writer(), writer()]; await sleep(6000); stop = true; await Promise.all(tasks); await admin.end();
  console.log(`VARIANTE ${name}: commits=${ok} aislamiento=${isolation} errores=${JSON.stringify(errs)}`);
}
const SEL = (skip) => `SELECT id FROM q WHERE status='PENDING' AND next_at <= UTC_TIMESTAMP(6) ORDER BY next_at LIMIT 20 FOR UPDATE${skip ? ' SKIP LOCKED' : ''}`;
try {
  await start(); const a = await conn(); const [[v]] = await a.query('SELECT VERSION() v'); console.log(`Servidor efímero: MariaDB ${v.v}`); const [[g]] = await a.query('SELECT @@global.innodb_snapshot_isolation si, @@global.transaction_isolation iso'); console.log(`Global: innodb_snapshot_isolation=${g.si} transaction_isolation=${g.iso}`); await a.end();
  const rcNext = async (c) => { await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED'); await c.beginTransaction(); };
  const rcSession = async (c) => { await c.beginTransaction(); };
  const rr = async (c) => { await c.beginTransaction(); };
  await variant('V1 patrón del proyecto: SET TRANSACTION RC (siguiente transacción) + SKIP LOCKED', { begin: rcNext, select: SEL(true) });
  await variant('V2 RC (siguiente transacción) SIN SKIP LOCKED', { begin: rcNext, select: SEL(false) });
  await variant('V3 RC de SESIÓN + SKIP LOCKED', { begin: rcSession, select: SEL(true), sessionSql: ['SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED'] });
  await variant('V4 patrón del proyecto + innodb_snapshot_isolation=OFF en la sesión', { begin: rcNext, select: SEL(true), sessionSql: ['SET SESSION innodb_snapshot_isolation=OFF'] });
  await variant('V5 control: REPEATABLE READ por omisión + SKIP LOCKED', { begin: rr, select: SEL(true) });
  await variant('V6 control: RC (siguiente transacción) + SKIP LOCKED + innodb_snapshot_isolation=OFF global', { begin: rcNext, select: SEL(true), sessionSql: ['SET GLOBAL innodb_snapshot_isolation=OFF'] });
} catch (e) { console.error('ERROR', e.message); process.exitCode = 1; }
finally { if (server) { server.kill('SIGTERM'); await sleep(1500); if (server.exitCode === null) server.kill('SIGKILL'); } try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* */ } }
