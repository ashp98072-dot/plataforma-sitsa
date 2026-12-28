// MIL-ACEL-03 — Recorrido de navegador de Tesorería T1 (cuentas, chequeras, numeración, política, historial).
// Solo bases DESECHABLES. Local:  TES_E2E=SI TES_DB_PORT=3410 PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright/index.mjs node scripts/ci/integracion/tesoreria-navegador.mjs
// CI:     TES_E2E=SI TES_DB_PORT=3411 TES_EXIGIR_11_8_9=SI CI=true ...
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { SignJWT } from 'jose';

if (process.env.TES_E2E !== 'SI') throw Error('Solo con TES_E2E=SI contra una base desechable');
const conf = { host: '127.0.0.1', port: Number(process.env.TES_DB_PORT) };
assert(conf.port, 'Falta TES_DB_PORT (la aplicación se conecta por TCP; laboratorio local: 3410, CI: 3411)');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
// Se escribe FUERA del repositorio mientras corre `next dev` (escribir dentro dispara recargas y aborta peticiones en vuelo);
// al terminar se copia a TES_E2E_OUT (por omisión artifacts/tesoreria-navegador).
const destino = process.env.TES_E2E_OUT || 'artifacts/tesoreria-navegador';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tes-e2e-'));
const PORT = process.env.TES_E2E_PORT || '3161', BASE = `http://127.0.0.1:${PORT}`;
const db = `tes_e2e_${crypto.randomBytes(10).toString('hex')}`, secret = crypto.randomBytes(32).toString('hex');
const c = await mysql.createConnection({ ...conf, user: 'root', password: '', multipleStatements: true });
const result = { ok: false, version: null, tests: [], screenshots: [] };
let next, browser, page, pAut, nextLog = '';
const check = (n, cond) => { assert.ok(cond, n); result.tests.push(n); };
const tablaNum = () => page.getByRole('table', { name: /Números de la chequera/ });
const foto = async n => { await page.screenshot({ path: `${out}/${n}.png`, fullPage: true }); result.screenshots.push(`${n}.png`); };

try {
  const [[v]] = await c.query('SELECT VERSION() v'); result.version = v.v;
  if (process.env.TES_EXIGIR_11_8_9 === 'SI') assert.match(v.v, /^11\.8\.9-MariaDB/);
  await c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`));
  await c.query(`USE \`${db}\``);
  await c.query(`
    CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB;
    INSERT INTO empresas VALUES(1,'QA','Empresa sintetica','qa',NULL,1,'["contabilidad"]'),(2,'QB','Empresa ajena','qb',NULL,1,'["contabilidad"]');
    CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(80),nombre VARCHAR(100),rol_global VARCHAR(80),activo TINYINT,acceso_todas_empresas TINYINT) ENGINE=InnoDB;
    INSERT INTO usuarios VALUES(93,'tes_qa','Tesorero sintetico','Contabilidad',1,0),(94,'limitado_qa','Sin permisos de Tesoreria','Contabilidad',1,0),(95,'autoriza_qa','Autorizador sintetico','Contabilidad',1,0),(96,'ambos_qa','Prepara y autoriza','Contabilidad',1,0);
    CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;INSERT INTO usuario_empresa VALUES(93,1),(94,1),(95,1),(96,1);
    CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
    INSERT INTO usuario_modulo VALUES(93,NULL,'contabilidad',1,0,0,0),(94,NULL,'contabilidad',1,0,0,0),
      (93,NULL,'tes_bancos',1,0,1,0),(93,NULL,'tes_chequeras',1,0,1,0),(93,NULL,'tes_numeros',1,0,1,0),(93,NULL,'tes_politica',1,0,1,0),(93,NULL,'tes_bitacora',1,0,0,0),
      (93,NULL,'tes_desembolsos',1,0,1,0),(93,NULL,'tes_cheques',1,0,1,0),(93,NULL,'tes_conciliacion',1,0,1,0),
      (95,NULL,'contabilidad',1,0,0,0),(95,NULL,'tes_desembolsos',1,0,0,0),(95,NULL,'tes_autorizar',1,0,1,0),
      (96,NULL,'contabilidad',1,0,0,0),(96,NULL,'tes_desembolsos',1,0,1,0),(96,NULL,'tes_autorizar',1,0,1,0);
    CREATE TABLE cont_entidades(id INT PRIMARY KEY,empresa_id INT NOT NULL,codigo VARCHAR(20),nombre VARCHAR(200),activa TINYINT NOT NULL DEFAULT 1,UNIQUE KEY(empresa_id,id)) ENGINE=InnoDB;
    INSERT INTO cont_entidades VALUES(5,1,'E5','Entidad sintetica',1),(7,2,'E7','Entidad ajena',1);
    CREATE TABLE cont_cuentas(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NOT NULL,codigo VARCHAR(40) NOT NULL,nombre VARCHAR(200) NOT NULL,tipo VARCHAR(40) NOT NULL DEFAULT 'Activo',nivel INT DEFAULT 1,activa TINYINT NOT NULL DEFAULT 1,
      UNIQUE KEY uq_cc(empresa_id,entidad_id,id),CONSTRAINT fk_cc FOREIGN KEY(empresa_id,entidad_id) REFERENCES cont_entidades(empresa_id,id)) ENGINE=InnoDB;
    INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre) VALUES(1,5,'1101','Banco sintetico A'),(1,5,'1102','Banco sintetico B'),(2,7,'1101','Banco ajeno');
    CREATE TABLE cont_cuentas_bancarias (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, banco VARCHAR(120) NOT NULL, alias VARCHAR(120) NOT NULL,
      referencia VARCHAR(60) NULL DEFAULT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', activa TINYINT(1) NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cont_cuenta_bancaria (empresa_id, entidad_id, cuenta_id), UNIQUE KEY uq_cont_cb_ambito (empresa_id, entidad_id, id),
      CONSTRAINT fk_cont_cb_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
      CONSTRAINT fk_cont_cb_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT) ENGINE=InnoDB;
    CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT) ENGINE=InnoDB;
  `);
  await c.query(fs.readFileSync('src/lib/tesoreria/sql/tes-t1-laboratorio.sql', 'utf8'));
  await c.query(fs.readFileSync('src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql', 'utf8'));
  await c.query(fs.readFileSync('src/lib/tesoreria/sql/tes-t4-laboratorio.sql', 'utf8'));
  await c.query(fs.readFileSync('src/lib/tesoreria/sql/tes-t5-ingresos-laboratorio.sql', 'utf8'));
  await c.query(fs.readFileSync('src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql', 'utf8'));
  await c.query(fs.readFileSync('src/lib/tesoreria/sql/tes-t9-reimpresiones-laboratorio.sql', 'utf8'));
  await c.query(fs.readFileSync('src/lib/tesoreria/sql/tes-t10-libro-bancos-laboratorio.sql', 'utf8'));

  const env = { ...process.env, DB_HOST: '127.0.0.1', DB_PORT: String(conf.port), DB_USER: 'root', DB_PASSWORD: '', DB_NAME: db, AUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: '1', MIL_PERFIL_RESTRINGIDO_SIN_B1: 'SI' };
  next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', PORT, ...(process.env.TES_E2E_WEBPACK === 'SI' ? ['--webpack'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  next.stdout.on('data', d => { nextLog += d; }); next.stderr.on('data', d => { nextLog += d; });
  let ready = false;
  for (let i = 0; i < 120; i++) { if (next.exitCode !== null) throw Error('Next finalizó'); try { await fetch(`${BASE}/login`); ready = true; break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
  assert(ready, 'Next no arrancó');

  const now = Math.floor(Date.now() / 1000);
  const token = (id, username) => new SignJWT({ id, username, rol: 'Contabilidad', accesoTodas: false, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintetica', authAt: now, lastActivityAt: now })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret));
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: 'sitsa_session', value: await token(93, 'tes_qa'), url: BASE }]);
  page = await context.newPage();
  const T = 120000;
  if (process.env.TES_E2E_TRAZA) page.on('request', r => { if (r.method() !== 'GET') console.error('REQ', Date.now() % 100000, r.method(), r.url().split('/tesoreria/')[1], r.postData()); });

  // 0) Calentamiento: el servidor de desarrollo compila cada ruta en su primer uso y puede recargar la página a mitad de una
  //    acción. Se compilan antes con peticiones sin efecto (cuerpos inválidos → 4xx; no escriben nada).
  const API = `${BASE}/api/empresas/qa/contabilidad/tesoreria`;
  for (const u of ['cuentas?entidad=5', 'chequeras?entidad=5&cuenta=0', 'politica?entidad=5', 'eventos?entidad=5', 'chequeras/0/numeros?entidad=5', 'desembolsos?entidad=5', 'desembolsos/0?entidad=5', 'cheques?entidad=5', 'tipotr?entidad=5', 'cheques-anulados?entidad=5', 'libro-bancos?entidad=5&cuenta=0&desde=2020-01-01&hasta=2020-01-02', 'ingresos/0/comprobante?entidad=5', 'ingresos/0/reimpresion?entidad=5']) await context.request.get(`${API}/${u}`, { timeout: T });
  for (const [m, u] of [['post', 'cuentas?entidad=5'], ['patch', 'cuentas/0?entidad=5'], ['post', 'chequeras?entidad=5'], ['post', 'chequeras/0/estado?entidad=5'], ['post', 'chequeras/0/numeros?entidad=5'], ['post', 'numeros/0/anular?entidad=5'], ['put', 'politica?entidad=5'], ['post', 'desembolsos?entidad=5'], ['post', 'desembolsos/0/solicitar?entidad=5'], ['post', 'desembolsos/0/devolver?entidad=5'], ['post', 'desembolsos/0/autorizar?entidad=5'], ['post', 'desembolsos/0/anular?entidad=5'], ['post', 'desembolsos/0/emitir?entidad=5'], ['post', 'cheques/0/imprimir?entidad=5'], ['post', 'cheques/0/entregar?entidad=5'], ['post', 'cheques/0/anular?entidad=5']])
    await context.request[m](`${API}/${u}`, { data: m === 'put' ? { numeracionCheque: 'INVALIDA' } : {}, timeout: T });
  const [[previo]] = await c.query('SELECT (SELECT COUNT(*) FROM cont_cuentas_bancarias)+(SELECT COUNT(*) FROM tes_chequeras)+(SELECT COUNT(*) FROM tes_cheque_numeros)+(SELECT COUNT(*) FROM tes_politica_entidad)+(SELECT COUNT(*) FROM tes_desembolsos) n');
  check('calentamiento sin efectos', previo.n === 0);
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad contable').waitFor({ timeout: 60000 });

  // 1) Acceso desde Contabilidad
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Tesorería/ }).first().click();
  await page.getByRole('heading', { name: 'Tesorería' }).waitFor({ timeout: 60000 });
  await page.getByLabel('Entidad contable').waitFor({ timeout: 60000 });
  check('enlace desde Contabilidad y pantalla', true);
  await page.getByLabel('Entidad contable').selectOption('5');
  await page.getByText('No hay cuentas bancarias registradas.').waitFor({ timeout: 60000 });
  await foto('01-cuentas-vacio');

  // 2) Alta de cuenta bancaria y duplicado
  await page.getByLabel('Cuenta contable').selectOption({ label: '1101 — Banco sintetico A' });
  await page.getByLabel('Banco', { exact: true }).fill('Banco Sintetico');
  await page.getByLabel('Alias').fill('Operativa');
  await page.getByRole('button', { name: 'Crear cuenta bancaria' }).click();
  await page.getByRole('status').filter({ hasText: 'Cuenta bancaria creada.' }).waitFor({ timeout: 30000 });
  await page.getByRole('cell', { name: 'Operativa', exact: true }).waitFor();
  const [[cb]] = await c.query('SELECT COUNT(*) n FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=5');
  check('cuenta bancaria persistida', cb.n === 1);
  check('cuenta contable usada ya no se ofrece', (await page.getByLabel('Cuenta contable').locator('option', { hasText: '1101' }).count()) === 0);
  await foto('02-cuenta-creada');

  // 3) Política: sin configurar bloquea; configurar provisional
  await page.getByRole('tab', { name: 'Política' }).click();
  await page.getByText(/Sin política configurada/).waitFor({ timeout: 30000 });
  await foto('03-politica-sin-configurar');

  // 4) Chequera
  await page.getByRole('tab', { name: 'Chequeras y numeración' }).click();
  await page.getByLabel('Cuenta bancaria').selectOption({ label: 'Banco Sintetico — Operativa (GTQ)' });
  await page.getByText('No hay chequeras en esta cuenta.').waitFor({ timeout: 30000 });
  await page.getByLabel('Número inicial').fill('100');
  await page.getByLabel('Número final').fill('103');
  await page.getByRole('button', { name: 'Crear chequera' }).click();
  await page.getByRole('status').filter({ hasText: 'Chequera creada.' }).waitFor({ timeout: 30000 });
  await page.getByRole('cell', { name: '100–103' }).waitFor();
  // traslape rechazado
  await page.getByLabel('Número inicial').fill('102'); await page.getByLabel('Número final').fill('110');
  await page.getByRole('button', { name: 'Crear chequera' }).click();
  await page.locator('p[role="alert"]').waitFor({ timeout: 30000 });
  const [[ch]] = await c.query('SELECT COUNT(*) n FROM tes_chequeras');
  check('rango traslapado rechazado y visible', ch.n === 1);
  await foto('04-chequera-traslape-rechazado');

  // 5) Numeración falla cerrado sin política
  await page.getByRole('button', { name: /Numeración de/ }).click();
  await page.getByText('Todavía no se ha consumido ningún número.').waitFor({ timeout: 30000 });
  const [rBloq] = await Promise.all([page.waitForResponse(r => r.url().includes('/numeros?') && r.request().method() === 'POST', { timeout: 60000 }), page.getByRole('button', { name: 'Consumir siguiente número' }).click()]);
  check('numerar sin política responde 409 POLITICA_NO_CONFIGURADA', rBloq.status() === 409 && (await rBloq.json()).codigo === 'POLITICA_NO_CONFIGURADA');
  await page.locator('p[role="alert"]').filter({ hasText: /\S/ }).last().waitFor({ timeout: 30000 });
  const [[sinPol]] = await c.query('SELECT COUNT(*) n FROM tes_cheque_numeros');
  check('sin política no se consume ningún número', sinPol.n === 0);
  await foto('05-numeracion-bloqueada-sin-politica');

  // 6) Configurar política provisional y numerar
  await page.getByRole('tab', { name: 'Política' }).click();
  await page.getByLabel('Momento de numeración').selectOption('AL_EMITIR');
  await page.getByLabel('Prefijo de voucher').fill('EGR');
  await page.getByLabel('Vigencia del cheque').fill('90');
  await page.getByRole('button', { name: 'Guardar política' }).click();
  await page.getByRole('status').filter({ hasText: 'Política guardada' }).waitFor({ timeout: 30000 });
  // Regresión (CIERRE-04): lo guardado en la base es EXACTAMENTE lo capturado; una lectura tardía del formulario no debe haber restablecido los campos antes de guardar.
  const [[polGuardada]] = await c.query("SELECT numeracion_cheque, voucher_prefijo, vigencia_cheque_dias FROM tes_politica_entidad LIMIT 1");
  check('la política guardada conserva lo capturado (numeración AL_EMITIR, prefijo EGR, vigencia 90)', polGuardada?.numeracion_cheque === 'AL_EMITIR' && polGuardada?.voucher_prefijo === 'EGR' && Number(polGuardada?.vigencia_cheque_dias) === 90);
  await foto('06-politica-provisional');
  await page.getByRole('tab', { name: 'Chequeras y numeración' }).click();
  await page.getByLabel('Cuenta bancaria').selectOption({ label: 'Banco Sintetico — Operativa (GTQ)' });
  await page.getByRole('cell', { name: '100–103' }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: /Numeración de/ }).click();
  const consumir = async n => {
    // Diagnóstico sin enmascarar: se espera la respuesta REAL del POST (sin reintentos ni más tiempo) y, si el servidor no devolvió 2xx, el fallo nombra estado y cuerpo en lugar de un timeout genérico del mensaje de la interfaz.
    const [rp] = await Promise.all([page.waitForResponse(r => r.url().includes('/numeros?') && r.request().method() === 'POST', { timeout: 60000 }), page.getByRole('button', { name: 'Consumir siguiente número' }).click()]);
    if (!rp.ok()) throw new Error(`Consumir número ${n}: el servidor respondió ${rp.status()} ${(await rp.text()).slice(0, 300)}`);
    await page.getByRole('status').filter({ hasText: 'Número consumido.' }).waitFor({ timeout: 30000 }); await tablaNum().getByRole('cell', { name: String(n), exact: true }).waitFor({ timeout: 30000 }); await page.getByRole('button', { name: 'Consumir siguiente número' }).isEnabled(); };
  await consumir(100);
  await consumir(101);
  const [nums] = await c.query('SELECT numero,estado FROM tes_cheque_numeros ORDER BY numero');
  check('numeración consecutiva 100,101', nums.length === 2 && nums[0].numero === 100 && nums[1].numero === 101);
  await foto('07-numeros-consumidos');

  // 7) Inutilizar y anular: el número nunca se reutiliza
  await page.getByLabel('Motivo').fill('Cheque dañado en impresión');
  await page.getByRole('button', { name: 'Anular 100' }).click();
  await tablaNum().getByRole('cell', { name: 'ANULADO', exact: true }).waitFor({ timeout: 30000 });
  await consumir(102);
  await page.waitForTimeout(1500);
  const [nums2] = await c.query('SELECT numero,estado FROM tes_cheque_numeros ORDER BY numero');
  check('número anulado no se reutiliza (siguiente es 102)', nums2.length === 3 && nums2[0].estado === 'ANULADO' && nums2[2].numero === 102);
  await foto('08-numero-anulado-no-reutilizado');

  // 8) Suspender chequera
  await page.getByRole('button', { name: 'Suspender 100' }).click();
  await page.getByRole('status').filter({ hasText: 'Chequera suspendida.' }).waitFor({ timeout: 30000 });
  const [rSusp] = await Promise.all([page.waitForResponse(r => r.url().includes('/numeros?') && r.request().method() === 'POST', { timeout: 60000 }), page.getByRole('button', { name: 'Consumir siguiente número' }).click()]);
  check('chequera suspendida responde 409', rSusp.status() === 409);
  const [[tras]] = await c.query('SELECT COUNT(*) n FROM tes_cheque_numeros');
  check('chequera suspendida no numera', tras.n === 3);
  await foto('09-chequera-suspendida');

  // 9b) T2/T3: desembolsos, autorización por otra persona, vouchers y cheques
  const abrirTes = async pg => { await pg.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad contable').selectOption('5'); };
  await page.getByRole('tab', { name: 'Chequeras y numeración' }).click();
  await page.getByLabel('Cuenta bancaria').selectOption({ label: 'Banco Sintetico — Operativa (GTQ)' });
  await page.getByRole('cell', { name: '100–103' }).waitFor({ timeout: 30000 });
  await page.getByLabel('Número inicial').fill('200'); await page.getByLabel('Número final').fill('210');
  await page.getByRole('button', { name: 'Crear chequera' }).click();
  await page.getByRole('status').filter({ hasText: 'Chequera creada.' }).waitFor({ timeout: 30000 });
  await page.getByRole('tab', { name: 'Desembolsos' }).click();
  await page.getByText('No hay desembolsos.').waitFor({ timeout: 30000 });
  const nuevoDes = async (instrumento, monto, benef) => {
    await page.getByLabel('Cuenta del desembolso').selectOption({ label: 'Banco Sintetico — Operativa (GTQ)' });
    await page.getByLabel('Instrumento').selectOption(instrumento);
    await page.getByLabel('Monto', { exact: true }).fill(monto);
    await page.getByLabel('Fecha del documento').fill('2026-12-10');
    await page.getByLabel('Beneficiario', { exact: true }).fill(benef);
    await page.getByLabel('Concepto').fill('Pago de prueba sintético');
    await page.getByRole('button', { name: 'Crear desembolso' }).click();
    await page.getByRole('status').filter({ hasText: 'Desembolso creado en borrador.' }).waitFor({ timeout: 30000 });
  };
  await nuevoDes('TRANSFERENCIA', '250.50', 'Proveedor sintético');
  await page.getByRole('cell', { name: 'BORRADOR', exact: true }).waitFor({ timeout: 30000 });
  await foto('11-desembolso-borrador');
  await page.getByRole('button', { name: 'Solicitar 1' }).click();
  await page.getByRole('cell', { name: 'SOLICITADO', exact: true }).waitFor({ timeout: 30000 });
  // quien prepara no tiene el permiso de autorizar: el servidor lo rechaza aunque la pantalla muestre el botón
  const [rSinPermiso] = await Promise.all([page.waitForResponse(r => r.url().includes('/autorizar?') && r.request().method() === 'POST', { timeout: 60000 }), page.getByRole('button', { name: 'Autorizar 1' }).click()]);
  check('el preparador sin permiso de autorizar recibe 403', rSinPermiso.status() === 403);
  // la política exige un prefijo de voucher: autorizar es una operación de OTRA persona
  const ctxAut = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctxAut.addCookies([{ name: 'sitsa_session', value: await token(95, 'autoriza_qa'), url: BASE }]);
  pAut = await ctxAut.newPage();
  await abrirTes(pAut);
  await pAut.getByRole('tab', { name: 'Desembolsos' }).click();
  await pAut.getByRole('cell', { name: 'SOLICITADO', exact: true }).waitFor({ timeout: 60000 });
  await pAut.getByRole('button', { name: 'Autorizar 1' }).click();
  await pAut.getByRole('status').filter({ hasText: 'Desembolso 1 autorizado.' }).waitFor({ timeout: 30000 });
  const [[des1]] = await c.query('SELECT estado, numero_voucher, autorizado_por FROM tes_desembolsos WHERE id=1');
  check('autorizado por otra persona con voucher EGR-000001', des1.estado === 'AUTORIZADO' && des1.numero_voucher === 'EGR-000001' && des1.autorizado_por === 95);
  await pAut.screenshot({ path: `${out}/12-autorizado-por-otra-persona.png`, fullPage: true }); result.screenshots.push('12-autorizado-por-otra-persona.png');
  // emisión de la transferencia por el tesorero
  await page.getByRole('tab', { name: 'Cheques', exact: true }).click(); await page.getByRole('tab', { name: 'Desembolsos' }).click();
  await page.getByRole('cell', { name: 'AUTORIZADO', exact: true }).waitFor({ timeout: 30000 });
  await page.getByLabel('Referencia de transferencia').fill('TRF-0001');
  await page.getByRole('button', { name: 'Emitir transferencia 1' }).click();
  await page.getByRole('status').filter({ hasText: 'Transferencia 1 emitida.' }).waitFor({ timeout: 30000 });
  const [[des1b]] = await c.query('SELECT estado, referencia_pago FROM tes_desembolsos WHERE id=1');
  check('transferencia emitida con referencia', des1b.estado === 'EMITIDO' && des1b.referencia_pago === 'TRF-0001');
  // cheque: preparar → solicitar → autorizar (otra persona) → emitir (consume el número 200)
  await nuevoDes('CHEQUE', '1234.56', 'Beneficiario del cheque');
  await page.getByRole('button', { name: 'Solicitar 2' }).click();
  await page.getByRole('cell', { name: 'SOLICITADO', exact: true }).waitFor({ timeout: 30000 });
  await pAut.getByRole('tab', { name: 'Cheques', exact: true }).click(); await pAut.getByRole('tab', { name: 'Desembolsos' }).click();
  await pAut.getByRole('button', { name: 'Autorizar 2' }).click();
  await pAut.getByRole('status').filter({ hasText: 'Desembolso 2 autorizado.' }).waitFor({ timeout: 30000 });
  await page.getByRole('tab', { name: 'Cheques', exact: true }).click(); await page.getByRole('tab', { name: 'Desembolsos' }).click();
  await page.getByLabel('Chequera para 2').waitFor({ timeout: 30000 });
  await page.getByLabel('Chequera para 2').selectOption({ index: 1 });
  await foto('13-desembolso-cheque-autorizado');
  await page.getByRole('button', { name: 'Emitir cheque 2' }).click();
  await page.getByRole('status').filter({ hasText: 'Cheque del desembolso 2 emitido.' }).waitFor({ timeout: 30000 });
  const [[chk1]] = await c.query('SELECT numero, estado, fecha_vence FROM tes_cheques WHERE desembolso_id=2');
  check('cheque emitido con el número 200 y vencimiento por política', chk1.numero === 200 && chk1.estado === 'EMITIDO' && chk1.fecha_vence !== null);
  // cheques: imprimir (PDF sintético), reimprimir con motivo, entregar, anular sin reutilizar el número
  await page.getByRole('tab', { name: 'Cheques', exact: true }).click();
  await page.getByRole('cell', { name: 'Beneficiario del cheque' }).waitFor({ timeout: 30000 });
  const [rPdf] = await Promise.all([page.waitForResponse(r => r.url().includes('/imprimir?') && r.request().method() === 'POST', { timeout: 60000 }), page.getByRole('button', { name: 'Imprimir cheque 200' }).click()]);
  check('impresión devuelve un PDF con huella', rPdf.status() === 200 && rPdf.headers()['content-type'] === 'application/pdf' && /^[a-f0-9]{64}$/.test(rPdf.headers()['x-impresion-huella']));
  await page.getByRole('link', { name: 'Abrir PDF sintético' }).waitFor({ timeout: 30000 });
  await page.getByRole('cell', { name: 'EMITIDO', exact: true }).waitFor();
  check('la reimpresión exige motivo (botón bloqueado)', await page.getByRole('button', { name: 'Reimprimir cheque 200' }).isDisabled());
  await page.getByLabel('Motivo del cheque').fill('Atasco de papel');
  await page.getByRole('button', { name: 'Reimprimir cheque 200' }).click();
  await page.getByRole('status').filter({ hasText: 'impreso (formato sintético)' }).waitFor({ timeout: 30000 });
  await foto('14-cheque-impreso');
  const [[imp]] = await c.query('SELECT COUNT(*) n, SUM(reimpresion) r FROM tes_impresiones');
  check('dos impresiones, una reimpresión', imp.n === 2 && Number(imp.r) === 1);
  await page.getByLabel('Recibe el cheque').fill('Juan Pérez');
  await page.getByRole('button', { name: 'Entregar cheque 200' }).click();
  await page.getByRole('cell', { name: 'ENTREGADO', exact: true }).waitFor({ timeout: 30000 });
  await page.getByLabel('Motivo del cheque').fill('Beneficiario equivocado');
  await page.getByRole('button', { name: 'Anular cheque 200' }).click();
  await page.getByRole('cell', { name: 'ANULADO', exact: true }).waitFor({ timeout: 30000 });
  const [[anu]] = await c.query("SELECT (SELECT estado FROM tes_desembolsos WHERE id=2) d, (SELECT estado FROM tes_cheque_numeros WHERE numero=200) n");
  check('anular el cheque anula su número y su desembolso', anu.d === 'ANULADO' && anu.n === 'ANULADO');
  await foto('15-cheque-anulado');
  // el número anulado no se reutiliza: el siguiente cheque lleva el 201
  await page.getByRole('tab', { name: 'Desembolsos' }).click();
  await nuevoDes('CHEQUE', '99.00', 'Otro beneficiario');
  await page.getByRole('button', { name: 'Solicitar 3' }).click();
  await page.getByRole('cell', { name: 'SOLICITADO', exact: true }).waitFor({ timeout: 30000 });
  await pAut.getByRole('tab', { name: 'Cheques', exact: true }).click(); await pAut.getByRole('tab', { name: 'Desembolsos' }).click();
  await pAut.getByRole('button', { name: 'Autorizar 3' }).click();
  await pAut.getByRole('status').filter({ hasText: 'Desembolso 3 autorizado.' }).waitFor({ timeout: 30000 });
  await page.getByRole('tab', { name: 'Cheques', exact: true }).click(); await page.getByRole('tab', { name: 'Desembolsos' }).click();
  await page.getByLabel('Chequera para 3').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Emitir cheque 3' }).click();
  await page.getByRole('status').filter({ hasText: 'Cheque del desembolso 3 emitido.' }).waitFor({ timeout: 30000 });
  const [[chk3]] = await c.query('SELECT numero FROM tes_cheques WHERE desembolso_id=3');
  check('el número 200 anulado no se reutiliza (siguiente 201)', chk3.numero === 201);
  await foto('16-desembolsos-estados');
  // segregación de funciones: quien tiene ambos permisos tampoco puede autorizar lo que él mismo preparó
  const ctxAmbos = await browser.newContext(); await ctxAmbos.addCookies([{ name: 'sitsa_session', value: await token(96, 'ambos_qa'), url: BASE }]);
  const crea = await ctxAmbos.request.post(`${API}/desembolsos?entidad=5`, { data: { cuentaBancariaId: 1, instrumento: 'TRANSFERENCIA', moneda: 'GTQ', monto: '10.00', fechaDocumento: '2026-12-10', beneficiarioTipo: 'OTRO', beneficiarioNombre: 'x', concepto: 'x', claveIdempotencia: 'segregacion-e2e-0001' } });
  const idSeg = (await crea.json()).desembolso.id;
  const sol = await ctxAmbos.request.post(`${API}/desembolsos/${idSeg}/solicitar?entidad=5`, { data: { version: 1 } });
  const aut = await ctxAmbos.request.post(`${API}/desembolsos/${idSeg}/autorizar?entidad=5`, { data: { version: 2 } });
  check('segregación: el mismo usuario no autoriza lo que preparó (403)', sol.status() === 200 && aut.status() === 403 && (await aut.json()).codigo === 'SEGREGACION_FUNCIONES');
  await pAut.close(); await ctxAut.close(); await ctxAmbos.close();

  // 8b) T4 — conciliación con un extracto SINTÉTICO: importar, cruce automático, deshacer, conciliación manual
  const [[d1m]] = await c.query('SELECT monto FROM tes_desembolsos WHERE id=1');
  const montoD1 = String(d1m.monto);
  const saldoFin = (1000 - Number(montoD1) - 9.99 + 500).toFixed(2);
  await page.getByRole('tab', { name: 'Conciliación' }).click();
  await page.getByLabel('Cuenta del extracto').selectOption({ label: 'Banco Sintetico · Operativa (GTQ)' });
  await page.getByLabel('Saldo inicial del extracto').fill('1000.00');
  await page.getByLabel('Saldo final del extracto').fill(saldoFin);
  await page.getByLabel('Contenido del extracto').fill(['fecha,descripcion,referencia,monto', `2026-12-11,Transferencia TRF-0001,TRF-0001,-${montoD1}`, '2026-12-11,Débito sin dueño,,-9.99', '2026-12-12,Depósito sintético,DEP-1,500.00'].join('\n'));
  await page.getByRole('button', { name: 'Importar extracto' }).click();
  await page.getByRole('status').filter({ hasText: 'importado con 3 líneas' }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Importar extracto' }).click();
  await page.getByRole('status').filter({ hasText: 'ya estaba importado' }).waitFor({ timeout: 30000 });
  const [[nExt]] = await c.query('SELECT COUNT(*) n FROM tes_extractos');
  check('importar dos veces el mismo extracto no lo duplica', nExt.n === 1);
  await page.getByLabel('Contenido del extracto').fill('fecha,descripcion,referencia,monto\n2026-12-11,x,,-1.00');
  await page.getByLabel('Saldo final del extracto').fill('1.00');
  const rBad = page.waitForResponse(r => r.url().includes('/tesoreria/extractos') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Importar extracto' }).click();
  check('un extracto que no cuadra se rechaza (400 EXTRACTO_DESCUADRADO)', (await (await rBad).json()).codigo === 'EXTRACTO_DESCUADRADO');
  await page.getByRole('button', { name: 'Abrir extracto 1' }).click();
  await page.getByRole('table', { name: 'Líneas del extracto' }).waitFor({ timeout: 30000 });
  await foto('17-extracto-importado');
  await page.getByRole('button', { name: 'Conciliar automáticamente' }).click();
  await page.getByRole('status').filter({ hasText: '1 conciliadas' }).waitFor({ timeout: 30000 });
  const [[d1c]] = await c.query('SELECT estado FROM tes_desembolsos WHERE id=1');
  const [[lin1]] = await c.query('SELECT estado FROM tes_extracto_lineas WHERE linea_no=1');
  check('la conciliación automática liquida el desembolso y la línea (monto + referencia)', d1c.estado === 'LIQUIDADO' && lin1.estado === 'CONCILIADA');
  await foto('18-conciliacion-automatica');
  await page.getByLabel('Motivo para deshacer').fill('Prueba de reversa de laboratorio');
  await page.getByRole('button', { name: 'Deshacer línea 1' }).click();
  await page.getByRole('status').filter({ hasText: 'Conciliación de la línea 1 deshecha.' }).waitFor({ timeout: 30000 });
  const [[d1d]] = await c.query('SELECT estado FROM tes_desembolsos WHERE id=1');
  const [[hist]] = await c.query('SELECT COUNT(*) n, SUM(activa IS NULL) deshechas FROM tes_conciliaciones');
  check('deshacer libera desembolso y línea y conserva el historial', d1d.estado === 'EMITIDO' && hist.n === 1 && Number(hist.deshechas) === 1);
  await page.getByLabel('Desembolso para la línea 1').selectOption('1');
  await page.getByRole('button', { name: 'Conciliar línea 1' }).click();
  await page.getByRole('status').filter({ hasText: 'Línea 1 conciliada.' }).waitFor({ timeout: 30000 });
  const [[d1e]] = await c.query('SELECT estado FROM tes_desembolsos WHERE id=1');
  check('la conciliación manual vuelve a liquidar el desembolso', d1e.estado === 'LIQUIDADO');
  await foto('19-conciliacion-manual');
  // 8c) MIL-ACEL-13 — conciliación de INGRESOS (crédito DEP-1 por 500.00). El ingreso se siembra en la tabla de laboratorio (el escritor real de devoluciones se prueba en MariaDB: conciliacion-ingresos.db.test.ts).
  const [[cbIng]] = await c.query('SELECT id FROM cont_cuentas_bancarias ORDER BY id LIMIT 1');
  await c.query("INSERT INTO tes_ingresos_lab (empresa_id, entidad_id, origen_tipo, origen_id, cuenta_bancaria_id, fecha, monto, moneda, referencia, huella, creado_por) VALUES (1,5,'CXP_DEVOLUCION_ANTICIPO',9001,?,'2026-12-12',500.00,'GTQ','DEP-1',REPEAT('a',64),93)", [cbIng.id]);
  await page.getByRole('button', { name: 'Conciliar ingresos automáticamente' }).click();
  await page.getByRole('status').filter({ hasText: '1 conciliados' }).waitFor({ timeout: 30000 });
  const [[ing1]] = await c.query("SELECT conciliacion FROM tes_ingresos_lab WHERE origen_id=9001");
  const [[lin3]] = await c.query('SELECT estado FROM tes_extracto_lineas WHERE linea_no=3');
  check('la conciliación automática de ingresos concilia el crédito y el ingreso (monto + referencia + moneda)', ing1.conciliacion === 'CONCILIADO' && lin3.estado === 'CONCILIADA');
  await foto('19b-conciliacion-ingreso');
  await page.getByLabel('Motivo para deshacer').fill('Desconciliación de ingreso de laboratorio');
  await page.getByRole('button', { name: 'Deshacer ingreso línea 3' }).click();
  await page.getByRole('status').filter({ hasText: 'Conciliación del ingreso de la línea 3 deshecha.' }).waitFor({ timeout: 30000 });
  const [[ing2]] = await c.query("SELECT conciliacion FROM tes_ingresos_lab WHERE origen_id=9001");
  const [[hi]] = await c.query('SELECT COUNT(*) n, SUM(activa IS NULL) deshechas FROM tes_conciliaciones_ingreso_lab');
  check('desconciliar un ingreso lo libera y conserva el historial', ing2.conciliacion === 'PENDIENTE' && hi.n === 1 && Number(hi.deshechas) === 1);
  await page.getByLabel('Ingreso para la línea 3').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Conciliar ingreso línea 3' }).click();
  await page.getByRole('status').filter({ hasText: 'Línea 3 conciliada con un ingreso.' }).waitFor({ timeout: 30000 });
  const [[ing3]] = await c.query("SELECT conciliacion FROM tes_ingresos_lab WHERE origen_id=9001");
  check('la conciliación manual de ingresos vuelve a conciliar', ing3.conciliacion === 'CONCILIADO');
  const [[eInd]] = await c.query("SELECT COUNT(*) n FROM tes_eventos WHERE objeto='INGRESO' AND objeto_id=(SELECT id FROM tes_ingresos_lab WHERE origen_id=9001)");
  check('cada conciliación y desconciliación del ingreso deja un evento de auditoría', eInd.n === 3);
  const ingAjeno = await context.request.get(`${API}/ingresos?entidad=7`);
  check('ingresos: una entidad de otra empresa no los expone', ingAjeno.status() !== 200 || (await ingAjeno.json()).ingresos.length === 0);
  const limC = await browser.newContext(); await limC.addCookies([{ name: 'sitsa_session', value: await token(94, 'limitado_qa'), url: BASE }]);
  check('conciliación sin permiso: lectura y escritura denegadas (403)', (await limC.request.get(`${API}/extractos?entidad=5`)).status() === 403 && (await limC.request.post(`${API}/extractos/1/conciliar-auto?entidad=5`, { data: {} })).status() === 403);
  const exAjeno = await context.request.get(`${API}/extractos?entidad=7`);
  check('conciliación: una entidad de otra empresa no expone extractos', exAjeno.status() !== 200 || (await exAjeno.json()).extractos.length === 0);
  await limC.close();

  // 8d) Reportes de cheques y control de correlativos (MIL-ACEL-15): el recorrido anterior consumió y anuló números; el control debe cuadrar.
  await page.getByRole('tab', { name: 'Reportes de cheques' }).click();
  const corrStatus = page.getByRole('status', { name: 'Resultado del control de correlativos' });
  await corrStatus.waitFor({ timeout: 30000 });
  check('control de correlativos cuadra tras consumir y anular números', /Todos los correlativos cuadran/.test(await corrStatus.innerText()));
  check('reporte de pendientes visible con totales', /Pendientes de entrega: \d+/.test(await page.getByRole('status', { name: 'Totales de pendientes' }).innerText()));
  await foto('08d-reportes-cheques');

  // 8e) Libro de bancos, TIPOTR, cheques anulados y reimpresión de comprobantes (MIL-ACEL-18 D): pestaña nueva, con los datos que dejó el recorrido anterior.
  await page.getByRole('tab', { name: 'Libro y comprobantes' }).click();
  await page.getByRole('heading', { name: /Libro de bancos y comprobantes/ }).waitFor({ timeout: 30000 });
  await page.getByLabel('Cuenta del libro').selectOption({ label: 'Banco Sintetico — Operativa (GTQ)' });
  await page.getByLabel('Desde', { exact: true }).fill('2020-01-01'); await page.getByLabel('Hasta', { exact: true }).fill('2030-12-31');
  await page.getByRole('button', { name: 'Consultar libro' }).click();
  const totLibro = page.getByRole('status', { name: 'Totales del libro' });
  await totLibro.waitFor({ timeout: 30000 });
  const [[movs]] = await c.query("SELECT (SELECT COUNT(*) FROM tes_desembolsos WHERE estado IN ('EMITIDO','LIQUIDADO'))+(SELECT COUNT(*) FROM tes_ingresos_lab WHERE estado='REGISTRADO') n");
  const filasLibro = await page.getByRole('table', { name: /Movimientos acreditados/ }).locator('tbody tr').count();
  check('libro de bancos: una línea por movimiento acreditado de la cuenta', movs.n === 0 ? filasLibro === 1 : filasLibro >= 1);
  check('libro de bancos: sin TIPOTR configurado los movimientos salen SIN CLASIFICAR', movs.n === 0 || (await page.getByRole('cell', { name: 'SIN CLASIFICAR' }).count()) > 0);
  await foto('09a-libro-bancos');
  // TIPOTR configurable (no se asume ninguna equivalencia)
  await page.getByLabel('TIPOTR de EGRESO_TRANSFERENCIA').fill('tr01'); await page.getByLabel('TIPOTR de EGRESO_TRANSFERENCIA').blur();
  await page.getByRole('status').filter({ hasText: 'Clasificación de EGRESO_TRANSFERENCIA guardada.' }).waitFor({ timeout: 30000 });
  const [[tp]] = await c.query("SELECT COUNT(*) n, MAX(tipotr) t FROM tes_tipotr_lab WHERE clave='EGRESO_TRANSFERENCIA' AND activa=1");
  check('TIPOTR guardado, normalizado y vigente', tp.n === 1 && tp.t === 'TR01');
  await page.getByRole('button', { name: 'Consultar libro' }).click(); await totLibro.waitFor({ timeout: 30000 });
  // Exportaciones
  for (const [u, tipo] of [[`libro-bancos?entidad=5&cuenta=1&desde=2020-01-01&hasta=2030-12-31&formato=csv`, /text\/csv/], [`libro-bancos?entidad=5&cuenta=1&desde=2020-01-01&hasta=2030-12-31&formato=xlsx`, /spreadsheetml/], ['cheques-anulados?entidad=5&formato=csv', /text\/csv/], ['cheques-anulados?entidad=5&formato=xlsx', /spreadsheetml/]]) {
    const rx = await context.request.get(`${API}/${u}`); check(`exportación ${u.split('?')[0]} ${u.split('formato=')[1]}`, rx.status() === 200 && tipo.test(rx.headers()['content-type'] || ''));
  }
  const csvAnul = await (await context.request.get(`${API}/cheques-anulados?entidad=5&formato=csv`)).text();
  const [[nAnul]] = await c.query("SELECT COUNT(*) n FROM tes_cheque_numeros WHERE estado='ANULADO'");
  check('cheques anulados: el CSV lista todos los números anulados', csvAnul.split('\n').filter(l => /^(CHEQUE_ANULADO|NUMERO_INUTILIZADO),/.test(l)).length === nAnul.n);
  // Reimpresión de ingreso (no crea movimiento)
  const [[ingId]] = await c.query('SELECT id FROM tes_ingresos_lab ORDER BY id LIMIT 1');
  const [[antesIng]] = await c.query('SELECT (SELECT COUNT(*) FROM tes_ingresos_lab) i, (SELECT COUNT(*) FROM tes_desembolsos) d, (SELECT COUNT(*) FROM tes_cheques) k');
  await page.getByRole('button', { name: `Reimprimir Ingreso ING-${ingId.id}` }).click();
  const grupoRei = page.getByRole('group', { name: `Reimpresión de Ingreso ING-${ingId.id}` });
  await grupoRei.waitFor({ timeout: 30000 });
  await grupoRei.getByLabel('Motivo de la reimpresión').fill('abc');
  check('reimpresión: el motivo corto deshabilita el registro', await grupoRei.getByRole('button', { name: 'Registrar reimpresión' }).isDisabled());
  await grupoRei.getByLabel('Motivo de la reimpresión').fill('Copia para el expediente del cliente');
  await grupoRei.getByRole('button', { name: 'Registrar reimpresión' }).click();
  await page.getByRole('status').filter({ hasText: /Reimpresión 1 registrada/ }).waitFor({ timeout: 30000 });
  await grupoRei.getByText(/Reimpresión 1 — usuario 93/).waitFor({ timeout: 30000 });
  const [[desp]] = await c.query('SELECT (SELECT COUNT(*) FROM tes_ingresos_lab) i, (SELECT COUNT(*) FROM tes_desembolsos) d, (SELECT COUNT(*) FROM tes_cheques) k, (SELECT COUNT(*) FROM tes_comprobante_ingreso_reimpresiones_lab) r');
  check('reimpresión de ingreso: queda el registro y NO se crea ningún movimiento', desp.r === 1 && desp.i === antesIng.i && desp.d === antesIng.d && desp.k === antesIng.k);
  await foto('09b-reimpresion-ingreso');
  const pdfIng = await context.request.get(`${API}/ingresos/${ingId.id}/comprobante?entidad=5&formato=pdf`);
  check('comprobante de ingreso en PDF', pdfIng.status() === 200 && /pdf/.test(pdfIng.headers()['content-type'] || '') && (await pdfIng.body()).subarray(0, 5).toString() === '%PDF-');
  // UAT-02 P1-7: la reimpresión se abre desde el historial (enlace «Abrir reimpresión n») y el servidor la sirve sellada; una secuencia inexistente da 404 sin crear nada
  const enlaceRei = await grupoRei.getByRole('link', { name: /Abrir reimpresión 1/ }).getAttribute('href');
  const pdfRei = await context.request.get(enlaceRei.startsWith('http') ? enlaceRei : `${BASE}${enlaceRei}`);
  check('reimpresión de ingreso: se abre el PDF de la reimpresión 1 desde el historial', pdfRei.status() === 200 && /pdf/.test(pdfRei.headers()['content-type'] || '') && /reimpresion-1-/.test(pdfRei.headers()['content-disposition'] || '') && (await pdfRei.body()).subarray(0, 5).toString() === '%PDF-');
  check('reimpresión de ingreso: una secuencia inexistente devuelve 404', (await context.request.get(`${API}/ingresos/${ingId.id}/comprobante?entidad=5&formato=pdf&reimpresion=99`)).status() === 404);
  // Reimpresión de egreso
  const [vch] = await c.query('SELECT id, numero_voucher FROM tes_desembolsos WHERE numero_voucher IS NOT NULL ORDER BY id LIMIT 1');
  if (vch.length) {
    await page.getByRole('button', { name: `Reimprimir Egreso ${vch[0].numero_voucher}` }).click();
    const gE = page.getByRole('group', { name: `Reimpresión de Egreso ${vch[0].numero_voucher}` }); await gE.waitFor({ timeout: 30000 });
    await gE.getByLabel('Motivo de la reimpresión').fill('Reposición del original extraviado');
    await gE.getByRole('button', { name: 'Registrar reimpresión' }).click();
    await page.getByRole('status').filter({ hasText: /Reimpresión 1 registrada/ }).waitFor({ timeout: 30000 });
    const [[rE]] = await c.query('SELECT COUNT(*) n FROM tes_comprobante_reimpresiones_lab WHERE desembolso_id=?', [vch[0].id]);
    check('reimpresión de egreso registrada con su voucher original', rE.n === 1);
    await foto('09c-reimpresion-egreso');
  }
  // Permisos y aislamiento de la pestaña nueva
  const autLC = await browser.newContext(); await autLC.addCookies([{ name: 'sitsa_session', value: await token(95, 'autoriza_qa'), url: BASE }]);
  check('libro y comprobantes: sin tes_conciliacion se deniega lectura y reimpresión (403)', (await autLC.request.get(`${API}/libro-bancos?entidad=5&cuenta=1&desde=2020-01-01&hasta=2030-12-31`)).status() === 403 && (await autLC.request.post(`${API}/ingresos/${ingId.id}/reimpresion?entidad=5`, { data: { motivo: 'sin permiso alguno' } })).status() === 403);
  check('TIPOTR: sin tes_politica no se puede configurar (403)', (await autLC.request.put(`${API}/tipotr?entidad=5`, { data: { clave: 'EGRESO_CHEQUE', tipotr: 'X' } })).status() === 403);
  await autLC.close();
  const libroAjeno = await context.request.get(`${API}/libro-bancos?entidad=7&cuenta=1&desde=2020-01-01&hasta=2030-12-31`);
  check('libro de bancos: una entidad de otra empresa no expone datos', libroAjeno.status() !== 200);
  const [[trasR]] = await c.query('SELECT COUNT(*) n FROM tes_comprobante_ingreso_reimpresiones_lab');
  check('reimpresión por cuerpo inyectado no cambia usuario ni empresa', (await context.request.post(`${API}/ingresos/${ingId.id}/reimpresion?entidad=5`, { data: { motivo: 'Segunda copia solicitada', usuarioId: 1, empresaId: 2 } })).status() === 201 && (await c.query('SELECT usuario_id FROM tes_comprobante_ingreso_reimpresiones_lab ORDER BY id DESC LIMIT 1'))[0][0].usuario_id === 93 && trasR.n === 1);

  // 9) Historial
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('cell', { name: /CHEQUERA #/ }).first().waitFor({ timeout: 30000 });
  const [[ev]] = await c.query('SELECT COUNT(*) n FROM tes_eventos WHERE empresa_id=1 AND entidad_id=5');
  check('historial con eventos persistidos', ev.n >= 6);
  await foto('10-historial');
  // Pulido §3: el filtro del historial acota las filas y muestra el mensaje cuando nada coincide; al limpiarlo vuelve todo.
  const totalFilas = await page.getByRole('cell', { name: /CHEQUERA #/ }).count();
  await page.getByLabel('Filtrar historial').fill('zzz-no-existe');
  await page.getByText('Ningún movimiento coincide con el filtro.').waitFor({ timeout: 10000 });
  check('historial: filtro sin coincidencias muestra el mensaje', true);
  await page.getByLabel('Filtrar historial').fill('');
  await page.getByRole('cell', { name: /CHEQUERA #/ }).first().waitFor({ timeout: 10000 });
  check('historial: al limpiar el filtro vuelven todas las filas', (await page.getByRole('cell', { name: /CHEQUERA #/ }).count()) === totalFilas);
  // Importes con separador de miles en las tablas (el cheque de 1234.56 se muestra como 1,234.56).
  await page.getByRole('tab', { name: 'Cheques', exact: true }).click();
  await page.getByRole('cell', { name: /GTQ 1,234\.56/ }).first().waitFor({ timeout: 30000 });
  check('importes con separador de miles en la tabla de cheques', true);

  // 10) Aislamiento y permisos
  const rQb = await context.request.get(`${BASE}/api/empresas/qb/contabilidad/tesoreria/cuentas?entidad=7`); console.error('QB', rQb.status(), (await rQb.text()).slice(0, 200));
  check('empresa ajena denegada (API)', rQb.status() === 403);
  await c.query("INSERT INTO cont_cuentas_bancarias(empresa_id,entidad_id,cuenta_id,banco,alias,moneda) SELECT 2,7,id,'Banco AJENO','Cuenta ajena','GTQ' FROM cont_cuentas WHERE empresa_id=2");
  const ajena = await context.request.get(`${BASE}/api/empresas/qa/contabilidad/tesoreria/cuentas?entidad=7`);
  check('entidad de otra empresa: la lectura no expone datos ajenos', ajena.status() !== 200 || !JSON.stringify(await ajena.json()).includes('AJENO'));
  const escAjena = await context.request.post(`${BASE}/api/empresas/qa/contabilidad/tesoreria/cuentas?entidad=7`, { data: { cuentaContableId: 3, banco: 'x', alias: 'x', moneda: 'GTQ' } });
  check('entidad de otra empresa: la escritura se rechaza', escAjena.status() >= 400);
  const [[ajenaFilas]] = await c.query("SELECT COUNT(*) n FROM cont_cuentas_bancarias WHERE empresa_id=2 AND banco<>'Banco AJENO'");
  check('entidad de otra empresa: nada escrito', ajenaFilas.n === 0);
  const lim = await browser.newContext(); await lim.addCookies([{ name: 'sitsa_session', value: await token(94, 'limitado_qa'), url: BASE }]);
  check('usuario sin permisos tes_* denegado (API)', (await lim.request.get(`${BASE}/api/empresas/qa/contabilidad/tesoreria/cuentas?entidad=5`)).status() === 403);
  check('escritura denegada sin permiso', (await lim.request.post(`${BASE}/api/empresas/qa/contabilidad/tesoreria/cuentas?entidad=5`, { data: { cuentaContableId: 2, banco: 'x', alias: 'x', moneda: 'GTQ' } })).status() === 403);
  const lp = await lim.newPage(); await lp.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: 'domcontentloaded', timeout: T });
  await lp.locator('p[role="alert"]').first().waitFor({ timeout: 60000 }).catch(() => {});
  await lp.screenshot({ path: `${out}/11-sin-permiso.png`, fullPage: true }); result.screenshots.push('11-sin-permiso.png');
  result.ok = true;
} catch (e) {
  result.error = String(e?.stack || e);
  try { result.dump = { numeros: (await c.query('SELECT * FROM tes_cheque_numeros ORDER BY id'))[0], eventos: (await c.query('SELECT * FROM tes_eventos ORDER BY id'))[0] }; } catch (x) { result.dumpError = String(x); }
  if (page) await page.screenshot({ path: `${out}/error.png`, fullPage: true }).catch(() => {});
  if (pAut) await pAut.screenshot({ path: `${out}/error-autorizador.png`, fullPage: true }).catch(() => {});
  result.texto_pantalla = await page?.locator('body').innerText({ timeout: 5000 }).then(t => t.replace(/\s+/g, ' ').slice(0, 1500)).catch(() => null);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (next) next.kill('SIGTERM');
  if (/^tes_e2e_[a-f0-9]{20}$/.test(db)) await c.query(`DROP DATABASE IF EXISTS \`${db}\``);
  await c.end();
  if (!result.ok) result.next_log_tail = nextLog.slice(-3000);
  fs.writeFileSync(`${out}/resultado.json`, JSON.stringify(result, null, 2));
  fs.mkdirSync(destino, { recursive: true }); fs.cpSync(out, destino, { recursive: true });
  console.log(JSON.stringify({ ok: result.ok, pruebas: result.tests.length, capturas: result.screenshots.length, error: result.error?.split('\n')[0] }));
  if (!result.ok) {   // UAT-03: diagnóstico visible en el log del CI (los artefactos no siempre son descargables)
    console.log('DIAG línea del fallo:', (result.error || '').split('\n').find(l => /tesoreria-navegador\.mjs:\d+/.test(l)));
    console.log('DIAG últimas pruebas:', JSON.stringify(result.tests.slice(-3)));
    console.log('DIAG cola del servidor:', (result.next_log_tail || '').slice(-1500));
    console.log('DIAG texto de pantalla:', result.texto_pantalla || '(no capturado)');
  }
}
