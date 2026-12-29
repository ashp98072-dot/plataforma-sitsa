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
    expect(svc).toHaveBeenCalledWith(expect.anything(), { usuarioId: 7, empresaId: 3, entidadIds: [10], entidadMontosIds: [10] }, { reporteId: 5 });
  });
  it("viaje inexistente o id inválido ⇒ 404; sin cabeceras de caché pública", async () => {
    const d = mk(ok, { trazabilidadServicio: (async () => ({ ok: false, codigo: "NO_ENCONTRADO", mensaje: "x" })) as never });
    expect((await responderTrazabilidad("e", "9", d)).status).toBe(404);
    const r = await responderTrazabilidad("e", "0", d); expect(r.status).toBe(404); expect(r.headers.get("cache-control")).toBe("private, no-store");
  });
});

import { responderListaCsv } from "./http-trazabilidad";
describe("HTTP lista CSV", () => {
  it("exige permiso de exportación, pagina hasta el final y devuelve CSV sin caché pública", async () => {
    const lista = vi.fn(async (_p: unknown, _a: unknown, f: { page: number }) => ({ ok: true, reportes: [{ id: f.page, numero: `R${f.page}`, clienteNombre: "C", entidadNombre: "E", estado: "APROBADO", periodoDesde: "2026-12-01", periodoHasta: "2026-12-07", lineas: 1, noCerrados: 0, importeAprobado: "1.00", importeFacturado: "0.00", facturas: 0, actualizadoEn: "x" }], total: 2, page: f.page, pageSize: 100, totalPaginas: 2 }));
    const g = vi.fn(async () => ok); const d = { guard: g as never, pool: (() => ({})) as never, servicio: { listarReportes: lista as never } };
    const r = await responderListaCsv("e", "http://x/a?estado=APROBADO&facturacion=SIN_FACTURA", d);
    expect(g).toHaveBeenCalledWith("e", "exportar_reportes"); expect(r.status).toBe(200); expect(r.headers.get("content-type")).toContain("text/csv"); expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(lista).toHaveBeenCalledTimes(2); expect((await r.text()).match(/R\d/g)).toHaveLength(2);
    expect((await responderListaCsv("e", "http://x/a?clienteId=abc", d)).status).toBe(400);
    const den = { ...d, guard: (async () => ({ error: NextResponse.json({}, { status: 403 }) })) as never }; expect((await responderListaCsv("e", "http://x/a", den)).status).toBe(403);
  });
});

describe("HTTP: importes solo con ver_tarifas", () => {
  it("la trazabilidad y los controles reciben las entidades con ver_tarifas (vacías si no tiene el permiso)", async () => {
    const svc = vi.fn(async () => ({ ok: false, codigo: "NO_ENCONTRADO", mensaje: "x" }));
    const guard = vi.fn(async (_s: string, accion: string) => (accion === "ver_tarifas" ? { error: NextResponse.json({}, { status: 403 }) } : ok));
    const d = { guard: guard as never, pool: (() => ({})) as never, servicio: { controlesConsistencia: vi.fn(), trazabilidadServicio: svc as never } };
    await responderTrazabilidad("e", "9", d);
    expect(guard).toHaveBeenCalledWith("e", "ver_tarifas");
    expect(svc).toHaveBeenCalledWith(expect.anything(), { usuarioId: 7, empresaId: 3, entidadIds: [10], entidadMontosIds: [] }, 9);
  });
  it("la lista CSV enmascara importes de entidades sin ver_tarifas", async () => {
    const fila = (id: number, entidadId: number) => ({ id, numero: `R${id}`, clienteNombre: "C", entidadId, entidadNombre: "E", estado: "APROBADO", periodoDesde: "2026-12-01", periodoHasta: "2026-12-07", lineas: 1, noCerrados: 0, importeAprobado: "123.45", importeFacturado: "123.45", facturas: 1, actualizadoEn: "t" });
    const lista = vi.fn(async () => ({ ok: true, reportes: [fila(1, 10), fila(2, 11)], total: 2, page: 1, pageSize: 100, totalPaginas: 1 }));
    const guard = vi.fn(async (_s: string, accion: string) => (accion === "ver_tarifas" ? { ...ok, entidadIds: [10] } : { ...ok, entidadIds: [10, 11] }));
    const r = await responderListaCsv("e", "http://x/a", { guard: guard as never, pool: (() => ({})) as never, servicio: { listarReportes: lista as never } });
    const t = await r.text(); expect(t.match(/123\.45/g)).toHaveLength(2);   // solo la fila de la entidad 10 (aprobado y facturado)
  });
});
