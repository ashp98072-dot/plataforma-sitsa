import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si') throw Error('Solo laboratorio local explícito.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const demo=JSON.parse(readFileSync(`${raiz}/acceso-demo-financiera-tms15.json`,'utf8')); assert.equal(demo.usuario,'demo_tms15');
const evidencia=`${raiz}/evidencias-tms/controles-${Date.now()}`; mkdirSync(evidencia,{recursive:true});
const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const context=await browser.newContext({viewport:{width:1600,height:1000},acceptDownloads:true}); context.setDefaultTimeout(30000);
const page=await context.newPage(); const base='http://127.0.0.1:3197';
try {
 const login=await context.request.post(`${base}/api/auth/login`,{data:{username:demo.usuario,password:demo.password},timeout:90000}); assert.equal(login.status(),200);
 await page.goto(`${base}/e/qa/contabilidad/cxc`,{waitUntil:'networkidle',timeout:120000});
 await page.getByLabel('Entidad',{exact:true}).selectOption('5'); await page.getByRole('button',{name:'Anticipos sintéticos'}).click();
 const seccion=page.locator('section').filter({has:page.getByRole('heading',{name:'Anticipos de clientes — laboratorio'})});
 await seccion.getByText(/anticipos coinciden con los filtros/).waitFor();
 await seccion.getByRole('button',{name:'Siguiente',exact:true}).click(); await seccion.getByText(/Página 2 de/).first().waitFor();
 await seccion.getByRole('button',{name:'Anterior',exact:true}).click();
 const masMov=seccion.getByRole('button',{name:'Siguiente movimientos'}); const hayMasMovimientos=await masMov.isEnabled();
 if(hayMasMovimientos){await masMov.click();await seccion.getByText(/Página 2 de .* movimientos/).waitFor();await seccion.getByRole('button',{name:'Anterior movimientos'}).click();}
 await seccion.getByLabel('Filtrar referencia').fill('DEMO-TMS15-ANTICIPO');
 await seccion.getByText('1 anticipos coinciden con los filtros.').waitFor();
 await seccion.getByLabel('Buscar cliente').fill('Cliente');
 await seccion.getByLabel('Seleccionar anticipo').selectOption('195');
 await seccion.getByLabel('Buscar factura').fill('DEMO-TMS15-FACT');
 await seccion.getByLabel('Seleccionar factura').locator('option').filter({hasText:'DEMO-TMS15-FACT'}).waitFor({state:'attached'});
 await page.screenshot({path:`${evidencia}/filtros-selectores.png`,fullPage:true});
 await page.goto(`${base}/e/qa/reportes/viajes`,{waitUntil:'networkidle',timeout:120000});
 const panel=page.getByRole('region',{name:'Finanzas de viajes'}); await panel.getByLabel('Entidad fiscal').selectOption('5'); await panel.getByRole('button',{name:'Consultar'}).click();
 const fila=panel.getByRole('row').filter({hasText:'GTQ'}).first(); await fila.waitFor();
 assert.deepEqual(await fila.locator('td').allTextContents(),['GTQ','1','1000.00','300.00','400.00','300.00']);
 const detalle=panel.locator('details'); if(!await detalle.evaluate(e=>e.open)) await detalle.locator('summary').click();
 await panel.getByText('DEMO-TMS15-FACT').waitFor(); assert(await panel.getByRole('button',{name:'Siguiente',exact:true}).isDisabled());
 await page.screenshot({path:`${evidencia}/detalle-financiero.png`,fullPage:true});
 for(const [nombre,archivo] of [['Exportar Excel','finanzas.xlsx'],['Exportar PDF','finanzas.pdf']]){
  const [descarga]=await Promise.all([page.waitForEvent('download'),panel.getByRole('link',{name:nombre}).click()]); await descarga.saveAs(`${evidencia}/${archivo}`);
  const contenido=readFileSync(`${evidencia}/${archivo}`); assert(contenido.length>100); assert.equal(contenido.subarray(0,4).toString(),archivo.endsWith('.pdf')?'%PDF':'PK\u0003\u0004');
 }
 console.log(JSON.stringify({evidencia,paginacionMovimientos:hayMasMovimientos,detalleConUnaFactura:true,exportaciones:['finanzas.xlsx','finanzas.pdf']}));
}catch(e){await page.screenshot({path:`${evidencia}/error.png`,fullPage:true}).catch(()=>{});throw e;}finally{await browser.close();}
