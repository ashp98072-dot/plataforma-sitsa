// PRICESMART CIERRE-03 — prueba REAL de privilegios heredados de PUBLIC contra una MariaDB EFÍMERA y AISLADA.
//
// Qué comprueba: que `privilegeDiff` / `upgradeOps` de `scripts/ci/pricesmart-homologation/bundle.mjs` (versión de #717, SHA f1d4838e7) DETECTAN lo concedido a PUBLIC
// (`PUBLIC:` en `extra`), FALLAN CERRADO con `OPS_PRIVILEGES_MISMATCH` y NO dejan la cuenta `account:ops` en COMPLETE; y que en un servidor sin PUBLIC no hay falsos positivos.
// El bundle NO se modifica ni se copia al repositorio: se importa desde un worktree del SHA indicado (`PS_BUNDLE_717`).
//
// Aislamiento: arranca su PROPIA instancia de mariadbd (datadir temporal, `--skip-networking`, solo socket Unix), nunca se conecta por red, rechaza cualquier variable DB_*.
// Sin secretos reales: la contraseña de la cuenta es aleatoria y vive solo en memoria. Se invoca solo desde CI (exige el acuse).
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';

const ACK = 'SINTETICO-LOCAL-SIN-PRODUCCION-NI-HOSTINGER';
if (process.env.PS_API06A_LAB_ACK !== ACK) { console.error('Falta el acuse de laboratorio (PS_API06A_LAB_ACK).'); process.exit(2); }
for (const k of Object.keys(process.env)) if (/^(DB_|MYSQL_|MARIADB_)/.test(k)) { console.error(`Variable ${k.split('_')[0]}_* presente: se rechaza (la prueba no usa ninguna base externa).`); process.exit(2); }
const bundlePath = process.env.PS_BUNDLE_717; if (!bundlePath || !path.isAbsolute(bundlePath) || !fs.existsSync(bundlePath)) { console.error('PS_BUNDLE_717 debe ser la ruta absoluta del bundle.mjs del SHA de #717.'); process.exit(2); }
const B = await import(pathToFileURL(bundlePath).href);
const BASEDIR = process.env.PS_MDB_BASEDIR ?? '/usr'; const MARIADBD = process.env.PS_MDB_MARIADBD ?? '/usr/sbin/mariadbd'; const INSTALL_DB = process.env.PS_MDB_INSTALL_DB ?? '/usr/bin/mariadb-install-db';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-public-')); const datadir = path.join(root, 'data'); const socket = path.join(root, 'db.sock');
let server = null; const results = []; let conn = null; let version = '';
const q = (id) => `\`${id}\``;
async function record(name, fn) { try { const detail = await fn(); results.push({ name, ok: true, detail: detail ?? null }); console.log(`OK    ${name}`); } catch (e) { results.push({ name, ok: false, detail: String(e?.message ?? e).slice(0, 400) }); console.log(`FALLO ${name}\n      ${String(e?.message ?? e).slice(0, 400)}`); } }

async function startServer() {
  const inst = cp.spawnSync(INSTALL_DB, ['--no-defaults', `--basedir=${BASEDIR}`, `--datadir=${datadir}`, '--auth-root-authentication-method=normal', '--skip-test-db'], { encoding: 'utf8' });
  if (inst.status !== 0) throw new Error(`mariadb-install-db falló: ${String(inst.stderr).slice(-300)}`);
  server = cp.spawn(MARIADBD, ['--no-defaults', `--basedir=${BASEDIR}`, `--datadir=${datadir}`, `--socket=${socket}`, `--pid-file=${path.join(root, 'db.pid')}`, '--skip-networking', '--skip-name-resolve', '--innodb-buffer-pool-size=64M', '--max-connections=20'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let errTail = ''; server.stderr.on('data', (d) => { errTail = (errTail + d).slice(-1500); });
  for (let i = 0; i < 120; i++) {
    try { conn = await mysql.createConnection({ socketPath: socket, user: 'root' }); break; } catch { await new Promise((r) => setTimeout(r, 500)); }
    if (server.exitCode !== null) throw new Error(`mariadbd terminó: ${errTail.slice(-300)}`);
  }
  if (!conn) throw new Error('mariadbd no aceptó conexiones por el socket');
  [[{ v: version }]] = await conn.query('SELECT VERSION() AS v'); console.log(`Servidor efímero: MariaDB ${version} (solo socket Unix)`);
}

const versionAtLeast = (v, major, minor) => { const m = /^(\d+)\.(\d+)/.exec(v); return !!m && (Number(m[1]) > major || (Number(m[1]) === major && Number(m[2]) >= minor)); };
const stepState = async (names) => { const [r] = await conn.query(`SELECT state, detail FROM ${q(names.schema)}.${q(B.PROVISION_TABLE)} WHERE step = 'account:ops'`); return r[0] ?? null; };
const password = (names) => `sandbox:${names.sandboxId}:${crypto.randomBytes(32).toString('hex')}`;

/** Sandbox COMPLETO mínimo (mismo contrato que `preflightProvision`): comentario de propiedad, fila de entorno, marcador con CHECK ampliado, bootstrap/finalize COMPLETE y tablas/columnas que la política de `ops` necesita para poder conceder. */
async function makeCompleteSandbox(n) {
  const names = B.homologNames(n); const schema = q(names.schema);
  await conn.query(`CREATE DATABASE ${schema} COMMENT '${B.ownerComment(names)}'`);
  const tables = new Map();   // tabla → Set(columnas)
  for (const table of Object.keys(B.ROLE_POLICY.ops)) tables.set(table, new Set(['id']));
  for (const table of B.ENSURED_TABLES) if (!tables.has(table)) tables.set(table, new Set(['id']));
  for (const key of B.expectedPrivilegeKeys('ops')) { const m = /^C:([a-z0-9_]+):([a-z0-9_]+):/.exec(key); if (m) tables.get(m[1]).add(m[2]); }
  for (const [table, cols] of tables) { if (table === 'novalvion_environment') continue; await conn.query(`CREATE TABLE ${schema}.${q(table)} (${[...cols].map((c) => `${q(c)} INT NULL`).join(', ')}) ENGINE=InnoDB`); }
  await conn.query(`CREATE TABLE ${schema}.novalvion_environment (id INT NOT NULL PRIMARY KEY, sandbox_id VARCHAR(64) NOT NULL) ENGINE=InnoDB`);
  await conn.query(`INSERT INTO ${schema}.novalvion_environment (id, sandbox_id) VALUES (1, ?)`, [names.sandboxId]);
  await conn.query(`USE ${schema}`); await conn.query(B.PROVISION_DDL); await conn.query('USE mysql');
  for (const step of ['bootstrap', 'finalize']) await conn.query(`INSERT INTO ${schema}.${q(B.PROVISION_TABLE)} (step, state, detail, updated_at) VALUES (?, 'COMPLETE', NULL, UTC_TIMESTAMP(6))`, [step]);
  const pre = await B.preflightProvision(conn, names); assert.equal(pre.state, 'COMPLETE', `fixture no COMPLETE: ${JSON.stringify(pre)}`);
  return names;
}
const publicGrants = async () => { try { const [rows] = await conn.query('SHOW GRANTS FOR PUBLIC'); return rows.map((r) => String(Object.values(r)[0])); } catch (e) { return `ERROR errno=${e?.errno}`; } };

/** Escenario con una concesión a PUBLIC: debe fallar cerrado, sin COMPLETE, repetidamente; y recuperarse solo al revocar. */
async function publicScenario(label, n, grantSql, revokeSql, expectedExtraPrefix) {
  await record(`${label}: la concesión a PUBLIC se detecta y upgradeOps falla cerrado (OPS_PRIVILEGES_MISMATCH), sin COMPLETE`, async () => {
    const names = await makeCompleteSandbox(n);
    await conn.query(grantSql(names));
    try {
      const err = await B.upgradeOps(conn, names, password(names)).then(() => null, (e) => e);
      assert.ok(err, 'upgradeOps NO falló con PUBLIC concedido');
      assert.equal(err.code, 'OPS_PRIVILEGES_MISMATCH', `código inesperado: ${err.code}`);
      const diff = await B.privilegeDiff(conn, names, 'ops'); assert.equal(diff.exact, false); assert.ok(diff.extra.some((k) => k.startsWith(expectedExtraPrefix)), `privilegeDiff sin ${expectedExtraPrefix}: ${JSON.stringify(diff.extra)}`);
      assert.ok(err.diagnostic.extra.some((k) => k.startsWith(expectedExtraPrefix)), `diagnóstico sin ${expectedExtraPrefix}: ${JSON.stringify(err.diagnostic)}`);
      const st = await stepState(names); assert.ok(st && st.state !== 'COMPLETE', `account:ops quedó ${JSON.stringify(st)}`); assert.equal(st.state, 'FAILED'); assert.equal(st.detail, 'OPS_PRIVILEGES_MISMATCH');
      // Reintento: sigue fallando cerrado (recrear la cuenta NO arregla lo heredado de PUBLIC) y jamás pasa a COMPLETE.
      const again = await B.upgradeOps(conn, names, password(names)).then(() => null, (e) => e);
      assert.ok(again && again.code === 'OPS_PRIVILEGES_MISMATCH', `reintento: ${again?.code}`);
      const st2 = await stepState(names); assert.notEqual(st2.state, 'COMPLETE');
      // Revocar lo de PUBLIC → ahora sí converge a EXACT/COMPLETE.
      await conn.query(revokeSql(names));
      const ok = await B.upgradeOps(conn, names, password(names)); assert.equal(ok.state, 'UPGRADED'); assert.equal(ok.privileges, 'EXACT');
      assert.equal((await stepState(names)).state, 'COMPLETE'); assert.equal((await B.privilegeDiff(conn, names, 'ops')).exact, true);
      return { extraDetectado: err.diagnostic.extra.slice(0, 3), publicGrants: undefined };
    } finally { try { await conn.query(revokeSql(B.homologNames(n))); } catch { /* ya revocado */ } }
  });
}

try {
  await startServer();
  const hasPublic = versionAtLeast(version, 10, 11);
  console.log(`SHOW GRANTS FOR PUBLIC (estado inicial): ${JSON.stringify(await publicGrants())}`);

  if (hasPublic) await record('S0 servidor sin concesiones a PUBLIC: upgradeOps converge a EXACT/COMPLETE, es idempotente y NO hay falso positivo', async () => {
    const names = await makeCompleteSandbox('s0'); const first = await B.upgradeOps(conn, names, password(names));
    assert.equal(first.state, 'UPGRADED'); assert.equal(first.privileges, 'EXACT'); assert.equal((await stepState(names)).state, 'COMPLETE');
    const diff = await B.privilegeDiff(conn, names, 'ops'); assert.deepEqual({ missing: diff.missing, extra: diff.extra }, { missing: [], extra: [] });
    const second = await B.upgradeOps(conn, names, password(names)); assert.equal(second.state, 'ALREADY_UPGRADED');
    return { version, publicGrants: await publicGrants() };
  });

  if (hasPublic) {
    await publicScenario('S1 PUBLIC con SELECT sobre una tabla del sandbox', 's1',
      (n) => `GRANT SELECT ON ${q(n.schema)}.novalvion_environment TO PUBLIC`, (n) => `REVOKE SELECT ON ${q(n.schema)}.novalvion_environment FROM PUBLIC`, 'PUBLIC:');
    await publicScenario('S2 PUBLIC con SELECT sobre todo el esquema del sandbox', 's2',
      (n) => `GRANT SELECT ON ${q(n.schema)}.* TO PUBLIC`, (n) => `REVOKE SELECT ON ${q(n.schema)}.* FROM PUBLIC`, 'PUBLIC:');
    await publicScenario('S3 PUBLIC con privilegio global (SELECT ON *.*)', 's3',
      () => 'GRANT SELECT ON *.* TO PUBLIC', () => 'REVOKE SELECT ON *.* FROM PUBLIC', 'PUBLIC:');
    await record('S3b tras revocar, SHOW GRANTS FOR PUBLIC vuelve al estado inicial (la prueba no deja concesiones)', async () => {
      const g = await publicGrants(); assert.ok(Array.isArray(g) && g.every((l) => /^GRANT USAGE ON \*\.\* TO `?PUBLIC`?\s*$/i.test(l)), JSON.stringify(g)); return g;
    });
  } else {
    // HALLAZGO REAL (no simulado): en un servidor < 10.11 `SHOW GRANTS FOR PUBLIC` falla con errno 1959 (ER_INVALID_ROLE: «Invalid role specification `PUBLIC`»), que NO está en la lista que tolera el bundle de #717 ([1064, 1141, 1133, 1396]).
    await record(`H1 [HALLAZGO] servidor ${version} (< 10.11, sin PUBLIC): SHOW GRANTS FOR PUBLIC falla con errno 1959 y el bundle de #717 NO lo tolera → upgradeOps falla y la cuenta no queda COMPLETE`, async () => {
      const g = await publicGrants(); assert.equal(g, 'ERROR errno=1959', JSON.stringify(g));
      const names = await makeCompleteSandbox('o1'); const err = await B.upgradeOps(conn, names, password(names)).then(() => null, (e) => e);
      assert.ok(err, 'upgradeOps convergió: el hallazgo ya no se reproduce con este bundle'); assert.equal(Number(err.errno), 1959, `error inesperado: ${err.code ?? err.message}`);
      const st = await stepState(names); assert.ok(st && st.state !== 'COMPLETE', JSON.stringify(st)); return { errno: err.errno, code: err.code, marker: st };
    });
    await record(`H2 [HALLAZGO] con la lista de errno ampliada con 1959 (COPIA temporal del bundle en el runner de CI; el original no se toca), upgradeOps converge a EXACT/COMPLETE en ${version}`, async () => {
      const src = fs.readFileSync(bundlePath, 'utf8'); const needle = '[1064, 1141, 1133, 1396]'; assert.ok(src.includes(needle), 'el bundle ya no contiene la lista esperada; revisar el hallazgo');
      const patched = path.join(path.dirname(bundlePath), 'bundle.errno1959.mjs'); fs.writeFileSync(patched, src.replace(needle, '[1064, 1141, 1133, 1396, 1959]'));
      const B2 = await import(pathToFileURL(patched).href); const names = await makeCompleteSandbox('o2'); const r = await B2.upgradeOps(conn, names, password(names));
      assert.equal(r.state, 'UPGRADED'); assert.equal(r.privileges, 'EXACT'); assert.equal((await stepState(names)).state, 'COMPLETE'); return { version };
    });
  }

  // Servidor sin PUBLIC SIMULADO (conexión que responde errno 1064 a SHOW GRANTS FOR PUBLIC): se declara como simulación; cubre la rama `catch` del bundle, también en servidores ≥ 10.11.
  const wrap = (errno) => new Proxy(conn, { get(t, p) { if (p === 'query') return (sql, ...a) => (/SHOW GRANTS FOR PUBLIC/i.test(String(sql)) ? Promise.reject(Object.assign(new Error('simulado'), { errno })) : t.query(sql, ...a)); const v = t[p]; return typeof v === 'function' ? v.bind(t) : v; } });
  await record('S4 [SIMULADO] servidor sin PUBLIC (errno 1064): la rama catch del bundle lo trata como «nada que heredar»; upgradeOps converge', async () => {
    const names = await makeCompleteSandbox('s4'); const r = await B.upgradeOps(wrap(1064), names, password(names)); assert.equal(r.state, 'UPGRADED'); assert.equal((await stepState(names)).state, 'COMPLETE');
  });
  await record('S5 [SIMULADO] un error INESPERADO al leer PUBLIC (errno 1045) NO se traga: se propaga y la cuenta no queda COMPLETE', async () => {
    const names = await makeCompleteSandbox('s5'); const err = await B.upgradeOps(wrap(1045), names, password(names)).then(() => null, (e) => e);
    assert.ok(err, 'se tragó el error'); const st = await stepState(names); assert.ok(st && st.state !== 'COMPLETE', JSON.stringify(st));
  });
} catch (e) {
  results.push({ name: 'infraestructura', ok: false, detail: String(e?.message ?? e).slice(0, 400) }); console.error(`ERROR de infraestructura: ${e?.message}`);
} finally {
  try { await conn?.end(); } catch { /* cierre */ }
  if (server && server.exitCode === null) { server.kill('SIGTERM'); await new Promise((r) => setTimeout(r, 1500)); if (server.exitCode === null) server.kill('SIGKILL'); }
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* limpieza */ }
}
const failed = results.filter((r) => !r.ok);
const report = { mariadb: version, total: results.length, fallos: failed.length, resultados: results };
console.log(`REPORTE ${JSON.stringify(report)}`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Privilegios heredados de PUBLIC — MariaDB ${version}\n${results.map((r) => `- ${r.ok ? '✅' : '❌'} ${r.name}${r.ok ? '' : ` — ${r.detail}`}`).join('\n')}\n`);
process.exit(failed.length || !results.length ? 1 : 0);
