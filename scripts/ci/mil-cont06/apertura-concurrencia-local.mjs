import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomInt,randomUUID} from 'node:crypto';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local autorizado.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio',mysql=(await import(pathToFileURL(`${raiz}/aplicacion/node_modules/mysql2/promise.js`).href)).default;
const clave=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/aplicacion-sql.ini`,'utf8'))?.[1];assert(clave);
const db=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'mil06_app',password:clave,database:'mil06_sintetico'}),entidad=randomInt(10000000,90000000),cuenta1=entidad*10,cuenta2=cuenta1+1;
try{
 const [[s]]=await db.query('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port puerto,VERSION() version');assert.equal(s.db,'mil06_sintetico');assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz.toLowerCase()}/datos-sinteticos`);assert.equal(s.binding,'127.0.0.1');assert.equal(Number(s.puerto),3407);assert.match(s.version,/^11\.8\.9-MariaDB/);
 await db.beginTransaction();try{
  await db.execute('INSERT INTO cont_entidades(id,empresa_id,codigo,nombre,activa) VALUES(?,1,?,?,1)',[entidad,`RC${entidad}`,'Libro de concurrencia sintético']);
  await db.execute("INSERT INTO cont_cuentas(id,empresa_id,entidad_id,codigo,nombre,tipo,nivel,activa) VALUES(?,1,?,'1101','Activo sintético','Activo',1,1),(?,1,?,'3101','Capital sintético','Capital',1,1)",[cuenta1,entidad,cuenta2,entidad]);
  const [ej]=await db.execute("INSERT INTO cont_ejercicios(empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,creado_por) VALUES(1,?,'RACE2026','2026-01-01','2026-12-31',93)",[entidad]);
  await db.execute("INSERT INTO cont_periodos(empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES(1,?,?,'RACE2026',1,'2026-01-01','2026-12-31','ABIERTO',93)",[entidad,ej.insertId]);
  await db.execute("INSERT INTO cont_control_libro(empresa_id,entidad_id,estado,activado_en) VALUES(1,?,'ACTIVO',NOW())",[entidad]);
  await db.execute("INSERT INTO auditoria(empresa_id,usuario,modulo,accion,detalle) VALUES(1,'sistema_sintetico','contabilidad','fixture_concurrencia_apertura',?)",[`Libro sintético ${entidad}.`]);await db.commit();
 }catch(e){await db.rollback();throw e;}
 const texto=readFileSync(`${raiz}/acceso-demostracion.txt`,'utf8'),username=/^Usuario sintético:\s*(.+)$/m.exec(texto)?.[1]?.trim(),password=/^Clave sintética:\s*(.+)$/m.exec(texto)?.[1]?.trim();assert(username&&password);
 const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{
  const c=await browser.newContext();c.setDefaultTimeout(120000);assert.equal((await c.request.post('http://127.0.0.1:3159/api/auth/login',{data:{username,password},timeout:120000})).status(),200);
  const base=`http://127.0.0.1:3159/api/empresas/qa/contabilidad`,fecha='2026-01-02',lineas=[{cuentaId:cuenta1,debe:'10.00',haber:'0.00'},{cuentaId:cuenta2,debe:'0.00',haber:'10.00'}];
  const documento=JSON.stringify({version:'MIL06-HIST-1',partidas:[{origen:`race-${entidad}`,numero:`APER-${entidad}`,fecha,glosa:'Apertura sintética concurrente',lineas}]});
  const url=`${base}/importacion-lab?entidad=${entidad}`,previa=await c.request.post(url,{data:{accion:'previsualizar',tipo:'apertura',documento}});assert.equal(previa.status(),200);const {token}=await previa.json();
  const manual={numero:`MAN-${entidad}`,fecha,glosa:'Partida manual concurrente',lineas:[{cuentaId:cuenta1,debe:10,haber:0},{cuentaId:cuenta2,debe:0,haber:10}],operacion:randomUUID()};
  const [apertura,registro]=await Promise.all([c.request.post(url,{data:{accion:'confirmar',tipo:'apertura',documento,token}}),c.request.post(`${base}/asientos?entidad=${entidad}`,{data:manual})]);assert.equal(registro.status(),200);assert([200,409].includes(apertura.status()));
  const [asientos]=await db.query('SELECT id,numero FROM cont_asientos WHERE empresa_id=1 AND entidad_id=? ORDER BY id',[entidad]);
  const [aperturas]=await db.query('SELECT asiento_id FROM cont_apertura_lab WHERE empresa_id=1 AND entidad_id=?',[entidad]);
  if(apertura.status()===200){assert.equal(asientos.length,2);assert.equal(aperturas.length,1);assert.equal(asientos[0].numero,`APER-${entidad}`);assert.equal(Number(aperturas[0].asiento_id),Number(asientos[0].id));}
  else{assert.equal(asientos.length,1);assert.equal(asientos[0].numero,`MAN-${entidad}`);assert.equal(aperturas.length,0);}
  console.log('Apertura y registro manual concurrentes serializados correctamente.');
 }finally{await browser.close();}
}finally{await db.end();}
