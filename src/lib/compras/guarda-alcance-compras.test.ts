import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BASE_COMPRAS, CANDIDATOS_A_RATIFICAR, RUTAS_COMPRAS, archivoProhibido, cambiosPorCommitCompras, violaciones, violacionesNoRatificadas } from "./guarda-alcance-compras";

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

  it.skipIf(!baseDisponible || !process.env.COMPRAS_SALIDA)("INVENTARIO (no afirma nada): lista TODAS las desviaciones reales por commit y archivo, con autor, fecha y si son candidatas listadas", () => {
    const ok = new Set(CANDIDATOS_A_RATIFICAR.map(c => c.commit + c.archivo));
    const info = (c: string) => execFileSync("git", ["log", "-1", "--format=%an|%ad|%s", "--date=short", c], { encoding: "utf8" }).trim();
    writeFileSync(process.env.COMPRAS_SALIDA as string, violaciones(cambiosPorCommitCompras()).map(v => [v.commit, info(v.commit), v.archivo, ok.has(v.commit + v.archivo) ? "CANDIDATO_LISTADO" : "NO_LISTADA"].join("\t")).join("\n") + "\n");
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

  it("CI de historial completo: con COMPRAS_EXIGIR_HISTORIAL=SI la base inmutable DEBE existir (nada se omite en silencio)", () => {
    if (process.env.COMPRAS_EXIGIR_HISTORIAL === "SI") expect(baseDisponible, "el checkout no tiene la base aebfdc1e: fetch-depth 0").toBe(true);
  });

  // Repositorio git temporal y REAL: la base es un commit propio de la prueba (no se toca la referencia histórica ni el repositorio del proyecto).
  describe("cambios futuros, incluso repartidos en varios commits (repositorio temporal)", () => {
    const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }).trim();
    const nuevoRepo = () => { const d = mkdtempSync(join(tmpdir(), "guarda-compras-")); g(d, "init", "-q"); writeFileSync(join(d, "README"), "x"); g(d, "add", "."); g(d, "commit", "-qm", "base"); return { d, base: g(d, "rev-parse", "HEAD") }; };
    const commit = (d: string, archivos: Record<string, string>) => { for (const [f, c] of Object.entries(archivos)) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), c); } g(d, "add", "."); g(d, "commit", "-qm", "c"); return g(d, "rev-parse", "HEAD"); };
    it("un archivo prohibido en el MISMO commit que toca Compras se detecta; un cambio de otro proyecto no se confunde", () => {
      const { d, base } = nuevoRepo();
      try {
        commit(d, { "src/lib/rrhh/otro.ts": "1" });                                         // otro proyecto: no es Compras
        const c2 = commit(d, { "src/lib/compras/a.ts": "1", "src/lib/planillas/p.ts": "1" });   // Compras + planillas
        expect(violaciones(cambiosPorCommitCompras(base, RUTAS_COMPRAS, d))).toEqual([{ commit: c2, archivo: "src/lib/planillas/p.ts" }]);
      } finally { rmSync(d, { recursive: true, force: true }); }
    });
    it("repartido en dos commits de Compras (cada uno con una parte prohibida) se detectan AMBOS; reutilizar el nombre de un candidato en otro commit NO queda ratificado", () => {
      const { d, base } = nuevoRepo();
      try {
        const c1 = commit(d, { "src/lib/compras/a.ts": "1", "sql/migrate-2027-01-x.sql": "-- parte 1" });
        const c2 = commit(d, { "src/components/compras/b.tsx": "1", "sql/migrate-2027-01-x.sql": "-- parte 2" });
        const c3 = commit(d, { "src/lib/compras/c.ts": "1", "sql/preflight-mil-cont04-recepcion-candidato.sql": "-- reutiliza el nombre del candidato" });
        const v = violacionesNoRatificadas(cambiosPorCommitCompras(base, RUTAS_COMPRAS, d), CANDIDATOS_A_RATIFICAR);
        expect(v).toEqual([{ commit: c1, archivo: "sql/migrate-2027-01-x.sql" }, { commit: c2, archivo: "sql/migrate-2027-01-x.sql" }, { commit: c3, archivo: "sql/preflight-mil-cont04-recepcion-candidato.sql" }].sort((a, b) => (a.commit + a.archivo).localeCompare(b.commit + b.archivo)));
      } finally { rmSync(d, { recursive: true, force: true }); }
    });
    it("un commit de Compras limpio y SQL autorizado por nombre exacto no producen violaciones", () => {
      const { d, base } = nuevoRepo();
      try {
        commit(d, { "src/lib/compras/a.ts": "1", "sql/schema.sql": "-- autorizado" });
        expect(violaciones(cambiosPorCommitCompras(base, RUTAS_COMPRAS, d))).toEqual([]);
      } finally { rmSync(d, { recursive: true, force: true }); }
    });
    it("la base inmutable ausente hace FALLAR la consulta (no devuelve vacío en silencio)", () => {
      const { d } = nuevoRepo();
      try { expect(() => cambiosPorCommitCompras("0".repeat(40), RUTAS_COMPRAS, d)).toThrow(); } finally { rmSync(d, { recursive: true, force: true }); }
    });
  });
});
