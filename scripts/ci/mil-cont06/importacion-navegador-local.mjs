import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local autorizado.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio',{chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
async function sesion(nombre){const s=readFileSync(`${raiz}/${nombre}`,'utf8');const username=/^Usuario sintético:\s*(.+)$/m.exec(s)?.[1]?.trim(),password=/^Clave sintética:\s*(.+)$/m.exec(s)?.[1]?.trim();assert(username&&password);const c=await browser.newContext();c.setDefaultTimeout(120000);assert.equal((await c.request.post('http://127.0.0.1:3159/api/auth/login',{data:{username,password},timeout:120000})).status(),200);return c;}
try{
 const c=await sesion('acceso-demostracion.txt'),lector=await sesion('acceso-revisor.txt');const p=await c.newPage();p.setDefaultTimeout(120000);p.setDefaultNavigationTimeout(120000);
 const sufijo=randomUUID().slice(0,8),numero=`HIST-${sufijo}`,origen=`origen-${sufijo}`,url='http://127.0.0.1:3159/api/empresas/qa/contabilidad/importacion-lab?entidad=5';
 const documento=JSON.stringify({version:'MIL06-HIST-1',partidas:[{origen,numero,fecha:'2026-05-03',glosa:'Importación sintética visual',lineas:[{cuentaId:51,debe:'4.25',haber:'0.00'},{cuentaId:52,debe:'0.00',haber:'4.25'}]}]});
 assert.equal((await lector.request.post(url,{data:{accion:'previsualizar',documento}})).status(),403,'Lectura no permite importar');
 await p.goto('http://127.0.0.1:3159/e/qa/contabilidad/importacion-lab',{waitUntil:'domcontentloaded'});await p.getByLabel('Entidad').selectOption('5');await p.getByLabel('Documento histórico sintético').fill(documento);await p.getByRole('button',{name:'Validar y previsualizar'}).click();await p.getByRole('heading',{name:'Vista previa validada'}).waitFor();
 let lista=await (await c.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/asientos?entidad=5')).json();assert(!lista.asientos.some(x=>x.numero===numero),'Vista previa no guarda partidas');
 await p.getByRole('button',{name:'Confirmar importación sintética'}).click();await p.getByRole('heading',{name:'Importación confirmada'}).waitFor();
 lista=await (await c.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/asientos?entidad=5')).json();assert.equal(lista.asientos.filter(x=>x.numero===numero).length,1);
 const repetida=await c.request.post(url,{data:{accion:'previsualizar',documento}});assert.equal(repetida.status(),409,'No se vuelve a importar el mismo origen');
 const diario=await (await c.request.get(`http://127.0.0.1:3159/api/empresas/qa/contabilidad/reportes/diario?entidad=5&numero=${numero}`)).json();assert.equal(diario.asientos.filter(x=>x.numero===numero).length,1);
 const original=JSON.parse(documento).partidas[0],n1=`ATOMA-${sufijo}`,n2=`ATOM-B-${sufijo}`;
 const lote=JSON.stringify({version:'MIL06-HIST-1',partidas:[{...original,origen:`atom-a-${sufijo}`,numero:n1},{...original,origen:`atom-b-${sufijo}`,numero:n2}]});
 const previa=await c.request.post(url,{data:{accion:'previsualizar',documento:lote}});assert.equal(previa.status(),200);const {huella}=await previa.json();
 const manual=await c.request.post('http://127.0.0.1:3159/api/empresas/qa/contabilidad/asientos?entidad=5',{data:{numero:n2,fecha:original.fecha,glosa:'Colisión sintética posterior a vista previa',lineas:[{cuentaId:51,debe:4.25,haber:0},{cuentaId:52,debe:0,haber:4.25}],operacion:randomUUID()}});assert.equal(manual.status(),200);
 assert.equal((await c.request.post(url,{data:{accion:'confirmar',documento:lote,huella}})).status(),409,'Una colisión posterior revierte el lote completo');
 lista=await (await c.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/asientos?entidad=5')).json();assert(!lista.asientos.some(x=>x.numero===n1),'Primera partida revertida');assert.equal(lista.asientos.filter(x=>x.numero===n2).length,1);
 console.log('Importación: vista previa reversible, confirmación, Diario, permiso, duplicado y reversión atómica verificados.');
}finally{await browser.close();}
