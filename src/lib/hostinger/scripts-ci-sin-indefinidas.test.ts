/** MIL-ACEL-UAT-02 P0-1 — los scripts de instalación/arnés no pueden referenciar variables indefinidas (`schema is not defined` pasó el `node --check` y solo falló en CI). */
import { ESLint } from "eslint";
import globals from "globals";
import { describe, expect, it } from "vitest";

const ARCHIVOS = ["scripts/ci/integracion/instalador-consolidado.mjs", "scripts/ci/integracion/contabilidad-cierre-navegador.mjs", "scripts/ci/integracion/contabilidad-laboratorio-navegador.mjs", "scripts/ci/lib/leer-sql.mjs", "scripts/ci/lib/diagnostico-mariadb.mjs"];
describe("scripts de CI", () => {
  it("sin identificadores no definidos (no-undef)", async () => {
    const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: [{ files: ["**/*.mjs"], languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.node } }, rules: { "no-undef": "error" } }] });
    const res = await eslint.lintFiles(ARCHIVOS);
    const errores = res.flatMap(r => r.messages.map(m => `${r.filePath}:${m.line} ${m.message}`));
    expect(errores).toEqual([]);
  });
  it("detecta el defecto original (control negativo)", async () => {
    const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: [{ files: ["**/*.mjs"], languageOptions: { ecmaVersion: "latest", sourceType: "module" }, rules: { "no-undef": "error" } }] });
    const [r] = await eslint.lintText("for (const s of [schema]) void s;", { filePath: "scripts/ci/lib/control-negativo.mjs" });
    expect(r.messages.some(m => /'schema' is not defined/.test(m.message))).toBe(true);
  });
});
