import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto('http://127.0.0.1:4175/scripts/ci/mil-cont05b/estados.html', { waitUntil: 'networkidle' });
  assert.equal(await page.getByTestId('resultado').textContent(), '13.00');
  assert.match(await page.locator('body').innerText(), /no homologado/);
  await page.screenshot({ path: 'artifacts/mil-cont05b-navegador/estados-provisionales.png', fullPage: true });
  await page.getByLabel('Caja sintética').selectOption('');
  assert.match(await page.getByRole('alert').innerText(), /Falta clasificación/);
  assert.equal(await page.getByTestId('resultado').count(), 0);
  fs.writeFileSync('artifacts/mil-cont05b-navegador/estados-visual.json', JSON.stringify({ resultado: '13.00', clasificacionObligatoria: true }));
} finally { await browser.close(); }
