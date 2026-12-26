// MIL-ACEL-HOSTINGER-02 — Pruebas (sin base de datos) del perfil «homologacion-servidor»: artefacto, entorno, identidad, marca, esquema, fail-closed, salida externa.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import net from "node:net";
import { evaluarEntorno, evaluarBase, iniciarPerfilHomologacion } from "./verificar";
import { ARTEFACTO_HOMOLOGACION } from "./artefacto";
import { activarHomologacion, desactivarHomologacion, homologacionActiva, produccionReal } from "./estado";
import { modoLaboratorioSintetico } from "@/lib/contabilidad/reportes/modo-laboratorio";
import { destinoDeConexion, instalarBloqueoSalidaExterna } from "./salida-externa";
import { huellaEsquema } from "../../../scripts/hostinger/huella-esquema.mjs";

const ID = "hom-" + "a".repeat(64), TOKEN = "b".repeat(64), sha = (t: string) => createHash("sha256").update(t).digest("hex");
const ENV: NodeJS.ProcessEnv = { NODE_ENV: "production", HOM_ARTEFACTO_ID: ID, HOM_TOKEN: TOKEN, MIL_LAB_PERFIL: "homologacion-servidor", DB_NAME: "hom_sintetico", DB_USER: "hom_app", DB_HOST: "127.0.0.1", MIL06_ESTADOS_LAB: "si", FEL_ANULACION_SIMULADA: "LABORATORIO", PATH: "/bin" };
const conEnv = (o: Record<string, string | undefined>) => ({ ...ENV, ...o }) as NodeJS.ProcessEnv;

afterEach(() => { desactivarHomologacion(); vi.unstubAllEnvs(); });

describe("artefacto: el perfil no existe en un paquete productivo", () => {
  it("el código versionado trae artefacto null", () => { expect(ARTEFACTO_HOMOLOGACION).toBeNull(); });
  it("con artefacto null, ni todas las variables correctas ni una base perfecta activan el perfil", async () => {
    const r = await iniciarPerfilHomologacion(async () => { throw new Error("no debe consultarse la base"); }, { env: ENV, salir: (() => { throw new Error("no debe terminar un paquete productivo"); }) as never, log: () => null });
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
    ["laboratorio apagado", { MIL06_ESTADOS_LAB: "no" }, /MIL06_ESTADOS_LAB/],
  ])("rechaza: %s", (_n, cambio, re) => { expect(evaluarEntorno(conEnv(cambio as never), ID).join("|")).toMatch(re as RegExp); });
  it("un artefacto con formato inválido se rechaza", () => { expect(evaluarEntorno(ENV, "hom-corto").join()).toMatch(/inválido/); });
});

/** Base simulada: responde a las consultas del perfil. `mod` altera un aspecto para cada caso negativo. */
function baseFalsa(mod: { ident?: Record<string, unknown>; marca?: Record<string, unknown> | null; bases?: string[]; grants?: string[]; lee?: boolean; lab?: number; huella?: string } = {}) {
  const huellaBase = "h".repeat(64);
  const ident = { db: "hom_sintetico", u: "hom_app@127.0.0.1", v: "11.8.9-MariaDB-ubu2404", p: 3306, b: "127.0.0.1", d: "/var/lib/mysql/", h: "srv1", ...mod.ident };
  const marca = mod.marca === null ? undefined : { perfil: "homologacion-servidor", token_sha256: sha(TOKEN), artefacto_sha256: sha(ID), sintetico: 1, version_servidor: "11.8.9-MariaDB-ubu2404", puerto: 3306, datadir: "/var/lib/mysql/", hostname: "srv1", huella_esquema: mod.huella ?? huellaBase, ...mod.marca };
  const grants = mod.grants ?? ["GRANT USAGE ON *.* TO `hom_app`@`127.0.0.1`", "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, INDEX, REFERENCES, TRIGGER, EXECUTE, CREATE ROUTINE, ALTER ROUTINE, LOCK TABLES, CREATE TEMPORARY TABLES ON `hom\\_sintetico`.* TO `hom_app`@`127.0.0.1`"];
  return async (sql: string, ..._resto: unknown[]) => { void _resto;
    if (/SELECT DATABASE\(\)/.test(sql)) return [ident];
    if (/FROM hom_perfil_origen/.test(sql)) return marca ? [marca] : (() => { throw new Error("no existe"); })();
    if (/SHOW DATABASES/.test(sql)) return (mod.bases ?? ["information_schema", "hom_sintetico"]).map((d) => ({ Database: d }));
    if (/mysql\.global_priv/.test(sql)) { if (mod.lee) return [{ "1": 1 }]; throw new Error("denegado"); }
    if (/SHOW GRANTS/.test(sql)) return grants.map((g) => ({ g }));
    if (/cont_motor_laboratorio/.test(sql)) return [{ n: mod.lab ?? 1 }];
    return [];
  };
}
describe("base: identidad, marca, cuenta y esquema (fail-closed)", () => {
  it("una base correcta no tiene fallas (sin comprobar la huella)", async () => { expect(await evaluarBase(baseFalsa(), ENV, ID, false)).toEqual([]); });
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
    ["ve otras bases", { bases: ["information_schema", "hom_sintetico", "produccion"] }, /otras bases/],
    ["no ve ninguna base", { bases: ["information_schema"] }, /otras bases/],
    ["lee mysql.*", { lee: true }, /mysql/],
    ["permisos globales", { grants: ["GRANT ALL PRIVILEGES ON *.* TO `hom_app`@`127.0.0.1`"] }, /globales/],
    ["permisos sobre otra base", { grants: ["GRANT SELECT ON `produccion`.* TO `hom_app`@`127.0.0.1`"] }, /permisos sobre/],
    ["comodín sin escapar", { grants: ["GRANT SELECT ON `hom_sintetico`.* TO `hom_app`@`127.0.0.1`"] }, /permisos sobre/],
    ["GRANT OPTION", { grants: ["GRANT SELECT ON `hom\\_sintetico`.* TO `hom_app`@`127.0.0.1` WITH GRANT OPTION"] }, /GRANT OPTION/],
    ["privilegio FILE", { grants: ["GRANT FILE, SELECT ON `hom\\_sintetico`.* TO `hom_app`@`127.0.0.1`"] }, /no autorizados/],
    ["sin marca del motor de laboratorio", { lab: 0 }, /motor contable/],
  ])("rechaza: %s", async (_n, mod, re) => { expect((await evaluarBase(baseFalsa(mod as never), ENV, ID, false)).join("|")).toMatch(re as RegExp); });
  it("la huella de esquema distinta (tabla/columna/trigger alterado) se rechaza", async () => {
    const consultaEsq = async (sql: string) => (/COLUMNS/.test(sql) ? [{ t: "a", c: "id", ty: "int", n: "NO", d: "∅", e: "" }] : []);
    const real = (await huellaEsquema(consultaEsq, "x")).huella;
    const base = baseFalsa({ huella: real });
    const conEsq = async (sql: string, p?: unknown[]) => (/information_schema\.(COLUMNS|TABLES|TRIGGERS|REFERENTIAL|ROUTINES)/.test(sql) ? consultaEsq(sql) : base(sql, p as never));
    expect(await evaluarBase(conEsq as never, ENV, ID, true)).toEqual([]);
    const alterada = baseFalsa({ huella: "0".repeat(64) });
    const conEsq2 = async (sql: string, p?: unknown[]) => (/information_schema\.(COLUMNS|TABLES|TRIGGERS|REFERENTIAL|ROUTINES)/.test(sql) ? consultaEsq(sql) : alterada(sql, p as never));
    expect((await evaluarBase(conEsq2 as never, ENV, ID, true)).join()).toMatch(/esquema/);
  });
});

describe("arranque del perfil con un artefacto de homologación (artefacto simulado)", () => {
  beforeEach(() => { vi.resetModules(); });
  it("entorno inválido ⇒ el proceso TERMINA (fail-closed) y el perfil queda inactivo; entorno y base correctos ⇒ activo", async () => {
    vi.doMock("./artefacto", () => ({ ARTEFACTO_HOMOLOGACION: ID }));
    const v = await import("./verificar"); const e = await import("./estado");
    const salidas: number[] = [];
    const salir = ((c: number) => { salidas.push(c); return undefined as never; });
    const mal = await v.iniciarPerfilHomologacion(baseFalsa(), { env: conEnv({ DB_NAME: "otra" }), salir, log: () => null });
    expect(mal.ok).toBe(false); expect(salidas).toEqual([78]); expect(e.homologacionActiva()).toBe(false);
    const malBase = await v.iniciarPerfilHomologacion(baseFalsa({ ident: { v: "10.11.1-MariaDB" } }), { env: ENV, salir, log: () => null });
    expect(malBase.ok).toBe(false); expect(salidas).toEqual([78, 78]); expect(e.homologacionActiva()).toBe(false);
    vi.doUnmock("./artefacto");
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
