import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  guard: { empresa: { id: 5 }, session: { id: 9, username: "u9", rol: "Usuario" }, error: null as null | Response },
  req: vi.fn(),
  n: { anularNota: vi.fn(), crearNota: vi.fn(), efectosPendientes: vi.fn(), historialNota: vi.fn(), listarNotas: vi.fn(), obtenerArtefactoNota: vi.fn(), obtenerNota: vi.fn(), reconciliarNota: vi.fn(), saldoAcreditable: vi.fn(), solicitarCertificacion: vi.fn(), ESTADOS_NOTA: ["BORRADOR"], TIPOS_NOTA: ["NOTA_CREDITO", "NOTA_DEBITO"] },
}));
vi.mock("@/lib/tenant", () => ({ requireTenantModulo: (...a: unknown[]) => { m.req(...a); return Promise.resolve(m.guard); } }));
vi.mock("./notas-fiscales-lab", () => m.n);
import { notasFiscalesHttp } from "./http-notas";

const AMB = { entidadId: 10, usuarioId: 9, admin: false };
const PUERTO = { certificar: vi.fn(), consultar: vi.fn(), anular: vi.fn() };
const rq = (metodo: string, qs = "", body?: unknown) => new Request(`http://x/api?${qs}`, { method: metodo, body: body === undefined ? undefined : JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); m.guard.error = null; });

describe("API de notas de crédito/débito neutrales (MIL-ACEL-19 P4)", () => {
  it("catálogo y lectura: sin caché, módulo exigido en lectura, parámetros desconocidos rechazados", async () => {
    const r = await notasFiscalesHttp(rq("GET", "entidad=10"), "s", ["catalogo"], PUERTO);
    expect(r.status).toBe(200); expect(r.headers.get("Cache-Control")).toBe("private, no-store"); expect((await r.json()).puertoSimulado).toBe(true);
    expect(m.req).toHaveBeenLastCalledWith("s", "contabilidad", false);
    m.n.listarNotas.mockResolvedValue([]);
    expect((await notasFiscalesHttp(rq("GET", "entidad=10&estado=CERTIFICADA&facturaId=7"), "s", ["notas"], PUERTO)).status).toBe(200);
    expect(m.n.listarNotas).toHaveBeenCalledWith(5, AMB, { facturaId: 7, estado: "CERTIFICADA", tipo: undefined, desde: undefined, hasta: undefined });
    expect((await notasFiscalesHttp(rq("GET", "entidad=10&empresaId=9"), "s", ["notas"], PUERTO)).status).toBe(400);
    expect((await notasFiscalesHttp(rq("GET", ""), "s", ["notas"], PUERTO)).status).toBe(400);   // sin entidad
    expect((await notasFiscalesHttp(rq("GET", "entidad=10&facturaId=abc"), "s", ["notas"], PUERTO)).status).toBe(400);
  });
  it("crear: empresa y usuario salen de la sesión; el cuerpo no los inyecta; exige módulo con edición", async () => {
    m.n.crearNota.mockResolvedValue({ nota: { id: 1 }, repetida: false });
    const r = await notasFiscalesHttp(rq("POST", "entidad=10", { facturaId: 7, tipo: "NOTA_CREDITO", monto: "10.00", motivo: "Ajuste de prueba", claveIdempotencia: "clave-0001", empresaId: 99, usuarioId: 1, entidadId: 77 }), "s", ["notas"], PUERTO);
    expect(r.status).toBe(201); expect(m.req).toHaveBeenLastCalledWith("s", "contabilidad", true);
    const [e, a, d] = m.n.crearNota.mock.calls[0];
    expect([e, a]).toEqual([5, AMB]); expect(Object.keys(d).sort()).toEqual(["claveIdempotencia", "facturaId", "monto", "motivo", "tipo"]);
  });
  it("certificar, reconciliar y anular usan el puerto; sin puerto configurado → 503 sin efectos (no hay certificación real)", async () => {
    m.n.solicitarCertificacion.mockResolvedValue({ id: 3 }); m.n.reconciliarNota.mockResolvedValue({ id: 3 }); m.n.anularNota.mockResolvedValue({ id: 3 });
    for (const [c, f] of [["certificar", m.n.solicitarCertificacion], ["reconciliar", m.n.reconciliarNota], ["anular", m.n.anularNota]] as const) {
      expect((await notasFiscalesHttp(rq("POST", "entidad=10", { motivo: "Motivo de prueba" }), "s", ["notas", "3", c], PUERTO)).status, c).toBe(200);
      expect(f.mock.calls[0].slice(0, 3)).toEqual([5, AMB, 3]); expect(f.mock.calls[0].at(-1)).toBe(PUERTO);
      f.mockClear();
      expect((await notasFiscalesHttp(rq("POST", "entidad=10", { motivo: "Motivo de prueba" }), "s", ["notas", "3", c], null)).status, c + " sin puerto").toBe(503);
      expect(f).not.toHaveBeenCalled();
    }
  });
  it("detalle con historial, artefactos descargables con huella, efectos y saldo; rutas inexistentes → 404", async () => {
    m.n.obtenerNota.mockResolvedValue({ id: 3 }); m.n.historialNota.mockResolvedValue([{ accion: "CREAR" }]);
    expect(await (await notasFiscalesHttp(rq("GET", "entidad=10"), "s", ["notas", "3"], PUERTO)).json()).toEqual({ nota: { id: 3 }, historial: [{ accion: "CREAR" }] });
    m.n.obtenerArtefactoNota.mockResolvedValue({ contenido: Buffer.from("<DTE/>"), sha256: "abc", bytes: 6 });
    const x = await notasFiscalesHttp(rq("GET", "entidad=10"), "s", ["notas", "3", "xml"], PUERTO);
    expect(x.headers.get("Content-Type")).toContain("application/xml"); expect(x.headers.get("X-Content-SHA256")).toBe("abc"); expect(m.n.obtenerArtefactoNota).toHaveBeenCalledWith(5, AMB, 3, "XML");
    m.n.efectosPendientes.mockResolvedValue([]); m.n.saldoAcreditable.mockResolvedValue({ acreditable: "1.00" });
    expect((await notasFiscalesHttp(rq("GET", "entidad=10&estado=APLICADO"), "s", ["efectos"], PUERTO)).status).toBe(200);
    expect((await notasFiscalesHttp(rq("GET", "entidad=10&estado=XX"), "s", ["efectos"], PUERTO)).status).toBe(400);
    expect((await notasFiscalesHttp(rq("GET", "entidad=10"), "s", ["saldo", "7"], PUERTO)).status).toBe(200);
    expect((await notasFiscalesHttp(rq("DELETE", "entidad=10"), "s", ["notas", "3"], PUERTO)).status).toBe(404);
  });
});
