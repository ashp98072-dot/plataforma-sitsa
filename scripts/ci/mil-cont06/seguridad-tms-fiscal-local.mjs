import assert from 'node:assert/strict';
import {randomBytes,randomInt,scryptSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import mysql from 'mysql2/promise';

if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si') throw Error('Solo laboratorio sintético explícito.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const password=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,'utf8'))?.[1];assert(password);
const c=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
const id=randomInt(100000000,999999999),username=`qa_fiscal_tms_${id}`,clave=randomBytes(24).toString('hex'),salt=randomBytes(16).toString('hex');let creado=false;
try{
 const [[s]]=await c.query('SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port');
 assert.equal(s.db,'mil06_sintetico');assert.match(s.version,/^11\.8\.9-MariaDB/);assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());assert.equal(s.binding,'127.0.0.1');assert.equal(Number(s.port),3407);
 await c.beginTransaction();try{
  await c.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas,password_hash,salt) VALUES(?,?,?,'Visualizador',1,0,?,?)",[id,username,'Prueba fiscal TMS sintética',scryptSync(clave,salt,64).toString('hex'),salt]);
  await c.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id]);
  for(const modulo of ['tms','programacion','programacion_exportar','cxc_cobros'])await c.execute('INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,?,1,0,0,0)',[id,modulo]);
  await c.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[id,id]);await c.commit();creado=true;
 }catch(e){await c.rollback();throw e;}
 const base='http://127.0.0.1:3197';
 const login=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password:clave})});assert.equal(login.status,200);
 const cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');assert(cookie);
 const get=path=>fetch(`${base}${path}`,{headers:{cookie},cache:'no-store'});
 const fin='/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5';
 assert.equal((await get(fin)).status,200);assert.equal((await get(`${fin}&formato=xlsx`)).status,200);assert.equal((await get(`${fin}&formato=pdf`)).status,200);
 const listado='/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5&paginado=1';
 const pag=await get(`${listado}&pagina=2&paginaMovimientos=2`);assert.equal(pag.status,200);const paginas=await pag.json();assert(paginas.total>20);assert.equal(paginas.anticipos.length,20);assert(paginas.movimientos.length<=20);
 if(paginas.total>100){const sexta=await get(`${listado}&pagina=6`);assert.equal(sexta.status,200);const datos=await sexta.json();assert(datos.anticipos.length>0);const referencia=datos.anticipos[0].referencia;const busqueda=await get(`${listado}&referencia=${encodeURIComponent(referencia)}`);assert.equal(busqueda.status,200);assert((await busqueda.json()).anticipos.some(x=>x.referencia===referencia));}
 const filtrado=await get(`${listado}&referencia=DEMO-TMS15-ANTICIPO&estado=Vigente&factura=DEMO-TMS15-FACT`);assert.equal(filtrado.status,200);const resultado=await filtrado.json();assert.equal(resultado.total,1);assert.equal(resultado.anticipos[0].referencia,'DEMO-TMS15-ANTICIPO');assert(resultado.movimientos.every(m=>m.referencia==='DEMO-TMS15-ANTICIPO'&&!m.reversadoEn));
 const opciones=await get('/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5&opciones=1&selectores=1&clienteId=1&monedaFactura=GTQ&buscarFactura=DEMO-TMS15-FACT');assert.equal(opciones.status,200);const catalogoFactura=await opciones.json();assert.equal(catalogoFactura.totalFacturas,1);assert.equal(catalogoFactura.facturas[0].numero_factura,'DEMO-TMS15-FACT');
 const selector='/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5&opciones=1&selectores=1&clienteId=1&monedaFactura=GTQ';
 const [op1,op2]=await Promise.all([(await get(`${selector}&paginaFactura=1`)).json(),(await get(`${selector}&paginaFactura=2`)).json()]);
 if(op1.totalFacturas>20){assert.equal(op1.facturas.length,20);assert(op2.facturas.length>0);const ids=new Set(op1.facturas.map(x=>x.id));assert(op2.facturas.every(x=>!ids.has(x.id)));}
 if(paginas.totalMovimientos>20){const primera=await (await get(`${listado}&paginaMovimientos=1`)).json();assert(primera.movimientos.every(x=>!paginas.movimientos.some(y=>y.id===x.id)));}
 const [otras]=await c.query('SELECT id,empresa_id FROM cont_entidades WHERE activa=1 AND (empresa_id<>1 OR id<>5) ORDER BY empresa_id,id');
 const misma=otras.find(e=>Number(e.empresa_id)===1),ajena=otras.find(e=>Number(e.empresa_id)!==1);assert(misma&&ajena,'Se necesitan entidades sintéticas distintas para probar aislamiento.');
 for(const entidad of [misma.id,ajena.id]) for(const formato of ['', '&formato=xlsx', '&formato=pdf']) assert.equal((await get(`/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=${entidad}${formato}`)).status,403);
 const [empresas]=await c.query('SELECT slug FROM empresas WHERE id<>1 ORDER BY id LIMIT 1');assert.equal(empresas.length,1,'Falta empresa sintética ajena.');
 assert([403,404].includes((await get(`/api/empresas/${encodeURIComponent(empresas[0].slug)}/tms/reportes/viajes/finanzas?entidad=${ajena.id}`)).status));
 assert.equal((await get('/api/empresas/qa/tms/planes?id=1')).status,403);
 for(const ruta of ['reporte-pdf','resumen-liquidacion','cargos','liquidacion']) {
  const respuesta=await get(`/api/empresas/qa/tms/planes/1/${ruta}`);
  assert.equal(respuesta.status,403,`La contención fiscal de ${ruta} debe aplicarse antes de leer el viaje.`);
  assert.equal(respuesta.headers.get('cache-control'),'private, no-store');
 }
 await c.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 assert.equal((await get(fin)).status,403);assert.equal((await get(`${fin}&formato=xlsx`)).status,403);assert.equal((await get(`${fin}&formato=pdf`)).status,403);
 assert.equal((await get('/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5&opciones=1')).status,403);
 const catalogo=await get('/api/empresas/qa/tms/reportes/viajes/finanzas?catalogo=1');assert.equal(catalogo.status,200);assert.deepEqual((await catalogo.json()).entidades,[]);
 console.log('Actor independiente: resumen y Excel/PDF autorizados; entidad no autorizada, ruta heredada y accesos tras revocación rechazados.');
}finally{
 if(creado){await c.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);await c.execute('UPDATE usuarios SET activo=0 WHERE id=?',[id]);}
 await c.end();
}
