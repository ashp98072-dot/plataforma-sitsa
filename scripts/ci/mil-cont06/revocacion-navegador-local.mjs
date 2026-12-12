import assert from 'node:assert/strict';
import { randomBytes, randomInt, scryptSync } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si') throw Error('Solo laboratorio sintético explícito.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const password=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,'utf8'))?.[1]; assert(password);
const c=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
const [[s]]=await c.query('SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port');
assert.equal(s.db,'mil06_sintetico'); assert.match(s.version,/^11\.8\.9-MariaDB/);
assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());
assert.equal(s.binding,'127.0.0.1'); assert.equal(Number(s.port),3407);
const id=randomInt(100000000,999999999),username=`qa_revoca_visual_${id}`,clave=randomBytes(24).toString('hex'),salt=randomBytes(16).toString('hex');
const evidencia=`${raiz}/evidencias-tms/revocacion-${Date.now()}`; mkdirSync(evidencia,{recursive:true}); let creado=false; let browser;
try {
 await c.beginTransaction(); try {
  await c.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas,password_hash,salt) VALUES(?,?,?,'Visualizador',1,0,?,?)",[id,username,'Revocación visual sintética',scryptSync(clave,salt,64).toString('hex'),salt]);
  await c.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id]);
  for(const modulo of ['tms','programacion','programacion_exportar','cxc_cobros']) await c.execute('INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,?,1,0,0,0)',[id,modulo]);
  await c.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[id,id]); await c.commit(); creado=true;
 } catch(e){await c.rollback();throw e;}
 const {chromium}=await import(pathToFileURL(`${raiz}/herramientas-navegador/node_modules/playwright/index.mjs`).href);
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const contexto=await browser.newContext({viewport:{width:1600,height:1000}}), page=await contexto.newPage(), base='http://127.0.0.1:3197';
 const login=await contexto.request.post(`${base}/api/auth/login`,{data:{username,password:clave}}); assert.equal(login.status(),200);
 await page.goto(`${base}/e/qa/reportes/viajes`,{waitUntil:'networkidle',timeout:120000});
 const panel=page.getByRole('region',{name:'Finanzas de viajes'});await panel.getByLabel('Entidad fiscal').selectOption('5');await panel.getByRole('button',{name:'Consultar'}).click();
 await panel.getByText('Detalle de facturas vinculadas',{exact:true}).click();
 await panel.locator('td:visible').filter({hasText:/^300\.00$/}).first().waitFor();await page.screenshot({path:`${evidencia}/autorizado.png`,fullPage:true});
 await c.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 for(const formato of ['','&formato=xlsx','&formato=pdf']) assert.equal((await contexto.request.get(`${base}/api/empresas/qa/tms/reportes/viajes/finanzas?entidad=5${formato}`)).status(),403);
 await page.reload({waitUntil:'networkidle',timeout:120000});
 await panel.getByLabel('Entidad fiscal').waitFor();
 assert.equal(await panel.getByLabel('Entidad fiscal').locator('option[value="5"]').count(),0);
 assert.equal(await panel.getByText('300.00',{exact:true}).count(),0);
 await page.screenshot({path:`${evidencia}/revocado.png`,fullPage:true}); console.log(JSON.stringify({evidencia,actor:id,resultado:'autorizado y revocado con la misma sesión'}));
}finally{
 if(browser) await browser.close();
 if(creado){await c.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);await c.execute('UPDATE usuarios SET activo=0 WHERE id=?',[id]);}
 await c.end();
}
