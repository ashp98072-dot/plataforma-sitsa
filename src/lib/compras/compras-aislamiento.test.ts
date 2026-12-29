import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// B06 P2 — evidencia EQUIVALENTE y AUTÓNOMA (no depende de commits históricos) del requisito funcional que protegía la guarda
// «ajuste transversal sin SQL, RRHH, programación ni credenciales» de requerimiento-ui.test.ts: el módulo Compras no depende de RRHH, planillas,
// portales de proveedores ni Programación (salvo utilidades compartidas de exportación y fechas) y no contiene credenciales ni borrado físico de requerimientos.
const RAIZ = process.cwd();
const DIRS = ["src/lib/compras", "src/app/e/[slug]/compras", "src/app/api/empresas/[slug]/compras"];
function archivos(d: string): string[] {
  const abs = path.join(RAIZ, d); let out: string[] = [];
  try { for (const n of readdirSync(abs)) { const p = path.join(abs, n); const rel = path.join(d, n); out = statSync(p).isDirectory() ? out.concat(archivos(rel)) : out.concat(/\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [rel] : []); } } catch { /* directorio ausente */ }
  return out;
}
const UTILIDADES_COMPARTIDAS = new Set(["@/lib/rrhh/export-files", "@/lib/rrhh/dates"]);
const PROHIBIDO = /^@\/(lib\/(rrhh|planillas|portales-proveedores|tms\/programacion)|app\/(e\/\[slug\]\/(rrhh|programacion)|portal))/;

describe("Compras: aislamiento de módulos y credenciales", () => {
  const todos = DIRS.flatMap(archivos);
  it("hay código de Compras que revisar", () => { expect(todos.length).toBeGreaterThan(10); });
  it("no importa RRHH, planillas, portales de proveedores ni Programación (salvo utilidades compartidas explícitas)", () => {
    const infracciones: string[] = [];
    for (const f of todos) {
      const src = readFileSync(path.join(RAIZ, f), "utf8");
      for (const m of src.matchAll(/from\s+["']([^"']+)["']/g)) if (PROHIBIDO.test(m[1]) && !UTILIDADES_COMPARTIDAS.has(m[1])) infracciones.push(`${f} → ${m[1]}`);
    }
    expect(infracciones).toEqual([]);
  });
  it("no contiene credenciales literales ni lee secretos del entorno", () => {
    const infracciones: string[] = [];
    for (const f of todos) {
      const src = readFileSync(path.join(RAIZ, f), "utf8");
      if (/process\.env\.[A-Z0-9_]*(PASSWORD|SECRET|TOKEN|API_KEY)/.test(src) || /(password|secret|api[_-]?key)\s*[:=]\s*["'][^"']{6,}["']/i.test(src)) infracciones.push(f);
    }
    expect(infracciones).toEqual([]);
  });
  it("el modelo de requerimientos no borra físicamente ni escribe archivos, y la ruta [id] no expone DELETE", () => {
    const modelo = readFileSync(path.join(RAIZ, "src/lib/compras/requerimientos.ts"), "utf8");
    expect(modelo).not.toMatch(/DELETE FROM compras_requerimientos\b|writeFile|unlink|UPDATE compras_linea_documentos/);
    expect(readFileSync(path.join(RAIZ, "src/app/api/empresas/[slug]/compras/requerimientos/[id]/route.ts"), "utf8")).not.toContain("function DELETE");
  });
});
