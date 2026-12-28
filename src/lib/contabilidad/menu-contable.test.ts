/** MIL-ACEL-UAT-01 P1-4/5/6 — menú único de Contabilidad, permisos y pestaña activa. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MENU_CONTABLE, itemActivo, itemVisible } from "./menu-contable";
import { agrupar } from "@/components/contabilidad/pestanas-agrupadas";

const todos = MENU_CONTABLE.flatMap(g => g.items.map(i => i.href));
describe("menú contable", () => {
  it("sin hrefs duplicados y cubre todas las pantallas que antes colgaban de la portada", () => {
    expect(new Set(todos).size).toBe(todos.length);
    for (const h of ["/bancos", "/tesoreria", "/centros-costo", "/monedas", "/reportes-fiscales", "/migracion", "/reportes-financieros", "/migracion-neutral", "/notas-fiscales", "/activos-presupuestos", "/operaciones", "/numeraciones", "/catalogo-grupos", "/roles-cuentas", "/flujo-efectivo", "/importacion-extractos", "/estados-entre-entidades", "/devoluciones-compra", "/ajustes", "/reconciliacion-fiscal", "/tesoreria-adjuntos", "/estados", "/cxc", "/cxp", "/reportes", "/calendario", "/periodos", "/configuracion", "/entidades"]) expect(todos).toContain(h);
  });
  it("la portada ya no tiene los 22 enlaces dispersos", () => {
    expect(readFileSync("src/app/e/[slug]/contabilidad/page.tsx", "utf8").match(/<a className="underline" href=\{`\/e\/\$\{encodeURIComponent\(slug\)\}\/contabilidad\//g) ?? []).toHaveLength(0);
  });
  it("permisos: sin permiso no se ve el enlace; Admin lo ve todo; sin clave de permiso siempre visible", () => {
    const cxc = MENU_CONTABLE.flatMap(g => g.items).find(i => i.href === "/cxc")!;
    expect(itemVisible(cxc, () => false, false)).toBe(false); expect(itemVisible(cxc, f => f === "cxc_cuentas", false)).toBe(true); expect(itemVisible(cxc, () => false, true)).toBe(true);
    expect(itemVisible({ href: "/x", texto: "x" }, () => false, false)).toBe(true);
    const rep = MENU_CONTABLE.flatMap(g => g.items).find(i => i.href === "/reportes")!;
    expect(itemVisible(rep, f => f === "contabilidad_mayor", false)).toBe(true);
  });
  it("activo: coincidencia exacta, prefijo por segmento y la ruta más específica gana", () => {
    const s = "kt"; const b = "/e/kt/contabilidad";
    expect(itemActivo(s, b, "", todos)).toBe(true); expect(itemActivo(s, `${b}/cxc`, "", todos)).toBe(false);
    expect(itemActivo(s, `${b}/cxc`, "/cxc", todos)).toBe(true); expect(itemActivo(s, `${b}/cxc/x`, "/cxc", todos)).toBe(true);
    expect(itemActivo(s, `${b}/reportes-fiscales`, "/reportes", todos)).toBe(false); expect(itemActivo(s, `${b}/reportes-fiscales`, "/reportes-fiscales", todos)).toBe(true);
    expect(itemActivo(s, `${b}/tesoreria-adjuntos`, "/tesoreria", todos)).toBe(false);
  });
});
describe("pestañas agrupadas", () => {
  it("no pierde ni renombra pestañas: lo no agrupado cae en «Otras»", () => {
    const g = agrupar(["A", "B", "C"], [{ titulo: "X", tabs: ["B", "Z"] }]);
    expect(g).toEqual([{ titulo: "X", tabs: ["B"] }, { titulo: "Otras", tabs: ["A", "C"] }]);
  });
  for (const [f, re] of [["tesoreria-client.tsx", /const TABS = (\[[^\]]+\])/], ["operaciones-pantalla.tsx", /const TABS = (\[[^\]]+\])/]] as const) {
    it(`${f}: todas las pestañas aparecen en algún grupo`, () => {
      const src = readFileSync(`src/components/contabilidad/${f}`, "utf8"), tabs: string[] = JSON.parse(src.match(re)![1]);
      const bloque = src.match(/GRUPOS_[A-Z]+: readonly GrupoPestanas\[\] = \[([\s\S]*?)\n\];/)![1], enGrupos = [...bloque.matchAll(/"([^"]+)"/g)].map(m => m[1]).filter(t => tabs.includes(t));
      expect(new Set(enGrupos)).toEqual(new Set(tabs));
    });
  }
  it("el estilo activo usa el acento del tema (claro y oscuro) y se aplica a Diario/Mayor/Balance, Tesorería y CxC", () => {
    expect(readFileSync("src/components/contabilidad/pestanas-agrupadas.tsx", "utf8")).toMatch(/CLASE_PESTANA_ACTIVA = "[^"]*bg-\[var\(--accent\)\][^"]*text-white/);
    for (const f of ["reportes-client.tsx", "cxc-client.tsx", "lab-shell.tsx", "tesoreria-client.tsx"]) expect(readFileSync(`src/components/contabilidad/${f}`, "utf8")).toMatch(/clasePestana|PestanasAgrupadas/);
  });
});
