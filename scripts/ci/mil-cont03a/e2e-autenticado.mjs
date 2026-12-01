import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import mysql from 'mysql2/promise';
import { SignJWT } from 'jose';
import { pathToFileURL } from 'node:url';

if (process.env.CI !== 'true' || process.env.MIL_CONT03A_E2E !== 'aislado-3407') throw Error('E2E requiere runner CI y MariaDB aislada');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const out = 'artifacts/mil-cont03a-e2e'; fs.mkdirSync(out, { recursive: true });
const db = `mil03a_${crypto.randomBytes(12).toString('hex')}`, secret = crypto.randomBytes(32).toString('hex');
const admin = await mysql.createConnection({ host:'127.0.0.1', port:3407, user:'root', password:'', multipleStatements:true });
let next, browser, page; const result = { ok:false, tests:[], screenshots:[] };
const check = (name, condition) => { assert.ok(condition, name); result.tests.push({name, status:'passed'}); };
const delay = ms => new Promise(r => setTimeout(r, ms));
function statements(text) {
  let delim=';', buffer=''; const all=[];
  for (const line of text.split(/\r?\n/)) {
    const d=line.trim().match(/^DELIMITER (.+)$/); if (d) { delim=d[1]; continue; }
    buffer+=`${line}\n`; if (line.trimEnd().endsWith(delim)) { const s=buffer.slice(0,buffer.lastIndexOf(delim)).trim(); if (s.replace(/--[^\n]*/g,'').trim()) all.push(s); buffer=''; }
  }
  return all;
}
try {
  const [[v]] = await admin.query('SELECT VERSION() v'); assert.match(v.v,/^11\.8\.9-MariaDB/);
  await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`);
  await admin.query(`USE \`${db}\``);
  await admin.query(`
    CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB;
    INSERT INTO empresas VALUES (1,'QA','Empresa sintetica','qa',NULL,1,'["tms","contabilidad"]'),(2,'QB','Empresa ajena','qb',NULL,1,'["tms","contabilidad"]');
    CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(80),nombre VARCHAR(100),rol_global VARCHAR(80),activo TINYINT,acceso_todas_empresas TINYINT) ENGINE=InnoDB;
    INSERT INTO usuarios VALUES(91,'admin_qa','Admin sintetico','Admin',1,1),(92,'limitado_qa','Sin permisos','Contabilidad',1,0),(93,'sin_compras','Sin permiso de compras','Contabilidad',1,0);
    CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;
    INSERT INTO usuario_empresa VALUES(92,1),(93,1);
    CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
    INSERT INTO usuario_modulo VALUES (92,NULL,'contabilidad',1,0,0,0),(92,NULL,'cxp_facturas',0,0,0,0),(92,NULL,'compras_requerimientos',0,0,0,0),(93,NULL,'contabilidad',1,0,0,0),(93,NULL,'cxp_facturas',1,0,0,0),(93,NULL,'compras_requerimientos',0,0,0,0);
    CREATE TABLE compras_proveedores(id INT PRIMARY KEY,empresa_id INT NOT NULL,nombre_comercial VARCHAR(200) NOT NULL,nit VARCHAR(30) NULL,dias_credito INT NULL,activo TINYINT NOT NULL DEFAULT 1,UNIQUE KEY uq_p(empresa_id,id)) ENGINE=InnoDB;
    INSERT INTO compras_proveedores VALUES(3,1,'Proveedor sintetico','111-1',30,1),(9,2,'Proveedor ajeno',NULL,NULL,1);
    CREATE TABLE cont_entidades(id INT PRIMARY KEY,empresa_id INT NOT NULL,codigo VARCHAR(40),nombre VARCHAR(100),activa TINYINT NOT NULL DEFAULT 1,UNIQUE KEY uq_e(empresa_id,id)) ENGINE=InnoDB;
    INSERT INTO cont_entidades VALUES(5,1,'A','Libro A',1),(6,1,'B','Libro B',1),(7,2,'C','Libro ajeno',1);
    CREATE TABLE cont_cuentas(id INT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NULL,codigo VARCHAR(40) NOT NULL,nombre VARCHAR(200) NOT NULL,tipo VARCHAR(40) NOT NULL,activa TINYINT NOT NULL DEFAULT 1,UNIQUE KEY uq_c(empresa_id,entidad_id,id)) ENGINE=InnoDB;
    CREATE TABLE cont_cxp(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT NOT NULL,proveedor VARCHAR(200) NOT NULL,monto DECIMAL(14,2) NOT NULL,saldo DECIMAL(14,2) NOT NULL) ENGINE=InnoDB;
    INSERT INTO cont_cxp(empresa_id,proveedor,monto,saldo) VALUES(1,'SINTETICO',100,100);
    CREATE TABLE cont_asientos(id INT PRIMARY KEY,empresa_id INT,entidad_id INT) ENGINE=InnoDB;
    CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT) ENGINE=InnoDB;
  `);
  for (const sql of statements(fs.readFileSync('sql/migrate-2026-11-cxp-m3a-base.sql','utf8'))) await admin.query(sql);
  // Pagos y aplicaciones son capacidades CxP existentes, no MIL-CONT-03B.
  for (const sql of statements(fs.readFileSync('sql/migrate-2026-11-cxp-m3b1-pagos.sql','utf8'))) await admin.query(sql);
  await admin.query(`
    INSERT INTO cxp_proveedor_fiscal(empresa_id,entidad_id,proveedor_id,regimen_fiscal,sujeto_isr,creado_por,actualizado_por) VALUES(1,5,3,'GENERAL',0,91,91);
    INSERT INTO cxp_facturas(id,empresa_id,entidad_id,proveedor_id,tipo_documento,serie,numero,serie_norm,numero_norm,fecha_documento,base_neto,iva_monto,total_documento,isr_monto,total_neto_pagar,regla_isr,regimen_fiscal_snapshot,sujeto_isr_snapshot,creado_por) VALUES(1,1,5,3,'FACTURA','A','10','A','10','2026-11-02',100,12,112,0,112,'x','GENERAL',0,91);
    INSERT INTO cxp_pagos(id,empresa_id,entidad_id,proveedor_id,fecha_pago,monto_total,clave_idempotencia,huella,creado_por) VALUES(1,1,5,3,'2026-11-10',10,'sintetica-123456',REPEAT('a',64),91);
    INSERT INTO cxp_pago_aplicaciones(empresa_id,entidad_id,pago_id,factura_id,monto) VALUES(1,5,1,1,10);
    INSERT INTO cont_asientos VALUES(1,1,5);
    INSERT INTO auditoria(empresa_id,usuario,accion,modulo,detalle) VALUES(1,'sintetico','INICIAL','PRUEBA','sintetico');
  `);
  const names=(await admin.query('SHOW TABLES'))[0].map(r=>Object.values(r)[0]).sort();
  for (const n of ['cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cont_cxp','cont_asientos','auditoria']) assert(names.includes(n), `Falta tabla requerida ${n}`);
  async function snapshot() {
    const data={}; for (const n of names) { assert(/^[a-z0-9_]+$/.test(n)); const [rows]=await admin.query(`SELECT * FROM \`${n}\``); data[n]=rows.map(r=>JSON.stringify(r)).sort(); }
    return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
  }
  const before=await snapshot();
  const env={...process.env,DB_HOST:'127.0.0.1',DB_PORT:'3407',DB_USER:'root',DB_PASSWORD:'',DB_NAME:db,AUTH_SECRET:secret,NEXT_TELEMETRY_DISABLED:'1'};
  next=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3159'],{env,stdio:['ignore','pipe','pipe']});
  const log=fs.createWriteStream(`${out}/next.log`); next.stdout.pipe(log); next.stderr.pipe(log);
  let ready=false; for(let i=0;i<120;i++){ if(next.exitCode!==null) throw Error(`Next termino ${next.exitCode}`); try { await fetch('http://127.0.0.1:3159/login'); ready=true; break; } catch { await delay(1000); } }
  assert(ready,'Next no inicio');
  const now=Math.floor(Date.now()/1000);
  async function token(id,username,rol,all) { return new SignJWT({id,username,rol,accesoTodas:all,empresaId:1,empresaSlug:'qa',empresaNombre:'Empresa sintetica',authAt:now,lastActivityAt:now}).setProtectedHeader({alg:'HS256'}).setIssuedAt(now).setExpirationTime(now+3600).sign(new TextEncoder().encode(secret)); }
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || '/usr/bin/google-chrome',args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.addCookies([{name:'sitsa_session',value:await token(91,'admin_qa','Admin',true),url:'http://127.0.0.1:3159',httpOnly:true,sameSite:'Lax'}]);
  page=await context.newPage();
  await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/cxp',{waitUntil:'domcontentloaded',timeout:120000});
  await page.getByRole('heading',{name:'Cuentas por pagar'}).waitFor({timeout:60000});
  const entity=page.getByLabel('Entidad',{exact:true}); await entity.selectOption('5');
  const summary=page.getByText('Preparar factura desde Compras',{exact:true}); await summary.click();
  await page.getByLabel('Seleccionar la entidad para esta revisión no concede autorización').check();
  await page.getByRole('alert').filter({hasText:'falta aprobar la autorización individual por entidad'}).waitFor({timeout:30000});
  check('navegacion y bloqueo desde interfaz',true);
  await page.screenshot({path:`${out}/bloqueo-entidad-a.png`,fullPage:true}); result.screenshots.push('bloqueo-entidad-a.png');
  await entity.selectOption('6'); await page.getByText('Preparar factura desde Compras',{exact:true}).click();
  check('cambio de entidad reinicia confirmacion',!(await page.getByLabel('Seleccionar la entidad para esta revisión no concede autorización').isChecked()));
  await page.getByLabel('Seleccionar la entidad para esta revisión no concede autorización').check();
  await page.getByRole('alert').filter({hasText:'falta aprobar la autorización individual por entidad'}).waitFor({timeout:30000});
  await page.screenshot({path:`${out}/bloqueo-entidad-b.png`,fullPage:true}); result.screenshots.push('bloqueo-entidad-b.png');
  const paths=[['GET','/api/empresas/qa/contabilidad/cxp/origen-compra?entidad=5'],['GET','/api/empresas/qa/contabilidad/cxp/origen-compra/3/7?entidad=5'],['POST','/api/empresas/qa/contabilidad/cxp/origen-compra/3/7/preview?entidad=5']];
  result.responses=[];
  for(const [method,path] of paths){ const r=await context.request.fetch(`http://127.0.0.1:3159${path}`,{method,...(method==='POST'?{data:{}}:{})}); const body=await r.json(); result.responses.push({method,path,status:r.status(),codigo:body.codigo}); check(`${method} ${path.split('?')[0]} 503`,r.status()===503&&body.codigo==='AUTORIZACION_ENTIDAD_PENDIENTE'); }
  const limited=await browser.newContext(); await limited.addCookies([{name:'sitsa_session',value:await token(92,'limitado_qa','Contabilidad',false),url:'http://127.0.0.1:3159'}]);
  const denied=await limited.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/cxp/origen-compra?entidad=5'); check('permisos insuficientes 403',denied.status()===403);
  const noCompras=await browser.newContext(); await noCompras.addCookies([{name:'sitsa_session',value:await token(93,'sin_compras','Contabilidad',false),url:'http://127.0.0.1:3159'}]);
  const deniedCompras=await noCompras.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/cxp/origen-compra?entidad=5'); const deniedComprasBody=await deniedCompras.json(); check('permiso de compras insuficiente 403',deniedCompras.status()===403 && deniedComprasBody.error==='Sin permiso para ver requerimientos de compra.');
  const other=await limited.request.get('http://127.0.0.1:3159/api/empresas/qb/contabilidad/cxp/origen-compra?entidad=7'); check('aislamiento de empresa 403',other.status()===403);
  const after=await snapshot(); check('tablas sinteticas sin escrituras',before===after); result.snapshot={before,after,tables:names};
  result.ok=true;
} catch(e) { result.error=String(e?.stack || e); if(page) { await page.screenshot({path:`${out}/error.png`,fullPage:true}).catch(()=>{}); } process.exitCode=1; }
finally {
  if(browser) await browser.close(); if(next) next.kill('SIGTERM');
  if(/^mil03a_[a-f0-9]{24}$/.test(db)) await admin.query(`DROP DATABASE IF EXISTS \`${db}\``); await admin.end();
  fs.writeFileSync(`${out}/resultado.json`,JSON.stringify(result,null,2));
}
