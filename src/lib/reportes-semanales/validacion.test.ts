import { describe, expect, it } from "vitest";
import { MAX_DIAS_RANGO, PAGE_SIZE_DEFECTO, diaDeFecha, validarFiltrosViajes } from "./validacion";

const base = { clienteId: "5", fechaDesde: "2026-12-07", fechaHasta: "2026-12-13" };
const v = (extra: Record<string, string> = {}, quitar: string[] = []) => {
  const p = new URLSearchParams({ ...base, ...extra });
  for (const q of quitar) p.delete(q);
  return validarFiltrosViajes(p);
};
const campos = (r: ReturnType<typeof v>) => (r.ok ? [] : r.errores.map((e) => e.campo));

describe("validarFiltrosViajes", () => {
  it("acepta lo mínimo con valores por defecto", () => {
    const r = v();
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.filtros).toMatchObject({ clienteId: 5, estado: null, reporte: "todos", facturacion: "todos", q: "", page: 1, pageSize: PAGE_SIZE_DEFECTO });
  });
  it("exige cliente, fecha inicial y final", () => {
    expect(campos(v({}, ["clienteId"]))).toContain("clienteId");
    expect(campos(v({}, ["fechaDesde"]))).toContain("fechaDesde");
    expect(campos(v({}, ["fechaHasta"]))).toContain("fechaHasta");
  });
  it.each(["0", "-3", "abc", "1;DROP TABLE x", "1.5", "99999999999", " "])("clienteId inválido %j se rechaza", (c) => {
    expect(campos(v({ clienteId: c }))).toContain("clienteId");
  });
  it("rangos inválidos: fecha inexistente, formato, invertido y demasiado largo", () => {
    expect(campos(v({ fechaDesde: "2026-02-30" }))).toContain("fechaDesde");
    expect(campos(v({ fechaDesde: "07/12/2026" }))).toContain("fechaDesde");
    expect(campos(v({ fechaDesde: "2026-12-13", fechaHasta: "2026-12-07" }))).toContain("fechaHasta");
    expect(campos(v({ fechaDesde: "2026-01-01", fechaHasta: "2026-12-31" }))).toContain("fechaHasta");
  });
  it("el rango máximo es inclusivo", () => {
    expect(v({ fechaDesde: "2026-10-01", fechaHasta: "2026-12-31" }).ok).toBe(true); // 92 días
    expect(MAX_DIAS_RANGO).toBe(92);
    expect(v({ fechaDesde: "2026-10-01", fechaHasta: "2027-01-01" }).ok).toBe(false); // 93
  });
  it("un solo día es válido", () => { expect(v({ fechaDesde: "2026-12-07", fechaHasta: "2026-12-07" }).ok).toBe(true); });
  it("estado: lista cerrada; «Cancelado» no se puede pedir", () => {
    expect(v({ estado: "Cerrado" }).ok).toBe(true);
    expect(v({ estado: "todos" }).ok).toBe(true);
    expect(campos(v({ estado: "Cancelado" }))).toContain("estado");
    expect(campos(v({ estado: "x' OR 1=1" }))).toContain("estado");
  });
  it("filtros de reporte y facturación: listas cerradas", () => {
    expect(v({ reporte: "sin_reporte", facturacion: "borrador" }).ok).toBe(true);
    expect(campos(v({ reporte: "otro" }))).toContain("reporte");
    expect(campos(v({ facturacion: "pagado" }))).toContain("facturacion");
  });
  it("paginación: rechaza (no recorta en silencio) valores fuera de rango", () => {
    for (const page of ["0", "-1", "abc", "10001", "1.2"]) expect(campos(v({ page }))).toContain("page");
    for (const pageSize of ["0", "101", "-5", "x"]) expect(campos(v({ pageSize }))).toContain("pageSize");
    const ok = v({ page: "3", pageSize: "100" });
    expect(ok.ok && ok.filtros.page === 3 && ok.filtros.pageSize === 100).toBe(true);
  });
  it("búsqueda: recorta espacios y limita el largo", () => {
    const ok = v({ q: "  P-123  " });
    expect(ok.ok && ok.filtros.q).toBe("P-123");
    expect(campos(v({ q: "x".repeat(81) }))).toContain("q");
  });
  it("ignora parámetros desconocidos como empresaId (la empresa nunca viene del cliente)", () => {
    const r = v({ empresaId: "999", empresa_id: "999" });
    expect(r.ok && Object.keys(r.filtros)).not.toContain("empresaId");
  });
  it("diaDeFecha valida el calendario real", () => {
    expect(diaDeFecha("2028-02-29")).not.toBeNull();
    expect(diaDeFecha("2026-02-29")).toBeNull();
    expect(diaDeFecha("2026-13-01")).toBeNull();
  });
});
