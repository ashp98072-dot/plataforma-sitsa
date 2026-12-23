import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BASE_COMPRAS, CANDIDATOS_A_RATIFICAR, RUTAS_COMPRAS, archivoProhibido, cambiosPorCommitCompras, violaciones } from "./guarda-alcance-compras";

/** MIL-CONSOL-20 P1-A: candidato de guarda por commit de Compras. No reemplaza a las guardas heredadas; ver guarda-alcance-compras.ts. */
// El checkout de CI es superficial (sin la base aebfdc1e): las pruebas que necesitan el historial se OMITEN allí y corren en clon completo. Ampliar el checkout de CI activaría además
// pruebas ajenas hoy omitidas (Flota, programación) que fallan por otros proyectos; no se hace en esta entrega (MIL-CONSOL-20 P1-A).
const baseDisponible = (() => { try { execFileSync("git", ["cat-file", "-e", `${BASE_COMPRAS}^{commit}`], { stdio: "ignore" }); return true; } catch { return false; } })();
describe("guarda de alcance de Compras (candidato por commit)", () => {
  it.skipIf(!baseDisponible)("la referencia es el SHA inmutable de la base histórica y existe en el historial", () => {
    expect(execFileSync("git", ["cat-file", "-t", BASE_COMPRAS], { encoding: "utf8" }).trim()).toBe("commit");
    expect(RUTAS_COMPRAS.length).toBe(4);
  });

  it("la referencia es el SHA inmutable de la base histórica", () => { expect(BASE_COMPRAS).toBe("aebfdc1ee46f6fe2bac4b80612db928e0a10c71b"); expect(RUTAS_COMPRAS.length).toBe(4); });

  it("NEGATIVAS: detecta RRHH, planillas, portales de proveedores, programación y SQL no autorizado; permite lo autorizado por nombre exacto", () => {
    for (const p of ["src/lib/rrhh/config.ts", "src/app/e/x/rrhh/page.tsx", "src/lib/planillas/calculo.ts", "src/app/api/empresas/[slug]/portales-proveedores/route.ts", "src/app/e/[slug]/programacion/page.tsx", "sql/migrate-2026-12-nuevo.sql", "sql/schema.sql.bak", "sql/migrate-2026-09-cotizaciones-costeo.sql.malicioso".replace(".malicioso", "x")])
      expect(archivoProhibido(p), p).toBe(true);
    for (const p of ["sql/schema.sql", "sql/migrate-2026-09-cotizaciones-costeo.sql", "sql/preflight-2026-09-cotizaciones-costeo.sql", "sql/migrate-2026-08-compras-documentos-linea-tipo.sql", "src/lib/compras/requerimientos.ts", "docs/algo.md"])
      expect(archivoProhibido(p), p).toBe(false);
  });

  it("NEGATIVAS: un commit de Compras futuro que toque un área prohibida produce una violación nueva distinta de los candidatos", () => {
    const simulado = { abc123: ["src/lib/compras/x.ts", "src/lib/rrhh/nuevo.ts"], def456: ["sql/migrate-2027-01-compras.sql"], ok789: ["src/lib/compras/y.ts", "sql/schema.sql"] };
    expect(violaciones(simulado)).toEqual([{ commit: "abc123", archivo: "src/lib/rrhh/nuevo.ts" }, { commit: "def456", archivo: "sql/migrate-2027-01-compras.sql" }]);
    const conCandidatos = { ...simulado, [CANDIDATOS_A_RATIFICAR[0].commit]: [CANDIDATOS_A_RATIFICAR[0].archivo] };
    expect(violaciones(conCandidatos)).not.toEqual(CANDIDATOS_A_RATIFICAR.slice(0, 1));
  });

  it.skipIf(!baseDisponible)("HISTORIAL REAL: las únicas desviaciones de los commits de Compras posteriores a la base son EXACTAMENTE las cuatro pendientes de ratificar (si aparece otra, falla)", () => {
    expect(violaciones(cambiosPorCommitCompras())).toEqual([...CANDIDATOS_A_RATIFICAR].sort((a, b) => (a.commit + a.archivo).localeCompare(b.commit + b.archivo)));
  });

  it("los candidatos son SQL de SOLO LECTURA (sin DDL ni DML) — evidencia para la ratificación", () => {
    for (const f of new Set(CANDIDATOS_A_RATIFICAR.map(c => c.archivo))) expect(readFileSync(f, "utf8"), f).not.toMatch(/^\s*(CREATE|ALTER|DROP|TRUNCATE|INSERT|UPDATE|DELETE)\b/im);
  });

  it("las dos guardas heredadas siguen presentes y sin debilitar (la comparación contra la base y sus aserciones no se tocaron)", () => {
    for (const [f, aserto] of [["src/lib/compras/contratos.test.ts", "git\", [\"diff\", \"--name-only\", \"aebfdc1ee46f6fe2bac4b80612db928e0a10c71b\"]"], ["src/lib/compras/requerimiento-ui.test.ts", "git\", [\"diff\", \"--name-only\", \"aebfdc1ee46f6fe2bac4b80612db928e0a10c71b\"]"]] as const)
      expect(readFileSync(f, "utf8")).toContain(aserto);
  });
});
