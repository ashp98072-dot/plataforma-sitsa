// MIL-ACEL-HOMOLOGACION-01 — Laboratorio local de demostración (SOLO bases sintéticas, solo 127.0.0.1). No migra datos reales, no despliega, no toca producción.
// Uso:  node scripts/lab/homologacion/lab.mjs <preflight|sembrar|usuarios|iniciar|detener|estado> [--reiniciar]
// Perfil de guarda: «Windows» existente (MIL-06): MariaDB 11.8.9 en 127.0.0.1:3407, datadir ...\Milenium-Laboratorio\datos-sinteticos, base mil06_sintetico, usuario mil06_app.
// La guarda del producto NO se modifica ni se evita: si la base no cumple su identidad, las pantallas de laboratorio responden «Laboratorio no disponible».
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import readline from 'node:readline/promises';
import mysql from 'mysql2/promise';

const cmd = process.argv[2] ?? '', reiniciar = process.argv.includes('--reiniciar');
const cfg = {
  host: '127.0.0.1',
  puertoDb: Number(process.env.LAB_DB_PORT || 3407), db: process.env.LAB_DB_NAME || 'mil06_sintetico', usuarioApp: process.env.LAB_DB_USUARIO || 'mil06_app', passApp: process.env.LAB_DB_PASSWORD ?? '',
  usuarioRoot: process.env.LAB_DB_ROOT_USUARIO || 'root', passRoot: process.env.LAB_DB_ROOT_PASSWORD ?? '',
  puertoWeb: process.env.LAB_WEB_PORT || '3171', password: process.env.LAB_PASSWORD_DEMO || 'Demo-Lab-2026!',
  carpeta: path.resolve(process.env.LAB_CARPETA || path.join(process.cwd(), '.lab-homologacion')),
  // identidad que exige la guarda del perfil Windows (estados-lab.ts); no se cambia aquí
  datadirEsperado: 'd:/desarrollo/novalvion/milenium-laboratorio/datos-sinteticos', versionPrefijo: '11.8.9-MariaDB',
};
fs.mkdirSync(cfg.carpeta, { recursive: true });
const archivo = n => path.join(cfg.carpeta, n);
const ok = (m) => console.log(`  [OK]    ${m}`), mal = (m) => { console.log(`  [FALLA] ${m}`); fallas++; }, aviso = m => console.log(`  [AVISO] ${m}`);
let fallas = 0;
const PRUEBA_LOCAL = process.env.LAB_PRUEBA_LOCAL === 'SI';   // SOLO para probar estas herramientas fuera del laboratorio de Walter: la guarda del producto sigue rechazando las pantallas de laboratorio
const normalizar = d => String(d ?? '').replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
const conectar = (usuario, password, database) => mysql.createConnection({ host: cfg.host, port: cfg.puertoDb, user: usuario, password, database, multipleStatements: true });

async function identidad() {
  let c;
  try { c = await conectar(cfg.usuarioRoot, cfg.passRoot); }
  catch (e) { mal(`No se pudo conectar como ${cfg.usuarioRoot} a ${cfg.host}:${cfg.puertoDb} (${e.code ?? e.message}). Inicie el MariaDB del laboratorio sintético o defina LAB_DB_ROOT_PASSWORD.`); return null; }
  const [[r]] = await c.query('SELECT VERSION() v, @@datadir d, @@bind_address b, @@port p');
  r.d = normalizar(r.d);
  const m = PRUEBA_LOCAL ? aviso : mal;
  (String(r.v).startsWith(cfg.versionPrefijo) ? ok : m)(`Versión del servidor ${r.v} (se exige ${cfg.versionPrefijo})`);
  (r.d === cfg.datadirEsperado ? ok : m)(`Directorio de datos ${r.d} (se exige ${cfg.datadirEsperado})`);
  (r.b === '127.0.0.1' ? ok : mal)(`Escucha solo en ${r.b} (se exige 127.0.0.1)`);
  (Number(r.p) === 3407 || PRUEBA_LOCAL ? ok : mal)(`Puerto ${r.p} (se exige 3407)`);
  if (PRUEBA_LOCAL) console.log('  [AVISO] LAB_PRUEBA_LOCAL=SI: identidad no exigida; las pantallas de laboratorio del producto responderán «Laboratorio no disponible».');
  return c;
}

async function preflight() {
  console.log('Comprobaciones de solo lectura del laboratorio:');
  const [maj] = process.versions.node.split('.').map(Number); (maj >= 22 ? ok : mal)(`Node ${process.versions.node} (se exige 22 o superior)`);
  for (const f of ['node_modules/next/dist/bin/next', 'node_modules/mysql2/package.json', 'node_modules/vitest/package.json']) (fs.existsSync(f) ? ok : mal)(`${f} (ejecute npm ci si falta)`);
  const root = await identidad(); if (!root) return;
  const [dbs] = await root.query('SELECT SCHEMA_NAME s FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [cfg.db]);
  if (!dbs.length) mal(`La base ${cfg.db} no existe. Cree una base vacía con: CREATE DATABASE ${cfg.db} CHARACTER SET utf8mb4;`);
  else {
    const [[t]] = await root.query('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [cfg.db]);
    ok(`La base ${cfg.db} existe y tiene ${t.n} tablas${t.n > 0 ? ' (para sembrar de nuevo use --reiniciar)' : ' (vacía, lista para sembrar)'}`);
  }
  try { const a = await conectar(cfg.usuarioApp, cfg.passApp); const [[g]] = await a.query('SELECT CURRENT_USER() u'); ok(`El usuario ${g.u} conecta`); const [gr] = await a.query('SHOW GRANTS'); (gr.some(x => /ALL PRIVILEGES/i.test(Object.values(x)[0])) ? ok : aviso)('Privilegios del usuario de la aplicación sobre la base'); await a.end(); }
  catch (e) { mal(`El usuario ${cfg.usuarioApp} no conecta (${e.code ?? e.message}). Defina LAB_DB_PASSWORD si tiene contraseña.`); }
  await root.end();
  console.log(fallas ? `\nPREFLIGHT CON ${fallas} FALLA(S): corrija antes de continuar.` : '\nPREFLIGHT CORRECTO.');
  process.exitCode = fallas ? 1 : 0;
}

async function sembrar() {
  console.log('Siembra de la base sintética con el arnés existente (recorridos consolidados) y traslado a la base del laboratorio:');
  const root = await identidad(); if (!root) { process.exitCode = 1; return; }
  if (fallas) { console.log('La identidad del servidor no es la del laboratorio sintético: no se siembra.'); process.exitCode = 1; return; }
  const [[t]] = await root.query('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [cfg.db]);
  if (t.n > 0 && !reiniciar) { console.log(`La base ${cfg.db} ya tiene ${t.n} tablas. Para recrearla (se BORRA solo esa base sintética) repita con --reiniciar.`); process.exitCode = 1; return; }
  if (t.n > 0) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const r = await rl.question(`Se borrará y recreará la base SINTÉTICA «${cfg.db}» en ${cfg.host}:${cfg.puertoDb}. Escriba el nombre de la base para confirmar: `); rl.close();
    if (r.trim() !== cfg.db) { console.log('Confirmación distinta: no se hizo nada.'); process.exitCode = 1; return; }
  }
  // 1) El arnés instala y puebla una base DESECHABLE temporal (nombre mil04_lab_<hex>, exigido por el instalador) en este mismo servidor.
  const nombreArchivo = archivo('base-temporal.txt'); try { fs.unlinkSync(nombreArchivo); } catch { /* */ }
  const env = { ...process.env, CONS_E2E: 'SI', CONS_DB_PORT: String(cfg.puertoDb), CONS_CONSERVAR: 'SI', CONS_INSUMOS_ARCHIVO: archivo('insumos.json'), CONS_BASE_ARCHIVO: nombreArchivo, MIL06_ESTADOS_LAB: 'si' };
  delete env.CONS_DB_NOMBRE; delete env.CONS_DB_USUARIO;
  console.log('Ejecutando el arnés (varios minutos). Salida completa en', archivo('sembrado.log'));
  const log = fs.openSync(archivo('sembrado.log'), 'w'), npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const r = spawnSync(npx, ['vitest', 'run', 'src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts', '--no-file-parallelism'], { env, stdio: ['ignore', log, log], shell: process.platform === 'win32' });
  fs.closeSync(log);
  if (r.status !== 0 || !fs.existsSync(nombreArchivo)) { console.log(`EL ARNÉS TERMINÓ CON ERROR (código ${r.status}). Revise ${archivo('sembrado.log')} y avise; no continúe.`); process.exitCode = 1; return; }
  const temporal = fs.readFileSync(nombreArchivo, 'utf8').trim();
  if (!/^mil04_lab_[a-f0-9]{32}$/.test(temporal)) { console.log('Nombre de base temporal inesperado; se detiene.'); process.exitCode = 1; return; }
  ok(`Base temporal sembrada: ${temporal}`);
  // 2) Traslado a la base del laboratorio (mismo mecanismo de respaldo/restauración verificado en R09: mariadb-dump --routines --triggers).
  const bin = n => process.env.LAB_MARIADB_BIN ? path.join(process.env.LAB_MARIADB_BIN, n) : n;
  const cli = ['--no-defaults', '-h', cfg.host, '-P', String(cfg.puertoDb), `-u${cfg.usuarioRoot}`, ...(cfg.passRoot ? [`-p${cfg.passRoot}`] : [])];
  const volcado = archivo('base-sintetica.sql'), fd = fs.openSync(volcado, 'w');
  const d = spawnSync(bin('mariadb-dump'), [...cli, '--single-transaction', '--routines', '--triggers', '--events', '--hex-blob', '--default-character-set=utf8mb4', '--skip-lock-tables', temporal], { stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28 }); fs.closeSync(fd);
  if (d.status !== 0) { console.log('mariadb-dump falló (¿está en el PATH o en LAB_MARIADB_BIN?):', String(d.stderr).slice(0, 400)); process.exitCode = 1; return; }
  ok(`Volcado generado (${Math.round(fs.statSync(volcado).size / 1048576)} MB) en ${volcado}`);
  if (t.n > 0) await root.query(`DROP DATABASE \`${cfg.db}\``);
  await root.query(`CREATE DATABASE IF NOT EXISTS \`${cfg.db}\` CHARACTER SET utf8mb4`);
  const fi = fs.openSync(volcado, 'r');
  const m = spawnSync(bin('mariadb'), [...cli, '--default-character-set=utf8mb4', cfg.db], { stdio: [fi, 'ignore', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 26 }); fs.closeSync(fi);
  if (m.status !== 0) { console.log('La restauración falló:', String(m.stderr).slice(0, 400)); process.exitCode = 1; return; }
  await root.query(`GRANT ALL PRIVILEGES ON \`${cfg.db}\`.* TO '${cfg.usuarioApp}'@'%'`).catch(() => root.query(`GRANT ALL PRIVILEGES ON \`${cfg.db}\`.* TO '${cfg.usuarioApp}'@'127.0.0.1'`)).catch(() => root.query(`GRANT ALL PRIVILEGES ON \`${cfg.db}\`.* TO '${cfg.usuarioApp}'@'localhost'`)).catch(() => aviso('No se pudieron conceder privilegios (puede que ya existan)'));
  // 3) Verificación del traslado y limpieza de la base temporal.
  const cuenta = async db => (await root.query('SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=?) t, (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=?) g', [db, db]))[0][0];
  const a = await cuenta(temporal), b = await cuenta(cfg.db);
  const [[ea]] = await root.query(`SELECT COUNT(*) n FROM \`${temporal}\`.cont_asientos`), [[eb]] = await root.query(`SELECT COUNT(*) n FROM \`${cfg.db}\`.cont_asientos`);
  if (a.t !== b.t || a.g !== b.g || ea.n !== eb.n) { console.log(`El traslado no coincide (tablas ${a.t}/${b.t}, triggers ${a.g}/${b.g}, asientos ${ea.n}/${eb.n}). Se conserva la base temporal ${temporal}.`); process.exitCode = 1; return; }
  ok(`Traslado verificado: ${b.t} tablas, ${b.g} triggers, ${eb.n} asientos`);
  await root.query(`DROP DATABASE \`${temporal}\``); ok('Base temporal eliminada (solo la desechable sembrada por el arnés)');
  await root.end();
  console.log('SIEMBRA CORRECTA. Siguiente paso: usuarios.');
}

async function usuarios() {
  console.log('Usuarios, permisos y módulos de demostración:');
  const c = await conectar(cfg.usuarioApp, cfg.passApp, cfg.db);
  const { scryptSync, randomBytes } = crypto;
  const hash = p => { const salt = randomBytes(32).toString('hex'); return { salt, h: scryptSync(p, salt, 64).toString('hex') }; };   // mismo algoritmo que src/lib/password.ts
  const [us] = await c.query('SELECT id, username, nombre FROM usuarios WHERE id IN (91,92,93,94,98) ORDER BY id');
  if (!us.length) { console.log('No hay usuarios sembrados: ejecute primero «sembrar».'); process.exitCode = 1; return; }
  for (const u of us) { const { salt, h } = hash(cfg.password); await c.query('UPDATE usuarios SET password_hash=?, salt=?, activo=1 WHERE id=?', [h, salt, u.id]); }
  // administrador sintético para el módulo de Canecas (la guarda del módulo solo da acceso por permiso de módulo o rol Admin)
  const { salt, h } = hash(cfg.password);
  await c.query("INSERT INTO usuarios (id, username, nombre, password_hash, salt, rol_global, acceso_todas_empresas) VALUES (7090,'admin_lab','Administrador de laboratorio (sintético)',?,?,'Admin',1) ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash), salt=VALUES(salt)", [h, salt]);
  await c.query('INSERT IGNORE INTO usuario_empresa (empresa_id, usuario_id) VALUES (1,7090),(2,7090)');
  // permisos de módulo: los mismos que usa el recorrido de navegador del CI (solo se agregan los que faltan)
  const base = ['cxc_cuentas', 'cxc_cobros', 'cxc_anular_cobro', 'facturacion', 'contabilidad', 'cxp_facturas', 'tes_bancos', 'tes_conciliacion', 'tes_autorizar', 'tes_politica', 'facturacion_confirmar_banco', 'facturacion_ver_confirmaciones_bancarias', 'contabilidad_balance', 'contabilidad_calendario_ver'];
  for (const m of base) {
    await c.query("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 91, NULL, ?, 1, 1, 1, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=91 AND modulo=?)", [m, m]);
    await c.query("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 94, NULL, ?, 1, 1, 1, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=94 AND modulo=?)", [m, m]);
    await c.query("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 92, NULL, ?, 1, 0, 0, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=92 AND modulo=?)", [m, m]);
  }
  // la segunda persona que emite autorizaciones necesita edición en Contabilidad
  await c.query("UPDATE usuario_modulo SET puede_editar=1, puede_crear=1 WHERE usuario_id=92 AND empresa_id IS NULL AND modulo='contabilidad'");
  await c.query("UPDATE empresas SET modulos_json='[\"contabilidad\",\"facturacion\",\"compras\",\"reportes\",\"tms\",\"canecas\"]' WHERE id IN (1,2)");
  ok(`${us.length} usuarios con contraseña sintética + admin_lab; módulos habilitados`);
  const [ent] = await c.query("SELECT id, codigo, nombre FROM cont_entidades WHERE empresa_id=1 ORDER BY id");
  fs.writeFileSync(archivo('usuarios.txt'), [`Contraseña de todos (sintética): ${cfg.password}`, ...us.map(u => `${u.username}  (id ${u.id})  ${u.nombre ?? ''}`), 'admin_lab  (id 7090)  Administrador sintético (Canecas)', '', 'Entidades de la empresa A (slug «qa»):', ...ent.map(e => `  ${e.id}  ${e.codigo}  ${e.nombre}`)].join(os.EOL));
  console.log(fs.readFileSync(archivo('usuarios.txt'), 'utf8')); await c.end();
}

const leePid = () => { try { return Number(fs.readFileSync(archivo('next.pid'), 'utf8')); } catch { return 0; } };
const vivo = pid => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
async function iniciar() {
  const pid = leePid(); if (vivo(pid)) { console.log(`El laboratorio ya está iniciado (PID ${pid}) en http://127.0.0.1:${cfg.puertoWeb}`); return; }
  const secretoArchivo = archivo('auth.secret'); if (!fs.existsSync(secretoArchivo)) fs.writeFileSync(secretoArchivo, crypto.randomBytes(32).toString('hex'));
  const env = { ...process.env, DB_HOST: cfg.host, DB_PORT: String(cfg.puertoDb), DB_USER: cfg.usuarioApp, DB_PASSWORD: cfg.passApp, DB_NAME: cfg.db, AUTH_SECRET: fs.readFileSync(secretoArchivo, 'utf8'), NEXT_TELEMETRY_DISABLED: '1',
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=4096`.trim(),
    MIL06_ESTADOS_LAB: 'si', FEL_ANULACION_SIMULADA: 'LABORATORIO', MIL07_CXP_ANTICIPOS_LAB: 'si', MIL_CXC_COMPENSACIONES_LAB: 'si', MIL_CXC_CONTROL_CREDITO_LAB: 'si', MIL_CXC_CUOTAS_LAB: 'si', MIL_CXC_CHEQUES_LAB: 'si', MIL_CXC_NOTAS_CONTABLES_LAB: 'si', MIL04_LAB: 'aislado-3407', MIL04_DB: cfg.db, NOTAS_FISCALES_PUERTO: 'SIMULADO_LABORATORIO' };
  delete env.NODE_ENV; delete env.MIL_LAB_PERFIL; delete env.MIL06_PERFIL_LAB; delete env.GITHUB_ACTIONS;
  const log = fs.openSync(archivo('next.log'), 'a');
  const p = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', cfg.puertoWeb, '--webpack'], { env, detached: true, stdio: ['ignore', log, log], windowsHide: true });
  p.unref(); fs.writeFileSync(archivo('next.pid'), String(p.pid));
  process.stdout.write('Iniciando (la primera carga compila las pantallas y puede tardar) ');
  for (let i = 0; i < 180; i++) { try { const r = await fetch(`http://127.0.0.1:${cfg.puertoWeb}/login`); if (r.status < 500) { console.log(`\nLISTO: http://127.0.0.1:${cfg.puertoWeb}/login  (PID ${p.pid}, bitácora ${archivo('next.log')})`); return; } } catch { /* aún no */ } process.stdout.write('.'); await new Promise(r => setTimeout(r, 2000)); }
  console.log('\nNo respondió a tiempo; revise', archivo('next.log')); process.exitCode = 1;
}
function detener() {
  const pid = leePid(); if (!pid || !vivo(pid)) { console.log('El laboratorio no está iniciado (no se tocó ningún otro proceso).'); try { fs.unlinkSync(archivo('next.pid')); } catch { /* */ } return; }
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); else { try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* */ } } }
  try { fs.unlinkSync(archivo('next.pid')); } catch { /* */ }
  console.log(`Laboratorio detenido (solo el proceso web PID ${pid} y sus hijos). La base de datos NO se detuvo ni se modificó.`);
}
async function estado() {
  const pid = leePid(); console.log(vivo(pid) ? `Web: iniciado (PID ${pid}) http://127.0.0.1:${cfg.puertoWeb}/login` : 'Web: detenido');
  try { const c = await conectar(cfg.usuarioApp, cfg.passApp, cfg.db); const [[n]] = await c.query('SELECT COUNT(*) n FROM usuarios'); console.log(`Base ${cfg.db}: alcanzable, ${n.n} usuarios`); await c.end(); } catch (e) { console.log(`Base ${cfg.db}: no alcanzable (${e.code ?? e.message})`); }
}
const tabla = { preflight, sembrar, usuarios, iniciar, detener, estado };
if (!tabla[cmd]) { console.log('Uso: node scripts/lab/homologacion/lab.mjs <preflight|sembrar|usuarios|iniciar|detener|estado> [--reiniciar]'); process.exit(2); }
await tabla[cmd]();
