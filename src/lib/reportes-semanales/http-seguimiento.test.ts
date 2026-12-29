import { describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { responderSeguimiento, type DepsSeg } from "./http-seguimiento";
import { csvSeguimiento, csvServicios } from "./seguimiento-csv";
import type { FilaSeg } from "./seguimiento";

const ok = { session: { id: 7 }, empresa: { id: 3 }, entidadIds: [10] };
const fila = (): FilaSeg => ({ clienteId: 1, cliente: "=HYPERLINK(\"x\")", viajes: { planificados: 3, ejecutados: 2, pendientesEjecucion: 1, cancelados: 0, sinEntidadFiscal: 0 }, servicios: { sinReportar: 1, incorporados: 1, enBorrador: 0, enRevision: 1, aprobadosSinFacturar: 0, facturaBorrador: 0, facturados: 0, facturaFueraAlcance: 0 }, reportes: { borrador: 0, enRevision: 1, aprobados: 0 }, facturas: { borrador: 0, emitidas: 1, pendientesCertificacion: 1, conViajesOtroPeriodo: 0, conSaldo: 1 }, porMoneda: { GTQ: { aprobado: "10.00", aprobadoSinFacturar: "0.00", facturadoEmitido: "10.00", cobrado: "4.00", anticipado: "0.00", ajusteNotas: "0.00", compensado: "0.00", saldoFactura: "6.00", otrosPeriodos: { facturas: 0, total: "0.00", saldo: "0.00" }, saldo: "6.00", antiguedad: { "0-15": "6.00", "16-30": "0.00", "31-60": "0.00", "61-90": "0.00", "90+": "0.00" } }, USD: { aprobado: "1.00", aprobadoSinFacturar: "1.00", facturadoEmitido: "0.00", cobrado: "0.00", anticipado: "0.00", ajusteNotas: "0.00", compensado: "0.00", saldoFactura: "0.00", otrosPeriodos: { facturas: 0, total: "0.00", saldo: "0.00" }, saldo: "0.00", antiguedad: { "0-15": "0.00", "16-30": "0.00", "31-60": "0.00", "61-90": "0.00", "90+": "0.00" } } } });
const mk = (guard: unknown, s: Partial<DepsSeg["servicio"]> = {}): DepsSeg => ({ guard: (async () => guard) as never, pool: (() => ({})) as never, servicio: { seguimientoClientes: vi.fn(), serviciosSeguimiento: vi.fn(), ...s } as never });
const q = "http://x/a?desde=2026-12-01&hasta=2026-12-31";

describe("HTTP seguimiento", () => {
  it("el actor sale de la sesión; vista, ids y paginación se validan antes de consultar", async () => {
    const svc = vi.fn(async () => ({ ok: true, filas: [], total: 0, page: 1, pageSize: 25, totalPaginas: 1, corte: "2026-12-28", entidades: [] }));
    const g = vi.fn(async () => ok); const d = { ...mk(ok, { seguimientoClientes: svc as never }), guard: g as never };
    expect((await responderSeguimiento("e", `${q}&clienteId=abc`, d)).status).toBe(400); expect((await responderSeguimiento("e", `${q}&vista=otra`, d)).status).toBe(400); expect((await responderSeguimiento("e", `${q}&page=0`, d)).status).toBe(400);
    expect(svc).not.toHaveBeenCalled();
    const r = await responderSeguimiento("e", `${q}&clienteId=4&moneda=gtq`, d); expect(r.status).toBe(200); expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(g).toHaveBeenCalledWith("e", "ver_reportes"); expect(g).toHaveBeenCalledWith("e", "ver_tarifas");
    expect(svc).toHaveBeenCalledWith(expect.anything(), { usuarioId: 7, empresaId: 3, entidadIds: [10], entidadMontosIds: [10] }, expect.objectContaining({ clienteId: 4, moneda: "GTQ", desde: "2026-12-01" }));
  });
  it("sin permiso devuelve la negativa del guard; el CSV exige exportar_reportes y no pide la sesión del cliente", async () => {
    const svc = vi.fn(); const den = mk({ error: NextResponse.json({}, { status: 403 }) }, { seguimientoClientes: svc as never });
    expect((await responderSeguimiento("e", q, den)).status).toBe(403); expect(svc).not.toHaveBeenCalled();
    const g = vi.fn(async () => ok); const d = { ...mk(ok, { seguimientoClientes: (async () => ({ ok: true, filas: [fila()], total: 1, page: 1, pageSize: 100, totalPaginas: 1, corte: "2026-12-28" })) as never }), guard: g as never };
    const r = await responderSeguimiento("e", `${q}&formato=csv`, d); expect(g).toHaveBeenCalledWith("e", "exportar_reportes");
    expect(r.headers.get("content-type")).toContain("text/csv"); expect(await r.text()).toContain("Cliente");
  });
  it("excepciones: pasa soloExcepciones y errores de validación del servicio ⇒ 400", async () => {
    const svc = vi.fn(async () => ({ ok: false, codigo: "VALIDACION", mensaje: "Período no válido" })); const d = mk(ok, { serviciosSeguimiento: svc as never });
    expect((await responderSeguimiento("e", `${q}&vista=excepciones`, d)).status).toBe(400);
    expect(svc).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), { soloExcepciones: true });
  });
});
describe("CSV de seguimiento", () => {
  it("una fila por cliente y moneda, sin mezclar monedas y con celdas neutralizadas", () => {
    const t = csvSeguimiento([fila()], { desde: "2026-12-01", hasta: "2026-12-31", corte: "2026-12-28" }).split("\r\n").filter(Boolean);
    expect(t).toHaveLength(3); expect(t[1]).toContain(",GTQ,10.00,"); expect(t[2]).toContain(",USD,1.00,"); expect(t[1]).toContain("\"'=HYPERLINK");
  });
  it("servicios: encabezado y fila", () => {
    const t = csvServicios([{ planId: 1, codigo: "V-1", clienteId: 1, cliente: "C", fecha: "2026-12-01", estadoViaje: "Cerrado", etapa: "SIN_REPORTAR", diasDesdeServicio: 27, reporteId: null, reporteNumero: null, reporteEstado: null, facturaId: null, facturaNumero: null, facturaEstado: null, importe: null, moneda: null }]);
    expect(t).toContain("SIN_REPORTAR"); expect(t.split("\r\n").filter(Boolean)).toHaveLength(2);
  });
  it("vista=control: usa el servicio del centro de control con permiso de lectura y no admite CSV", async () => {
    const cc = vi.fn(async () => ({ ok: true, montos: "NINGUNO", indicadores: [] })); const g = vi.fn(async () => ok); const d = { ...mk(ok, {}), guard: g as never, servicio: { ...mk(ok, {}).servicio, centroControl: cc as never } } as never;
    const r = await responderSeguimiento("e", `${q}&vista=control`, d); expect(r.status).toBe(200); expect(cc).toHaveBeenCalledTimes(1); expect(g).toHaveBeenCalledWith("e", "ver_reportes");
    expect((await responderSeguimiento("e", `${q}&vista=control&formato=csv`, d)).status).toBe(400);
  });
});
