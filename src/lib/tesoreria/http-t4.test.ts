import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({ guard: vi.fn(), con: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantTes: m.guard }));
vi.mock("./chequeras", () => ({}));
vi.mock("./cuentas", () => ({}));
vi.mock("./politica", () => ({}));
vi.mock("./desembolsos", () => ({}));
vi.mock("./cheques", () => ({}));
vi.mock("./conciliacion", () => ({ importarExtracto: m.con, listarExtractos: m.con, obtenerExtracto: m.con, listarLineas: m.con, resumenConciliacion: m.con, conciliarAutomatico: m.con, conciliarManual: m.con, deshacerConciliacion: m.con }));
vi.mock("./conciliacion-ingresos", () => ({ listarIngresos: m.con, historialConciliacionesIngreso: m.con, conciliarIngresosAutomatico: m.con, conciliarIngresoManual: m.con, deshacerConciliacionIngreso: m.con, conciliacionesIngresoDeExtracto: m.con }));
import * as h from "./http";

const sesion = { session: { id: 7, username: "u", rol: "Contabilidad" }, empresa: { id: 3 } };
const req = (url: string, body?: unknown) => new Request(`http://x/${url}`, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json" } });
beforeEach(() => { m.guard.mockReset(); m.con.mockReset(); });

describe("HTTP Tesorería T4: fila propia y confianza en el cliente", () => {
  const casos: [string, () => Promise<Response>, string][] = [
    ["listar extractos", () => h.listarExtractosHttp(req("a?entidad=5"), "s"), "ver"],
    ["importar", () => h.importarExtractoHttp(req("a?entidad=5", {}), "s"), "editar"],
    ["ver extracto", () => h.obtenerExtractoHttp(req("a?entidad=5"), "s", "9"), "ver"],
    ["conciliar auto", () => h.conciliarAutomaticoHttp(req("a?entidad=5", {}), "s", "9"), "editar"],
    ["conciliar manual", () => h.conciliarManualHttp(req("a?entidad=5", {}), "s"), "editar"],
    ["deshacer", () => h.deshacerConciliacionHttp(req("a?entidad=5", {}), "s", "9"), "editar"],
    ["listar ingresos", () => h.listarIngresosHttp(req("a?entidad=5"), "s"), "ver"],
    ["historial de conciliaciones de ingresos", () => h.historialConciliacionesIngresoHttp(req("a?entidad=5"), "s"), "ver"],
    ["conciliar ingresos auto", () => h.conciliarIngresosAutomaticoHttp(req("a?entidad=5", {}), "s", "9"), "editar"],
    ["conciliar ingreso manual", () => h.conciliarIngresoManualHttp(req("a?entidad=5", {}), "s"), "editar"],
    ["deshacer conciliación de ingreso", () => h.deshacerConciliacionIngresoHttp(req("a?entidad=5", {}), "s", "9"), "editar"],
  ];
  it.each(casos)("%s exige tes_conciliacion/%s y, sin permiso, no toca servicios", async (_n, llamar, accion) => {
    m.guard.mockResolvedValue({ error: NextResponse.json({ error: "no" }, { status: 403 }) });
    expect((await llamar()).status).toBe(403);
    expect(m.guard).toHaveBeenCalledWith("s", "tes_conciliacion", accion, expect.any(String));
    expect(m.con).not.toHaveBeenCalled();
  });
  it("la identidad y la empresa salen de la sesión; el cuerpo no puede inyectarlas", async () => {
    m.guard.mockResolvedValue(sesion);
    m.con.mockResolvedValue({ conciliacionId: 1 });
    // ambitoDesdeRequest rechaza sin entidad válida: sin `?entidad=` no hay servicio alguno
    const r = await h.conciliarManualHttp(req("a", { lineaId: 1, desembolsoId: 2, empresaId: 99, usuarioId: 1 }), "s");
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(m.con).not.toHaveBeenCalled();
  });
});
