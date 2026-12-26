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
import { huellaEsquema } from "../../../scripts/hostinger/huella-esquema.mjs";

type Consulta = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
export type ResultadoPerfil = { ok: true } | { ok: false; fallas: string[] };

export const PRIVILEGIOS_HOM = Object.freeze(["SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP", "INDEX", "REFERENCES", "TRIGGER", "EXECUTE", "CREATE ROUTINE", "ALTER ROUTINE", "LOCK TABLES", "CREATE TEMPORARY TABLES"]);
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
  if (!HOM.hostsApp.includes((env.DB_HOST ?? "").trim())) f.push("DB_HOST debe ser local");
  if (env.MIL06_ESTADOS_LAB !== "si") f.push("MIL06_ESTADOS_LAB debe ser si");
  if (env.FEL_ANULACION_SIMULADA !== "LABORATORIO") f.push("FEL debe ser exclusivamente simulado (FEL_ANULACION_SIMULADA=LABORATORIO)");
  const prohibidas = Object.keys(env).filter((k) => (env[k] ?? "") !== "" && PREFIJOS_PROHIBIDOS.some((r) => r.test(k)));
  if (prohibidas.length) f.push(`variables de servicios externos presentes: ${prohibidas.join(", ")}`);
  return f;
}

/** Comprobaciones contra la base (usa la conexión del propio usuario `hom_app`). */
export async function evaluarBase(consulta: Consulta, env: NodeJS.ProcessEnv, artefacto: string, completa: boolean): Promise<string[]> {
  const f: string[] = [];
  const [i] = await consulta("SELECT DATABASE() db, CURRENT_USER() u, VERSION() v, @@port p, @@bind_address b, @@datadir d, @@hostname h");
  const usuarioHost = String(i.u).split("@");
  if (i.db !== HOM.db) f.push(`base conectada ${String(i.db)}`);
  if (usuarioHost[0] !== HOM.usuario || !HOM.hostsApp.includes(usuarioHost.slice(1).join("@"))) f.push(`cuenta ${String(i.u)}`);
  if (!String(i.v).startsWith(`${HOM.versionMariaDb}-MariaDB`)) f.push(`versión ${String(i.v)} (se exige ${HOM.versionMariaDb})`);
  if (!["127.0.0.1", "::1", "localhost"].includes(String(i.b))) f.push(`MariaDB escucha en ${String(i.b)} (se exige loopback)`);
  let marca: Record<string, unknown> | undefined;
  try { [marca] = await consulta(`SELECT perfil, token_sha256, artefacto_sha256, sintetico, version_servidor, puerto, datadir, hostname, huella_esquema FROM ${HOM.tablaMarca} WHERE id=1`); } catch { /* ausente */ }
  if (!marca) return [...f, "marca persistida de procedencia sintética ausente"];
  if (marca.perfil !== HOM.perfil || Number(marca.sintetico) !== 1) f.push("la marca no declara procedencia sintética del perfil");
  if (!iguales(String(marca.token_sha256), sha(env.HOM_TOKEN ?? ""))) f.push("el token no corresponde a la marca de la base");
  if (!iguales(String(marca.artefacto_sha256), sha(artefacto))) f.push("el artefacto no corresponde a la marca de la base");
  if (Number(marca.puerto) !== Number(i.p) || String(marca.datadir) !== String(i.d) || String(marca.hostname) !== String(i.h) || !String(marca.version_servidor).startsWith(HOM.versionMariaDb)) f.push("la identidad del servidor no coincide con la sellada (base restaurada en otro servidor)");
  const bases = (await consulta("SHOW DATABASES")).map((r) => String(Object.values(r)[0])).filter((d) => d !== "information_schema");
  if (bases.length !== 1 || bases[0] !== HOM.db) f.push(`la cuenta ve otras bases: ${bases.join(", ")}`);
  const lee = await consulta("SELECT 1 FROM mysql.global_priv LIMIT 1").then(() => true, () => false);
  if (lee) f.push("la cuenta puede leer mysql.*");
  for (const fila of await consulta("SHOW GRANTS FOR CURRENT_USER()")) {
    const l = String(Object.values(fila)[0]); const m = /^GRANT ([\s\S]+?) ON ([\s\S]+?) TO /.exec(l);
    if (!m) { f.push("concesión no reconocida"); continue; }
    const privs = m[1].split(",").map((x) => x.trim().toUpperCase()), solo = privs.length === 1 && privs[0] === "USAGE";
    if (m[2] === "*.*") { if (!solo) f.push(`permisos globales (${m[1]})`); } else if (m[2] !== patron(HOM.db)) f.push(`permisos sobre ${m[2]}`);
    else if (privs.some((p) => !PRIVILEGIOS_HOM.includes(p))) f.push("privilegios no autorizados");
    if (/WITH GRANT OPTION/i.test(l)) f.push("GRANT OPTION");
  }
  const [lab] = await consulta("SELECT COUNT(*) n FROM cont_motor_laboratorio");
  if (Number(lab?.n) < 1) f.push("falta la marca de laboratorio del motor contable");
  if (completa) {
    const h = await huellaEsquema(async (s: string, p?: unknown[]) => consulta(s, p ?? []), HOM.db);
    if (!iguales(h.huella, String(marca.huella_esquema))) f.push("el esquema (tablas/columnas/triggers) difiere del sellado");
  }
  return f;
}

let temporizador: NodeJS.Timeout | null = null;
/** Arranque (llamado por `instrumentation.ts`). Artefacto productivo ⇒ no hace nada. Artefacto de homologación ⇒ verifica o TERMINA el proceso. */
export async function iniciarPerfilHomologacion(consulta: Consulta, opc: { env?: NodeJS.ProcessEnv; salir?: (codigo: number) => never; log?: (m: string) => void } = {}): Promise<ResultadoPerfil> {
  const env = opc.env ?? process.env, log = opc.log ?? ((m: string) => console.log(m));
  const salir = opc.salir ?? ((c: number) => process.exit(c));
  const artefacto = ARTEFACTO_HOMOLOGACION;
  if (artefacto === null) return { ok: false, fallas: ["artefacto productivo: perfil inexistente"] };
  const verificar = async (completa: boolean): Promise<string[]> => {
    const f = evaluarEntorno(env, artefacto);
    if (f.length) return f;
    try { return await evaluarBase(consulta, env, artefacto, completa); } catch (e) { return [`error de verificación: ${(e as Error).message}`]; }
  };
  const fallas = await verificar(true);
  if (fallas.length) { desactivarHomologacion(); log(`[homologacion] PERFIL RECHAZADO (fail-closed): ${fallas.join(" | ")}`); salir(78); return { ok: false, fallas }; }
  activarHomologacion(); log("[homologacion] perfil homologacion-servidor VERIFICADO (MariaDB 11.8.9, hom_sintetico, marca sintética, esquema sellado).");
  temporizador = setInterval(async () => {
    const f = await verificar(false);   // la huella de esquema completa se comprueba al arrancar (el esquema no cambia en ejecución)
    if (f.length) { desactivarHomologacion(); log(`[homologacion] PERFIL INVALIDADO en ejecución: ${f.join(" | ")}`); salir(78); }
  }, 60_000); temporizador.unref();
  return { ok: true };
}
export { homologacionActiva };
