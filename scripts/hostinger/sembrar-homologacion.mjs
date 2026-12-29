#!/usr/bin/env node
// NOVALVION — Cargador de datos SINTÉTICOS de aceptación para el perfil «homologacion-servidor» (hom_sintetico). SOLO DML, transaccional y verificado.
//
// Funciona en una base SELLADA (después de «sellar»/«endurecer») y también antes de sellar. No crea, altera ni elimina objetos; no toca hom_control (marca, manifiesto), no modifica
// privilegios, no desactiva claves foráneas ni triggers. Usa la cuenta de EJECUCIÓN `hom_app` (sin DROP/TRIGGER tras endurecer), no root: aunque el cargador tuviera un defecto,
// el servidor no le concede nada fuera de lo que la propia aplicación puede hacer.
//
// Uso (PowerShell o bash):   node scripts/hostinger/sembrar-homologacion.mjs [--ensayo] [--sin-latido]
// Variables: HOM_DB_PORT (3306), HOM_SECRETOS (carpeta 0700 con hom-secretos.env, creada por «preparar»), HOM_DATADIR (opcional: se exige igual), HOM_LATIDO_RUTA (opcional: latido del verificador)
//
// Antes de escribir valida: identidad del servidor (MariaDB 11.8.9, loopback, puerto, datadir), cuenta hom_app, base hom_sintetico, marca sintética del perfil (y que el token
// corresponda a esta instalación), claves foráneas activas y AUSENCIA de datos empresariales. Las contraseñas se generan aleatorias y se guardan en HOM_SECRETOS/hom-usuarios-sinteticos.txt
// (nunca se imprimen). --ensayo ejecuta toda la carga y la deshace (ROLLBACK) para ver los conteos sin dejar datos.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { cargarSemilla, ESPERADO } from './semilla-aceptacion.mjs';

export const PERFIL = Object.freeze({ db: 'hom_sintetico', dbControl: 'hom_control', usuario: 'hom_app', perfil: 'homologacion-servidor', version: '11.8.9-MariaDB', archivoUsuarios: 'hom-usuarios-sinteticos.txt' });
export class Bloqueo extends Error { constructor(m) { super(m); this.bloqueo = true; } }
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');
const normalizar = (d) => String(d ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
/** Tablas que NO deben tener datos antes de cargar (cualquier fila ⇒ la base ya tiene información: no se escribe nada). `usuarios` admite solo el administrador de homologación. */
export const TABLAS_SIN_DATOS = Object.freeze(['empresas', 'cont_entidades', 'cont_cuentas', 'cont_asientos', 'fact_facturas', 'clientes', 'tms_clientes', 'tms_planes_viaje', 'tms_unidades', 'tms_personal', 'compras_proveedores', 'cont_cuentas_bancarias', 'usuario_empresa', 'usuario_modulo']);

export function cfgDeEntorno(env = process.env) {
  const puerto = Number(env.HOM_DB_PORT || 3306);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) throw new Bloqueo('HOM_DB_PORT inválido.');
  if (!env.HOM_SECRETOS) throw new Bloqueo('HOM_SECRETOS (carpeta de secretos creada por «preparar») es obligatoria.');
  return { host: '127.0.0.1', puerto, secretos: env.HOM_SECRETOS, datadir: env.HOM_DATADIR ? normalizar(env.HOM_DATADIR) : null, latido: env.HOM_LATIDO_RUTA || null, versionEsperada: PERFIL.version };
}
export function leerSecretos(secretos) {
  const f = path.join(secretos, 'hom-secretos.env');
  if (!fs.existsSync(f)) throw new Bloqueo('Falta hom-secretos.env: ejecute «preparar» primero.');
  return Object.fromEntries(fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}
/** Pura: identidad del servidor frente a lo exigido. */
export function evaluarIdentidad(info, cfg) {
  const f = [];
  if (!String(info.version).startsWith(cfg.versionEsperada)) f.push(`versión ${info.version} (se exige ${cfg.versionEsperada})`);
  if (!['127.0.0.1', '::1'].includes(String(info.bind))) f.push(`escucha en ${info.bind} (se exige loopback)`);
  if (Number(info.puerto) !== cfg.puerto) f.push(`puerto ${info.puerto} (se esperaba ${cfg.puerto})`);
  if (cfg.datadir && normalizar(info.datadir) !== cfg.datadir) f.push(`datadir ${normalizar(info.datadir)} (se exige ${cfg.datadir})`);
  if (info.db !== PERFIL.db) f.push(`base ${info.db} (se exige ${PERFIL.db})`);
  if (String(info.usuario).split('@')[0] !== PERFIL.usuario) f.push(`cuenta ${info.usuario} (se exige ${PERFIL.usuario})`);
  if (Number(info.fk) !== 1) f.push('foreign_key_checks inactivo');
  return { ok: f.length === 0, fallas: f };
}

/** Validaciones previas a cualquier escritura. Devuelve { modo: 'post-sello'|'pre-sello' }. Lanza Bloqueo ante cualquier incumplimiento. */
export async function validarAntes(c, cfg, secretos) {
  const [[r]] = await c.query('SELECT VERSION() version, @@datadir datadir, @@bind_address bind, @@port puerto, DATABASE() db, CURRENT_USER() usuario, @@foreign_key_checks fk');
  const ev = evaluarIdentidad(r, cfg); if (!ev.ok) throw new Bloqueo(`el servidor NO es el de homologación autorizado: ${ev.fallas.join('; ')}. No se escribe nada.`);
  const [ctl] = await c.query('SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=?', [PERFIL.dbControl]);
  let modo;
  if (ctl.length === 0) modo = 'pre-sello';
  else {
    const [marca] = await c.query(`SELECT perfil, sintetico, version_servidor, puerto, token_sha256 FROM ${PERFIL.dbControl}.hom_perfil_origen WHERE id=1`).catch(() => [[]]);
    const m = marca[0]; if (!m) throw new Bloqueo('hom_control existe pero no tiene la marca del perfil: no se escribe nada.');
    if (m.perfil !== PERFIL.perfil || Number(m.sintetico) !== 1) throw new Bloqueo('la marca del perfil no declara una base sintética de homologación.');
    if (!String(m.version_servidor).startsWith(cfg.versionEsperada) || Number(m.puerto) !== cfg.puerto) throw new Bloqueo('la marca no corresponde a este servidor (versión/puerto).');
    if (!/^[a-f0-9]{64}$/.test(secretos.HOM_TOKEN ?? '') || sha256(secretos.HOM_TOKEN) !== String(m.token_sha256)) throw new Bloqueo('el token de hom-secretos.env no corresponde a la marca de esta base.');
    modo = 'post-sello';
  }
  for (const t of TABLAS_SIN_DATOS) {
    let n; try { n = Number((await c.query(`SELECT COUNT(*) n FROM \`${t}\``))[0][0].n); } catch (e) { throw new Bloqueo(`no se pudo comprobar la tabla ${t} (${e.code ?? e.message}): el esquema no es el esperado.`); }
    if (n > 0) throw new Bloqueo(`la tabla ${t} ya tiene ${n} fila(s): la base contiene datos y NO se carga nada.`);
  }
  const [u] = await c.query("SELECT id, username FROM usuarios WHERE NOT (id=7090 AND username='admin_hom')");
  if (u.length) throw new Bloqueo(`ya existen usuarios distintos del administrador de homologación (${u.slice(0, 5).map((x) => x.username).join(', ')}): no se carga nada.`);
  return { modo, servidor: { version: r.version, puerto: Number(r.puerto) } };
}

export function textoUsuarios(credenciales, { empresas }) {
  return ['# Usuarios SINTÉTICOS de aceptación (homologación). No son datos reales. No compartir por canales inseguros.', `# Empresas: ${empresas}`, ...credenciales.map((x) => `${x.username} / ${x.clave}`), ''].join('\n');
}

/** Lee y verifica (Ed25519, clave pública de hom-secretos.env) el latido del verificador. */
export function leerLatido(ruta, clavePublicaB64) {
  let j; try { j = JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { return null; }
  try {
    const cadena = `v${j.v}|${j.artefacto_sha256}|${j.huella}|${j.ts}|${j.ok ? 1 : 0}`;
    const clave = crypto.createPublicKey({ key: Buffer.from(clavePublicaB64, 'base64'), format: 'der', type: 'spki' });
    return { ts: Number(j.ts), ok: Boolean(j.ok) && crypto.verify(null, Buffer.from(cadena), clave, Buffer.from(String(j.firma), 'base64')) };
  } catch { return { ts: Number(j.ts), ok: false }; }
}
async function esperarLatido(cfg, secretos, desdeTs, { log, limiteMs = 240000, paso = 5000 }) {
  const t0 = Date.now();
  while (Date.now() - t0 < limiteMs) {
    const l = leerLatido(cfg.latido, secretos.HOM_VERIF_CLAVE_PUBLICA ?? '');
    if (l && l.ts > desdeTs) return l;
    await new Promise((r) => setTimeout(r, paso));
  }
  log('  [AVISO] no apareció un latido posterior a la carga dentro del plazo; ejecute el verificador con --una-vez y revise.'); return null;
}

export async function sembrar(cfg, { ensayo = false, esperarLatidoNuevo = true, log = console.log, conectar = (o) => mysql.createConnection(o) } = {}) {
  const s = leerSecretos(cfg.secretos);
  if (s.DB_USER !== PERFIL.usuario || s.DB_NAME !== PERFIL.db) throw new Bloqueo('hom-secretos.env no corresponde al perfil (hom_app / hom_sintetico).');
  const c = await conectar({ host: cfg.host, port: cfg.puerto, user: s.DB_USER, password: s.DB_PASSWORD, database: PERFIL.db, multipleStatements: false, connectTimeout: 15000 });
  const destino = path.join(cfg.secretos, PERFIL.archivoUsuarios); let creado = false;
  try {
    const { modo } = await validarAntes(c, cfg, s);
    log(`  [OK]    identidad, marca sintética (${modo}), claves foráneas activas y ausencia de datos empresariales verificadas`);
    if (!ensayo && fs.existsSync(destino)) throw new Bloqueo(`ya existe ${destino}: no se sobrescriben credenciales.`);
    const latidoAntes = cfg.latido ? leerLatido(cfg.latido, s.HOM_VERIF_CLAVE_PUBLICA ?? '') : null;
    await c.query('START TRANSACTION');
    let r;
    try {
      r = await cargarSemilla(c);
      for (const [k, v] of Object.entries(ESPERADO)) { const got = { empresas: r.resumen.empresas, usuarios: r.resumen.usuarios, entidades: r.resumen.entidades, ejercicios: r.resumen.ejercicios, periodos: r.resumen.periodos }[k]; if (got !== v) throw new Bloqueo(`conteo inesperado de ${k}: ${got} (se esperaba ${v}); se deshace todo.`); }
      const [[fk]] = await c.query('SELECT @@foreign_key_checks fk'); if (Number(fk.fk) !== 1) throw new Bloqueo('foreign_key_checks cambió durante la carga; se deshace todo.');
      if (ensayo) { await c.query('ROLLBACK'); log(`  [OK]    ENSAYO: carga completa deshecha (ROLLBACK). Conteos: ${JSON.stringify(r.resumen)}`); return { ensayo: true, resumen: r.resumen, omitidos: r.omitidos }; }
      fs.mkdirSync(cfg.secretos, { recursive: true, mode: 0o700 }); fs.writeFileSync(destino, textoUsuarios(r.credenciales, { empresas: 'QA (id 1), QB (id 2)' }), { mode: 0o600, flag: 'wx' }); creado = true;
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => null); if (creado) { fs.rmSync(destino, { force: true }); creado = false; } throw e; }
    log(`  [OK]    carga confirmada: ${JSON.stringify(r.resumen)}`);
    for (const o of r.omitidos) log(`  [AVISO] omitido: ${o}`);
    log(`  [OK]    ${r.credenciales.length} usuarios sintéticos con contraseña aleatoria propia; credenciales en ${destino} (no se muestran aquí)`);
    let latido = null;
    if (cfg.latido && esperarLatidoNuevo) { log('  ...    esperando el siguiente latido firmado del verificador'); latido = await esperarLatido(cfg, s, Math.max(Math.floor(Date.now() / 1000) - 1, latidoAntes?.ts ?? 0), { log }); if (latido) log(`  [${latido.ok ? 'OK' : 'FALLA'}]  latido posterior a la carga: ${latido.ok ? 'válido y firmado (ok)' : 'NO válido'}`); }
    else if (!cfg.latido) log('  [AVISO] HOM_LATIDO_RUTA no definida: compruebe el latido con «node scripts/hostinger/verificador-hom.mjs --una-vez …».');
    return { ensayo: false, resumen: r.resumen, omitidos: r.omitidos, latidoOk: latido ? latido.ok : null, destino };
  } finally { await c.end().catch(() => null); }
}

async function main() {
  const args = process.argv.slice(2), cfg = cfgDeEntorno();
  const r = await sembrar(cfg, { ensayo: args.includes('--ensayo'), esperarLatidoNuevo: !args.includes('--sin-latido') });
  if (r.latidoOk === false) process.exitCode = 3;
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main().catch((e) => { console.error(e.bloqueo ? `BLOQUEADO: ${e.message}` : e.stack); process.exit(1); });
