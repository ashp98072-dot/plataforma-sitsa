import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';

if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio Milenium explícito.');
const raiz = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const demo = JSON.parse(readFileSync(`${raiz}/acceso-demo-financiera-tms15.json`, 'utf8'));
assert.equal(demo.usuario, 'demo_tms15');
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, 'utf8'))?.[1]; assert(password);
const c = await mysql.createConnection({ host:'127.0.0.1', port:3407, user:'root', password, database:'mil06_sintetico' });
const [[identidad]] = await c.query('SELECT DATABASE() db, VERSION() version, @@datadir dir, @@bind_address binding, @@port port, @@max_connections maximo');
assert.equal(identidad.db,'mil06_sintetico'); assert.match(identidad.version,/^11\.8\.9-MariaDB/);
assert.equal(String(identidad.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());
assert.equal(identidad.binding,'127.0.0.1'); assert.equal(Number(identidad.port),3407);
const directorio=`${process.cwd()}/artifacts/estabilidad-mil06-${Date.now()}`; mkdirSync(directorio,{recursive:true});
const registro=`${directorio}/muestras.jsonl`;
const muestra=async fase=>{
 const [procesos]=await c.query("SELECT USER usuario, COMMAND comando, COUNT(*) cantidad FROM information_schema.PROCESSLIST GROUP BY USER, COMMAND");
 const [estado]=await c.query("SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Threads_running','Max_used_connections','Connection_errors_max_connections')");
 const dato={fecha:new Date().toISOString(),fase,procesos,estado}; appendFileSync(registro,`${JSON.stringify(dato)}\n`); return dato;
};
const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const contexto=await browser.newContext({viewport:{width:1440,height:900}}); const pagina=await contexto.newPage();
const base='http://127.0.0.1:3197'; const errores=[]; let rondas=0, renovaciones=0, muestreando=false, intervalo;
try {
 await muestra('antes');
 const autenticar=async()=>{const login=await contexto.request.post(`${base}/api/auth/login`,{data:{username:demo.usuario,password:demo.password},timeout:90000});assert.equal(login.status(),200);};
 await autenticar();
 const lista=await contexto.request.get(`${base}/api/empresas/qa/tms/reportes/viajes?clienteId=1`,{timeout:90000});assert.equal(lista.status(),200);
 const plan=(await lista.json()).planes.find(p=>p.codigo==='DEMO-TMS15-V1');assert(plan?.id);
 const inicio=Date.now(); const fin=inicio+30*60*1000; let siguienteNavegacion=0;
 let proximaRenovacion=inicio+20*60*1000;
 intervalo=setInterval(async()=>{
  if(muestreando)return; muestreando=true;
  try { await muestra('concurrente'); } catch(e){ errores.push({fecha:new Date().toISOString(),error:`muestreo: ${String(e)}`}); }
  finally { muestreando=false; }
 },1000);
 while(Date.now()<fin){
  const ronda=Date.now();
  try {
   if(Date.now()>=proximaRenovacion){await autenticar();renovaciones++;proximaRenovacion=Date.now()+20*60*1000;}
   const rutas=[`/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5&planId=${plan.id}`,'/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5&paginado=1','/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5&opciones=1&selectores=1&clienteId=1&monedaFactura=GTQ'];
   const respuestas=await Promise.all(rutas.map(path=>contexto.request.get(base+path,{timeout:90000})));
   for(let i=0;i<rutas.length;i++) if(respuestas[i].status()!==200) throw Error(`${rutas[i]}: HTTP ${respuestas[i].status()}`);
   const finanzas=await respuestas[0].json(); assert.equal(finanzas.totales.find(x=>x.moneda==='GTQ')?.pendiente,'300.00');
   if(Date.now()>=siguienteNavegacion){
    await pagina.goto(`${base}/e/qa/reportes/viajes`,{waitUntil:'domcontentloaded',timeout:120000});
    await pagina.getByRole('region',{name:'Finanzas de viajes'}).waitFor({timeout:90000});
    siguienteNavegacion=Date.now()+60_000;
   }
   rondas++;
  } catch(e){ errores.push({fecha:new Date().toISOString(),error:String(e)}); }
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,5_000-(Date.now()-ronda))));
 }
 clearInterval(intervalo); while(muestreando) await new Promise(resolve=>setTimeout(resolve,25));
 await muestra('fin-carga'); await new Promise(resolve=>setTimeout(resolve,65_000)); const posterior=await muestra('recuperacion');
 const resultado={inicio:new Date(inicio).toISOString(),fin:new Date().toISOString(),duracionCargaMs:Date.now()-65_000-inicio,rondas,renovaciones,errores,maxConnections:Number(identidad.maximo),posterior};
 writeFileSync(`${directorio}/resultado.json`,JSON.stringify(resultado,null,2)); console.log(JSON.stringify({directorio,...resultado},null,2));
 if(errores.length) process.exitCode=1;
} finally { if(intervalo)clearInterval(intervalo); await browser.close(); await c.end(); }
