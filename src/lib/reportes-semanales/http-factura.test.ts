import { describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { responderFacturasDeReporte, responderGenerarFactura, type DepsFactura } from "./http-factura";

const ok = (acciones: string[], entidadIds = [7]) => vi.fn(async (_s: string, a: string, e?: number | null) => acciones.includes(a) && (e == null || entidadIds.includes(e)) ? { session: { id: 3 }, empresa: { id: 1 }, entidadIds } : { error: NextResponse.json({ codigo: "SIN_PERMISO_EXPLICITO" }, { status: 403 }) });
function deps(o: Partial<DepsFactura> & { permisos?: string[]; entidad?: number | null; tenant?: boolean } = {}): DepsFactura {
  return {
    guard: (o.guard ?? ok(o.permisos ?? ["ver_reportes", "facturar_reportes"])) as never,
    tenantFacturacion: o.tenantFacturacion ?? (async () => o.tenant === false ? { error: NextResponse.json({ error: "x" }, { status: 403 }) } : { session: { id: 3, username: "u" }, empresa: { id: 1 } }),
    pool: () => ({}) as never,
    entidadDelReporte: (o.entidadDelReporte ?? (async () => (o.entidad === undefined ? 7 : o.entidad))) as never,
    fiscal: async () => ({}) as never,
    generar: (o.generar ?? vi.fn(async () => ({ estado: "CREADA", facturaId: 9, lineas: 2 }))) as never,
    consultar: (o.consultar ?? vi.fn(async () => [])) as never,
  };
}
const req = (cuerpo: unknown = {}, h: Record<string, string> = {}) => new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", host: "x", ...h }, body: JSON.stringify(cuerpo) });

describe("F7 HTTP — borrador de factura desde reporte", () => {
  it("crea (201) y reutiliza (200) sin emitir; el actor sale de la sesión", async () => {
    const generar = vi.fn().mockResolvedValueOnce({ estado: "CREADA", facturaId: 9, lineas: 2 }).mockResolvedValueOnce({ estado: "REUTILIZADA", facturaId: 9, lineas: 2 });
    const d = deps({ generar });
    const a = await responderGenerarFactura("e", "5", req({ empresaId: 99, usuarioId: 99 }), d); expect(a.status).toBe(201); expect(await a.json()).toMatchObject({ facturaId: 9, reutilizada: false, estadoFactura: "Borrador" });
    const b = await responderGenerarFactura("e", "5", req(), d); expect(b.status).toBe(200); expect(await b.json()).toMatchObject({ reutilizada: true });
    expect(generar.mock.calls[0][0]).toMatchObject({ empresaId: 1, usuarioId: 3 });
  });
  it("sin permiso explícito → 403 y no genera; sin facturación:crear → 403; reporte ajeno → 404; id inválido → 404", async () => {
    const generar = vi.fn();
    expect((await responderGenerarFactura("e", "5", req(), deps({ permisos: ["ver_reportes"], generar }))).status).toBe(403);
    expect((await responderGenerarFactura("e", "5", req(), deps({ tenant: false, generar }))).status).toBe(403);
    expect((await responderGenerarFactura("e", "5", req(), deps({ entidad: null, generar }))).status).toBe(404);
    expect((await responderGenerarFactura("e", "abc", req(), deps({ generar }))).status).toBe(404);
    expect(generar).not.toHaveBeenCalled();
  });
  it("origen cruzado y cuerpo inválido se rechazan antes de tocar nada", async () => {
    const generar = vi.fn();
    expect((await responderGenerarFactura("e", "5", req({}, { "sec-fetch-site": "cross-site" }), deps({ generar }))).status).toBe(403);
    expect((await responderGenerarFactura("e", "5", req({ condicionPago: "X" }), deps({ generar }))).status).toBe(400);
    expect((await responderGenerarFactura("e", "5", req({ fechaEmision: "14/12/2026" }), deps({ generar }))).status).toBe(400);
    expect((await responderGenerarFactura("e", "5", req({ condicionPago: "CONTADO" }), deps({ generar }))).status).toBe(400);
    expect(generar).not.toHaveBeenCalled();
  });
  it("bloqueos controlados conservan código, estado y líneas sin IVA; un fallo inesperado es 500 genérico", async () => {
    const b = await responderGenerarFactura("e", "5", req(), deps({ generar: vi.fn(async () => ({ estado: "BLOQUEADA", codigo: "IVA_NO_DEFINIDO", mensaje: "Falta IVA", status: 409, lineasSinIva: ["V1"] })) as never }));
    expect(b.status).toBe(409); expect(await b.json()).toMatchObject({ codigo: "IVA_NO_DEFINIDO", lineasSinIva: ["V1"] });
    const e = await responderGenerarFactura("e", "5", req(), deps({ generar: vi.fn(async () => { throw new Error("secreto interno"); }) as never }));
    expect(e.status).toBe(500); expect(JSON.stringify(await e.json())).not.toContain("secreto");
  });
  it("consulta: lista las facturas vinculadas con ver_reportes + facturacion:ver y reporta si puede generar", async () => {
    const consultar = vi.fn(async () => [{ facturaId: 9 }]);
    const r = await responderFacturasDeReporte("e", "5", deps({ permisos: ["ver_reportes"], consultar: consultar as never })); expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ facturas: [{ facturaId: 9 }], puedeGenerar: false });
    expect((await responderFacturasDeReporte("e", "5", deps({ tenant: false }))).status).toBe(403);
  });
});
