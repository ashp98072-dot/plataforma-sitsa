import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { randomBytes, randomInt, randomUUID, scryptSync } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';

if(process.platform!=='win32'||process.env.MIL07_PRUEBA_CXP!=='si')throw Error('Solo laboratorio local explícito.');
const base='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const rootPassword=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${base}/cliente-sintetico.ini`,'utf8'))?.[1];assert(rootPassword);
const db=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password:rootPassword,database:'mil06_sintetico'});
const id=randomInt(100000000,999999999),factura=randomInt(100000000,999999999),username=`qa_cxp_${id}`,password=randomBytes(32).toString('hex'),salt=randomBytes(16).toString('hex'),hash=scryptSync(password,salt,64).toString('hex');
let browser, page, creado=false;
try {
 const [[s]]=await db.query('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port port,VERSION() version');
 assert.equal(s.db,'mil06_sintetico');assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${base}/datos-sinteticos`.toLowerCase());assert.equal(s.binding,'127.0.0.1');assert.equal(Number(s.port),3407);assert.match(s.version,/^11\.8\.9-MariaDB/);
 await db.beginTransaction();try {
  await db.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas,password_hash,salt) VALUES(?,?,?,'Contabilidad',1,0,?,?)",[id,username,'Prueba visual CxP',hash,salt]);
  await db.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id]);
  for(const modulo of ['contabilidad','cxp_facturas','cxp_pagos','cxp_reversar_pago'])await db.execute('INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,?,1,0,1,0)',[id,modulo]);
  await db.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[id,id]);
  await db.execute("INSERT INTO cxp_facturas(id,empresa_id,entidad_id,proveedor_id,tipo_documento,serie,numero,serie_norm,numero_norm,fecha_documento,base_neto,iva_monto,total_documento,isr_porcentaje,isr_monto,total_neto_pagar,regla_isr,regimen_fiscal_snapshot,sujeto_isr_snapshot,creado_por) VALUES(?,1,5,3,'FACTURA','VIS',?,'VIS',?,'2026-01-01',1200,0,1200,0,0,1200,'SINTETICA','GENERAL',0,?)",[factura,String(factura),String(factura),id]);
  await db.commit();creado=true;
 }catch(e){await db.rollback();throw e;}
 const {chromium}=await import(pathToFileURL(`${base}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const ctx=await browser.newContext();ctx.setDefaultTimeout(60000);
 assert.equal((await ctx.request.post('http://127.0.0.1:3162/api/auth/login',{data:{username,password},timeout:120000})).status(),200);
 page=await ctx.newPage();await page.goto('http://127.0.0.1:3162/e/qa/contabilidad/cxp',{waitUntil:'domcontentloaded',timeout:120000});
 await page.getByLabel('Entidad').selectOption('5');await page.getByRole('button',{name:'Anticipos de proveedores'}).click();
 await page.getByLabel('Proveedor ID').fill('3');await page.getByLabel('Fecha',{exact:true}).fill('2026-01-03');await page.getByLabel('Monto',{exact:true}).fill('800');await page.getByRole('combobox').nth(1).selectOption('GTQ');
 const ref=`VIS-${randomUUID()}`;await page.getByLabel('Referencia').fill(ref);await page.getByRole('button',{name:'Registrar anticipo'}).click();
 await page.getByRole('status').waitFor();const [rows]=await db.execute('SELECT id FROM cxp_anticipo_lab WHERE empresa_id=1 AND entidad_id=5 AND referencia=?',[ref]);assert.equal(rows.length,1);
 await page.getByLabel('Anticipo ID').fill(String(rows[0].id));await page.getByLabel('Factura ID').fill(String(factura));await page.getByLabel('Importe').fill('500');
 await page.getByRole('button',{name:'Confirmar moneda GTQ de factura'}).click();await page.getByRole('status').waitFor();await page.getByRole('button',{name:'Aplicar',exact:true}).click();
 const fila=page.locator('article').filter({hasText:ref});await fila.getByText(/disponible 300\.00/).waitFor();await page.getByLabel('Motivo de reversión').fill('Reversión visual');await fila.getByRole('button',{name:'Reversar',exact:true}).click();await fila.getByText(/disponible 800\.00/).waitFor();
 mkdirSync('artifacts/mil-cont07-cxp',{recursive:true});await page.screenshot({path:'artifacts/mil-cont07-cxp/anticipo-reversado.png',fullPage:true});
 console.log('Registro, aplicación y reversión verificados visualmente en CxP sintética.');
}catch(e){if(page){mkdirSync('artifacts/mil-cont07-cxp',{recursive:true});await page.screenshot({path:'artifacts/mil-cont07-cxp/error.png',fullPage:true}).catch(()=>{});}throw e;}
finally{if(browser)await browser.close();if(creado){await db.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);await db.execute('UPDATE usuarios SET activo=0 WHERE id=?',[id]);}await db.end();}
