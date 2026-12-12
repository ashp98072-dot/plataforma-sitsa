import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenant: vi.fn() }));
import { requireTenant } from "@/lib/tenant";
import {
  autorizarRepSem, crearPuertoSintetico, fijarPuertoParaPruebas, laboratorioVerificado, parsearConcesionesLab, puertoBloqueado, requireRepSem, resolverPuertoActivo,
  type ConcesionSintetica, type PuertoAutorizacionRepSem,
} from "./autorizacion";

const empresa = { id: 7, slug: "sitsa", nombre: "SITSA", codigo: "S", activa: true, logoUrl: null, modulos: [] };
const comoSesion = (rol: string, id = 11) => ({ session: { id, username: "u", rol }, empresa }) as unknown as Awaited<ReturnType<typeof requireTenant>>;
const concesion = (o: Partial<ConcesionSintetica> = {}): ConcesionSintetica => ({ usuarioId: 11, empresaId: 7, entidadIds: [], permisoExplicito: true, autorizacionFiscal: true, ...o });
const TOKEN = "0123456789abcdef0123456789abcdef";

beforeEach(() => { vi.resetAllMocks(); fijarPuertoParaPruebas(null); });
afterEach(() => { vi.unstubAllEnvs(); fijarPuertoParaPruebas(null); });

describe("Puerto de autorización — producción bloqueada (D-SEG-1)", () => {
  it("por defecto el puerto activo es el BLOQUEADO y deniega aunque el rol sea Admin", async () => {
    expect(await resolverPuertoActivo(async () => [])).toBe(puertoBloqueado);
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Admin"));
    const g = await requireRepSem("sitsa");
    expect(g.error?.status).toBe(403);
    expect(await g.error?.json()).toMatchObject({ codigo: "NO_INTEGRADO" });
  });
  it("usa requireTenant en modo solo lectura (no reescribe la cookie de sesión)", async () => {
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Admin"));
    await requireRepSem("sitsa");
    expect(requireTenant).toHaveBeenCalledWith("sitsa", { soloLectura: true });
  });
  it("si requireTenant rechaza se propaga ese error sin consultar el puerto", async () => {
    const puerto: PuertoAutorizacionRepSem = { autorizar: vi.fn(async () => ({ permitido: true as const, entidadIds: [] })) };
    fijarPuertoParaPruebas(puerto);
    vi.mocked(requireTenant).mockResolvedValue({ error: new Response(null, { status: 403 }) } as Awaited<ReturnType<typeof requireTenant>>);
    const g = await requireRepSem("otra");
    expect(g.error?.status).toBe(403);
    expect(puerto.autorizar).not.toHaveBeenCalled();
  });
});

describe("Puerto sintético — permiso explícito + autorización fiscal individual", () => {
  it("autoriza solo con permiso explícito Y autorización fiscal para ESA empresa", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([concesion()]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    const g = await requireRepSem("sitsa");
    expect(g.error).toBeUndefined();
    expect(g.empresa?.id).toBe(7);
  });
  it("un Admin SIN concesión explícita es rechazado (no hay excepción por rol)", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([concesion({ usuarioId: 99 })]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Admin", 11));
    const g = await requireRepSem("sitsa");
    expect(g.error?.status).toBe(403);
    expect(await g.error?.json()).toMatchObject({ codigo: "SIN_PERMISO_EXPLICITO" });
  });
  it("Admin con permiso pero sin autorización fiscal individual: rechazado", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([concesion({ autorizacionFiscal: false })]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Admin"));
    expect(await (await requireRepSem("sitsa")).error?.json()).toMatchObject({ codigo: "SIN_AUTORIZACION_FISCAL" });
  });
  it("autorización fiscal sin permiso explícito: rechazado", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([concesion({ permisoExplicito: false })]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    expect((await requireRepSem("sitsa")).error?.status).toBe(403);
  });
  it("la concesión de una empresa NO vale para otra", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([concesion({ empresaId: 8 })]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    expect((await requireRepSem("sitsa")).error?.status).toBe(403);
  });
  it("revocación: tras revocar, la SIGUIENTE petición se rechaza (no se cachea la decisión)", async () => {
    const puerto = crearPuertoSintetico([concesion({ entidadIds: [3] })]);
    fijarPuertoParaPruebas(puerto);
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    expect((await requireRepSem("sitsa", "ver_reportes")).error).toBeUndefined();
    puerto.revocar(11, 7);
    const g = await requireRepSem("sitsa", "ver_reportes");
    expect(g.error?.status).toBe(403);
    expect(await g.error?.json()).toMatchObject({ codigo: "AUTORIZACION_REVOCADA" });
  });
});

describe("Autorización por ENTIDAD fiscal (REP-F2-H02)", () => {
  const sol = (accion: "ver_reportes" | "gestionar_borradores" | "ver_viajes", entidadId?: number | null) => ({ usuarioId: 11, rol: "Admin", empresaId: 7, accion, entidadId });
  it("ver_viajes solo exige la empresa; ver_reportes sin entidad devuelve las autorizadas", async () => {
    const p = crearPuertoSintetico([concesion({ entidadIds: [3, 4] })]);
    expect(await autorizarRepSem(sol("ver_viajes"), p)).toEqual({ permitido: true, entidadIds: [] });
    expect(await autorizarRepSem(sol("ver_reportes"), p)).toEqual({ permitido: true, entidadIds: [3, 4] });
  });
  it("una entidad no concedida se rechaza; una concedida se acota a ESA entidad", async () => {
    const p = crearPuertoSintetico([concesion({ entidadIds: [3, 4] })]);
    expect(await autorizarRepSem(sol("ver_reportes", 9), p)).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
    expect(await autorizarRepSem(sol("gestionar_borradores", 4), p)).toEqual({ permitido: true, entidadIds: [4] });
  });
  it("gestionar devuelve solo las entidades concedidas, rechaza entidades no concedidas y la solo lectura", async () => {
    const p = crearPuertoSintetico([concesion({ entidadIds: [3] }), concesion({ usuarioId: 12, entidadIds: [3], soloLectura: true })]);
    expect(await autorizarRepSem(sol("gestionar_borradores"), p)).toEqual({ permitido: true, entidadIds: [3] });
    expect(await autorizarRepSem(sol("gestionar_borradores", 9), p)).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
    expect(await autorizarRepSem({ ...sol("gestionar_borradores"), usuarioId: 12 }, p)).toEqual({ permitido: false, motivo: "SOLO_LECTURA" });
    expect(await autorizarRepSem(sol("gestionar_borradores"), crearPuertoSintetico([concesion()]))).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
    expect(await autorizarRepSem({ ...sol("gestionar_borradores", 3), usuarioId: 12 }, p)).toEqual({ permitido: false, motivo: "SOLO_LECTURA" });
    expect((await autorizarRepSem({ ...sol("ver_reportes", 3), usuarioId: 12 }, p)).permitido).toBe(true);
  });
  it("sin ninguna entidad concedida, ver_reportes se rechaza", async () => {
    expect(await autorizarRepSem(sol("ver_reportes"), crearPuertoSintetico([concesion()]))).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
  });
  it("revocar una entidad no afecta a las demás; revocar todo bloquea todo", async () => {
    const p = crearPuertoSintetico([concesion({ entidadIds: [3, 4] })]);
    p.revocar(11, 7, 3);
    expect((await autorizarRepSem(sol("ver_reportes", 3), p)).permitido).toBe(false);
    expect((await autorizarRepSem(sol("ver_reportes", 4), p)).permitido).toBe(true);
    p.revocar(11, 7);
    expect(await autorizarRepSem(sol("ver_reportes", 4), p)).toEqual({ permitido: false, motivo: "AUTORIZACION_REVOCADA" });
  });
  it("entidad solicitada y el puerto responde «permitido» sin incluirla (vacía, ausente, otras entidades, valores inválidos) ⇒ DENEGADO", async () => {
    const casos: unknown[] = [
      { permitido: true, entidadIds: [] },
      { permitido: true },
      { permitido: true, entidadIds: null },
      { permitido: true, entidadIds: [5, 6] },
      { permitido: true, entidadIds: ["4", 4.5, -4, 0, null] },
      { permitido: true, entidadIds: "4" },
    ];
    for (const d of casos) {
      const p: PuertoAutorizacionRepSem = { autorizar: async () => d as never };
      for (const accion of ["ver_reportes", "gestionar_borradores"] as const) {
        expect(await autorizarRepSem(sol(accion, 4), p)).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
      }
    }
    // la misma respuesta sí vale cuando NO se pidió una entidad concreta (consulta de la lista de entidades gestionables)
    const vacio: PuertoAutorizacionRepSem = { autorizar: async () => ({ permitido: true, entidadIds: [] }) };
    expect(await autorizarRepSem(sol("ver_reportes"), vacio)).toEqual({ permitido: true, entidadIds: [] });
    // y con la entidad incluida se concede solo esa
    const ok: PuertoAutorizacionRepSem = { autorizar: async () => ({ permitido: true, entidadIds: [4, 9] }) };
    expect(await autorizarRepSem(sol("ver_reportes", 4), ok)).toEqual({ permitido: true, entidadIds: [4] });
  });
  it("el puerto no puede ampliar el alcance: con entidad solicitada solo se devuelve esa", async () => {
    const amplio: PuertoAutorizacionRepSem = { autorizar: async () => ({ permitido: true, entidadIds: [3, 4, 5] }) };
    expect(await autorizarRepSem(sol("gestionar_borradores", 4), amplio)).toEqual({ permitido: true, entidadIds: [4] });
  });
  it("una entidad no entera no llega al puerto", async () => {
    const puerto = { autorizar: vi.fn(async () => ({ permitido: true as const, entidadIds: [] })) };
    expect((await autorizarRepSem(sol("ver_reportes", 1.5), puerto)).permitido).toBe(false);
    expect((await autorizarRepSem(sol("ver_reportes", -2), puerto)).permitido).toBe(false);
    expect(puerto.autorizar).not.toHaveBeenCalled();
  });
  it("requireRepSem pasa la entidad al puerto y devuelve las entidades autorizadas", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([concesion({ entidadIds: [3, 4] })]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    const g = await requireRepSem("sitsa", "ver_reportes");
    expect(g.error ? null : g.entidadIds).toEqual([3, 4]);
    expect((await requireRepSem("sitsa", "gestionar_borradores", 9)).error?.status).toBe(403);
  });
});

describe("autorizarRepSem — falla cerrado", () => {
  const sol = { usuarioId: 11, rol: "Admin", empresaId: 7, accion: "ver_viajes" as const };
  it("si el puerto lanza una excepción, deniega", async () => {
    expect(await autorizarRepSem(sol, { autorizar: async () => { throw new Error("caído"); } })).toEqual({ permitido: false, motivo: "NO_INTEGRADO" });
  });
  it("una respuesta ambigua o mal formada no autoriza", async () => {
    expect((await autorizarRepSem(sol, { autorizar: async () => ({ permitido: "true" }) as never })).permitido).toBe(false);
    expect((await autorizarRepSem(sol, { autorizar: async () => undefined as never })).permitido).toBe(false);
  });
  it("ids no válidos no llegan al puerto", async () => {
    const puerto = { autorizar: vi.fn(async () => ({ permitido: true as const, entidadIds: [] })) };
    expect((await autorizarRepSem({ ...sol, usuarioId: 0 }, puerto)).permitido).toBe(false);
    expect((await autorizarRepSem({ ...sol, empresaId: 1.5 }, puerto)).permitido).toBe(false);
    expect(puerto.autorizar).not.toHaveBeenCalled();
  });
});

describe("Laboratorio — el proveedor sintético exige PRUEBA de identidad de la base (REP-F2-H02)", () => {
  const entornoLab = (over: Record<string, string> = {}) => {
    const e: Record<string, string> = { REP_SEM_LABORATORIO: "SI", NODE_ENV: "development", DB_NAME: "rep_sem_arnes_0123456789ab", REP_SEM_LAB_TOKEN: TOKEN, ...over };
    for (const [k, v] of Object.entries(e)) vi.stubEnv(k, v);
  };
  const marcador = (t: string[]) => async () => t;
  it("todo correcto: bandera + base del arnés + token igual al marcador de ESA base ⇒ verificado", async () => {
    entornoLab();
    expect(await laboratorioVerificado(marcador([TOKEN]))).toBe(true);
  });
  it("solo la bandera NO basta", async () => {
    vi.stubEnv("REP_SEM_LABORATORIO", "SI");
    expect(await laboratorioVerificado(marcador([TOKEN]))).toBe(false);
  });
  it("solo el nombre de la base NO basta (ni sin bandera ni con ella sin token)", async () => {
    vi.stubEnv("DB_NAME", "rep_sem_arnes_0123456789ab");
    expect(await laboratorioVerificado(marcador([TOKEN]))).toBe(false);
    vi.stubEnv("REP_SEM_LABORATORIO", "SI");
    vi.stubEnv("NODE_ENV", "development");
    expect(await laboratorioVerificado(marcador([TOKEN]))).toBe(false);
  });
  it("bandera + base correcta pero SIN marcador en la base (una base real) ⇒ no verificado", async () => {
    entornoLab();
    expect(await laboratorioVerificado(marcador([]))).toBe(false);
  });
  it("token distinto, marcador duplicado o mal formado ⇒ no verificado", async () => {
    entornoLab();
    expect(await laboratorioVerificado(marcador(["f".repeat(32)]))).toBe(false);
    expect(await laboratorioVerificado(marcador([TOKEN, TOKEN]))).toBe(false);
    expect(await laboratorioVerificado(marcador(["zz"]))).toBe(false);
    entornoLab({ REP_SEM_LAB_TOKEN: "corto" });
    expect(await laboratorioVerificado(marcador(["corto"]))).toBe(false);
  });
  it("NODE_ENV=production nunca verifica, aunque todo lo demás coincida", async () => {
    entornoLab({ NODE_ENV: "production" });
    expect(await laboratorioVerificado(marcador([TOKEN]))).toBe(false);
  });
  it("una base real o de nombre parecido no verifica", async () => {
    for (const nombre of ["novalvion", "rep_sem_arnes_0123456789abc", "rep_sem_arnes_ZZZZZZZZZZZZ", "x_rep_sem_arnes_0123456789ab", ""]) {
      entornoLab({ DB_NAME: nombre });
      expect(await laboratorioVerificado(marcador([TOKEN]))).toBe(false);
    }
  });
  it("si leer el marcador falla, no verifica (falla cerrado)", async () => {
    entornoLab();
    expect(await laboratorioVerificado(async () => { throw new Error("sin tabla"); })).toBe(false);
  });
  it("el modo sandbox del proyecto YA NO activa el laboratorio", async () => {
    vi.stubEnv("REP_SEM_LABORATORIO", "SI");
    vi.stubEnv("NOVALVION_ENV", "sandbox");
    expect(await resolverPuertoActivo(marcador([]))).toBe(puertoBloqueado);
  });
  it("verificado: el puerto activo es el sintético con las concesiones explícitas del entorno", async () => {
    entornoLab({ REP_SEM_LAB_AUTORIZADOS: "11:7:3|4:1:1, 12:7::1:0, basura, 13:7:2:1" });
    const p = await resolverPuertoActivo(marcador([TOKEN]));
    expect(p).not.toBe(puertoBloqueado);
    expect(await p.autorizar({ usuarioId: 11, rol: "Admin", empresaId: 7, accion: "ver_reportes" })).toEqual({ permitido: true, entidadIds: [3, 4] });
    expect((await p.autorizar({ usuarioId: 12, rol: "Admin", empresaId: 7, accion: "ver_viajes" })).permitido).toBe(false);
    expect((await p.autorizar({ usuarioId: 13, rol: "Admin", empresaId: 7, accion: "ver_viajes" })).permitido).toBe(false);
  });
  it("parsearConcesionesLab: formas válidas, solo lectura y entradas mal formadas (denegar por defecto)", () => {
    expect(parsearConcesionesLab("1:2:3|4:1:1:L,5:6:1:0,x,1:2:1,1:2:|:1:1")).toEqual([
      { usuarioId: 1, empresaId: 2, entidadIds: [3, 4], permisoExplicito: true, autorizacionFiscal: true, soloLectura: true },
      { usuarioId: 5, empresaId: 6, entidadIds: [], permisoExplicito: true, autorizacionFiscal: false },
    ]);
    expect(parsearConcesionesLab(undefined)).toEqual([]);
  });
  it("fijarPuertoParaPruebas no existe fuera de NODE_ENV=test", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => fijarPuertoParaPruebas(puertoBloqueado)).toThrow();
  });
});

describe("REP-SEM-06 — permisos de tarifas (ver < gestionar < adoptar)", () => {
  const decide = (c: Partial<ConcesionSintetica>, accion: Parameters<typeof autorizarRepSem>[0]["accion"], entidadId?: number) =>
    autorizarRepSem({ usuarioId: 11, rol: "Admin", empresaId: 7, accion, entidadId }, crearPuertoSintetico([concesion({ entidadIds: [5], ...c })]));
  it("sin nivel de tarifas NINGUNA acción de tarifas se permite (aunque pueda gestionar borradores)", async () => {
    for (const a of ["ver_tarifas", "gestionar_tarifas", "adoptar_tarifas"] as const) expect(await decide({}, a)).toMatchObject({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });
    expect(await decide({}, "gestionar_borradores")).toMatchObject({ permitido: true });
  });
  it("cada nivel habilita su acción y las inferiores, nunca las superiores", async () => {
    const mat: [0 | 1 | 2 | 3, boolean, boolean, boolean][] = [[0, false, false, false], [1, true, false, false], [2, true, true, false], [3, true, true, true]];
    for (const [n, ver, ges, ado] of mat) {
      expect((await decide({ nivelTarifas: n }, "ver_tarifas")).permitido).toBe(ver);
      expect((await decide({ nivelTarifas: n }, "gestionar_tarifas")).permitido).toBe(ges);
      expect((await decide({ nivelTarifas: n }, "adoptar_tarifas")).permitido).toBe(ado);
    }
  });
  it("el nivel de tarifas no concede ver_reportes ni gestionar_borradores por sí mismo: siguen su propio permiso", async () => {
    expect(await decide({ nivelTarifas: 3, permisoExplicito: false }, "ver_tarifas")).toMatchObject({ permitido: false });
  });
  it("solo lectura permite ver tarifas pero deniega gestionar y adoptar (SOLO_LECTURA)", async () => {
    expect((await decide({ nivelTarifas: 3, soloLectura: true }, "ver_tarifas")).permitido).toBe(true);
    expect(await decide({ nivelTarifas: 3, soloLectura: true }, "gestionar_tarifas")).toMatchObject({ permitido: false, motivo: "SOLO_LECTURA" });
    expect(await decide({ nivelTarifas: 3, soloLectura: true }, "adoptar_tarifas")).toMatchObject({ permitido: false, motivo: "SOLO_LECTURA" });
  });
  it("sin autorización fiscal o revocada se deniegan, y la entidad pedida debe ser una de las autorizadas", async () => {
    expect(await decide({ nivelTarifas: 3, autorizacionFiscal: false }, "ver_tarifas")).toMatchObject({ permitido: false, motivo: "SIN_AUTORIZACION_FISCAL" });
    expect(await decide({ nivelTarifas: 3, revocada: true }, "gestionar_tarifas")).toMatchObject({ permitido: false, motivo: "AUTORIZACION_REVOCADA" });
    expect(await decide({ nivelTarifas: 3 }, "ver_tarifas", 99)).toMatchObject({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
  });
  it("el formato de laboratorio acepta :T1|:T2|:T3 (con o sin :L) y rechaza otros niveles", () => {
    const r = parsearConcesionesLab("11:7:5:1:1:T2,12:7:5:1:1:L:T3");
    expect(r.map((x) => [x.usuarioId, x.soloLectura ?? false, x.nivelTarifas])).toEqual([[11, false, 2], [12, true, 3]]);
    expect(parsearConcesionesLab("11:7:5:1:1:T4")).toEqual([]);
    expect(parsearConcesionesLab("11:7:5:1:1:T0")).toEqual([]);
  });
  it("ajustar_montos exige la autorización expresa A, además de ver tarifas; no se infiere de ningún nivel ni de gestionar_borradores; solo lectura lo deniega", async () => {
    expect(await decide({ nivelTarifas: 3 }, "ajustar_montos")).toMatchObject({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });
    expect(await decide({ ajustesEconomicos: true }, "ajustar_montos")).toMatchObject({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });          // sin ver tarifas
    expect((await decide({ nivelTarifas: 1, ajustesEconomicos: true }, "ajustar_montos")).permitido).toBe(true);
    expect(await decide({ nivelTarifas: 3, ajustesEconomicos: true, soloLectura: true }, "ajustar_montos")).toMatchObject({ permitido: false, motivo: "SOLO_LECTURA" });
    expect(await decide({ nivelTarifas: 3, ajustesEconomicos: true, autorizacionFiscal: false }, "ajustar_montos")).toMatchObject({ permitido: false, motivo: "SIN_AUTORIZACION_FISCAL" });
    expect(await decide({ nivelTarifas: 3, ajustesEconomicos: true }, "ajustar_montos", 99)).toMatchObject({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
    const r = parsearConcesionesLab("11:7:5:1:1:T2:A,12:7:5:1:1:L:T3:A,13:7:5:1:1:A");
    expect(r.map((x) => [x.usuarioId, x.nivelTarifas ?? 0, x.ajustesEconomicos ?? false])).toEqual([[11, 2, true], [12, 3, true], [13, 0, true]]);
  });
  it("exportar_reportes exige el permiso expreso E además de ver tarifas; configurar_plantillas exige P, ver tarifas y no es de solo lectura; ninguno se infiere de otro nivel", async () => {
    expect(await decide({ nivelTarifas: 3, ajustesEconomicos: true }, "exportar_reportes")).toMatchObject({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });
    expect(await decide({ exportaciones: true }, "exportar_reportes")).toMatchObject({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });                       // sin ver tarifas
    expect((await decide({ nivelTarifas: 1, exportaciones: true }, "exportar_reportes")).permitido).toBe(true);
    expect((await decide({ nivelTarifas: 1, exportaciones: true, soloLectura: true }, "exportar_reportes")).permitido).toBe(true);                                // exportar no modifica datos de negocio
    expect(await decide({ nivelTarifas: 1, exportaciones: true, autorizacionFiscal: false }, "exportar_reportes")).toMatchObject({ permitido: false, motivo: "SIN_AUTORIZACION_FISCAL" });
    expect(await decide({ nivelTarifas: 1, exportaciones: true }, "exportar_reportes", 99)).toMatchObject({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
    expect(await decide({ nivelTarifas: 3, exportaciones: true }, "configurar_plantillas")).toMatchObject({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });
    expect(await decide({ nivelTarifas: 1, configuraPlantillas: true, soloLectura: true }, "configurar_plantillas")).toMatchObject({ permitido: false, motivo: "SOLO_LECTURA" });
    expect((await decide({ nivelTarifas: 1, configuraPlantillas: true }, "configurar_plantillas")).permitido).toBe(true);
    const r = parsearConcesionesLab("11:7:5:1:1:T1:E,12:7:5:1:1:T2:A:E:P,13:7:5:1:1:P");
    expect(r.map((x) => [x.usuarioId, x.exportaciones ?? false, x.configuraPlantillas ?? false])).toEqual([[11, true, false], [12, true, true], [13, false, true]]);
    expect(parsearConcesionesLab("14:7:5:1:1:E:T1")).toEqual([]);                                                                                                  // orden incorrecto ⇒ se ignora (denegar)
  });
});

describe("F6 — permisos de revisión y aprobación (proveedor sintético)", () => {
  const base = { usuarioId: 1, empresaId: 1, entidadIds: [5], permisoExplicito: true, autorizacionFiscal: true, nivelTarifas: 1 as const };
  const pide = (c: Parameters<typeof crearPuertoSintetico>[0][number], accion: Parameters<ReturnType<typeof crearPuertoSintetico>["autorizar"]>[0]["accion"], entidadId = 5) => crearPuertoSintetico([c]).autorizar({ usuarioId: 1, rol: "Admin", empresaId: 1, accion, entidadId });
  const casos: [string, string, Record<string, boolean>][] = [["enviar_revision", "envioRevision", {}], ["revisar_reportes", "revisor", {}], ["aprobar_reportes", "aprobador", {}], ["anular_aprobados", "anulaAprobados", {}], ["autorizar_ajustes", "autorizaAjustes", {}]];
  for (const [accion, flag] of casos) {
    it(`${accion}: exige su permiso expreso, ver tarifas y no ser de solo lectura (no se infiere de ningún otro)`, async () => {
      const a = accion as never;
      expect(await pide({ ...base }, a)).toEqual({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });
      expect(await pide({ ...base, [flag]: true, nivelTarifas: 0 }, a)).toEqual({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });
      expect(await pide({ ...base, [flag]: true, soloLectura: true }, a)).toEqual({ permitido: false, motivo: "SOLO_LECTURA" });
      expect(await pide({ ...base, [flag]: true }, a)).toEqual({ permitido: true, entidadIds: [5] });
      expect(await pide({ ...base, [flag]: true }, a, 6)).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" });
      expect(await pide({ ...base, [flag]: true, revocada: true }, a)).toEqual({ permitido: false, motivo: "AUTORIZACION_REVOCADA" });
      expect(await pide({ ...base, [flag]: true, autorizacionFiscal: false }, a)).toEqual({ permitido: false, motivo: "SIN_AUTORIZACION_FISCAL" });
    });
  }
  it("configurar_politica es administrativo: no exige ver tarifas, pero sí permiso expreso y no solo lectura; un Admin sin concesión se deniega", async () => {
    expect(await pide({ ...base, nivelTarifas: 0, configuraPolitica: true }, "configurar_politica" as never)).toEqual({ permitido: true, entidadIds: [5] });
    expect(await pide({ ...base }, "configurar_politica" as never)).toEqual({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });
    expect(await crearPuertoSintetico([]).autorizar({ usuarioId: 1, rol: "Admin", empresaId: 1, accion: "aprobar_reportes" as never, entidadId: 5 })).toEqual({ permitido: false, motivo: "SIN_PERMISO_EXPLICITO" });
  });
  it("el producto bloqueado deniega las acciones nuevas (NO_INTEGRADO) y el formato de laboratorio acepta los sufijos :W :R :V :N :J :C", async () => {
    for (const a of ["enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "configurar_politica"]) expect(await puertoBloqueado.autorizar({ usuarioId: 1, rol: "Admin", empresaId: 1, accion: a as never, entidadId: 5 })).toEqual({ permitido: false, motivo: "NO_INTEGRADO" });
    expect(parsearConcesionesLab("3:1:5|6:1:1:T2:A:E:P:W:R:V:N:J:C")[0]).toMatchObject({ usuarioId: 3, nivelTarifas: 2, ajustesEconomicos: true, exportaciones: true, configuraPlantillas: true, envioRevision: true, revisor: true, aprobador: true, anulaAprobados: true, autorizaAjustes: true, configuraPolitica: true });
    expect(parsearConcesionesLab("3:1:5:1:1:T1:V")[0]).toMatchObject({ aprobador: true }); expect(parsearConcesionesLab("3:1:5:1:1:T1:V")[0].revisor).toBeUndefined(); expect(parsearConcesionesLab("3:1:5:1:1:T1:Z")).toEqual([]);
  });
});
