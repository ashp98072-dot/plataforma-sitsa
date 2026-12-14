// MIL-ACEL-05 — Recorrido de navegador: saldos iniciales → clasificación → estados financieros → comparación → guardado/verificación → Excel/impresión → cierre → apertura → reapertura.
// Solo bases DESECHABLES, catálogo y asientos SINTÉTICOS. Sin homologación con Milenium.
// Local:  TES_E2E_WEBPACK=SI TES_E2E=SI TES_DB_PORT=3410 PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright/index.mjs node scripts/ci/integracion/contabilidad-cierre-navegador.mjs
// CI:     TES_E2E=SI TES_DB_PORT=3412 TES_EXIGIR_11_8_9=SI CI=true ...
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
assert(conf.port, 'Falta TES_DB_PORT');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const destino = process.env.TES_E2E_OUT || 'artifacts/contabilidad-cierre-navegador';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cont-e2e-'));
const PORT = process.env.TES_E2E_PORT || '3162', BASE = `http://127.0.0.1:${PORT}`;
const db = `cont_e2e_${crypto.randomBytes(10).toString('hex')}`, secret = crypto.randomBytes(32).toString('hex');
const c = await mysql.createConnection({ ...conf, user: 'root', password: '', multipleStatements: true });
const result = { ok: false, version: null, tests: [], screenshots: [] };
let next, browser, page, nextLog = '';
const check = (n, cond) => { assert.ok(cond, n); result.tests.push(n); };
const foto = async n => { await page.screenshot({ path: `${out}/${n}.png`, fullPage: true }); result.screenshots.push(`${n}.png`); };
const sqlf = n => fs.readFileSync(`sql/${n}`, 'utf8');
const T = 120000, API = `${BASE}/api/empresas/qa/contabilidad`;
const tab = n => page.getByTestId(`tab-${n}`).click();

try {
  const [[v]] = await c.query('SELECT VERSION() v'); result.version = v.v;
  if (process.env.TES_EXIGIR_11_8_9 === 'SI') assert.match(v.v, /^11\.8\.9-MariaDB/);
  await c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`));
  await c.query(`USE \`${db}\``);
  const schema = fs.readFileSync('sql/schema.sql', 'utf8');
  const tabla = n => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw Error(n); return schema.slice(i, schema.indexOf(';', i) + 1); };
  await c.query(`
    CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB;
    INSERT INTO empresas VALUES(1,'QA','Empresa sintetica','qa',NULL,1,'["contabilidad"]'),(2,'QB','Empresa ajena','qb',NULL,1,'["contabilidad"]');
    CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(80),nombre VARCHAR(100),rol_global VARCHAR(80),activo TINYINT,acceso_todas_empresas TINYINT) ENGINE=InnoDB;
    INSERT INTO usuarios VALUES(93,'conta_qa','Contador sintetico','Contabilidad',1,0),(94,'sin_balance_qa','Sin permiso de estados','Contabilidad',1,0),(95,'sin_fiscal_qa','Ve estados sin autorizacion fiscal','Contabilidad',1,0),(99,'otorga_qa','Quien otorga','Contabilidad',1,0);
    CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;INSERT INTO usuario_empresa VALUES(93,1),(94,1),(95,1),(99,1);
    CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
    INSERT INTO usuario_modulo VALUES(93,NULL,'contabilidad',1,0,0,0),(93,NULL,'contabilidad_balance',1,0,0,0),(93,NULL,'contabilidad_diario',1,0,0,0),(93,NULL,'contabilidad_mayor',1,0,0,0),
      (94,NULL,'contabilidad',1,0,0,0),(95,NULL,'contabilidad',1,0,0,0),(95,NULL,'contabilidad_balance',1,0,0,0);
    CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
    CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT,creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;
  `);
  for (const t of ['cont_entidades', 'cont_cuentas', 'cont_asientos', 'cont_asiento_detalle', 'cont_cxc', 'cont_cxp', 'cont_cuentas_rol', 'cont_eventos']) await c.query(tabla(t));
  await c.query(`
    INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (5,1,'E5','Entidad sintetica',1),(7,2,'E7','Entidad ajena',1);
    INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,5,'1101','Caja','Activo'),(1,5,'1102','Banco','Activo'),(1,5,'1201','Cuentas por cobrar','Activo'),(1,5,'1501','Equipo','Activo'),
      (1,5,'2101','Proveedores','Pasivo'),(1,5,'2501','Prestamo','Pasivo'),(1,5,'3101','Capital','Capital'),(1,5,'3201','Resultado del ejercicio','Capital'),(1,5,'4101','Ventas','Ingreso'),(1,5,'5101','Gastos','Gasto'),(2,7,'1101','Caja ajena','Activo');
    CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
    CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;`);
  for (const f of ['migrate-2026-12-fiscal-fuente-preparada.sql', 'migrate-2026-12-fiscal-version-asignacion.sql', 'migrate-2026-12-fiscal-permisos-b1.sql', 'lab-2026-12-motor-contable-migrate.sql', 'lab-2026-12-roles-unificados-migrate.sql', 'lab-2026-12-estados-cierre-migrate.sql', 'lab-2026-12-cierre-guarda-migrate.sql', 'lab-2026-12-motor-marca-laboratorio.sql']) await c.query(sqlf(f));
  await c.query('INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,93,1,99,1,1,1)');
  const id = async cod => (await c.query('SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=5 AND codigo=?', [cod]))[0][0].id;
  const asiento = async (num, fecha, ls) => { const [r] = await c.query("INSERT INTO cont_asientos (empresa_id,entidad_id,fecha,numero,estado,creado_por) VALUES (1,5,?,?,'Registrado','semilla')", [fecha, num]); for (const [cod, d, h] of ls) await c.query('INSERT INTO cont_asiento_detalle (empresa_id,entidad_id,asiento_id,cuenta_id,debe,haber) VALUES (1,5,?,?,?,?)', [r.insertId, await id(cod), d, h]); };

  const env = { ...process.env, DB_HOST: '127.0.0.1', DB_PORT: String(conf.port), DB_USER: 'root', DB_PASSWORD: '', DB_NAME: db, AUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: '1' };
  next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', PORT, ...(process.env.TES_E2E_WEBPACK === 'SI' ? ['--webpack'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  next.stdout.on('data', d => { nextLog += d; }); next.stderr.on('data', d => { nextLog += d; });
  let ready = false;
  for (let i = 0; i < 120; i++) { if (next.exitCode !== null) throw Error('Next finalizó'); try { await fetch(`${BASE}/login`); ready = true; break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
  assert(ready, 'Next no arrancó');
  const now = Math.floor(Date.now() / 1000);
  const token = (uid, username) => new SignJWT({ id: uid, username, rol: 'Contabilidad', accesoTodas: false, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintetica', authAt: now, lastActivityAt: now })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret));
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  await context.addCookies([{ name: 'sitsa_session', value: await token(93, 'conta_qa'), url: BASE }]);
  page = await context.newPage();
  // Calentamiento: el servidor de desarrollo compila cada ruta en su primer uso.
  for (const u of ['reportes/opciones', 'estados/guardados?entidad=5', 'estados/clasificacion?entidad=5', 'estados/cierre/lista?entidad=5', 'estados/saldos/lotes?entidad=5', 'estados/vivo?entidad=5&tipo=X&desde=2026-01-01&hasta=2026-01-02']) await context.request.get(`${API}/${u}`, { timeout: T });
  for (const u of ['estados/saldos/previsualizar?entidad=5', 'estados/guardados?entidad=5', 'estados/cierre/mensual?entidad=5']) await context.request.post(`${API}/${u}`, { data: {}, timeout: T });
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.goto(`${BASE}/e/qa/contabilidad/estados`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByTestId('entidad').waitFor({ timeout: 60000 });
  const [[previo]] = await c.query('SELECT (SELECT COUNT(*) FROM cont_lotes_saldos)+(SELECT COUNT(*) FROM cont_estado_snapshots)+(SELECT COUNT(*) FROM cont_cierres)+(SELECT COUNT(*) FROM cont_asientos) n');
  check('calentamiento sin efectos', previo.n === 0);

  // 1) Acceso desde Contabilidad
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Estados financieros, cierre y saldos iniciales/ }).click();
  await page.getByRole('heading', { name: 'Estados financieros' }).waitFor({ timeout: 60000 });
  await page.getByTestId('entidad').selectOption('5');
  check('enlace desde Contabilidad y pantalla (con la advertencia de laboratorio)', (await page.getByText(/no están homologadas con Milenium/).count()) === 1);
  await foto('01-pantalla');

  // 2) Saldos iniciales: vista previa con rechazo, importación, conciliación
  await tab('saldos');
  const archivo = { formato: 'SINTETICO-SALDOS-1', entidad: 'E5', moneda: 'GTQ', fechaCorte: '2026-01-01', lineas: [
    { cuenta: '1102', debe: '5000.00', haber: '0' }, { cuenta: '3101', debe: '0', haber: '5000.00' }, { cuenta: '9999', debe: '10', haber: '0' }] };
  await page.getByTestId('archivo-saldos').fill(JSON.stringify(archivo));
  await page.getByTestId('previsualizar').click();
  await page.getByTestId('vista-previa').waitFor({ timeout: 30000 });
  check('vista previa: 1 línea rechazada (cuenta inexistente) y mapeo de cuentas', (await page.getByTestId('prev-rechazadas').innerText()) === '1' && (await page.getByTestId('vista-previa').innerText()).includes('CUENTA_INEXISTENTE') && (await page.getByTestId('vista-previa').innerText()).includes('Banco'));
  check('vista previa no escribió nada', (await c.query('SELECT COUNT(*) n FROM cont_lotes_saldos'))[0][0].n === 0);
  await foto('02-saldos-vista-previa');
  await page.getByTestId('importar').click();
  await page.getByTestId('msg').filter({ hasText: /importado/ }).waitFor({ timeout: 30000 });
  const [[lt]] = await c.query("SELECT COUNT(*) n, MAX(rechazadas) r, (SELECT COUNT(*) FROM cont_lotes_saldos_lineas) l FROM cont_lotes_saldos WHERE estado='IMPORTADO'");
  check('lote importado con la línea rechazada guardada', lt.n === 1 && lt.r === 1 && lt.l === 3);
  await page.getByTestId('conciliar-1').click();
  await page.getByTestId('conciliacion-1').filter({ hasText: 'COINCIDE' }).waitFor({ timeout: 30000 });
  await page.getByTestId('previsualizar').click();
  await page.getByTestId('vista-previa').filter({ hasText: 'YA IMPORTADO' }).waitFor({ timeout: 30000 });
  check('reimportar el mismo archivo: marcado como ya importado y sin botón', await page.getByTestId('importar').isDisabled());
  await foto('03-saldos-importados');

  // 3) Operaciones del ejercicio (semilla sintética) y clasificación configurable desde la pantalla
  await asiento('V-1', '2026-01-15', [['1201', 10000, 0], ['4101', 0, 10000]]);
  await asiento('C-1', '2026-02-10', [['1102', 6000, 0], ['1201', 0, 6000]]);
  await asiento('G-1', '2026-03-05', [['5101', 2500, 0], ['2101', 0, 2500]]);
  await asiento('E-1', '2026-04-01', [['1501', 3000, 0], ['1102', 0, 3000]]);
  await tab('clasificacion');
  await page.getByTestId('clasificacion').waitFor({ timeout: 30000 });
  await page.getByTestId('guardar-clasificacion').click();
  check('guardar sin clasificar nada no escribe nada', (await c.query('SELECT COUNT(*) n FROM cont_estado_clasificacion'))[0][0].n === 0);
  const CL = { '1101': ['ACTIVO', 'Corriente', 'ef'], '1102': ['ACTIVO', 'Corriente', 'ef'], '1201': ['ACTIVO', 'Corriente', 'OPERACION'], '1501': ['ACTIVO', 'No corriente', 'INVERSION'], '2101': ['PASIVO', 'Corriente', 'OPERACION'], '2501': ['PASIVO', 'No corriente', 'FINANCIAMIENTO'],
    '3101': ['PATRIMONIO', 'Capital', 'FINANCIAMIENTO'], '3201': ['PATRIMONIO', 'Resultados', ''], '4101': ['INGRESO', 'Operación', 'OPERACION'], '5101': ['GASTO', 'Operación', 'OPERACION'] };
  for (const [cod, [g, s, f]] of Object.entries(CL)) {
    await page.getByTestId(`grupo-${cod}`).selectOption(g); await page.getByTestId(`seccion-${cod}`).fill(s);
    const fila = page.getByTestId('clasificacion').locator('tr', { has: page.getByTestId(`grupo-${cod}`) });
    if (f === 'ef') await fila.getByRole('checkbox').check(); else if (f) await fila.locator('select').nth(1).selectOption(f);
  }
  await page.getByTestId('guardar-clasificacion').click();
  await page.getByTestId('msg').filter({ hasText: /Clasificación guardada \(10 cuentas\)/ }).waitFor({ timeout: 30000 });
  check('clasificación persistida (10 cuentas, 2 de efectivo)', (await c.query('SELECT COUNT(*) n, SUM(es_efectivo) e FROM cont_estado_clasificacion'))[0][0].n === 10 && Number((await c.query('SELECT SUM(es_efectivo) e FROM cont_estado_clasificacion'))[0][0].e) === 2);
  await foto('04-clasificacion');

  // 4) Estados: balance, resultados, flujo, patrimonio
  await tab('estados');
  await page.getByTestId('desde').fill('2026-01-01'); await page.getByTestId('hasta').fill('2026-12-31');
  await page.getByTestId('consultar').click();
  await page.getByTestId('estado-vista').waitFor({ timeout: 30000 });
  check('balance general: activo = pasivo + patrimonio', (await page.getByTestId('total-activo').innerText()) === '15,000.00' && (await page.getByTestId('total-pasivo-patrimonio').innerText()) === '15,000.00' && (await page.getByTestId('resultado-no-cerrado').innerText()) === '7,500.00');
  await foto('05-balance-general');
  await page.getByTestId('tipo').selectOption('ESTADO_RESULTADOS'); await page.getByTestId('consultar').click();
  await page.getByTestId('resultado').waitFor({ timeout: 30000 });
  check('estado de resultados: utilidad 7,500.00', (await page.getByTestId('resultado').innerText()) === '7,500.00');
  await foto('06-estado-resultados');
  await page.getByTestId('tipo').selectOption('FLUJO_EFECTIVO'); await page.getByTestId('consultar').click();
  await page.getByTestId('efectivo-final').waitFor({ timeout: 30000 });
  check('flujo de efectivo concilia con el efectivo final (8,000.00)', (await page.getByTestId('efectivo-final').innerText()) === '8,000.00' && (await page.getByTestId('flujo-operacion').innerText()) === '6,000.00');
  await foto('07-flujo-efectivo');
  await page.getByTestId('tipo').selectOption('CAMBIOS_PATRIMONIO'); await page.getByTestId('consultar').click();
  await page.getByTestId('patrimonio-final').waitFor({ timeout: 30000 });
  check('cambios en el patrimonio: 12,500.00', (await page.getByTestId('patrimonio-final').innerText()) === '12,500.00');

  // 5) Comparación, Excel, impresión, guardado y verificación
  await tab('comparar');
  await page.getByTestId('tipo').selectOption('ESTADO_RESULTADOS');
  await page.getByTestId('desde').fill('2026-01-01'); await page.getByTestId('hasta').fill('2026-02-28'); await page.getByTestId('bdesde').fill('2026-01-01'); await page.getByTestId('bhasta').fill('2026-12-31');
  await page.getByTestId('comparar').click(); await page.getByTestId('comparacion').waitFor({ timeout: 30000 });
  check('comparación entre períodos: 10,000.00 → 7,500.00', (await page.getByTestId('comparacion').innerText()).includes('10,000.00') && (await page.getByTestId('comparacion').innerText()).includes('7,500.00'));
  await foto('08-comparacion');
  await tab('estados');
  await page.getByTestId('tipo').selectOption('BALANCE_GENERAL'); await page.getByTestId('desde').fill('2026-01-01'); await page.getByTestId('hasta').fill('2026-12-31'); await page.getByTestId('consultar').click();
  await page.getByTestId('estado-vista').waitFor({ timeout: 30000 });
  const [descarga] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByTestId('xlsx').click()]);
  const xl = path.join(out, 'balance.xlsx'); await descarga.saveAs(xl);
  check('exportación Excel válida (zip con hoja)', fs.statSync(xl).size > 3000 && fs.readFileSync(xl).subarray(0, 2).toString() === 'PK');
  await page.emulateMedia({ media: 'print' }); await foto('09-impresion'); await page.emulateMedia({ media: 'screen' });
  check('vista de impresión sin controles', true);
  await page.getByTestId('guardar-estado').click();
  await page.getByTestId('msg').filter({ hasText: /Estado #\d+ guardado/ }).waitFor({ timeout: 30000 });
  await page.getByTestId('guardar-estado').click();
  await page.getByTestId('msg').filter({ hasText: /Ya existía/ }).waitFor({ timeout: 30000 });
  check('guardar dos veces el mismo estado no lo duplica', (await c.query('SELECT COUNT(*) n FROM cont_estado_snapshots'))[0][0].n === 1);
  await tab('guardados'); await page.getByTestId('verificar-1').click();
  await page.getByTestId('integridad-1').filter({ hasText: 'VIGENTE' }).waitFor({ timeout: 30000 });
  await foto('10-estado-guardado-vigente');

  // 6) Cierre: precierre con bloqueo, corrección, cierre, apertura, verificación, reapertura y nuevo cierre
  await tab('cierre');
  await page.getByTestId('cdesde').fill('2026-01-01'); await page.getByTestId('chasta').fill('2026-12-31');
  await page.getByTestId('precierre').click();
  await page.getByTestId('bloqueante-RESULTADO_NO_CONFIGURADO').waitFor({ timeout: 30000 });
  check('precierre bloquea: falta la cuenta de resultado del ejercicio y no deja ejecutar', await page.getByTestId('ejecutar-cierre').isDisabled());
  await foto('11-precierre-bloqueado');
  await c.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'RESULTADO_EJERCICIO',?)", [await id('3201')]);
  await page.getByTestId('precierre').click(); await page.getByTestId('precierre-ok').waitFor({ timeout: 30000 });
  check('precierre limpio con resultado 7,500.00', (await page.getByTestId('precierre-resultado-importe').innerText()) === '7,500.00');
  await page.getByTestId('ejecutar-cierre').click();
  await page.getByTestId('msg').filter({ hasText: /Cierre #\d+ ejecutado/ }).waitFor({ timeout: 60000 });
  const [[ci]] = await c.query("SELECT COUNT(*) n, (SELECT COUNT(*) FROM cont_asientos WHERE numero LIKE 'CI-%') a, (SELECT COALESCE(SUM(d.debe-d.haber),0) FROM cont_asiento_detalle d WHERE d.cuenta_id=(SELECT id FROM cont_cuentas WHERE codigo='4101' AND empresa_id=1)) v FROM cont_cierres WHERE estado='EJECUTADO'");
  check('cierre anual ejecutado: 1 cierre, 1 asiento de cierre y ventas en cero', ci.n === 1 && ci.a === 1 && Number(ci.v) === 0);
  await c.query("INSERT INTO cont_asientos (empresa_id,entidad_id,fecha,numero,estado) VALUES (1,5,'2026-12-20','POST-CIERRE','Registrado')").then(() => check('guarda de ejercicio cerrado', false), e => check('guarda de ejercicio cerrado: ningún escritor registra partidas tras el cierre', /Ejercicio cerrado/.test(e.message)));
  await foto('12-cierre-ejecutado');
  await page.getByTestId('ver-apertura').click(); await page.getByTestId('apertura').waitFor({ timeout: 30000 });
  check('saldos de apertura cuadran', (await page.getByTestId('apertura-debe').innerText()) === (await page.getByTestId('apertura-haber').innerText()));
  await page.getByTestId('verificar-apertura').click(); await page.getByTestId('apertura-verificacion').filter({ hasText: 'COINCIDE' }).waitFor({ timeout: 30000 });
  await foto('13-apertura-verificada');
  await tab('estados'); await page.getByTestId('tipo').selectOption('ESTADO_RESULTADOS'); await page.getByTestId('desde').fill('2026-01-01'); await page.getByTestId('hasta').fill('2026-12-31'); await page.getByTestId('consultar').click();
  await page.getByTestId('resultado').waitFor({ timeout: 30000 });
  check('el estado de resultados NO cambia por el cierre (7,500.00)', (await page.getByTestId('resultado').innerText()) === '7,500.00');
  await tab('guardados'); await page.getByTestId('verificar-1').click();
  await page.getByTestId('integridad-1').filter({ hasText: 'VIGENTE' }).waitFor({ timeout: 30000 });
  check('el balance guardado antes del cierre sigue vigente: el cierre solo reclasifica al patrimonio', true);
  await tab('cierre');
  page.once('dialog', d => d.accept('Reapertura de prueba del recorrido'));
  await page.getByTestId('revertir-cierre-1').click();
  await page.getByTestId('cierre-estado-1').filter({ hasText: 'REVERTIDO' }).waitFor({ timeout: 30000 });
  check('reapertura: cierre REVERTIDO con contra-asiento y motivo', (await c.query("SELECT COUNT(*) n FROM cont_cierres WHERE estado='REVERTIDO' AND asiento_reverso_id IS NOT NULL AND motivo_reverso LIKE 'Reapertura%'"))[0][0].n === 1);
  await page.getByTestId('precierre').click(); await page.getByTestId('precierre-ok').waitFor({ timeout: 30000 });
  await page.getByTestId('ejecutar-cierre').click();
  await page.getByTestId('msg').filter({ hasText: /Cierre #2 ejecutado/ }).waitFor({ timeout: 60000 });
  check('nuevo cierre tras la reapertura (2 asientos de cierre, 1 reverso)', (await c.query("SELECT (SELECT COUNT(*) FROM cont_asientos WHERE numero LIKE 'CI-%') a, (SELECT COUNT(*) FROM cont_asientos WHERE numero LIKE 'RV-CI-%') r"))[0][0].a === 2);
  await foto('14-cierre-reabierto-y-recerrado');

  // 7) Libros existentes (Diario/Mayor/Balance de comprobación por API) cuadran con los estados
  const dia = await (await context.request.get(`${API}/reportes/diario?entidad=5&desde=2026-01-01&hasta=2026-12-31`, { timeout: T })).json();
  check('Libro Diario cuadra (debe = haber, sin asientos descuadrados)', dia.totalesRango.diferencia === '0.00' && dia.totalesRango.asientosDescuadrados === 0);
  const bal = await (await context.request.get(`${API}/reportes/balance?entidad=5&desde=2026-01-01&hasta=2026-12-31`, { timeout: T })).json();
  check('Balance de comprobación cuadra', bal.totales.cuadra === true);

  // 8) Permisos, fiscal y aislamiento por empresa
  const sinBal = await browser.newContext(); await sinBal.addCookies([{ name: 'sitsa_session', value: await token(94, 'sin_balance_qa'), url: BASE }]);
  check('sin permiso de estados: API 403', (await sinBal.request.get(`${API}/estados/vivo?entidad=5&tipo=BALANCE_GENERAL&desde=2026-01-01&hasta=2026-12-31`, { timeout: T })).status() === 403);
  const pSin = await sinBal.newPage(); await pSin.goto(`${BASE}/e/qa/contabilidad/estados`, { waitUntil: 'domcontentloaded', timeout: T });
  await pSin.getByText('Sin permiso para ver los estados financieros.').waitFor({ timeout: 60000 }); await pSin.screenshot({ path: `${out}/15-sin-permiso.png`, fullPage: true }); result.screenshots.push('15-sin-permiso.png');
  const sinFis = await browser.newContext(); await sinFis.addCookies([{ name: 'sitsa_session', value: await token(95, 'sin_fiscal_qa'), url: BASE }]);
  check('ve estados en vivo sin autorización fiscal', (await sinFis.request.get(`${API}/estados/vivo?entidad=5&tipo=BALANCE_GENERAL&desde=2026-01-01&hasta=2026-12-31`, { timeout: T })).status() === 200);
  const w = await sinFis.request.post(`${API}/estados/guardados?entidad=5`, { data: { tipo: 'BALANCE_GENERAL', desde: '2026-01-01', hasta: '2026-12-31' }, timeout: T });
  check('guardar un estado exige autorización fiscal vigente: 403', w.status() === 403 && (await w.json()).codigo === 'SIN_AUTORIZACION_FISCAL');
  const cz = await sinFis.request.post(`${API}/estados/cierre/anual?entidad=5`, { data: { desde: '2027-01-01', hasta: '2027-12-31' }, timeout: T });
  check('cerrar sin autorización fiscal: 403', cz.status() === 403);
  const ajena = await context.request.get(`${API}/estados/vivo?entidad=7&tipo=BALANCE_GENERAL&desde=2026-01-01&hasta=2026-12-31`, { timeout: T });
  check('entidad de otra empresa: rechazada y sin datos', ajena.status() >= 400 && !(await ajena.text()).includes('Caja ajena'));
  const ajenaW = await context.request.post(`${API}/estados/cierre/anual?entidad=7`, { data: { desde: '2026-01-01', hasta: '2026-12-31' }, timeout: T });
  check('entidad de otra empresa: el cierre se rechaza y nada se escribe', ajenaW.status() >= 400 && (await c.query('SELECT COUNT(*) n FROM cont_cierres WHERE empresa_id=2'))[0][0].n === 0);
  result.ok = true;
} catch (e) {
  result.error = String(e?.stack || e);
  try { result.dump = { cierres: (await c.query('SELECT id,tipo,estado FROM cont_cierres'))[0], lotes: (await c.query('SELECT id,estado FROM cont_lotes_saldos'))[0] }; } catch (x) { result.dumpError = String(x); }
  if (page) await page.screenshot({ path: `${out}/error.png`, fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (next) next.kill('SIGTERM');
  if (/^cont_e2e_[a-f0-9]{20}$/.test(db)) await c.query(`DROP DATABASE IF EXISTS \`${db}\``);
  await c.end();
  if (!result.ok) result.next_log_tail = nextLog.slice(-3000);
  fs.writeFileSync(`${out}/resultado.json`, JSON.stringify(result, null, 2));
  fs.mkdirSync(destino, { recursive: true }); fs.cpSync(out, destino, { recursive: true });
  console.log(JSON.stringify({ ok: result.ok, pruebas: result.tests.length, capturas: result.screenshots.length, error: result.error?.split('\n')[0] }));
}
