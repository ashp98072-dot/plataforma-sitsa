/** MIL-ACEL-UAT-01 P2-12 — GSSAPI vs mysql2 y PUBLIC sobre `test` en MariaDB 11.8.9: solo diagnóstico, sin tocar permisos. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error módulo .mjs de scripts
import { clasificarPluginAutenticacion, detectarPublicSobreTest } from "../../../scripts/ci/lib/diagnostico-mariadb.mjs";

describe("plugin de autenticación frente a mysql2", () => {
  it("GSSAPI es incompatible y se explica sin proponer cambiar la cuenta", () => {
    for (const p of ["gssapi", "auth_gssapi", "GSSAPI"]) { const r = clasificarPluginAutenticacion(p); expect(r.compatible).toBe(false); expect(r.codigo).toBe("GSSAPI_INCOMPATIBLE_MYSQL2"); expect(r.detalle).toMatch(/NO se modifica la cuenta existente/); }
  });
  it("mysql_native_password y caching_sha2_password son compatibles", () => {
    expect(clasificarPluginAutenticacion("mysql_native_password").compatible).toBe(true); expect(clasificarPluginAutenticacion("caching_sha2_password").compatible).toBe(true);
  });
  it("ed25519, vacío y desconocido no se dan por compatibles", () => {
    expect(clasificarPluginAutenticacion("ed25519").compatible).toBe(false); expect(clasificarPluginAutenticacion("").codigo).toBe("SIN_PLUGIN"); expect(clasificarPluginAutenticacion("x_raro").codigo).toBe("PLUGIN_DESCONOCIDO");
  });
});
describe("PUBLIC sobre `test`", () => {
  it("detecta la concesión y NO ejecuta nada (solo sugiere)", () => {
    const r = detectarPublicSobreTest(["GRANT ALL PRIVILEGES ON `test`.* TO `PUBLIC`", "GRANT SELECT ON `app`.* TO `PUBLIC`", "GRANT ALL PRIVILEGES ON `test\\_%`.* TO PUBLIC"]);
    expect(r.hallazgos).toHaveLength(2); expect(r.ejecutaCambios).toBe(false); expect(r.sugerido.every((s: string) => s.startsWith("-- SUGERIDO, NO EJECUTADO: REVOKE"))).toBe(true);
  });
  it("sin concesión no hay hallazgos", () => { expect(detectarPublicSobreTest(["GRANT USAGE ON *.* TO `u`@`%`"]).hallazgos).toEqual([]); });
  it("el módulo de diagnóstico no contiene sentencias que cambien permisos", () => {
    const src = readFileSync("scripts/ci/lib/diagnostico-mariadb.mjs", "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$|`[^`]*`|'[^']*'/gm, "");
    expect(src).not.toMatch(/\.(query|execute)\s*\(/);
  });
});
