// MIL-ACEL-09 — Recorrido de navegador de los módulos de laboratorio de Contabilidad: centros de costo, multimoneda, reportes fiscales y herramientas de migración.
// Solo bases DESECHABLES, datos SINTÉTICOS. Sin homologación con Milenium ni con ASISTE LIBROS.
// Local:  TES_E2E_WEBPACK=SI TES_E2E=SI TES_DB_PORT=3410 PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright/index.mjs node scripts/ci/integracion/contabilidad-laboratorio-navegador.mjs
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
const destino = process.env.TES_E2E_OUT || 'artifacts/contabilidad-laboratorio-navegador';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-e2e-'));
const PORT = process.env.TES_E2E_PORT || '3163', BASE = `http://127.0.0.1:${PORT}`;
const db = `lab_e2e_${crypto.randomBytes(10).toString('hex')}`, secret = crypto.randomBytes(32).toString('hex');
const c = await mysql.createConnection({ ...conf, user: 'root', password: '', multipleStatements: true });
const result = { ok: false, version: null, tests: [], screenshots: [] };
let next, browser, page, nextLog = '';
const check = (n, cond) => { assert.ok(cond, n); result.tests.push(n); };
const foto = async n => { await page.screenshot({ path: `${out}/${n}.png`, fullPage: true }); result.screenshots.push(`${n}.png`); };
const sqlf = n => fs.readFileSync(`sql/${n}`, 'utf8');
const T = 120000, API = `${BASE}/api/empresas/qa/contabilidad`, W = 30000;
const hoy = new Date().toISOString().slice(0, 10);
const n1 = async sql => (await c.query(sql))[0][0].n;
const alerta = async (re, limite = W) => { await page.locator('p[role="alert"]').filter({ hasText: re }).first().waitFor({ timeout: limite }); };
const estado = async re => { await page.getByRole('status').filter({ hasText: re }).first().waitFor({ timeout: W }); };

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
    INSERT INTO usuarios VALUES(93,'lab_qa','Contador sintetico','Contabilidad',1,0),(94,'solo_lectura_qa','Solo consulta','Contabilidad',1,0),(95,'sin_fiscal_qa','Sin autorizacion fiscal','Contabilidad',1,0),(96,'gestiona_qa','Gestiona sin aprobar','Contabilidad',1,0),(99,'otorga_qa','Quien otorga','Contabilidad',1,0);
    CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;INSERT INTO usuario_empresa VALUES(93,1),(94,1),(95,1),(96,1),(99,1);
    CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
    INSERT INTO usuario_modulo VALUES(93,NULL,'contabilidad',1,1,1,0),(94,NULL,'contabilidad',1,0,0,0),(95,NULL,'contabilidad',1,1,1,0),(96,NULL,'contabilidad',1,1,1,0);
    CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
    CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT,creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;
  `);
  for (const t of ['cont_entidades', 'cont_cuentas', 'cont_asientos', 'cont_asiento_detalle', 'cont_cxc', 'cont_cxp', 'cont_cuentas_rol', 'cont_eventos']) await c.query(tabla(t));
  await c.query(`
    INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (5,1,'E5','Entidad sintetica',1),(7,2,'E7','Entidad ajena',1);
    INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,5,'1201','Clientes','Activo'),(1,5,'1101','Caja','Activo'),(1,5,'4101','Ventas','Ingreso'),(1,5,'4201','Ganancia cambiaria','Ingreso'),(1,5,'5101','Gastos','Gasto'),(1,5,'5201','Perdida cambiaria','Gasto'),(2,7,'1101','Caja ajena','Activo');
    CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
    CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;
    INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,5,'2020-01-01','2020-12-31','CERRADO'),(1,5,'2026-01-01','2027-12-31','ABIERTO');
    INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,5,'ACTIVO',NOW());
    CREATE TABLE cont_cuentas_bancarias (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, banco VARCHAR(120) NOT NULL, alias VARCHAR(120) NOT NULL, referencia VARCHAR(60) NULL DEFAULT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', activa TINYINT(1) NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_cont_cuenta_bancaria (empresa_id, entidad_id, cuenta_id), UNIQUE KEY uq_cont_cb_ambito (empresa_id, entidad_id, id), CONSTRAINT fk_cont_cb_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT, CONSTRAINT fk_cont_cb_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT) ENGINE=InnoDB;`);
  await c.query("CREATE TABLE centros_costo (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL, activo TINYINT(1) NOT NULL DEFAULT 1) ENGINE=InnoDB");
  for (const f of ['migrate-2026-12-fiscal-fuente-preparada.sql', 'migrate-2026-12-fiscal-version-asignacion.sql', 'migrate-2026-12-fiscal-permisos-b1.sql', 'lab-2026-12-motor-contable-migrate.sql', 'lab-2026-12-roles-unificados-migrate.sql', 'lab-2026-12-estados-cierre-migrate.sql', 'lab-2026-12-cierre-guarda-migrate.sql', 'lab-2026-12-motor-marca-laboratorio.sql', 'lab-2026-12-centros-costo-migrate.sql', 'lab-2026-12-monedas-migrate.sql', 'lab-2026-12-migracion-migrate.sql']) await c.query(sqlf(f));
  await c.query('INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,93,1,99,1,1,1),(1,5,94,1,99,1,0,0),(1,5,96,1,99,1,1,0)');
  const id = async cod => (await c.query('SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=5 AND codigo=?', [cod]))[0][0].id;
  for (const [cod, g] of [['4101', 'INGRESO'], ['5101', 'GASTO'], ['1201', 'ACTIVO'], ['1101', 'ACTIVO'], ['4201', 'INGRESO'], ['5201', 'GASTO']]) await c.query('INSERT INTO cont_estado_clasificacion (empresa_id,entidad_id,cuenta_id,grupo,seccion) VALUES (1,5,?,?,?)', [await id(cod), g, 'Operación']);
  const asiento = async (num, fecha, ls) => { const [r] = await c.query("INSERT INTO cont_asientos (empresa_id,entidad_id,fecha,numero,estado,creado_por) VALUES (1,5,?,?,'Registrado','semilla')", [fecha, num]); for (const [cod, d, h] of ls) await c.query('INSERT INTO cont_asiento_detalle (empresa_id,entidad_id,asiento_id,cuenta_id,debe,haber) VALUES (1,5,?,?,?,?)', [r.insertId, await id(cod), d, h]); };
  await asiento('SEM-1', hoy, [['1201', '1000.00', '0'], ['4101', '0', '1000.00']]);
  await asiento('SEM-2', hoy, [['5101', '400.00', '0'], ['1201', '0', '400.00']]);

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
  await context.addCookies([{ name: 'sitsa_session', value: await token(93, 'lab_qa'), url: BASE }]);
  page = await context.newPage();

  // 0) Calentamiento: el servidor de desarrollo compila cada ruta en su primer uso. Peticiones sin efecto (cuerpos inválidos → 4xx).
  for (const u of ['centros-costo/centros?entidad=5', 'centros-costo/distribuciones?entidad=5', 'centros-costo/lineas?entidad=5&desde=2026-01-01&hasta=2026-01-02', 'centros-costo/reporte?entidad=5&desde=2026-01-01&hasta=2026-01-02',
    'monedas/catalogo?entidad=5', 'monedas/tasas?entidad=5', 'monedas/conversiones?entidad=5', 'monedas/diferencia-cambio?entidad=5', 'monedas/historial?entidad=5', 'monedas/reporte?entidad=5&desde=2026-01-01&hasta=2026-01-02', 'monedas/consulta?entidad=5&origen=USD&destino=GTQ&fecha=2026-01-01', 'bancos']) await context.request.get(`${API}/${u}`, { timeout: T });
  for (const u of ['centros-costo/centros?entidad=5', 'centros-costo/distribuciones?entidad=5', 'monedas/catalogo?entidad=5', 'monedas/tasas?entidad=5', 'monedas/conversiones?entidad=5']) await context.request.post(`${API}/${u}`, { data: {}, timeout: T });
  for (const [u, d] of [['centros-costo/lineas/1?entidad=5', {}], ['centros-costo/centros/1?entidad=5', {}], ['centros-costo/distribuciones/1/activa?entidad=5', {}], ['monedas/configuracion?entidad=5', {}], ['monedas/diferencia-cambio?entidad=5', {}]]) await context.request.put(`${API}/${u}`, { data: d, timeout: T });
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.goto(`${BASE}/e/qa/contabilidad/centros-costo`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.goto(`${BASE}/e/qa/contabilidad/monedas`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  check('calentamiento sin efectos', (await n1('SELECT (SELECT COUNT(*) FROM cont_centros_costo)+(SELECT COUNT(*) FROM cont_monedas)+(SELECT COUNT(*) FROM cont_tipos_cambio)+(SELECT COUNT(*) FROM cont_moneda_historial) n')) === 0);

  // ───────────── Centros de costo ─────────────
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Centros de costo/ }).click();
  await page.getByRole('heading', { name: 'Centros de costo' }).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Catálogo' }).waitFor({ timeout: 60000 });
  check('enlace desde Contabilidad; entidad única seleccionada automáticamente; advertencia de laboratorio', (await page.getByLabel('Entidad fiscal').inputValue()) === '5' && (await page.getByText(/no son una política empresarial aprobada/).count()) === 1);
  await page.getByText('Sin centros de costo.').waitFor({ timeout: W });
  await foto('01-centros-vacio');
  const crear = async (cod, nom, padre) => { await page.getByLabel('Código', { exact: true }).fill(cod); await page.getByLabel('Nombre', { exact: true }).fill(nom); if (padre) await page.getByLabel('Centro padre').selectOption({ label: padre }); await page.getByRole('button', { name: 'Crear centro' }).click(); };
  await crear('VENTAS', 'Ventas', null);
  await estado(/Centro VENTAS creado/); await page.getByRole('cell', { name: 'VENTAS', exact: true }).waitFor();
  await crear('NORTE', 'Zona norte', 'VENTAS — Ventas');
  await estado(/Centro NORTE creado/);
  check('jerarquía creada: raíz y nivel 2 persistidos', (await n1("SELECT COUNT(*) n FROM cont_centros_costo WHERE empresa_id=1 AND entidad_id=5 AND ((codigo='VENTAS' AND nivel=1) OR (codigo='NORTE' AND nivel=2))")) === 2);
  await crear('norte', 'Duplicado', null);
  await alerta(/./);
  check('código duplicado rechazado y visible', (await n1('SELECT COUNT(*) n FROM cont_centros_costo')) === 2);
  await foto('02-centros-catalogo');
  await page.getByRole('button', { name: 'Desactivar NORTE' }).click();
  await estado(/NORTE desactivado/); await page.getByRole('button', { name: 'Activar NORTE' }).click(); await estado(/NORTE activado/);

  await page.getByRole('tab', { name: 'Distribuciones' }).click();
  await page.getByText('Sin distribuciones.').waitFor({ timeout: W });
  await page.getByLabel('Código de distribución').fill('DIST1'); await page.getByLabel('Nombre de distribución').fill('Reparto de prueba');
  await page.getByLabel('Centro 1').selectOption({ label: 'NORTE — Zona norte' }); await page.getByLabel('Porcentaje 1').fill('60');
  await page.getByLabel('Centro 2').selectOption({ label: 'VENTAS — Ventas' }); await page.getByLabel('Porcentaje 2').fill('30');
  check('la suma de porcentajes se muestra y bloquea el envío mientras no sea 100', (await page.getByRole('status', { name: 'Suma de porcentajes' }).innerText()).includes('debe ser 100') && await page.getByRole('button', { name: 'Definir distribución' }).isDisabled());
  await page.getByLabel('Porcentaje 2').fill('40');
  await page.getByRole('button', { name: 'Definir distribución' }).click();
  await estado(/Distribución DIST1 definida/);
  check('distribución persistida con líneas exactas', (await n1('SELECT COUNT(*) n FROM cont_cc_distribucion_lineas')) === 2);
  await foto('03-distribuciones');

  await page.getByRole('tab', { name: 'Asignación' }).click();
  await page.getByRole('button', { name: 'Buscar líneas' }).click();
  await page.getByRole('cell', { name: 'SEM-1', exact: true }).waitFor({ timeout: W });
  await page.getByLabel('Destino de SEM-1').selectOption({ label: 'Distribución DIST1' });
  await page.getByRole('button', { name: 'Asignar SEM-1' }).click();
  await estado(/Línea SEM-1 asignada/);
  await page.getByLabel('Destino de SEM-2').selectOption({ label: '100 % a NORTE' });
  await page.getByRole('button', { name: 'Asignar SEM-2' }).click();
  await estado(/Línea SEM-2 asignada/);
  check('asignación exacta por distribución (600/400) y total a un centro (400)', (await n1("SELECT COUNT(*) n FROM cont_cc_asignaciones WHERE monto IN (600.00, 400.00)")) === 3);
  await foto('04-asignacion');

  await page.getByRole('tab', { name: 'Reporte' }).click();
  await page.getByRole('button', { name: 'Generar reporte' }).click();
  await estado(/Conciliado con el Estado de Resultados/);
  check('reporte por centro concilia con el Estado de Resultados', (await page.getByRole('status').filter({ hasText: /Conciliado/ }).innerText()).includes('600.00'));
  const href = await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href');
  const csvR = await context.request.get(`${BASE}${href}`, { timeout: T });
  check('exportación CSV con cabecera de laboratorio y centros', csvR.status() === 200 && (csvR.headers()['content-type'] ?? '').includes('text/csv') && (await csvR.text()).includes('NORTE'));
  check('impresión disponible (botón) y controles ocultos al imprimir', (await page.getByRole('button', { name: 'Imprimir' }).count()) === 1 && (await page.locator('.print\\:hidden').count()) > 0);
  await foto('05-reporte-centros');

  // Permisos: solo lectura → no escribe; sin autorización fiscal → no lee ni escribe; ámbito ajeno
  const ctx94 = await browser.newContext({ viewport: { width: 1200, height: 900 } }); await ctx94.addCookies([{ name: 'sitsa_session', value: await token(94, 'solo_lectura_qa'), url: BASE }]);
  const ctx95 = await browser.newContext({ viewport: { width: 1200, height: 900 } }); await ctx95.addCookies([{ name: 'sitsa_session', value: await token(95, 'sin_fiscal_qa'), url: BASE }]);
  const antes = await n1('SELECT COUNT(*) n FROM cont_centros_costo');
  check('usuario de solo consulta: lee, pero la escritura se rechaza (403) sin cambiar datos', (await ctx94.request.get(`${API}/centros-costo/centros?entidad=5`)).status() === 200 && (await ctx94.request.post(`${API}/centros-costo/centros?entidad=5`, { data: { codigo: 'X', nombre: 'x' } })).status() === 403 && (await n1('SELECT COUNT(*) n FROM cont_centros_costo')) === antes);
  check('usuario sin autorización fiscal B1: 403 en lectura y escritura', (await ctx95.request.get(`${API}/centros-costo/centros?entidad=5`)).status() === 403 && (await ctx95.request.post(`${API}/centros-costo/centros?entidad=5`, { data: { codigo: 'Y', nombre: 'y' } })).status() === 403);
  check('la entidad de otra empresa no es alcanzable', [403, 404].includes((await context.request.get(`${API}/centros-costo/centros?entidad=7`)).status()));
  const p95 = await ctx95.newPage(); await p95.goto(`${BASE}/e/qa/contabilidad/centros-costo`, { waitUntil: 'domcontentloaded', timeout: T });
  await p95.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 }); await p95.getByRole('tab', { name: 'Reporte' }).click(); await p95.getByRole('button', { name: 'Generar reporte' }).click();
  await p95.locator('p[role="alert"]').first().waitFor({ timeout: W });
  await p95.screenshot({ path: `${out}/06-centros-sin-autorizacion.png`, fullPage: true }); result.screenshots.push('06-centros-sin-autorizacion.png');
  check('la pantalla muestra el rechazo fiscal al usuario sin autorización', (await p95.locator('p[role="alert"]').first().innerText()).length > 0);

  // ───────────── Multimoneda ─────────────
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Multimoneda/ }).click();
  await page.getByRole('heading', { name: 'Multimoneda' }).waitFor({ timeout: 60000 });
  await page.getByText('Sin monedas definidas.').waitFor({ timeout: W });
  check('advertencia: no se inventan tasas ni se convierten obligaciones automáticamente', (await page.getByText(/no se inventan tasas/).count()) === 1);
  const moneda = async (cod, nom) => { await page.getByLabel('Código ISO').fill(cod); await page.getByLabel('Nombre de la moneda').fill(nom); await page.getByLabel('Decimales').fill('2'); await page.getByRole('button', { name: 'Guardar moneda' }).click(); await estado(new RegExp(`Moneda ${cod.toUpperCase()} guardada`)); };
  await moneda('GTQ', 'Quetzal'); await moneda('usd', 'Dólar');
  await page.getByLabel('Moneda funcional').selectOption('GTQ'); await page.getByLabel('Moneda operativa').selectOption('GTQ');
  await page.getByRole('button', { name: 'Guardar configuración' }).click(); await estado(/Configuración de moneda guardada/);
  await page.getByText(/Moneda funcional: GTQ/).waitFor({ timeout: W });
  check('catálogo y moneda funcional persistidos', (await n1('SELECT COUNT(*) n FROM cont_monedas')) === 2);
  await foto('07-monedas-catalogo');

  await page.getByRole('tab', { name: 'Tipos de cambio' }).click();
  await page.getByText('Sin tipos de cambio registrados.').waitFor({ timeout: W });
  const tasa = async (t, fuente) => { await page.getByLabel('Moneda origen').selectOption('USD'); await page.getByLabel('Moneda destino').selectOption('GTQ'); await page.getByLabel('Fecha de vigencia').fill('2026-12-10'); await page.getByLabel('Tasa', { exact: true }).fill(t); await page.getByLabel('Tipo de fuente').selectOption('SINTETICO'); await page.getByLabel('Fuente (obligatoria)').fill(fuente); await page.getByRole('button', { name: 'Registrar tipo de cambio' }).click(); };
  await tasa('7.7000', 'Fuente sintética de laboratorio'); await estado(/versión 1/);
  await tasa('7.7500', 'Corrección sintética'); await estado(/versión 2/);
  check('cada cambio de tasa crea una versión nueva (inmutables) y solo la última es vigente', (await n1('SELECT COUNT(*) n FROM cont_tipos_cambio')) === 2 && (await page.getByRole('row').filter({ hasText: '7.7500' }).innerText()).includes('Sí'));
  await foto('08-tasas');
  const csvT = await context.request.get(`${BASE}${await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')}`);
  check('exportación CSV de tasas con su procedencia', csvT.status() === 200 && (await csvT.text()).includes('Corrección sintética'));

  await page.getByRole('tab', { name: 'Conversión' }).click();
  await page.getByLabel('Monto a convertir').fill('100.00'); await page.getByLabel('Moneda de origen').selectOption('USD'); await page.getByLabel('Moneda de destino').selectOption('GTQ'); await page.getByLabel('Fecha de la tasa').fill('2026-12-10');
  await page.getByRole('button', { name: 'Consultar tasa' }).click(); await estado(/Tasa aplicable: 7\.75/);
  await page.getByRole('button', { name: 'Registrar conversión' }).click();
  await estado(/Equivalente: 775\.00/);
  check('conversión exacta y trazable (original, equivalente, tasa y versión guardados)', (await n1("SELECT COUNT(*) n FROM cont_conversiones WHERE monto_original=100 AND monto_equivalente=775")) === 1);
  await page.getByLabel('Fecha de la tasa').fill('2026-12-11');
  await page.getByRole('button', { name: 'Registrar conversión' }).click(); await alerta(/./);
  check('sin tasa para la fecha (política EXACTA) no se inventa ni se interpola', (await n1('SELECT COUNT(*) n FROM cont_conversiones')) === 1);
  await foto('09-conversion');

  await page.getByRole('tab', { name: 'Diferencia cambiaria' }).click();
  await page.getByText(/Sin regla de diferencia cambiaria/).waitFor({ timeout: W });
  await page.getByLabel('Monto en moneda extranjera').fill('100'); await page.getByLabel('Moneda del documento').selectOption('USD');
  await page.getByRole('button', { name: /Calcular diferencia/ }).click(); await alerta(/./);
  check('sin regla definida el cálculo se rechaza (no hay política implícita)', true);
  await page.getByLabel('ID de cuenta de ganancia').fill(String(await id('4201'))); await page.getByLabel('ID de cuenta de pérdida').fill(String(await id('5201')));
  await page.getByRole('button', { name: 'Guardar regla' }).click(); await estado(/Regla de diferencia cambiaria guardada/);
  await page.getByText(/Regla activa: ganancia 4201/).waitFor({ timeout: W });
  await foto('10-diferencia-cambiaria');

  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('cell', { name: 'NUEVA_VERSION' }).waitFor({ timeout: W });
  check('historial de modificaciones con quién y qué cambió', (await page.getByRole('row').count()) >= 8 && (await n1('SELECT COUNT(*) n FROM cont_moneda_historial WHERE usuario_id=93')) === 7);
  await foto('11-historial');
  await page.getByRole('tab', { name: 'Reporte' }).click();
  await page.getByLabel('Desde').fill(hoy); await page.getByLabel('Hasta').fill(hoy);
  await page.getByRole('button', { name: 'Generar reporte' }).click();
  await page.getByRole('cell', { name: 'USD→GTQ' }).waitFor({ timeout: W });
  check('reporte monetario con totales exactos', (await page.getByRole('row').filter({ hasText: 'USD→GTQ' }).innerText()).includes('775.0000'));
  const csvM = await context.request.get(`${BASE}${await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')}`);
  check('exportación CSV del reporte monetario', csvM.status() === 200 && (await csvM.text()).includes('USD,GTQ'));
  await foto('12-reporte-monetario');
  check('sin autorización fiscal: monedas rechazadas (403)', (await ctx95.request.get(`${API}/monedas/catalogo?entidad=5`)).status() === 403 && (await ctx94.request.post(`${API}/monedas/catalogo?entidad=5`, { data: { codigo: 'EUR', nombre: 'Euro' } })).status() === 403);

  // @@EXTENSIONES@@
  result.ok = true;
} catch (e) {
  result.error = String(e?.stack || e);
  if (page) await page.screenshot({ path: `${out}/error.png`, fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (next) next.kill('SIGTERM');
  if (/^lab_e2e_[a-f0-9]{20}$/.test(db)) await c.query(`DROP DATABASE IF EXISTS \`${db}\``);
  await c.end();
  if (!result.ok) result.next_log_tail = nextLog.slice(-3000);
  fs.writeFileSync(`${out}/resultado.json`, JSON.stringify(result, null, 2));
  fs.mkdirSync(destino, { recursive: true }); fs.cpSync(out, destino, { recursive: true });
  console.log(JSON.stringify({ ok: result.ok, pruebas: result.tests.length, capturas: result.screenshots.length, error: result.error?.split('\n')[0] }));
}
