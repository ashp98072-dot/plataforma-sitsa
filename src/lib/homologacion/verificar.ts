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
import { createHash, createPublicKey, timingSafeEqual, verify as verificarFirma } from "node:crypto";
import { ARTEFACTO_HOMOLOGACION } from "./artefacto";
import { HOM, activarHomologacion, desactivarHomologacion, homologacionActiva } from "./estado";
import { evaluarConcesiones } from "../../../scripts/hostinger/verificador-nucleo.mjs";

type Consulta = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
export type ResultadoPerfil = { ok: true } | { ok: false; fallas: string[] };

/** Privilegios de INSTALACIÓN de `hom_app` (solo mientras se instala y siembra). */
export const PRIVILEGIOS_INSTALACION = Object.freeze(["SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP", "INDEX", "REFERENCES", "TRIGGER", "EXECUTE", "CREATE ROUTINE", "ALTER ROUTINE", "LOCK TABLES", "CREATE TEMPORARY TABLES"]);
/** Privilegios de EJECUCIÓN de `hom_app` sobre `hom_sintetico` (tras `endurecer`): sin DROP, TRIGGER ni rutinas. Se conservan CREATE/ALTER/INDEX/REFERENCES porque la aplicación ejecuta DDL idempotente propio (`ensureColumn`, `CREATE TABLE IF NOT EXISTS`). */
export const PRIVILEGIOS_EJECUCION = Object.freeze(["SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "INDEX", "REFERENCES", "EXECUTE", "LOCK TABLES", "CREATE TEMPORARY TABLES"]);
/** Variables que indicarían correo, certificación u otras operaciones externas reales: su sola presencia impide el perfil. */
const PREFIJOS_PROHIBIDOS = [/^SMTP_/i, /^MAIL_/i, /^SENDGRID/i, /^MAILGUN/i, /^POSTMARK/i, /^SES_/i, /^INFILE_/i, /^FEL_(?!ANULACION_SIMULADA$)/i, /^SAT_/i, /^WHATSAPP_/i, /^TWILIO/i, /^AWS_/i, /^PRICESMART_/i];
const RE_ID = /^hom-[a-f0-9]{64}$/, RE_TOKEN = /^[a-f0-9]{64}$/;
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const iguales = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const patron = (db: string) => `\`${db.replace(/[\\_%]/g, (m) => "\\" + m)}\`.*`;

function clavePublicaValida(b64: string | undefined): boolean {
  try { const k = createPublicKey({ key: Buffer.from(b64 ?? "", "base64"), format: "der", type: "spki" }); return k.asymmetricKeyType === "ed25519"; } catch { return false; }
}

/** Edad máxima admitida del latido del servicio verificador (el servicio publica cada 120 s por defecto). Más antiguo ⇒ el verificador no está vigilando ⇒ el perfil se invalida. */
export const EDAD_MAXIMA_LATIDO_S = 420;
/**
 * HOSTINGER-03B — Pura: valida el LATIDO firmado del servicio verificador independiente. El web no consulta el catálogo con ninguna cuenta privilegiada:
 * confía solo en una firma Ed25519 que únicamente el servicio verificador puede producir, ligada al artefacto y a la huella sellada en la marca.
 */
export function evaluarLatido(texto: string | null, clavePublicaB64: string | undefined, artefacto: string, huellaSellada: string, ahoraS: number = Math.floor(Date.now() / 1000)): string[] {
  if (texto === null) return ["latido del servicio verificador ausente (¿el servicio verificador está detenido?)"];
  let l: { v?: number; artefacto_sha256?: string; huella?: string; ts?: number; ok?: boolean; fallas?: string[]; firma?: string };
  try { l = JSON.parse(texto); } catch { return ["latido del servicio verificador ilegible"]; }
  if (l.v !== 1 || typeof l.artefacto_sha256 !== "string" || typeof l.huella !== "string" || typeof l.ts !== "number" || typeof l.ok !== "boolean" || typeof l.firma !== "string") return ["latido del servicio verificador con formato inválido"];
  try {
    const clave = createPublicKey({ key: Buffer.from(clavePublicaB64 ?? "", "base64"), format: "der", type: "spki" });
    if (!verificarFirma(null, Buffer.from(`v1|${l.artefacto_sha256}|${l.huella}|${l.ts}|${l.ok ? 1 : 0}`), clave, Buffer.from(l.firma, "base64"))) return ["la firma del latido del servicio verificador no es válida"];
  } catch { return ["la firma del latido del servicio verificador no es válida"]; }
  const f: string[] = [];
  if (!l.ok) f.push(`el servicio verificador reporta alteración del catálogo${Array.isArray(l.fallas) ? `: ${l.fallas.slice(0, 5).join(" | ")}` : ""}`);   // `fallas` es informativo (no firmado): la decisión la da `ok`, que sí está firmado
  if (l.artefacto_sha256 !== sha(artefacto)) f.push("el latido corresponde a otro artefacto");
  if (l.huella !== huellaSellada) f.push("el latido corresponde a otra huella de esquema que la sellada en la marca");
  if (l.ts > ahoraS + 30) f.push("el latido está fechado en el futuro");
  else if (ahoraS - l.ts > EDAD_MAXIMA_LATIDO_S) f.push(`el latido del servicio verificador está vencido (${ahoraS - l.ts} s)`);
  return f;
}

/** Comprobaciones SOLO de entorno (puras, sin base de datos). */
/** Ruta ABSOLUTA nativa: POSIX (`/run/…`) o Windows con letra de unidad (`D:\\hom\\latido.json` o `D:/hom/latido.json`). Rechaza relativas, `D:latido.json` (relativa a la unidad), UNC y NUL. */
export function rutaAbsoluta(ruta: string): boolean {
  if (ruta.includes("\0")) return false;
  return /^\/(?!\/)[^\0]+$/.test(ruta) || /^[A-Za-z]:[\\/][^\0]+$/.test(ruta);
}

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
  // HOSTINGER-03B: el proceso web NO conoce ninguna credencial de la cuenta verificadora (vive solo en el servicio verificador). Solo trae la clave PÚBLICA para validar su latido.
  const verif = Object.keys(env).filter((k) => (env[k] ?? "") !== "" && /^HOM_VERIF_(?!CLAVE_PUBLICA$)/.test(k));
  if (verif.length) f.push(`el proceso web no debe recibir credenciales de la cuenta verificadora (${verif.join(", ")})`);
  if (!clavePublicaValida(env.HOM_VERIF_CLAVE_PUBLICA)) f.push("HOM_VERIF_CLAVE_PUBLICA ausente o inválida (clave pública Ed25519 del servicio verificador)");
  if (!rutaAbsoluta(env.HOM_LATIDO_RUTA ?? "")) f.push("HOM_LATIDO_RUTA debe ser una ruta absoluta al latido del servicio verificador");
  if (!HOM.hostsApp.includes((env.DB_HOST ?? "").trim())) f.push("DB_HOST debe ser local");
  if (env.MIL06_ESTADOS_LAB !== "si") f.push("MIL06_ESTADOS_LAB debe ser si");
  if (env.FEL_ANULACION_SIMULADA !== "LABORATORIO") f.push("FEL debe ser exclusivamente simulado (FEL_ANULACION_SIMULADA=LABORATORIO)");
  const prohibidas = Object.keys(env).filter((k) => (env[k] ?? "") !== "" && PREFIJOS_PROHIBIDOS.some((r) => r.test(k)));
  if (prohibidas.length) f.push(`variables de servicios externos presentes: ${prohibidas.join(", ")}`);
  return f;
}

/** Lee el latido publicado por el servicio verificador (o null si no existe). */
export type LeerLatido = () => Promise<string | null>;
type Alcance = { permitidos: readonly string[]; exactos?: boolean };

export const ALCANCE_APP = { [patron(HOM.db)]: { permitidos: PRIVILEGIOS_EJECUCION }, [patron(HOM.dbControl)]: { permitidos: ["SELECT"], exactos: true } } as Record<string, Alcance>;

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

export const INTERVALO_VERIFICACION_MS = 60_000;
let temporizadores: NodeJS.Timeout[] = [];
export function detenerVerificacionPeriodica(): void { temporizadores.forEach(clearInterval); temporizadores = []; }
/**
 * Arranque (llamado por `instrumentation.ts`). Artefacto productivo ⇒ no hace nada. Artefacto de homologación ⇒ verifica o TERMINA el proceso.
 * Cada minuto revalida: entorno (sin credenciales de la verificadora), identidad, marca, permisos EXACTOS de `hom_app` y el LATIDO FIRMADO del servicio verificador
 * independiente (huella completa del esquema, triggers y manifiesto sellado). Sin latido vigente y válido el perfil se invalida (fail-closed).
 */
export async function iniciarPerfilHomologacion(consulta: Consulta, leerLatido: LeerLatido, opc: { env?: NodeJS.ProcessEnv; salir?: (codigo: number) => never; log?: (m: string) => void; intervalo?: number; ahora?: () => number } = {}): Promise<ResultadoPerfil> {
  const env = opc.env ?? process.env, log = opc.log ?? ((m: string) => console.log(m));
  const salir = opc.salir ?? ((c: number) => process.exit(c));
  const artefacto = ARTEFACTO_HOMOLOGACION;
  if (artefacto === null) return { ok: false, fallas: ["artefacto productivo: perfil inexistente"] };
  const verificar = async (): Promise<string[]> => {
    const f = evaluarEntorno(env, artefacto);
    if (f.length) return f;
    try {
      const { fallas, huellaSellada } = await evaluarBase(consulta, env, artefacto);
      if (huellaSellada === null) return fallas;
      return [...fallas, ...evaluarLatido(await leerLatido(), env.HOM_VERIF_CLAVE_PUBLICA, artefacto, huellaSellada, opc.ahora?.())];
    } catch (e) { return [`error de verificación: ${(e as Error).message}`]; }
  };
  const fallas = await verificar();
  if (fallas.length) { desactivarHomologacion(); log(`[homologacion] PERFIL RECHAZADO (fail-closed): ${fallas.join(" | ")}`); salir(78); return { ok: false, fallas }; }
  activarHomologacion(); log("[homologacion] perfil homologacion-servidor VERIFICADO (MariaDB 11.8.9, hom_sintetico, marca sintética, permisos exactos, latido firmado del servicio verificador).");
  const invalidar = (f: string[]) => { desactivarHomologacion(); detenerVerificacionPeriodica(); log(`[homologacion] PERFIL INVALIDADO en ejecución: ${f.join(" | ")}`); salir(78); };
  let ocupado = false;
  const ciclo = async () => { if (ocupado) return; ocupado = true; try { const f = await verificar(); if (f.length) invalidar(f); } finally { ocupado = false; } };
  temporizadores = [setInterval(ciclo, opc.intervalo ?? INTERVALO_VERIFICACION_MS)];
  temporizadores.forEach((t) => t.unref());
  return { ok: true };
}
export { homologacionActiva };
