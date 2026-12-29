import { describe, expect, it } from "vitest";
import { ErrorHttp, rechazoDefinitivo } from "./rechazo-partida";

// UAT-04: la recuperación local de una partida solo se descarta ante un rechazo DEFINITIVO del servidor; ante cualquier resultado incierto se conserva.
describe("rechazoDefinitivo (partida pendiente)", () => {
  it.each<[number, string | undefined, string]>([
    [400, undefined, "validación del asiento"], [403, undefined, "sin permiso"], [404, undefined, "entidad inexistente"], [422, undefined, "validación"],
    [409, "PERIODO_CERRADO", "período cerrado (ErrorPeriodo 409 con código)"], [409, "TRANSICION_INVALIDA", "estado del período"],
  ])("%i %s ⇒ definitivo (%s)", (status: number, codigo: string | undefined, _caso: string) => { expect(rechazoDefinitivo(new ErrorHttp("x", status, codigo))).toBe(true); });
  it.each<[number, string | undefined, string]>([
    [409, undefined, "número duplicado / bloqueo transitorio sin código"], [500, undefined, "no se pudo confirmar"], [502, undefined, "proxy"], [503, "MIGRACION_PENDIENTE", "servicio no disponible"],
    [408, undefined, "tiempo agotado"], [429, undefined, "límite de peticiones"],
  ])("%i %s ⇒ incierto: la partida se CONSERVA (%s)", (status: number, codigo: string | undefined, _caso: string) => { expect(rechazoDefinitivo(new ErrorHttp("x", status, codigo))).toBe(false); });
  it("un error de red (sin respuesta) o cualquier otra excepción es incierto", () => {
    expect(rechazoDefinitivo(new TypeError("Failed to fetch"))).toBe(false); expect(rechazoDefinitivo("x")).toBe(false); expect(rechazoDefinitivo(null)).toBe(false);
  });
});
