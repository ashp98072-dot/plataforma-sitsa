import { describe, expect, it } from "vitest";
import { origenDestinoDeParadas } from "./origen-destino-paradas";

describe("H17 origen y destino desde las paradas programadas", () => {
  it("origen = primera Carga; destino = ÚLTIMA entrega/descarga por orden (aunque lleguen desordenadas)", () => {
    const r = origenDestinoDeParadas([
      { orden: 3, tipo: "Entrega", lugar_nombre: "Club Zona 10" }, { orden: 1, tipo: "Carga", lugar_nombre: "CEDIS Palín" }, { orden: 2, tipo: "Descarga", lugar_nombre: "Club Escuintla" },
    ]);
    expect(r).toMatchObject({ origen: "CEDIS Palín", destino: "Club Zona 10", fuenteOrigen: "paradas", fuenteDestino: "paradas" });
  });
  it("las paradas mandan sobre el lugar legado del plan; sin paradas se usa el legado", () => {
    expect(origenDestinoDeParadas([{ orden: 1, tipo: "Entrega", lugar_nombre: "Club A" }], { origen: "Bodega", destino: "Viejo" })).toMatchObject({ origen: "Bodega", fuenteOrigen: "plan", destino: "Club A", fuenteDestino: "paradas" });
    expect(origenDestinoDeParadas([], { origen: "Bodega", destino: "Viejo" })).toMatchObject({ origen: "Bodega", destino: "Viejo", fuenteDestino: "plan" });
  });
  it("sin dato real queda null (nunca se inventa ni se usa el cliente); ignora paradas con nombre vacío", () => {
    expect(origenDestinoDeParadas([{ orden: 1, tipo: "Entrega", lugar_nombre: "  " }])).toEqual({ origen: null, destino: null, fuenteOrigen: null, fuenteDestino: null });
  });
});
