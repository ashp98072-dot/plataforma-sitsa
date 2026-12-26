// REP-SEM — entorno sintético DESECHABLE para validar el modelo rep_* (borrador). NUNCA para bases reales.
//
// Garantías del entorno:
//  * La base se crea con `CREATE DATABASE` SIN `IF NOT EXISTS`: el instalador nunca adopta una base existente.
//  * Nombre exacto `rep_sem_arnes_<12 hex>`; no basta un prefijo.
//  * Tabla marcador `rep_arnes_identidad` con token aleatorio, hostname, datadir y fecha, escrita en la creación.
//  * Antes de cualquier operación destructiva (ALTER de mutación, DROP DATABASE) se verifica la identidad completa.
//  * No se usa TRUNCATE ni DELETE masivo: cada corrida trabaja sobre su propia base recién creada.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, appendFileSync, writeFileSync, readFileSync, openSync, closeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const SQL_MODELO = resolve(RAIZ, "docs/reportes-semanales/borrador-sql/REP-SEM-03-001-modelo-reportes-semanales.sql");
export const SQL_STUBS = resolve(RAIZ, "docs/reportes-semanales/borrador-sql/REP-SEM-03-000-stubs-solo-base-desechable.sql");

const RE_DB = /^rep_sem_arnes_[0-9a-f]{12}$/;
const SISTEMA = new Set(["information_schema", "mysql", "performance_schema", "sys"]);
const HOSTS_LOCALES = new Set(["127.0.0.1", "localhost", "::1"]);
const VIGENCIA_MARCADOR_MS = 6 * 60 * 60 * 1000;

export class ErrorGuarda extends Error {
  constructor(msg) { super(msg); this.name = "ErrorGuarda"; }
}

export function configuracion() {
  const socketPath = process.env.REP_DB_SOCKET || undefined;
  const host = process.env.REP_DB_HOST || "127.0.0.1";
  return {
    socketPath, host: socketPath ? "localhost" : host, port: Number(process.env.REP_DB_PORT || 3306),
    user: process.env.REP_DB_USER || "root", password: process.env.REP_DB_PASSWORD ?? "",
  };
}

export function exigirDestinoLocal(cfg = configuracion()) {
  if (!cfg.socketPath && !HOSTS_LOCALES.has(cfg.host)) throw new ErrorGuarda(`Host no local rechazado: ${cfg.host}`);
}

export async function conectar(db, extra = {}) {
  const cfg = configuracion();
  exigirDestinoLocal(cfg);
  return mysql.createConnection({
    socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port,
    user: cfg.user, password: cfg.password, database: db, multipleStatements: false, connectTimeout: 10000, ...extra,
  });
}

export function esperarMs(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** Ejecuta `fn` con plazo máximo; si vence, rechaza (el llamador destruye su conexión). */
export function conPlazo(promesa, ms, etiqueta) {
  let t;
  const plazo = new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error(`PLAZO ${etiqueta} (${ms} ms)`), { plazo: true })), ms); });
  return Promise.race([promesa, plazo]).finally(() => clearTimeout(t));
}

// ------------------------------------------------------------------------------------------------------------------
// Guarda de identidad
// ------------------------------------------------------------------------------------------------------------------
export async function exigirEntornoDesechable(db, token) {
  if (process.env.REP_ARNES_DESTRUCTIVO !== "SI") throw new ErrorGuarda("Falta REP_ARNES_DESTRUCTIVO=SI");
  if (!RE_DB.test(db)) throw new ErrorGuarda(`Nombre de base no permitido: ${db}`);
  if (!token || token.length < 24) throw new ErrorGuarda("Token de entorno ausente o débil");
  const cfg = configuracion();
  exigirDestinoLocal(cfg);
  const c = await conectar(undefined);
  try {
    const [esq] = await c.query("SELECT schema_name n FROM information_schema.schemata");
    const ajenas = esq.map((r) => r.n).filter((n) => !SISTEMA.has(n) && !RE_DB.test(n) && n !== "test");
    if (ajenas.length) throw new ErrorGuarda(`El servidor contiene bases ajenas al arnés (${ajenas.length}); se rechaza toda operación destructiva`);
    if (!esq.some((r) => r.n === db)) throw new ErrorGuarda("La base indicada no existe");
    const [[srv]] = await c.query("SELECT @@hostname h, @@datadir d, VERSION() v");
    const [m] = await c.query(`SELECT token, creado_por, hostname, datadir, version, UNIX_TIMESTAMP(creado_en)*1000 ms FROM \`${db}\`.rep_arnes_identidad`).catch(() => [[]]);
    if (m.length !== 1) throw new ErrorGuarda("La base no tiene marcador de identidad del arnés");
    const f = m[0];
    if (f.token !== token) throw new ErrorGuarda("El token no coincide con el marcador");
    if (f.creado_por !== "REP-SEM-ARNES") throw new ErrorGuarda("Marcador con autor inesperado");
    if (f.hostname !== srv.h || f.datadir !== srv.d || f.version !== srv.v) throw new ErrorGuarda("El servidor no es el que creó la base");
    if (Date.now() - Number(f.ms) > VIGENCIA_MARCADOR_MS) throw new ErrorGuarda("Marcador vencido (más de 6 h)");
  } finally { await c.end(); }
}

// ------------------------------------------------------------------------------------------------------------------
// CLI mariadb (para cargar archivos SQL grandes con --force)
// ------------------------------------------------------------------------------------------------------------------
function cliBase(db) {
  const cfg = configuracion();
  const a = ["--no-defaults", "-u", cfg.user];
  if (process.env.REP_LAB_SIN_TLS === "SI") { exigirDestinoLocal(cfg); a.push("--skip-ssl"); }
  if (cfg.password) a.push(`--password=${cfg.password}`);
  if (cfg.socketPath) a.push("-S", cfg.socketPath); else a.push("-h", cfg.host, "-P", String(cfg.port), "--protocol=TCP");
  if (db) a.push(db);
  return a;
}

export function cargarArchivo(db, archivo, { force = false, salidaErrores } = {}) {
  const args = cliBase(db); if (force) args.splice(1, 0, "--force");
  const entrada = openSync(archivo, "r");
  let r;
  try {
    r = spawnSync(process.env.REP_MARIADB_CLI || "mariadb", args, {
      stdio: [entrada, "pipe", "pipe"], timeout: 180000, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    });
  } finally { closeSync(entrada); }
  const errores = (r.stderr || "").split("\n").filter((l) => /^ERROR /.test(l));
  if (salidaErrores && errores.length) appendFileSync(salidaErrores, `# ${archivo}\n${errores.join("\n")}\n`);
  if (r.error) throw r.error;
  if (!force && r.status !== 0) throw new Error(`Falló la carga de ${archivo}: ${(r.stderr || "").slice(0, 400)}`);
  return { estado: r.status, errores };
}

// ------------------------------------------------------------------------------------------------------------------
// Instalación del entorno
// ------------------------------------------------------------------------------------------------------------------
const DDL_PARADAS = `CREATE TABLE IF NOT EXISTS tms_plan_paradas (
  id INT AUTO_INCREMENT PRIMARY KEY, plan_id INT NOT NULL, orden TINYINT NOT NULL DEFAULT 1, lugar_id INT NULL,
  lugar_nombre VARCHAR(200) NOT NULL, tipo VARCHAR(40) NOT NULL DEFAULT 'Entrega', requiere_evidencia TINYINT(1) NOT NULL DEFAULT 1,
  INDEX idx_tpp_plan (plan_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`; // copia de src/lib/flota/schema.ts (se crea en tiempo de ejecución)

// Tablas/columnas que la aplicación crea EN TIEMPO DE EJECUCIÓN (src/lib/flota/schema.ts) y que F2 lee. Solo bases sintéticas desechables.
const DDL_COMPLEMENTO_TMS = [
  `CREATE TABLE IF NOT EXISTS tms_plan_auxiliares (id INT AUTO_INCREMENT PRIMARY KEY, plan_id INT NOT NULL, personal_id INT NOT NULL,
    orden TINYINT NOT NULL DEFAULT 1, UNIQUE KEY uq_tpa (plan_id, personal_id), INDEX idx_tpa_plan (plan_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `ALTER TABLE flota_viajes ADD COLUMN IF NOT EXISTS plan_id INT NULL`,
];

const MIGRACIONES_REAL = [
  "sql/migrate-2026-08-clientes-facturacion.sql", "sql/migrate-2026-08-fact-1-facturas-pagos.sql",
  "sql/migrate-2026-10-fact-2-borrador-snapshots-iva.sql", "sql/migrate-2026-10-fact-3-anuladas-historico.sql",
  "sql/migrate-2026-10-fact-4-lineas-contado-retencion.sql", "sql/migrate-2026-10-fel-2a-modelo.sql",
  "sql/migrate-2026-09-tms-plan-pilotos-adicionales.sql",
];
const REQUERIDOS_REAL = [
  ["tms_planes_viaje", "uq_tmsplanes_empresa_id"], ["tms_clientes", "uq_tmsclientes_empresa_id"],
  ["cont_entidades", "uq_cont_entidad_empresa_id"], ["fact_facturas", "uq_factura_ambito"], ["fact_factura_viajes", "uq_factviaje_plan"],
  ["clientes", "uq_clientes_tms"], ["tms_plan_paradas", "PRIMARY"], ["tms_plan_auxiliares", "uq_tpa"], ["tms_plan_pilotos_adicionales", "uq_tppa_plan_personal"],
];

/** Crea una base NUEVA, escribe su marcador y carga las definiciones (stubs o reales). No instala el modelo. */
export async function crearEntorno({ modo, salida = "artifacts/rep-sem" }) {
  if (!["stubs", "real"].includes(modo)) throw new Error("modo inválido");
  mkdirSync(salida, { recursive: true });
  const db = `rep_sem_arnes_${randomBytes(6).toString("hex")}`;
  const token = randomBytes(16).toString("hex");
  const c = await conectar(undefined);
  try {
    await c.query(`CREATE DATABASE \`${db}\` DEFAULT CHARSET utf8mb4`);
    await c.query(`CREATE TABLE \`${db}\`.rep_arnes_identidad (token CHAR(32) NOT NULL, creado_por VARCHAR(20) NOT NULL, hostname VARCHAR(255) NOT NULL,
      datadir VARCHAR(500) NOT NULL, version VARCHAR(80) NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await c.query(`INSERT INTO \`${db}\`.rep_arnes_identidad(token,creado_por,hostname,datadir,version) SELECT ?, 'REP-SEM-ARNES', @@hostname, @@datadir, VERSION()`, [token]);
  } finally { await c.end(); }

  const errores = `${salida}/errores-carga-${modo}-${db}.txt`;
  writeFileSync(errores, "");
  if (modo === "stubs") {
    cargarArchivo(db, SQL_STUBS);
  } else {
    // Definiciones REALES de main: schema.sql depende de tablas de facturación que viven en migraciones y viceversa.
    // Se carga en dos pasadas con --force; el resultado se acredita por los objetos requeridos, no por la ausencia de errores.
    cargarArchivo(db, resolve(RAIZ, "sql/schema.sql"), { force: true, salidaErrores: errores });
    for (const m of MIGRACIONES_REAL) cargarArchivo(db, resolve(RAIZ, m), { force: false });
    cargarArchivo(db, resolve(RAIZ, "sql/schema.sql"), { force: true, salidaErrores: errores });
    const c2 = await conectar(db); try { await c2.query(DDL_PARADAS); for (const d of DDL_COMPLEMENTO_TMS) await c2.query(d); } finally { await c2.end(); }
    const c3 = await conectar(db);
    try {
      for (const [t, idx] of REQUERIDOS_REAL) {
        const [r] = await c3.query("SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=? AND index_name=? LIMIT 1", [t, idx]);
        if (!r.length) throw new Error(`ESQUEMA_REAL_INCOMPLETO: falta ${t}.${idx}`);
      }
    } finally { await c3.end(); }
  }
  return { db, token, modo };
}

/** HOSTINGER-03: tablas TMS que la aplicación crea de forma perezosa (paradas, auxiliares…); la siembra de homologación las crea ANTES de sellar. Solo CREATE TABLE IF NOT EXISTS; sin guardas relajadas. */
export async function instalarComplementoTms(db) { const c = await conectar(db); try { await c.query(DDL_PARADAS); for (const d of DDL_COMPLEMENTO_TMS) await c.query(d); } finally { await c.end(); } }

export async function eliminarEntorno({ db, token }) {
  await exigirEntornoDesechable(db, token);
  const c = await conectar(undefined);
  try { await c.query(`DROP DATABASE \`${db}\``); } finally { await c.end(); }
}

/** Instala el modelo (idempotente). */
export function instalarModelo(db) { return cargarArchivo(db, SQL_MODELO); }
/** REP-SEM-06 (F4b): propuesta SQL ADITIVA de tarifas/adopción (solo tablas nuevas); exige instalarModelo antes. Solo para bases desechables. */
export const SQL_TARIFAS = resolve(RAIZ, "docs/reportes-semanales/borrador-sql/REP-SEM-06-001-tarifas-adopcion-aditivo.sql");
export function instalarTarifas(db) { return cargarArchivo(db, SQL_TARIFAS); }
export const SQL_ECONOMIA = resolve(RAIZ, "docs/reportes-semanales/borrador-sql/REP-SEM-06-002-economia-lineas-aditivo.sql");
export function instalarEconomia(db) { return cargarArchivo(db, SQL_ECONOMIA); }
export const SQL_EXPORTACIONES = resolve(RAIZ, "docs/reportes-semanales/borrador-sql/REP-SEM-06-003-exportaciones-aditivo.sql");
export function instalarExportaciones(db) { return cargarArchivo(db, SQL_EXPORTACIONES); }
export const SQL_APROBACION = resolve(RAIZ, "docs/reportes-semanales/borrador-sql/REP-SEM-08-001-aprobacion-aditivo.sql");
export const SQL_INMUTABILIDAD = resolve(RAIZ, "docs/reportes-semanales/borrador-sql/REP-SEM-08-002-inmutabilidad-triggers.sql");
export function instalarAprobacion(db) { return cargarArchivo(db, SQL_APROBACION); }
export function instalarInmutabilidad(db) { return cargarArchivo(db, SQL_INMUTABILIDAD); }
/** Tablas del PROVEEDOR FISCAL SINTÉTICO (solo bases desechables; no forman parte de ningún SQL de entrega): autorización por usuario+entidad, entidad acreditada y atribución fiscal de viajes. */
const DDL_FISCAL_LAB = [
  "CREATE TABLE IF NOT EXISTS rep_lab_fiscal_autorizacion (empresa_id INT NOT NULL, entidad_id INT NOT NULL, usuario_id INT NOT NULL, vigente TINYINT(1) NOT NULL DEFAULT 1, PRIMARY KEY (empresa_id, entidad_id, usuario_id)) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS rep_lab_fiscal_entidad (empresa_id INT NOT NULL, entidad_id INT NOT NULL, acreditada TINYINT(1) NOT NULL DEFAULT 1, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS rep_lab_fiscal_atribucion (empresa_id INT NOT NULL, plan_id INT NOT NULL, entidad_id INT NULL, PRIMARY KEY (empresa_id, plan_id)) ENGINE=InnoDB",
];
export async function instalarFiscalLab(db) { const c = await conectar(db); try { for (const d of DDL_FISCAL_LAB) await c.query(d); } finally { await c.end(); } }

// ------------------------------------------------------------------------------------------------------------------
// Huella de estructura (para detectar esquemas preexistentes incompatibles)
// ------------------------------------------------------------------------------------------------------------------
export async function huellaTabla(c, db, tabla) {
  const [cols] = await c.query(
    "SELECT column_name, column_type, is_nullable, column_default, extra, generation_expression FROM information_schema.columns WHERE table_schema=? AND table_name=? ORDER BY ordinal_position", [db, tabla]);
  const [idx] = await c.query(
    "SELECT index_name, non_unique, seq_in_index, column_name FROM information_schema.statistics WHERE table_schema=? AND table_name=? ORDER BY index_name, seq_in_index", [db, tabla]);
  return JSON.stringify({ cols, idx });
}

// ------------------------------------------------------------------------------------------------------------------
// Fixtures (según modo)
// ------------------------------------------------------------------------------------------------------------------
export function fixtures(c, modo) {
  const real = modo === "real";
  const sufijo = () => randomBytes(4).toString("hex");
  const ins = async (sql, p) => (await c.execute(sql, p))[0].insertId;
  return {
    empresa: () => { const s = sufijo(); return real ? ins("INSERT INTO empresas(codigo,nombre,slug) VALUES (?,?,?)", [`E${s}`, `Empresa ${s}`, `e-${s}`]) : ins("INSERT INTO empresas(nombre) VALUES (?)", [`E${s}`]); },
    usuario: () => { const s = sufijo(); return real ? ins("INSERT INTO usuarios(username,password_hash,salt) VALUES (?,?,?)", [`u${s}`, "x", "x"]) : ins("INSERT INTO usuarios(nombre) VALUES (?)", [`u${s}`]); },
    clienteTms: (empresa) => ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [empresa, `cli ${sufijo()}`]),
    clienteComercial: (empresa, tmsId) => ins("INSERT INTO clientes(empresa_id,nombre,tms_cliente_id) VALUES (?,?,?)", [empresa, `cc ${sufijo()}`, tmsId]),
    entidad: (empresa) => ins("INSERT INTO cont_entidades(empresa_id,codigo,nombre) VALUES (?,?,?)", [empresa, `C${sufijo()}`, "entidad"]),
    plan: (empresa, clienteTms, estado = "Cerrado") => ins("INSERT INTO tms_planes_viaje(empresa_id,codigo,cliente_id,estado,fecha_plan) VALUES (?,?,?,?,'2026-12-07')", [empresa, `V${sufijo()}`, clienteTms, estado]),
    factura: (empresa, entidad, clienteComercial, usuario) => real
      ? ins("INSERT INTO fact_facturas(empresa_id,cliente_id,creado_por,entidad_id) VALUES (?,?,?,?)", [empresa, clienteComercial, usuario, entidad])
      : ins("INSERT INTO fact_facturas(empresa_id,cliente_id,entidad_id) VALUES (?,?,?)", [empresa, clienteComercial, entidad]),
    plantilla: (empresa, clienteTms) => ins("INSERT INTO rep_plantillas(empresa_id,cliente_tms_id,codigo,nombre,columnas_json) VALUES (?,?,?,?,?)", [empresa, clienteTms, `P${sufijo()}`, "plantilla", '["fecha"]']),
    plantillaEntidad: (empresa, plantilla, entidad) => c.execute("INSERT INTO rep_plantilla_entidades(empresa_id,plantilla_id,entidad_id) VALUES (?,?,?)", [empresa, plantilla, entidad]),
    categoria: (empresa) => ins("INSERT INTO rep_categorias_servicio(empresa_id,codigo,nombre) VALUES (?,?,?)", [empresa, `K${sufijo()}`, "cat"]),
    plantillaCategoria: (empresa, plantilla, categoria) => c.execute("INSERT INTO rep_plantilla_categorias(empresa_id,plantilla_id,categoria_id) VALUES (?,?,?)", [empresa, plantilla, categoria]),
    tarifa: (empresa, clienteTms, ruta = 0) => ins("INSERT INTO rep_tarifas(empresa_id,cliente_tms_id,ruta_id,modo,monto,vigente_desde) VALUES (?,?,?,'FIJA',100,'2026-01-01')", [empresa, clienteTms, ruta]),
    reporte: (o) => ins(`INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,entidad_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por,reemplaza_reporte_id)
                         VALUES (?,?,?,?,'2026-12-07','2026-12-11',?,?,?,?)`, [o.empresa, o.cliente, o.plantilla, o.entidad ?? null, `k${sufijo()}${sufijo()}${sufijo()}`, "h", o.usuario, o.reemplaza ?? null]),
    linea: (o) => ins(`INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,vigente,retirada_motivo,retirada_por,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,
                                                    modo_calculo,monto_calculado,monto_final,creado_por,categoria_id,tarifa_id)
                       VALUES (?,?,?,?,?,?,?,?,?,'2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',100,100,?,?,?)`,
      [o.empresa, o.reporte, o.cliente, o.plantilla, o.plan, o.vigente ?? 1, o.vigente === 0 ? "motivo" : null, o.vigente === 0 ? o.usuario : null, `V${o.plan}`, o.usuario, o.categoria ?? null, o.tarifa ?? null]),
  };
}

// ------------------------------------------------------------------------------------------------------------------
// Instalación SEGURA: nunca adopta ni modifica una estructura rep_* preexistente incompatible
// ------------------------------------------------------------------------------------------------------------------
export class ErrorEsquemaIncompatible extends Error {
  constructor(tablas) { super(`Esquema preexistente incompatible: ${tablas.join(", ")}`); this.name = "ErrorEsquemaIncompatible"; this.tablas = tablas; }
}

/** Huellas de referencia: instala el modelo en una base descartable propia y lee su estructura (columnas e índices). */
export async function huellasReferencia({ salida }) {
  const ref = await crearEntorno({ modo: "stubs", salida });
  const c = await conectar(ref.db);
  try {
    instalarModelo(ref.db);
    const [t] = await c.query("SELECT table_name n FROM information_schema.tables WHERE table_schema=? AND table_name LIKE 'rep\\_%' AND table_name<>'rep_arnes_identidad' ORDER BY 1", [ref.db]);
    const h = {}; for (const { n } of t) h[n] = await huellaTabla(c, ref.db, n);
    return h;
  } finally { await c.end(); await eliminarEntorno(ref); }
}

/** Devuelve las tablas rep_* de `db` cuya estructura difiere de la referencia. No escribe nada. */
export async function tablasIncompatibles(db, referencia) {
  const c = await conectar(db);
  try {
    const [t] = await c.query("SELECT table_name n FROM information_schema.tables WHERE table_schema=? AND table_name LIKE 'rep\\_%' AND table_name<>'rep_arnes_identidad'", [db]);
    const malas = [];
    for (const { n } of t) if (!(n in referencia) || (await huellaTabla(c, db, n)) !== referencia[n]) malas.push(n);
    return malas;
  } finally { await c.end(); }
}

export async function instalarModeloSeguro(db, referencia) {
  const malas = await tablasIncompatibles(db, referencia);
  if (malas.length) throw new ErrorEsquemaIncompatible(malas);
  return instalarModelo(db);
}
