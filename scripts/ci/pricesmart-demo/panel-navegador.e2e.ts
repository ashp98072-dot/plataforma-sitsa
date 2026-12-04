// PRICESMART CIERRE-04 — prueba de NAVEGADOR del panel REAL de monitoreo (Chrome del runner + `next dev` + MariaDB 11.8.9 desechable): la página de Operaciones, con sesión de Operaciones ficticia,
// muestra el panel «Monitoreo PriceSmart» con su «Última actualización»; si el refresco periódico falla, el panel avisa «Datos desactualizados» y conserva lo último recibido; al recuperarse, el aviso desaparece.
// Sin PriceSmart real ni sistemas externos. Requiere PLAYWRIGHT_MODULE (ruta a playwright instalado en el runner) y CHROME_PATH (opcional, por defecto /usr/bin/google-chrome).
import { mkdtempSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, connect, empresas } from "./e2e-support";

type Pw = { chromium: { launch: (o: Record<string, unknown>) => Promise<any> } };   // eslint-disable-line @typescript-eslint/no-explicit-any
let browser: any; let tmpChrome = ""; let ctx: Awaited<ReturnType<typeof connect>>;   // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  const mod = process.env.PLAYWRIGHT_MODULE; if (!mod) throw new Error("PLAYWRIGHT_MODULE es obligatorio para la prueba de navegador (instalar playwright en el runner)");
  ctx = await connect();
  const { chromium } = (await import(pathToFileURL(mod).href)) as Pw;
  // El TMPDIR del run es largo y Chrome aborta con «Socket path too long»: el navegador usa un directorio temporal CORTO y propio, que se borra al terminar.
  tmpChrome = mkdtempSync("/tmp/psb-");
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"], env: { ...process.env, TMPDIR: tmpChrome } });
}, 120000);
afterAll(async () => { await browser?.close().catch(() => undefined); await ctx?.db.end().catch(() => undefined); if (tmpChrome) rmSync(tmpChrome, { recursive: true, force: true }); });

describe("PRICESMART CIERRE-04 panel de monitoreo en el navegador", () => {
  it("BR.1 el panel real aparece con «Última actualización»; BR.2 un fallo del refresco lo marca desactualizado; BR.3 al recuperarse el aviso desaparece", async () => {
    const [name, ...rest] = ctx.cookie.split("="); const value = rest.join("=");
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies([{ name, value, url: BASE, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const api = `**/api/empresas/${empresas.a.slug}/tms/solicitudes-clientes/pricesmart`;
    let fallar = false; let llamadas = 0;
    await page.route(api, async (route: any) => { llamadas++; if (fallar) await route.abort("failed"); else await route.continue(); });   // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      await page.goto(`${BASE}/e/${empresas.a.slug}/tms/solicitudes-clientes`, { waitUntil: "domcontentloaded", timeout: 90000 });
      const panel = page.getByTestId("pricesmart-alertas");
      await panel.waitFor({ state: "visible", timeout: 90000 });
      expect(await panel.innerText()).toContain("Monitoreo PriceSmart");
      const ultima = page.getByTestId("pricesmart-ultima-actualizacion");
      expect(await ultima.innerText()).toMatch(/Última actualización: \d{1,2}:\d{2}/);
      expect(await page.getByTestId("pricesmart-desactualizado").count(), "con datos recién cargados no debe avisar").toBe(0);
      const textoOk = await ultima.innerText();
      // BR.2 — el siguiente refresco (60 s) falla: aviso visible, la hora de la última actualización NO cambia y el panel conserva su contenido.
      fallar = true; const antes = llamadas;
      await page.getByTestId("pricesmart-desactualizado").waitFor({ state: "visible", timeout: 90000 });
      expect(llamadas).toBeGreaterThan(antes);
      expect(await page.getByTestId("pricesmart-desactualizado").innerText()).toContain("Datos desactualizados");
      expect(await ultima.innerText()).toBe(textoOk);
      expect(await panel.isVisible()).toBe(true);
      // BR.3 — el servicio se recupera: tras el siguiente refresco el aviso desaparece.
      fallar = false;
      await page.getByTestId("pricesmart-desactualizado").waitFor({ state: "detached", timeout: 90000 });
    } finally { await context.close().catch(() => undefined); }
  }, 330000);

  it("BR.4 la antigüedad NO depende de las respuestas HTTP: con una petición colgada y el reloj del navegador adelantado, el panel avisa «Datos desactualizados»", async () => {
    const [name, ...rest] = ctx.cookie.split("="); const value = rest.join("=");
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies([{ name, value, url: BASE, httpOnly: true, sameSite: "Lax" }]);
    await context.clock.install();   // el tiempo corre con normalidad hasta que la prueba lo adelante
    const page = await context.newPage();
    let colgar = false;
    await page.route(`**/api/empresas/${empresas.a.slug}/tms/solicitudes-clientes/pricesmart`, async (route: any) => { if (colgar) return; await route.continue(); });   // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      await page.goto(`${BASE}/e/${empresas.a.slug}/tms/solicitudes-clientes`, { waitUntil: "domcontentloaded", timeout: 90000 });
      await page.getByTestId("pricesmart-alertas").waitFor({ state: "visible", timeout: 90000 });
      expect(await page.getByTestId("pricesmart-desactualizado").count()).toBe(0);
      colgar = true;   // desde ahora ninguna petición responde (ni éxito ni fallo)
      await context.clock.fastForward(200_000);   // 200 s > 180 s: solo el reloj propio del panel puede detectar la antigüedad
      await page.getByTestId("pricesmart-desactualizado").waitFor({ state: "visible", timeout: 30000 });
      expect(await page.getByTestId("pricesmart-desactualizado").innerText()).toContain("Datos desactualizados");
    } finally { await context.close().catch(() => undefined); }
  }, 180000);
});
