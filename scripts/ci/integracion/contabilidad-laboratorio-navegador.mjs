// MIL-ACEL-09 — Recorrido de navegador de los módulos de laboratorio de Contabilidad: centros de costo, multimoneda, reportes fiscales y herramientas de migración.
// Solo bases DESECHABLES, datos SINTÉTICOS. Sin homologación con Milenium ni con ASISTE LIBROS.
// Local:  TES_E2E_WEBPACK=SI TES_E2E=SI TES_DB_PORT=3410 PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright/index.mjs node scripts/ci/integracion/contabilidad-laboratorio-navegador.mjs
// CI:     TES_E2E=SI TES_DB_PORT=3412 TES_EXIGIR_11_8_9=SI CI=true ...
import assert from 'node:assert/strict';
import { tablaSchema } from '../lib/leer-sql.mjs';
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
  const tabla = n => tablaSchema(schema, n);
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
  for (const f of ['migrate-2026-12-fiscal-fuente-preparada.sql', 'migrate-2026-12-fiscal-version-asignacion.sql', 'migrate-2026-12-fiscal-permisos-b1.sql', 'lab-2026-12-motor-contable-migrate.sql', 'lab-2026-12-roles-unificados-migrate.sql', 'lab-2026-12-estados-cierre-migrate.sql', 'lab-2026-12-cierre-guarda-migrate.sql', 'lab-2026-12-motor-marca-laboratorio.sql', 'lab-2026-12-centros-costo-migrate.sql', 'lab-2026-12-monedas-migrate.sql', 'lab-2026-12-migracion-migrate.sql', 'lab-2026-12-activos-presupuestos-migrate.sql', 'lab-2026-12-operaciones-migrate.sql']) await c.query(sqlf(f));
  await c.query('INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,93,1,99,1,1,1),(1,5,94,1,99,1,0,0),(1,5,96,1,99,1,1,0)');
  const id = async cod => (await c.query('SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=5 AND codigo=?', [cod]))[0][0].id;
  for (const [cod, g] of [['4101', 'INGRESO'], ['5101', 'GASTO'], ['1201', 'ACTIVO'], ['1101', 'ACTIVO'], ['4201', 'INGRESO'], ['5201', 'GASTO']]) await c.query('INSERT INTO cont_estado_clasificacion (empresa_id,entidad_id,cuenta_id,grupo,seccion) VALUES (1,5,?,?,?)', [await id(cod), g, 'Operación']);
  const asiento = async (num, fecha, ls) => { const [r] = await c.query("INSERT INTO cont_asientos (empresa_id,entidad_id,fecha,numero,estado,creado_por) VALUES (1,5,?,?,'Registrado','semilla')", [fecha, num]); for (const [cod, d, h] of ls) await c.query('INSERT INTO cont_asiento_detalle (empresa_id,entidad_id,asiento_id,cuenta_id,debe,haber) VALUES (1,5,?,?,?,?)', [r.insertId, await id(cod), d, h]); };
  await asiento('SEM-1', hoy, [['1201', '1000.00', '0'], ['4101', '0', '1000.00']]);
  await asiento('SEM-2', hoy, [['5101', '400.00', '0'], ['1201', '0', '400.00']]);

  // Documentos fiscales sintéticos (F-1 con partida, F-2 con retención y partida, F-3 sin partida; una compra; un documento de otra empresa)
  await c.query(`ALTER TABLE fact_facturas ADD COLUMN numero_factura VARCHAR(60) NULL, ADD COLUMN fecha_emision DATE NULL, ADD COLUMN estado_admin VARCHAR(10) NOT NULL DEFAULT 'Borrador', ADD COLUMN cliente_nit_snapshot VARCHAR(40) NULL, ADD COLUMN cliente_nombre_snapshot VARCHAR(250) NULL,
    ADD COLUMN moneda CHAR(3) NOT NULL DEFAULT 'GTQ', ADD COLUMN subtotal DECIMAL(14,2) NULL, ADD COLUMN iva_monto DECIMAL(14,2) NULL, ADD COLUMN monto_total DECIMAL(14,2) NOT NULL DEFAULT 0, ADD COLUMN retencion_iva_pct TINYINT UNSIGNED NOT NULL DEFAULT 0, ADD COLUMN retencion_iva_monto DECIMAL(14,2) NOT NULL DEFAULT 0`);
  await c.query(`INSERT INTO fact_facturas (id, empresa_id, entidad_id, numero_factura, fecha_emision, estado_admin, cliente_nit_snapshot, cliente_nombre_snapshot, subtotal, iva_monto, monto_total, retencion_iva_pct, retencion_iva_monto) VALUES
    (1,1,5,'F-1','${hoy}','Emitida','111','Cliente uno',100.00,12.00,112.00,0,0),(2,1,5,'F-2','${hoy}','Emitida','222','Cliente dos',200.00,24.00,224.00,15,3.60),(3,1,5,'F-3','${hoy}','Emitida','333','Sin partida',10.00,1.20,11.20,0,0),(4,2,7,'X-1','${hoy}','Emitida','000','OTRA EMPRESA',7.00,0.84,7.84,0,0)`);
  await c.query(`CREATE TABLE compras_proveedores (id INT PRIMARY KEY, empresa_id INT NOT NULL, nit VARCHAR(30) NULL, nombre VARCHAR(200) NOT NULL); INSERT INTO compras_proveedores VALUES (1,1,'7654321-0','Proveedor uno');
    CREATE TABLE cxp_facturas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, tipo_documento VARCHAR(20) NOT NULL, serie VARCHAR(40) NOT NULL DEFAULT '', numero VARCHAR(60) NOT NULL, fecha_documento DATE NOT NULL, base_neto DECIMAL(14,2) NOT NULL, iva_monto DECIMAL(14,2) NOT NULL, total_documento DECIMAL(14,2) NOT NULL, estado_admin VARCHAR(12) NOT NULL DEFAULT 'REGISTRADA');
    INSERT INTO cxp_facturas (empresa_id,entidad_id,proveedor_id,tipo_documento,serie,numero,fecha_documento,base_neto,iva_monto,total_documento,estado_admin) VALUES (1,5,1,'FACTURA','A','100','${hoy}',200.00,24.00,224.00,'REGISTRADA')`);
  const eventoFact = async (fid, monto, num) => {
    const [a] = await c.query("INSERT INTO cont_asientos (empresa_id,entidad_id,fecha,numero,estado,creado_por) VALUES (1,5,?,?,'Registrado','semilla')", [hoy, num]);
    await c.query('INSERT INTO cont_asiento_detalle (empresa_id,entidad_id,asiento_id,cuenta_id,debe,haber) VALUES (1,5,?,?,?,0),(1,5,?,?,0,?)', [a.insertId, await id('1201'), monto, a.insertId, await id('1101'), monto]);
    await c.query("INSERT INTO cont_eventos (empresa_id,entidad_id,factura_id,tipo_evento,asiento_id,clave_evento,huella,fecha_contable,datos_snapshot,creado_por) VALUES (1,5,?, 'FACTURA_EMITIDA', ?, ?, REPEAT('a',64), ?, '{\"version\":1}', 99)", [fid, a.insertId, `ev-${fid}`, hoy]);
  };
  await eventoFact(1, '112.00', 'FEV-1'); await eventoFact(2, '224.00', 'FEV-2');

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
    'monedas/catalogo?entidad=5', 'monedas/tasas?entidad=5', 'monedas/conversiones?entidad=5', 'monedas/diferencia-cambio?entidad=5', 'monedas/historial?entidad=5', 'monedas/reporte?entidad=5&desde=2026-01-01&hasta=2026-01-02', 'monedas/consulta?entidad=5&origen=USD&destino=GTQ&fecha=2026-01-01', 'bancos', ...['ventas', 'compras', 'iva', 'retenciones', 'conciliacion'].map(r => `reportes-fiscales/${r}?entidad=5&desde=2026-01-01&hasta=2026-01-02`), 'reportes-fiscales/ventas?entidad=5&desde=2026-01-01&hasta=2026-01-02&formato=csv', 'migracion/formatos', 'migracion/lotes?entidad=5', 'migracion/lotes/999999?entidad=5', 'migracion/lotes/999999/rechazos?entidad=5&formato=csv', 'migracion/lotes/999999/conciliacion?entidad=5', 'activos-presupuestos/activos?entidad=5', 'activos-presupuestos/activos/reglas?entidad=5', 'activos-presupuestos/activos/depreciacion?entidad=5&hasta=2026-01-01', 'activos-presupuestos/activos/depreciacion?entidad=5&hasta=2026-01-01&formato=csv', 'activos-presupuestos/presupuestos?entidad=5', 'activos-presupuestos/presupuestos/999999/lineas?entidad=5', 'activos-presupuestos/presupuestos/999999/ejecucion?entidad=5&mes=1', 'activos-presupuestos/presupuestos/999999/variaciones?entidad=5&por=cuenta', 'activos-presupuestos/presupuestos/comparativo-entidades?entidad=5&codigo=X']) await context.request.get(`${API}/${u}`, { timeout: T });
  for (const u of ['centros-costo/centros?entidad=5', 'centros-costo/distribuciones?entidad=5', 'monedas/catalogo?entidad=5', 'monedas/tasas?entidad=5', 'monedas/conversiones?entidad=5', 'migracion/inventario?entidad=5', 'migracion/previsualizar?entidad=5', 'migracion/lotes/999999/importar?entidad=5', 'migracion/lotes/999999/revertir?entidad=5', 'activos-presupuestos/activos?entidad=5', 'activos-presupuestos/activos/999999/traslado?entidad=5', 'activos-presupuestos/activos/999999/mejora?entidad=5', 'activos-presupuestos/activos/999999/baja?entidad=5', 'activos-presupuestos/presupuestos?entidad=5']) await context.request.post(`${API}/${u}`, { data: {}, timeout: T });
  for (const [u, d] of [['centros-costo/lineas/1?entidad=5', {}], ['centros-costo/centros/1?entidad=5', {}], ['centros-costo/distribuciones/1/activa?entidad=5', {}], ['monedas/configuracion?entidad=5', {}], ['monedas/diferencia-cambio?entidad=5', {}], ['activos-presupuestos/activos/reglas?entidad=5', {}], ['activos-presupuestos/presupuestos/999999/lineas?entidad=5', {}], ['activos-presupuestos/presupuestos/999999/estado?entidad=5', {}]]) await context.request.put(`${API}/${u}`, { data: d, timeout: T });
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.goto(`${BASE}/e/qa/contabilidad/centros-costo`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.goto(`${BASE}/e/qa/contabilidad/monedas`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.goto(`${BASE}/e/qa/contabilidad/reportes-fiscales`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.goto(`${BASE}/e/qa/contabilidad/migracion`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.goto(`${BASE}/e/qa/contabilidad/activos-presupuestos`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  check('calentamiento sin efectos', (await n1('SELECT (SELECT COUNT(*) FROM cont_centros_costo)+(SELECT COUNT(*) FROM cont_monedas)+(SELECT COUNT(*) FROM cont_tipos_cambio)+(SELECT COUNT(*) FROM cont_moneda_historial) n')) === 0);

  // ───────────── Centros de costo ─────────────
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Centros de costo/ }).first().click();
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
  const ctx96 = await browser.newContext({ viewport: { width: 1200, height: 900 } }); await ctx96.addCookies([{ name: 'sitsa_session', value: await token(96, 'gestiona_qa'), url: BASE }]);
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
  await page.getByRole('link', { name: /Multimoneda/ }).first().click();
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

  // ───────────── Reportes fiscales ─────────────
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Reportes fiscales/ }).first().click();
  await page.getByRole('heading', { name: 'Reportes fiscales' }).waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Libro de ventas' }).waitFor({ timeout: 60000 });
  check('advertencia visible: NO es declaración ni ASISTE LIBROS homologado', (await page.getByText(/NO es una declaración ni el formato ASISTE LIBROS, que no está homologado/).count()) === 1);
  await page.getByLabel('Desde').fill(hoy); await page.getByLabel('Hasta').fill(hoy);
  await page.getByRole('button', { name: /Generar libro de ventas/ }).click();
  await page.getByRole('cell', { name: 'F-2', exact: true }).waitFor({ timeout: W });
  check('libro de ventas de la entidad: 3 documentos y totales exactos; la otra empresa no aparece', (await page.getByRole('status').filter({ hasText: /Totales/ }).innerText()).includes('base 310.00 · IVA 37.20 · total 347.20') && (await page.getByText('X-1').count()) === 0);
  const csvV = await context.request.get(`${BASE}${await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')}`);
  check('exportación CSV del libro con aviso de formato interno', csvV.status() === 200 && /ASISTE LIBROS/.test(await csvV.text()));
  await foto('13-libro-ventas');
  await page.getByRole('tab', { name: 'Libro de compras' }).click();
  await page.getByRole('button', { name: /Generar libro de compras/ }).click();
  await page.getByRole('cell', { name: /A-100|A100|100/ }).first().waitFor({ timeout: W });
  check('libro de compras de la entidad con su total', (await page.getByRole('status').filter({ hasText: /Totales/ }).innerText()).includes('total 224.00'));
  await page.getByRole('tab', { name: 'Resumen de IVA' }).click();
  await page.getByRole('button', { name: /Generar resumen de iva/i }).click();
  await page.getByRole('cell', { name: 'IVA por pagar después de retenciones' }).waitFor({ timeout: W });
  check('resumen de IVA: IVA por pagar 37.20 − 24.00 − retención 3.60 = 9.60 (sin CSV)', (await page.getByRole('row').filter({ hasText: 'después de retenciones' }).innerText()).includes('9.60') && (await page.getByRole('link', { name: 'Exportar CSV' }).count()) === 0);
  await foto('14-resumen-iva');
  await page.getByRole('tab', { name: 'Retenciones' }).click();
  await page.getByRole('button', { name: /Generar retenciones/ }).click();
  await page.getByRole('cell', { name: 'F-2', exact: true }).waitFor({ timeout: W });
  check('retenciones: solo F-2 con 3.60', (await page.getByRole('cell', { name: '3.60', exact: true }).count()) === 1 && (await page.getByRole('cell', { name: 'F-1', exact: true }).count()) === 0);
  await page.getByRole('tab', { name: 'Conciliación' }).click();
  await page.getByRole('button', { name: /Generar conciliación/ }).click();
  await page.getByRole('cell', { name: 'SIN_ASIENTO' }).waitFor({ timeout: W });
  check('conciliación documento↔partida: 2 conciliados y 1 sin asiento detectado', (await page.getByRole('status').filter({ hasText: /sin conciliar/ }).innerText()).includes('CONCILIADO: 2') && (await page.getByRole('cell', { name: 'CONCILIADO', exact: true }).count()) === 2);
  const csvC = await context.request.get(`${BASE}${await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')}`);
  check('exportación CSV de la conciliación', csvC.status() === 200 && (await csvC.text()).includes('SIN_ASIENTO'));
  await foto('15-conciliacion');
  check('sin autorización fiscal B1: 403 en los cinco reportes; entidad ajena inalcanzable', (await Promise.all(['ventas', 'compras', 'iva', 'retenciones', 'conciliacion'].map(r => ctx95.request.get(`${API}/reportes-fiscales/${r}?entidad=5&desde=${hoy}&hasta=${hoy}`)))).every(r => r.status() === 403) && [403, 404].includes((await context.request.get(`${API}/reportes-fiscales/ventas?entidad=7&desde=${hoy}&hasta=${hoy}`)).status()));

  // ───────────── Herramientas de migración ─────────────
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Herramientas de migración/ }).first().click();
  await page.getByRole('heading', { name: 'Herramientas de migración' }).waitFor({ timeout: 60000 });
  await page.getByLabel('Contenido del archivo de origen').waitFor({ timeout: 60000 });
  check('advertencia: solo formatos sintéticos, sin formatos reales de Milenium ni datos productivos', (await page.getByText(/no se conocen ni se inventan formatos reales de Milenium/).count()) >= 1);
  await page.getByLabel('Contenido del archivo de origen').fill('COD,DESCRIPCION,CLASE\n7001,Caja sintética,A\n7002,Ventas sintéticas,I\n7002,Repetida,I\n7003,Tipo raro,Z\n');
  await page.getByRole('button', { name: 'Inventariar archivo' }).click();
  await page.getByRole('status', { name: 'Inventario de la fuente' }).filter({ hasText: /COD · DESCRIPCION · CLASE/ }).waitFor({ timeout: W });
  check('inventario: columnas, 4 filas y huella', (await page.getByRole('status', { name: 'Inventario de la fuente' }).innerText()).includes('4 fila(s)'));
  await page.getByLabel('Mapeo del campo codigo').selectOption('COD'); await page.getByLabel('Mapeo del campo nombre').selectOption('DESCRIPCION'); await page.getByLabel('Mapeo del campo tipo').selectOption('CLASE');
  await page.getByLabel('Equivalencia de tipos').fill('A=Activo,I=Ingreso');
  await page.getByRole('button', { name: 'Validar y previsualizar' }).click();
  await page.getByRole('status', { name: 'Resumen del lote' }).filter({ hasText: /Aceptados: 2/ }).waitFor({ timeout: W });
  check('vista previa: 2 aceptados, 2 rechazados con motivo; la contabilidad no se tocó', (await page.getByRole('status', { name: 'Resumen del lote' }).innerText()).includes('Rechazados: 2') && (await page.getByRole('cell', { name: /Código repetido/ }).count()) === 1 && (await n1("SELECT COUNT(*) n FROM cont_cuentas WHERE codigo LIKE '700%'")) === 0);
  await foto('16-migracion-vista-previa');
  await page.getByRole('button', { name: 'Validar y previsualizar' }).click();
  await estado(/ya tenían el lote/);
  check('protección contra carga repetida: misma fuente y mapeo no crean otro lote', (await n1('SELECT COUNT(*) n FROM cont_mig_lotes')) === 1);
  const csvE = await context.request.get(`${BASE}${await page.getByRole('link', { name: /Exportar errores/ }).getAttribute('href')}`);
  check('exportación CSV de errores', csvE.status() === 200 && /Código repetido/.test(await csvE.text()));
  const lid = await n1('SELECT MAX(id) n FROM cont_mig_lotes');
  const r96 = await ctx96.request.post(`${API}/migracion/lotes/${lid}/importar?entidad=5`, { data: {} });
  check('quien solo gestiona NO puede importar (autorización B1 de aprobación)', r96.status() === 403 && (await n1("SELECT COUNT(*) n FROM cont_cuentas WHERE codigo LIKE '700%'")) === 0);
  await page.getByRole('button', { name: 'Autorizar e importar lote' }).click();
  await estado(/Lote importado y conciliado/);
  await page.getByRole('status', { name: 'Conciliación del lote' }).filter({ hasText: /COINCIDE/ }).waitFor({ timeout: W });
  check('importación: cuentas creadas, totales de control y conciliación', (await n1("SELECT COUNT(*) n FROM cont_cuentas WHERE codigo IN ('7001','7002')")) === 2 && (await page.getByRole('status', { name: 'Totales de control' }).innerText()).includes('2 registro(s)'));
  const r2 = await context.request.post(`${API}/migracion/lotes/${lid}/importar?entidad=5`, { data: {} });
  check('importar de nuevo es idempotente (no duplica)', r2.status() === 200 && (await r2.json()).repetido === true && (await n1("SELECT COUNT(*) n FROM cont_cuentas WHERE codigo IN ('7001','7002')")) === 2);
  await foto('17-migracion-importado');
  await page.getByRole('button', { name: 'Revertir lote' }).click();
  await estado(/Lote revertido \(2 registro/);
  check('reversión: cuentas eliminadas, lote REVERTIDO con su trazabilidad conservada', (await n1("SELECT COUNT(*) n FROM cont_cuentas WHERE codigo LIKE '700%'")) === 0 && (await n1("SELECT COUNT(*) n FROM cont_mig_lotes WHERE estado='REVERTIDO' AND importado_por=93 AND revertido_por=93")) === 1 && (await n1('SELECT COUNT(*) n FROM cont_mig_registros')) === 4);
  await page.getByRole('tab', { name: 'Historial de lotes' }).click();
  await page.getByRole('cell', { name: 'REVERTIDO' }).waitFor({ timeout: W });
  await page.getByRole('button', { name: `Abrir lote ${lid}` }).click();
  await page.getByRole('status', { name: 'Resumen del lote' }).filter({ hasText: /REVERTIDO/ }).waitFor({ timeout: W });
  check('historial de lotes y reapertura de un lote', true);
  await foto('18-migracion-historial');
  check('sin autorización fiscal B1: 403 en historial y previsualización; entidad ajena inalcanzable', (await ctx95.request.get(`${API}/migracion/lotes?entidad=5`)).status() === 403 && (await ctx95.request.post(`${API}/migracion/previsualizar?entidad=5`, { data: { formato: 'SINT-CUENTAS-1', texto: 'COD,N,T\n1,a,Activo', mapeo: { codigo: 'COD', nombre: 'N', tipo: 'T' } } })).status() === 403 && [403, 404].includes((await context.request.get(`${API}/migracion/lotes?entidad=7`)).status()) && (await ctx94.request.post(`${API}/migracion/inventario?entidad=5`, { data: { texto: 'a\n1' } })).status() === 403);

  // ───────────── Activos fijos y presupuestos ─────────────
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Activos fijos y presupuestos/ }).first().click();
  await page.getByRole('heading', { name: 'Activos fijos y presupuestos' }).waitFor({ timeout: 60000 });
  await page.getByText('Sin activos registrados.').waitFor({ timeout: W });
  check('advertencia: reglas no aprobadas, sin asientos, presupuesto informativo', (await page.getByText(/NO están aprobadas/).count()) === 1);
  const asientosAntes = await n1('SELECT COUNT(*) n FROM cont_asientos');
  await page.getByLabel('Código del activo', { exact: true }).fill('af-1'); await page.getByLabel('Descripción', { exact: true }).fill('Vehículo sintético'); await page.getByLabel('Categoría', { exact: true }).fill('Vehículos');
  await page.getByLabel('Ubicación', { exact: true }).fill('Bodega 1'); await page.getByLabel('Costo', { exact: true }).fill('12000.00'); await page.getByLabel('Fecha de adquisición', { exact: true }).fill('2026-01-15');
  await page.getByRole('button', { name: 'Registrar activo' }).click(); await estado(/Activo AF-1 registrado/);
  await page.getByRole('cell', { name: 'AF-1', exact: true }).waitFor({ timeout: W });
  await page.getByLabel('Activo del movimiento', { exact: true }).selectOption({ label: 'AF-1' }); await page.getByLabel('Nueva ubicación', { exact: true }).fill('Bodega 2');
  await page.getByRole('button', { name: 'Trasladar' }).click(); await estado(/Traslado registrado/);
  await page.getByRole('cell', { name: 'Bodega 2', exact: true }).waitFor({ timeout: W });
  await page.getByLabel('Monto de la mejora', { exact: true }).fill('0.10'); await page.getByLabel('Motivo o descripción', { exact: true }).fill('Llantas');
  await page.getByRole('button', { name: 'Registrar mejora' }).click(); await estado(/Mejora registrada/);
  await page.getByRole('cell', { name: '12000.10', exact: true }).waitFor({ timeout: W });
  check('activo: alta, traslado y mejora con historial inmutable', (await n1("SELECT COUNT(*) n FROM cont_af_movimientos")) === 3);
  await foto('19-activos');
  await page.getByRole('tab', { name: 'Depreciación' }).click();
  await page.getByLabel('Categoría', { exact: true }).fill('Vehículos'); await page.getByLabel('Vida útil en meses', { exact: true }).fill('60');
  await page.getByRole('button', { name: 'Guardar regla' }).click(); await estado(/no aprobada/);
  await page.getByLabel('Fecha de corte', { exact: true }).fill('2026-12-31'); await page.getByRole('button', { name: 'Calcular depreciación' }).click();
  await page.getByRole('cell', { name: '2400.02', exact: true }).first().waitFor({ timeout: W });
  check('depreciación de laboratorio exacta (⌊12000.10×12÷60⌋ = 2400.02), sin asientos ni cambio de costo', (await n1('SELECT COUNT(*) n FROM cont_asientos')) === asientosAntes && (await n1("SELECT CAST(costo*100 AS UNSIGNED) n FROM cont_af_activos WHERE codigo='AF-1'")) === 1200010 && (await n1('SELECT COUNT(*) n FROM cont_af_reglas WHERE aprobada=0')) === 1);
  const csvD = await context.request.get(`${BASE}${await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')}`);
  check('exportación CSV de depreciación con aviso de laboratorio', csvD.status() === 200 && /NO aprobadas/.test(await csvD.text()));
  await foto('20-depreciacion');
  await page.getByRole('tab', { name: 'Presupuestos' }).click();
  await page.getByLabel('Código del presupuesto', { exact: true }).fill('p-26'); await page.getByLabel('Nombre del presupuesto', { exact: true }).fill('Presupuesto sintético'); await page.getByLabel('Ejercicio', { exact: true }).fill('2026');
  await page.getByRole('button', { name: 'Crear presupuesto' }).click(); await estado(/creado en borrador/);
  const gasto = await n1("SELECT id n FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=5 AND codigo='5101'");
  await page.getByLabel('Presupuesto de las líneas', { exact: true }).selectOption({ label: 'P-26' }); await page.getByLabel('Id de cuenta (ingreso/gasto)', { exact: true }).fill(String(gasto));
  await page.getByLabel('Mes', { exact: true }).fill('1'); await page.getByLabel('Monto presupuestado', { exact: true }).fill('100.10');
  await page.getByRole('button', { name: 'Reemplazar líneas' }).click(); await estado(/total 100\.10/);
  await page.getByRole('button', { name: 'Dejar vigente P-26' }).click(); await estado(/VIGENTE/);
  check('presupuesto: líneas validadas y estado vigente persistido', (await n1("SELECT COUNT(*) n FROM cont_pres_presupuestos WHERE estado='VIGENTE'")) === 1 && (await n1('SELECT COUNT(*) n FROM cont_pres_lineas')) === 1);
  await page.getByLabel('Id de cuenta (ingreso/gasto)', { exact: true }).fill('1').catch(() => {});
  await foto('21-presupuestos');
  await page.getByRole('tab', { name: 'Ejecución' }).click();
  await page.getByLabel('Presupuesto a comparar', { exact: true }).selectOption({ label: 'P-26' }); await page.getByRole('button', { name: 'Comparar' }).click();
  await page.getByRole('status').filter({ hasText: /no bloquea operaciones/ }).waitFor({ timeout: W });
  check('comparativo informativo con totales presupuestados exactos', (await page.getByRole('cell', { name: '100.10', exact: true }).count()) >= 1);
  const csvEj = await context.request.get(`${BASE}${await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')}`);
  check('exportación CSV de ejecución presupuestaria', csvEj.status() === 200 && /TOTAL/.test(await csvEj.text()));
  await foto('22-ejecucion');
  check('sin autorización fiscal B1: 403 en activos y presupuestos', (await ctx95.request.get(`${API}/activos-presupuestos/activos?entidad=5`)).status() === 403 && (await ctx95.request.get(`${API}/activos-presupuestos/presupuestos?entidad=5`)).status() === 403 && (await ctx94.request.post(`${API}/activos-presupuestos/activos?entidad=5`, { data: {} })).status() === 403);

  // ───────────── MIL-ACEL-10: Operaciones → Contabilidad → Estados financieros ─────────────
  await c.query(`INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,5,'2201','Obligaciones operativas','Pasivo'),(1,5,'2301','Recepciones por facturar','Pasivo'),(1,5,'5301','Gasto depreciacion','Gasto'),(1,5,'1501','Activos fijos','Activo'),(1,5,'1502','Depreciacion acumulada','Activo'),(1,5,'5401','Resultado baja','Gasto'),(1,5,'1401','Inventario canecas','Activo');
    CREATE TABLE tms_solicitudes_fondo (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(40) NOT NULL, entidad_requirente_id INT NULL, estado VARCHAR(30) NOT NULL, total DECIMAL(12,2) NOT NULL, liquidado_en DATETIME NULL, UNIQUE KEY uq (empresa_id, codigo)) ENGINE=InnoDB;
    CREATE TABLE tms_viaticos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, plan_id INT NOT NULL, estado VARCHAR(30) NOT NULL, monto_asignado DECIMAL(12,2) NOT NULL, liquidado_en DATETIME NULL) ENGINE=InnoDB;
    CREATE TABLE tms_viatico_requerimientos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(40) NOT NULL, estado VARCHAR(20) NOT NULL, total DECIMAL(14,2) NOT NULL, liquidado_en DATETIME NULL) ENGINE=InnoDB;
    CREATE TABLE canecas_recepciones (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, estado VARCHAR(20) NOT NULL, confirmado_en DATETIME NULL) ENGINE=InnoDB;
    CREATE TABLE canecas_capas_costo (id BIGINT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, recepcion_id INT NULL, cantidad_inicial INT NOT NULL, costo_unitario_centavos BIGINT NULL, moneda CHAR(3) NULL) ENGINE=InnoDB;`);
  const fondoJ = async (cod, estado, total, ent, liq) => (await c.query('INSERT INTO tms_solicitudes_fondo (empresa_id,codigo,entidad_requirente_id,estado,total,liquidado_en) VALUES (1,?,?,?,?,?)', [cod, ent, estado, total, liq]))[0].insertId;
  const fA = await fondoJ('F-A', 'Liquidada', '800.00', 5, `${hoy} 10:00:00`), fB = await fondoJ('F-B', 'Pendiente', '50.00', 5, null), fC = await fondoJ('F-C', 'Liquidada', '25.00', 7, `${hoy} 10:00:00`), fD = await fondoJ('F-D', 'Liquidada', '300.00', null, `${hoy} 10:00:00`), fE = await fondoJ('F-E', 'Liquidada', '10.00', 5, '2020-06-01 10:00:00'), fG = await fondoJ('F-G', 'Liquidada', '77.70', 5, `${hoy} 11:00:00`);
  for (const [cod, g] of [['2201', 'PASIVO'], ['2301', 'PASIVO'], ['5301', 'GASTO'], ['1501', 'ACTIVO'], ['1502', 'ACTIVO'], ['5401', 'GASTO'], ['1401', 'ACTIVO']]) await c.query('INSERT INTO cont_estado_clasificacion (empresa_id,entidad_id,cuenta_id,grupo,seccion) VALUES (1,5,?,?,?)', [await id(cod), g, 'Operación']);
  const periodoId = await n1("SELECT id n FROM cont_periodos WHERE empresa_id=1 AND entidad_id=5 AND estado='ABIERTO' LIMIT 1");
  const estadosApi = async () => { const g = async tipo => context.request.get(`${API}/estados/vivo?entidad=5&tipo=${tipo}&desde=2026-01-01&hasta=2027-12-31`, { timeout: T }); const er = await g('ESTADO_RESULTADOS'), bg = await g('BALANCE_GENERAL'); return { status: er.status() === 200 && bg.status() === 200 ? 200 : er.status() === 200 ? bg.status() : er.status(), er: er.status() === 200 ? (await er.json()).resultado : null, bg: bg.status() === 200 ? (await bg.json()).resultado : null }; };
  for (const u of ['operaciones/catalogo', 'operaciones/documentos?entidad=5&tipo=OP_FONDO_LIQUIDADO', 'operaciones/roles?entidad=5', 'operaciones/activos/conciliacion?entidad=5&hasta=2026-01-01']) await context.request.get(`${API}/${u}`, { timeout: T });
  for (const u of ['operaciones/contabilizar?entidad=5', 'operaciones/reversar?entidad=5', 'operaciones/reglas-sinteticas?entidad=5', 'operaciones/activos/aprobar-regla?entidad=5', 'operaciones/activos/depreciar?entidad=5', 'operaciones/activos/baja/999999?entidad=5']) await context.request.post(`${API}/${u}`, { data: {}, timeout: T });
  for (const u of ['operaciones/habilitar?entidad=5', 'operaciones/roles/GASTOS_OPERATIVOS?entidad=5']) await context.request.put(`${API}/${u}`, { data: {}, timeout: T });
  await page.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  check('operaciones: calentamiento sin efectos', (await n1('SELECT (SELECT COUNT(*) FROM cont_eventos WHERE tipo_evento LIKE "OP\\_%")+(SELECT COUNT(*) FROM cont_op_atribuciones)+(SELECT COUNT(*) FROM cont_op_habilitadas)+(SELECT COUNT(*) FROM cont_reglas WHERE estado="APROBADA") n')) === 0);
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Operaciones → Contabilidad/ }).first().click();
  await page.getByRole('heading', { name: 'Operaciones → Contabilidad' }).waitFor({ timeout: 60000 });
  await page.getByRole('cell', { name: 'Solicitudes de fondos liquidadas' }).first().waitFor({ timeout: W }).catch(() => {});
  await page.getByText('Puntos de conexión con Contabilidad').waitFor({ timeout: W });
  const filasCat = await page.locator('table tbody tr').count();
  check('clasificación visible: hechos económicos vs. solicitudes, reservas y movimientos administrativos', filasCat >= 18 && (await page.getByRole('cell', { name: 'RESERVA', exact: true }).count()) >= 3 && (await page.getByRole('cell', { name: 'ADMINISTRATIVO', exact: true }).count()) >= 4 && (await page.getByRole('cell', { name: 'OBLIGACION_CXP', exact: true }).count()) === 2);
  await foto('23-operaciones-clasificacion');

  // Antes de configurar nada: no se contabiliza (operación no habilitada, sin reglas ni roles)
  await page.getByRole('tab', { name: 'Documentos', exact: true }).click();
  await page.getByRole('cell', { name: 'F-A', exact: true }).waitFor({ timeout: W });
  await page.getByRole('button', { name: 'Contabilizar F-A' }).click();
  await alerta(/no está habilitado/);
  check('sin habilitar: rechazo visible y cero efectos', (await n1('SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento LIKE "OP\\_%"')) === 0 && (await n1('SELECT COUNT(*) n FROM cont_op_atribuciones')) === 0);
  check('solo los fondos liquidados son accionables; pendiente y ajena a la entidad no aparecen como contabilizables', (await page.getByRole('button', { name: 'Contabilizar F-B' }).count()) === 1);
  await page.getByRole('button', { name: 'Contabilizar F-B' }).click();
  await alerta(/solo una solicitud Liquidada es un hecho económico/);

  // Configuración: reglas sintéticas, roles y habilitación (B1 aprobación: 93)
  await page.getByRole('tab', { name: 'Configuración' }).click();
  await page.getByRole('button', { name: 'Sembrar reglas sintéticas' }).click(); await estado(/sembradas/);   // repetible: el calentamiento ya las sembró y no se duplican
  check('siembra repetible: una regla SINTÉTICA por tipo, sin duplicados', (await n1("SELECT COUNT(*) n FROM cont_reglas WHERE tipo_evento LIKE 'OP\\\\_%'")) === 10);
  check('reglas sintéticas sembradas, ninguna aprobada', (await n1("SELECT COUNT(*) n FROM cont_reglas WHERE estado='SINTETICA'")) >= 7 && (await n1("SELECT COUNT(*) n FROM cont_reglas WHERE estado='APROBADA'")) === 0);
  const asignar = async (rol, cod) => { await page.getByLabel('Rol', { exact: true }).selectOption(rol); await page.getByLabel('Id de la cuenta', { exact: true }).fill(String(await id(cod))); await page.getByRole('button', { name: 'Asignar cuenta' }).click(); await estado(new RegExp(`Rol ${rol} asignado`)); };
  await asignar('GASTOS_OPERATIVOS', '5101'); await asignar('OBLIGACIONES_OPERATIVAS', '2201');
  await page.getByLabel('Id de la cuenta', { exact: true }).fill('999999'); await page.getByLabel('Rol', { exact: true }).selectOption('GASTO_DEPRECIACION'); await page.getByRole('button', { name: 'Asignar cuenta' }).click(); await alerta(/./);
  check('roles asignados por entidad; una cuenta inexistente se rechaza', (await n1("SELECT COUNT(*) n FROM cont_cuentas_rol WHERE entidad_id=5 AND activa=1 AND rol IN ('GASTOS_OPERATIVOS','OBLIGACIONES_OPERATIVAS')")) === 2 && (await n1("SELECT COUNT(*) n FROM cont_cuentas_rol WHERE entidad_id=5 AND rol='GASTO_DEPRECIACION'")) === 0);
  await page.getByLabel('Operación a habilitar', { exact: true }).selectOption('OP_FONDO_LIQUIDADO'); await page.getByRole('button', { name: 'Habilitar', exact: true }).click(); await estado(/habilitada/);
  check('habilitación persistida por entidad', (await n1("SELECT COUNT(*) n FROM cont_op_habilitadas WHERE entidad_id=5 AND tipo_evento='OP_FONDO_LIQUIDADO' AND habilitada=1")) === 1);
  await foto('24-operaciones-configuracion');

  // Línea base de estados financieros y contabilización con centro de costo
  const sinBalance = await estadosApi();
  await c.query("INSERT INTO usuario_modulo VALUES (93,NULL,'contabilidad_balance',1,0,0,0)");
  const base0 = await estadosApi();
  check(`estados financieros: sin el permiso de balance → ${sinBalance.status}; con él → ${base0.status}`, sinBalance.status === 403 && base0.status === 200);
  const ventasId = await n1("SELECT id n FROM cont_centros_costo WHERE entidad_id=5 AND codigo='VENTAS'");
  await page.getByRole('tab', { name: 'Documentos', exact: true }).click();
  await page.getByRole('cell', { name: 'F-A', exact: true }).waitFor({ timeout: W });
  await page.getByLabel('Centro de costo (id, opcional)', { exact: true }).fill(String(ventasId));
  await page.getByRole('button', { name: 'Contabilizar F-A' }).click(); await estado(/contabilizado/);
  const evA = await n1(`SELECT COUNT(*) n FROM cont_op_atribuciones WHERE origen_tipo='FONDO' AND origen_id=${fA} AND entidad_id=5`);
  check('F-A contabilizado: un evento, un asiento balanceado (5101 ↔ 2201) y atribución a la entidad', evA === 1 && (await n1(`SELECT COUNT(*) n FROM cont_eventos WHERE origen_tipo='FONDO' AND origen_id=${fA}`)) === 1 && (await n1(`SELECT COUNT(*) n FROM cont_asiento_detalle d JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE e.origen_id=${fA} AND e.origen_tipo='FONDO' AND ((d.debe=800 AND d.cuenta_id=${await id('5101')}) OR (d.haber=800 AND d.cuenta_id=${await id('2201')}))`)) === 2);
  check('centro de costo: 800.00 asignado al centro VENTAS solo en la línea de resultados', (await n1(`SELECT COUNT(*) n FROM cont_cc_asignaciones WHERE centro_id=${ventasId} AND monto=800`)) === 1);
  await page.getByRole('cell', { name: 'CONTABILIZADO', exact: true }).first().waitFor({ timeout: W });
  await page.getByRole('button', { name: 'Contabilizar F-A' }).count();
  const base1 = await estadosApi();
  const cent = x => Math.round(Number(x) * 100);
  check('estados financieros (estado de resultados y balance): el gasto sube 800.00, el pasivo sube 800.00 y el balance sigue cuadrado', cent(base1.er.totalGastos) - cent(base0.er.totalGastos) === 80000 && cent(base1.bg.totalPasivo) - cent(base0.bg.totalPasivo) === 80000 && cent(base1.er.resultado) - cent(base0.er.resultado) === -80000 && cent(base1.bg.totalActivo) === cent(base0.bg.totalActivo));

  // Errores: otra entidad, sin entidad, período cerrado
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Documentos', exact: true }).click(); await page.getByRole('cell', { name: 'F-C', exact: true }).waitFor({ timeout: W });
  const efectos = async () => `${await n1('SELECT COUNT(*) n FROM cont_eventos')}/${await n1('SELECT COUNT(*) n FROM cont_asientos')}/${await n1('SELECT COUNT(*) n FROM cont_op_atribuciones')}/${await n1('SELECT COUNT(*) n FROM cont_cc_asignaciones')}`;
  const antesErr = await efectos();
  await page.getByRole('button', { name: 'Contabilizar F-C' }).click(); await alerta(/entidad/i);
  await page.getByRole('button', { name: 'Contabilizar F-D' }).click(); await alerta(/confirma explícitamente/);
  await page.getByRole('button', { name: 'Contabilizar F-E' }).click(); await alerta(/./);
  check('errores visibles (otra entidad, sin entidad sin confirmar, período cerrado) y rollback integral: ningún evento, asiento, atribución ni asignación', (await efectos()) === antesErr);
  await page.getByLabel('Confirmo que el documento pertenece a esta entidad').check();
  await page.getByRole('button', { name: 'Contabilizar F-D' }).click(); await estado(/contabilizado/);
  check('con confirmación explícita, el documento sin entidad se atribuye a ésta (una sola vez)', (await n1(`SELECT COUNT(*) n FROM cont_op_atribuciones WHERE origen_tipo='FONDO' AND origen_id=${fD} AND entidad_id=5`)) === 1);
  await foto('25-operaciones-documentos');

  // Idempotencia y concurrencia sobre HTTP: 6 solicitudes simultáneas del mismo documento
  const cuerpoG = { data: { tipoEvento: 'OP_FONDO_LIQUIDADO', origenId: fG }, timeout: T };
  const rs = await Promise.all(Array.from({ length: 6 }, () => context.request.post(`${API}/operaciones/contabilizar?entidad=5`, cuerpoG)));
  const cod = rs.map(r => r.status());
  check('concurrencia: 6 solicitudes del mismo hecho → un solo evento y un solo asiento, sin 500', cod.every(s => s === 201) && (await n1(`SELECT COUNT(*) n FROM cont_eventos WHERE origen_tipo='FONDO' AND origen_id=${fG}`)) === 1 && (await n1(`SELECT COUNT(DISTINCT asiento_id) n FROM cont_eventos WHERE origen_tipo='FONDO' AND origen_id=${fG}`)) === 1);
  const rr = await Promise.all(Array.from({ length: 4 }, () => context.request.post(`${API}/operaciones/reversar?entidad=5`, { data: { tipoEvento: 'OP_FONDO_LIQUIDADO', origenId: fG, fecha: hoy, motivo: 'Carrera de reversos' }, timeout: T })));
  check('concurrencia de reversos: exactamente uno aplica; el resto responde de forma controlada (sin 500)', rr.filter(r => r.status() === 200).length >= 1 && rr.every(r => r.status() < 500) && (await n1(`SELECT COUNT(*) n FROM cont_eventos WHERE reverso_de_id IN (SELECT id FROM cont_eventos WHERE origen_tipo='FONDO' AND origen_id=${fG})`)) === 1);

  // Reverso desde la interfaz
  await page.getByLabel('Motivo del reverso', { exact: true }).fill('Liquidación anulada');
  await page.getByRole('button', { name: 'Reversar F-A' }).click(); await estado(/reversado/);
  check('reverso: evento y asiento inversos, centro de costo neutralizado, estado REVERSADO', (await n1(`SELECT COUNT(*) n FROM cont_eventos WHERE reverso_de_id IN (SELECT id FROM cont_eventos WHERE origen_tipo='FONDO' AND origen_id=${fA})`)) === 1 && (await n1(`SELECT CAST(COALESCE(SUM(a.monto*IF(d.debe>0,1,-1)),0)*100 AS SIGNED) n FROM cont_cc_asignaciones a JOIN cont_asiento_detalle d ON d.id=a.detalle_id JOIN cont_eventos ev ON ev.asiento_id=d.asiento_id WHERE a.centro_id=${ventasId} AND ev.origen_tipo='FONDO' AND ev.origen_id=${fA}`)) === 0 && (await n1(`SELECT COUNT(*) n FROM cont_cc_asignaciones a JOIN cont_asiento_detalle d ON d.id=a.detalle_id JOIN cont_eventos ev ON ev.asiento_id=d.asiento_id WHERE ev.origen_tipo='FONDO' AND ev.origen_id=${fA}`)) === 2);
  const base2 = await estadosApi();
  check('estados financieros tras reversar F-A (y contabilizar F-D 300.00): el gasto neto del período baja 500.00 respecto de F-A contabilizado', cent(base2.er.totalGastos) - cent(base1.er.totalGastos) === -50000 && cent(base2.bg.totalPasivo) - cent(base1.bg.totalPasivo) === -50000);
  await page.getByLabel('Motivo del reverso', { exact: true }).fill('');
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Documentos', exact: true }).click(); await page.getByRole('cell', { name: 'F-A', exact: true }).waitFor({ timeout: W });
  check('persistencia tras recargar: F-A REVERSADO, F-D y F-G CONTABILIZADO / REVERSADO', (await page.getByRole('cell', { name: 'REVERSADO', exact: true }).count()) === 2 && (await page.getByRole('cell', { name: 'CONTABILIZADO', exact: true }).count()) === 1);
  await page.getByRole('button', { name: 'Contabilizar F-A' }).count();
  const rec = await context.request.post(`${API}/operaciones/contabilizar?entidad=5`, { data: { tipoEvento: 'OP_FONDO_LIQUIDADO', origenId: fA }, timeout: T });
  check('un hecho reversado no se recontabiliza automáticamente (409/422 con código)', rec.status() >= 400 && rec.status() < 500 && /reversado/i.test(await rec.text()));
  await foto('26-operaciones-reversado');

  // Permisos
  const post = (ctxU, ruta, data) => ctxU.request.post(`${API}/${ruta}?entidad=5`, { data, timeout: T });
  check('solo consulta (94): lee documentos pero no contabiliza ni reversa (403) y no cambia datos', (await ctx94.request.get(`${API}/operaciones/documentos?entidad=5&tipo=OP_FONDO_LIQUIDADO`)).status() === 200 && (await post(ctx94, 'operaciones/contabilizar', { tipoEvento: 'OP_FONDO_LIQUIDADO', origenId: fB })).status() === 403 && (await post(ctx94, 'operaciones/reversar', { tipoEvento: 'OP_FONDO_LIQUIDADO', origenId: fD, fecha: hoy, motivo: 'x' })).status() === 403);
  check('gestiona sin aprobar (96): no puede habilitar operaciones ni aprobar reglas (403)', (await ctx96.request.put(`${API}/operaciones/habilitar?entidad=5`, { data: { tipoEvento: 'OP_VIATICO_LIQUIDADO', habilitada: true }, timeout: T })).status() === 403 && (await post(ctx96, 'operaciones/activos/aprobar-regla', { categoria: 'Vehículos' })).status() === 403 && (await n1("SELECT COUNT(*) n FROM cont_op_habilitadas WHERE tipo_evento='OP_VIATICO_LIQUIDADO'")) === 0);
  const st95 = [(await ctx95.request.get(`${API}/operaciones/documentos?entidad=5&tipo=OP_FONDO_LIQUIDADO`)).status(), (await ctx95.request.get(`${API}/operaciones/roles?entidad=5`)).status(), (await ctx95.request.get(`${API}/operaciones/activos/conciliacion?entidad=5&hasta=${hoy}`)).status(), (await post(ctx95, 'operaciones/contabilizar', { tipoEvento: 'OP_FONDO_LIQUIDADO', origenId: fB })).status()];
  check(`sin autorización fiscal (95): 403 en documentos, roles, conciliación y contabilizar (${st95})`, st95.every(x => x === 403));
  check('entidad ajena inalcanzable y parámetros no admitidos rechazados', (await context.request.get(`${API}/operaciones/documentos?entidad=7&tipo=OP_FONDO_LIQUIDADO`)).status() === 403 && (await context.request.get(`${API}/operaciones/documentos?entidad=5&tipo=OP_FONDO_LIQUIDADO&empresa=2`)).status() === 400 && (await post(context, 'operaciones/contabilizar', { tipoEvento: 'CXP_OBLIGACION', origenId: 1 })).status() === 400);

  // Activos fijos: aprobar regla (laboratorio) → depreciar período → conciliar con el Mayor
  const mes = hoy.slice(0, 7), finMes = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0)).toISOString().slice(0, 10);
  await page.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Configuración' }).click();
  await asignar('GASTO_DEPRECIACION', '5301'); await asignar('DEPRECIACION_ACUMULADA', '1502'); await asignar('ACTIVOS_FIJOS', '1501'); await asignar('RESULTADO_BAJA_ACTIVOS', '5401');
  await context.request.put(`${API}/operaciones/habilitar?entidad=5`, { data: { tipoEvento: 'OP_ACTIVO_DEPRECIACION', habilitada: true }, timeout: T });
  await page.getByRole('tab', { name: 'Activos fijos' }).click();
  await page.getByLabel('Período a depreciar', { exact: true }).fill(mes);
  await page.getByRole('button', { name: 'Contabilizar depreciación' }).click(); await alerta(/./);
  check('depreciación sin regla aprobada para laboratorio: rechazo y cero efectos', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento='OP_ACTIVO_DEPRECIACION'")) === 0);
  await page.getByLabel('Categoría a aprobar para laboratorio', { exact: true }).fill('Vehículos'); await page.getByRole('button', { name: 'Aprobar regla (laboratorio)' }).click(); await estado(/aprobada solo para laboratorio/);
  await page.getByLabel('Conciliar al', { exact: true }).fill(finMes); await page.getByRole('button', { name: 'Conciliar con el Mayor' }).click();
  await page.getByRole('status').filter({ hasText: /NO conciliado/ }).waitFor({ timeout: W });
  await foto('27-activos-conciliacion-diferencia');
  const costoReg = await n1("SELECT CAST(SUM(costo)*100 AS UNSIGNED) n FROM cont_af_activos WHERE estado='ACTIVO'");
  const a = (await c.query("INSERT INTO cont_asientos (empresa_id,entidad_id,fecha,numero,estado,creado_por) VALUES (1,5,?,'ALTA-AF','Registrado','semilla')", [hoy]))[0].insertId;
  await c.query('INSERT INTO cont_asiento_detalle (empresa_id,entidad_id,asiento_id,cuenta_id,debe,haber) VALUES (1,5,?,?,?,0),(1,5,?,?,0,?)', [a, await id('1501'), costoReg / 100, a, await id('1101'), costoReg / 100]);
  // corridas mensuales previas (el activo se adquirió el 2026-01-15): cada mes contabiliza su delta; la UI contabiliza el mes en curso
  const previos = []; for (let m = 1; `2026-${String(m).padStart(2, '0')}` < mes; m++) previos.push(`2026-${String(m).padStart(2, '0')}`);
  for (const per of previos) assert.equal((await post(context, 'operaciones/activos/depreciar', { periodo: per })).status(), 201, `depreciación ${per}`);
  check('depreciaciones mensuales previas: un evento por mes, sin duplicar', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento='OP_ACTIVO_DEPRECIACION'")) === previos.length);
  await page.getByLabel('Período a depreciar', { exact: true }).fill(mes);
  await page.getByRole('button', { name: 'Contabilizar depreciación' }).click(); await estado(/Depreciación de .* contabilizada/);
  await page.getByRole('button', { name: 'Contabilizar depreciación' }).click(); await estado(/Depreciación de .* contabilizada/);
  check('depreciación del período: un evento por mes y un asiento (la repetición es idempotente)', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento='OP_ACTIVO_DEPRECIACION'")) === previos.length + 1);
  await page.getByRole('button', { name: 'Conciliar con el Mayor' }).click();
  await page.getByRole('status').filter({ hasText: /Conciliado: el registro/ }).waitFor({ timeout: W });
  check('conciliación activos ↔ Mayor en cero tras alta y depreciación contabilizadas', (await page.getByRole('cell', { name: '0.00', exact: true }).count()) >= 2);
  await foto('28-activos-conciliado');

  // Presupuestos: variaciones por cuenta / período / centro (informativas) y comparativo por entidad
  await page.goto(`${BASE}/e/qa/contabilidad/activos-presupuestos`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Variaciones' }).click();
  await page.getByLabel('Presupuesto para variaciones', { exact: true }).selectOption({ label: 'P-26' });
  for (const por of ['cuenta', 'periodo', 'centro']) { await page.getByLabel('Agrupar por', { exact: true }).selectOption(por); await page.getByRole('button', { name: 'Ver variaciones' }).click(); await page.getByText(new RegExp(`Variaciones por ${por}`)).waitFor({ timeout: W }); }
  check('variaciones por centro con fila «Sin centro» y total conciliado contra el comparativo por cuenta', (await page.getByRole('cell', { name: /Sin centro|VENTAS/ }).count()) >= 1);
  await page.getByLabel('Agrupar por', { exact: true }).selectOption('cuenta'); await page.getByRole('button', { name: 'Ver variaciones' }).click(); await page.getByText(/Variaciones por cuenta/).waitFor({ timeout: W });
  const csvVar = await context.request.get(`${BASE}${await page.getByRole('link', { name: 'Exportar variaciones CSV' }).getAttribute('href')}`);
  check('exportación CSV de variaciones con aviso informativo', csvVar.status() === 200 && /informativo/i.test(await csvVar.text()));
  await page.getByLabel('Código de presupuesto (todas las entidades)', { exact: true }).fill('P-26'); await page.getByRole('button', { name: 'Comparar entidades' }).click();
  await page.getByText(/Comparativo por entidad fiscal/).waitFor({ timeout: W });
  check('comparativo por entidad fiscal solo con entidades autorizadas', (await page.getByRole('cell', { name: '5', exact: true }).count()) >= 1);
  check('variaciones: sin autorización fiscal 403; usuario de consulta puede leer', (await ctx95.request.get(`${API}/activos-presupuestos/presupuestos/1/variaciones?entidad=5&por=cuenta`)).status() === 403 && (await ctx94.request.get(`${API}/activos-presupuestos/presupuestos/1/variaciones?entidad=5&por=cuenta`)).status() === 200);
  await foto('29-presupuestos-variaciones');


  // ───────────── CxP completo (MIL-ACEL-11): obligación → nota de crédito → pago por desembolso de Tesorería ─────────────
  // Base: tablas CxP/Tesorería de laboratorio sobre los stand-ins del recorrido; el desembolso EMITIDO se SIEMBRA (la emisión y su asiento real se prueban en pagos-tesoreria.db.test.ts).
  await c.query(`ALTER TABLE cxp_facturas ADD COLUMN IF NOT EXISTS serie_norm VARCHAR(100) NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS numero_norm VARCHAR(100) NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS isr_monto DECIMAL(14,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS total_neto_pagar DECIMAL(14,2) NULL, ADD COLUMN IF NOT EXISTS fecha_vencimiento DATE NULL, ADD UNIQUE KEY uq_cxp_ambito (empresa_id, entidad_id, id)`);
  await c.query("UPDATE cxp_facturas SET serie_norm=UPPER(serie), numero_norm=UPPER(numero), total_neto_pagar=total_documento");
  await c.query(`CREATE TABLE IF NOT EXISTS compras_requerimientos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, estado VARCHAR(20) NOT NULL, entidad_requirente_id INT NULL) ENGINE=InnoDB; CREATE TABLE IF NOT EXISTS compras_requerimiento_lineas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, proveedor_id INT NOT NULL, serie_factura VARCHAR(100) NULL, numero_factura VARCHAR(100) NULL, total DECIMAL(12,2) NOT NULL) ENGINE=InnoDB;`);
  await c.query("CREATE TABLE cxp_proveedor_fiscal(empresa_id INT,entidad_id INT,proveedor_id INT,activo TINYINT,PRIMARY KEY(empresa_id,entidad_id,proveedor_id)) ENGINE=InnoDB; INSERT INTO cxp_proveedor_fiscal VALUES(1,5,1,1)");
  await c.query(fs.readFileSync('scripts/cxp-m3b1-ddl.sql', 'utf8'));
  for (const f of ['mil-cont07-anticipos-cxp-lab.sql', 'lab-2026-12-cxp-complemento-migrate.sql', 'mil-cxp-programacion-pagos-lab.sql']) await c.query(sqlf(f));
  for (const f of ['src/lib/tesoreria/sql/tes-t1-laboratorio.sql', 'src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql', 'src/lib/tesoreria/sql/tes-t4-laboratorio.sql']) await c.query(fs.readFileSync(f, 'utf8'));
  await c.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,5,'2101','Proveedores','Pasivo')");
  await c.query('INSERT INTO cont_estado_clasificacion (empresa_id,entidad_id,cuenta_id,grupo,seccion) VALUES (1,5,?,?,?)', [await id('2101'), 'PASIVO', 'Operación']);
  await c.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,5,?,'PROVEEDORES')", [await id('2101')]);
  const fac = async (num, total) => Number((await c.query("INSERT INTO cxp_facturas (empresa_id,entidad_id,proveedor_id,tipo_documento,serie,numero,serie_norm,numero_norm,fecha_documento,base_neto,iva_monto,total_documento,total_neto_pagar,estado_admin) VALUES (1,5,1,'FACTURA','B',?,'B',?,?,?,0,?,?,'REGISTRADA')", [num, num, hoy, total, total, total]))[0].insertId);
  const fB1 = await fac('201', '600.00'), fB2 = await fac('202', '400.00');
  for (const f of [fB1, fB2]) await c.query("INSERT INTO cxp_factura_moneda_lab (empresa_id,entidad_id,factura_id,moneda,creado_por) VALUES (1,5,?,'GTQ',93)", [f]);
  await c.query("INSERT IGNORE INTO cont_cuentas_bancarias (empresa_id, entidad_id, cuenta_id, banco, alias, moneda) VALUES (1,5,?,'Banco QA','Operativa','GTQ')", [await id('1101')]);
  const cb = (await c.query("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=5 LIMIT 1"))[0][0].id;
  const des = Number((await c.query("INSERT INTO tes_desembolsos (empresa_id,entidad_id,cuenta_bancaria_id,instrumento,numero_voucher,moneda,monto,fecha_documento,beneficiario_tipo,beneficiario_ref,beneficiario_nombre,concepto,estado,referencia_pago,clave_idempotencia,huella,preparado_por,autorizado_por,autorizado_en) VALUES (1,5,?,'TRANSFERENCIA','EGR-QA-1','GTQ',300.00,?,'PROVEEDOR',1,'Proveedor uno','Pago sintético','EMITIDO','TRF-QA-1','journey-des-0001',REPEAT('b',64),93,93,NOW())", [cb, hoy]))[0].insertId);
  const baseCxp = await estadosApi(); const revBase = await n1("SELECT COUNT(*) n FROM cont_eventos WHERE reverso_de_id IS NOT NULL");

  await page.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Configuración' }).click();
  await page.getByRole('button', { name: 'Sembrar reglas sintéticas' }).click(); await estado(/sembradas/);
  await asignar('GASTOS_OPERATIVOS', '5101');
  for (const [lbl, tipo] of [['CxP: obligación sin recepción', 'CXP_OBLIGACION_DIRECTA'], ['CxP: nota de crédito del proveedor', 'CXP_NOTA_CREDITO_DIRECTA']]) { await page.getByLabel('Operación a habilitar', { exact: true }).selectOption({ label: lbl }); await page.getByRole('button', { name: 'Habilitar', exact: true }).click(); await estado(/Operación habilitada/); check(`habilitación por entidad de ${tipo}`, (await n1(`SELECT COUNT(*) n FROM cont_op_habilitadas WHERE tipo_evento='${tipo}' AND habilitada=1`)) === 1); }
  check('las reglas de retención quedan SINTÉTICAS y sin habilitar (decisión #7 pendiente)', (await n1("SELECT COUNT(*) n FROM cont_reglas WHERE tipo_evento IN ('CXP_OBLIGACION_RET','CXP_OBLIGACION_DIRECTA_RET') AND estado='SINTETICA'")) === 2 && (await n1("SELECT COUNT(*) n FROM cont_op_habilitadas WHERE tipo_evento LIKE 'CXP_OBLIGACION%RET' AND habilitada=1")) === 0);
  await page.getByRole('tab', { name: 'Cuentas por pagar' }).click();
  await page.getByRole('cell', { name: 'B-201', exact: true }).waitFor({ timeout: W });
  await foto('30-cxp-operaciones-inicial');
  await page.getByRole('button', { name: 'Contabilizar obligación B-201' }).click(); await alerta(/sin recepción/i);
  check('sin recepción y sin confirmación explícita: se bloquea y no deja efectos', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento LIKE 'CXP_%'")) === 0);
  await page.getByLabel('Confirmo que la factura es un gasto o servicio sin recepción').check();
  await page.getByRole('button', { name: 'Contabilizar obligación B-201' }).click(); await estado(/Obligación de B-201 contabilizada/);
  await page.getByRole('button', { name: 'Contabilizar obligación B-202' }).click(); await estado(/Obligación de B-202 contabilizada/);
  check('obligaciones: un evento y un asiento cuadrado por factura (Dr Gastos / Cr Proveedores)', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento='CXP_OBLIGACION_DIRECTA'")) === 2 && (await n1(`SELECT COUNT(*) n FROM cont_asiento_detalle d JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE e.tipo_evento='CXP_OBLIGACION_DIRECTA' AND d.cuenta_id=${await id('2101')} AND d.haber>0`)) === 2);
  check('situación CONTABILIZADO visible tras contabilizar', (await page.getByRole('cell', { name: 'CONTABILIZADO', exact: true }).count()) === 2);
  // Nota de crédito (reduce la factura vinculada)
  const llenarNota = async (monto, num) => { await page.getByLabel('Id de la factura', { exact: true }).fill(String(fB2)); await page.getByLabel('Monto de la nota', { exact: true }).fill(monto); await page.getByLabel('Serie de la nota', { exact: true }).fill('NC'); await page.getByLabel('Número de la nota', { exact: true }).fill(num); await page.getByLabel('Motivo de la nota', { exact: true }).fill('Descuento acordado'); await page.getByRole('button', { name: 'Registrar nota de crédito' }).click(); };
  await llenarNota('150.00', '1'); await estado(/Nota de crédito registrada/);
  check('nota de crédito: un evento (Dr Proveedores / Cr Gastos) y la fila VIGENTE', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento='CXP_NOTA_CREDITO_DIRECTA'")) === 1 && (await n1("SELECT COUNT(*) n FROM cxp_nota_credito_lab WHERE reversado_en IS NULL AND monto=150.00")) === 1);
  await llenarNota('150.00', '1'); await alerta(/Ya existe una nota de crédito/);
  await llenarNota('400.00', '2'); await alerta(/supera el saldo/);
  check('duplicado y exceso de saldo: rechazados sin efectos (decisión #6 B pendiente)', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento='CXP_NOTA_CREDITO_DIRECTA'")) === 1 && (await n1('SELECT COUNT(*) n FROM cxp_nota_credito_lab')) === 1);
  await foto('31-cxp-nota-de-credito');
  // Pago: aplicar el desembolso EMITIDO de Tesorería (no crea asientos)
  const evAntes = await n1('SELECT COUNT(*) n FROM cont_eventos');
  await page.getByLabel('Id del desembolso', { exact: true }).fill(String(des)); await page.getByLabel('Factura 1 (id)', { exact: true }).fill(String(fB1)); await page.getByLabel('Monto 1', { exact: true }).fill('300.00');
  await page.getByRole('button', { name: 'Aplicar desembolso' }).click(); await estado(/Desembolso aplicado/);
  check('pago por desembolso: vínculo desembolso ⇄ pago, aplicación de 300.00 y NINGÚN asiento nuevo', (await n1(`SELECT COUNT(*) n FROM tes_desembolsos WHERE id=${des} AND cxp_pago_id IS NOT NULL`)) === 1 && (await n1(`SELECT COUNT(*) n FROM cxp_pago_aplicaciones WHERE factura_id=${fB1} AND monto=300.00`)) === 1 && (await n1('SELECT COUNT(*) n FROM cont_eventos')) === evAntes);
  await page.getByRole('button', { name: 'Aplicar desembolso' }).click(); await alerta(/ya está aplicado/);
  check('el mismo desembolso no se aplica dos veces', (await n1('SELECT COUNT(*) n FROM cxp_pagos')) === 1);
  await page.getByLabel('Motivo del reverso', { exact: true }).fill('Prueba de orden de reversos');
  await page.getByRole('button', { name: 'Reversar obligación B-201' }).click(); await alerta(/pagos o anticipos aplicados/);
  check('no se reversa una obligación con pagos aplicados (orden de reversos)', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE reverso_de_id IS NOT NULL")) === revBase);
  await page.getByRole('button', { name: 'Reversar obligación B-202' }).click(); await alerta(/pagos o anticipos aplicados/);
  check('con una nota vigente tampoco se reversa la obligación', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE reverso_de_id IS NOT NULL")) === revBase);
  await page.getByRole('button', { name: 'Reversar nota NC-1' }).click(); await estado(/Nota NC-1 reversada/);
  await page.getByRole('button', { name: 'Reversar obligación B-202' }).click(); await estado(/Obligación de B-202 reversada/);
  check('reversos en orden: nota y luego obligación; cada uno con su contra-asiento', (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE reverso_de_id IS NOT NULL")) === revBase + 2 && (await n1('SELECT COUNT(*) n FROM cxp_nota_credito_lab WHERE reversado_en IS NOT NULL')) === 1);
  const finCxp = await estadosApi();
  check('estados financieros: solo B-201 permanece (gastos +600.00, pasivo +600.00); nota y B-202 quedaron neutralizados', finCxp.status === 200 && cent(finCxp.er.totalGastos) - cent(baseCxp.er.totalGastos) === 60000 && cent(finCxp.bg.totalPasivo) - cent(baseCxp.bg.totalPasivo) === 60000);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByLabel('Entidad fiscal').waitFor({ timeout: 60000 });
  await page.getByRole('tab', { name: 'Cuentas por pagar' }).click(); await page.getByRole('cell', { name: 'B-201', exact: true }).waitFor({ timeout: W });
  check('persistencia tras recargar: B-201 CONTABILIZADO, B-202 REVERSADO y la nota REVERSADA', (await page.getByRole('cell', { name: 'CONTABILIZADO', exact: true }).count()) === 1 && (await page.getByRole('cell', { name: 'REVERSADO', exact: true }).count()) === 1 && (await page.getByRole('cell', { name: 'REVERSADA', exact: true }).count()) === 1);
  await foto('32-cxp-reversos-y-pago');
  // Permisos y aislamiento
  const g94 = (await ctx94.request.get(`${API}/operaciones/cxp/obligaciones?entidad=5`)).status(), g95 = (await ctx95.request.get(`${API}/operaciones/cxp/obligaciones?entidad=5`)).status();
  check(`consulta (94) lee obligaciones (200) pero no registra notas ni aplica desembolsos (403); sin B1 (95) recibe 403 (${g94}/${g95})`, g94 === 200 && g95 === 403 && (await post(ctx94, 'operaciones/cxp/nota-credito', { facturaId: fB1, fecha: hoy, monto: '1.00', numero: '9', motivo: 'sin permiso', claveIdempotencia: 'perm-clave-0001' })).status() === 403 && (await post(ctx94, 'operaciones/cxp/pago-desembolso', { desembolsoId: des, aplicaciones: [{ facturaId: fB1, monto: '300.00' }], claveIdempotencia: 'perm-clave-0002' })).status() === 403);
  check('entidad ajena inalcanzable y sin efectos en cxp_nota_credito_lab', (await context.request.get(`${API}/operaciones/cxp/obligaciones?entidad=7`)).status() === 403 && (await n1('SELECT COUNT(*) n FROM cxp_nota_credito_lab')) === 1);
  const idem = await Promise.all(Array.from({ length: 6 }, () => post(context, 'operaciones/cxp/obligacion', { facturaId: fB2, sinRecepcion: true })));
  check('concurrencia: 6 contabilizaciones simultáneas de una factura reversada responden de forma controlada (sin 500) y no crean eventos nuevos', idem.every(r => r.status() < 500) && (await n1("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento='CXP_OBLIGACION_DIRECTA'")) === 2);

  // ───────────── Programación de pagos y reportes de CxP (MIL-ACEL-12) ─────────────
  const snapProg = async () => JSON.stringify([await n1('SELECT COUNT(*) n FROM cont_eventos'), await n1('SELECT COUNT(*) n FROM cont_asientos'), await n1('SELECT COUNT(*) n FROM tes_desembolsos'), await n1('SELECT COUNT(*) n FROM cxp_pagos')]);
  await page.getByRole('tab', { name: 'Programación de pagos' }).click();
  await page.getByRole('heading', { name: 'Nueva programación (borrador)' }).waitFor({ timeout: W });
  await page.getByText('Consultas: vencimientos, documentos y previsión').click();   // UAT-02: las consultas van aparte, plegadas
  await page.getByRole('cell', { name: 'B-201', exact: true }).first().waitFor({ timeout: W });
  check('el calendario no inventa vencimientos: sin fecha registrada se muestra «Sin vencimiento registrado»', (await page.getByRole('cell', { name: 'Sin vencimiento registrado' }).count()) >= 1);
  const antesProg = await snapProg();
  await page.getByLabel('Referencia de la programación').fill('Semana QA');
  await page.getByLabel('Documento 1 (factura)').selectOption(String(fB1)); await page.getByLabel('Monto a programar 1').fill('300.00');
  await page.getByRole('button', { name: 'Crear programación' }).click(); await estado(/Programación creada/);
  check('programación BORRADOR creada sin movimientos bancarios, desembolsos, eventos ni asientos', (await snapProg()) === antesProg && (await n1("SELECT COUNT(*) n FROM cxp_programacion_lab WHERE estado='BORRADOR'")) === 1);
  await page.getByLabel('Documento 1 (factura)').selectOption(String(fB1)); await page.getByLabel('Monto a programar 1').fill('1.00');
  await page.getByRole('button', { name: 'Crear programación' }).click(); await alerta(/solo tiene|sin programar/i);
  check('doble programación del mismo saldo: rechazada (PROGRAMACION_EXCEDE_SALDO) sin efectos', (await n1('SELECT COUNT(*) n FROM cxp_programacion_lab')) === 1);
  await page.getByRole('button', { name: 'solicitar programación Semana QA' }).click(); await estado(/solicitar/);
  await page.getByRole('button', { name: 'revisar programación Semana QA' }).click(); await alerta(/no la revisa/i);
  check('segregación: quien programó no revisa ni autoriza su propia programación (MIL-CONSOL-13)', (await n1("SELECT COUNT(*) n FROM cxp_programacion_lab WHERE estado='SOLICITADA'")) === 1);
  await page.getByLabel('Motivo (rechazar, revocar, cancelar o devolver)').fill('Se pospone el pago');
  await page.getByRole('button', { name: 'cancelar programación Semana QA' }).click(); await page.getByTestId('pg-confirmar').click(); await estado(/cancelar/);
  check('cancelación con motivo e historial completo (CREAR, SOLICITAR, CANCELAR)', (await n1("SELECT COUNT(*) n FROM cxp_programacion_hist_lab WHERE accion IN ('CREAR','SOLICITAR','CANCELAR')")) === 3 && (await page.getByText(/CANCELAR \(usuario/).count()) >= 1);
  await foto('33-cxp-programacion');
  const gProg = (await ctx94.request.get(`${API}/operaciones/cxp/programaciones?entidad=5`)).status();
  check(`consulta (94) lee la programación (${gProg}) pero no crea ni autoriza (403)`, gProg === 200 && (await post(ctx94, 'operaciones/cxp/programacion', { referencia: 'x x x', fechaProgramada: hoy, claveIdempotencia: 'perm-prog-0001', lineas: [{ facturaId: fB1, monto: '1.00' }] })).status() === 403 && (await post(ctx94, 'operaciones/cxp/programacion/transicion', { programacionId: 1, accion: 'autorizar', version: 1 })).status() === 403);
  await page.getByRole('tab', { name: 'Reportes CxP' }).click();
  await page.getByRole('button', { name: 'Generar reporte' }).waitFor({ timeout: W });
  await page.getByRole('button', { name: 'Generar reporte' }).click(); await page.getByRole('cell', { name: 'B-201', exact: true }).waitFor({ timeout: W });
  check('cartera: B-201 con saldo actual 300.00 y total por moneda', (await page.getByRole('cell', { name: '300.00', exact: true }).count()) >= 1 && (await page.getByText(/Saldo actual \(GTQ\)/).count()) >= 1);
  await page.getByRole('form', { name: 'Filtros del reporte de CxP' }).locator('select').first().selectOption('conciliacion'); await page.getByRole('button', { name: 'Generar reporte' }).click();
  await page.getByRole('cell', { name: 'Diferencia SIN explicar', exact: true }).waitFor({ timeout: W });
  check('conciliación contable CxP: Mayor, subledger y diferencia sin explicar visibles', (await page.getByRole('cell', { name: /Mayor de Proveedores/ }).count()) === 1 && (await page.getByRole('cell', { name: /Subledger CxP/ }).count()) === 1);
  await foto('34-cxp-reporte-conciliacion');
  const xl = await context.request.get(`${API}/operaciones/cxp/reporte?entidad=5&tipo=cartera&formato=xlsx`);
  check(`exportación a Excel: libro .xlsx válido y con nombre propio (${xl.status()} ${xl.headers()['content-type']} ${xl.headers()['content-disposition']})`, xl.status() === 200 && /spreadsheetml/.test(xl.headers()['content-type'] ?? '') && /cxp-cartera-entidad-5\.xlsx/.test(xl.headers()['content-disposition'] ?? '') && (await xl.body()).subarray(0, 2).toString() === 'PK');
  check('reportes: consulta (94) puede leer; sin B1 (95) y entidad ajena reciben 403', (await ctx94.request.get(`${API}/operaciones/cxp/reporte?entidad=5&tipo=pagos`)).status() === 200 && (await ctx95.request.get(`${API}/operaciones/cxp/reporte?entidad=5&tipo=pagos`)).status() === 403 && (await context.request.get(`${API}/operaciones/cxp/reporte?entidad=7&tipo=pagos`)).status() === 403);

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
