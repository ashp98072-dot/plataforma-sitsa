import { afterEach, describe, expect, it, vi } from "vitest";
import { perfilRestringidoSinB1 } from "./autorizacion-fiscal-b1";

// MIL-CONSOL-17 P0-B — la variable por sí sola no habilita el perfil restringido.
describe("perfilRestringidoSinB1", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("solo con la variable explícita Y en un arnés identificado y fuera de producción", () => {
    vi.stubEnv("MIL_PERFIL_RESTRINGIDO_SIN_B1", "SI"); vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("VITEST", "true");
    expect(perfilRestringidoSinB1()).toBe(true);
    vi.stubEnv("VITEST", ""); vi.stubEnv("GITHUB_ACTIONS", "true"); vi.stubEnv("CI", "true");
    expect(perfilRestringidoSinB1()).toBe(true);
  });
  it.each([
    ["variable ausente", { MIL_PERFIL_RESTRINGIDO_SIN_B1: "", NODE_ENV: "test", VITEST: "true" }],
    ["valor distinto de SI", { MIL_PERFIL_RESTRINGIDO_SIN_B1: "1", NODE_ENV: "test", VITEST: "true" }],
    ["producción aunque sea Vitest/CI", { MIL_PERFIL_RESTRINGIDO_SIN_B1: "SI", NODE_ENV: "production", VITEST: "true", GITHUB_ACTIONS: "true", CI: "true" }],
    ["instalación sin arnés identificado (variable puesta por accidente)", { MIL_PERFIL_RESTRINGIDO_SIN_B1: "SI", NODE_ENV: "development", VITEST: "", GITHUB_ACTIONS: "", CI: "" }],
    ["solo CI sin GitHub Actions", { MIL_PERFIL_RESTRINGIDO_SIN_B1: "SI", NODE_ENV: "development", VITEST: "", GITHUB_ACTIONS: "", CI: "true" }],
  ])("%s → false", (_n, env) => { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); expect(perfilRestringidoSinB1()).toBe(false); });
});
