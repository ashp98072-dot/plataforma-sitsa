import assert from 'node:assert/strict';
import {readFileSync,mkdirSync} from 'node:fs';
import {randomBytes,randomInt,randomUUID,scryptSync} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import mysql from 'mysql2/promise';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local explícito.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const rootPassword=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,'utf8'))?.[1];assert(rootPassword);
const db=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password:rootPassword,database:'mil06_sintetico'});
const id=randomInt(100000000,999999999),factura=randomInt(100000000,999999999),username=`qa_anticipo_${id}`,password=randomBytes(32).toString('hex'),salt=randomBytes(16).toString('hex'),hash=scryptSync(password,salt,64).toString('hex');let browser,p,creado=false;
try{
 const [[s]]=await db.query('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port port,VERSION() version');
 assert.equal(s.db,'mil06_sintetico');assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());assert.equal(s.binding,'127.0.0.1');assert.equal(Number(s.port),3407);assert.match(s.version,/^11\.8\.9-MariaDB/);
 await db.beginTransaction();try{
  await db.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas,password_hash,salt) VALUES(?,?,?,'Contabilidad',1,0,?,?)",[id,username,'Prueba visual sintética',hash,salt]);
  await db.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id]);
  for(const modulo of ['contabilidad','cxc_cuentas','cxc_cobros','cxc_anular_cobro'])await db.execute('INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,?,1,0,1,0)',[id,modulo]);
  await db.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda) VALUES(?,1,5,1,?,'2026-01-01',10,'Emitida','GTQ')",[factura,`VIS-${factura}`]);
  await db.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[id,id]);await db.commit();creado=true;
 }catch(e){await db.rollback();throw e;}
 const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const c=await browser.newContext();c.setDefaultTimeout(30000);assert.equal((await c.request.post('http://127.0.0.1:3159/api/auth/login',{data:{username,password},timeout:90000})).status(),200);
 p=await c.newPage();await p.goto('http://127.0.0.1:3159/e/qa/contabilidad/cxc',{waitUntil:'domcontentloaded',timeout:120000});
 await p.getByLabel('Entidad').selectOption('5');await p.getByRole('button',{name:'Anticipos sintéticos'}).click();
 await p.getByLabel('Cliente',{exact:true}).selectOption('1');await p.getByLabel('Fecha',{exact:true}).fill('2026-01-02');await p.getByLabel('Moneda',{exact:true}).selectOption('GTQ');await p.getByLabel('Monto',{exact:true}).fill('7.25');
 const ref=`VIS-${randomUUID()}`;await p.getByLabel('Referencia',{exact:true}).fill(ref);
 let terminarInterceptacion;const interceptada=new Promise(resolve=>{terminarInterceptacion=resolve;});
 await p.route('**/anticipos-lab?*',async route=>{if(route.request().method()!=='POST')return route.continue();let estado=0;try{const r=await route.fetch();estado=r.status();}catch{/* La prueba debe fallar si el servidor no confirmó. */}await route.abort('failed');terminarInterceptacion(estado);},{times:1});
 await p.getByRole('button',{name:'Registrar anticipo'}).click();assert.equal(await interceptada,201,'El servidor no confirmó el registro antes de simular la pérdida.');await p.getByRole('button',{name:'Recuperar solicitud'}).waitFor();
 await p.reload({waitUntil:'domcontentloaded'});await p.getByLabel('Entidad').selectOption('5');await p.getByRole('button',{name:'Anticipos sintéticos'}).click();await p.getByRole('button',{name:'Recuperar solicitud'}).click();
 await p.getByRole('status').waitFor();await p.getByRole('row').filter({hasText:ref}).getByText('7.25').first().waitFor();
 const [rows]=await db.execute('SELECT id FROM fact_anticipo_lab WHERE empresa_id=1 AND entidad_id=5 AND referencia=?',[ref]);assert.equal(rows.length,1);
 const anticipo=rows[0].id;await p.getByLabel('Seleccionar anticipo').selectOption(String(anticipo));await p.getByLabel('Factura',{exact:true}).selectOption(String(factura));await p.getByLabel('Fecha de aplicación').fill('2026-01-03');await p.getByLabel('Importe a aplicar').fill('5.25');await p.getByRole('button',{name:'Aplicar anticipo'}).click();
 await p.getByRole('row').filter({hasText:`#${factura}`}).getByText('GTQ 5.25').waitFor();
 const linea=p.getByRole('row').filter({hasText:ref});await linea.getByText('2.00',{exact:true}).waitFor();
 await p.getByLabel('Motivo de reversión').fill('Reversión de prueba');p.once('dialog',dialog=>dialog.accept());await p.getByRole('row').filter({hasText:`#${factura}`}).getByRole('button',{name:'Revertir'}).click();
 await p.getByRole('row').filter({hasText:`#${factura}`}).getByText('Reversado',{exact:true}).waitFor();await linea.getByText('7.25',{exact:true}).first().waitFor();
 mkdirSync('artifacts/mil-cont07a',{recursive:true});await p.screenshot({path:'artifacts/mil-cont07a/anticipo-recuperado.png',fullPage:true});
 console.log('Registro recuperado, aplicación y reversión comprobados visualmente en el laboratorio.');
}catch(e){if(p){mkdirSync('artifacts/mil-cont07a',{recursive:true});await p.screenshot({path:'artifacts/mil-cont07a/anticipo-error.png',fullPage:true}).catch(()=>{});}throw e;}finally{
 if(browser)await browser.close();
 if(creado){await db.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);await db.execute('UPDATE usuarios SET activo=0 WHERE id=?',[id]);}
 await db.end();
}
