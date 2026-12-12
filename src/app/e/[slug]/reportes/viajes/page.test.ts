import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../planes/planes-viajes-client", () => ({
  default: ({ laboratorio }: { laboratorio: boolean }) => createElement("div", null, laboratorio ? "panel-laboratorio" : "reporte-operativo"),
}));

import ReporteViajesPage from "./page";

afterEach(() => vi.unstubAllEnvs());

it("el servidor oculta el panel sintético fuera del laboratorio", () => {
  vi.stubEnv("MIL06_ESTADOS_LAB", "no");
  expect(renderToStaticMarkup(createElement(ReporteViajesPage))).toContain("reporte-operativo");
  expect(renderToStaticMarkup(createElement(ReporteViajesPage))).not.toContain("panel-laboratorio");
  vi.stubEnv("MIL06_ESTADOS_LAB", "si");
  expect(renderToStaticMarkup(createElement(ReporteViajesPage))).toContain("panel-laboratorio");
});
