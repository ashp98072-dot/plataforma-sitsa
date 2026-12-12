import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import mysql from 'mysql2/promise';
import { SignJWT } from 'jose';
import { pathToFileURL } from 'node:url';

if(process.env.CI!=='true'||process.env.MIL05B_E2E!=='aislado-3407')throw Error('Solo CI sintetico aislado');
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const out='artifacts/mil-cont05b-navegador';fs.mkdirSync(out,{recursive:true});
const db=`mil05b_${crypto.randomBytes(12).toString('hex')}`,secret=crypto.randomBytes(32).toString('hex');
const c=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password:'',multipleStatements:true});
let browser,next,page;const result={ok:false,tests:[],screenshots:[]};
const check=(name,condition)=>{assert.ok(condition,name);result.tests.push({name,status:'passed'});};
try{
 const [[v]]=await c.query('SELECT VERSION() v');assert.match(v.v,/^11\.8\.9-MariaDB/);
 await c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`);await c.query(`USE \`${db}\``);
 await c.query(`
 CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB;
 INSERT INTO empresas VALUES(1,'QA','Empresa sintetica','qa',NULL,1,'["tms","contabilidad"]'),(2,'QB','Empresa ajena','qb',NULL,1,'["tms","contabilidad"]');
 CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(80),nombre VARCHAR(100),rol_global VARCHAR(80),activo TINYINT,acceso_todas_empresas TINYINT) ENGINE=InnoDB;
 INSERT INTO usuarios VALUES(91,'admin_qa','Admin sintetico','Admin',1,1),(92,'limitado_qa','Sin permisos','Contabilidad',1,0),(93,'conta_qa','Contable sintetico','Contabilidad',1,0);
 CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;INSERT INTO usuario_empresa VALUES(92,1),(93,1);
 CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
 INSERT INTO usuario_modulo VALUES(92,NULL,'contabilidad',1,0,0,0),(92,NULL,'contabilidad_diario',0,0,0,0);
 INSERT INTO usuario_modulo VALUES(93,NULL,'contabilidad',1,0,0,0),(93,NULL,'contabilidad_diario',1,0,0,0),(93,NULL,'contabilidad_mayor',1,0,0,0),(93,NULL,'contabilidad_balance',1,0,0,0);
 CREATE TABLE cont_entidades(id INT PRIMARY KEY,empresa_id INT,codigo VARCHAR(40),nombre VARCHAR(100),activa TINYINT) ENGINE=InnoDB;
 INSERT INTO cont_entidades VALUES(5,1,'A','Libro sintetico A',1),(7,2,'B','Libro ajeno',1);
 CREATE TABLE cont_cuentas(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,codigo VARCHAR(40),nombre VARCHAR(200),tipo VARCHAR(40),nivel INT,activa TINYINT) ENGINE=InnoDB;
 INSERT INTO cont_cuentas VALUES(51,1,5,'1101','Caja sintetica','Activo',1,1),(52,1,5,'2101','Proveedores sinteticos','Pasivo',1,1),(71,2,7,'1101','Caja ajena','Activo',1,1);
 CREATE TABLE cont_asientos(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,numero VARCHAR(40),fecha DATE,glosa VARCHAR(500),estado VARCHAR(40),creado_por VARCHAR(100),creado_en DATETIME) ENGINE=InnoDB;
 INSERT INTO cont_asientos VALUES(1,1,5,'INI','2026-01-01','Inicial sintetico','Registrado','qa','2026-01-01'),(2,1,5,'MOV','2026-02-01','Movimiento sintetico','Registrado','qa','2026-02-01'),(3,2,7,'AJENO','2026-02-01','Ajeno','Registrado','qa','2026-02-01');
 CREATE TABLE cont_asiento_detalle(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,asiento_id INT,cuenta_id INT,debe DECIMAL(14,2),haber DECIMAL(14,2)) ENGINE=InnoDB;
 INSERT INTO cont_asiento_detalle VALUES(1,1,5,1,51,100.10,0),(2,1,5,1,52,0,100.10),(3,1,5,2,51,0,30.05),(4,1,5,2,52,30.05,0),(5,2,7,3,71,999.99,999.99);
 CREATE TABLE auditoria(id INT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT) ENGINE=InnoDB;
 `);
 const env={...process.env,DB_HOST:'127.0.0.1',DB_PORT:'3407',DB_USER:'root',DB_PASSWORD:'',DB_NAME:db,AUTH_SECRET:secret,NEXT_TELEMETRY_DISABLED:'1'};
 next=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3159'],{env,stdio:['ignore','pipe','pipe']});const log=fs.createWriteStream(`${out}/next.log`);next.stdout.pipe(log);next.stderr.pipe(log);
 let ready=false;for(let i=0;i<120;i++){if(next.exitCode!==null)throw Error('Next finalizo');try{await fetch('http://127.0.0.1:3159/login');ready=true;break;}catch{await new Promise(r=>setTimeout(r,1000));}}assert(ready);
 const now=Math.floor(Date.now()/1000);async function token(id,username,rol,all){return new SignJWT({id,username,rol,accesoTodas:all,empresaId:1,empresaSlug:'qa',empresaNombre:'Empresa sintetica',authAt:now,lastActivityAt:now}).setProtectedHeader({alg:'HS256'}).setIssuedAt(now).setExpirationTime(now+3600).sign(new TextEncoder().encode(secret));}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',args:['--no-sandbox']});const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addCookies([{name:'sitsa_session',value:await token(93,'conta_qa','Contabilidad',false),url:'http://127.0.0.1:3159',httpOnly:true,sameSite:'Lax'}]);page=await context.newPage();
 await page.goto('http://127.0.0.1:3159/e/qa/contabilidad/reportes',{waitUntil:'domcontentloaded',timeout:120000});await page.getByRole('heading',{name:'Reportes contables'}).waitFor({timeout:60000});
 await page.getByLabel('Entidad',{exact:true}).selectOption('5');await page.getByText('Movimiento sintetico',{exact:false}).waitFor({timeout:30000});
 const api='/api/empresas/qa/contabilidad/reportes';const diario=await (await context.request.get(`http://127.0.0.1:3159${api}/diario?entidad=5`)).json();check('diario y partida doble',diario.totalesRango.debe==='130.15'&&diario.totalesRango.haber==='130.15'&&diario.totalesRango.asientosDescuadrados===0);
 await page.screenshot({path:`${out}/diario.png`,fullPage:true});result.screenshots.push('diario.png');
 await page.getByRole('button',{name:'Mayor',exact:true}).click();await page.getByLabel('Cuenta',{exact:true}).selectOption('51');await page.getByText('70.05',{exact:false}).first().waitFor({timeout:30000});
 const mayor=await (await context.request.get(`http://127.0.0.1:3159${api}/mayor?entidad=5&cuentaId=51&desde=2026-02-01&hasta=2026-02-28`)).json();check('mayor saldos calculados',mayor.saldoInicial==='100.10'&&mayor.totales.saldoFinal==='70.05');
 await page.screenshot({path:`${out}/mayor.png`,fullPage:true});result.screenshots.push('mayor.png');
 await page.getByRole('button',{name:'Balance de comprobación'}).click();await page.getByText('Caja sintetica',{exact:false}).first().waitFor({timeout:30000});
 const balance=await (await context.request.get(`http://127.0.0.1:3159${api}/balance?entidad=5`)).json();check('balance y coherencia',balance.totales.totalDebe==='130.15'&&balance.totales.totalHaber==='130.15'&&balance.totalesContinuidad.cuadra===true);
 await page.screenshot({path:`${out}/balance.png`,fullPage:true});result.screenshots.push('balance.png');
 const xlsx=await context.request.get(`http://127.0.0.1:3159${api}/balance?entidad=5&formato=xlsx`);check('exportacion excel',xlsx.status()===200&&(await xlsx.body()).subarray(0,2).toString()==='PK');
 const limited=await browser.newContext();await limited.addCookies([{name:'sitsa_session',value:await token(92,'limitado_qa','Contabilidad',false),url:'http://127.0.0.1:3159'}]);
 check('sin permiso', (await limited.request.get(`http://127.0.0.1:3159${api}/diario?entidad=5`)).status()===403);
 check('entidad ajena', (await context.request.get(`http://127.0.0.1:3159${api}/diario?entidad=7`)).status()===404);
 check('empresa ajena', (await context.request.get('http://127.0.0.1:3159/api/empresas/qb/contabilidad/reportes/diario?entidad=7')).status()===403);
 for(const tipo of ['diario','mayor','balance']){
   const params=tipo==='mayor'?'entidad=5&cuentaId=51':'entidad=5';
   check(`excel contable ${tipo}`,(await context.request.get(`http://127.0.0.1:3159${api}/${tipo}?${params}&formato=xlsx`)).status()===200);
 }
 await c.query("UPDATE usuario_modulo SET puede_ver=0 WHERE usuario_id=93 AND modulo IN ('contabilidad_diario','contabilidad_mayor','contabilidad_balance')");
 for(const tipo of ['diario','mayor','balance']){
   const params=tipo==='mayor'?'entidad=5&cuentaId=51':'entidad=5';
   check(`revocacion ${tipo}`,(await context.request.get(`http://127.0.0.1:3159${api}/${tipo}?${params}`)).status()===403&&(await context.request.get(`http://127.0.0.1:3159${api}/${tipo}?${params}&formato=xlsx`)).status()===403);
 }
 await c.query("UPDATE usuario_modulo SET puede_ver=1 WHERE usuario_id=93 AND modulo IN ('contabilidad_diario','contabilidad_mayor','contabilidad_balance')");
 for(let i=0;i<10;i++){
   const id=100+i;await c.execute("INSERT INTO cont_asientos VALUES(?,1,5,?,'2026-03-01','Importe extremo sintetico','Registrado','qa','2026-03-01')",[id,`EXT-${i}`]);
   await c.execute('INSERT INTO cont_asiento_detalle VALUES(?,1,5,?,51,999999999999.99,0),(?,1,5,?,52,0,999999999999.99)',[1000+i*2,id,1001+i*2,id]);
 }
 const extremo=await (await context.request.get(`http://127.0.0.1:3159${api}/mayor?entidad=5&cuentaId=51&desde=2026-03-01&hasta=2026-03-31`)).json();
 const acreedor=await (await context.request.get(`http://127.0.0.1:3159${api}/mayor?entidad=5&cuentaId=52&desde=2026-03-01&hasta=2026-03-31`)).json();
 check('precision extrema API y signos',extremo.saldoInicial==='70.05'&&extremo.totales.debe==='9999999999999.90'&&extremo.totales.saldoFinal==='10000000000069.95'&&acreedor.saldoInicial==='-70.05'&&acreedor.totales.saldoFinal==='-10000000000069.95');
 await page.getByRole('button',{name:'Mayor',exact:true}).click();await page.getByLabel('Cuenta',{exact:true}).selectOption('51');await page.getByText('10,000,000,000,069.95',{exact:false}).first().waitFor({timeout:30000});
 check('precision extrema interfaz',true);await page.screenshot({path:`${out}/precision.png`,fullPage:true});result.screenshots.push('precision.png');
 const excel=await context.request.get(`http://127.0.0.1:3159${api}/mayor?entidad=5&cuentaId=51&desde=2026-03-01&hasta=2026-03-31&formato=xlsx`);
 const ExcelJS=(await import('exceljs')).default, wb=new ExcelJS.Workbook();await wb.xlsx.load(new Uint8Array(await excel.body()).buffer);let tipoCelda,valor;
 wb.worksheets[0].eachRow(row=>row.eachCell(cell=>{if(cell.value==='10000000000069.95'){valor=cell.value;tipoCelda=cell.type;}}));
 check('precision extrema excel',valor==='10000000000069.95'&&tipoCelda===ExcelJS.ValueType.String&&String(wb.worksheets[0].getCell('A2').value).includes('Excel puede excluirlos de SUMA'));
 const excelAcreedor=await context.request.get(`http://127.0.0.1:3159${api}/mayor?entidad=5&cuentaId=52&desde=2026-03-01&hasta=2026-03-31&formato=xlsx`);
 const wbAcreedor=new ExcelJS.Workbook();await wbAcreedor.xlsx.load(new Uint8Array(await excelAcreedor.body()).buffer);let negativo=false;
 wbAcreedor.worksheets[0].eachRow(row=>row.eachCell(cell=>{if(cell.value==='-10000000000069.95'&&cell.type===ExcelJS.ValueType.String)negativo=true;}));
 check('signo acreedor excel',negativo);
 result.ok=true;
}catch(e){result.error=String(e?.stack||e);if(page)await page.screenshot({path:`${out}/error.png`,fullPage:true}).catch(()=>{});process.exitCode=1;}
finally{if(browser)await browser.close();if(next)next.kill('SIGTERM');if(/^mil05b_[a-f0-9]{24}$/.test(db))await c.query(`DROP DATABASE IF EXISTS \`${db}\``);await c.end();fs.writeFileSync(`${out}/resultado.json`,JSON.stringify(result,null,2));}
