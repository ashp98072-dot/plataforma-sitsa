import { describe, expect, it } from "vitest";
import { calcularAlertas, evaluarFrescura, textoDiagnostico, UMBRALES_POR_DEFECTO as U } from "./pricesmart-alertas";
import type { PriceSmartBandejaUi, PriceSmartOrigenUi, PriceSmartPendienteUi } from "./pricesmart-bandeja-ui";

const AHORA = Date.parse("2026-12-04T12:00:00Z");
const iso = (msAtras: number) => new Date(AHORA - msAtras).toISOString();
const pend = (o: Partial<PriceSmartPendienteUi>): PriceSmartPendienteUi => ({ id: "A", referencia: "R1", estado: "PENDIENTE", intentos: 1, ultimoResultado: null, ultimoDetalle: null, proximoIntento: iso(-60_000), reconocidoPor: null, reconocidoEn: null, ...o });
const band = (pendientes: PriceSmartPendienteUi[], origen: PriceSmartOrigenUi[] = []): PriceSmartBandejaUi => ({ enabled: true, origen, pendientes });

describe("alertas operativas de PriceSmart", () => {
  it("deshabilitado o entrada inválida ⇒ sin alertas (no inventa estado)", () => {
    expect(calcularAlertas({ enabled: false }, AHORA).total).toBe(0);
    expect(calcularAlertas(undefined as never, AHORA).total).toBe(0);
  });
  it("clasifica por estado y umbral, una alerta por elemento, y ordena por gravedad", () => {
    const r = calcularAlertas(band([
      pend({ id: "1", estado: "AGOTADA", intentos: 8 }), pend({ id: "2", estado: "BLOQUEADA" }), pend({ id: "3", intentos: 3 }),
      pend({ id: "4", proximoIntento: iso(U.reintentoVencidoMs + 120_000) }), pend({ id: "5", intentos: 1 }),
    ]), AHORA);
    expect(r.alertas.map((a) => a.tipo)).toEqual(["REINTENTOS_AGOTADOS", "EVENTO_BLOQUEADO", "REINTENTO_VENCIDO", "REINTENTOS_ALTOS", "ORDEN_PENDIENTE"]);
    expect(r.porSeveridad).toEqual({ CRITICA: 1, ALTA: 1, MEDIA: 2, BAJA: 1 }); expect(r.total).toBe(5);
  });
  it("lo reconocido por una persona no alerta pero se cuenta", () => {
    const r = calcularAlertas(band([pend({ estado: "BLOQUEADA", reconocidoEn: iso(1000), reconocidoPor: "ana" })]), AHORA);
    expect(r.total).toBe(0); expect(r.reconocidas).toBe(1);
  });
  it("cancelaciones sin resolver escalan con la antigüedad; las resueltas no alertan", () => {
    const o = (id: number, edad: number | null, pendiente = true) => ({ solicitudId: id, cancelacionSolicitadaEn: edad == null ? null : iso(edad), cancelacionPendiente: pendiente });
    const r = calcularAlertas({ enabled: true, pendientes: [], origen: [o(1, 60_000), o(2, U.cancelacionAltaMs), o(3, U.cancelacionCriticaMs), o(4, null), o(5, 1e9, false)] }, AHORA);
    expect(Object.fromEntries(r.alertas.map((a) => [a.clave, a.severidad]))).toEqual({ "canc:3": "CRITICA", "canc:2": "ALTA", "canc:1": "MEDIA", "canc:4": "MEDIA" });
  });
  it("el diagnóstico no incluye detalles de resultado ni datos del TMS", () => {
    const r = calcularAlertas(band([pend({ estado: "BLOQUEADA", ultimoDetalle: "dato-sensible-del-tms", ultimoResultado: "X" })]), AHORA);
    const t = textoDiagnostico(r, "2026-12-04T12:00:00Z"); expect(t).toContain("EVENTO_BLOQUEADO R1"); expect(t).not.toContain("dato-sensible");
  });
  it("carga sintética acotada: 20 000 elementos se evalúan en bien menos de 1 s", () => {
    const filas = Array.from({ length: 20_000 }, (_, i) => pend({ id: String(i), referencia: `R${i}`, estado: (["PENDIENTE", "BLOQUEADA", "AGOTADA"] as const)[i % 3], intentos: i % 9 }));
    const t0 = performance.now(); const r = calcularAlertas(band(filas), AHORA); const dt = performance.now() - t0;
    expect(r.total).toBe(20_000); expect(dt).toBeLessThan(1000);
  });
  it("frescura: nunca cargado, fallo de refresco y datos antiguos se marcan desactualizados; lo reciente no", () => {
    expect(evaluarFrescura(null, false, AHORA)).toMatchObject({ desactualizado: true, motivo: "NUNCA" });
    expect(evaluarFrescura(AHORA - 1000, true, AHORA)).toMatchObject({ desactualizado: true, motivo: "FALLO_REFRESCO", ultimaActualizacionMs: AHORA - 1000 });
    expect(evaluarFrescura(AHORA - 181_000, false, AHORA)).toMatchObject({ desactualizado: true, motivo: "ANTIGUO" });
    expect(evaluarFrescura(AHORA - 60_000, false, AHORA)).toMatchObject({ desactualizado: false, motivo: null });
  });
});
