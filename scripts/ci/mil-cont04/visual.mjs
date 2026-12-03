import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const checks = [];
try {
  for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['movil', { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport });
    await page.goto('http://127.0.0.1:4174/scripts/ci/mil-cont04/visual.html', { waitUntil: 'networkidle' });
    assert.equal(await page.getByText('Receptor sintético').count(), 1);
    assert.equal(await page.getByText('Operador sintético').count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Registrar' }).isDisabled(), true);
    assert.equal(await page.getByText(/Total recibido: indeterminado/).count(), 1);
    for (const [modo, etiqueta] of [['bien', 'Cantidad'], ['rechazo_bien', 'Motivo'], ['periodo', 'Desde'], ['avance', 'Avance declarado'], ['rechazo_servicio', 'Alcance rechazado']]) {
      await page.getByLabel('Vista de modalidad').selectOption(modo);
      assert.equal(await page.getByLabel(etiqueta, { exact: true }).isDisabled(), true);
    }
    await page.getByLabel('Vista de modalidad').selectOption('bien');
    await page.getByLabel('Nombre de ejemplo').fill('Receptor sintético');
    await page.getByLabel('Cantidad de ejemplo').fill('2');
    await page.getByLabel('Unidad de ejemplo').fill('unidades');
    await page.getByRole('button', { name: 'Ver resumen de ejemplo' }).click();
    assert.match(await page.getByRole('status').innerText(), /recepción de bienes.*No guardado/);
    await mkdir('artifacts/mil-cont04', { recursive: true });
    await page.screenshot({ path: `artifacts/mil-cont04/recepcion-${name}.png`, fullPage: true });
    await page.getByLabel('Modalidad de simulación').selectOption('servicio');
    await page.getByLabel('Período desde').fill('2026-11-01');
    await page.getByLabel('Período hasta').fill('2026-11-30');
    await page.getByRole('button', { name: 'Ver resumen de ejemplo' }).click();
    assert.match(await page.getByRole('status').innerText(), /conformidad de servicio.*No guardado/);
    await page.screenshot({ path: `artifacts/mil-cont04/servicio-${name}.png`, fullPage: true });
    checks.push({ viewport: name, historial: true, registroDeshabilitado: true, simulacionBienYServicio: true });
    await page.close();
  }
  await writeFile('artifacts/mil-cont04/visual.json', JSON.stringify(checks, null, 2));
} finally { await browser.close(); }
