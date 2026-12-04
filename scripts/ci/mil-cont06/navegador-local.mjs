import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';

if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local autorizado.');
const {chromium}=await import(pathToFileURL('D:/Desarrollo/Novalvion/Milenium-Laboratorio/herramientas-navegador/node_modules/playwright/index.mjs').href);
const texto=readFileSync('D:/Desarrollo/Novalvion/Milenium-Laboratorio/acceso-demostracion.txt','utf8');
const username=/^Usuario sintético:\s*(.+)$/m.exec(texto)?.[1]?.trim(),password=/^Clave sintética:\s*(.+)$/m.exec(texto)?.[1]?.trim();
assert(username&&password);const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try{
 const context=await browser.newContext();const page=await context.newPage();page.setDefaultTimeout(30000);
 const login=await context.request.post('http://127.0.0.1:3159/api/auth/login',{data:{username,password}});assert.equal(login.status(),200);
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/estados-lab');
 await page.getByLabel('Entidad').selectOption('5');const periodos=page.getByLabel('Período');await periodos.locator('option').nth(1).waitFor({state:'attached'});await periodos.selectOption({index:1});
 const clasificacion=page.getByLabel('Clasificación 1101');await clasificacion.waitFor();const valor=await clasificacion.inputValue();assert(valor);await clasificacion.selectOption(valor);await page.reload();await page.getByLabel('Entidad').selectOption('5');await page.getByLabel('Período').locator('option').nth(1).waitFor({state:'attached'});await page.getByLabel('Período').selectOption({index:1});assert.equal(await page.getByLabel('Clasificación 1101').inputValue(),valor);
 await page.getByRole('heading',{name:'Balance general provisional — acumulado'}).waitFor();await page.getByRole('heading',{name:'Estado de resultados provisional — movimiento del período'}).waitFor();console.log('Estados: clasificación persistente y pantallas visibles.');
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/periodos');await page.getByLabel('Libro contable').selectOption('5');await page.getByRole('heading',{name:'Períodos',exact:true}).waitFor();assert(await page.getByText('ABIERTO',{exact:true}).count()>0);console.log('Períodos: control y estado visibles.');
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/fiscal-lab');await page.getByLabel('Entidad').selectOption('5');const fiscal=page.locator('tr').filter({hasText:username});await fiscal.getByRole('button').waitFor();const inicial=await fiscal.getByRole('button').innerText();
 await page.getByLabel('Motivo').fill('Prueba visual sintética');await fiscal.getByRole('button').click();await fiscal.getByRole('button',{name:inicial==='Asignar'?'Revocar':'Asignar'}).waitFor();await page.getByLabel('Motivo').fill('Restaurar estado sintético');await fiscal.getByRole('button').click();await fiscal.getByRole('button',{name:inicial}).waitFor();console.log('Fiscal: asignación, revocación y restauración visibles.');
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad');
 await page.waitForFunction(()=>Boolean(document.querySelector('[aria-label="Libro contable"]'))||document.body.textContent?.includes('Registrar partida contable'));
 const seleccionLibro=page.getByLabel('Libro contable');if(await seleccionLibro.count())await seleccionLibro.selectOption('5');
 await page.getByRole('heading',{name:'Registrar partida contable'}).waitFor();
 const numero=`VIS-${randomUUID().slice(0,8)}`;await page.getByLabel('Número de partida').fill(numero);await page.getByLabel('Fecha contable').fill('2026-05-02');await page.getByLabel('Descripción / glosa').fill('Prueba visual de recuperación sintética');await page.getByLabel('Cuenta línea 1').selectOption('51');await page.getByLabel('Debe línea 1').fill('1.00');await page.getByLabel('Cuenta línea 2').selectOption('52');await page.getByLabel('Haber línea 2').fill('1.00');
 page.once('dialog',d=>d.accept());let interceptado=false;await page.route('**/api/empresas/qa/contabilidad/asientos?entidad=5',async route=>{if(route.request().method()==='POST'&&!interceptado){interceptado=true;const respuesta=await route.fetch();assert.equal(respuesta.status(),200);await route.abort('failed');}else await route.continue();});
 await page.getByRole('button',{name:'Registrar partida',exact:true}).click();await page.getByRole('button',{name:'Recuperar partida pendiente'}).waitFor();
 const [repeticion]=await Promise.all([page.waitForResponse(r=>r.url().includes('/contabilidad/asientos?entidad=5')&&r.request().method()==='POST'),page.getByRole('button',{name:'Recuperar partida pendiente'}).click()]);
 assert.equal(repeticion.status(),200);assert.equal((await repeticion.json()).repetida,true);await page.getByText(numero,{exact:true}).first().waitFor();assert(interceptado);
 const lista=await (await context.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/asientos?entidad=5')).json();assert.equal(lista.asientos.filter(x=>x.numero===numero).length,1);
 const diario=await (await context.request.get(`http://127.0.0.1:3159/api/empresas/qa/contabilidad/reportes/diario?entidad=5&numero=${numero}`)).json();assert.equal(diario.asientos.filter(x=>x.numero===numero).length,1);
 console.log('Partida: respuesta perdida tras commit, recuperación idempotente y reflejo en Diario.');
}finally{await browser.close();}
