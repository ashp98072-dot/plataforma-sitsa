// PRICESMART API-26 — CLI de aprovisionamiento del sandbox de homologación (se ejecuta EN el host del sandbox; NADA se ejecuta desde CI ni contra producción).
//   node provision.mjs plan --n sbx1 --out <dir> --hostname <dns> --cert <ruta> --key <ruta> --allow <cidr,cidr> [--app-port 3100] [--db-port 3306]   → genera archivos de REVISIÓN (sin secretos, sin tocar bases)
//   node provision.mjs init-secrets --n sbx1 --root <dir> --out-env <archivo> [--db-port 3306]                                                       → secretos INTERNOS del sandbox + isolation.json (0600; no se imprimen)
//   node provision.mjs init-ops-secrets --n sbx1 --root <dir> --out-env <archivo> [--db-port 3306]                                                   → CIERRE-02B: secretos y manifiesto PROPIOS del proceso de Operaciones
//   node provision.mjs status --n sbx1 [--db-port 3306]                  → SOLO LECTURA: estado del aprovisionamiento (preflight; un estado PARCIAL se recupera con destroy + apply)
//   node provision.mjs finalize --n sbx1 --root <dir> --secrets-env <archivo> [--db-port 3306]   → esquema de ejecución del proyecto + privilegios finales (tras apply)
//   node provision.mjs apply --n sbx1 --db-port 3306 [--execute]    → por omisión solo muestra el resumen; con --execute aplica (loopback, ACK, credenciales por variables de entorno)
//   node provision.mjs verify-exposure --dir <salida de plan> [--env-file f] [--killswitch f] [--cert f --key f --hostname dns]   → SOLO LECTURA, sin red: verificaciones locales previas a exponer (no autoriza la exposición)
//   node provision.mjs register-integration|revoke|destroy ...      → mismas barreras (loopback + ACK)
// Variables (nunca por argumentos): PS_HOMOLOG_ADMIN_USER, PS_HOMOLOG_ADMIN_PASSWORD, PS_HOMOLOG_PROVISION_ACK, PS_HOMOLOG_APP_PASSWORD, PS_HOMOLOG_WORKER_PASSWORD, PS_HOMOLOG_MONITOR_PASSWORD.
// No genera ni comparte credenciales de PriceSmart; el verificador HMAC de laboratorio no interviene. La conexión SOLO puede ser 127.0.0.1/::1 (assertApplyTarget).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as B from './bundle.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fail = (m) => { throw new Error(m); };
function parseArgs(argv) {
  const out = {}; for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (!a.startsWith('--')) fail(`Argumento inesperado: ${a}`); const k = a.slice(2); const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) out[k] = true; else { out[k] = v; i++; } }
  return out;
}
const num = (v, d) => (v === undefined ? d : Number(v));

export async function plan(args) {
  const n = args.n; const names = B.homologNames(n); const out = path.resolve(String(args.out ?? fail('Falta --out')));
  if (fs.existsSync(out) && fs.readdirSync(out).length) fail('El directorio de salida no está vacío.');
  const nginxOpts = { publicHostname: args.hostname, certPath: args.cert, keyPath: args.key, allowlist: String(args.allow ?? '').split(',').filter(Boolean), appPort: num(args['app-port'], 3100) };
  const files = {
    'bootstrap.sql': B.renderBootstrapSql(B.buildBootstrap(n, repo)), 'destroy.sql': ['-- SOLO PARA REVISIÓN: NO ejecutar a mano. `provision.mjs destroy` comprueba la propiedad de la base y la procedencia de las cuentas antes de cualquier DROP.', ...B.destroyStatements(n).map((s) => `${s};`)].join('\n'),
    'nginx-pricesmart-sandbox.conf': B.renderNginx(nginxOpts), 'pricesmart-sandbox-proxy.conf': B.NGINX_PROXY_INCLUDE,
    'pricesmart-sandbox.service': B.renderSystemd({ appPort: nginxOpts.appPort }), 'runtime.env.template': B.renderEnvTemplate(names, { dbPort: num(args['db-port'], 3306) }),
    // CIERRE-02B: proceso de Operaciones (mismo artefacto, otro usuario, otra cuenta SQL, solo loopback; NUNCA en nginx).
    'pricesmart-sandbox-ops.service': B.renderSystemd({ appPort: num(args['ops-port'], 3101), user: 'pricesmart-ops', envFile: '/etc/pricesmart-sandbox/operaciones.env', operaciones: true }),
    'operaciones.env.template': B.renderOperacionesEnvTemplate(names, { dbPort: num(args['db-port'], 3306) }),
    'mariadb-pricesmart-sandbox.cnf': B.renderMariaDbConfig({ dbPort: num(args['db-port'], 3306) }),
    'monitoring.json': JSON.stringify({ queries: B.MONITORING_QUERIES, alerts: B.ALERT_RULES, account: names.monitorUser }, null, 2),
    'tms-schema-phases.json': JSON.stringify(B.tmsSchemaPhases(repo), null, 2),
  };
  fs.mkdirSync(out, { recursive: true }); for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(out, f), `${text}\n`, { flag: 'wx' });
  return { out, files: Object.keys(files) };
}

export function initSecrets(args) {
  const names = B.homologNames(args.n); const root = path.resolve(String(args.root ?? fail('Falta --root'))); const outEnv = path.resolve(String(args['out-env'] ?? fail('Falta --out-env')));
  if (fs.existsSync(path.join(root, 'isolation.json')) || fs.existsSync(outEnv)) fail('Ya existen secretos o manifiesto: no se sobrescriben.');
  const secrets = B.generateSandboxSecrets(names); fs.mkdirSync(path.join(root, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(root, 'isolation.json'), JSON.stringify(B.buildIsolationManifest(names, secrets, { dbPort: num(args['db-port'], 3306) })), { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(outEnv, Object.entries(secrets).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
  return { manifest: path.join(root, 'isolation.json'), envFile: outEnv, secretNames: Object.keys(secrets) };   // nunca se devuelven valores
}

/** CIERRE-02B — secretos y manifiesto PROPIOS del proceso de Operaciones (contraseña de su cuenta SQL, AUTH_SECRET distinto del proceso M2M). No sobrescribe nada. */
export function initOpsSecrets(args) {
  const names = B.homologNames(args.n); const root = path.resolve(String(args.root ?? fail('Falta --root'))); const outEnv = path.resolve(String(args['out-env'] ?? fail('Falta --out-env')));
  if (fs.existsSync(path.join(root, 'isolation.json')) || fs.existsSync(outEnv)) fail('Ya existen secretos o manifiesto de Operaciones: no se sobrescriben.');
  const secrets = B.generateSandboxSecrets(names); fs.mkdirSync(path.join(root, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(root, 'isolation.json'), JSON.stringify(B.buildIsolationManifest(names, secrets, { dbPort: num(args['db-port'], 3306), dbUser: names.opsUser })), { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(outEnv, Object.entries(secrets).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
  return { manifest: path.join(root, 'isolation.json'), envFile: outEnv, secretNames: Object.keys(secrets) };   // nunca se devuelven valores
}

async function adminConnection(args, ackName) {
  const env = process.env; const port = num(args['db-port'], 3306);
  B.assertApplyTarget({ host: '127.0.0.1', port, env, ack: env.PS_HOMOLOG_PROVISION_ACK, expectedAck: ackName });
  const mysql = (await import('mysql2/promise')).default;
  // multipleStatements: el esquema del TMS agrupa `PREPARE …; EXECUTE …; DEALLOCATE …` en UNA sentencia múltiple (bundle.mjs, divisor); sin esto la CLI nunca completa `apply` (el E2E usa
  // executeBundle con su propia conexión multi-sentencia). La conexión sigue limitada a loopback, con ACK y solo ejecuta el paquete versionado del repositorio.
  return mysql.createConnection({ host: '127.0.0.1', port, user: env.PS_HOMOLOG_ADMIN_USER, password: env.PS_HOMOLOG_ADMIN_PASSWORD, multipleStatements: true });
}

/** CIERRE-02C — añade la cuenta de Operaciones a un sandbox aprovisionado por #709 (ver `upgradeOps` en bundle.mjs). */
export async function upgradeOpsCommand(args) {
  const env = process.env; const names = B.homologNames(args.n);
  B.assertApplyTarget({ host: '127.0.0.1', port: num(args['db-port'], 3306), env, ack: env.PS_HOMOLOG_PROVISION_ACK, secrets: { ops: env.PS_HOMOLOG_OPS_PASSWORD } });
  const conn = await adminConnection(args, B.HOMOLOG_ACK);
  // SOLO CI: PS_HOMOLOG_CORTE_ACTUALIZACION=<punto> mata ESTE proceso con SIGKILL en ese punto exacto (como un corte real: sin limpieza). Inerte si no se define.
  const point = String(env.PS_HOMOLOG_CORTE_ACTUALIZACION ?? '');
  const cut = (p) => { if (point && point === p) { console.error(`PRUEBA: corte abrupto en «${p}»`); process.kill(process.pid, 'SIGKILL'); } };
  try { return await B.upgradeOps(conn, names, env.PS_HOMOLOG_OPS_PASSWORD, { cut }); } finally { await conn.end(); }
}

export async function apply(args) {
  const bundle = B.buildBootstrap(args.n, repo); const env = process.env;
  const secrets = { app: env.PS_HOMOLOG_APP_PASSWORD, worker: env.PS_HOMOLOG_WORKER_PASSWORD, monitor: env.PS_HOMOLOG_MONITOR_PASSWORD, ops: env.PS_HOMOLOG_OPS_PASSWORD };
  if (!args.execute) return { dryRun: true, schema: bundle.names.schema, accounts: B.ROLES.map((r) => bundle.names[{ app: 'appUser', worker: 'workerUser', monitor: 'monitorUser', ops: 'opsUser' }[r]]), statements: bundle.head.length + bundle.ddl.length + bundle.accounts.length + B.ROLES.reduce((n, r) => n + bundle.grants[r].length, 0), tmsFiles: B.tmsSchemaFiles(repo).length };
  B.assertApplyTarget({ host: '127.0.0.1', port: num(args['db-port'], 3306), env, ack: env.PS_HOMOLOG_PROVISION_ACK, secrets });
  const conn = await adminConnection(args, B.HOMOLOG_ACK);
  try { return await B.executeBundle(conn, bundle, secrets, { tms: { repo, files: B.tmsSchemaPhases(repo).base } }); } finally { await conn.end(); }
}

/** Segunda parte tras `apply`: esquema de ejecución del proyecto con el entorno del sandbox (secretos de `init-secrets`: --secrets-env <archivo>) y privilegios finales. */
export async function finalize(args) {
  const bundle = B.buildBootstrap(args.n, repo); const envFile = path.resolve(String(args['secrets-env'] ?? fail('Falta --secrets-env'))); const sandboxRoot = path.resolve(String(args.root ?? fail('Falta --root')));
  const sandboxSecrets = Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  if (!['DB_PASSWORD', 'AUTH_SECRET', 'PORTAL_CREDENTIALS_KEY'].every((k) => sandboxSecrets[k])) fail('SECRETS_INCOMPLETE');
  const conn = await adminConnection(args, B.HOMOLOG_ACK);
  try { return await B.finalizeBundle(conn, bundle, { repo, sandboxRoot, sandboxSecrets, dbPort: num(args['db-port'], 3306) }); } finally { await conn.end(); }
}

/** Solo lectura: estado del aprovisionamiento de UN sandbox (ABSENT / BOOTSTRAP_PARTIAL / APPLIED / FINALIZE_FAILED / COMPLETE / FOREIGN). Es el preflight de `apply` y `finalize`. */
export async function status(args) {
  const names = B.homologNames(args.n); const mysql = (await import('mysql2/promise')).default; const env = process.env; const port = num(args['db-port'], 3306);
  B.assertApplyTarget({ host: '127.0.0.1', port, env, ack: HOMOLOG_STATUS_ACK_FREE, expectedAck: HOMOLOG_STATUS_ACK_FREE });
  const conn = await mysql.createConnection({ host: '127.0.0.1', port, user: env.PS_HOMOLOG_ADMIN_USER, password: env.PS_HOMOLOG_ADMIN_PASSWORD });
  try { return { schema: names.schema, ...(await B.preflightProvision(conn, names)) }; } finally { await conn.end(); }
}
const HOMOLOG_STATUS_ACK_FREE = 'solo-lectura';

export async function destroy(args) {
  const conn = await adminConnection(args, B.HOMOLOG_DESTROY_ACK);
  try { return { schema: B.homologNames(args.n).schema, ...(await B.destroySandbox(conn, args.n)) }; } finally { await conn.end(); }   // preflight de propiedad/procedencia ANTES de cualquier DROP
}

/** Solo lectura y sin red: reúne los archivos locales y aplica `evaluateExposureArtifacts`. Devuelve el informe; el proceso sale con error si alguna comprobación falla. */
export async function verifyExposure(args) {
  const dir = path.resolve(String(args.dir ?? fail('Falta --dir (salida de `plan`)')));
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  const input = { nginx: read(path.join(dir, 'nginx-pricesmart-sandbox.conf')), systemd: read(path.join(dir, 'pricesmart-sandbox.service')), mariadb: read(path.join(dir, 'mariadb-pricesmart-sandbox.cnf')), expectedHostname: args.hostname };
  if (args['env-file']) { const f = path.resolve(String(args['env-file'])); const st = fs.existsSync(f) ? fs.statSync(f) : null; const rel = path.relative(repo, f); input.env = { text: read(f), mode: st ? st.mode & 0o777 : undefined, insideRepo: !(rel.startsWith('..') || path.isAbsolute(rel)) }; }
  if (args.killswitch) { const f = path.resolve(String(args.killswitch)); input.killswitch = { exists: fs.existsSync(f), text: read(f) }; }
  if (args.cert && args.key) {
    const { X509Certificate } = await import('node:crypto'); const cert = new X509Certificate(fs.readFileSync(path.resolve(String(args.cert)))); const keyStat = fs.statSync(path.resolve(String(args.key)));
    input.tls = { certNotAfter: Date.parse(cert.validTo), certNames: [...String(cert.subjectAltName ?? '').matchAll(/DNS:([^,\s]+)/g)].map((m) => m[1]), keyMode: keyStat.mode & 0o777 };
  }
  const report = B.evaluateExposureArtifacts(input); if (!report.ok) process.exitCode = 1; else console.error(`AVISO: ${B.EXPOSURE_NOTICE}`); return report;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [cmd, ...rest] = process.argv.slice(2); const args = parseArgs(rest);
  const run = { plan, 'init-secrets': async (a) => initSecrets(a), 'init-ops-secrets': async (a) => initOpsSecrets(a), 'upgrade-ops': upgradeOpsCommand, status, apply, finalize, destroy, 'verify-exposure': verifyExposure }[cmd];
  if (!run) { console.error('Uso: plan | init-secrets | init-ops-secrets | upgrade-ops | status | apply [--execute] | finalize | verify-exposure | destroy'); process.exitCode = 2; }
  else run(args).then((r) => console.log(JSON.stringify(r, null, 2))).catch((e) => { console.error(String(e.message).slice(0, 200)); if (e.diagnostic) console.error(JSON.stringify(e.diagnostic).slice(0, 4000)); process.exitCode = 1; });   // diagnóstico sin secretos (prefijos de DDL y códigos del motor)
}
