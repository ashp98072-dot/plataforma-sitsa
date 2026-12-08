import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";

if (process.platform !== "win32" || process.env.MIL06_LAB_LOCAL !== "si") throw Error("Solo laboratorio local explícito.");
const raiz = "D:/Desarrollo/Novalvion/Milenium-Laboratorio";
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,"utf8"))?.[1];
const acceso = JSON.parse(readFileSync(`${raiz}/acceso-demo-financiera-tms15.json`,"utf8"));
assert(password); assert.equal(acceso.usuario,"demo_tms15");
const db = await mysql.createConnection({ host:"127.0.0.1", port:3407, user:"root", password, database:"mil06_sintetico" });
try {
 const [[s]] = await db.query("SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port");
 assert.equal(s.db,"mil06_sintetico"); assert.match(s.version,/^11\.8\.9-MariaDB/);
 assert.equal(String(s.dir).replaceAll("\\","/").replace(/\/$/,"").toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());
 assert.equal(s.binding,"127.0.0.1"); assert.equal(Number(s.port),3407);
 const [[lock]] = await db.query("SELECT GET_LOCK('mil06_demo_tms20_paginacion',0) l"); assert.equal(Number(lock.l),1);
 const [existing] = await db.query("SELECT id,tms_cliente_id FROM clientes WHERE empresa_id=1 AND nombre='DEMO-TMS20 PAGINACION ADMIN'");
 assert(existing.length<=1);
 if (!existing.length) {
  const admin=randomInt(100000000,999999999), tms=randomInt(100000000,999999999);
  await db.beginTransaction();
  try {
   await db.execute("INSERT INTO tms_clientes(id,empresa_id,nombre) VALUES(?,1,'DEMO-TMS20 PAGINACION TMS')",[tms]);
   await db.execute("INSERT INTO clientes(id,empresa_id,nombre,tms_cliente_id) VALUES(?,1,'DEMO-TMS20 PAGINACION ADMIN',?)",[admin,tms]);
   const fecha=new Date().toLocaleDateString("en-CA",{timeZone:"America/Guatemala"});
   for(let i=1;i<=51;i++){
    const n=String(i).padStart(3,"0"), id=randomInt(100000000,999999999);
    const [p]=await db.execute("INSERT INTO tms_planes_viaje(empresa_id,codigo,cliente_id,fecha_plan,tarifa_comercial,tarifa_moneda_historico,estado) VALUES(1,?,?,?,1,'GTQ','Cerrado')",[`DEMO-TMS20-V${n}`,tms,fecha]);
    await db.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_por) VALUES(?,1,5,?,?,?,1,'Emitida','GTQ',?)",[id,admin,`DEMO-TMS20-F${n}`,fecha,acceso.usuarioId]);
    await db.execute("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES(?,?,1)",[id,p.insertId]);
   }
   await db.execute("INSERT INTO auditoria(empresa_id,usuario,accion,modulo,detalle) VALUES(1,?,'PREPARAR_PAGINACION_SINTETICA','tms',?)",[acceso.usuario,`DEMO-TMS20 clientes ${admin}/${tms}, 51 facturas independientes.`]);
   await db.commit();
  } catch(e) { await db.rollback(); throw e; }
 }
 const [relations]=await db.query("SELECT c.id admin,c.tms_cliente_id tms,f.id factura,f.numero_factura,p.codigo,p.cliente_id,p.empresa_id,f.entidad_id,f.monto_total,f.moneda FROM clientes c JOIN tms_clientes t ON t.id=c.tms_cliente_id AND t.empresa_id=c.empresa_id JOIN fact_facturas f ON f.cliente_id=c.id AND f.empresa_id=c.empresa_id JOIN fact_factura_viajes v ON v.factura_id=f.id JOIN tms_planes_viaje p ON p.id=v.plan_id AND p.empresa_id=c.empresa_id WHERE c.empresa_id=1 AND c.nombre='DEMO-TMS20 PAGINACION ADMIN' ORDER BY f.numero_factura");
 assert.equal(relations.length,51); assert.equal(new Set(relations.map(r=>r.factura)).size,51);
 for(const [i,r] of relations.entries()){const n=String(i+1).padStart(3,"0");assert.equal(r.numero_factura,`DEMO-TMS20-F${n}`);assert.equal(r.codigo,`DEMO-TMS20-V${n}`);assert.equal(Number(r.cliente_id),Number(r.tms));assert.equal(Number(r.entidad_id),5);assert.equal(String(r.monto_total),"1.00");assert.equal(r.moneda,"GTQ");}
 const login=await fetch("http://127.0.0.1:3197/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:acceso.usuario,password:acceso.password})});assert.equal(login.status,200);
 const cookie=login.headers.getSetCookie().map(x=>x.split(";")[0]).join("; ");assert(cookie);
 const url=`http://127.0.0.1:3197/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5&clienteId=${relations[0].tms}`;
 const resultados=[];for(const pagina of [1,2]){const r=await fetch(`${url}&paginaDetalle=${pagina}`,{headers:{cookie}});assert.equal(r.status,200);resultados.push(await r.json());}
 assert.equal(resultados[0].totalDetalle,51);assert.equal(resultados[0].facturas.length,50);assert.equal(resultados[1].facturas.length,1);assert.deepEqual(resultados[0].totales,resultados[1].totales);
 assert.deepEqual(resultados[0].totales.find(t=>t.moneda==="GTQ"),{moneda:"GTQ",facturas:51,total:"51.00",cobrado:"0.00",anticipado:"0.00",pendiente:"51.00"});
 console.log(JSON.stringify({empresa:"qa",entidad:5,clienteAdmin:relations[0].admin,clienteTms:relations[0].tms,viajes:"DEMO-TMS20-V001 a V051",facturas:"DEMO-TMS20-F001 a F051",total:"51.00",primera:50,segunda:1}));
} finally { await db.end(); }
