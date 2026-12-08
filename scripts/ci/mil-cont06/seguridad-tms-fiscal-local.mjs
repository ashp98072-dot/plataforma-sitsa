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
 assert.equal((await get('/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=999999')).status,403);
 assert.equal((await get('/api/empresas/qa/tms/planes?id=1')).status,403);
 await c.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 assert.equal((await get(fin)).status,403);assert.equal((await get(`${fin}&formato=xlsx`)).status,403);assert.equal((await get(`${fin}&formato=pdf`)).status,403);
 assert.equal((await get('/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=5&opciones=1')).status,403);
 const catalogo=await get('/api/empresas/qa/tms/reportes/viajes/finanzas?catalogo=1');assert.equal(catalogo.status,200);assert.deepEqual((await catalogo.json()).entidades,[]);
 console.log('Actor independiente: resumen y Excel/PDF autorizados; entidad no autorizada, ruta heredada y accesos tras revocación rechazados.');
}finally{
 if(creado){await c.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);await c.execute('UPDATE usuarios SET activo=0 WHERE id=?',[id]);}
 await c.end();
}
