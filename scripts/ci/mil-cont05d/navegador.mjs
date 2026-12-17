import assert from 'node:assert/strict';import crypto from 'node:crypto';import fs from 'node:fs';import {spawn} from 'node:child_process';import mysql from 'mysql2/promise';import {SignJWT} from 'jose';import {pathToFileURL} from 'node:url';
if(process.env.CI!=='true'||process.env.MIL05D_E2E!=='aislado-3407')throw Error('Solo CI aislado');
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href),out='artifacts/mil-cont05d-navegador';fs.mkdirSync(out,{recursive:true});
const db=`mil05d_${crypto.randomBytes(12).toString('hex')}`,secret=crypto.randomBytes(32).toString('hex');const c=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password:'',multipleStatements:true});let next,browser,page;const result={ok:false,tests:[],screenshots:[]};
function check(name,cond){assert.ok(cond,name);result.tests.push(name);}
function statements(text){let delim=';',buffer='';const all=[];for(const line of text.split(/\r?\n/)){const d=line.trim().match(/^DELIMITER (.+)$/);if(d){delim=d[1];continue;}buffer+=`${line}\n`;if(line.trimEnd().endsWith(delim)){const s=buffer.slice(0,buffer.lastIndexOf(delim)).trim();if(s.replace(/--[^\n]*/g,'').trim())all.push(s);buffer='';}}return all;}
try{
 const [[v]]=await c.query('SELECT VERSION() v');assert.match(v.v,/^11\.8\.9-MariaDB/);await c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`);await c.query(`USE \`${db}\``);
 await c.query(`
 CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB;
 INSERT INTO empresas VALUES(1,'QA','Empresa sintetica','qa',NULL,1,'["tms","contabilidad"]'),(2,'QB','Empresa ajena','qb',NULL,1,'["tms","contabilidad"]');
 CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(80),nombre VARCHAR(100),rol_global VARCHAR(80),activo TINYINT,acceso_todas_empresas TINYINT) ENGINE=InnoDB;
 INSERT INTO usuarios VALUES(93,'conta_qa','Contador sintetico','Contabilidad',1,0),(94,'limitado_qa','Sin permisos','Contabilidad',1,0);
 CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;INSERT INTO usuario_empresa VALUES(93,1),(94,1);
 CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
 INSERT INTO usuario_modulo VALUES(93,NULL,'contabilidad',1,0,0,0),(93,NULL,'cxc_cuentas',1,0,0,0),(93,NULL,'cxc_cobros',1,0,1,0),(93,NULL,'cxc_anular_cobro',1,0,1,0),(93,NULL,'contabilidad_diario',1,0,0,0),(93,NULL,'contabilidad_mayor',1,0,0,0),(93,NULL,'contabilidad_balance',1,0,0,0),(93,NULL,'cxp_facturas',1,0,1,0),(93,NULL,'cxp_pagos',1,0,1,0),(93,NULL,'cxp_reversar_pago',1,0,1,0),(94,NULL,'contabilidad',1,0,0,0),(94,NULL,'cxc_cuentas',0,0,0,0);
 CREATE TABLE clientes(id INT PRIMARY KEY,empresa_id INT,nombre VARCHAR(200),razon_social VARCHAR(250),nit VARCHAR(40)) ENGINE=InnoDB;INSERT INTO clientes VALUES(1,1,'Cliente sintetico','Cliente QA',NULL),(2,2,'Cliente ajeno',NULL,NULL);
 CREATE TABLE cont_entidades(id INT PRIMARY KEY,empresa_id INT NOT NULL,codigo VARCHAR(20),nombre VARCHAR(200),activa TINYINT NOT NULL DEFAULT 1, UNIQUE KEY(empresa_id,id)) ENGINE=InnoDB;INSERT INTO cont_entidades VALUES(5,1,'QA','Libro sintetico',1),(7,2,'QB','Libro ajeno',1);
 CREATE TABLE compras_proveedores(id INT PRIMARY KEY,empresa_id INT NOT NULL,nombre_comercial VARCHAR(200) NOT NULL,nit VARCHAR(30),dias_credito INT,activo TINYINT NOT NULL DEFAULT 1,UNIQUE KEY(empresa_id,id)) ENGINE=InnoDB;
 INSERT INTO compras_proveedores VALUES(3,1,'Proveedor sintetico','111-1',30,1),(9,2,'Proveedor ajeno',NULL,NULL,1);
 CREATE TABLE fact_facturas(id INT PRIMARY KEY,empresa_id INT,cliente_id INT,numero_factura VARCHAR(60),fecha_emision DATE,monto_total DECIMAL(14,2),estado_admin VARCHAR(20),cliente_nombre_snapshot VARCHAR(250),entidad_id INT,condicion_pago VARCHAR(10),retencion_iva_pct TINYINT,retencion_iva_monto DECIMAL(14,2),moneda CHAR(3)) ENGINE=InnoDB;
 INSERT INTO fact_facturas VALUES(1,1,1,'SINT-01','2026-11-01',100.00,'Emitida',NULL,5,'CREDITO',0,0,'GTQ'),(2,2,2,'AJENA','2026-11-01',999.00,'Emitida',NULL,7,'CREDITO',0,0,'GTQ'),(3,1,1,'SINT-02','2026-11-01',50.00,'Emitida',NULL,5,'CREDITO',0,0,'GTQ');
 CREATE TABLE fact_pagos(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,factura_id INT,fecha_pago DATE,monto DECIMAL(14,2),referencia VARCHAR(120),medio_pago VARCHAR(40),observaciones TEXT,registrado_por INT,creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;
 CREATE TABLE fact_pago_confirmaciones(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,pago_id INT,factura_id INT,cuenta_bancaria_id INT,monto DECIMAL(14,2),fecha_acreditacion DATE,referencia VARCHAR(120),estado VARCHAR(12) DEFAULT 'CONFIRMADA') ENGINE=InnoDB;
 CREATE TABLE cont_cxc(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente VARCHAR(200),documento VARCHAR(80),fecha DATE,vencimiento DATE,monto DECIMAL(14,2),saldo DECIMAL(14,2),estado VARCHAR(40)) ENGINE=InnoDB;
 CREATE TABLE cont_cxp(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT NOT NULL,proveedor VARCHAR(200) NOT NULL,monto DECIMAL(14,2) NOT NULL,saldo DECIMAL(14,2) NOT NULL) ENGINE=InnoDB;
 CREATE TABLE cont_cuentas(id INT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT,codigo VARCHAR(40) NOT NULL,nombre VARCHAR(200) NOT NULL,tipo VARCHAR(40) NOT NULL,nivel INT,activa TINYINT NOT NULL DEFAULT 1, UNIQUE KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB;
 INSERT INTO cont_cuentas VALUES(51,1,5,'1101','Caja sintetica','Activo',1,1),(52,1,5,'2101','Pasivo sintetico','Pasivo',1,1);
 CREATE TABLE cont_cuentas_bancarias(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,cuenta_id INT,banco VARCHAR(100),alias VARCHAR(100),moneda CHAR(3),activa TINYINT) ENGINE=InnoDB;
 INSERT INTO cont_cuentas_bancarias VALUES(1,1,5,51,'Banco sintetico','Cuenta sintetica','GTQ',1);
 CREATE TABLE cont_asientos(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,numero VARCHAR(40),fecha DATE,glosa VARCHAR(500),estado VARCHAR(40),creado_por VARCHAR(100),creado_en DATETIME) ENGINE=InnoDB;
 INSERT INTO cont_asientos VALUES(1,1,5,'INI','2026-01-01','Asiento sintetico','Registrado','qa','2026-01-01');
 CREATE TABLE cont_asiento_detalle(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,asiento_id INT,cuenta_id INT,debe DECIMAL(14,2),haber DECIMAL(14,2)) ENGINE=InnoDB;
 INSERT INTO cont_asiento_detalle VALUES(1,1,5,1,51,100.10,0),(2,1,5,1,52,0,100.10);
 CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT) ENGINE=InnoDB;
 `);
 await c.query(fs.readFileSync('sql/migrate-2026-12-fiscal-fuente-preparada.sql','utf8'));
 await c.query(fs.readFileSync('sql/migrate-2026-12-fiscal-permisos-b1.sql','utf8'));
 await c.query('INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(1,5,93,1,93,1,1,0)');
 await c.query(fs.readFileSync('sql/migrate-2026-10-cxc-cobros-multifactura.sql','utf8'));
 for(const file of ['migrate-2026-11-cxp-m3a-base.sql','migrate-2026-11-cxp-m3b1-pagos.sql'])for(const sql of statements(fs.readFileSync(`sql/${file}`,'utf8')))await c.query(sql);
 await c.query("INSERT INTO cxp_proveedor_fiscal(empresa_id,entidad_id,proveedor_id,regimen_fiscal,sujeto_isr,creado_por,actualizado_por) VALUES(1,5,3,'GENERAL',0,93,93)");
 const env={...process.env,DB_HOST:'127.0.0.1',DB_PORT:'3407',DB_USER:'root',DB_PASSWORD:'',DB_NAME:db,AUTH_SECRET:secret,NEXT_TELEMETRY_DISABLED:'1',...(process.env.MIL_ACEL_ESTADO==='si'?{MIL06_ESTADOS_LAB:'si'}:{})};next=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3159'],{env,stdio:['ignore','pipe','pipe']});const log=fs.createWriteStream(`${out}/next.log`);next.stdout.pipe(log);next.stderr.pipe(log);
 let ready=false;for(let i=0;i<120;i++){if(next.exitCode!==null)throw Error('Next finalizo');try{await fetch('http://127.0.0.1:3159/login');ready=true;break;}catch{await new Promise(r=>setTimeout(r,1000));}}assert(ready);
 const now=Math.floor(Date.now()/1000);async function token(id,username){return new SignJWT({id,username,rol:'Contabilidad',accesoTodas:false,empresaId:1,empresaSlug:'qa',empresaNombre:'Empresa sintetica',authAt:now,lastActivityAt:now}).setProtectedHeader({alg:'HS256'}).setIssuedAt(now).setExpirationTime(now+3600).sign(new TextEncoder().encode(secret));}
 browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addCookies([{name:'sitsa_session',value:await token(93,'conta_qa'),url:'http://127.0.0.1:3159',httpOnly:true,sameSite:'Lax'}]);page=await context.newPage();
 if(process.env.MIL_ACEL_ESTADO!=='si'){
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/cxc',{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('heading',{name:'Cuentas por cobrar'}).waitFor({timeout:60000});await page.getByText('SINT-01',{exact:true}).waitFor({timeout:30000});
 check('factura visible con permiso',true);await page.screenshot({path:`${out}/documentos.png`,fullPage:true});result.screenshots.push('documentos.png');
 const [asientosAntes]=await c.query('SELECT * FROM cont_asientos ORDER BY id');const [detallesAntes]=await c.query('SELECT * FROM cont_asiento_detalle ORDER BY id');
 const row=page.locator('tr').filter({hasText:'SINT-01'});await row.getByRole('button',{name:'Cobrar',exact:true}).click();await page.getByLabel('Fecha del cobro').fill('2026-11-20');await page.getByLabel('Monto del cobro').fill('40.00');await page.getByRole('button',{name:'Registrar cobro'}).click();
 await page.getByRole('status').filter({hasText:'Cobro registrado'}).waitFor({timeout:30000});const [[p]]=await c.query('SELECT COUNT(*) n, SUM(monto) total FROM fact_pagos WHERE factura_id=1');check('cobro parcial no administrador',Number(p.n)===1&&Number(p.total)===40);
 await page.screenshot({path:`${out}/cobro-parcial.png`,fullPage:true});result.screenshots.push('cobro-parcial.png');
 const url='http://127.0.0.1:3159/api/empresas/qa/contabilidad/cxc/documentos?entidad=5';const data=await (await context.request.get(url)).json();check('saldo coherente',data.filas.some(x=>x.facturaId===1&&x.saldoInformativo==='60.00'));
 check('empresa ajena denegada',(await context.request.get('http://127.0.0.1:3159/api/empresas/qb/contabilidad/cxc/documentos?entidad=7')).status()===403);
 const limitado=await browser.newContext();await limitado.addCookies([{name:'sitsa_session',value:await token(94,'limitado_qa'),url:'http://127.0.0.1:3159'}]);check('permiso insuficiente',(await limitado.request.get(url)).status()===403);
 const base='http://127.0.0.1:3159/api/empresas/qa/contabilidad/cxc/cobros-aplicados';
 await page.getByRole('button',{name:'Cobros a varias facturas'}).click();await page.locator('select[aria-label="Cliente del cobro"] option[value="1"]').waitFor({state:'attached'});await page.getByLabel('Cliente del cobro').selectOption('1');
 await page.getByLabel('Fecha del cobro').fill('2026-11-20');
 await page.getByLabel('Monto a aplicar a SINT-01').fill('30.00');await page.getByLabel('Monto a aplicar a SINT-02').fill('50.00');
 await page.screenshot({path:`${out}/cobro-multiple.png`,fullPage:true});result.screenshots.push('cobro-multiple.png');
 let [response]=await Promise.all([page.waitForResponse(r=>r.url().includes('/cobros-aplicados?')&&r.request().method()==='POST'),page.getByRole('button',{name:'Registrar cobro',exact:true}).click()]);
 const body=response.request().postDataJSON();let payload=await response.json();check('cobro aplicado parcial y total',response.status()===201&&payload.cobro.aplicaciones.length===2);const id=payload.cobro.id;
 let pendientes=await (await context.request.get(`${base}/facturas?entidad=5&clienteId=1`)).json();check('saldos de aplicaciones',pendientes.facturas.some(x=>x.facturaId===1&&x.saldo==='30.00')&&!pendientes.facturas.some(x=>x.facturaId===3));
 response=await context.request.post(`${base}?entidad=5`,{data:body});payload=await response.json();check('repeticion idempotente',response.status()===200&&payload.repetido&&payload.cobro.id===id);
 const [[counts]]=await c.query('SELECT COUNT(*) n FROM fact_cobros WHERE id=?',[id]);const [[audit]]=await c.query("SELECT COUNT(*) n FROM auditoria WHERE accion='cxc_registrar_cobro'");check('sin duplicados y auditoria',Number(counts.n)===1&&Number(audit.n)===1);
 await c.query("INSERT INTO fact_pago_confirmaciones(empresa_id,entidad_id,cobro_id,factura_id,monto,estado) VALUES(1,5,?,1,30,'CONFIRMADA')",[id]);
 response=await context.request.post(`${base}/${id}/anular?entidad=5`,{data:{motivo:'Prueba sintetica'}});payload=await response.json();check('confirmacion activa bloquea anulacion',response.status()===409&&payload.codigo==='CONFIRMACION_ACTIVA');
 await c.query("UPDATE fact_pago_confirmaciones SET estado='ANULADA' WHERE cobro_id=?",[id]);response=await context.request.post(`${base}/${id}/anular?entidad=5`,{data:{motivo:'Prueba sintetica'}});check('anulacion y restauracion',response.status()===200);
 pendientes=await (await context.request.get(`${base}/facturas?entidad=5&clienteId=1`)).json();check('saldos restaurados',pendientes.facturas.some(x=>x.facturaId===1&&x.saldo==='60.00')&&pendientes.facturas.some(x=>x.facturaId===3&&x.saldo==='50.00'));
 const [[anulada]]=await c.query("SELECT estado FROM fact_cobros WHERE id=?",[id]);const [[audAnul]]=await c.query("SELECT COUNT(*) n FROM auditoria WHERE accion='cxc_anular_cobro'");check('anulacion auditada',anulada.estado==='ANULADO'&&Number(audAnul.n)===1);
 check('escritura denegada sin permiso',(await limitado.request.post(`${base}?entidad=5`,{data:body})).status()===403);
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/cxp',{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('heading',{name:'Cuentas por pagar'}).waitFor({timeout:60000});
 await page.getByLabel('Entidad',{exact:true}).selectOption('5');await page.getByLabel('Proveedor',{exact:true}).selectOption('3');await page.getByPlaceholder('Serie (opcional)').fill('QA');await page.getByPlaceholder('Número',{exact:true}).fill('06');await page.getByLabel('Fecha',{exact:true}).fill('2026-11-20');await page.getByPlaceholder('Valor neto (sin IVA)').fill('100.00');await page.getByPlaceholder('IVA',{exact:true}).fill('12.00');await page.getByRole('button',{name:'Calcular retención'}).click();await page.getByRole('button',{name:'Registrar',exact:true}).click();await page.getByRole('status').filter({hasText:'Factura registrada'}).waitFor({timeout:30000});check('factura proveedor en esquema compartido',true);
 await page.getByRole('button',{name:'Pagos',exact:true}).click();await page.getByLabel('Proveedor del pago').selectOption('3');await page.getByLabel('Fecha del pago').fill('2026-11-21');await page.getByLabel('Monto a aplicar a 06').fill('50.00');await page.getByRole('button',{name:'Registrar pago'}).click();await page.getByRole('status').filter({hasText:'Pago registrado'}).waitFor({timeout:30000});
 await page.screenshot({path:`${out}/cxp-pago.png`,fullPage:true});result.screenshots.push('cxp-pago.png');const filaPago=page.locator('tr').filter({hasText:'QA-06'}).filter({has:page.getByRole('button',{name:'Reversar'})});await filaPago.getByRole('button',{name:'Reversar'}).click();const filaReversion=page.locator('tr').filter({hasText:'QA-06'}).filter({has:page.getByPlaceholder('Motivo')});await filaReversion.getByPlaceholder('Motivo').fill('Prueba sintetica');await filaReversion.getByRole('button',{name:'Confirmar',exact:true}).click();await page.getByRole('status').filter({hasText:'Pago reversado'}).waitFor({timeout:30000});
 const [[vigentes]]=await c.query("SELECT COUNT(*) n FROM cxp_pagos WHERE estado='REGISTRADO'");const [[auditPago]]=await c.query("SELECT COUNT(*) n FROM auditoria WHERE accion IN ('cxp_registrar_pago','cxp_reversar_pago')");check('pago y reverso CxP auditados',Number(vigentes.n)===0&&Number(auditPago.n)===2);
 const [asientosDespues]=await c.query('SELECT * FROM cont_asientos ORDER BY id');const [detallesDespues]=await c.query('SELECT * FROM cont_asiento_detalle ORDER BY id');check('cobros no generan partidas',JSON.stringify([asientosAntes,detallesAntes])===JSON.stringify([asientosDespues,detallesDespues]));
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/reportes',{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('heading',{name:'Reportes contables'}).waitFor({timeout:60000});await page.getByLabel('Entidad',{exact:true}).selectOption('5');await page.getByText('Asiento sintetico',{exact:false}).waitFor({timeout:30000});
 const diario=await (await context.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/reportes/diario?entidad=5')).json();const balance=await (await context.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/reportes/balance?entidad=5')).json();check('diario y balance mismo esquema tras cobros',diario.totalesRango.debe==='100.10'&&diario.totalesRango.haber==='100.10'&&balance.totales.totalDebe==='100.10'&&balance.totales.totalHaber==='100.10');
 const bancos=await (await context.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/bancos?entidad=5')).json();const mayorBanco=await (await context.request.get('http://127.0.0.1:3159/api/empresas/qa/contabilidad/bancos/1/mayor?entidad=5')).json();check('catalogo bancario y mayor misma partida',bancos.bancos.some(x=>x.id===1&&x.cuenta.codigo==='1101')&&mayorBanco.procedencia==='LIBRO_MAYOR'&&mayorBanco.movimientos.length===1&&mayorBanco.movimientos[0].debe==='100.10');
 await page.screenshot({path:`${out}/diario-tras-cobros.png`,fullPage:true});result.screenshots.push('diario-tras-cobros.png');
 }
 if(process.env.MIL_ACEL_ESTADO==='si'){
  await c.query(`CREATE TABLE cont_motor_laboratorio(id INT PRIMARY KEY); INSERT INTO cont_motor_laboratorio VALUES(1);
   CREATE TABLE fact_anticipo_lab(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente_id INT,fecha DATE,monto DECIMAL(14,2),referencia VARCHAR(120),moneda CHAR(3),huella CHAR(64));
   INSERT INTO fact_anticipo_lab VALUES(1,1,5,1,'2026-11-01',50,'ANT-QA','GTQ',NULL);
   CREATE TABLE fact_anticipo_aplicacion_lab(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente_id INT,anticipo_id INT,factura_id INT,fecha DATE,monto DECIMAL(14,2),moneda CHAR(3),reversado_en DATETIME NULL,motivo_reversion VARCHAR(500));
   INSERT INTO fact_anticipo_aplicacion_lab VALUES(1,1,5,1,1,1,'2026-11-03',15,'GTQ',NULL,NULL),(2,1,5,1,1,1,'2026-11-04',5,'GTQ','2026-11-05','Prueba');`);
  await c.query(fs.readFileSync('sql/mil-cxc-devolucion-reserva-lab.sql','utf8'));
  await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/cxc',{waitUntil:'domcontentloaded',timeout:120000});
  await page.getByRole('button',{name:'Estado de cuenta',exact:true}).click();
  await page.getByLabel('Cliente (ID)').fill('1');await page.getByLabel('Desde').fill('2026-11-03');await page.getByLabel('Hasta').fill('2026-11-05');
  await page.getByRole('button',{name:'Consultar',exact:true}).click();
  await page.getByText('Anticipos sin ingreso acreditado, informativos:',{exact:false}).waitFor({timeout:30000});
  check('estado de cuenta separa anticipos sin acreditar',await page.getByText('Anticipos sin ingreso acreditado, informativos: GTQ 35.00',{exact:false}).count()>0);
  check('estado de cuenta conserva reversos en periodo',await page.getByText('motivo_reversion: Prueba',{exact:false}).count()>0);
  const [archivo]=await Promise.all([page.waitForEvent('download'),page.getByRole('link',{name:'Exportar Excel',exact:true}).click()]);
  const ExcelJS=(await import('exceljs')).default, libro=new ExcelJS.Workbook();await libro.xlsx.readFile(await archivo.path());
  check('estado de cuenta exporta filtros y saldos actuales',libro.getWorksheet('Resumen').getCell('A5').text.includes('provisional')&&libro.getWorksheet('Aplicaciones anticipo').rowCount===3);
  await page.evaluate(()=>{window.print=()=>{window.__cxcImprimio=true;};});await page.getByRole('button',{name:'Imprimir',exact:true}).click();
  check('estado de cuenta solicita impresion',await page.evaluate(()=>window.__cxcImprimio===true));
  await page.screenshot({path:`${out}/estado-cuenta.png`,fullPage:true});result.screenshots.push('estado-cuenta.png');
 }
 result.ok=true;
}catch(e){result.error=String(e?.stack||e);if(page)await page.screenshot({path:`${out}/error.png`,fullPage:true}).catch(()=>{});process.exitCode=1;}
finally{if(browser)await browser.close();if(next)next.kill('SIGTERM');if(/^mil05d_[a-f0-9]{24}$/.test(db))await c.query(`DROP DATABASE IF EXISTS \`${db}\``);await c.end();fs.writeFileSync(`${out}/resultado.json`,JSON.stringify(result,null,2));}
