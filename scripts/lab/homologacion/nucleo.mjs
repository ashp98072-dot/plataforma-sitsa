// MIL-ACEL-HOMOLOGACION-02 — Núcleo seguro del laboratorio de demostración (SOLO base sintética autorizada, solo 127.0.0.1).
// La identidad exigida es CONSTANTE: no hay variable de entorno ni argumento que cambie servidor, puerto, base o usuario. Las funciones reciben la
// configuración por parámetro únicamente para que las PRUEBAS (src/lib/lab-homologacion/*.test.ts, contra un servidor local aislado) puedan ejercitarlas;
// la línea de comandos (lab.mjs) siempre usa ESPERADO.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import mysql from 'mysql2/promise';

export const ESPERADO = Object.freeze({
  host: '127.0.0.1', puerto: 3407, version: '11.8.9-MariaDB', datadir: 'd:/desarrollo/novalvion/milenium-laboratorio/datos-sinteticos',
  db: 'mil06_sintetico', usuarioApp: 'mil06_app', usuarioRoot: 'root', hostsApp: Object.freeze(['127.0.0.1', 'localhost', '::1']),
  puertoWeb: 3171,
});
export const USUARIOS_SEMBRADOS = Object.freeze([[91, 'u91'], [92, 'u92'], [93, 'u93'], [94, 'u94'], [98, 'u98']]);   // los crea el arnés con password_hash='x'
export const TABLA_ORIGEN = 'lab_homologacion_origen';
const normalizar = d => String(d ?? '').replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();

/** Variables de entorno que NO se soportan: antes eran puertas para redirigir el laboratorio. */
export const VARIABLES_NO_SOPORTADAS = ['LAB_DB_PORT', 'LAB_DB_NAME', 'LAB_DB_USUARIO', 'LAB_DB_ROOT_USUARIO', 'LAB_DB_ROOT_PASSWORD', 'LAB_PRUEBA_LOCAL', 'LAB_CARPETA', 'LAB_WEB_PORT', 'LAB_PASSWORD_DEMO', 'CONS_DB_NOMBRE', 'CONS_DB_USUARIO', 'CONS_DB_SOCKET'];
export function variablesNoSoportadasPresentes(env = process.env) { return VARIABLES_NO_SOPORTADAS.filter(v => env[v] !== undefined && env[v] !== ''); }

/** Identidad: función pura. */
export function evaluarIdentidad(info, esperado = ESPERADO) {
  const fallas = [];
  if (!String(info.version).startsWith(esperado.version)) fallas.push(`versión ${info.version} (se exige ${esperado.version})`);
  if (normalizar(info.datadir) !== esperado.datadir) fallas.push(`datadir ${normalizar(info.datadir)} (se exige ${esperado.datadir})`);
  if (info.bind !== esperado.host) fallas.push(`escucha en ${info.bind} (se exige ${esperado.host})`);
  if (Number(info.puerto) !== esperado.puerto) fallas.push(`puerto ${info.puerto} (se exige ${esperado.puerto})`);
  return { ok: fallas.length === 0, fallas };
}

/** Entorno de un proceso hijo: lista BLANCA; no hereda credenciales, .env, correo, FEL ni variables CONS_/REP_/DB_ del shell. */
const HEREDABLES = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'SystemDrive', 'USERNAME', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'LANG', 'LC_ALL', 'TZ'];
export function entornoLimpio(propio = {}, base = process.env) {
  const env = {};
  for (const k of HEREDABLES) if (base[k] !== undefined) env[k] = base[k];
  return { ...env, NEXT_TELEMETRY_DISABLED: '1', ...propio };
}

/** Archivos de entorno que Next cargaría solos: se rechazan (podrían traer credenciales, correo o certificador reales). */
export function archivosEnvPeligrosos(raiz) { try { return fs.readdirSync(raiz).filter(f => /^\.env(\..+)?$/.test(f) && !/\.example$|\.sample$/.test(f)); } catch { return []; } }

/** Hosts de usuario aptos para GRANT: solo loopback; nunca '%'. */
export function hostsConcedibles(hostsExistentes, esperado = ESPERADO) { return hostsExistentes.filter(h => esperado.hostsApp.includes(h)); }

export class Bloqueo extends Error { constructor(msg) { super(msg); this.bloqueo = true; } }

export async function conectar(cfg, usuario, password, database) {
  return mysql.createConnection({ host: cfg.host, port: cfg.puerto, user: usuario, password, database, multipleStatements: true });
}
/** Abre una conexión root SIN contraseña (lo único que soporta el arnés) y valida la identidad. Se llama de nuevo antes de CADA operación que escribe. */
export async function exigirIdentidad(cfg, operacion) {
  let c;
  try { c = await conectar(cfg, cfg.usuarioRoot, ''); }
  catch (e) { throw new Bloqueo(`[${operacion}] No se pudo conectar como ${cfg.usuarioRoot} sin contraseña a ${cfg.host}:${cfg.puerto} (${e.code ?? e.message}). El arnés solo soporta root sin contraseña; si el laboratorio tiene contraseña administrativa, NO continúe: avise antes de cualquier escritura.`); }
  const [[r]] = await c.query('SELECT VERSION() v, @@datadir d, @@bind_address b, @@port p');
  const ev = evaluarIdentidad({ version: r.v, datadir: r.d, bind: r.b, puerto: r.p }, cfg);
  if (!ev.ok) { await c.end(); throw new Bloqueo(`[${operacion}] El servidor NO es el laboratorio sintético autorizado: ${ev.fallas.join('; ')}. No se escribe nada.`); }
  return c;
}
async function conIdentidad(cfg, operacion, fn) { const c = await exigirIdentidad(cfg, operacion); try { return await fn(c); } finally { await c.end().catch(() => null); } }
const tablasDe = async (c, db) => Number((await c.query('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [db]))[0][0].n);
const sha256Archivo = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

export async function preflight(cfg, raiz, log = console.log) {
  const fallas = [], ok = m => log(`  [OK]    ${m}`), mal = m => { log(`  [FALLA] ${m}`); fallas.push(m); };
  const [maj] = process.versions.node.split('.').map(Number); (maj >= 22 ? ok : mal)(`Node ${process.versions.node} (se exige 22 o superior)`);
  for (const f of ['node_modules/next/dist/bin/next', 'node_modules/mysql2/package.json', 'node_modules/vitest/vitest.mjs']) (fs.existsSync(path.join(raiz, f)) ? ok : mal)(`${f} (ejecute npm ci si falta)`);
  const envs = archivosEnvPeligrosos(raiz); (envs.length ? mal : ok)(envs.length ? `Hay archivos de entorno (${envs.join(', ')}): podrían cargar credenciales, correo o certificadores reales. Use una copia limpia del candidato.` : 'Sin archivos .env en la copia del candidato');
  const nosop = variablesNoSoportadasPresentes(); (nosop.length ? mal : ok)(nosop.length ? `Variables de entorno no soportadas definidas: ${nosop.join(', ')}. Elimínelas (la identidad del laboratorio es fija).` : 'Sin variables de redirección definidas');
  let c;
  try { c = await exigirIdentidad(cfg, 'preflight'); ok(`Identidad exacta del laboratorio: ${cfg.version} en ${cfg.host}:${cfg.puerto}, datadir autorizado`); }
  catch (e) { mal(e.message); return { fallas }; }
  try {
    const [[ex]] = await c.query('SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [cfg.db]);
    if (!ex.n) mal(`La base ${cfg.db} no existe: créela vacía con CREATE DATABASE ${cfg.db} CHARACTER SET utf8mb4;`);
    else { const t = await tablasDe(c, cfg.db); ok(`La base ${cfg.db} existe con ${t} tablas${t ? ' (poblada: «sembrar» se negará; «usuarios» exige su marca de origen)' : ' (vacía, lista para sembrar)'}`); }
    const { hosts, excesos } = await excesosDePermisos(c, cfg);
    (hostsConcedibles(hosts, cfg).length ? ok : mal)(`El usuario ${cfg.usuarioApp} existe para un host local (${hosts.join(', ') || 'ninguno'}); el arnés no lo crea ni concede a '%'`);
    (excesos.length ? mal : ok)(excesos.length ? `Permisos de ${cfg.usuarioApp} fuera del ámbito sintético: ${excesos.join(' | ')}` : `Los permisos existentes de ${cfg.usuarioApp} no exceden el ámbito sintético`);
  } finally { await c.end(); }
  return { fallas };
}


/** Privilegios que el arnés concede (y los ÚNICOS admitidos) a la cuenta de la aplicación, solo sobre la base sintética. */
export const PRIVILEGIOS_APP = Object.freeze(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'DROP', 'INDEX', 'REFERENCES', 'TRIGGER', 'EXECUTE', 'CREATE ROUTINE', 'ALTER ROUTINE', 'LOCK TABLES', 'CREATE TEMPORARY TABLES']);
/** En GRANT, «_» es comodín: se escapa para que el permiso cubra únicamente la base exacta. */
export const patronBase = db => db.replace(/[\\_%]/g, m => '\\' + m);

/** Analiza los permisos EXISTENTES de la cuenta de la aplicación (todos sus hosts). Devuelve las desviaciones del ámbito sintético autorizado. */
export async function excesosDePermisos(c, cfg) {
  const [cuentas] = await c.query('SELECT Host h FROM mysql.global_priv WHERE User=?', [cfg.usuarioApp]);
  const hosts = cuentas.map(x => x.h), excesos = [];
  const ambito = `\`${patronBase(cfg.db)}\`.*`;
  for (const h of hosts) {
    const [g] = await c.query(`SHOW GRANTS FOR ?@?`, [cfg.usuarioApp, h]);
    for (const fila of g) {
      const linea = String(Object.values(fila)[0]);
      const m = /^GRANT (.+?) ON (.+?) TO /s.exec(linea);
      if (!m) { excesos.push(`${cfg.usuarioApp}@${h}: concesión no reconocida (${linea.slice(0, 80)})`); continue; }
      const [, privs, sobre] = m, lista = privs.split(',').map(x => x.trim().toUpperCase());
      const concedeAlgo = !(lista.length === 1 && lista[0] === 'USAGE');
      if (!cfg.hostsApp.includes(h) && concedeAlgo) { excesos.push(`${cfg.usuarioApp}@${h}: tiene permisos desde un host no local`); continue; }
      if (sobre === '*.*') { if (concedeAlgo) excesos.push(`${cfg.usuarioApp}@${h}: permisos GLOBALES (${privs})`); }
      else if (sobre !== ambito) excesos.push(`${cfg.usuarioApp}@${h}: permisos sobre ${sobre} (fuera del ámbito sintético ${cfg.db})`);
      else { const de = lista.filter(x => !PRIVILEGIOS_APP.includes(x)); if (de.length) excesos.push(`${cfg.usuarioApp}@${h}: privilegios no autorizados (${de.join(', ')})`); }
      if (/WITH GRANT OPTION/i.test(linea)) excesos.push(`${cfg.usuarioApp}@${h}: GRANT OPTION`);
    }
  }
  return { hosts, excesos };
}
/** Conexión EFECTIVA como la cuenta de la aplicación: solo debe ver la base prevista y no leer mysql.*. */
export async function verificarConexionApp(cfg) {
  let a;
  try { a = await mysql.createConnection({ host: cfg.host, port: cfg.puerto, user: cfg.usuarioApp, password: '', connectTimeout: 8000 }); }
  catch (e) { throw new Bloqueo(`No se pudo comprobar la conexión efectiva de ${cfg.usuarioApp} sin contraseña (${e.code ?? e.message}). Debe existir para 127.0.0.1 y entrar sin contraseña.`); }
  try {
    const [[u]] = await a.query('SELECT CURRENT_USER() u'); const host = String(u.u).split('@').slice(1).join('@');
    if (!cfg.hostsApp.includes(host)) throw new Bloqueo(`La conexión de ${cfg.usuarioApp} se resolvió contra la cuenta ${u.u}, no local. No se continúa.`);
    const [dbs] = await a.query('SHOW DATABASES'); const vistas = dbs.map(d => Object.values(d)[0]).filter(d => d !== 'information_schema');
    if (vistas.length !== 1 || vistas[0] !== cfg.db) throw new Bloqueo(`La cuenta ${cfg.usuarioApp} ve bases distintas de ${cfg.db}: [${vistas.join(', ')}]. No se continúa (el arnés no modifica permisos ajenos). Si aparece «test», es el acceso anónimo que MariaDB instala por defecto a la base «test» (tabla mysql.db): retírelo usted como administrador del laboratorio y repita.`);
    const leeMysql = await a.query('SELECT 1 FROM mysql.global_priv LIMIT 1').then(() => true, () => false);
    if (leeMysql) throw new Bloqueo(`La cuenta ${cfg.usuarioApp} puede leer mysql.*. No se continúa.`);
  } finally { await a.end().catch(() => null); }
}
async function exigirAmbitoApp(c, cfg, efectiva = true) {
  const { hosts, excesos } = await excesosDePermisos(c, cfg);
  if (!hostsConcedibles(hosts, cfg).length) throw new Bloqueo(`El usuario ${cfg.usuarioApp} no existe para un host local; el arnés no lo crea ni concede a '%'. Pida una instrucción específica.`);
  if (excesos.length) throw new Bloqueo(`Los permisos existentes de ${cfg.usuarioApp} exceden el ámbito sintético autorizado; NO se modifican:\n    - ${excesos.join('\n    - ')}`);
  if (efectiva) await verificarConexionApp(cfg);
}

/** Prepara (una sola vez) la base vacía y la cuenta de la aplicación. SOLO tras verificar la identidad exacta; nunca modifica nada existente. */
export async function preparar(cfg, raiz, { log = console.log } = {}) {
  const ok = m => log(`  [OK]    ${m}`);
  const nosop = variablesNoSoportadasPresentes(); if (nosop.length) throw new Bloqueo(`Variables no soportadas definidas: ${nosop.join(', ')}.`);
  const envs = archivosEnvPeligrosos(raiz); if (envs.length) throw new Bloqueo(`Hay archivos de entorno (${envs.join(', ')}). Use una copia limpia del candidato.`);
  await conIdentidad(cfg, 'preparar', async c => {
    const [[ex]] = await c.query('SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [cfg.db]);
    if (ex.n) ok(`La base ${cfg.db} ya existe (no se toca)`); else { await c.query(`CREATE DATABASE \`${cfg.db}\` CHARACTER SET utf8mb4`); ok(`Base ${cfg.db} creada vacía`); }
    const [us] = await c.query('SELECT Host h FROM mysql.global_priv WHERE User=?', [cfg.usuarioApp]);
    if (us.length) ok(`El usuario ${cfg.usuarioApp} ya existe (${us.map(x => x.h).join(', ')}): no se modifica su contraseña ni sus permisos`);
    else { await c.query(`CREATE USER ?@'127.0.0.1' IDENTIFIED BY ''`, [cfg.usuarioApp]); ok(`Usuario ${cfg.usuarioApp}@127.0.0.1 creado sin permisos (los concede «sembrar», solo sobre ${cfg.db})`); }
  });
}

/** Siembra: SOLO en una base vacía. El arnés crea una base temporal desechable; se traslada y se deja una MARCA de origen. No se borra ninguna base. */
export async function sembrar(cfg, raiz, carpeta, { ejecutarArnes, bin = n => n, log = console.log } = {}) {
  const ok = m => log(`  [OK]    ${m}`);
  const nosop = variablesNoSoportadasPresentes(); if (nosop.length) throw new Bloqueo(`Variables no soportadas definidas: ${nosop.join(', ')}.`);
  const envs = archivosEnvPeligrosos(raiz); if (envs.length) throw new Bloqueo(`Hay archivos de entorno (${envs.join(', ')}) que podrían cargar credenciales, correo o certificadores reales. Retírelos o use una copia limpia del candidato; no se siembra nada.`);
  await conIdentidad(cfg, 'sembrar:comprobar-base-vacía', async c => {
    const [[ex]] = await c.query('SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [cfg.db]);
    if (!ex.n) throw new Bloqueo(`La base ${cfg.db} no existe: créela vacía (CREATE DATABASE ${cfg.db} CHARACTER SET utf8mb4;) y repita.`);
    const t = await tablasDe(c, cfg.db);
    if (t > 0) throw new Bloqueo(`La base ${cfg.db} ya tiene ${t} tablas. En esta primera homologación NO se recrea ni se borra ninguna base poblada: pida una instrucción específica.`);
    await exigirAmbitoApp(c, cfg, false);   // permisos existentes de la cuenta: antes de cualquier escritura
  });
  const nombreArchivo = path.join(carpeta, 'base-temporal.txt'); try { fs.unlinkSync(nombreArchivo); } catch { /* */ }
  await ejecutarArnes({ puerto: cfg.puerto, nombreArchivo, insumos: path.join(carpeta, 'insumos.json'), registro: path.join(carpeta, 'sembrado.log') });
  const temporal = fs.existsSync(nombreArchivo) ? fs.readFileSync(nombreArchivo, 'utf8').trim() : '';
  if (!/^mil04_lab_[a-f0-9]{32}$/.test(temporal)) throw new Bloqueo('El arnés no dejó una base temporal con el nombre esperado; se detiene sin escribir en la base del laboratorio.');
  ok(`Base temporal sembrada por el arnés: ${temporal} (se conserva; no se borra)`);
  const dumpBin = bin('mariadb-dump'), cliBin = bin('mariadb'), cli = ['--no-defaults', '--protocol=tcp', '-h', cfg.host, '-P', String(cfg.puerto), `-u${cfg.usuarioRoot}`];
  const volcado = path.join(carpeta, 'base-sintetica.sql'), fd = fs.openSync(volcado, 'w');
  const d = spawnSync(dumpBin, [...cli, '--single-transaction', '--routines', '--triggers', '--events', '--hex-blob', '--default-character-set=utf8mb4', '--skip-lock-tables', temporal], { stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28, env: entornoLimpio() }); fs.closeSync(fd);
  if (d.status !== 0) throw new Bloqueo(`mariadb-dump falló (¿en el PATH o LAB_MARIADB_BIN?): ${String(d.stderr).slice(0, 300)}`);
  const huella = sha256Archivo(volcado); ok(`Volcado ${Math.round(fs.statSync(volcado).size / 1048576)} MB, sha256 ${huella.slice(0, 16)}…`);
  // revalida justo antes de crear/restaurar
  await conIdentidad(cfg, 'sembrar:restaurar', async c => {
    if (await tablasDe(c, cfg.db) > 0) throw new Bloqueo(`La base ${cfg.db} dejó de estar vacía; se detiene.`);
    const fi = fs.openSync(volcado, 'r');
    const m = spawnSync(cliBin, [...cli, '--default-character-set=utf8mb4', cfg.db], { stdio: [fi, 'ignore', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 26, env: entornoLimpio() }); fs.closeSync(fi);
    if (m.status !== 0) throw new Bloqueo(`La restauración falló (la base ${cfg.db} queda como está; no se borra): ${String(m.stderr).slice(0, 300)}`);
  });
  await conIdentidad(cfg, 'sembrar:verificar-y-marcar', async c => {
    const cuenta = async db => (await c.query('SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=?) t, (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=?) g', [db, db]))[0][0];
    const a = await cuenta(temporal), b = await cuenta(cfg.db);
    const [[ea]] = await c.query(`SELECT COUNT(*) n FROM \`${temporal}\`.cont_asientos`), [[eb]] = await c.query(`SELECT COUNT(*) n FROM \`${cfg.db}\`.cont_asientos`);
    if (a.t !== b.t || a.g !== b.g || ea.n !== eb.n) throw new Bloqueo(`El traslado no coincide (tablas ${a.t}/${b.t}, triggers ${a.g}/${b.g}, asientos ${ea.n}/${eb.n}). No se marca como sembrada; no se crearán usuarios.`);
    await c.query(`CREATE TABLE \`${cfg.db}\`.${TABLA_ORIGEN} (id TINYINT PRIMARY KEY, base_temporal VARCHAR(64) NOT NULL, volcado_sha256 CHAR(64) NOT NULL, tablas INT NOT NULL, triggers INT NOT NULL, asientos INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, usuarios_preparados TINYINT NOT NULL DEFAULT 0) ENGINE=InnoDB`);
    await c.query(`INSERT INTO \`${cfg.db}\`.${TABLA_ORIGEN} (id, base_temporal, volcado_sha256, tablas, triggers, asientos) VALUES (1,?,?,?,?,?)`, [temporal, huella, b.t, b.g, eb.n]);
    ok(`Traslado verificado (${b.t} tablas, ${b.g} triggers, ${eb.n} asientos) y marca de origen registrada`);
    // permisos: solo hosts de loopback del usuario existente; nunca '%', nunca se crea el usuario; la base se escapa (sin comodín «_»)
    const { hosts: todos, excesos } = await excesosDePermisos(c, cfg); const hosts = hostsConcedibles(todos, cfg);
    if (!hosts.length) throw new Bloqueo(`El usuario ${cfg.usuarioApp} no existe para un host local; el arnés no lo crea ni concede a '%'. Pida una instrucción específica.`);
    if (excesos.length) throw new Bloqueo(`Los permisos existentes de ${cfg.usuarioApp} exceden el ámbito sintético autorizado; NO se modifican:\n    - ${excesos.join('\n    - ')}`);
    for (const h of hosts) await c.query(`GRANT ${PRIVILEGIOS_APP.join(', ')} ON \`${patronBase(cfg.db)}\`.* TO ?@?`, [cfg.usuarioApp, h]);
    ok(`Privilegios sobre ${cfg.db} para ${cfg.usuarioApp}@{${hosts.join(', ')}} (nunca '%')`);
    await exigirAmbitoApp(c, cfg, true);
    ok(`Conexión efectiva de ${cfg.usuarioApp}: ve únicamente ${cfg.db}`);
  });
}

/** Usuarios: solo si la base lleva la marca de origen y solo sobre usuarios con procedencia acreditada (los creados por el arnés: password_hash='x'). */
export async function usuarios(cfg, carpeta, { password = crypto.randomBytes(12).toString('base64url') + '9!', log = console.log } = {}) {
  const ok = m => log(`  [OK]    ${m}`);
  const c = await exigirIdentidad(cfg, 'usuarios');
  try {
    await c.query(`USE \`${cfg.db}\``);
    const [ori] = await c.query(`SELECT * FROM ${TABLA_ORIGEN} WHERE id=1`).catch(() => [[]]);
    if (!ori.length) throw new Bloqueo(`La base ${cfg.db} no lleva la marca de origen del sembrado sintético autorizado (${TABLA_ORIGEN}). No se crea ni se modifica ningún usuario.`);
    const [[t]] = await c.query('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [cfg.db]); if (Number(t.n) !== Number(ori[0].tablas) + 1) throw new Bloqueo('El número de tablas ya no coincide con el sembrado verificado; se detiene.');
    await exigirAmbitoApp(c, cfg, true);
    if (Number(ori[0].usuarios_preparados) === 1) throw new Bloqueo('Los usuarios de demostración ya fueron preparados (contraseña en .lab-homologacion\\usuarios.txt). Para cambiarla pida una instrucción específica.');
    const [existentes] = await c.query('SELECT id, username, password_hash h, salt s FROM usuarios WHERE id IN (91,92,93,94,98,7090) OR username IN (\'u91\',\'u92\',\'u93\',\'u94\',\'u98\',\'admin_lab\')');
    const porId = new Map(existentes.map(u => [u.id, u]));
    for (const [id, nombre] of USUARIOS_SEMBRADOS) { const u = porId.get(id); if (!u || u.username !== nombre || u.h !== 'x' || u.s !== 'x') throw new Bloqueo(`El usuario ${nombre} (id ${id}) no tiene la procedencia sintética acreditada (ausente, otro nombre o contraseña ya cambiada). No se modifica nada.`); }
    if (existentes.some(u => u.id === 7090 || u.username === 'admin_lab')) throw new Bloqueo('Ya existe un usuario admin_lab o con id 7090 que no creó este arnés. No se modifica nada.');
    const hash = p => { const salt = crypto.randomBytes(32).toString('hex'); return { salt, h: crypto.scryptSync(p, salt, 64).toString('hex') }; };   // mismo algoritmo que src/lib/password.ts
    await c.beginTransaction();
    try {
      for (const [id] of USUARIOS_SEMBRADOS) { const { salt, h } = hash(password); await c.query("UPDATE usuarios SET password_hash=?, salt=? WHERE id=? AND password_hash='x'", [h, salt, id]); }
      const { salt, h } = hash(password);
      await c.query("INSERT INTO usuarios (id, username, nombre, password_hash, salt, rol_global, acceso_todas_empresas) VALUES (7090,'admin_lab','Administrador de laboratorio (sintético)',?,?,'Admin',1)", [h, salt]);
      await c.query('INSERT IGNORE INTO usuario_empresa (empresa_id, usuario_id) VALUES (1,7090),(2,7090)');
      const base = ['cxc_cuentas', 'cxc_cobros', 'cxc_anular_cobro', 'facturacion', 'contabilidad', 'cxp_facturas', 'tes_bancos', 'tes_conciliacion', 'tes_autorizar', 'tes_politica', 'facturacion_confirmar_banco', 'facturacion_ver_confirmaciones_bancarias', 'contabilidad_balance', 'contabilidad_calendario_ver'];
      for (const m of base) for (const [u, cr, ed] of [[91, 1, 1], [94, 1, 1], [92, 0, 0]]) await c.query('INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT ?, NULL, ?, 1, ?, ?, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=? AND modulo=?)', [u, m, cr, ed, u, m]);
      await c.query("UPDATE usuario_modulo SET puede_editar=1, puede_crear=1 WHERE usuario_id=92 AND empresa_id IS NULL AND modulo='contabilidad'");
      await c.query("UPDATE empresas SET modulos_json='[\"contabilidad\",\"facturacion\",\"compras\",\"reportes\",\"tms\",\"canecas\"]' WHERE id IN (1,2)");
      await c.query(`UPDATE ${TABLA_ORIGEN} SET usuarios_preparados=1 WHERE id=1`);
      await c.commit();
    } catch (e) { await c.rollback(); throw e; }
    const [ent] = await c.query('SELECT id, codigo, nombre FROM cont_entidades WHERE empresa_id=1 ORDER BY id');
    const listado = ['Usuarios: u91, u92, u93, u94, u98, admin_lab', '', 'Entidades de la empresa A (slug «qa»):', ...ent.map(e => `  ${e.id}  ${e.codigo}  ${e.nombre}`)].join('\r\n');
    fs.writeFileSync(path.join(carpeta, 'usuarios.txt'), `Contraseña de todos los usuarios de demostración (sintética, solo este laboratorio): ${password}\r\n\r\n${listado}`, { mode: 0o600 }); ok('Usuarios preparados');
    return { listado };
  } finally { await c.end(); }
}

/** Línea de comandos de un proceso (para verificar su identidad antes de detenerlo). */
export function lineaDeComando(pid) {
  if (process.platform === 'win32') {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], { encoding: 'utf8', env: entornoLimpio() });
    return r.status === 0 ? String(r.stdout).trim() : '';
  }
  try { return fs.readFileSync(`/proc/${Number(pid)}/cmdline`, 'utf8').replaceAll('\0', ' ').trim(); } catch { return ''; }
}
const norm = t => String(t).replaceAll('"', '').replaceAll('\\', '/').toLowerCase();
/** Línea de comandos de un servidor web del laboratorio. Con `rutaNext` (ruta absoluta del ejecutable de Next de ESTA copia) la comprobación es estricta. */
export const esProcesoDelLaboratorio = (linea, puerto, rutaNext) => /next[\\/]dist[\\/]bin[\\/]next/.test(linea) && /\bdev\b/.test(linea) && linea.includes(`--port ${puerto}`) && linea.includes('--hostname 127.0.0.1') && (!rutaNext || norm(linea).includes(norm(rutaNext)));
const ps = cmd => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', env: entornoLimpio() });
/** Hora real de inicio del proceso (ms desde 1970), leída del sistema operativo; null si no se puede. */
export function inicioProceso(pid) {
  pid = Number(pid);
  if (process.platform === 'win32') { const r = ps(`[DateTimeOffset]::new((Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`); const n = Number(String(r.stdout).trim()); return r.status === 0 && n > 0 ? n : null; }
  try {
    const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'), resto = st.slice(st.lastIndexOf(')') + 2).split(' '), ticks = Number(resto[19]);
    const bt = Number(/^btime (\d+)/m.exec(fs.readFileSync('/proc/stat', 'utf8'))[1]); return Math.round((bt + ticks / 100) * 1000);
  } catch { return null; }
}
const padreDe = pid => {
  if (process.platform === 'win32') { const r = ps(`(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").ParentProcessId`); const n = Number(String(r.stdout).trim()); return r.status === 0 && n > 0 ? n : 0; }
  try { const st = fs.readFileSync(`/proc/${Number(pid)}/stat`, 'utf8'); return Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]) || 0; } catch { return 0; }
};
/** PIDs que escuchan (LISTEN) en el puerto TCP indicado. */
export function pidsEscuchando(puerto) {
  if (process.platform === 'win32') { const r = ps(`Get-NetTCPConnection -State Listen -LocalPort ${Number(puerto)} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`); return String(r.stdout).split(/\s+/).map(Number).filter(n => n > 0); }
  const hex = Number(puerto).toString(16).toUpperCase().padStart(4, '0'), inodos = new Set();
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) { try { for (const l of fs.readFileSync(f, 'utf8').split('\n').slice(1)) { const c = l.trim().split(/\s+/); if (c.length > 9 && c[3] === '0A' && c[1].endsWith(':' + hex)) inodos.add(c[9]); } } catch { /* */ } }
  const r = [];
  if (inodos.size) for (const d of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) { try { for (const fd of fs.readdirSync(`/proc/${d}/fd`)) { const t = fs.readlinkSync(`/proc/${d}/fd/${fd}`); const m = /^socket:\[(\d+)\]$/.exec(t); if (m && inodos.has(m[1])) { r.push(Number(d)); break; } } } catch { /* */ } }
  return r;
}
const descendiente = (pid, raiz) => { for (let i = 0, p = pid; p && i < 8; i++, p = padreDe(p)) if (p === raiz) return true; return false; };
/** Identidad COMPLETA del servidor web registrado: ruta de esta copia, PID, hora real de inicio, puerto y dueño del puerto. */
export function verificarProcesoWeb(rec) {
  const falla = [];
  if (!rec || !Number.isInteger(rec.pid) || !rec.puerto || !rec.raiz) return { ok: false, fallas: ['registro incompleto'] };
  const rutaNext = path.join(rec.raiz, 'node_modules', 'next', 'dist', 'bin', 'next');
  const linea = lineaDeComando(rec.pid);
  if (!esProcesoDelLaboratorio(linea, rec.puerto, rutaNext)) falla.push(`la línea de comandos no es «next dev» de ${rec.raiz} en 127.0.0.1:${rec.puerto}`);
  const ini = inicioProceso(rec.pid);
  if (!rec.inicioProceso || ini === null || Math.abs(ini - rec.inicioProceso) > 2000) falla.push('la hora real de inicio del proceso no coincide con la registrada (PID reutilizado)');
  if (!pidsEscuchando(rec.puerto).some(l => descendiente(l, rec.pid))) falla.push(`el proceso no es el que escucha en el puerto ${rec.puerto}`);
  return { ok: falla.length === 0, fallas: falla };
}
const vivo = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const puertoLibre = (puerto) => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.once('listening', () => s.close(() => res(true))); s.listen(puerto, '127.0.0.1'); });
const leePid = carpeta => { try { return JSON.parse(fs.readFileSync(path.join(carpeta, 'next.pid'), 'utf8')); } catch { return null; } };

export async function iniciar(cfg, raiz, carpeta, { log = console.log, puertoWeb = cfg.puertoWeb } = {}) {
  const nosop = variablesNoSoportadasPresentes(); if (nosop.length) throw new Bloqueo(`Variables no soportadas definidas: ${nosop.join(', ')}.`);
  const envs = archivosEnvPeligrosos(raiz); if (envs.length) throw new Bloqueo(`Hay archivos de entorno (${envs.join(', ')}) que Next cargaría solos. Use una copia limpia del candidato.`);
  const previo = leePid(carpeta); if (previo && vivo(previo.pid) && verificarProcesoWeb(previo).ok) { log(`Ya iniciado (PID ${previo.pid}) en http://127.0.0.1:${previo.puerto}/login`); return; }
  await conIdentidad(cfg, 'iniciar', async c => {
    const [ori] = await c.query(`SELECT usuarios_preparados u FROM \`${cfg.db}\`.${TABLA_ORIGEN} WHERE id=1`).catch(() => [[]]);
    if (!ori.length || Number(ori[0].u) !== 1) throw new Bloqueo(`La base ${cfg.db} no está sembrada y preparada por este arnés (ejecute «sembrar» y «usuarios»).`);
    await exigirAmbitoApp(c, cfg, true);
  });
  if (!await puertoLibre(puertoWeb)) throw new Bloqueo(`El puerto ${puertoWeb} está ocupado por otro proceso; no se inicia (no se detiene nada ajeno).`);
  const secreto = path.join(carpeta, 'auth.secret'); if (!fs.existsSync(secreto)) fs.writeFileSync(secreto, crypto.randomBytes(32).toString('hex'));
  const env = entornoLimpio({
    DB_HOST: cfg.host, DB_PORT: String(cfg.puerto), DB_USER: cfg.usuarioApp, DB_PASSWORD: process.env.LAB_DB_PASSWORD ?? '', DB_NAME: cfg.db, AUTH_SECRET: fs.readFileSync(secreto, 'utf8'),
    NODE_OPTIONS: '--max-old-space-size=4096', MIL06_ESTADOS_LAB: 'si', FEL_ANULACION_SIMULADA: 'LABORATORIO', MIL07_CXP_ANTICIPOS_LAB: 'si', MIL_CXC_COMPENSACIONES_LAB: 'si', MIL_CXC_CONTROL_CREDITO_LAB: 'si', MIL_CXC_CUOTAS_LAB: 'si', MIL_CXC_CHEQUES_LAB: 'si', MIL_CXC_NOTAS_CONTABLES_LAB: 'si', MIL04_LAB: 'aislado-3407', MIL04_DB: cfg.db, NOTAS_FISCALES_PUERTO: 'SIMULADO_LABORATORIO',
  });
  const logFd = fs.openSync(path.join(carpeta, 'next.log'), 'a');
  const p = spawn(process.execPath, [path.join(raiz, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--hostname', '127.0.0.1', '--port', String(puertoWeb), '--webpack'], { cwd: raiz, env, detached: true, stdio: ['ignore', logFd, logFd], windowsHide: true });
  p.unref(); await new Promise(r => setTimeout(r, 500));
  fs.writeFileSync(path.join(carpeta, 'next.pid'), JSON.stringify({ pid: p.pid, puerto: puertoWeb, raiz, inicio: Date.now(), inicioProceso: inicioProceso(p.pid) }));
  for (let i = 0; i < 180; i++) {
    if (!vivo(p.pid)) throw new Bloqueo(`El proceso web terminó; revise ${path.join(carpeta, 'next.log')}`);
    try { const r = await fetch(`http://127.0.0.1:${puertoWeb}/login`); if (r.status < 500) { const v = verificarProcesoWeb(JSON.parse(fs.readFileSync(path.join(carpeta, 'next.pid'), 'utf8'))); if (!v.ok) throw new Bloqueo(`El proceso que responde no coincide con el lanzado (${v.fallas.join('; ')}); ejecute «detener».`); log(`LISTO: http://127.0.0.1:${puertoWeb}/login  (PID ${p.pid})`); return; } } catch (e) { if (e.bloqueo) throw e; }
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Bloqueo(`No respondió a tiempo; revise ${path.join(carpeta, 'next.log')}`);
}

export function detener(carpeta, { log = console.log } = {}) {
  const rec = leePid(carpeta);
  if (!rec) { log('No hay laboratorio registrado (no se tocó ningún proceso).'); return false; }
  if (!vivo(rec.pid)) { fs.unlinkSync(path.join(carpeta, 'next.pid')); log('El proceso registrado ya no existe (no se tocó ningún otro).'); return false; }
  const v = verificarProcesoWeb(rec);
  if (!v.ok) { log(`El PID ${rec.pid} NO es el servidor web de este laboratorio (${v.fallas.join('; ')}). No se detiene nada.`); return false; }
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(rec.pid), '/T', '/F'], { stdio: 'ignore' }); else { try { process.kill(-rec.pid, 'SIGTERM'); } catch { try { process.kill(rec.pid, 'SIGTERM'); } catch { /* */ } } }
  fs.unlinkSync(path.join(carpeta, 'next.pid')); log(`Servidor web del laboratorio detenido (PID ${rec.pid} y sus hijos). MariaDB no se tocó.`); return true;
}

/** Ejecuta el arnés existente con entorno de lista blanca y puerto fijo. */
export function ejecutarArnesVitest(raiz) {
  return async ({ puerto, nombreArchivo, insumos, registro }) => {
    const env = entornoLimpio({ CONS_E2E: 'SI', CONS_DB_PORT: String(puerto), CONS_CONSERVAR: 'SI', CONS_INSUMOS_ARCHIVO: insumos, CONS_BASE_ARCHIVO: nombreArchivo, MIL06_ESTADOS_LAB: 'si' });
    const log = fs.openSync(registro, 'w');
    const r = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts', '--no-file-parallelism'], { cwd: raiz, env, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    if (r.status !== 0) throw new Bloqueo(`El arnés terminó con error (código ${r.status}). Revise ${registro}.`);
  };
}
