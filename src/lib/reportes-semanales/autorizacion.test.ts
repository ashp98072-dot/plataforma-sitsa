import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenant: vi.fn() }));
import { requireTenant } from "@/lib/tenant";
import {
  autorizarRepSem, crearPuertoSintetico, fijarPuertoParaPruebas, laboratorioActivo, parsearConcesionesLab, puertoActivo, puertoBloqueado, requireRepSem,
  type PuertoAutorizacionRepSem,
} from "./autorizacion";

const empresa = { id: 7, slug: "sitsa", nombre: "SITSA", codigo: "S", activa: true, logoUrl: null, modulos: [] };
const comoSesion = (rol: string, id = 11) => ({ session: { id, username: "u", rol }, empresa }) as unknown as Awaited<ReturnType<typeof requireTenant>>;

beforeEach(() => { vi.resetAllMocks(); fijarPuertoParaPruebas(null); });
afterEach(() => { vi.unstubAllEnvs(); fijarPuertoParaPruebas(null); });

describe("Puerto de autorización — producción bloqueada (D-SEG-1)", () => {
  it("por defecto el puerto activo es el BLOQUEADO y deniega aunque el rol sea Admin", async () => {
    expect(puertoActivo()).toBe(puertoBloqueado);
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

  it("si requireTenant rechaza (sin sesión / sin acceso a la empresa) se propaga ese error sin consultar el puerto", async () => {
    const puerto: PuertoAutorizacionRepSem = { autorizar: vi.fn(async () => ({ permitido: true as const })) };
    fijarPuertoParaPruebas(puerto);
    vi.mocked(requireTenant).mockResolvedValue({ error: new Response(null, { status: 403 }) } as Awaited<ReturnType<typeof requireTenant>>);
    const g = await requireRepSem("otra");
    expect(g.error?.status).toBe(403);
    expect(puerto.autorizar).not.toHaveBeenCalled();
  });
});

describe("Puerto sintético — permiso explícito + autorización fiscal individual", () => {
  it("autoriza solo con permiso explícito Y autorización fiscal para ESA empresa", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([{ usuarioId: 11, empresaId: 7, permisoExplicito: true, autorizacionFiscal: true }]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    const g = await requireRepSem("sitsa");
    expect(g.error).toBeUndefined();
    expect(g.empresa?.id).toBe(7);
  });

  it("un Admin SIN concesión explícita es rechazado (no hay excepción por rol)", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([{ usuarioId: 99, empresaId: 7, permisoExplicito: true, autorizacionFiscal: true }]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Admin", 11));
    const g = await requireRepSem("sitsa");
    expect(g.error?.status).toBe(403);
    expect(await g.error?.json()).toMatchObject({ codigo: "SIN_PERMISO_EXPLICITO" });
  });

  it("Admin con permiso pero sin autorización fiscal individual: rechazado", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([{ usuarioId: 11, empresaId: 7, permisoExplicito: true, autorizacionFiscal: false }]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Admin"));
    const g = await requireRepSem("sitsa");
    expect(await g.error?.json()).toMatchObject({ codigo: "SIN_AUTORIZACION_FISCAL" });
  });

  it("autorización fiscal sin permiso explícito: rechazado", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([{ usuarioId: 11, empresaId: 7, permisoExplicito: false, autorizacionFiscal: true }]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    expect((await requireRepSem("sitsa")).error?.status).toBe(403);
  });

  it("la concesión de una empresa NO vale para otra", async () => {
    fijarPuertoParaPruebas(crearPuertoSintetico([{ usuarioId: 11, empresaId: 8, permisoExplicito: true, autorizacionFiscal: true }]));
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    expect((await requireRepSem("sitsa")).error?.status).toBe(403);
  });

  it("revocación: tras revocar, la SIGUIENTE petición se rechaza (no se cachea la decisión)", async () => {
    const puerto = crearPuertoSintetico([{ usuarioId: 11, empresaId: 7, permisoExplicito: true, autorizacionFiscal: true }]);
    fijarPuertoParaPruebas(puerto);
    vi.mocked(requireTenant).mockResolvedValue(comoSesion("Contabilidad"));
    expect((await requireRepSem("sitsa")).error).toBeUndefined();
    puerto.revocar(11, 7);
    const g = await requireRepSem("sitsa");
    expect(g.error?.status).toBe(403);
    expect(await g.error?.json()).toMatchObject({ codigo: "AUTORIZACION_REVOCADA" });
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
    const puerto = { autorizar: vi.fn(async () => ({ permitido: true as const })) };
    expect((await autorizarRepSem({ ...sol, usuarioId: 0 }, puerto)).permitido).toBe(false);
    expect((await autorizarRepSem({ ...sol, empresaId: 1.5 }, puerto)).permitido).toBe(false);
    expect(puerto.autorizar).not.toHaveBeenCalled();
  });
});

describe("Laboratorio — el proveedor sintético solo existe en laboratorio", () => {
  it("REP_SEM_LABORATORIO=SI sin modo sandbox NO activa el laboratorio", () => {
    vi.stubEnv("REP_SEM_LABORATORIO", "SI");
    vi.stubEnv("NOVALVION_ENV", "production");
    expect(laboratorioActivo()).toBe(false);
    expect(puertoActivo()).toBe(puertoBloqueado);
  });
  it("base sintética del arnés + REP_SEM_LABORATORIO=SI activa el laboratorio; una base real o parecida no", () => {
    vi.stubEnv("REP_SEM_LABORATORIO", "SI");
    vi.stubEnv("NOVALVION_ENV", "production");
    vi.stubEnv("DB_NAME", "rep_sem_arnes_0123456789ab");
    expect(laboratorioActivo()).toBe(true);
    for (const nombre of ["novalvion", "rep_sem_arnes_0123456789abc", "rep_sem_arnes_ZZZZZZZZZZZZ", "x_rep_sem_arnes_0123456789ab", ""]) {
      vi.stubEnv("DB_NAME", nombre);
      expect(laboratorioActivo()).toBe(false);
    }
  });
  it("base sintética SIN REP_SEM_LABORATORIO no activa nada", () => {
    vi.stubEnv("DB_NAME", "rep_sem_arnes_0123456789ab");
    expect(laboratorioActivo()).toBe(false);
  });
  it("modo sandbox sin REP_SEM_LABORATORIO tampoco", () => {
    vi.stubEnv("NOVALVION_ENV", "sandbox");
    expect(laboratorioActivo()).toBe(false);
  });
  it("configuración contradictoria de entorno ⇒ falla cerrado", () => {
    vi.stubEnv("REP_SEM_LABORATORIO", "SI");
    vi.stubEnv("NOVALVION_ENV", "production");
    vi.stubEnv("SANDBOX_ID", "x");
    expect(laboratorioActivo()).toBe(false);
  });
  it("ambos indicadores activan el proveedor sintético con las concesiones explícitas del entorno", async () => {
    vi.stubEnv("REP_SEM_LABORATORIO", "SI");
    vi.stubEnv("NOVALVION_ENV", "sandbox");
    vi.stubEnv("REP_SEM_LAB_AUTORIZADOS", "11:7:1:1, 12:7:1:0, basura, 13:7:2:1");
    expect(laboratorioActivo()).toBe(true);
    const p = puertoActivo();
    expect(p).not.toBe(puertoBloqueado);
    expect((await p.autorizar({ usuarioId: 11, rol: "Admin", empresaId: 7, accion: "ver_viajes" })).permitido).toBe(true);
    expect((await p.autorizar({ usuarioId: 12, rol: "Admin", empresaId: 7, accion: "ver_viajes" })).permitido).toBe(false);
    expect((await p.autorizar({ usuarioId: 13, rol: "Admin", empresaId: 7, accion: "ver_viajes" })).permitido).toBe(false);
  });
  it("parsearConcesionesLab ignora entradas mal formadas (denegar por defecto)", () => {
    expect(parsearConcesionesLab("1:2:1:1,x,1:2:3:1,,1:2:1")).toEqual([{ usuarioId: 1, empresaId: 2, permisoExplicito: true, autorizacionFiscal: true }]);
    expect(parsearConcesionesLab(undefined)).toEqual([]);
  });
  it("fijarPuertoParaPruebas no existe fuera de NODE_ENV=test", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => fijarPuertoParaPruebas(puertoBloqueado)).toThrow();
  });
});
