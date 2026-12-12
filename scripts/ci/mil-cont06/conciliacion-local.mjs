import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// Prueba exclusivamente contra el laboratorio local ya identificado por el servidor.
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local autorizado.');
const base='http://127.0.0.1:3159',ruta='/api/empresas/qa/contabilidad/conciliacion-lab',qs='?entidad=5&banco=1';
async function entrar(archivo){
  const texto=readFileSync(`D:/Desarrollo/Novalvion/Milenium-Laboratorio/${archivo}`,'utf8');
  const usuario=/^Usuario sintético:\s*(.+)$/m.exec(texto)?.[1]?.trim(),clave=/^Clave sintética:\s*(.+)$/m.exec(texto)?.[1]?.trim();
  if(!usuario||!clave)throw Error('Credencial de prueba no disponible.');
  const r=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:usuario,password:clave})});
  assert.equal(r.status,200,'Inicio de sesión sintético');const cookie=r.headers.getSetCookie().find(x=>x.startsWith('sitsa_session='))?.split(';')[0];assert(cookie);return cookie;
}
async function solicitud(cookie,path,datos){return fetch(base+path,{method:datos?'POST':'GET',headers:{cookie,...(datos?{'content-type':'application/json'}:{})},...(datos?{body:JSON.stringify(datos)}:{})});}
const operador=await entrar('acceso-demostracion.txt'),lector=await entrar('acceso-revisor.txt');
const movimiento='RACE-MIL06-01';
const texto=JSON.stringify({version:'LAB-1',movimientos:[{empresa:'1',entidad:'5',cuenta:'1',id:movimiento,fecha:'2026-03-04',importe:'7.00',tipo:'DEPOSITO',referencia:'PRUEBA-IDEMPOTENCIA-001'}]});
assert.equal((await solicitud(operador,ruta+qs,{accion:'importar',texto})).status,200,'Importación');
const pendientes=await (await solicitud(operador,ruta+qs)).json();
const candidato=pendientes.comparacion.resultados.find(x=>x.id===movimiento);assert(candidato&&!candidato.ambiguo&&candidato.candidatos.length===1,'Coincidencia única');
const accion={accion:'conciliar',externo:movimiento,detalleId:Number(candidato.candidatos[0])};
assert.equal((await solicitud(lector,ruta+qs,accion)).status,403,'Lector no puede conciliar');
assert.equal((await solicitud(operador,ruta+'?entidad=5&banco=999999')).status,404,'Cuenta ajena');
assert.equal((await solicitud(operador,ruta+'?entidad=7&banco=1')).status,403,'Entidad ajena');
assert.equal((await solicitud(operador,'/api/empresas/qb/contabilidad/conciliacion-lab?entidad=7&banco=1')).status,403,'Empresa ajena');
const respuestas=await Promise.all([solicitud(operador,ruta+qs,accion),solicitud(operador,ruta+qs,accion)]);
const exitos=respuestas.filter(x=>x.status===200),conflictos=respuestas.filter(x=>x.status===409);
let id;
try{
  if(exitos.length)id=(await exitos[0].json()).id;
  assert.equal(exitos.length,1,'Una conciliación concurrente');assert.equal(conflictos.length,1,'Segunda conciliación rechazada');
  const datos=await (await solicitud(operador,ruta+qs)).json();assert.equal(datos.conciliaciones.filter(x=>x.externo===movimiento&&x.estado==='ACTIVA').length,1,'Una sola conciliación activa');
}finally{
  if(id){const r=await solicitud(operador,ruta+qs,{accion:'reversar',id,motivo:'Prueba concurrente sintética'});assert.equal(r.status,200,'Reversión auditada');}
}
const final=await (await solicitud(operador,ruta+qs)).json();assert(final.conciliaciones.some(x=>x.id===id&&x.estado==='REVERSADA'&&x.motivo_reversion==='Prueba concurrente sintética'));
// Dos cuentas distintas pueden apuntar a la misma cuenta contable; una línea
// del Mayor tampoco debe quedar activa simultáneamente en ambas.
const mysql=(await import(pathToFileURL('D:/Desarrollo/Novalvion/Milenium-Laboratorio/aplicacion/node_modules/mysql2/promise.js').href)).default;
const ini=readFileSync('D:/Desarrollo/Novalvion/Milenium-Laboratorio/aplicacion-sql.ini','utf8');const clave=/^password=([a-f0-9]{64})$/m.exec(ini)?.[1];assert(clave);
const db=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'mil06_app',password:clave,database:'mil06_sintetico'});
try{
 const [[servidor]]=await db.query('SELECT DATABASE() db,@@datadir datadir,@@bind_address binding,@@port puerto,VERSION() version');
 assert.equal(servidor.db,'mil06_sintetico');assert.equal(String(servidor.datadir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),'d:/desarrollo/novalvion/milenium-laboratorio/datos-sinteticos');assert.equal(servidor.binding,'127.0.0.1');assert.equal(Number(servidor.puerto),3407);assert.match(servidor.version,/^11\.8\.9-MariaDB/);
 const [filas]=await db.query('SELECT empresa_id,entidad_id,cuenta_id,alias FROM cont_cuentas_bancarias WHERE id=600601');
 if(!filas.length)await db.query("INSERT INTO cont_cuentas_bancarias(id,empresa_id,entidad_id,cuenta_id,banco,alias,moneda,activa) VALUES(600601,1,5,51,'Banco sintetico','Aislamiento sintético MIL06','GTQ',1)");
 else assert(filas.length===1&&filas[0].empresa_id===1&&filas[0].entidad_id===5&&filas[0].cuenta_id===51&&filas[0].alias==='Aislamiento sintético MIL06','Cuenta de prueba inesperada');
}finally{await db.end();}
const qs2='?entidad=5&banco=600601',mov2='RACE-MIL06-02';
const texto2=JSON.stringify({version:'LAB-1',movimientos:[{empresa:'1',entidad:'5',cuenta:'600601',id:mov2,fecha:'2026-03-04',importe:'7.00',tipo:'DEPOSITO',referencia:'PRUEBA-IDEMPOTENCIA-001'}]});
assert.equal((await solicitud(operador,ruta+qs2,{accion:'importar',texto:texto2})).status,200);
const otro=await (await solicitud(operador,ruta+qs2)).json();assert.equal(otro.banco.length,1);assert.equal(otro.banco[0].id,mov2);assert(!otro.banco.some(m=>m.id===movimiento));
const cruces=await Promise.all([solicitud(operador,ruta+qs,accion),solicitud(operador,ruta+qs2,{...accion,externo:mov2})]);
const ganadora=cruces.findIndex(x=>x.status===200);let cruceId;
try{if(ganadora>=0)cruceId=(await cruces[ganadora].json()).id;assert.deepEqual(cruces.map(x=>x.status).sort(),[200,409]);}
finally{if(cruceId)assert.equal((await solicitud(operador,ruta+(ganadora===0?qs:qs2),{accion:'reversar',id:cruceId,motivo:'Prueba entre cuentas sintéticas'})).status,200);}
console.log('Concurrencia, aislamiento y permisos: comprobados en laboratorio.');
