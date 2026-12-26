// MIL-ACEL-HOSTINGER-02 — Pruebas (sin base de datos) del perfil «homologacion-servidor»: artefacto, entorno, identidad, marca, esquema, fail-closed, salida externa.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import net from "node:net";
import { evaluarEntorno, evaluarBase, evaluarCatalogo, evaluarConcesiones, iniciarPerfilHomologacion, ALCANCE_APP, ALCANCE_VERIF, PRIVILEGIOS_INSTALACION, PRIVILEGIOS_EJECUCION, PRIVILEGIOS_VERIFICADOR, COLUMNAS_MARCA, COLUMNAS_MANIFIESTO, TRIGGERS_MARCA } from "./verificar";
import { ARTEFACTO_HOMOLOGACION } from "./artefacto";
import { activarHomologacion, desactivarHomologacion, homologacionActiva, produccionReal } from "./estado";
import { modoLaboratorioSintetico } from "@/lib/contabilidad/reportes/modo-laboratorio";
import { destinoDeConexion, instalarBloqueoSalidaExterna } from "./salida-externa";
import { inventarioEsquema, huellaDeInventario, compararInventario } from "../../../scripts/hostinger/huella-esquema.mjs";

const ID = "hom-" + "a".repeat(64), TOKEN = "b".repeat(64), sha = (t: string) => createHash("sha256").update(t).digest("hex");
const ENV: NodeJS.ProcessEnv = { NODE_ENV: "production", HOM_ARTEFACTO_ID: ID, HOM_TOKEN: TOKEN, HOM_VERIF_USER: "hom_verif", HOM_VERIF_PASSWORD: "v".repeat(24), DB_PASSWORD: "d".repeat(24), MIL_LAB_PERFIL: "homologacion-servidor", DB_NAME: "hom_sintetico", DB_USER: "hom_app", DB_HOST: "127.0.0.1", MIL06_ESTADOS_LAB: "si", FEL_ANULACION_SIMULADA: "LABORATORIO", PATH: "/bin" };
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
    ["sin cuenta verificadora", { HOM_VERIF_USER: undefined }, /HOM_VERIF_USER/],
    ["verificadora sin contraseña", { HOM_VERIF_PASSWORD: undefined }, /HOM_VERIF_PASSWORD/],
    ["verificadora con la misma contraseña que la app", { HOM_VERIF_PASSWORD: "d".repeat(24) }, /secretos distintos/],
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

describe("arranque y verificación periódica con un artefacto de homologación (artefacto simulado)", () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.doUnmock("./artefacto"); });
  it("entorno o base inválidos ⇒ el proceso TERMINA (fail-closed) y el perfil queda inactivo", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado");
    const salidas: number[] = [];
    const salir = ((c: number) => { salidas.push(c); return undefined as never; });
    const noVerif = (async () => { throw new Error("no debe llegar a la verificadora"); }) as never;
    const mal = await v.iniciarPerfilHomologacion(baseFalsa(), noVerif, { env: conEnv({ DB_NAME: "otra" }), salir, log: () => null });
    expect(mal.ok).toBe(false); expect(salidas).toEqual([78]); expect(e.homologacionActiva()).toBe(false);
    const malBase = await v.iniciarPerfilHomologacion(baseFalsa({ ident: { v: "10.11.1-MariaDB" } }), noVerif, { env: ENV, salir, log: () => null });
    expect(malBase.ok).toBe(false); expect(salidas).toEqual([78, 78]); expect(e.homologacionActiva()).toBe(false);
  });
  it("activa con todo correcto; una manipulación posterior de la huella o de la marca invalida el perfil y termina el proceso", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado"); const { inv, huella } = await sellarFalso();
    const marcaOk = baseFalsa({ marca: { huella_esquema: huella } });
    let alterada = false;
    const consulta = (async (sql: string, p?: unknown[]) => marcaOk(sql, p)) as never;
    const conVerif = (async (fn: (q: never) => Promise<unknown>) => fn((alterada ? catalogoFalso({ esquema: { triggers: [] } }, inv) : catalogoFalso({}, inv)) as never)) as never;
    const salidas: number[] = [], logs: string[] = [];
    const r = await v.iniciarPerfilHomologacion(consulta, conVerif, { env: ENV, salir: ((c: number) => { salidas.push(c); return undefined as never; }), log: (m) => logs.push(m), intervalos: { liviano: 15, completo: 25 } });
    expect(r.ok).toBe(true); expect(e.homologacionActiva()).toBe(true);
    await new Promise((res) => setTimeout(res, 80)); expect(salidas).toEqual([]);   // periódico sin cambios: sigue activo
    alterada = true; await new Promise((res) => setTimeout(res, 120));
    expect(salidas[0]).toBe(78); expect(e.homologacionActiva()).toBe(false); expect(logs.join()).toMatch(/INVALIDADO/);
    v.detenerVerificacionPeriodica();
  });
  it("la marca borrada entre ciclos (comprobación liviana) también invalida el perfil", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado"); const { inv, huella } = await sellarFalso(); const marcaOk = baseFalsa({ marca: { huella_esquema: huella } });
    let borrada = false; const salidas: number[] = [];
    const consulta = (async (sql: string, p?: unknown[]) => (borrada && /FROM hom_control\.hom_perfil_origen/.test(sql) ? [] : marcaOk(sql, p))) as never;
    const conVerif = (async (fn: (q: never) => Promise<unknown>) => fn(catalogoFalso({}, inv) as never)) as never;
    await v.iniciarPerfilHomologacion(consulta, conVerif, { env: ENV, salir: ((c: number) => { salidas.push(c); return undefined as never; }), log: () => null, intervalos: { liviano: 15, completo: 10_000 } });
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
