import assert from 'node:assert/strict';
import { randomBytes, randomInt, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import mysql from 'mysql2/promise';

// Esta herramienta solo prepara datos identificados del laboratorio local; nunca borra registros.
if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio local explícito.');
const raiz = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const archivo = `${raiz}/acceso-demo-financiera-tms15.json`;
const root = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, 'utf8'))?.[1];
assert(root, 'Credencial sintética ausente.');
const db = await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password:root,database:'mil06_sintetico'});
try {
 const [[s]] = await db.query('SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port');
 assert.equal(s.db,'mil06_sintetico'); assert.match(s.version,/^11\.8\.9-MariaDB/);
 assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());
 assert.equal(s.binding,'127.0.0.1'); assert.equal(Number(s.port),3407);
 const [[l]] = await db.query("SELECT GET_LOCK('mil06_demo_financiera_tms15',0) adquirido"); assert.equal(Number(l.adquirido),1,'Ya hay otra preparación en ejecución.');
 if (!existsSync(archivo)) writeFileSync(archivo,JSON.stringify({version:1,usuario:'demo_tms15',password:randomBytes(24).toString('hex'),salt:randomBytes(16).toString('hex'),usuarioId:randomInt(100000000,999999999),facturaId:randomInt(100000000,999999999)},null,2),{flag:'wx'});
 const demo=JSON.parse(readFileSync(archivo,'utf8'));
 assert.equal(demo.version,1); assert.equal(demo.usuario,'demo_tms15'); assert.match(demo.password,/^[a-f0-9]{48}$/); assert.match(demo.salt,/^[a-f0-9]{32}$/);
 const [[empresa]] = await db.query("SELECT id FROM empresas WHERE id=1 AND slug='qa'");
 const [[entidad]] = await db.query('SELECT id FROM cont_entidades WHERE empresa_id=1 AND id=5 AND activa=1');
 const [[cliente]] = await db.query('SELECT id FROM clientes WHERE empresa_id=1 AND id=1');
 assert(empresa && entidad && cliente,'Falta empresa, entidad o cliente sintético conocido.');
 const [usuarios] = await db.execute('SELECT id,username FROM usuarios WHERE id=? OR username=?',[demo.usuarioId,demo.usuario]);
 const [facturas] = await db.execute("SELECT id FROM fact_facturas WHERE id=? OR (empresa_id=1 AND numero_factura='DEMO-TMS15-FACT')",[demo.facturaId]);
 const [planesExistentes] = await db.query("SELECT id,codigo FROM tms_planes_viaje WHERE empresa_id=1 AND codigo IN ('DEMO-TMS15-V1','DEMO-TMS15-V2')");
 if (!usuarios.length && !facturas.length && !planesExistentes.length) {
  await db.beginTransaction();
  try {
   await db.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas,password_hash,salt) VALUES(?,?,?,'Visualizador',1,0,?,?)",[demo.usuarioId,demo.usuario,'Demostración financiera sintética',scryptSync(demo.password,demo.salt,64).toString('hex'),demo.salt]);
   await db.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[demo.usuarioId]);
   for(const modulo of ['tms','programacion','contabilidad','cxc_cuentas','cxc_cobros','cxc_anular_cobro']) await db.execute('INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,?,1,0,1,0)',[demo.usuarioId,modulo]);
   await db.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[demo.usuarioId,demo.usuarioId]);
   const [cr]=await db.execute("INSERT INTO tms_clientes(empresa_id,nombre) VALUES(1,'DEMO-TMS15 CLIENTE SINTETICO')");
   const fecha=new Date().toLocaleDateString('en-CA',{timeZone:'America/Guatemala'});
   const ids=[]; for(const codigo of ['DEMO-TMS15-V1','DEMO-TMS15-V2']) {const [r]=await db.execute("INSERT INTO tms_planes_viaje(empresa_id,codigo,cliente_id,fecha_plan,tarifa_comercial,tarifa_moneda_historico,estado) VALUES(1,?,?,?,500,'GTQ','Cerrado')",[codigo,cr.insertId,fecha]);ids.push(r.insertId);}
   await db.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_por) VALUES(?,1,5,1,'DEMO-TMS15-FACT','2026-01-01',1000,'Emitida','GTQ',?)",[demo.facturaId,demo.usuarioId]);
   for(const id of ids) await db.execute('INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES(?,?,500)',[demo.facturaId,id]);
   await db.commit();
  } catch(e) {await db.rollback();throw e;}
 } else {
  assert.equal(usuarios.length,1,'Colisión o escenario parcial: usuario.');assert.equal(Number(usuarios[0].id),demo.usuarioId);assert.equal(usuarios[0].username,demo.usuario);
  assert.equal(facturas.length,1,'Colisión o escenario parcial: factura.');assert.equal(Number(facturas[0].id),demo.facturaId);assert.equal(planesExistentes.length,2,'Escenario parcial: viajes.');
 }
 const [[f]] = await db.execute("SELECT id FROM fact_facturas WHERE id=? AND empresa_id=1 AND entidad_id=5 AND cliente_id=1 AND numero_factura='DEMO-TMS15-FACT' AND monto_total=1000 AND estado_admin='Emitida' AND moneda='GTQ'",[demo.facturaId]);assert(f,'Factura alterada.');
 const [planes] = await db.execute("SELECT p.id,p.codigo FROM tms_planes_viaje p JOIN fact_factura_viajes v ON v.plan_id=p.id WHERE p.empresa_id=1 AND v.factura_id=? AND v.monto_asignado=500 ORDER BY p.codigo",[demo.facturaId]);assert.equal(planes.length,2,'Vínculos alterados.');
 const base='http://127.0.0.1:3197';
 const login=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:demo.usuario,password:demo.password})});assert.equal(login.status,200,'No se pudo autenticar el actor sintético.');
 const cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');assert(cookie,'Falta cookie de sesión.');
 async function api(path,method='GET',body) {const r=await fetch(`${base}${path}`,{method,headers:{cookie,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json();if(!r.ok) throw Error(`${method} ${path}: ${r.status} ${JSON.stringify(data)}`);return data;}
 const anticipo='/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5';
 const [cobros]=await db.execute("SELECT id,monto FROM fact_pagos WHERE empresa_id=1 AND factura_id=? AND referencia='DEMO-TMS15-COBRO'",[demo.facturaId]);
 if(!cobros.length) await api('/api/empresas/qa/contabilidad/cxc/cobros?entidad=5','POST',{facturaId:demo.facturaId,fechaPago:'2026-01-03',monto:300,medioPago:'Transferencia',referencia:'DEMO-TMS15-COBRO'});
 else {assert.equal(cobros.length,1);assert.equal(String(cobros[0].monto),'300.00');}
 const a=await api(anticipo,'POST',{clienteId:1,fecha:'2026-01-02',monto:'400.00',referencia:'DEMO-TMS15-ANTICIPO',clave:'demo_tms15_registro_0001',moneda:'GTQ'});
 const [aplicaciones]=await db.execute('SELECT id,monto,reversado_en FROM fact_anticipo_aplicacion_lab WHERE empresa_id=1 AND entidad_id=5 AND anticipo_id=? AND factura_id=? ORDER BY id',[a.id,demo.facturaId]);
 const activas=aplicaciones.filter(x=>!x.reversado_en);assert(activas.length<=1,'Más de una aplicación vigente.');
 if(!activas.length) await api(anticipo,'POST',{accion:'aplicar',anticipoId:a.id,facturaId:demo.facturaId,fecha:'2026-01-03',monto:'400.00',clave:`demo_tms15_aplicacion_${String(aplicaciones.length+1).padStart(6,'0')}`});
 else assert.equal(String(activas[0].monto),'400.00');
 const fin=await api(`/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5&planId=${planes[0].id}`);
 const gtq=fin.totales.find(x=>x.moneda==='GTQ');assert(gtq);assert.equal(gtq.facturas,1);assert.equal(gtq.total,'1000.00');assert.equal(gtq.cobrado,'300.00');assert.equal(gtq.anticipado,'400.00');assert.equal(gtq.pendiente,'300.00');
 console.log(JSON.stringify({empresa:'qa',entidad:5,usuario:demo.usuario,factura:demo.facturaId,numero:'DEMO-TMS15-FACT',viajes:planes,anticipo:a.id,saldo:gtq,credenciales:archivo},null,2));
} finally {await db.end();}
