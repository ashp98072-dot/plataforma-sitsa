import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomInt} from 'node:crypto';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local autorizado.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio',mysql=(await import(pathToFileURL(`${raiz}/aplicacion/node_modules/mysql2/promise.js`).href)).default;
const clave=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/aplicacion-sql.ini`,'utf8'))?.[1];assert(clave);
const db=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'mil06_app',password:clave,database:'mil06_sintetico'});
const entidad=randomInt(10000000,90000000),cuenta1=entidad*10,cuenta2=cuenta1+1;
try{
 const [[s]]=await db.query('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port puerto,VERSION() version');
 assert.equal(s.db,'mil06_sintetico');assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz.toLowerCase()}/datos-sinteticos`);assert.equal(s.binding,'127.0.0.1');assert.equal(Number(s.puerto),3407);assert.match(s.version,/^11\.8\.9-MariaDB/);
 await db.beginTransaction();try{
  await db.execute('INSERT INTO cont_entidades(id,empresa_id,codigo,nombre,activa) VALUES(?,1,?,?,1)',[entidad,`AP${entidad}`,'Libro de apertura sintético']);
  await db.execute("INSERT INTO cont_cuentas(id,empresa_id,entidad_id,codigo,nombre,tipo,nivel,activa) VALUES(?,1,?,'1101','Activo sintético','Activo',1,1),(?,1,?,'3101','Capital sintético','Capital',1,1)",[cuenta1,entidad,cuenta2,entidad]);
  const [ej]=await db.execute("INSERT INTO cont_ejercicios(empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,creado_por) VALUES(1,?,'APERTURA2026','2026-01-01','2026-12-31',93)",[entidad]);
  await db.execute("INSERT INTO cont_periodos(empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES(1,?,?,'APERTURA2026',1,'2026-01-01','2026-12-31','ABIERTO',93)",[entidad,ej.insertId]);
  await db.execute("INSERT INTO cont_control_libro(empresa_id,entidad_id,estado,activado_en) VALUES(1,?,'ACTIVO',NOW())",[entidad]);
  await db.execute("INSERT INTO auditoria(empresa_id,usuario,modulo,accion,detalle) VALUES(1,'sistema_sintetico','contabilidad','fixture_apertura_visual',?)",[`Libro sintético ${entidad} para prueba de apertura.`]);await db.commit();
 }catch(e){await db.rollback();throw e;}
 const texto=readFileSync(`${raiz}/acceso-demostracion.txt`,'utf8'),username=/^Usuario sintético:\s*(.+)$/m.exec(texto)?.[1]?.trim(),password=/^Clave sintética:\s*(.+)$/m.exec(texto)?.[1]?.trim();assert(username&&password);
 const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{
  const c=await browser.newContext();c.setDefaultTimeout(120000);assert.equal((await c.request.post('http://127.0.0.1:3159/api/auth/login',{data:{username,password},timeout:120000})).status(),200);const p=await c.newPage();p.setDefaultNavigationTimeout(120000);
  const documento=JSON.stringify({version:'MIL06-HIST-1',partidas:[{origen:`apertura-${entidad}`,numero:`AP-${entidad}`,fecha:'2026-01-02',glosa:'Saldos iniciales sintéticos',lineas:[{cuentaId:cuenta1,debe:'100.25',haber:'0.00'},{cuentaId:cuenta2,debe:'0.00',haber:'100.25'}]}]});
  await p.goto('http://127.0.0.1:3159/e/qa/contabilidad/importacion-lab',{waitUntil:'domcontentloaded'});await p.getByLabel('Entidad').selectOption(String(entidad));await p.getByLabel('Tipo').selectOption('apertura');await p.getByLabel('Documento histórico sintético').fill(documento);await p.getByRole('button',{name:'Validar y previsualizar'}).click();await p.getByRole('heading',{name:'Vista previa validada'}).waitFor();
  const [[antes]]=await db.query('SELECT COUNT(*) n FROM cont_asientos WHERE empresa_id=1 AND entidad_id=?',[entidad]);assert.equal(Number(antes.n),0);
  await p.getByRole('button',{name:'Confirmar importación sintética'}).click();await p.getByRole('heading',{name:'Importación confirmada'}).waitFor();
  const [[ap]]=await db.query('SELECT COUNT(*) n FROM cont_apertura_lab WHERE empresa_id=1 AND entidad_id=?',[entidad]);assert.equal(Number(ap.n),1);
  const r=await c.request.post(`http://127.0.0.1:3159/api/empresas/qa/contabilidad/importacion-lab?entidad=${entidad}`,{data:{accion:'previsualizar',tipo:'apertura',documento}});assert.equal(r.status(),409);
  const balance=await (await c.request.get(`http://127.0.0.1:3159/api/empresas/qa/contabilidad/reportes/balance?entidad=${entidad}`)).json();assert.equal(balance.totales.totalDebe,'100.25');assert.equal(balance.totales.totalHaber,'100.25');
  console.log('Apertura: vista previa, partida inicial, balance y rechazo de repetición verificados.');
 }finally{await browser.close();}
}finally{await db.end();}
