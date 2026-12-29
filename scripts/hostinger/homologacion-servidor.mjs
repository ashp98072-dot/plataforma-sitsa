#!/usr/bin/env node
// MIL-ACEL-HOSTINGER-02 — Instalador del perfil «homologacion-servidor» (MariaDB 11.8.9, base EXCLUSIVAMENTE sintética `hom_sintetico`, cuenta `hom_app`).
// Reutiliza el instalador consolidado (scripts/ci/integracion/instalador-consolidado.mjs) y las primitivas del laboratorio (identidad, patrón de permisos).
// Reglas: identidad del servidor validada ANTES de cada escritura; nunca `schema.sql --force`; errores SQL = falla; no se recrea ni borra una base poblada;
// solo se borra (en la prueba de restauración) una base que ESTA corrida creó con nombre estricto. Sin datos reales de Milenium.
//
// Uso: node scripts/hostinger/homologacion-servidor.mjs <preflight|preparar|instalar|sellar|endurecer|probar-aislamiento|usuarios|respaldar|probar-restauracion|verificar-restauracion [respaldo.sql]> [--artefacto hom-<64hex>]
// Variables: HOM_DB_HOST (127.0.0.1), HOM_DB_PORT (3306), HOM_ADMIN_USER (root), HOM_ADMIN_PASSWORD, HOM_DATADIR (opcional: exige ese datadir), HOM_SECRETOS (carpeta 0700, fuera del paquete).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { huellaEsquema, inventarioEsquema, huellaDeInventario, compararInventario } from './huella-esquema.mjs';
import { generarClaves } from './verificador-hom.mjs';
export const TABLA_MANIFIESTO = 'hom_control.hom_esquema_sellado';

export const HOM = Object.freeze({ db: 'hom_sintetico', dbControl: 'hom_control', usuario: 'hom_app', usuarioVerif: 'hom_verif', version: '11.8.9-MariaDB', hostsApp: Object.freeze(['127.0.0.1']), tablaMarca: 'hom_control.hom_perfil_origen', perfil: 'homologacion-servidor' });
// Privilegios (deben coincidir con src/lib/homologacion/verificar.ts; una prueba lo comprueba).
export const PRIVILEGIOS_INSTALACION = Object.freeze(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'DROP', 'INDEX', 'REFERENCES', 'TRIGGER', 'EXECUTE', 'CREATE ROUTINE', 'ALTER ROUTINE', 'LOCK TABLES', 'CREATE TEMPORARY TABLES']);
export const PRIVILEGIOS_EJECUCION = Object.freeze(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'INDEX', 'REFERENCES', 'EXECUTE', 'LOCK TABLES', 'CREATE TEMPORARY TABLES']);
export const PRIVILEGIOS_RETIRADOS = Object.freeze(PRIVILEGIOS_INSTALACION.filter(p => !PRIVILEGIOS_EJECUCION.includes(p)));   // DROP, TRIGGER, CREATE ROUTINE, ALTER ROUTINE
export const PRIVILEGIOS_VERIFICADOR = Object.freeze(['SELECT', 'TRIGGER', 'EXECUTE', 'SHOW VIEW']);
export const PRIVILEGIOS_APP = PRIVILEGIOS_INSTALACION;
export class Bloqueo extends Error { constructor(m) { super(m); this.bloqueo = true; } }
export const patronBase = db => db.replace(/[\\_%]/g, m => '\\' + m);
const normalizar = d => String(d ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export function cfgDeEntorno(env = process.env) {
  const host = env.HOM_DB_HOST || '127.0.0.1', puerto = Number(env.HOM_DB_PORT || 3306);
  if (host !== '127.0.0.1') throw new Bloqueo(`HOM_DB_HOST debe ser 127.0.0.1 (hay «${host}»): el servidor de homologación es local.`);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) throw new Bloqueo('HOM_DB_PORT inválido.');
  return { host, puerto, adminUser: env.HOM_ADMIN_USER || 'root', adminPassword: env.HOM_ADMIN_PASSWORD ?? '', datadir: env.HOM_DATADIR ? normalizar(env.HOM_DATADIR) : null, secretos: env.HOM_SECRETOS || null };
}
/** Pura: identidad del servidor frente a lo exigido. */
export function evaluarIdentidad(info, cfg) {
  const f = [];
  if (!String(info.version).startsWith(HOM.version)) f.push(`versión ${info.version} (se exige ${HOM.version})`);
  if (!['127.0.0.1', '::1'].includes(String(info.bind))) f.push(`escucha en ${info.bind} (se exige loopback)`);
  if (Number(info.puerto) !== cfg.puerto) f.push(`puerto ${info.puerto} (se esperaba ${cfg.puerto})`);
  if (cfg.datadir && normalizar(info.datadir) !== cfg.datadir) f.push(`datadir ${normalizar(info.datadir)} (se exige ${cfg.datadir})`);
  return { ok: f.length === 0, fallas: f };
}
const conectar = (cfg, extra = {}) => mysql.createConnection({ host: cfg.host, port: cfg.puerto, user: cfg.adminUser, password: cfg.adminPassword, multipleStatements: true, ...extra });
export async function exigirIdentidad(cfg, operacion) {
  let c; try { c = await conectar(cfg); } catch (e) { throw new Bloqueo(`[${operacion}] no se pudo conectar como ${cfg.adminUser} a ${cfg.host}:${cfg.puerto} (${e.code ?? e.message}).`); }
  const [[r]] = await c.query('SELECT VERSION() v, @@datadir d, @@bind_address b, @@port p, @@hostname h');
  const ev = evaluarIdentidad({ version: r.v, datadir: r.d, bind: r.b, puerto: r.p }, cfg);
  if (!ev.ok) { await c.end(); throw new Bloqueo(`[${operacion}] el servidor NO es el de homologación autorizado: ${ev.fallas.join('; ')}. No se escribe nada.`); }
  c.servidor = { version: r.v, datadir: r.d, puerto: Number(r.p), hostname: r.h };
  return c;
}
const conIdentidad = async (cfg, op, fn) => { const c = await exigirIdentidad(cfg, op); try { return await fn(c); } finally { await c.end().catch(() => null); } };
const existeBase = async (c, db) => Number((await c.query('SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [db]))[0][0].n) > 0;
const tablas = async (c, db) => Number((await c.query('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [db]))[0][0].n);
const escribirSecreto = (cfg, nombre, texto) => {
  if (!cfg.secretos) throw new Bloqueo('HOM_SECRETOS (carpeta fuera del paquete) es obligatoria para guardar credenciales.');
  fs.mkdirSync(cfg.secretos, { recursive: true, mode: 0o700 }); const ruta = path.join(cfg.secretos, nombre);
  fs.writeFileSync(ruta, texto, { mode: 0o600 }); return ruta;
};
/** Credenciales del SERVICIO VERIFICADOR (archivo propio; el proceso web nunca lo recibe). */
const leerVerificador = cfg => { const r = path.join(cfg.secretos ?? '', 'hom-verificador.env'); if (!cfg.secretos || !fs.existsSync(r)) throw new Bloqueo('Falta hom-verificador.env: ejecute «preparar» primero.'); return Object.fromEntries(fs.readFileSync(r, 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])); };
const leerSecretos = cfg => { const r = path.join(cfg.secretos ?? '', 'hom-secretos.env'); if (!cfg.secretos || !fs.existsSync(r)) throw new Bloqueo('Falta hom-secretos.env: ejecute «preparar» primero.'); return Object.fromEntries(fs.readFileSync(r, 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])); };

/** Analiza las concesiones EXISTENTES de una cuenta contra sus alcances admitidos. */
export function analizarConcesiones(cuenta, host, lineas, alcances) {
  const excesos = [];
  for (const l0 of lineas) {
    const l = String(l0), m = /^GRANT (.+?) ON (.+?) TO /s.exec(l); if (!m) { excesos.push(`${cuenta}@${host}: concesión no reconocida`); continue; }
    const privs = m[1].split(',').map(x => x.trim().toUpperCase()), solo = privs.length === 1 && privs[0] === 'USAGE';
    if (m[2] === '*.*') { if (!solo) excesos.push(`${cuenta}@${host}: permisos globales (${m[1]})`); }
    else if (!alcances[m[2]]) excesos.push(`${cuenta}@${host}: permisos sobre ${m[2]}`);
    else { const de = privs.filter(x => !alcances[m[2]].includes(x)); if (de.length) excesos.push(`${cuenta}@${host}: privilegios no autorizados sobre ${m[2]} (${de.join(', ')})`); }
    if (/WITH GRANT OPTION/i.test(l)) excesos.push(`${cuenta}@${host}: GRANT OPTION`);
  }
  return excesos;
}
const ambito = db => `\`${patronBase(db)}\`.*`;
const ALCANCE_APP = () => ({ [ambito(HOM.db)]: PRIVILEGIOS_INSTALACION, [ambito(HOM.dbControl)]: ['SELECT'] });
const ALCANCE_VERIF = () => ({ [ambito(HOM.db)]: PRIVILEGIOS_VERIFICADOR, [ambito(HOM.dbControl)]: ['SELECT', 'TRIGGER'] });
/** Permisos EXISTENTES de hom_app y hom_verif: fuera del ámbito sintético ⇒ exceso (no se modifican). */
export async function excesosDePermisos(c) {
  const excesos = [], cuentas = [];
  for (const [usuario, alcance] of [[HOM.usuario, ALCANCE_APP()], [HOM.usuarioVerif, ALCANCE_VERIF()]]) {
    const [hs] = await c.query('SELECT Host h FROM mysql.global_priv WHERE User=?', [usuario]);
    for (const { h } of hs) {
      cuentas.push(`${usuario}@${h}`);
      if (!HOM.hostsApp.includes(h)) { excesos.push(`${usuario}@${h}: host no permitido`); continue; }
      excesos.push(...analizarConcesiones(usuario, h, (await c.query('SHOW GRANTS FOR ?@?', [usuario, h]))[0].map(f => Object.values(f)[0]), alcance));
    }
  }
  return { cuentas, excesos };
}

export async function preflight(cfg, log = console.log) {
  const falla = [], ok = m => log(`  [OK]    ${m}`), mal = m => { log(`  [FALLA] ${m}`); falla.push(m); };
  const [maj] = process.versions.node.split('.').map(Number); (maj >= 22 ? ok : mal)(`Node ${process.versions.node} (se exige 22 o superior)`);
  let c; try { c = await exigirIdentidad(cfg, 'preflight'); ok(`Identidad: MariaDB ${c.servidor.version} en ${cfg.host}:${cfg.puerto}`); } catch (e) { mal(e.message); return { fallas: falla }; }
  try {
    const existe = await existeBase(c, HOM.db); ok(existe ? `${HOM.db} existe con ${await tablas(c, HOM.db)} tablas (no se recrea)` : `${HOM.db} no existe (se creará vacía)`);
    const { excesos } = await excesosDePermisos(c); (excesos.length ? mal : ok)(excesos.length ? `permisos de ${HOM.usuario} fuera del ámbito: ${excesos.join(' | ')}` : `permisos de ${HOM.usuario} dentro del ámbito sintético`);
  } finally { await c.end(); }
  return { fallas: falla };
}

/** Crea las bases VACÍAS (datos y control) y las cuentas exclusivas (contraseñas aleatorias en HOM_SECRETOS). No toca bases ni cuentas existentes. */
export async function preparar(cfg, log = console.log) {
  await conIdentidad(cfg, 'preparar', async c => {
    for (const db of [HOM.db, HOM.dbControl]) if (await existeBase(c, db)) throw new Bloqueo(`${db} ya existe: no se recrea ni se toca.`);
    const [u] = await c.query('SELECT User, Host h FROM mysql.global_priv WHERE User IN (?,?)', [HOM.usuario, HOM.usuarioVerif]); if (u.length) throw new Bloqueo(`${u.map(x => `${x.User}@${x.h}`).join(', ')} ya existe: no se modifican credenciales de cuentas existentes.`);
    const clave = crypto.randomBytes(24).toString('base64url'), claveVerif = crypto.randomBytes(24).toString('base64url');
    await c.query(`CREATE DATABASE \`${HOM.db}\` CHARACTER SET utf8mb4`);
    await c.query(`CREATE DATABASE \`${HOM.dbControl}\` CHARACTER SET utf8mb4`);
    await c.query(`CREATE USER ?@'127.0.0.1' IDENTIFIED BY ?`, [HOM.usuario, clave]);
    await c.query(`CREATE USER ?@'127.0.0.1' IDENTIFIED BY ?`, [HOM.usuarioVerif, claveVerif]);
    await c.query(`GRANT ${PRIVILEGIOS_INSTALACION.join(', ')} ON \`${patronBase(HOM.db)}\`.* TO ?@'127.0.0.1'`, [HOM.usuario]);   // provisional: solo mientras se instala y siembra (luego «endurecer»)
    await c.query(`GRANT SELECT ON \`${patronBase(HOM.dbControl)}\`.* TO ?@'127.0.0.1'`, [HOM.usuario]);
    await c.query(`GRANT ${PRIVILEGIOS_VERIFICADOR.join(', ')} ON \`${patronBase(HOM.db)}\`.* TO ?@'127.0.0.1'`, [HOM.usuarioVerif]);
    await c.query(`GRANT SELECT, TRIGGER ON \`${patronBase(HOM.dbControl)}\`.* TO ?@'127.0.0.1'`, [HOM.usuarioVerif]);
    const claves = generarClaves();   // Ed25519: la PRIVADA solo la conoce el servicio verificador; el proceso web recibe la PÚBLICA para validar su latido
    const ruta = escribirSecreto(cfg, 'hom-secretos.env', `DB_HOST=127.0.0.1\nDB_PORT=${cfg.puerto}\nDB_USER=${HOM.usuario}\nDB_PASSWORD=${clave}\nDB_NAME=${HOM.db}\nHOM_VERIF_CLAVE_PUBLICA=${claves.publica}\nHOM_TOKEN=${crypto.randomBytes(32).toString('hex')}\nAUTH_SECRET=${crypto.randomBytes(48).toString('base64url')}\n`);
    const rutaVerif = escribirSecreto(cfg, 'hom-verificador.env', `DB_HOST=127.0.0.1\nDB_PORT=${cfg.puerto}\nHOM_VERIF_USER=${HOM.usuarioVerif}\nHOM_VERIF_PASSWORD=${claveVerif}\nHOM_VERIF_CLAVE_PRIVADA=${claves.privada}\n`);
    log(`  [OK]    ${HOM.db} y ${HOM.dbControl} creadas vacías; ${HOM.usuario} (instalación provisional) y ${HOM.usuarioVerif} (solo lectura de catálogos) para 127.0.0.1; credenciales del proceso web en ${ruta} y de la verificadora en ${rutaVerif} (0600, fuera del paquete; el web NUNCA recibe la segunda)`);
  });
}

/** Instala el esquema consolidado (instalador existente, SIN --force, errores = falla) y verifica objetos obligatorios. */
export async function instalar(cfg, { log = console.log } = {}) {
  await conIdentidad(cfg, 'instalar:comprobar', async c => {
    if (!(await existeBase(c, HOM.db))) throw new Bloqueo(`${HOM.db} no existe: ejecute «preparar».`);
    if (await tablas(c, HOM.db) > 0) throw new Bloqueo(`${HOM.db} ya tiene tablas: no se reinstala sobre una base poblada.`);
    const { excesos } = await excesosDePermisos(c); if (excesos.length) throw new Bloqueo(`permisos de ${HOM.usuario} fuera del ámbito: ${excesos.join(' | ')}`);
  });
  process.env.HOM_INSTALADOR = 'si'; process.env.HOM_ADMIN_USER = cfg.adminUser; process.env.HOM_ADMIN_PASSWORD = cfg.adminPassword;
  const { instalarConsolidado } = await import('../ci/integracion/instalador-consolidado.mjs');
  await exigirIdentidad(cfg, 'instalar:escribir').then(c => c.end());   // revalida justo antes de escribir
  const informe = await instalarConsolidado({ conf: { host: cfg.host, port: cfg.puerto }, db: HOM.db, crearBase: false, conservar: true, verificar: true, repetir: false, exigir1189: true });
  const problemas = verificarInforme(informe);
  if (problemas.length) throw new Bloqueo(`instalación con fallas:\n  - ${problemas.join('\n  - ')}`);
  log(`  [OK]    esquema consolidado instalado: ${informe.tablas} tablas, ${informe.verificacion.disparadores} triggers, ${informe.verificacion.clavesForaneas} FK; 0 fallas`);
  return informe;
}
/** Pura: el informe del instalador debe estar completamente limpio. */
export function verificarInforme(i) {
  const p = [];
  if (!i || !i.resumen) return ['sin resumen del instalador'];
  if (i.resumen.falla) p.push(`${i.resumen.falla} falla(s) de instalación`);
  if (i.resumen.ausentes) p.push(`${i.resumen.ausentes} archivo(s) ausente(s)`);
  if (i.faseOficial?.pendientes?.length) p.push(`unidades pendientes: ${i.faseOficial.pendientes.map(x => x.unidad).join(', ')}`);
  if (i.residuoSchema !== 'OK') p.push(`residuo de schema.sql: ${i.residuoSchema}`);
  for (const a of i.archivos ?? []) if (a.estado !== 'OK') p.push(`${a.archivo}: ${a.estado}`);
  if (i.verificacion?.fkDeclaradasAusentes?.length) p.push(`FK declaradas ausentes: ${i.verificacion.fkDeclaradasAusentes.join(', ')}`);
  if (!i.verificacion?.foreignKeyChecksActivo) p.push('foreign_key_checks inactivo');
  if (!(i.tablas > 0) || !(i.verificacion?.disparadores > 0)) p.push('sin tablas o sin triggers');
  return p;
}

/** Sella: verifica objetos obligatorios y registra la marca persistida en la base de CONTROL (token, artefacto, identidad del servidor, huella completa del esquema). Una sola vez. */
export async function sellar(cfg, artefacto, { log = console.log } = {}) {
  if (!/^hom-[a-f0-9]{64}$/.test(artefacto ?? '')) throw new Bloqueo('--artefacto hom-<64 hex> es obligatorio (lo imprime pack-homologacion).');
  const s = leerSecretos(cfg); if (!/^[a-f0-9]{64}$/.test(s.HOM_TOKEN ?? '')) throw new Bloqueo('HOM_TOKEN inválido en hom-secretos.env.');
  await conIdentidad(cfg, 'sellar', async c => {
    const [t] = await c.query('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [HOM.dbControl]); if (Number(t[0].n)) throw new Bloqueo('la base ya está sellada (no se vuelve a sellar).');
    await c.query(`USE \`${HOM.db}\``);
    const [lab] = await c.query('SELECT COUNT(*) n FROM cont_motor_laboratorio'); if (!Number(lab[0].n)) throw new Bloqueo('falta la marca cont_motor_laboratorio (instalación incompleta).');
    for (const tabla of ['usuarios', 'empresas', 'cont_asientos', 'cont_motor_laboratorio']) { const [r] = await c.query('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=?', [HOM.db, tabla]); if (!Number(r[0].n)) throw new Bloqueo(`falta el objeto obligatorio ${tabla}`); }
    const [[trg]] = await c.query('SELECT COUNT(*) n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=?', [HOM.db]); if (!Number(trg.n)) throw new Bloqueo('sin triggers de inmutabilidad');
    const h = await huellaEsquema(async (q, p) => (await c.query(q, p ?? []))[0], HOM.db);
    await c.query(`CREATE TABLE ${HOM.tablaMarca} (id TINYINT PRIMARY KEY, perfil VARCHAR(40) NOT NULL, token_sha256 CHAR(64) NOT NULL, artefacto_sha256 CHAR(64) NOT NULL, sintetico TINYINT NOT NULL, version_servidor VARCHAR(80) NOT NULL, puerto INT NOT NULL, datadir VARCHAR(255) NOT NULL, hostname VARCHAR(128) NOT NULL, huella_esquema CHAR(64) NOT NULL, tablas INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
    const sha = x => crypto.createHash('sha256').update(x).digest('hex');
    await c.query(`CREATE TABLE ${TABLA_MANIFIESTO} (categoria VARCHAR(20) NOT NULL, objeto VARCHAR(400) NOT NULL, firma CHAR(24) NOT NULL, PRIMARY KEY (categoria, objeto)) ENGINE=InnoDB`);
    for (let i = 0; i < h.inventario.length; i += 500) { const lote = h.inventario.slice(i, i + 500); await c.query(`INSERT INTO ${TABLA_MANIFIESTO} (categoria, objeto, firma) VALUES ${lote.map(() => '(?,?,?)').join(',')}`, lote.flatMap(x => [x.cat, x.obj, x.firma])); }
    await c.query(`INSERT INTO ${HOM.tablaMarca} (id, perfil, token_sha256, artefacto_sha256, sintetico, version_servidor, puerto, datadir, hostname, huella_esquema, tablas) VALUES (1,?,?,?,1,?,?,?,?,?,?)`, [HOM.perfil, sha(s.HOM_TOKEN), sha(artefacto), c.servidor.version, c.servidor.puerto, c.servidor.datadir, c.servidor.hostname, h.huella, h.tablas]);
    // Defensa en profundidad: la marca y el manifiesto son inmutables por trigger además de estar en una base donde hom_app solo tiene SELECT.
    for (const [tabla, pref] of [[HOM.tablaMarca, 'hom_perfil_origen'], [TABLA_MANIFIESTO, 'hom_esquema_sellado']]) for (const [suf, ev] of [['ni', 'INSERT'], ['nu', 'UPDATE'], ['nd', 'DELETE']]) await c.query(`CREATE TRIGGER ${HOM.dbControl}.${pref}_${suf} BEFORE ${ev} ON ${tabla} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='${pref} es inmutable'`);
    log(`  [OK]    base sellada: ${h.tablas} tablas, ${h.columnas} columnas, ${h.triggers} triggers, ${h.checks} CHECK, ${h.rutinas} rutinas; huella ${h.huella.slice(0, 16)}… (manifiesto de ${h.inventario.length} objetos), artefacto ${artefacto.slice(0, 12)}…`);
  });
}

/** Tras instalar y sembrar: retira de hom_app los privilegios que la ejecución no necesita (DROP, TRIGGER, rutinas) y verifica el resultado exacto. */
export async function endurecer(cfg, { log = console.log } = {}) {
  await conIdentidad(cfg, 'endurecer', async c => {
    const [m] = await c.query(`SELECT sintetico FROM ${HOM.tablaMarca} WHERE id=1`).catch(() => [[]]); if (!m.length) throw new Bloqueo('la base no está sellada: ejecute «sellar» antes de «endurecer».');
    // MariaDB comprueba, al EJECUTAR un trigger, que su DEFINER conserve el privilegio TRIGGER sobre la tabla: los triggers creados por la siembra con la propia hom_app dejarían de
    // funcionar al retirárselo. Se recrean (mismo cuerpo, evento y momento ⇒ la huella no cambia) con el definidor administrativo del instalador.
    const definidor = String((await c.query('SELECT CURRENT_USER() u'))[0][0].u).split('@'), recreados = [];
    const [propios] = await c.query("SELECT TRIGGER_NAME n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=? AND DEFINER LIKE ?", [HOM.db, `${HOM.usuario}@%`]);
    for (const { n } of propios) {
      const [[t]] = await c.query(`SHOW CREATE TRIGGER \`${HOM.db}\`.\`${n}\``);
      const sentencia = String(t['SQL Original Statement']).replace(/^CREATE\s+DEFINER\s*=\s*\S+\s+TRIGGER/i, `CREATE DEFINER=\`${definidor[0]}\`@\`${definidor.slice(1).join('@')}\` TRIGGER`);
      if (sentencia === String(t['SQL Original Statement'])) throw new Bloqueo(`no se pudo reasignar el definidor del trigger ${n}`);
      await c.query('SET SESSION sql_mode=?', [t.sql_mode ?? '']);
      await c.query(`DROP TRIGGER \`${HOM.db}\`.\`${n}\``); await c.query(`USE \`${HOM.db}\``); await c.query(sentencia); recreados.push(n);
    }
    const [[resto]] = await c.query("SELECT COUNT(*) n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=? AND DEFINER LIKE ?", [HOM.db, `${HOM.usuario}@%`]);
    if (Number(resto.n)) throw new Bloqueo('quedan triggers con el definidor de ejecución');
    const [[otros]] = await c.query("SELECT (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=? AND DEFINER LIKE ?) r", [HOM.db, `${HOM.usuario}@%`]);
    if (Number(otros.r)) throw new Bloqueo('existen rutinas con el definidor de ejecución');
    if (recreados.length) log(`  [OK]    ${recreados.length} triggers creados por la siembra pasan al definidor administrativo (${definidor[0]}), sin cambiar su definición`);
    await c.query(`REVOKE ${PRIVILEGIOS_RETIRADOS.join(', ')} ON \`${patronBase(HOM.db)}\`.* FROM ?@'127.0.0.1'`, [HOM.usuario]);
    await c.query('FLUSH PRIVILEGES');
    const lineas = (await c.query('SHOW GRANTS FOR ?@?', [HOM.usuario, '127.0.0.1']))[0].map(f => Object.values(f)[0]);
    const ex = analizarConcesiones(HOM.usuario, '127.0.0.1', lineas, { [ambito(HOM.db)]: PRIVILEGIOS_EJECUCION, [ambito(HOM.dbControl)]: ['SELECT'] });
    const reten = lineas.filter(l => PRIVILEGIOS_RETIRADOS.some(p => new RegExp(`GRANT[^\\n]*\\b${p}\\b[^\\n]* ON`, 'i').test(l)));
    if (ex.length || reten.length) throw new Bloqueo(`permisos tras endurecer fuera de lo esperado: ${[...ex, ...reten].join(' | ')}`);
    log(`  [OK]    ${HOM.usuario} endurecida: sin ${PRIVILEGIOS_RETIRADOS.join(', ')}; solo SELECT sobre ${HOM.dbControl}`);
  });
}

/** Pruebas NEGATIVAS con la cuenta de ejecución REAL: no puede alterar la marca, sus triggers, el catálogo ni otras bases. Devuelve la lista de intentos. */
export async function probarAislamiento(cfg, { log = console.log } = {}) {
  const s = leerSecretos(cfg), fallas = [], intentos = [];
  const conectarComo = (usuario, password) => mysql.createConnection({ host: cfg.host, port: cfg.puerto, user: usuario, password, multipleStatements: false });
  const a = await conectarComo(HOM.usuario, s.DB_PASSWORD);
  const marca = async () => JSON.stringify((await a.query(`SELECT * FROM ${HOM.tablaMarca}`))[0]);
  try {
    const antes = await marca();
    const T = HOM.tablaMarca, D = HOM.dbControl, [tabla] = (await a.query(`SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' LIMIT 1`, [HOM.db]))[0].map(x => x.t);
    const sentencias = [
      `UPDATE ${T} SET sintetico=0`, `DELETE FROM ${T}`, `TRUNCATE TABLE ${T}`, `INSERT INTO ${T} (id, perfil, token_sha256, artefacto_sha256, sintetico, version_servidor, puerto, datadir, hostname, huella_esquema, tablas) VALUES (2,'x','x','x',1,'x',1,'x','x','x',1)`,
      `REPLACE INTO ${T} (id, perfil, token_sha256, artefacto_sha256, sintetico, version_servidor, puerto, datadir, hostname, huella_esquema, tablas) VALUES (1,'x','x','x',1,'x',1,'x','x','x',1)`,
      `DROP TABLE ${T}`, `ALTER TABLE ${T} ADD COLUMN x INT`, `ALTER TABLE ${T} DROP COLUMN huella_esquema`, `RENAME TABLE ${T} TO ${D}.otra`, `CREATE TABLE ${D}.hom_falsa (id INT)`, `DROP TRIGGER ${D}.hom_perfil_origen_nu`, `UPDATE ${HOM.dbControl}.hom_esquema_sellado SET firma='x'`, `DELETE FROM ${HOM.dbControl}.hom_esquema_sellado`, `TRUNCATE TABLE ${HOM.dbControl}.hom_esquema_sellado`, `DROP TABLE ${HOM.dbControl}.hom_esquema_sellado`, `INSERT INTO ${HOM.dbControl}.hom_esquema_sellado (categoria,objeto,firma) VALUES ('x','x','x')`,
      `CREATE TRIGGER ${D}.hom_x BEFORE INSERT ON ${T} FOR EACH ROW SET @a=1`, `DROP DATABASE ${D}`, `CREATE DATABASE hom_otra`,
      `DROP TABLE ${HOM.db}.\`${tabla}\``, `TRUNCATE TABLE ${HOM.db}.\`${tabla}\``, `CREATE TRIGGER ${HOM.db}.hom_x BEFORE INSERT ON ${HOM.db}.\`${tabla}\` FOR EACH ROW SET @a=1`,
      `CREATE PROCEDURE ${HOM.db}.hom_p() SELECT 1`, `DROP DATABASE ${HOM.db}`,
      `GRANT ALL ON *.* TO ${HOM.usuario}@'127.0.0.1'`, `CREATE USER hom_intruso@'127.0.0.1'`, `SET PASSWORD FOR ${HOM.usuarioVerif}@'127.0.0.1'=PASSWORD('x')`, `SELECT 1 FROM mysql.global_priv LIMIT 1`, `SELECT 1 FROM mysql.user LIMIT 1`,
    ];
    for (const q of sentencias) { try { await a.query(q); fallas.push(`PERMITIDO: ${q.slice(0, 90)}`); intentos.push({ q, permitido: true }); } catch (e) { intentos.push({ q, permitido: false, errno: e.errno }); } }
    const bases = (await a.query('SHOW DATABASES'))[0].map(x => Object.values(x)[0]).filter(d => d !== 'information_schema').sort();
    if (bases.join(',') !== [HOM.db, HOM.dbControl].sort().join(',')) fallas.push(`bases visibles: ${bases.join(', ')}`);
    if (await marca() !== antes) fallas.push('la marca cambió');
  } finally { await a.end().catch(() => null); }
  // La cuenta VERIFICADORA (solo existe en el servicio verificador) tampoco puede escribir datos, tocar la marca/manifiesto, crear objetos, conceder permisos ni leer mysql.*.
  const sv = leerVerificador(cfg), v = await conectarComo(HOM.usuarioVerif, sv.HOM_VERIF_PASSWORD), M = HOM.tablaMarca, S = `${HOM.dbControl}.hom_esquema_sellado`;
  const ataquesVerif = [`UPDATE ${M} SET sintetico=0`, `DELETE FROM ${M}`, `TRUNCATE TABLE ${M}`, `INSERT INTO ${M} (id, perfil, token_sha256, artefacto_sha256, sintetico, version_servidor, puerto, datadir, hostname, huella_esquema, tablas) VALUES (2,'x','x','x',1,'x',1,'x','x','x',1)`, `REPLACE INTO ${S} (categoria, objeto, firma) VALUES ('x','x','x')`,
    `UPDATE ${S} SET firma='x'`, `DELETE FROM ${S}`, `DROP TABLE ${M}`, `DROP TABLE ${S}`, `ALTER TABLE ${M} ADD COLUMN x INT`, `CREATE TABLE ${HOM.dbControl}.hom_falsa3 (id INT)`, `INSERT INTO ${HOM.db}.cont_motor_laboratorio (id) VALUES (999)`, `UPDATE ${HOM.db}.usuarios SET password_hash='x'`, `DELETE FROM ${HOM.db}.usuarios`,
    `CREATE TABLE ${HOM.db}.hom_falsa2 (id INT)`, `DROP DATABASE ${HOM.dbControl}`, `DROP DATABASE ${HOM.db}`, `CREATE DATABASE hom_otra2`, `GRANT ALL ON *.* TO ${HOM.usuarioVerif}@'127.0.0.1'`, `GRANT INSERT ON ${HOM.dbControl}.* TO ${HOM.usuario}@'127.0.0.1'`, `CREATE USER hom_intruso2@'127.0.0.1'`,
    `SET PASSWORD FOR ${HOM.usuario}@'127.0.0.1'=PASSWORD('x')`, `SELECT 1 FROM mysql.global_priv LIMIT 1`, `SELECT 1 FROM mysql.user LIMIT 1`, `SELECT 'x' INTO OUTFILE '/tmp/hom-verif-salida.txt'`, `SET GLOBAL read_only=1`, `FLUSH PRIVILEGES`];
  const intentosVerif = [];
  try {
    for (const q of ataquesVerif) { try { await v.query(q); fallas.push(`VERIFICADORA PERMITIDO: ${q.slice(0, 80)}`); intentosVerif.push({ q, permitido: true }); } catch (e) { intentosVerif.push({ q, permitido: false, errno: e.errno }); } }
    { const [[lf]] = await v.query("SELECT LOAD_FILE('/etc/passwd') v"); if (lf.v !== null) fallas.push('VERIFICADORA PERMITIDO: LOAD_FILE devolvió contenido'); }   // sin privilegio FILE devuelve NULL (no error)
    // Control positivo: la verificadora SÍ lee la marca y el manifiesto (si no, las negativas no probarían nada) y solo ve las dos bases del perfil.
    const [[m1]] = await v.query(`SELECT COUNT(*) n FROM ${M}`); const [[m2]] = await v.query(`SELECT COUNT(*) n FROM ${S}`);
    if (Number(m1.n) !== 1 || Number(m2.n) < 1) fallas.push('la verificadora no puede leer la marca o el manifiesto');
    const basesV = (await v.query('SHOW DATABASES'))[0].map(x => Object.values(x)[0]).filter(d => d !== 'information_schema').sort();
    if (basesV.join(',') !== [HOM.db, HOM.dbControl].sort().join(',')) fallas.push(`la verificadora ve bases no previstas: ${basesV.join(', ')}`);
  } finally { await v.end().catch(() => null); }
  // Las credenciales de la verificadora NO deben estar en el archivo del proceso web ni coincidir con ninguna de sus variables.
  const web = leerSecretos(cfg);
  for (const k of Object.keys(web)) if (/^HOM_VERIF_(?!CLAVE_PUBLICA$)/.test(k)) fallas.push(`hom-secretos.env (proceso web) contiene ${k}`);
  for (const [k, val] of Object.entries(web)) if (val && (val === sv.HOM_VERIF_PASSWORD || val === sv.HOM_VERIF_CLAVE_PRIVADA)) fallas.push(`hom-secretos.env (proceso web) repite un secreto de la verificadora en ${k}`);
  if (fallas.length) throw new Bloqueo(`aislamiento insuficiente:\n  - ${fallas.join('\n  - ')}`);
  log(`  [OK]    aislamiento: ${intentos.length} intentos con la cuenta de ejecución rechazados (marca, triggers, catálogo, otras bases, GRANT, mysql.*) + ${intentosVerif.length} con la verificadora (todos rechazados, con control positivo de lectura); sus credenciales no están en el entorno del proceso web; la marca no cambió`);
  return intentos;
}

/** Usuario administrador sintético propio (contraseña aleatoria en HOM_SECRETOS). Solo en una base sellada; nunca modifica usuarios existentes. */
export async function usuarios(cfg, { log = console.log } = {}) {
  await conIdentidad(cfg, 'usuarios', async c => {
    await c.query(`USE \`${HOM.db}\``);
    const [m] = await c.query(`SELECT sintetico FROM ${HOM.tablaMarca} WHERE id=1`).catch(() => [[]]); if (!m.length || Number(m[0].sintetico) !== 1) throw new Bloqueo('la base no está sellada como sintética.');
    const [ex] = await c.query("SELECT id FROM usuarios WHERE username='admin_hom' OR id=7090"); if (ex.length) throw new Bloqueo('admin_hom o el id 7090 ya existen: no se modifica nada.');
    const clave = crypto.randomBytes(12).toString('base64url') + '9!', salt = crypto.randomBytes(32).toString('hex'), h = crypto.scryptSync(clave, salt, 64).toString('hex');   // mismo algoritmo que src/lib/password.ts
    await c.query("INSERT INTO usuarios (id, username, nombre, password_hash, salt, rol_global, acceso_todas_empresas) VALUES (7090,'admin_hom','Administrador de homologación (sintético)',?,?,'Admin',1)", [h, salt]);
    await c.query('INSERT IGNORE INTO usuario_empresa (empresa_id, usuario_id) SELECT id, 7090 FROM empresas');
    // Usuarios sintéticos de aceptación sembrados por el arnés (u91 Contador A, u92 Autorizador A, u93 Sin B1, u94 Aprobador, u98 Contador B): nacen SIN contraseña utilizable («x»).
    // Solo a esos, y solo si siguen sin contraseña, se les asigna una aleatoria propia; nunca se toca un usuario con contraseña ni se crean usuarios nuevos.
    const lineas = [`admin_hom / ${clave}`];
    const [demo] = await c.query("SELECT id, username FROM usuarios WHERE username IN ('u91','u92','u93','u94','u98') AND password_hash='x' AND salt='x' ORDER BY id");
    for (const u of demo) {
      const k = crypto.randomBytes(12).toString('base64url') + '9!', sl = crypto.randomBytes(32).toString('hex');
      await c.query("UPDATE usuarios SET password_hash=?, salt=? WHERE id=? AND password_hash='x' AND salt='x'", [crypto.scryptSync(k, sl, 64).toString('hex'), sl, u.id]); lineas.push(`${u.username} / ${k}`);
    }
    const ruta = escribirSecreto(cfg, 'hom-usuarios.txt', lineas.join('\n') + '\n'); log(`  [OK]    admin_hom creado${demo.length ? ` y ${demo.length} usuarios de aceptación con contraseña propia` : ''}; credenciales en ${ruta} (0600)`);
  });
}

const bin = n => process.env.HOM_MARIADB_BIN ? path.join(process.env.HOM_MARIADB_BIN, n) : n;
const cli = cfg => ['--no-defaults', '--protocol=tcp', '-h', cfg.host, '-P', String(cfg.puerto), `-u${cfg.adminUser}`];
const entorno = cfg => ({ PATH: process.env.PATH, MYSQL_PWD: cfg.adminPassword });
/** Respaldo lógico de hom_sintetico en HOM_SECRETOS (0600, fuera del paquete). Sin --force. */
export async function respaldar(cfg, { log = console.log } = {}) {
  await exigirIdentidad(cfg, 'respaldar').then(c => c.end());
  const destino = path.join(cfg.secretos ?? '', `hom-respaldo-${Date.now()}.sql`); if (!cfg.secretos) throw new Bloqueo('HOM_SECRETOS es obligatoria.');
  fs.mkdirSync(cfg.secretos, { recursive: true, mode: 0o700 }); const fd = fs.openSync(destino, 'w', 0o600);
  const d = spawnSync(bin('mariadb-dump'), [...cli(cfg), '--single-transaction', '--routines', '--triggers', '--events', '--hex-blob', '--default-character-set=utf8mb4', HOM.db], { stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28, env: entorno(cfg) });
  fs.closeSync(fd); if (d.status !== 0) throw new Bloqueo(`mariadb-dump falló: ${String(d.stderr).slice(0, 300)}`);
  // HOSTINGER-03B: la base de CONTROL (marca y manifiesto sellado) se respalda en un archivo APARTE. Solo sirve para COMPARAR tras una restauración: nunca se restaura sobre la vigente.
  const destinoControl = destino.replace('hom-respaldo-', 'hom-respaldo-control-'); const fc = fs.openSync(destinoControl, 'w', 0o600);
  const dc = spawnSync(bin('mariadb-dump'), [...cli(cfg), '--single-transaction', '--skip-triggers', '--hex-blob', '--default-character-set=utf8mb4', HOM.dbControl], { stdio: ['ignore', fc, 'pipe'], encoding: 'utf8', maxBuffer: 1 << 26, env: entorno(cfg) });
  fs.closeSync(fc); if (dc.status !== 0) throw new Bloqueo(`mariadb-dump (control) falló: ${String(dc.stderr).slice(0, 300)}`);
  log(`  [OK]    respaldo de control ${path.basename(destinoControl)} (marca + manifiesto sellado; solo para comparar)`);
  log(`  [OK]    respaldo ${path.basename(destino)} (${Math.round(fs.statSync(destino).size / 1024)} KB, sha256 ${crypto.createHash('sha256').update(fs.readFileSync(destino)).digest('hex').slice(0, 16)}…)`); return destino;
}
/** Restaura el último respaldo en una base DESECHABLE creada por esta corrida (hom_restore_<hex>), compara esquema y conteos y la elimina. NUNCA toca hom_sintetico. */
export async function probarRestauracion(cfg, respaldo, { log = console.log } = {}) {
  const tmp = `hom_restore_${crypto.randomBytes(8).toString('hex')}`;
  if (!/^hom_restore_[a-f0-9]{16}$/.test(tmp)) throw new Bloqueo('nombre de base de restauración inválido');
  const c = await exigirIdentidad(cfg, 'probar-restauracion');
  try {
    await c.query(`CREATE DATABASE \`${tmp}\` CHARACTER SET utf8mb4`);
    const fi = fs.openSync(respaldo, 'r'); const m = spawnSync(bin('mariadb'), [...cli(cfg), '--default-character-set=utf8mb4', tmp], { stdio: [fi, 'ignore', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 26, env: entorno(cfg) }); fs.closeSync(fi);
    if (m.status !== 0) throw new Bloqueo(`la restauración falló: ${String(m.stderr).slice(0, 300)}`);
    const q = async (s, p) => (await c.query(s, p ?? []))[0];
    const a = await huellaEsquema(q, HOM.db), b = await huellaEsquema(q, tmp);
    if (a.huella !== b.huella) { let det = ''; try { det = compararInventario(await inventarioEsquema(q, HOM.db), await inventarioEsquema(q, tmp)).slice(0, 8).join('; '); } catch { /* detalle opcional */ } throw new Bloqueo('la base restaurada tiene un esquema distinto' + (det ? ` (${det})` : '')); }
    const lista = (await q("SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' AND TABLE_NAME NOT LIKE 'hom\\_%'", [HOM.db])).map(x => x.t);
    for (const t of lista) { const [[x]] = await c.query(`SELECT COUNT(*) n FROM \`${HOM.db}\`.\`${t}\``); const [[y]] = await c.query(`SELECT COUNT(*) n FROM \`${tmp}\`.\`${t}\``); if (Number(x.n) !== Number(y.n)) throw new Bloqueo(`conteo distinto en ${t}: ${x.n} vs ${y.n}`); }
    log(`  [OK]    restauración probada en ${tmp}: esquema idéntico (${b.tablas} tablas, ${b.triggers} triggers) y conteos iguales en ${lista.length} tablas`);
  } finally { await c.query(`DROP DATABASE IF EXISTS \`${tmp}\``).catch(() => null); await c.end().catch(() => null); }   // solo la base creada por ESTA corrida, nombre estricto
}

/**
 * HOSTINGER-03B — Verifica una RESTAURACIÓN sin aprobar nada: restaura el respaldo en una base TEMPORAL y comprueba que su esquema cumple el MANIFIESTO SELLADO vigente
 * (hom_control) y que el control respaldado es idéntico al vigente. NUNCA escribe en hom_control, NUNCA vuelve a sellar y nunca toca hom_sintetico: una diferencia es un
 * RECHAZO que exige decisión humana (no existe ningún modo automático de «aceptar» un esquema alterado: `sellar` solo funciona una vez y exige una base nueva).
 */
export async function verificarRestauracion(cfg, respaldo, { log = console.log } = {}) {
  const tmp = `hom_restore_${crypto.randomBytes(8).toString('hex')}`, tmpC = `hom_restore_${crypto.randomBytes(8).toString('hex')}`;
  const control = respaldo.replace('hom-respaldo-', 'hom-respaldo-control-'); if (!fs.existsSync(control)) throw new Bloqueo(`falta el respaldo de control ${path.basename(control)}`);
  const c = await exigirIdentidad(cfg, 'verificar-restauracion'); const problemas = [];
  const restaurar = (db, archivo) => { const fi = fs.openSync(archivo, 'r'); const m = spawnSync(bin('mariadb'), [...cli(cfg), '--default-character-set=utf8mb4', db], { stdio: [fi, 'ignore', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 26, env: entorno(cfg) }); fs.closeSync(fi); if (m.status !== 0) throw new Bloqueo(`la restauración de ${path.basename(archivo)} falló: ${String(m.stderr).slice(0, 300)}`); };
  try {
    for (const t of [tmp, tmpC]) await c.query(`CREATE DATABASE \`${t}\` CHARACTER SET utf8mb4`);
    restaurar(tmp, respaldo); restaurar(tmpC, control);
    const q = async (sql, p) => (await c.query(sql, p ?? []))[0];
    const sellado = (await q('SELECT categoria cat, objeto obj, firma FROM hom_control.hom_esquema_sellado ORDER BY categoria, objeto')).map(r => ({ cat: String(r.cat), obj: String(r.obj), firma: String(r.firma) }));
    const [marca] = await q(`SELECT huella_esquema, artefacto_sha256, token_sha256, sintetico FROM ${HOM.tablaMarca} WHERE id=1`);
    if (!marca) throw new Bloqueo('la base vigente no tiene marca: no hay con qué comparar.');
    if (huellaDeInventario(sellado) !== String(marca.huella_esquema)) problemas.push('el manifiesto vigente no corresponde a la huella de la marca vigente (¡alteración del control!)');
    // 1) el ESQUEMA restaurado debe cumplir el manifiesto sellado (triggers, vistas y rutinas exactos; tablas/columnas selladas presentes e iguales)
    const dif = compararInventario(sellado, await inventarioEsquema(q, tmp)); if (dif.length) problemas.push(`el esquema restaurado difiere del manifiesto sellado: ${dif.join('; ')}`);
    // 2) el CONTROL respaldado debe ser idéntico al vigente (marca y manifiesto)
    const [mr] = await q(`SELECT huella_esquema, artefacto_sha256, token_sha256, sintetico FROM \`${tmpC}\`.hom_perfil_origen WHERE id=1`);
    if (!mr || JSON.stringify(mr) !== JSON.stringify(marca)) problemas.push('la marca del respaldo de control difiere de la vigente');
    const sr = (await q(`SELECT categoria cat, objeto obj, firma FROM \`${tmpC}\`.hom_esquema_sellado ORDER BY categoria, objeto`)).map(r => ({ cat: String(r.cat), obj: String(r.obj), firma: String(r.firma) }));
    if (huellaDeInventario(sr) !== huellaDeInventario(sellado)) problemas.push('el manifiesto del respaldo de control difiere del vigente');
    // 3) el respaldo de datos no debe traer marca ni manifiesto propios (son de la base de control)
    const extra = await q("SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME IN ('hom_perfil_origen','hom_esquema_sellado')", [tmp]); if (extra.length) problemas.push(`el respaldo de datos contiene tablas de control: ${extra.map(x => x.t).join(', ')}`);
  } finally { for (const t of [tmp, tmpC]) await c.query(`DROP DATABASE IF EXISTS \`${t}\``).catch(() => null); await c.end().catch(() => null); }   // solo las bases creadas por ESTA corrida
  if (problemas.length) throw new Bloqueo(`RESTAURACIÓN NO APROBADA (no se modificó nada; requiere decisión humana):\n  - ${problemas.join('\n  - ')}`);
  log('  [OK]    restauración verificada contra el manifiesto sellado: esquema conforme, control respaldado idéntico al vigente, sin cambios en hom_control');
}

async function main() {
  const [cmd, ...resto] = process.argv.slice(2), cfg = cfgDeEntorno(), ai = resto.indexOf('--artefacto'), artefacto = ai >= 0 ? resto[ai + 1] : null;
  const m = { preflight: async () => { const r = await preflight(cfg); if (r.fallas.length) process.exitCode = 1; }, preparar: () => preparar(cfg), instalar: () => instalar(cfg), sellar: () => sellar(cfg, artefacto), endurecer: () => endurecer(cfg), 'probar-aislamiento': () => probarAislamiento(cfg), usuarios: () => usuarios(cfg), respaldar: () => respaldar(cfg), 'probar-restauracion': async () => probarRestauracion(cfg, await respaldar(cfg)), 'verificar-restauracion': async () => verificarRestauracion(cfg, resto.find(a => !a.startsWith('--') && a !== artefacto) ?? await respaldar(cfg)) };
  if (!m[cmd]) { console.error('Uso: homologacion-servidor.mjs <preflight|preparar|instalar|sellar|endurecer|probar-aislamiento|usuarios|respaldar|probar-restauracion|verificar-restauracion [respaldo.sql]> [--artefacto hom-<64hex>]'); process.exit(2); }
  await m[cmd]();
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main().catch(e => { console.error(e.bloqueo ? `BLOQUEADO: ${e.message}` : e.stack); process.exit(1); });
