import { describe, expect, it } from "vitest";
import { crearGuardaPeticiones } from "./pricesmart-peticiones";
import { evaluarFrescura } from "./pricesmart-alertas";

describe("guarda de peticiones del panel (cambio de empresa)", () => {
  it("una respuesta tardía de la empresa anterior NO escribe tras cambiar de empresa", () => {
    const g = crearGuardaPeticiones(); const aEmpresaA = g.iniciar();
    g.invalidar();                                  // cambio de empresa
    const aEmpresaB = g.iniciar();
    expect(g.vigente(aEmpresaA)).toBe(false);        // llega tarde: se descarta
    expect(g.vigente(aEmpresaB)).toBe(true);
  });
  it("solo la petición más reciente es vigente (respuestas desordenadas)", () => {
    const g = crearGuardaPeticiones(); const p1 = g.iniciar(); const p2 = g.iniciar();
    expect(g.vigente(p1)).toBe(false); expect(g.vigente(p2)).toBe(true);
  });
  it("invalidar sin nueva petición deja TODO descartado (nada en vuelo puede escribir)", () => {
    const g = crearGuardaPeticiones(); const p = g.iniciar(); g.invalidar(); expect(g.vigente(p)).toBe(false);
  });
});

describe("antigüedad independiente de las respuestas HTTP", () => {
  it("con el reloj propio avanzando y SIN respuestas nuevas, los datos pasan a «antiguo» (no se queda fresco indefinidamente)", () => {
    const ultimaOk = Date.parse("2026-12-04T12:00:00Z");
    expect(evaluarFrescura(ultimaOk, false, ultimaOk + 60_000).desactualizado).toBe(false);
    expect(evaluarFrescura(ultimaOk, false, ultimaOk + 200_000)).toMatchObject({ desactualizado: true, motivo: "ANTIGUO" });
  });
});
