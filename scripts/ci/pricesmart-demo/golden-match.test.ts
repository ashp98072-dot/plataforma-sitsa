import { describe, expect, it } from "vitest";
import { pendientesDeLaOrden } from "./golden-match";

const fila = (o: Record<string, unknown>) => ({ estado: "BLOQUEADA", id: "2CFE47105DB24E4BA0404529411E5A15", intentos: 2, referencia: "PSeb3c4a0710", ultimoResultado: "ORDER_NOT_ELIGIBLE", ...o });

describe("CIERRE-04 — coincidencia exacta de la bandeja (regresión de la intermitencia golden-responses:62)", () => {
  it("una fila AJENA cuyo JSON contiene el dígito de la solicitud o parte del identificador NO se confunde con la orden", () => {
    for (const solId of [1, 2, 4, 5, 7, 10, 47]) expect(pendientesDeLaOrden([fila({})], "PS-GOLDEN-0001", solId), `solId=${solId}`).toEqual([]);
    expect(pendientesDeLaOrden([fila({ referencia: "PS-GOLDEN-00011" })], "PS-GOLDEN-0001", 9)).toEqual([]);   // prefijo/subcadena de la referencia: tampoco
  });
  it("una fila PROPIA siempre se detecta (por referencia exacta o por solicitudId exacto): el contrato no se debilita", () => {
    expect(pendientesDeLaOrden([fila({ referencia: "PS-GOLDEN-0001" })], "PS-GOLDEN-0001", 9)).toHaveLength(1);
    expect(pendientesDeLaOrden([fila({ solicitudId: 9 })], "PS-GOLDEN-0001", 9)).toHaveLength(1);
    expect(pendientesDeLaOrden([fila({ solicitudId: "9" })], "PS-GOLDEN-0001", 9)).toHaveLength(1);
    expect(pendientesDeLaOrden([fila({ solicitudId: 19 })], "PS-GOLDEN-0001", 9)).toEqual([]);
  });
  it("mezcla de filas: solo devuelve las propias", () => {
    const r = pendientesDeLaOrden([fila({}), fila({ referencia: "X" }), fila({ referencia: "PS-GOLDEN-0001", id: "A" })], "PS-GOLDEN-0001", 3);
    expect(r).toHaveLength(1); expect(r[0].id).toBe("A");
  });
});
