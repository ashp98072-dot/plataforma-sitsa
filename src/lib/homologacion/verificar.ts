/**
 * MIL-ACEL-HOSTINGER-02 — Verificación COMPLETA del perfil «homologacion-servidor». Falla cerrado: cualquier inconsistencia ⇒ perfil inactivo y, en un
 * artefacto de homologación, el proceso termina (nunca sirve «a medias»).
 *
 * Tres factores independientes (ninguno basta solo):
 *   1. ARTEFACTO horneado en el build (`artefacto.ts`); es `null` en todo paquete productivo ⇒ el perfil NO EXISTE aunque se definan todas las variables.
 *   2. ENTORNO propio (HOM_ARTEFACTO_ID igual al horneado, HOM_TOKEN, MIL_LAB_PERFIL, base/usuario/host exactos, sin credenciales de correo/FEL real).
 *   3. BASE: identidad del servidor (MariaDB 11.8.9, bind local, puerto/datadir/hostname iguales a los sellados), marca persistida `hom_perfil_origen`
 *      (token y artefacto por huella SHA-256, procedencia sintética), cuenta `hom_app` sin acceso a otras bases y huella de esquema idéntica a la sellada.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { ARTEFACTO_HOMOLOGACION } from "./artefacto";
import { HOM, activarHomologacion, desactivarHomologacion, homologacionActiva } from "./estado";
import { inventarioEsquema, huellaDeInventario, compararInventario } from "../../../scripts/hostinger/huella-esquema.mjs";

type Consulta = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
export type ResultadoPerfil = { ok: true } | { ok: false; fallas: string[] };

/** Privilegios de INSTALACIÓN de `hom_app` (solo mientras se instala y siembra). */
export const PRIVILEGIOS_INSTALACION = Object.freeze(["SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP", "INDEX", "REFERENCES", "TRIGGER", "EXECUTE", "CREATE ROUTINE", "ALTER ROUTINE", "LOCK TABLES", "CREATE TEMPORARY TABLES"]);
/** Privilegios de EJECUCIÓN de `hom_app` sobre `hom_sintetico` (tras `endurecer`): sin DROP, TRIGGER ni rutinas. Se conservan CREATE/ALTER/INDEX/REFERENCES porque la aplicación ejecuta DDL idempotente propio (`ensureColumn`, `CREATE TABLE IF NOT EXISTS`). */
export const PRIVILEGIOS_EJECUCION = Object.freeze(["SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "INDEX", "REFERENCES", "EXECUTE", "LOCK TABLES", "CREATE TEMPORARY TABLES"]);
/** Cuenta verificadora (solo lectura de catálogos y cuerpos de triggers/rutinas/vistas). */
export const PRIVILEGIOS_VERIFICADOR = Object.freeze(["SELECT", "TRIGGER", "EXECUTE", "SHOW VIEW"]);
export const COLUMNAS_MARCA = Object.freeze(["id", "perfil", "token_sha256", "artefacto_sha256", "sintetico", "version_servidor", "puerto", "datadir", "hostname", "huella_esquema", "tablas", "creado_en"]);
export const COLUMNAS_MANIFIESTO = Object.freeze(["categoria", "objeto", "firma"]);
export const TRIGGERS_MARCA = Object.freeze(["hom_esquema_sellado_nd", "hom_esquema_sellado_ni", "hom_esquema_sellado_nu", "hom_perfil_origen_nd", "hom_perfil_origen_ni", "hom_perfil_origen_nu"]);
/** Variables que indicarían correo, certificación u otras operaciones externas reales: su sola presencia impide el perfil. */
const PREFIJOS_PROHIBIDOS = [/^SMTP_/i, /^MAIL_/i, /^SENDGRID/i, /^MAILGUN/i, /^POSTMARK/i, /^SES_/i, /^INFILE_/i, /^FEL_(?!ANULACION_SIMULADA$)/i, /^SAT_/i, /^WHATSAPP_/i, /^TWILIO/i, /^AWS_/i, /^PRICESMART_/i];
const RE_ID = /^hom-[a-f0-9]{64}$/, RE_TOKEN = /^[a-f0-9]{64}$/;
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const iguales = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const patron = (db: string) => `\`${db.replace(/[\\_%]/g, (m) => "\\" + m)}\`.*`;

/** Comprobaciones SOLO de entorno (puras, sin base de datos). */
export function evaluarEntorno(env: NodeJS.ProcessEnv, artefacto: string | null): string[] {
  const f: string[] = [];
  if (artefacto === null) return ["artefacto no horneado: este paquete no es de homologación"];
  if (!RE_ID.test(artefacto)) f.push("identificador de artefacto inválido");
  if (env.NODE_ENV !== "production") f.push("NODE_ENV debe ser production (next start)");
  if (env.HOM_ARTEFACTO_ID !== artefacto) f.push("HOM_ARTEFACTO_ID no coincide con el artefacto horneado");
  if (!RE_TOKEN.test(env.HOM_TOKEN ?? "")) f.push("HOM_TOKEN ausente o inválido");
  if (env.MIL_LAB_PERFIL !== HOM.perfil) f.push("MIL_LAB_PERFIL debe ser homologacion-servidor");
  if ((env.MIL06_PERFIL_LAB ?? "") !== "") f.push("declaración de otro perfil (MIL06_PERFIL_LAB)");
  if (env.DB_NAME !== HOM.db) f.push("DB_NAME debe ser hom_sintetico");
  if (env.DB_USER !== HOM.usuario) f.push("DB_USER debe ser hom_app");
  if (env.HOM_VERIF_USER !== HOM.usuarioVerif) f.push("HOM_VERIF_USER debe ser hom_verif");
  if ((env.HOM_VERIF_PASSWORD ?? "").length < 16) f.push("HOM_VERIF_PASSWORD ausente o débil");
  if (env.HOM_VERIF_PASSWORD && env.HOM_VERIF_PASSWORD === env.DB_PASSWORD) f.push("las cuentas de ejecución y verificación deben tener secretos distintos");
  if (!HOM.hostsApp.includes((env.DB_HOST ?? "").trim())) f.push("DB_HOST debe ser local");
  if (env.MIL06_ESTADOS_LAB !== "si") f.push("MIL06_ESTADOS_LAB debe ser si");
  if (env.FEL_ANULACION_SIMULADA !== "LABORATORIO") f.push("FEL debe ser exclusivamente simulado (FEL_ANULACION_SIMULADA=LABORATORIO)");
  const prohibidas = Object.keys(env).filter((k) => (env[k] ?? "") !== "" && PREFIJOS_PROHIBIDOS.some((r) => r.test(k)));
  if (prohibidas.length) f.push(`variables de servicios externos presentes: ${prohibidas.join(", ")}`);
  return f;
}

export type EjecutarVerif = <T>(fn: (q: Consulta) => Promise<T>) => Promise<T>;
type Alcance = { permitidos: readonly string[]; exactos?: boolean };

/** Pura: analiza líneas `GRANT … ON … TO …` contra los alcances admitidos (clave = patrón de base). Devuelve fallas. */
export function evaluarConcesiones(lineas: string[], alcances: Record<string, Alcance>, etiqueta: string): string[] {
  const f: string[] = []; const vistos = new Set<string>();
  for (const l of lineas) {
    const m = /^GRANT ([\s\S]+?) ON ([\s\S]+?) TO /.exec(l);
    if (!m) { f.push(`${etiqueta}: concesión no reconocida`); continue; }
    const privs = m[1].split(",").map((x) => x.trim().toUpperCase()), solo = privs.length === 1 && privs[0] === "USAGE";
    if (/WITH GRANT OPTION/i.test(l)) f.push(`${etiqueta}: GRANT OPTION`);
    if (m[2] === "*.*") { if (!solo) f.push(`${etiqueta}: permisos globales (${m[1]})`); continue; }
    const a = alcances[m[2]];
    if (!a) { f.push(`${etiqueta}: permisos sobre ${m[2]}`); continue; }
    vistos.add(m[2]);
    const sobran = privs.filter((p) => !a.permitidos.includes(p));
    if (sobran.length) f.push(`${etiqueta}: privilegios no autorizados sobre ${m[2]} (${sobran.join(", ")})`);
    if (a.exactos) { const faltan = a.permitidos.filter((p) => !privs.includes(p)); if (faltan.length) f.push(`${etiqueta}: faltan privilegios sobre ${m[2]} (${faltan.join(", ")})`); }
  }
  for (const k of Object.keys(alcances)) if (!vistos.has(k)) f.push(`${etiqueta}: sin concesión sobre ${k}`);
  return f;
}
export const ALCANCE_APP = { [patron(HOM.db)]: { permitidos: PRIVILEGIOS_EJECUCION }, [patron(HOM.dbControl)]: { permitidos: ["SELECT"], exactos: true } } as Record<string, Alcance>;
export const ALCANCE_VERIF = { [patron(HOM.db)]: { permitidos: PRIVILEGIOS_VERIFICADOR, exactos: true }, [patron(HOM.dbControl)]: { permitidos: ["SELECT", "TRIGGER"], exactos: true } } as Record<string, Alcance>;

/** Comprobaciones LIVIANAS contra la base (cuenta de ejecución `hom_app`): identidad, marca, cuenta, bases visibles y permisos EXACTOS. */
export async function evaluarBase(consulta: Consulta, env: NodeJS.ProcessEnv, artefacto: string): Promise<{ fallas: string[]; huellaSellada: string | null }> {
  const f: string[] = [];
  const [i] = await consulta("SELECT DATABASE() db, CURRENT_USER() u, VERSION() v, @@port p, @@bind_address b, @@datadir d, @@hostname h");
  const usuarioHost = String(i.u).split("@");
  if (i.db !== HOM.db) f.push(`base conectada ${String(i.db)}`);
  if (usuarioHost[0] !== HOM.usuario || !HOM.hostsApp.includes(usuarioHost.slice(1).join("@"))) f.push(`cuenta ${String(i.u)}`);
  if (!String(i.v).startsWith(`${HOM.versionMariaDb}-MariaDB`)) f.push(`versión ${String(i.v)} (se exige ${HOM.versionMariaDb})`);
  if (!["127.0.0.1", "::1", "localhost"].includes(String(i.b))) f.push(`MariaDB escucha en ${String(i.b)} (se exige loopback)`);
  let marca: Record<string, unknown> | undefined;
  try { [marca] = await consulta(`SELECT perfil, token_sha256, artefacto_sha256, sintetico, version_servidor, puerto, datadir, hostname, huella_esquema FROM ${HOM.tablaMarca} WHERE id=1`); } catch { /* ausente */ }
  if (!marca) return { fallas: [...f, "marca persistida de procedencia sintética ausente"], huellaSellada: null };
  if (marca.perfil !== HOM.perfil || Number(marca.sintetico) !== 1) f.push("la marca no declara procedencia sintética del perfil");
  if (!iguales(String(marca.token_sha256), sha(env.HOM_TOKEN ?? ""))) f.push("el token no corresponde a la marca de la base");
  if (!iguales(String(marca.artefacto_sha256), sha(artefacto))) f.push("el artefacto no corresponde a la marca de la base");
  if (Number(marca.puerto) !== Number(i.p) || String(marca.datadir) !== String(i.d) || String(marca.hostname) !== String(i.h) || !String(marca.version_servidor).startsWith(HOM.versionMariaDb)) f.push("la identidad del servidor no coincide con la sellada (base restaurada en otro servidor)");
  const bases = (await consulta("SHOW DATABASES")).map((r) => String(Object.values(r)[0])).filter((d) => d !== "information_schema").sort();
  if (bases.join(",") !== [HOM.dbControl, HOM.db].sort().join(",")) f.push(`la cuenta ve bases no previstas: ${bases.join(", ")}`);
  const lee = await consulta("SELECT 1 FROM mysql.global_priv LIMIT 1").then(() => true, () => false);
  if (lee) f.push("la cuenta puede leer mysql.*");
  f.push(...evaluarConcesiones((await consulta("SHOW GRANTS FOR CURRENT_USER()")).map((r) => String(Object.values(r)[0])), ALCANCE_APP, "hom_app"));
  const [lab] = await consulta("SELECT COUNT(*) n FROM cont_motor_laboratorio");
  if (Number(lab?.n) < 1) f.push("falta la marca de laboratorio del motor contable");
  return { fallas: f, huellaSellada: String(marca.huella_esquema) };
}

/** Comprobaciones PESADAS (cuenta verificadora): huella completa del esquema, estructura y triggers de la marca, permisos de la propia cuenta verificadora. */
export async function evaluarCatalogo(consulta: Consulta, huellaSellada: string): Promise<string[]> {
  const f: string[] = [];
  const [u] = await consulta("SELECT CURRENT_USER() u"); if (String(u.u).split("@")[0] !== HOM.usuarioVerif) f.push(`cuenta verificadora inesperada ${String(u.u)}`);
  f.push(...evaluarConcesiones((await consulta("SHOW GRANTS FOR CURRENT_USER()")).map((r) => String(Object.values(r)[0])), ALCANCE_VERIF, "hom_verif"));
  const tablasControl = (await consulta("SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME", [HOM.dbControl])).map((r) => String(r.t));
  if (tablasControl.join(",") !== "hom_esquema_sellado,hom_perfil_origen") f.push(`la base de control contiene objetos no previstos (${tablasControl.join(", ") || "ninguno"})`);
  for (const [tabla, esperadas] of [["hom_perfil_origen", COLUMNAS_MARCA], ["hom_esquema_sellado", COLUMNAS_MANIFIESTO]] as const) {
    const cols = (await consulta("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [HOM.dbControl, tabla])).map((r) => String(r.c));
    if (cols.join(",") !== esperadas.join(",")) f.push(`la estructura de ${tabla} fue alterada`);
  }
  const trg = await consulta("SELECT TRIGGER_NAME n, ACTION_TIMING ti, EVENT_MANIPULATION ev, ACTION_STATEMENT st FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=? ORDER BY TRIGGER_NAME", [HOM.dbControl]);
  if (trg.map((r) => String(r.n)).join(",") !== [...TRIGGERS_MARCA].sort().join(",")) f.push("los triggers de protección de la marca y del manifiesto no son los esperados");
  else for (const r of trg) if (String(r.ti) !== "BEFORE" || !/SIGNAL SQLSTATE '45000'/i.test(String(r.st))) f.push(`el trigger ${String(r.n)} fue alterado`);
  // Manifiesto sellado: debe corresponder EXACTAMENTE a la huella de la marca (no se puede sustituir) y el esquema actual no puede haberlo contradicho.
  const sellado = (await consulta("SELECT categoria cat, objeto obj, firma FROM hom_control.hom_esquema_sellado ORDER BY categoria, objeto")).map((r) => ({ cat: String(r.cat), obj: String(r.obj), firma: String(r.firma) }));
  if (!iguales(huellaDeInventario(sellado), huellaSellada)) f.push("el manifiesto sellado no corresponde a la huella de la marca");
  else {
    const actual = await inventarioEsquema(async (s: string, p?: unknown[]) => consulta(s, p ?? []), HOM.db);
    const dif = compararInventario(sellado, actual);
    if (dif.length) f.push(`el esquema difiere del sellado: ${dif.join("; ")}`);
  }
  return f;
}

export const INTERVALO_LIVIANO_MS = 60_000, INTERVALO_COMPLETO_MS = 300_000;
let temporizadores: NodeJS.Timeout[] = [];
export function detenerVerificacionPeriodica(): void { temporizadores.forEach(clearInterval); temporizadores = []; }
/**
 * Arranque (llamado por `instrumentation.ts`). Artefacto productivo ⇒ no hace nada. Artefacto de homologación ⇒ verifica o TERMINA el proceso.
 * Revalida cada minuto lo liviano (identidad, marca, permisos exactos) y cada 5 minutos el catálogo completo (huella, triggers y marca) con la cuenta verificadora.
 */
export async function iniciarPerfilHomologacion(consulta: Consulta, conVerif: EjecutarVerif, opc: { env?: NodeJS.ProcessEnv; salir?: (codigo: number) => never; log?: (m: string) => void; intervalos?: { liviano: number; completo: number } } = {}): Promise<ResultadoPerfil> {
  const env = opc.env ?? process.env, log = opc.log ?? ((m: string) => console.log(m));
  const salir = opc.salir ?? ((c: number) => process.exit(c));
  const artefacto = ARTEFACTO_HOMOLOGACION;
  if (artefacto === null) return { ok: false, fallas: ["artefacto productivo: perfil inexistente"] };
  const verificar = async (completa: boolean): Promise<string[]> => {
    const f = evaluarEntorno(env, artefacto);
    if (f.length) return f;
    try {
      const { fallas, huellaSellada } = await evaluarBase(consulta, env, artefacto);
      if (!completa || huellaSellada === null) return fallas;
      return [...fallas, ...(await conVerif((q) => evaluarCatalogo(q, huellaSellada)))];
    } catch (e) { return [`error de verificación: ${(e as Error).message}`]; }
  };
  const fallas = await verificar(true);
  if (fallas.length) { desactivarHomologacion(); log(`[homologacion] PERFIL RECHAZADO (fail-closed): ${fallas.join(" | ")}`); salir(78); return { ok: false, fallas }; }
  activarHomologacion(); log("[homologacion] perfil homologacion-servidor VERIFICADO (MariaDB 11.8.9, hom_sintetico, marca sintética, permisos exactos, esquema sellado).");
  const invalidar = (f: string[]) => { desactivarHomologacion(); detenerVerificacionPeriodica(); log(`[homologacion] PERFIL INVALIDADO en ejecución: ${f.join(" | ")}`); salir(78); };
  const iv = opc.intervalos ?? { liviano: INTERVALO_LIVIANO_MS, completo: INTERVALO_COMPLETO_MS };
  let ocupado = false;
  const ciclo = (completa: boolean) => async () => { if (ocupado) return; ocupado = true; try { const f = await verificar(completa); if (f.length) invalidar(f); } finally { ocupado = false; } };
  temporizadores = [setInterval(ciclo(false), iv.liviano), setInterval(ciclo(true), iv.completo)];
  temporizadores.forEach((t) => t.unref());
  return { ok: true };
}
export { homologacionActiva };
