import assert from 'node:assert/strict';
import { createHash, randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

// Exclusivo de Milenium local. No altera ni elimina el escenario DEMO-TMS15.
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si') throw Error('Solo laboratorio sintético explícito.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const archivo=`${raiz}/demo-financiera-tms19.json`;
const acceso=JSON.parse(readFileSync(`${raiz}/acceso-demo-financiera-tms15.json`,'utf8'));
assert.equal(acceso.usuario,'demo_tms15');
const password=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,'utf8'))?.[1]; assert(password);
const db=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
try {
 const [[s]]=await db.query('SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port');
 assert.equal(s.db,'mil06_sintetico');assert.match(s.version,/^11\.8\.9-MariaDB/);
 assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());
 assert.equal(s.binding,'127.0.0.1');assert.equal(Number(s.port),3407);
 const [[lock]]=await db.query("SELECT GET_LOCK('mil06_demo_financiera_tms19',0) adquirido");assert.equal(Number(lock.adquirido),1,'Preparación en curso.');
 const huellaOriginal=async()=>{
  const consultas=[
   ['SELECT * FROM clientes WHERE empresa_id=1 AND id=1',[]],
   ['SELECT * FROM fact_facturas WHERE empresa_id=1 AND cliente_id=1 ORDER BY id',[]],
   ['SELECT p.* FROM fact_pagos p JOIN fact_facturas f ON f.id=p.factura_id AND f.empresa_id=p.empresa_id WHERE f.empresa_id=1 AND f.cliente_id=1 ORDER BY p.id',[]],
   ['SELECT * FROM fact_anticipo_lab WHERE empresa_id=1 AND cliente_id=1 ORDER BY id',[]],
   ['SELECT * FROM fact_anticipo_aplicacion_lab WHERE empresa_id=1 AND cliente_id=1 ORDER BY id',[]],
   ['SELECT * FROM fact_factura_viajes WHERE factura_id=? ORDER BY id',[acceso.facturaId]],
   ['SELECT p.* FROM tms_planes_viaje p JOIN fact_factura_viajes v ON v.plan_id=p.id WHERE v.factura_id=? ORDER BY p.id',[acceso.facturaId]],
  ];
  const contenido=[];for(const [sql,params] of consultas){const [rows]=await db.execute(sql,params);contenido.push(rows);}
  return createHash('sha256').update(JSON.stringify(contenido)).digest('hex');
 };
 const antes=await huellaOriginal();
 if(!existsSync(archivo))writeFileSync(archivo,JSON.stringify({version:1,clienteId:randomInt(100000000,999999999),clienteTmsId:randomInt(100000000,999999999),facturaId:randomInt(100000000,999999999)},null,2),{flag:'wx'});
 const demo=JSON.parse(readFileSync(archivo,'utf8'));assert.equal(demo.version,1);
 for(const k of ['clienteId','clienteTmsId','facturaId'])assert(Number.isSafeInteger(demo[k])&&demo[k]>=100000000&&demo[k]<=999999999);
 const [[empresa]]=await db.query("SELECT id FROM empresas WHERE id=1 AND slug='qa'");
 const [[entidad]]=await db.query('SELECT id FROM cont_entidades WHERE id=5 AND empresa_id=1 AND activa=1');assert(empresa&&entidad);
 const [clientes]=await db.execute("SELECT id,empresa_id,nombre,tms_cliente_id FROM clientes WHERE id=? OR (empresa_id=1 AND nombre='DEMO-TMS19 CLIENTE ADMINISTRATIVO')",[demo.clienteId]);
 const [tms]=await db.execute("SELECT id,empresa_id,nombre FROM tms_clientes WHERE id=? OR (empresa_id=1 AND nombre='DEMO-TMS19 CLIENTE TMS')",[demo.clienteTmsId]);
 const [facturas]=await db.execute("SELECT id,empresa_id,entidad_id,cliente_id,numero_factura,monto_total,moneda FROM fact_facturas WHERE id=? OR (empresa_id=1 AND numero_factura='DEMO-TMS19-FACT')",[demo.facturaId]);
 const [viajes]=await db.query("SELECT id,codigo,cliente_id,empresa_id FROM tms_planes_viaje WHERE empresa_id=1 AND codigo IN ('DEMO-TMS19-V1','DEMO-TMS19-V2') ORDER BY codigo");
 if(!clientes.length&&!tms.length&&!facturas.length&&!viajes.length){
  await db.beginTransaction();try{
   await db.execute("INSERT INTO tms_clientes(id,empresa_id,nombre) VALUES(?,1,'DEMO-TMS19 CLIENTE TMS')",[demo.clienteTmsId]);
   await db.execute("INSERT INTO clientes(id,empresa_id,nombre,tms_cliente_id) VALUES(?,1,'DEMO-TMS19 CLIENTE ADMINISTRATIVO',?)",[demo.clienteId,demo.clienteTmsId]);
   const fecha=new Date().toLocaleDateString('en-CA',{timeZone:'America/Guatemala'}); const ids=[];
   for(const codigo of ['DEMO-TMS19-V1','DEMO-TMS19-V2']){const [r]=await db.execute("INSERT INTO tms_planes_viaje(empresa_id,codigo,cliente_id,fecha_plan,tarifa_comercial,tarifa_moneda_historico,estado) VALUES(1,?,?,?,500,'GTQ','Cerrado')",[codigo,demo.clienteTmsId,fecha]);ids.push(r.insertId);}
   await db.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_por) VALUES(?,1,5,?,'DEMO-TMS19-FACT','2026-01-01',1000,'Emitida','GTQ',?)",[demo.facturaId,demo.clienteId,acceso.usuarioId]);
   for(const id of ids)await db.execute('INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES(?,?,500)',[demo.facturaId,id]);
   await db.execute("INSERT INTO auditoria(empresa_id,usuario,accion,modulo,detalle) VALUES(1,?,'VINCULO_CLIENTE_SINTETICO','tms',?)",[acceso.usuario,`DEMO-TMS19 cliente administrativo #${demo.clienteId} vinculado explícitamente a cliente TMS #${demo.clienteTmsId}; factura #${demo.facturaId}.`]);
   await db.commit();
  }catch(e){await db.rollback();throw e;}
 } else {
  assert.equal(clientes.length,1,'Cliente administrativo en conflicto o incompleto.');assert.equal(tms.length,1,'Cliente TMS en conflicto o incompleto.');assert.equal(facturas.length,1,'Factura en conflicto o incompleta.');assert.equal(viajes.length,2,'Viajes incompletos.');
  assert.equal(Number(clientes[0].id),demo.clienteId);assert.equal(clientes[0].nombre,'DEMO-TMS19 CLIENTE ADMINISTRATIVO');assert.equal(Number(clientes[0].tms_cliente_id),demo.clienteTmsId);
  assert.equal(Number(tms[0].id),demo.clienteTmsId);assert.equal(tms[0].nombre,'DEMO-TMS19 CLIENTE TMS');
  assert.equal(Number(facturas[0].id),demo.facturaId);assert.equal(facturas[0].numero_factura,'DEMO-TMS19-FACT');assert.equal(String(facturas[0].monto_total),'1000.00');assert.equal(facturas[0].moneda,'GTQ');
 }
 const [relaciones]=await db.execute("SELECT c.id cliente,c.empresa_id empresa,c.tms_cliente_id,t.id tms,t.empresa_id empresa_tms,f.id factura,f.entidad_id,f.cliente_id,p.id plan,p.codigo,p.cliente_id cliente_plan,v.monto_asignado FROM clientes c JOIN tms_clientes t ON t.id=c.tms_cliente_id AND t.empresa_id=c.empresa_id JOIN fact_facturas f ON f.cliente_id=c.id AND f.empresa_id=c.empresa_id JOIN fact_factura_viajes v ON v.factura_id=f.id JOIN tms_planes_viaje p ON p.id=v.plan_id AND p.empresa_id=c.empresa_id AND p.cliente_id=t.id WHERE c.id=? AND f.id=? ORDER BY p.codigo",[demo.clienteId,demo.facturaId]);
 assert.equal(relaciones.length,2);for(const r of relaciones){assert.equal(Number(r.empresa),1);assert.equal(Number(r.empresa_tms),1);assert.equal(Number(r.entidad_id),5);assert.equal(Number(r.tms),demo.clienteTmsId);assert.equal(String(r.monto_asignado),'500.00');}
 assert.deepEqual(relaciones.map(r=>r.codigo),['DEMO-TMS19-V1','DEMO-TMS19-V2']);
 const [evidencia]=await db.execute("SELECT id FROM auditoria WHERE empresa_id=1 AND accion='VINCULO_CLIENTE_SINTETICO' AND modulo='tms' AND detalle=?",[`DEMO-TMS19 cliente administrativo #${demo.clienteId} vinculado explícitamente a cliente TMS #${demo.clienteTmsId}; factura #${demo.facturaId}.`]);assert.equal(evidencia.length,1,'Falta auditoría única del vínculo.');
 const base='http://127.0.0.1:3197';const login=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:acceso.usuario,password:acceso.password})});assert.equal(login.status,200);
 const cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');assert(cookie);
 async function api(path,method='GET',body){const r=await fetch(`${base}${path}`,{method,headers:{cookie,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json();if(!r.ok)throw Error(`${method} ${path}: ${r.status} ${JSON.stringify(data)}`);return data;}
 const [cobros]=await db.execute("SELECT id,monto FROM fact_pagos WHERE empresa_id=1 AND factura_id=? AND referencia='DEMO-TMS19-COBRO'",[demo.facturaId]);
 if(!cobros.length)await api('/api/empresas/qa/contabilidad/cxc/cobros?entidad=5','POST',{facturaId:demo.facturaId,fechaPago:'2026-01-03',monto:300,medioPago:'Transferencia',referencia:'DEMO-TMS19-COBRO'});
 else {assert.equal(cobros.length,1);assert.equal(String(cobros[0].monto),'300.00');}
 const ruta='/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5';
 const anticipo=await api(ruta,'POST',{clienteId:demo.clienteId,fecha:'2026-01-02',monto:'400.00',referencia:'DEMO-TMS19-ANTICIPO',clave:'demo_tms19_registro_0001',moneda:'GTQ'});
 const [apps]=await db.execute('SELECT id,monto,reversado_en FROM fact_anticipo_aplicacion_lab WHERE empresa_id=1 AND entidad_id=5 AND cliente_id=? AND anticipo_id=? AND factura_id=? ORDER BY id',[demo.clienteId,anticipo.id,demo.facturaId]);
 const vigentes=apps.filter(x=>!x.reversado_en);assert(vigentes.length<=1);
 if(!vigentes.length)await api(ruta,'POST',{accion:'aplicar',anticipoId:anticipo.id,facturaId:demo.facturaId,fecha:'2026-01-03',monto:'400.00',clave:`demo_tms19_aplicacion_${String(apps.length+1).padStart(6,'0')}`});
 else assert.equal(String(vigentes[0].monto),'400.00');
 const fin=await api(`/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5&planId=${relaciones[0].plan}`);const gtq=fin.totales.find(x=>x.moneda==='GTQ');
 assert.deepEqual(gtq,{moneda:'GTQ',facturas:1,total:'1000.00',cobrado:'300.00',anticipado:'400.00',pendiente:'300.00'});
 const despues=await huellaOriginal();assert.equal(despues,antes,'El escenario original o las facturas compartidas cambiaron durante la preparación.');
 console.log(JSON.stringify({empresa:'qa',entidad:5,usuario:acceso.usuario,cliente:demo.clienteId,clienteTms:demo.clienteTmsId,factura:demo.facturaId,numero:'DEMO-TMS19-FACT',viajes:relaciones.map(r=>({id:r.plan,codigo:r.codigo})),anticipo:anticipo.id,saldo:gtq,huellaOriginal:antes,archivo},null,2));
}finally{await db.end();}
