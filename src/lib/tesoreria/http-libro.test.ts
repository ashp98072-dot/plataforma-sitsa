import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({ guard: vi.fn(), srv: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantTes: m.guard }));
vi.mock("./chequeras", () => ({}));
vi.mock("./cuentas", () => ({}));
vi.mock("./politica", () => ({}));
vi.mock("./desembolsos", () => ({}));
vi.mock("./cheques", () => ({}));
vi.mock("./conciliacion", () => ({}));
vi.mock("./conciliacion-ingresos", () => ({}));
vi.mock("./reportes-cheques", () => ({}));
vi.mock("./comprobante-reimpresion", () => ({}));
vi.mock("./comprobante-egreso", () => ({}));
vi.mock("./libro-bancos", () => ({ libroBancos: m.srv, guardarTipotr: m.srv, listarTipotr: m.srv, chequesAnulados: m.srv, csvLibroBancos: m.srv, csvChequesAnulados: m.srv, xlsxLibroBancos: m.srv, xlsxChequesAnulados: m.srv }));
vi.mock("./comprobante-ingreso", () => ({ comprobanteIngreso: m.srv, comprobanteIngresoPdf: m.srv, listarReimpresionesIngreso: m.srv, reimprimirComprobanteIngreso: m.srv }));
import * as h from "./http";

const req = (url: string, body?: unknown) => new Request(`http://x/${url}`, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json" } });
beforeEach(() => { m.guard.mockReset(); m.srv.mockReset(); });

describe("HTTP Tesorería (MIL-ACEL-17 C): libro de bancos, TIPOTR, cheques anulados y comprobante de ingreso", () => {
  const casos: [string, () => Promise<Response>, string, string][] = [
    ["libro de bancos", () => h.libroBancosHttp(req("a?entidad=5&cuenta=1&desde=2026-12-01&hasta=2026-12-31"), "s"), "tes_conciliacion", "ver"],
    ["listar TIPOTR", () => h.listarTipotrHttp(req("a?entidad=5"), "s"), "tes_politica", "ver"],
    ["guardar TIPOTR", () => h.guardarTipotrHttp(req("a?entidad=5", {}), "s"), "tes_politica", "editar"],
    ["cheques anulados", () => h.chequesAnuladosHttp(req("a?entidad=5"), "s"), "tes_cheques", "ver"],
    ["comprobante de ingreso", () => h.comprobanteIngresoHttp(req("a?entidad=5"), "s", "9"), "tes_conciliacion", "ver"],
    ["reimprimir ingreso", () => h.reimprimirComprobanteIngresoHttp(req("a?entidad=5", {}), "s", "9"), "tes_conciliacion", "editar"],
    ["historial de reimpresiones de ingreso", () => h.listarReimpresionesIngresoHttp(req("a?entidad=5"), "s", "9"), "tes_conciliacion", "ver"],
  ];
  it.each(casos)("%s exige %s/%s y, sin permiso, no toca servicios", async (_n, llamar, fila, accion) => {
    m.guard.mockResolvedValue({ error: NextResponse.json({ error: "no" }, { status: 403 }) });
    expect((await llamar()).status).toBe(403);
    expect(m.guard).toHaveBeenCalledWith("s", fila, accion, expect.any(String));
    expect(m.srv).not.toHaveBeenCalled();
  });
  it("la reimpresión toma usuario y empresa de la sesión: el cuerpo no puede inyectarlos", async () => {
    m.guard.mockResolvedValue({ session: { id: 7, username: "u", rol: "Contabilidad" }, empresa: { id: 3 } });
    m.srv.mockResolvedValue({ reimpresion: { secuencia: 1 }, comprobante: {} });
    await h.reimprimirComprobanteIngresoHttp(req("a?entidad=5", { motivo: "Copia para auditoría", empresaId: 99, usuarioId: 1, actor: { id: 1 } }), "s", "9");
    const [ambito, actor, id] = m.srv.mock.calls[0];
    expect(ambito).toEqual({ empresaId: 3, entidadId: 5 }); expect(actor).toEqual({ id: 7 }); expect(id).toBe(9);
  });
});
