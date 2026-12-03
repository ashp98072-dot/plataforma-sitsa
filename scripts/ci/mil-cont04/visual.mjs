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
      assert.equal(await page.getByLabel(etiqueta).isDisabled(), true);
    }
    await page.getByLabel('Vista de modalidad').selectOption('bien');
    await mkdir('artifacts/mil-cont04', { recursive: true });
    await page.screenshot({ path: `artifacts/mil-cont04/recepcion-${name}.png`, fullPage: true });
    checks.push({ viewport: name, historial: true, registroDeshabilitado: true });
    await page.close();
  }
  await writeFile('artifacts/mil-cont04/visual.json', JSON.stringify(checks, null, 2));
} finally { await browser.close(); }
