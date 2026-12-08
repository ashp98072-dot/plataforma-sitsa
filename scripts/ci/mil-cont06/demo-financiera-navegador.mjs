import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si') throw Error('Solo laboratorio local explícito.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const demo=JSON.parse(readFileSync(`${raiz}/acceso-demo-financiera-tms15.json`,'utf8'));
assert.equal(demo.usuario,'demo_tms15');
const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const context=await browser.newContext({viewport:{width:1600,height:1000}}); context.setDefaultTimeout(30000);
const page=await context.newPage(); const base='http://127.0.0.1:3197';
const ruta='/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5';
try {
 const login=await context.request.post(`${base}/api/auth/login`,{data:{username:demo.usuario,password:demo.password},timeout:90000});assert.equal(login.status(),200);
 await page.goto(`${base}/e/qa/reportes/viajes`,{waitUntil:'load',timeout:120000});
 await page.waitForLoadState('networkidle',{timeout:90000});
 const panel=page.getByRole('region',{name:'Finanzas de viajes'});await panel.waitFor();
 await panel.getByLabel('Entidad fiscal').selectOption('5');await panel.getByRole('button',{name:'Consultar'}).click();
 const fila=panel.getByRole('row').filter({hasText:'GTQ'}); await fila.waitFor();
 assert.deepEqual(await fila.locator('td').allTextContents(),['GTQ','1','1000.00','300.00','400.00','300.00']);
 mkdirSync('artifacts/mil-cont07a-tms15',{recursive:true});await panel.scrollIntoViewIfNeeded();
 await page.screenshot({path:'artifacts/mil-cont07a-tms15/reporte-saldo-300.png',fullPage:true});
 const ar=await context.request.get(`${base}${ruta}`);assert.equal(ar.status(),200);const anticipos=(await ar.json()).anticipos;
 const anticipo=anticipos.find(x=>x.referencia==='DEMO-TMS15-ANTICIPO');assert(anticipo);
 const activas=anticipo.movimientos.filter(x=>x.facturaId===demo.facturaId&&!x.reversadoEn);assert.equal(activas.length,1);
 await page.goto(`${base}/e/qa/contabilidad/cxc`,{waitUntil:'load',timeout:120000});await page.waitForLoadState('networkidle',{timeout:90000});
 await page.getByLabel('Entidad').selectOption('5');await page.getByRole('button',{name:'Anticipos sintéticos'}).click();
 await page.getByLabel('Motivo de reversión').fill('Reversión autorizada de demostración sintética');
 page.once('dialog',dialog=>dialog.accept());
 await page.getByRole('row').filter({hasText:`#${demo.facturaId}`}).getByRole('button',{name:'Revertir'}).click();
 await page.getByRole('row').filter({hasText:`#${demo.facturaId}`}).getByText('Reversado',{exact:true}).first().waitFor();
 await page.goto(`${base}/e/qa/reportes/viajes`,{waitUntil:'load',timeout:120000});await page.waitForLoadState('networkidle',{timeout:90000});
 await panel.getByLabel('Entidad fiscal').selectOption('5');
 await panel.getByRole('button',{name:'Consultar'}).click();
 await page.waitForFunction(()=>{const p=document.querySelector('[aria-label="Finanzas de viajes"]');return p?.textContent?.includes('700.00')});
 assert.deepEqual(await fila.locator('td').allTextContents(),['GTQ','1','1000.00','300.00','0.00','700.00']);
 await page.screenshot({path:'artifacts/mil-cont07a-tms15/reporte-saldo-700.png',fullPage:true});
 const financiero=await context.request.get(`${base}/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5`);assert.equal(financiero.status(),200);const json=await financiero.json();assert.equal(json.totales.find(x=>x.moneda==='GTQ').pendiente,'700.00');
 console.log(JSON.stringify({factura:demo.facturaId,aplicacionReversada:activas[0].id,saldoInicial:'300.00',saldoReversado:'700.00',capturas:'artifacts/mil-cont07a-tms15'},null,2));
} catch(e) {mkdirSync('artifacts/mil-cont07a-tms15',{recursive:true});await page.screenshot({path:'artifacts/mil-cont07a-tms15/error.png',fullPage:true}).catch(()=>{});throw e;}
finally {await browser.close();}
