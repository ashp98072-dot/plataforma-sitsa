// MIL-ACEL-HOSTINGER-02 — Pruebas (sin base de datos) del perfil «homologacion-servidor»: artefacto, entorno, identidad, marca, esquema, fail-closed, salida externa.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import net from "node:net";
import { evaluarEntorno, rutaAbsoluta, evaluarBase, evaluarLatido, EDAD_MAXIMA_LATIDO_S, iniciarPerfilHomologacion, ALCANCE_APP, PRIVILEGIOS_INSTALACION, PRIVILEGIOS_EJECUCION } from "./verificar";
import { evaluarCatalogo, evaluarConcesiones, ALCANCE_VERIF, PRIVILEGIOS_VERIFICADOR, COLUMNAS_MARCA, COLUMNAS_MANIFIESTO, TRIGGERS_MARCA } from "../../../scripts/hostinger/verificador-nucleo.mjs";
import { generarClaves, firmarLatido } from "../../../scripts/hostinger/verificador-hom.mjs";
import { ARTEFACTO_HOMOLOGACION } from "./artefacto";
import { activarHomologacion, desactivarHomologacion, homologacionActiva, produccionReal } from "./estado";
import { modoLaboratorioSintetico } from "@/lib/contabilidad/reportes/modo-laboratorio";
import { destinoDeConexion, instalarBloqueoSalidaExterna } from "./salida-externa";
import { inventarioEsquema, huellaDeInventario, compararInventario } from "../../../scripts/hostinger/huella-esquema.mjs";

const ID = "hom-" + "a".repeat(64), TOKEN = "b".repeat(64), sha = (t: string) => createHash("sha256").update(t).digest("hex");
const CLAVES = generarClaves(), AHORA = 1_800_000_000;
const ENV: NodeJS.ProcessEnv = { NODE_ENV: "production", HOM_ARTEFACTO_ID: ID, HOM_TOKEN: TOKEN, HOM_VERIF_CLAVE_PUBLICA: CLAVES.publica, HOM_LATIDO_RUTA: "/run/hom-verificador/latido.json", DB_PASSWORD: "d".repeat(24), MIL_LAB_PERFIL: "homologacion-servidor", DB_NAME: "hom_sintetico", DB_USER: "hom_app", DB_HOST: "127.0.0.1", MIL06_ESTADOS_LAB: "si", FEL_ANULACION_SIMULADA: "LABORATORIO", PATH: "/bin" };
const conEnv = (o: Record<string, string | undefined>) => ({ ...ENV, ...o }) as NodeJS.ProcessEnv;

afterEach(() => { desactivarHomologacion(); vi.unstubAllEnvs(); });

describe("artefacto: el perfil no existe en un paquete productivo", () => {
  it("el código versionado trae artefacto null", () => { expect(ARTEFACTO_HOMOLOGACION).toBeNull(); });
  it("con artefacto null, ni todas las variables correctas ni una base perfecta activan el perfil", async () => {
    const r = await iniciarPerfilHomologacion(async () => { throw new Error("no debe consultarse la base"); }, (async () => { throw new Error("no debe usarse la verificadora"); }) as never, { env: ENV, salir: (() => { throw new Error("no debe terminar un paquete productivo"); }) as never, log: () => null });
    expect(r.ok).toBe(false); expect(homologacionActiva()).toBe(false);
    expect(evaluarEntorno(ENV, null)[0]).toMatch(/no es de homologación/);
  });
  it("sin latch, las guardas de laboratorio se comportan como siempre en producción", () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("MIL06_ESTADOS_LAB", "si"); vi.stubEnv("MIL_LAB_PERFIL", "homologacion-servidor");
    expect(modoLaboratorioSintetico()).toBe(false); expect(produccionReal()).toBe(true);
  });
  it("solo con el latch verificado se abre el modo de laboratorio, y el desarrollo no cambia", () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("MIL06_ESTADOS_LAB", "si");
    activarHomologacion(); expect(modoLaboratorioSintetico()).toBe(true); expect(produccionReal()).toBe(false);
    desactivarHomologacion(); vi.stubEnv("NODE_ENV", "development"); expect(modoLaboratorioSintetico()).toBe(true);
    vi.stubEnv("MIL06_ESTADOS_LAB", "no"); expect(modoLaboratorioSintetico()).toBe(false);
  });
});

describe("entorno", () => {
  it("el entorno correcto no tiene fallas", () => { expect(evaluarEntorno(ENV, ID)).toEqual([]); });
  it.each([
    ["NODE_ENV distinto de production", { NODE_ENV: "development" }, /NODE_ENV/],
    ["artefacto distinto", { HOM_ARTEFACTO_ID: "hom-" + "c".repeat(64) }, /HOM_ARTEFACTO_ID/],
    ["sin token", { HOM_TOKEN: undefined }, /HOM_TOKEN/],
    ["token corto", { HOM_TOKEN: "abc" }, /HOM_TOKEN/],
    ["otro perfil", { MIL_LAB_PERFIL: "ci-desechable" }, /MIL_LAB_PERFIL/],
    ["declaración mezclada con Codex", { MIL06_PERFIL_LAB: "github-actions-linux" }, /otro perfil/],
    ["otra base", { DB_NAME: "produccion" }, /DB_NAME/],
    ["otro usuario", { DB_USER: "root" }, /DB_USER/],
    ["host remoto", { DB_HOST: "10.0.0.5" }, /DB_HOST/],
    ["FEL no simulado", { FEL_ANULACION_SIMULADA: undefined }, /exclusivamente simulado/],
    ["credenciales de correo", { SMTP_HOST: "smtp.real.com" }, /servicios externos/],
    ["credenciales de certificador", { FEL_USUARIO: "x" }, /servicios externos/],
    ["INFILE", { INFILE_TOKEN: "x" }, /servicios externos/],
    ["el web recibe el usuario de la verificadora", { HOM_VERIF_USER: "hom_verif" }, /no debe recibir credenciales de la cuenta verificadora \(HOM_VERIF_USER\)/],
    ["el web recibe la contraseña de la verificadora", { HOM_VERIF_PASSWORD: "v".repeat(24) }, /no debe recibir credenciales de la cuenta verificadora \(HOM_VERIF_PASSWORD\)/],
    ["el web recibe la clave PRIVADA del latido", { HOM_VERIF_CLAVE_PRIVADA: "k".repeat(40) }, /HOM_VERIF_CLAVE_PRIVADA/],
    ["el web recibe cualquier otra variable HOM_VERIF_*", { HOM_VERIF_OTRA: "x" }, /HOM_VERIF_OTRA/],
    ["sin clave pública del verificador", { HOM_VERIF_CLAVE_PUBLICA: undefined }, /HOM_VERIF_CLAVE_PUBLICA/],
    ["clave pública que no es Ed25519 válida", { HOM_VERIF_CLAVE_PUBLICA: "AAAA" }, /HOM_VERIF_CLAVE_PUBLICA/],
    ["sin ruta del latido", { HOM_LATIDO_RUTA: undefined }, /HOM_LATIDO_RUTA/],
    ["ruta del latido relativa", { HOM_LATIDO_RUTA: "latido.json" }, /HOM_LATIDO_RUTA/],
    ["ruta del latido relativa a la unidad de Windows", { HOM_LATIDO_RUTA: "D:latido.json" }, /HOM_LATIDO_RUTA/],
    ["ruta del latido UNC", { HOM_LATIDO_RUTA: "\\\\servidor\\comparte\\latido.json" }, /HOM_LATIDO_RUTA/],
    ["ruta del latido con doble barra inicial", { HOM_LATIDO_RUTA: "//servidor/latido.json" }, /HOM_LATIDO_RUTA/],
    ["laboratorio apagado", { MIL06_ESTADOS_LAB: "no" }, /MIL06_ESTADOS_LAB/],
  ])("rechaza: %s", (_n, cambio, re) => { expect(evaluarEntorno(conEnv(cambio as never), ID).join("|")).toMatch(re as RegExp); });
  it("un artefacto con formato inválido se rechaza", () => { expect(evaluarEntorno(ENV, "hom-corto").join()).toMatch(/inválido/); });
});

const G_APP = ["GRANT USAGE ON *.* TO `hom_app`@`127.0.0.1`", `GRANT ${PRIVILEGIOS_EJECUCION.join(", ")} ON \`hom\\_sintetico\`.* TO \`hom_app\`@\`127.0.0.1\``, "GRANT SELECT ON `hom\\_control`.* TO `hom_app`@`127.0.0.1`"];
const G_VERIF = ["GRANT USAGE ON *.* TO `hom_verif`@`127.0.0.1`", `GRANT ${PRIVILEGIOS_VERIFICADOR.join(", ")} ON \`hom\\_sintetico\`.* TO \`hom_verif\`@\`127.0.0.1\``, "GRANT SELECT, TRIGGER ON `hom\\_control`.* TO `hom_verif`@`127.0.0.1`"];
const HUELLA = "h".repeat(64);

/** Base simulada de la cuenta de EJECUCIÓN. `mod` altera un aspecto para cada caso negativo. */
function baseFalsa(mod: { ident?: Record<string, unknown>; marca?: Record<string, unknown> | null; bases?: string[]; grants?: string[]; lee?: boolean; lab?: number } = {}) {
  const ident = { db: "hom_sintetico", u: "hom_app@127.0.0.1", v: "11.8.9-MariaDB-ubu2404", p: 3306, b: "127.0.0.1", d: "/var/lib/mysql/", h: "srv1", ...mod.ident };
  const marca = mod.marca === null ? undefined : { perfil: "homologacion-servidor", token_sha256: sha(TOKEN), artefacto_sha256: sha(ID), sintetico: 1, version_servidor: "11.8.9-MariaDB-ubu2404", puerto: 3306, datadir: "/var/lib/mysql/", hostname: "srv1", huella_esquema: HUELLA, ...mod.marca };
  const grants = mod.grants ?? G_APP;
  return async (sql: string, ..._resto: unknown[]) => { void _resto;
    if (/SELECT DATABASE\(\)/.test(sql)) return [ident];
    if (/FROM hom_control\.hom_perfil_origen/.test(sql)) return marca ? [marca] : (() => { throw new Error("no existe"); })();
    if (/SHOW DATABASES/.test(sql)) return (mod.bases ?? ["information_schema", "hom_control", "hom_sintetico"]).map((d) => ({ Database: d }));
    if (/mysql\.global_priv/.test(sql)) { if (mod.lee) return [{ "1": 1 }]; throw new Error("denegado"); }
    if (/SHOW GRANTS/.test(sql)) return grants.map((g) => ({ g }));
    if (/cont_motor_laboratorio/.test(sql)) return [{ n: mod.lab ?? 1 }];
    return [];
  };
}
describe("base: identidad, marca (en la base de control) y cuenta de ejecución (fail-closed)", () => {
  it("una base correcta no tiene fallas y devuelve la huella sellada", async () => { expect(await evaluarBase(baseFalsa(), ENV, ID)).toEqual({ fallas: [], huellaSellada: HUELLA }); });
  it.each([
    ["otra base conectada", { ident: { db: "produccion" } }, /base conectada/],
    ["otra cuenta", { ident: { u: "root@localhost" } }, /cuenta/],
    ["cuenta desde host remoto", { ident: { u: "hom_app@%" } }, /cuenta/],
    ["otra versión", { ident: { v: "10.11.9-MariaDB" } }, /versión/],
    ["MariaDB 11.8.8", { ident: { v: "11.8.8-MariaDB" } }, /versión/],
    ["escucha en todas las interfaces", { ident: { b: "0.0.0.0" } }, /loopback/],
    ["sin marca persistida", { marca: null }, /marca persistida/],
    ["marca no sintética", { marca: { sintetico: 0 } }, /procedencia sintética/],
    ["token distinto", { marca: { token_sha256: sha("otro") } }, /token/],
    ["artefacto distinto", { marca: { artefacto_sha256: sha("otro") } }, /artefacto/],
    ["otro servidor (puerto)", { marca: { puerto: 3307 } }, /identidad del servidor/],
    ["otro servidor (hostname)", { marca: { hostname: "otro" } }, /identidad del servidor/],
    ["ve otras bases", { bases: ["information_schema", "hom_control", "hom_sintetico", "produccion"] }, /bases no previstas/],
    ["no ve la base de control", { bases: ["information_schema", "hom_sintetico"] }, /bases no previstas/],
    ["lee mysql.*", { lee: true }, /mysql/],
    ["permisos globales", { grants: ["GRANT ALL PRIVILEGES ON *.* TO `hom_app`@`127.0.0.1`", ...G_APP.slice(1)] }, /globales/],
    ["permisos sobre otra base", { grants: [...G_APP, "GRANT SELECT ON `produccion`.* TO `hom_app`@`127.0.0.1`"] }, /permisos sobre/],
    ["comodín sin escapar", { grants: [G_APP[0], "GRANT SELECT ON `hom_sintetico`.* TO `hom_app`@`127.0.0.1`", G_APP[2]] }, /permisos sobre/],
    ["GRANT OPTION", { grants: [...G_APP, "GRANT SELECT ON `hom\\_sintetico`.* TO `hom_app`@`127.0.0.1` WITH GRANT OPTION"] }, /GRANT OPTION/],
    ["privilegio FILE", { grants: [G_APP[0], "GRANT FILE, SELECT ON `hom\\_sintetico`.* TO `hom_app`@`127.0.0.1`", G_APP[2]] }, /no autorizados/],
    ["DROP sin retirar tras el endurecimiento", { grants: [G_APP[0], "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, INDEX ON `hom\\_sintetico`.* TO `hom_app`@`127.0.0.1`", G_APP[2]] }, /DROP/],
    ["TRIGGER sin retirar", { grants: [G_APP[0], "GRANT SELECT, TRIGGER ON `hom\\_sintetico`.* TO `hom_app`@`127.0.0.1`", G_APP[2]] }, /TRIGGER/],
    ["escritura sobre la base de control", { grants: [...G_APP.slice(0, 2), "GRANT SELECT, INSERT, UPDATE, DELETE ON `hom\\_control`.* TO `hom_app`@`127.0.0.1`"] }, /no autorizados sobre `hom\\_control`/],
    ["sin acceso a la base de control", { grants: G_APP.slice(0, 2) }, /sin concesión/],
    ["sin marca del motor de laboratorio", { lab: 0 }, /motor contable/],
  ])("rechaza: %s", async (_n, mod, re) => { expect((await evaluarBase(baseFalsa(mod as never), ENV, ID)).fallas.join("|")).toMatch(re as RegExp); });
});

describe("separación de permisos de instalación y de ejecución", () => {
  it("la ejecución es la instalación menos DROP, TRIGGER y rutinas", () => {
    const retirados = PRIVILEGIOS_INSTALACION.filter((p) => !PRIVILEGIOS_EJECUCION.includes(p));
    expect([...retirados].sort()).toEqual(["ALTER ROUTINE", "CREATE ROUTINE", "DROP", "TRIGGER"]);
  });
  it("la cuenta de ejecución solo tiene SELECT sobre la base de control y la verificadora no escribe datos", () => {
    expect(ALCANCE_APP["`hom\\_control`.*"].permitidos).toEqual(["SELECT"]);
    expect(PRIVILEGIOS_VERIFICADOR.some((p) => ["INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE"].includes(p))).toBe(false);
    expect(ALCANCE_VERIF["`hom\\_sintetico`.*"].exactos).toBe(true);
  });
  it("evaluarConcesiones exige exactitud en la verificadora", () => {
    expect(evaluarConcesiones(G_VERIF, ALCANCE_VERIF, "v")).toEqual([]);
    expect(evaluarConcesiones([G_VERIF[0], G_VERIF[1].replace(", SHOW VIEW", ""), G_VERIF[2]], ALCANCE_VERIF, "v").join()).toMatch(/faltan privilegios/);
    expect(evaluarConcesiones([G_VERIF[0], G_VERIF[1].replace("SELECT,", "SELECT, DELETE,"), G_VERIF[2]], ALCANCE_VERIF, "v").join()).toMatch(/DELETE/);
  });
});

type Inv = { cat: string; obj: string; firma: string };
const ESQ = { tablas: [{ t: "a", ty: "BASE TABLE", e: "InnoDB", c: "c" }, { t: "b", ty: "BASE TABLE", e: "InnoDB", c: "c" }], columnas: [{ t: "a", c: "id", ty: "int", n: "NO", d: "∅", e: "", co: "", g: "" }], triggers: [{ t: "tg1", o: "a", ev: "INSERT", ti: "BEFORE", ori: "ROW", st: "SET NEW.x=1" }], rutinas: [] as unknown[] };
/** Esquema de la base de datos simulado (hom_sintetico) para el inventario. */
const esquemaFalso = (extra: Partial<typeof ESQ> = {}) => async (sql: string, p?: unknown[]) => {
  if (p?.[0] !== "hom_sintetico") return [];
  const e = { ...ESQ, ...extra };
  if (/information_schema\.TABLES/.test(sql)) return e.tablas; if (/information_schema\.COLUMNS/.test(sql)) return e.columnas;
  if (/information_schema\.TRIGGERS/.test(sql)) return e.triggers; if (/information_schema\.ROUTINES/.test(sql)) return e.rutinas;
  return [];
};
const sellarFalso = async () => { const inv = (await inventarioEsquema(esquemaFalso(), "hom_sintetico")) as Inv[]; return { inv, huella: huellaDeInventario(inv) as string }; };

/** Catálogo simulado de la cuenta VERIFICADORA. */
function catalogoFalso(mod: { grants?: string[]; tablas?: string[]; cols?: Record<string, string[]>; triggers?: Array<{ n: string; ti: string; ev: string; st: string }>; u?: string; manifiesto?: Inv[]; esquema?: Partial<typeof ESQ> } = {}, inv: Inv[] = []) {
  const trg = mod.triggers ?? [...TRIGGERS_MARCA].sort().map((n) => ({ n, ti: "BEFORE", ev: "X", st: "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='inmutable'" }));
  const hijo = esquemaFalso(mod.esquema);
  return (async (sql: string, p?: unknown[]) => {
    const ctl = p?.[0] === "hom_control";
    if (/CURRENT_USER\(\) u/.test(sql) && !/GRANTS/.test(sql)) return [{ u: mod.u ?? "hom_verif@127.0.0.1" }];
    if (/SHOW GRANTS/.test(sql)) return (mod.grants ?? G_VERIF).map((g) => ({ g }));
    if (ctl && /FROM information_schema\.TABLES WHERE TABLE_SCHEMA=\? ORDER BY TABLE_NAME/.test(sql)) return (mod.tablas ?? ["hom_esquema_sellado", "hom_perfil_origen"]).map((t) => ({ t }));
    if (ctl && /COLUMN_NAME c FROM information_schema\.COLUMNS/.test(sql)) return ((mod.cols ?? {})[String(p?.[1])] ?? (p?.[1] === "hom_perfil_origen" ? [...COLUMNAS_MARCA] : [...COLUMNAS_MANIFIESTO])).map((c) => ({ c }));
    if (ctl && /FROM information_schema\.TRIGGERS WHERE TRIGGER_SCHEMA=\? ORDER BY TRIGGER_NAME/.test(sql)) return trg;
    if (/FROM hom_control\.hom_esquema_sellado/.test(sql)) return mod.manifiesto ?? inv;
    return hijo(sql, p);
  }) as never;
}
describe("catálogo completo (cuenta verificadora): marca, manifiesto, triggers de protección y esquema", () => {
  it("un catálogo íntegro no tiene fallas", async () => { const { inv, huella } = await sellarFalso(); expect(await evaluarCatalogo(catalogoFalso({}, inv), huella)).toEqual([]); });
  it("una marca con otra huella (manifiesto sustituido o marca alterada) se rechaza", async () => { const { inv } = await sellarFalso(); expect((await evaluarCatalogo(catalogoFalso({}, inv), "0".repeat(64))).join()).toMatch(/manifiesto sellado no corresponde/); });
  it("un manifiesto manipulado (firma cambiada) no coincide con la marca", async () => { const { inv, huella } = await sellarFalso(); const m = inv.map((x, i) => (i === 0 ? { ...x, firma: "z".repeat(24) } : x)); expect((await evaluarCatalogo(catalogoFalso({ manifiesto: m }, inv), huella)).join()).toMatch(/manifiesto sellado no corresponde/); });
  it.each([
    ["otra cuenta verificadora", { u: "root@localhost" }, /verificadora inesperada/],
    ["verificadora con escritura", { grants: [G_VERIF[0], G_VERIF[1].replace("SELECT,", "SELECT, DELETE,"), G_VERIF[2]] }, /DELETE/],
    ["tabla extra en la base de control", { tablas: ["hom_esquema_sellado", "hom_perfil_origen", "hom_falsa"] }, /no previstos/],
    ["marca sustituida (otra tabla)", { tablas: ["otra"] }, /no previstos/],
    ["columna de la marca eliminada", { cols: { hom_perfil_origen: COLUMNAS_MARCA.slice(1) as string[] } }, /estructura de hom_perfil_origen/],
    ["columna del manifiesto alterada", { cols: { hom_esquema_sellado: ["categoria", "objeto"] } }, /estructura de hom_esquema_sellado/],
    ["trigger de protección eliminado", { triggers: [{ n: "hom_perfil_origen_ni", ti: "BEFORE", ev: "INSERT", st: "SIGNAL SQLSTATE '45000'" }] }, /triggers de protección/],
    ["trigger de la marca neutralizado", { triggers: [...TRIGGERS_MARCA].sort().map((n, i) => ({ n, ti: "BEFORE", ev: "X", st: i === 4 ? "SET @a=1" : "SIGNAL SQLSTATE '45000'" })) }, /fue alterado/],
    ["trigger del manifiesto cambiado a AFTER", { triggers: [...TRIGGERS_MARCA].sort().map((n, i) => ({ n, ti: i === 1 ? "AFTER" : "BEFORE", ev: "X", st: "SIGNAL SQLSTATE '45000'" })) }, /fue alterado/],
  ])("rechaza: %s", async (_n, mod, re) => { const { inv, huella } = await sellarFalso(); expect((await evaluarCatalogo(catalogoFalso(mod as never, inv), huella)).join("|")).toMatch(re as RegExp); });
  it.each([
    ["trigger de negocio eliminado", { triggers: [] }, /triggers:falta ×1/],
    ["trigger de negocio reescrito", { triggers: [{ ...ESQ.triggers[0], st: "SET NEW.x=2" }] }, /triggers:alterado ×1/],
    ["trigger nuevo", { triggers: [...ESQ.triggers, { t: "tg2", o: "a", ev: "UPDATE", ti: "BEFORE", ori: "ROW", st: "SET @a=1" }] }, /triggers:nuevo ×1/],
    ["rutina nueva", { rutinas: [{ n: "p", ty: "PROCEDURE", df: "BEGIN SELECT 1; END", s: "DEFINER", r: "" }] }, /rutinas:nuevo ×1/],
    ["tabla sellada eliminada", { tablas: [ESQ.tablas[0]] }, /tablas:falta ×1/],
    ["columna sellada modificada", { columnas: [{ ...ESQ.columnas[0], ty: "bigint" }] }, /columnas:alterado ×1/],
    ["columna sellada eliminada", { columnas: [] }, /columnas:falta ×1/],
  ])("el esquema alterado se rechaza: %s", async (_n, esquema, re) => { const { inv, huella } = await sellarFalso(); expect((await evaluarCatalogo(catalogoFalso({ esquema: esquema as never }, inv), huella)).join("|")).toMatch(re as RegExp); });
  it("se toleran tablas y columnas NUEVAS (las crea la propia aplicación de forma perezosa), no triggers ni rutinas", async () => {
    const { inv, huella } = await sellarFalso();
    const nuevas = { tablas: [...ESQ.tablas, { t: "c", ty: "BASE TABLE", e: "InnoDB", c: "c" }], columnas: [...ESQ.columnas, { ...ESQ.columnas[0], c: "extra" }] };
    expect(await evaluarCatalogo(catalogoFalso({ esquema: nuevas }, inv), huella)).toEqual([]);
  });
  it("compararInventario y la huella son deterministas y sensibles al cuerpo del trigger", async () => {
    const a = await inventarioEsquema(esquemaFalso(), "hom_sintetico"), b = await inventarioEsquema(esquemaFalso({ triggers: [{ ...ESQ.triggers[0], st: "SET NEW.x=2" }] }), "hom_sintetico");
    expect(huellaDeInventario(a)).toBe(huellaDeInventario([...a].reverse())); expect(huellaDeInventario(a)).not.toBe(huellaDeInventario(b)); expect(compararInventario(a, a)).toEqual([]); expect(compararInventario(a, b).length).toBe(1);
  });
});

const latidoDe = (huella: string, mod: Record<string, unknown> = {}, claves = CLAVES, ts = AHORA) => JSON.stringify(firmarLatido({ artefacto_sha256: sha(ID), huella, ts, ok: true, fallas: [], ...mod } as never, claves.privada));

describe("latido firmado del servicio verificador (el web no consulta el catálogo con ninguna cuenta privilegiada)", () => {
  const H = "f".repeat(64), ev = (t: string | null, o: { clave?: string; art?: string; huella?: string; ahora?: number } = {}) => evaluarLatido(t, o.clave ?? CLAVES.publica, o.art ?? ID, o.huella ?? H, o.ahora ?? AHORA + 10);
  it("un latido vigente, firmado por el verificador y ligado al artefacto y a la huella sellada no tiene fallas", () => { expect(ev(latidoDe(H))).toEqual([]); });
  it("sin latido (servicio detenido o ruta inexistente) se rechaza", () => { expect(ev(null).join()).toMatch(/ausente/); });
  it.each([
    ["JSON ilegible", "{no", /ilegible/],
    ["formato incompleto", JSON.stringify({ v: 1, ok: true }), /formato inválido/],
    ["versión desconocida", latidoDe(H).replace('"v":1', '"v":2'), /formato inválido|firma/],
  ])("rechaza: %s", (_n, t, re) => { expect(ev(t as string).join()).toMatch(re as RegExp); });
  it("un latido firmado con OTRA clave (p. ej. fabricado por el proceso web) se rechaza", () => { expect(ev(latidoDe(H, {}, generarClaves())).join()).toMatch(/firma/); });
  it("cualquier campo alterado después de firmar invalida la firma (ok, ts, huella, artefacto)", () => {
    const l = JSON.parse(latidoDe(H, { ok: false, fallas: ["x"] })); l.ok = true; expect(ev(JSON.stringify(l)).join()).toMatch(/firma/);
    const l2 = JSON.parse(latidoDe(H)); l2.ts += 100; expect(ev(JSON.stringify(l2)).join()).toMatch(/firma/);
    const l3 = JSON.parse(latidoDe(H)); l3.huella = "0".repeat(64); expect(ev(JSON.stringify(l3)).join()).toMatch(/firma/);
    const l4 = JSON.parse(latidoDe(H)); l4.artefacto_sha256 = "0".repeat(64); expect(ev(JSON.stringify(l4)).join()).toMatch(/firma/);
  });
  it("un latido que reporta alteración (ok:false, firmado) se rechaza y conserva el motivo informativo", () => { expect(ev(latidoDe(H, { ok: false, fallas: ["el trigger X fue alterado"] })).join()).toMatch(/alteración del catálogo.*trigger X/); });
  it("un latido de otro artefacto o de otra huella de esquema se rechaza", () => {
    expect(ev(latidoDe(H, { artefacto_sha256: sha("hom-" + "c".repeat(64)) })).join()).toMatch(/otro artefacto/);
    expect(ev(latidoDe("0".repeat(64))).join()).toMatch(/otra huella/);
  });
  it("un latido vencido (verificador detenido) o fechado en el futuro se rechaza; el límite exacto aún es válido", () => {
    expect(ev(latidoDe(H), { ahora: AHORA + EDAD_MAXIMA_LATIDO_S + 1 }).join()).toMatch(/vencido/);
    expect(ev(latidoDe(H), { ahora: AHORA + EDAD_MAXIMA_LATIDO_S })).toEqual([]);
    expect(ev(latidoDe(H, {}, CLAVES, AHORA + 500)).join()).toMatch(/futuro/);
  });
  it("sin clave pública configurada ningún latido es válido", () => { expect(ev(latidoDe(H), { clave: "" }).join()).toMatch(/firma/); });
});

describe("arranque y verificación periódica con un artefacto de homologación (artefacto simulado)", () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.doUnmock("./artefacto"); });
  const salidasDe = () => { const s: number[] = []; return { s, salir: ((c: number) => { s.push(c); return undefined as never; }) }; };
  it("entorno o base inválidos ⇒ el proceso TERMINA (fail-closed) y el perfil queda inactivo", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado");
    const { s: salidas, salir } = salidasDe();
    const noLatido = (async () => { throw new Error("no debe llegar al latido"); }) as never;
    const mal = await v.iniciarPerfilHomologacion(baseFalsa(), noLatido, { env: conEnv({ DB_NAME: "otra" }), salir, log: () => null });
    expect(mal.ok).toBe(false); expect(salidas).toEqual([78]); expect(e.homologacionActiva()).toBe(false);
    const malBase = await v.iniciarPerfilHomologacion(baseFalsa({ ident: { v: "10.11.1-MariaDB" } }), noLatido, { env: ENV, salir, log: () => null });
    expect(malBase.ok).toBe(false); expect(salidas).toEqual([78, 78]); expect(e.homologacionActiva()).toBe(false);
  });
  it("el proceso web que recibe credenciales de la verificadora NO arranca aunque todo lo demás sea correcto", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado"); const { huella } = await sellarFalso(); const { s, salir } = salidasDe(); const logs: string[] = [];
    const r = await v.iniciarPerfilHomologacion(baseFalsa({ marca: { huella_esquema: huella } }), async () => latidoDe(huella), { env: conEnv({ HOM_VERIF_PASSWORD: "v".repeat(24) }), salir, log: (m) => logs.push(m), ahora: () => AHORA });
    expect(r.ok).toBe(false); expect(s).toEqual([78]); expect(e.homologacionActiva()).toBe(false); expect(logs.join()).toMatch(/credenciales de la cuenta verificadora/);
    expect(logs.join()).not.toContain("v".repeat(24));   // el valor del secreto jamás se imprime
  });
  it("sin latido, con latido ajeno o con latido que reporta alteración, el arranque se rechaza", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado"); const { huella } = await sellarFalso();
    for (const [leer, re] of [[async () => null, /ausente/], [async () => latidoDe(huella, {}, generarClaves()), /firma/], [async () => latidoDe(huella, { ok: false, fallas: ["manifiesto"] }), /alteración/]] as const) {
      const { s, salir } = salidasDe(); const logs: string[] = [];
      const r = await v.iniciarPerfilHomologacion(baseFalsa({ marca: { huella_esquema: huella } }), leer as never, { env: ENV, salir, log: (m) => logs.push(m), ahora: () => AHORA });
      expect(r.ok).toBe(false); expect(s).toEqual([78]); expect(e.homologacionActiva()).toBe(false); expect(logs.join()).toMatch(re);
    }
  });
  it("activa con todo correcto; el latido que se vence, se falsifica o reporta alteración invalida el perfil y termina el proceso", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado"); const { huella } = await sellarFalso();
    const marcaOk = baseFalsa({ marca: { huella_esquema: huella } });
    const actual: string | null = latidoDe(huella); let reloj = AHORA;
    const { s: salidas, salir } = salidasDe(), logs: string[] = [];
    const r = await v.iniciarPerfilHomologacion(marcaOk as never, async () => actual, { env: ENV, salir, log: (m) => logs.push(m), intervalo: 15, ahora: () => reloj });
    expect(r.ok).toBe(true); expect(e.homologacionActiva()).toBe(true);
    await new Promise((res) => setTimeout(res, 70)); expect(salidas).toEqual([]);   // periódico sin cambios: sigue activo
    reloj = AHORA + EDAD_MAXIMA_LATIDO_S + 5;   // el verificador dejó de latir
    await new Promise((res) => setTimeout(res, 70));
    expect(salidas[0]).toBe(78); expect(e.homologacionActiva()).toBe(false); expect(logs.join()).toMatch(/INVALIDADO.*vencido/);
    v.detenerVerificacionPeriodica();
  });
  it("el verificador que detecta alteración del esquema publica ok:false firmado y el web termina en el siguiente ciclo", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado"); const { huella } = await sellarFalso(); const marcaOk = baseFalsa({ marca: { huella_esquema: huella } });
    let actual = latidoDe(huella); const { s: salidas, salir } = salidasDe();
    await v.iniciarPerfilHomologacion(marcaOk as never, async () => actual, { env: ENV, salir, log: () => null, intervalo: 15, ahora: () => AHORA });
    actual = latidoDe(huella, { ok: false, fallas: ["el esquema difiere del sellado: triggers"] });
    await new Promise((res) => setTimeout(res, 90));
    expect(salidas[0]).toBe(78); expect(e.homologacionActiva()).toBe(false); v.detenerVerificacionPeriodica();
  });
  it("la marca borrada entre ciclos también invalida el perfil", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado"); const { huella } = await sellarFalso(); const marcaOk = baseFalsa({ marca: { huella_esquema: huella } });
    let borrada = false; const { s: salidas, salir } = salidasDe();
    const consulta = (async (sql: string, p?: unknown[]) => (borrada && /FROM hom_control\.hom_perfil_origen/.test(sql) ? [] : marcaOk(sql, p))) as never;
    await v.iniciarPerfilHomologacion(consulta, async () => latidoDe(huella), { env: ENV, salir, log: () => null, intervalo: 15, ahora: () => AHORA });
    borrada = true; await new Promise((res) => setTimeout(res, 100));
    expect(salidas[0]).toBe(78); expect(e.homologacionActiva()).toBe(false); v.detenerVerificacionPeriodica();
  });
});

describe("salida externa", () => {
  it("clasifica destinos", () => {
    expect(destinoDeConexion([{ host: "api.infile.com.gt", port: 443 }]).local).toBe(false);
    expect(destinoDeConexion([{ host: "smtp.gmail.com", port: 587 }]).local).toBe(false);
    expect(destinoDeConexion([443, "example.com"]).local).toBe(false);
    expect(destinoDeConexion([{ host: "127.0.0.1", port: 3306 }]).local).toBe(true);
    expect(destinoDeConexion([{ port: 3306 }]).local).toBe(true);
    expect(destinoDeConexion([3306, "localhost"]).local).toBe(true);
    expect(destinoDeConexion([{ path: "/tmp/mysql.sock" }]).local).toBe(true);
    expect(destinoDeConexion([[{ host: "203.0.113.10", port: 25 }, null]]).local).toBe(false);
    expect(destinoDeConexion([[{ host: "127.0.0.1", port: 3306 }, null]]).local).toBe(true);
    expect(destinoDeConexion([undefined]).local).toBe(false);
  });
  it("con el bloqueo instalado, una conexión remota falla y una local sigue funcionando", async () => {
    const restaurar = instalarBloqueoSalidaExterna();
    try {
      await expect(new Promise((res, rej) => { const s = net.connect({ host: "203.0.113.10", port: 25 }); s.once("error", rej); s.once("connect", res); })).rejects.toThrow(/Salida externa bloqueada/);
      await expect(fetch("https://example.com/")).rejects.toThrow();
      const srv = net.createServer((c) => c.end()).listen(0, "127.0.0.1"); await new Promise((r) => srv.once("listening", r));
      const puerto = (srv.address() as net.AddressInfo).port;
      await new Promise<void>((res, rej) => { const s = net.connect({ host: "127.0.0.1", port: puerto }); s.once("connect", () => { s.destroy(); res(); }); s.once("error", rej); });
      srv.close();
    } finally { restaurar(); }
  });
});

describe("HOM_LATIDO_RUTA: rutas absolutas nativas de Windows y POSIX", () => {
  it.each(["/run/hom-verificador/latido.json", "/Desarrollo/Novalvion/latido-791eec50/latido.json", "D:\\Desarrollo\\Novalvion\\latido\\latido.json", "D:/Desarrollo/Novalvion/latido/latido.json", "c:\\hom\\latido.json"])("acepta %s", (ruta) => {
    expect(evaluarEntorno(conEnv({ HOM_LATIDO_RUTA: ruta } as never), ID).join("|")).not.toMatch(/HOM_LATIDO_RUTA/);
  });
  it.each(["", "latido.json", "./latido.json", "..\\latido.json", "D:latido.json", "D:", "D:\\", "\\\\srv\\x\\latido.json", "//srv/x", "/\0x"])("rechaza %j", (ruta) => {
    expect(rutaAbsoluta(ruta)).toBe(false);
  });
});
