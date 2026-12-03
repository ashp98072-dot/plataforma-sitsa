import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import mysql from 'mysql2/promise';
import { SignJWT } from 'jose';
import { pathToFileURL } from 'node:url';

if (process.env.CI !== 'true' || process.env.MIL05A_E2E !== 'aislado-3407') throw Error('E2E requiere runner CI y MariaDB aislada');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const out = 'artifacts/mil-cont05a-e2e'; fs.mkdirSync(out, { recursive: true });
const db = `mil05a_${crypto.randomBytes(12).toString('hex')}`, secret = crypto.randomBytes(32).toString('hex');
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
  await admin.query("CREATE TABLE cont_asiento_detalle(id INT PRIMARY KEY,asiento_id INT) ENGINE=InnoDB; CREATE TABLE banco_movimientos_qa(id INT PRIMARY KEY,empresa_id INT) ENGINE=InnoDB");
  async function sinEfectos() { const d={}; for(const t of ['cont_asientos','cont_asiento_detalle','banco_movimientos_qa','cont_cxp']) d[t]=(await admin.query('SELECT * FROM '+t))[0]; return JSON.stringify(d); }
  const before=await sinEfectos();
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
  await page.getByLabel('Proveedor',{exact:true}).selectOption('3');
  await page.getByPlaceholder('Serie (opcional)').fill('QA');
  await page.getByPlaceholder('N\u00famero',{exact:true}).fill('05A');
  await page.getByLabel('Fecha',{exact:true}).fill('2026-11-20');
  await page.getByPlaceholder('Valor neto (sin IVA)').fill('100.00');
  await page.getByPlaceholder('IVA',{exact:true}).fill('12.00');
  await page.getByRole('button',{name:'Calcular retenci\u00f3n'}).click();
  await page.getByRole('button',{name:'Registrar',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Factura registrada'}).waitFor({timeout:30000});
  check('factura manual registrada en UI',true);
  await page.screenshot({path:out+'/factura.png',fullPage:true});result.screenshots.push('factura.png');
  await page.getByRole('button',{name:'Pagos',exact:true}).click();
  await page.getByLabel('Proveedor del pago').selectOption('3');
  await page.getByLabel('Fecha del pago').fill('2026-11-21');
  await page.getByLabel('Monto a aplicar a 05A').fill('50.00');
  await page.getByRole('button',{name:'Registrar pago'}).click();
  await page.getByRole('status').filter({hasText:'Pago registrado'}).waitFor({timeout:30000});
  check('pago parcial registrado en UI',true);
  await page.screenshot({path:out+'/pago-parcial.png',fullPage:true});result.screenshots.push('pago-parcial.png');
  const fila=page.locator('tr').filter({hasText:'QA-05A'}).filter({has:page.getByRole('button',{name:'Reversar'})});
  await fila.getByRole('button',{name:'Reversar'}).click();
  const filaReversion=page.locator('tr').filter({hasText:'QA-05A'}).filter({has:page.getByPlaceholder('Motivo')});
  await filaReversion.getByPlaceholder('Motivo').fill('Correccion sintetica');
  await filaReversion.getByRole('button',{name:'Confirmar',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Pago reversado'}).waitFor({timeout:30000});
  check('reverso de pago en UI',true);
  await page.getByLabel('Monto a aplicar a 05A').fill('112.00');
  await page.getByRole('button',{name:'Registrar pago'}).click();
  await page.getByRole('status').filter({hasText:'Pago registrado'}).waitFor({timeout:30000});
  const [[resumen]]=await admin.query(`SELECT COUNT(*) n, COALESCE(SUM(a.monto),0) total FROM cxp_pago_aplicaciones a JOIN cxp_pagos p ON p.id=a.pago_id JOIN cxp_facturas f ON f.id=a.factura_id WHERE f.empresa_id=1 AND f.serie_norm='QA' AND f.numero_norm='05A' AND p.estado='REGISTRADO'`);
  check('pago total luego del reverso',Number(resumen.n)===1 && Number(resumen.total)===112);
  await page.screenshot({path:out+'/pago-total.png',fullPage:true});result.screenshots.push('pago-total.png');
  const limited=await browser.newContext(); await limited.addCookies([{name:'sitsa_session',value:await token(92,'limitado_qa','Contabilidad',false),url:'http://127.0.0.1:3159'}]);
  const denied=await limited.request.post('http://127.0.0.1:3159/api/empresas/qa/contabilidad/cxp/pagos?entidad=5',{data:{}});check('sin permiso no registra pago',denied.status()===403);
  const other=await limited.request.get('http://127.0.0.1:3159/api/empresas/qb/contabilidad/cxp/facturas?entidad=7');check('aislamiento empresa',other.status()===403);
  const after=await sinEfectos();check('sin movimientos bancarios ni asientos en tablas sinteticas',before===after);
  result.snapshot={beforeHash:crypto.createHash('sha256').update(before).digest('hex'),afterHash:crypto.createHash('sha256').update(after).digest('hex')};
  result.ok=true;
} catch(e) { result.error=String(e?.stack || e); if(page) { await page.screenshot({path:`${out}/error.png`,fullPage:true}).catch(()=>{}); } process.exitCode=1; }
finally {
  if(browser) await browser.close(); if(next) next.kill('SIGTERM');
  if(/^mil05a_[a-f0-9]{24}$/.test(db)) await admin.query(`DROP DATABASE IF EXISTS \`${db}\``); await admin.end();
  fs.writeFileSync(`${out}/resultado.json`,JSON.stringify(result,null,2));
}
