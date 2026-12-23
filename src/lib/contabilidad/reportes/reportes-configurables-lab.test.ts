import { describe, expect, it } from "vitest";
import { transformar, validarConfiguracion } from "./reportes-configurables-lab";

const base = { fuente: "BALANCE", columnas: ["codigo", "nombre", "debito", "credito", "tipo"], parametros: {} };
const filas = [
  { codigo: "1101", nombre: "Caja", tipo: "ACTIVO", nivel: 3, debito: "100.10", credito: "0.00", saldoInicial: null, saldoFinal: null, saldoFinalDeudor: null, saldoFinalAcreedor: null },
  { codigo: "2101", nombre: "Proveedores", tipo: "PASIVO", nivel: 3, debito: "0.00", credito: "50.20", saldoInicial: null, saldoFinal: null, saldoFinalDeudor: null, saldoFinalAcreedor: null },
  { codigo: "1102", nombre: "Bancos", tipo: "ACTIVO", nivel: 3, debito: "0.20", credito: "0.10", saldoInicial: null, saldoFinal: null, saldoFinalDeudor: null, saldoFinalAcreedor: null },
];
describe("N09 reportes configurables (puro)", () => {
  it("rechaza SQL, columnas/fuentes/operadores fuera de catálogo y parámetros ajenos", () => {
    for (const mal of [null, [], { ...base, fuente: "cont_asientos" }, { ...base, columnas: ["codigo; DROP TABLE x"] }, { ...base, columnas: [] }, { ...base, columnas: ["codigo", "codigo"] },
      { ...base, parametros: { sql: "1" } }, { ...base, filtros: [{ columna: "debito", op: "CONTIENE", valor: "1" }] }, { ...base, filtros: [{ columna: "codigo", op: "LIKE", valor: "1" }] },
      { ...base, orden: { columna: "x", direccion: "ASC" } }, { ...base, agruparPor: "debito" }, { ...base, agruparPor: "nivel" }, { ...base, parametros: { desde: "2026-13-40" } }, { fuente: "MAYOR", columnas: ["debe"], parametros: {} },
      { ...base, filtros: [{ columna: "debito", op: "GT", valor: "1; DROP" }] }, { fuente: "__proto__", columnas: ["a"] }, { ...base, columnas: ["constructor"] }])
      expect(() => validarConfiguracion(mal), JSON.stringify(mal)).toThrow();
  });
  it("filtra, ordena, agrupa y suma con Decimal exacto", () => {
    const cfg = validarConfiguracion({ ...base, filtros: [{ columna: "debito", op: "GTE", valor: "0.10" }], orden: { columna: "debito", direccion: "DESC" }, agruparPor: "tipo", totales: true });
    const r = transformar(cfg, filas);
    expect(r.filas.map(f => f.codigo)).toEqual(["1101", "1102"]);
    expect(r.totales).toEqual({ debito: "100.30", credito: "0.10" });
    expect(r.grupos).toEqual([{ clave: "ACTIVO", filas: 2, sumas: { debito: "100.30", credito: "0.10" } }]);
    expect(Object.keys(r.filas[0])).toEqual(cfg.columnas);
    expect(r.filasFuente).toBe(3);
  });
  it("solo muestra columnas elegidas y no altera el origen", () => {
    const copia = JSON.stringify(filas);
    const r = transformar(validarConfiguracion({ ...base, columnas: ["nombre"], filtros: [{ columna: "nombre", op: "CONTIENE", valor: "ban" }] }), filas);
    expect(r.filas).toEqual([{ nombre: "Bancos" }]); expect(JSON.stringify(filas)).toBe(copia);
  });
});
