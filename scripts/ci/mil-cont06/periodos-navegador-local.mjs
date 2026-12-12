import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local autorizado.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio',mod=raiz+'/aplicacion/node_modules/mysql2/promise.js';
const mysql=(await import(pathToFileURL(mod).href)).default;
const clave=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/aplicacion-sql.ini`,'utf8'))?.[1];assert(clave);
const c=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'mil06_app',password:clave,database:'mil06_sintetico'});
let codigo;
try{
 const [[s]]=await c.query('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port puerto,VERSION() version');
 assert.equal(s.db,'mil06_sintetico');assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz.toLowerCase()}/datos-sinteticos`);assert.equal(s.binding,'127.0.0.1');assert.equal(Number(s.puerto),3407);assert.match(s.version,/^11\.8\.9-MariaDB/);
 const [existentes]=await c.query('SELECT YEAR(fecha_inicio) ano FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=5 AND YEAR(fecha_inicio) BETWEEN 2100 AND 2199');
 const ano=Array.from({length:100},(_,i)=>2100+i).find(n=>!existentes.some(x=>Number(x.ano)===n));assert(ano,'Sin año libre para fixture sintético');codigo=`VIS${ano}`;
 await c.beginTransaction();try{
  const [e]=await c.execute('INSERT INTO cont_ejercicios(empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,creado_por) VALUES(1,5,?,?,?,93)',[codigo,`${ano}-01-01`,`${ano}-12-31`]);
  await c.execute('INSERT INTO cont_periodos(empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,creado_por) VALUES(1,5,?,?,1,?,?,93)',[e.insertId,codigo,`${ano}-01-01`,`${ano}-12-31`]);
  await c.execute("INSERT INTO auditoria(empresa_id,usuario,modulo,accion,detalle) VALUES(1,'sistema_sintetico','contabilidad','fixture_periodo_visual',?)",[`Período sintético ${codigo} para prueba visual.`]);await c.commit();
 }catch(e){await c.rollback();throw e;}
}finally{await c.end();}
const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
async function contexto(archivo){const texto=readFileSync(`${raiz}/${archivo}`,'utf8');const username=/^Usuario sintético:\s*(.+)$/m.exec(texto)?.[1]?.trim(),password=/^Clave sintética:\s*(.+)$/m.exec(texto)?.[1]?.trim();assert(username&&password);const ctx=await browser.newContext();const r=await ctx.request.post('http://127.0.0.1:3159/api/auth/login',{data:{username,password}});assert.equal(r.status(),200);return ctx;}
try{
 const operador=await contexto('acceso-demostracion.txt'),revisor=await contexto('acceso-revisor.txt');
 async function pagina(ctx){const p=await ctx.newPage();p.setDefaultTimeout(30000);await p.goto('http://127.0.0.1:3159/e/qa/contabilidad/periodos');await p.getByLabel('Libro contable').selectOption('5');await p.getByRole('row',{name:new RegExp(codigo)}).waitFor();return p;}
 const p=await pagina(operador),q=await pagina(revisor),fila=p.getByRole('row',{name:new RegExp(codigo)}),motivo=`Prueba visual sintética ${randomUUID()}`;
 await p.getByLabel('Motivo de la operación').fill(motivo);await fila.getByText('CONFIGURADO',{exact:true}).waitFor();await fila.getByRole('button',{name:'Abrir',exact:true}).click();await fila.getByText('ABIERTO',{exact:true}).waitFor();
 await fila.getByRole('button',{name:'Cerrar para nuevos registros'}).click();await fila.getByText('CERRADO',{exact:true}).waitFor();
 await fila.getByRole('button',{name:'Solicitar reapertura'}).click();const solicitud=p.locator('article').filter({hasText:motivo}).filter({hasText:'PENDIENTE'});await solicitud.waitFor();
 const nombre=await solicitud.locator('h3').innerText();await q.getByRole('button',{name:'Actualizar estado e historial'}).click();const aprobacion=q.locator('article').filter({hasText:nombre});await aprobacion.getByRole('button',{name:'Aprobar y ejecutar'}).waitFor();await q.getByLabel('Motivo de la operación').fill('Aprobación visual sintética de reapertura');await aprobacion.getByRole('button',{name:'Aprobar y ejecutar'}).click();await q.getByRole('row',{name:new RegExp(codigo)}).getByText('ABIERTO',{exact:true}).waitFor();
 const r=await q.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/periodos-control?entidad=5');assert.equal(r.status(),200);const estado=await r.json();assert(estado.periodos.some(x=>x.codigo===codigo&&x.estado==='ABIERTO'));assert(estado.solicitudes.some(x=>x.motivo===motivo&&x.estado==='EJECUTADA'&&x.solicitante_id!==x.decisor_id));
 console.log('Apertura, cierre y reapertura con dos usuarios verificados en navegador.');
}finally{await browser.close();}
