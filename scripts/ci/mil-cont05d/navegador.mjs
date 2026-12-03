import assert from 'node:assert/strict';import crypto from 'node:crypto';import fs from 'node:fs';import {spawn} from 'node:child_process';import mysql from 'mysql2/promise';import {SignJWT} from 'jose';import {pathToFileURL} from 'node:url';
if(process.env.CI!=='true'||process.env.MIL05D_E2E!=='aislado-3407')throw Error('Solo CI aislado');
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href),out='artifacts/mil-cont05d-navegador';fs.mkdirSync(out,{recursive:true});
const db=`mil05d_${crypto.randomBytes(12).toString('hex')}`,secret=crypto.randomBytes(32).toString('hex');const c=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password:'',multipleStatements:true});let next,browser,page;const result={ok:false,tests:[],screenshots:[]};
function check(name,cond){assert.ok(cond,name);result.tests.push(name);}
try{
 const [[v]]=await c.query('SELECT VERSION() v');assert.match(v.v,/^11\.8\.9-MariaDB/);await c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`);await c.query(`USE \`${db}\``);
 await c.query(`
 CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB;
 INSERT INTO empresas VALUES(1,'QA','Empresa sintetica','qa',NULL,1,'["tms","contabilidad"]'),(2,'QB','Empresa ajena','qb',NULL,1,'["tms","contabilidad"]');
 CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(80),nombre VARCHAR(100),rol_global VARCHAR(80),activo TINYINT,acceso_todas_empresas TINYINT) ENGINE=InnoDB;
 INSERT INTO usuarios VALUES(93,'conta_qa','Contador sintetico','Contabilidad',1,0),(94,'limitado_qa','Sin permisos','Contabilidad',1,0);
 CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;INSERT INTO usuario_empresa VALUES(93,1),(94,1);
 CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
 INSERT INTO usuario_modulo VALUES(93,NULL,'contabilidad',1,0,0,0),(93,NULL,'cxc_cuentas',1,0,0,0),(93,NULL,'cxc_cobros',1,0,1,0),(94,NULL,'contabilidad',1,0,0,0),(94,NULL,'cxc_cuentas',0,0,0,0);
 CREATE TABLE clientes(id INT PRIMARY KEY,empresa_id INT,nombre VARCHAR(200),razon_social VARCHAR(250),nit VARCHAR(40)) ENGINE=InnoDB;INSERT INTO clientes VALUES(1,1,'Cliente sintetico','Cliente QA',NULL),(2,2,'Cliente ajeno',NULL,NULL);
 CREATE TABLE cont_entidades(id INT PRIMARY KEY,empresa_id INT,codigo VARCHAR(20),nombre VARCHAR(200),activa TINYINT) ENGINE=InnoDB;INSERT INTO cont_entidades VALUES(5,1,'QA','Libro sintetico',1),(7,2,'QB','Libro ajeno',1);
 CREATE TABLE fact_facturas(id INT PRIMARY KEY,empresa_id INT,cliente_id INT,numero_factura VARCHAR(60),fecha_emision DATE,monto_total DECIMAL(14,2),estado_admin VARCHAR(20),cliente_nombre_snapshot VARCHAR(250),entidad_id INT,condicion_pago VARCHAR(10),retencion_iva_pct TINYINT,retencion_iva_monto DECIMAL(14,2)) ENGINE=InnoDB;
 INSERT INTO fact_facturas VALUES(1,1,1,'SINT-01','2026-11-01',100.00,'Emitida',NULL,5,'CREDITO',0,0),(2,2,2,'AJENA','2026-11-01',999.00,'Emitida',NULL,7,'CREDITO',0,0);
 CREATE TABLE fact_pagos(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,factura_id INT,fecha_pago DATE,monto DECIMAL(14,2),referencia VARCHAR(120),medio_pago VARCHAR(40),observaciones TEXT,registrado_por INT,creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;
 CREATE TABLE fact_cobros(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente_id INT,fecha_cobro DATE,monto_total DECIMAL(14,2),estado VARCHAR(10) DEFAULT 'VIGENTE') ENGINE=InnoDB;
 CREATE TABLE fact_cobro_aplicaciones(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,cobro_id INT,factura_id INT,monto DECIMAL(14,2)) ENGINE=InnoDB;
 CREATE TABLE fact_pago_confirmaciones(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,pago_id INT,cobro_id INT,factura_id INT,cuenta_bancaria_id INT,monto DECIMAL(14,2),fecha_acreditacion DATE,referencia VARCHAR(120),estado VARCHAR(12) DEFAULT 'CONFIRMADA') ENGINE=InnoDB;
 CREATE TABLE cont_cxc(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente VARCHAR(200),documento VARCHAR(80),fecha DATE,vencimiento DATE,monto DECIMAL(14,2),saldo DECIMAL(14,2),estado VARCHAR(40)) ENGINE=InnoDB;
 CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT) ENGINE=InnoDB;
 `);
 const env={...process.env,DB_HOST:'127.0.0.1',DB_PORT:'3407',DB_USER:'root',DB_PASSWORD:'',DB_NAME:db,AUTH_SECRET:secret,NEXT_TELEMETRY_DISABLED:'1'};next=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3159'],{env,stdio:['ignore','pipe','pipe']});const log=fs.createWriteStream(`${out}/next.log`);next.stdout.pipe(log);next.stderr.pipe(log);
 let ready=false;for(let i=0;i<120;i++){if(next.exitCode!==null)throw Error('Next finalizo');try{await fetch('http://127.0.0.1:3159/login');ready=true;break;}catch{await new Promise(r=>setTimeout(r,1000));}}assert(ready);
 const now=Math.floor(Date.now()/1000);async function token(id,username){return new SignJWT({id,username,rol:'Contabilidad',accesoTodas:false,empresaId:1,empresaSlug:'qa',empresaNombre:'Empresa sintetica',authAt:now,lastActivityAt:now}).setProtectedHeader({alg:'HS256'}).setIssuedAt(now).setExpirationTime(now+3600).sign(new TextEncoder().encode(secret));}
 browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addCookies([{name:'sitsa_session',value:await token(93,'conta_qa'),url:'http://127.0.0.1:3159',httpOnly:true,sameSite:'Lax'}]);page=await context.newPage();
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/cxc',{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('heading',{name:'Cuentas por cobrar'}).waitFor({timeout:60000});await page.getByText('SINT-01',{exact:true}).waitFor({timeout:30000});
 check('factura visible con permiso',true);await page.screenshot({path:`${out}/documentos.png`,fullPage:true});result.screenshots.push('documentos.png');
 const row=page.locator('tr').filter({hasText:'SINT-01'});await row.getByRole('button',{name:'Cobrar',exact:true}).click();await page.getByLabel('Fecha del cobro').fill('2026-11-20');await page.getByLabel('Monto del cobro').fill('40.00');await page.getByRole('button',{name:'Registrar cobro'}).click();
 await page.getByRole('status').filter({hasText:'Cobro registrado'}).waitFor({timeout:30000});const [[p]]=await c.query('SELECT COUNT(*) n, SUM(monto) total FROM fact_pagos WHERE factura_id=1');check('cobro parcial no administrador',Number(p.n)===1&&Number(p.total)===40);
 await page.screenshot({path:`${out}/cobro-parcial.png`,fullPage:true});result.screenshots.push('cobro-parcial.png');
 const url='http://127.0.0.1:3159/api/empresas/qa/contabilidad/cxc/documentos?entidad=5';const data=await (await context.request.get(url)).json();check('saldo coherente',data.filas.some(x=>x.facturaId===1&&x.saldoInformativo==='60.00'));
 check('empresa ajena denegada',(await context.request.get('http://127.0.0.1:3159/api/empresas/qb/contabilidad/cxc/documentos?entidad=7')).status()===403);
 const limitado=await browser.newContext();await limitado.addCookies([{name:'sitsa_session',value:await token(94,'limitado_qa'),url:'http://127.0.0.1:3159'}]);check('permiso insuficiente',(await limitado.request.get(url)).status()===403);
 result.ok=true;
}catch(e){result.error=String(e?.stack||e);if(page)await page.screenshot({path:`${out}/error.png`,fullPage:true}).catch(()=>{});process.exitCode=1;}
finally{if(browser)await browser.close();if(next)next.kill('SIGTERM');if(/^mil05d_[a-f0-9]{24}$/.test(db))await c.query(`DROP DATABASE IF EXISTS \`${db}\``);await c.end();fs.writeFileSync(`${out}/resultado.json`,JSON.stringify(result,null,2));}
