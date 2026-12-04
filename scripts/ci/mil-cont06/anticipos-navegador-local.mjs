import assert from 'node:assert/strict';
import {readFileSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local explícito.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio',s=readFileSync(`${raiz}/acceso-demostracion.txt`,'utf8');
const username=/^Usuario sintético:\s*(.+)$/m.exec(s)?.[1]?.trim(),password=/^Clave sintética:\s*(.+)$/m.exec(s)?.[1]?.trim();assert(username&&password);
const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try{
 const c=await browser.newContext();c.setDefaultTimeout(90000);assert.equal((await c.request.post('http://127.0.0.1:3159/api/auth/login',{data:{username,password},timeout:90000})).status(),200);
 const p=await c.newPage();await p.goto('http://127.0.0.1:3159/e/qa/contabilidad/cxc',{waitUntil:'domcontentloaded',timeout:120000});
 await p.getByLabel('Entidad').selectOption('5');await p.getByRole('button',{name:'Anticipos sintéticos'}).click();
 await p.getByLabel('Id del cliente').fill('1');await p.getByLabel('Fecha',{exact:true}).fill('2026-01-02');await p.getByLabel('Monto',{exact:true}).fill('7.25');
 const ref=`VIS-${randomUUID()}`;await p.getByLabel('Referencia',{exact:true}).fill(ref);await p.getByRole('button',{name:'Registrar anticipo'}).click();
 await p.getByRole('status').waitFor();await p.getByRole('row').filter({hasText:ref}).getByText('Q7.25').first().waitFor();
 mkdirSync('artifacts/mil-cont07a',{recursive:true});await p.screenshot({path:'artifacts/mil-cont07a/anticipo-cxc.png',fullPage:true});
 console.log('Registro y consulta de anticipo sintético comprobados en navegador.');
}finally{await browser.close();}
