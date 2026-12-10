import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenant: vi.fn() }));
vi.mock("@/lib/api-guard", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/empresas", () => ({ empresasParaUsuario: vi.fn() }));
import { requireSession } from "@/lib/api-guard";
import { empresasParaUsuario } from "@/lib/empresas";
import { crearPuertoSintetico, fijarPuertoParaPruebas } from "./autorizacion";
import { responderClientes, responderEmpresas, responderViajes, type DepsHttp } from "./http";

const guardOk = vi.fn(async () => ({ session: { id: 11, rol: "Admin" }, empresa: { id: 7 } })) as unknown as DepsHttp["guard"];
const guardNo = vi.fn(async () => ({ error: new Response(JSON.stringify({ codigo: "NO_INTEGRADO" }), { status: 403 }) })) as unknown as DepsHttp["guard"];
const pool = { getConnection: vi.fn() };
const base = "http://x/api?clienteId=5&fechaDesde=2026-12-07&fechaHasta=2026-12-13";
const deps = (o: Partial<DepsHttp> = {}): DepsHttp => ({ guard: guardOk, pool: () => pool as never, consultar: vi.fn(async () => ({ estado: "CLIENTE_NO_ENCONTRADO" as const })), buscar: vi.fn(async () => []), ...o });

beforeEach(() => { vi.clearAllMocks(); fijarPuertoParaPruebas(null); });

describe("responderViajes", () => {
  it("sin autorización: 403 y NO se toca la base", async () => {
    const d = deps({ guard: guardNo });
    const r = await responderViajes("sitsa", new URL(base), d);
    expect(r.status).toBe(403);
    expect(d.consultar).not.toHaveBeenCalled();
  });
  it("filtros inválidos: 400 con errores por campo, sin consultar", async () => {
    const d = deps();
    const r = await responderViajes("sitsa", new URL("http://x/api?clienteId=abc&fechaDesde=2026-02-30&fechaHasta=2026-12-13&pageSize=500"), d);
    expect(r.status).toBe(400);
    const j = await r.json();
    expect(j.errores.map((e: { campo: string }) => e.campo)).toEqual(expect.arrayContaining(["clienteId", "fechaDesde", "pageSize"]));
    expect(d.consultar).not.toHaveBeenCalled();
  });
  it("la empresa sale del guard, no de la URL (empresaId=999 se ignora)", async () => {
    const consultar = vi.fn(async () => ({ estado: "CLIENTE_NO_ENCONTRADO" as const }));
    await responderViajes("sitsa", new URL(`${base}&empresaId=999&empresa_id=999`), deps({ consultar }));
    expect(consultar).toHaveBeenCalledWith(pool, 7, expect.objectContaining({ clienteId: 5 }));
  });
  it("cliente inexistente o de otra empresa: mismo 404 genérico", async () => {
    const r = await responderViajes("sitsa", new URL(base), deps());
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: "Cliente no encontrado." });
  });
  it("éxito: devuelve el cuerpo sin la clave interna `estado` y con Cache-Control no-store", async () => {
    const ok = { estado: "OK" as const, cliente: { id: 5, nombre: "ACME" }, viajes: [], total: 0, page: 1, pageSize: 25, totalPaginas: 1, fuentes: { reportes: "NO_DISPONIBLE", vehiculoSolicitado: "DISPONIBLE", km: "DISPONIBLE", pilotoExtra: "DISPONIBLE" } };
    const r = await responderViajes("sitsa", new URL(base), deps({ consultar: vi.fn(async () => ok) as never }));
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    const j = await r.json();
    expect(j).not.toHaveProperty("estado");
    expect(j.cliente.nombre).toBe("ACME");
  });
  it("error interno: 500 genérico, sin filtrar el mensaje SQL", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await responderViajes("sitsa", new URL(base), deps({ consultar: vi.fn(async () => { throw new Error("ER_BAD_FIELD_ERROR: tms_planes_viaje.secreto"); }) }));
    expect(r.status).toBe(500);
    expect(JSON.stringify(await r.json())).not.toMatch(/ER_BAD_FIELD|secreto|tms_planes/);
  });
});

describe("responderClientes", () => {
  it("exige autorización antes de buscar", async () => {
    const d = deps({ guard: guardNo });
    expect((await responderClientes("sitsa", new URL("http://x/c?q=a"), d)).status).toBe(403);
    expect(d.buscar).not.toHaveBeenCalled();
  });
  it("limita el largo de la búsqueda y acota por la empresa del guard", async () => {
    const buscar = vi.fn(async () => [{ id: 1, nombre: "ACME", codigo: null }]);
    expect((await responderClientes("sitsa", new URL(`http://x/c?q=${"x".repeat(81)}`), deps({ buscar }))).status).toBe(400);
    const r = await responderClientes("sitsa", new URL("http://x/c?q=acm&empresaId=3"), deps({ buscar }));
    expect(r.status).toBe(200);
    expect(buscar).toHaveBeenCalledWith(pool, 7, "acm");
  });
});

describe("responderEmpresas — solo empresas autorizadas", () => {
  it("lista únicamente las empresas con acceso Y autorización; las demás no se mencionan", async () => {
    vi.mocked(requireSession).mockResolvedValue({ user: { id: 11, rol: "Admin", accesoTodas: true } } as Awaited<ReturnType<typeof requireSession>>);
    vi.mocked(empresasParaUsuario).mockResolvedValue([
      { id: 7, slug: "sitsa", nombre: "SITSA", codigo: "S", activa: true, logoUrl: null, modulos: [] },
      { id: 8, slug: "otra", nombre: "Otra", codigo: "O", activa: true, logoUrl: null, modulos: [] },
      { id: 9, slug: "inactiva", nombre: "Inactiva", codigo: "I", activa: false, logoUrl: null, modulos: [] },
    ]);
    fijarPuertoParaPruebas(crearPuertoSintetico([{ usuarioId: 11, empresaId: 7, entidadIds: [], permisoExplicito: true, autorizacionFiscal: true }, { usuarioId: 11, empresaId: 9, entidadIds: [], permisoExplicito: true, autorizacionFiscal: true }]));
    const j = await (await responderEmpresas()).json();
    expect(j.empresas).toEqual([{ slug: "sitsa", nombre: "SITSA", codigo: "S" }]);
  });
  it("en producción (puerto bloqueado) la lista queda vacía incluso para Admin", async () => {
    vi.mocked(requireSession).mockResolvedValue({ user: { id: 11, rol: "Admin", accesoTodas: true } } as Awaited<ReturnType<typeof requireSession>>);
    vi.mocked(empresasParaUsuario).mockResolvedValue([{ id: 7, slug: "sitsa", nombre: "SITSA", codigo: "S", activa: true, logoUrl: null, modulos: [] }]);
    expect((await (await responderEmpresas()).json()).empresas).toEqual([]);
  });
  it("sin sesión: 401", async () => {
    vi.mocked(requireSession).mockResolvedValue({ error: new Response(null, { status: 401 }) } as Awaited<ReturnType<typeof requireSession>>);
    expect((await responderEmpresas()).status).toBe(401);
  });
});

describe("responderViajes — permisos para la interfaz (auditoría hallazgo 2)", () => {
  const ok = { estado: "OK" as const, cliente: { id: 5, nombre: "A" }, viajes: [], total: 0, page: 1, pageSize: 25, totalPaginas: 0, fuentes: {}, diagnosticos: [] };
  const guardPorAccion = (gestiona: boolean) => (vi.fn(async (_s: string, accion: string) => accion === "gestionar_borradores" && !gestiona
    ? { error: new Response(JSON.stringify({ codigo: "SOLO_LECTURA" }), { status: 403 }) }
    : { session: { id: 11, rol: "Admin" }, empresa: { id: 7 }, entidadIds: [3] })) as unknown as DepsHttp["guard"];
  it("lector: consulta viajes (200) con permisos.gestionar=false; gestor: true", async () => {
    const lector = await responderViajes("sitsa", new URL(base), deps({ guard: guardPorAccion(false), consultar: vi.fn(async () => ok) as never }));
    expect(lector.status).toBe(200);
    expect((await lector.json()).permisos).toEqual({ gestionar: false });
    const gestor = await responderViajes("sitsa", new URL(base), deps({ guard: guardPorAccion(true), consultar: vi.fn(async () => ok) as never }));
    expect((await gestor.json()).permisos).toEqual({ gestionar: true });
  });
});
