import { describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { responderConsistencia, responderTrazabilidad, type DepsTraza } from "./http-trazabilidad";

const ok = { session: { id: 7 }, empresa: { id: 3 }, entidadIds: [10] };
const mk = (guard: unknown, servicio: Partial<DepsTraza["servicio"]> = {}): DepsTraza => ({ guard: (async () => guard) as never, pool: (() => ({})) as never, servicio: { controlesConsistencia: vi.fn(), trazabilidadServicio: vi.fn(), ...servicio } as never });
describe("HTTP trazabilidad/consistencia", () => {
  it("sin permiso devuelve la negativa del guard y no consulta", async () => {
    const svc = vi.fn(); const d = mk({ error: NextResponse.json({ codigo: "SIN_PERMISO" }, { status: 403 }) }, { controlesConsistencia: svc as never });
    expect((await responderConsistencia("e", "http://x/a", d)).status).toBe(403); expect(svc).not.toHaveBeenCalled();
  });
  it("el actor sale de la sesión y reporteId se valida", async () => {
    const svc = vi.fn(async () => ({ ok: true, hallazgos: [], revisados: 2, generado: "t" })); const d = mk(ok, { controlesConsistencia: svc as never });
    expect((await responderConsistencia("e", "http://x/a?reporteId=abc", d)).status).toBe(400);
    const r = await responderConsistencia("e", "http://x/a?reporteId=5", d); expect(r.status).toBe(200);
    expect(svc).toHaveBeenCalledWith(expect.anything(), { usuarioId: 7, empresaId: 3, entidadIds: [10] }, { reporteId: 5 });
  });
  it("viaje inexistente o id inválido ⇒ 404; sin cabeceras de caché pública", async () => {
    const d = mk(ok, { trazabilidadServicio: (async () => ({ ok: false, codigo: "NO_ENCONTRADO", mensaje: "x" })) as never });
    expect((await responderTrazabilidad("e", "9", d)).status).toBe(404);
    const r = await responderTrazabilidad("e", "0", d); expect(r.status).toBe(404); expect(r.headers.get("cache-control")).toBe("private, no-store");
  });
});
