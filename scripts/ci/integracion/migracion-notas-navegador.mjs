// MIL-ACEL-19 P5 — Recorrido de navegador de la migración NEUTRAL (carga, vista previa, rechazo, importación, conciliación, reversión, aislamiento)
// y de las notas de crédito/débito NEUTRALES (crear, certificar con puerto simulado, respuesta perdida, reconciliar, anular, documentos, aislamiento). Solo bases DESECHABLES.
// Local: MN_E2E=SI MN_DB_PORT=3410 PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright/index.mjs MN_E2E_WEBPACK=SI node scripts/ci/integracion/migracion-notas-navegador.mjs
// CI:    MN_E2E=SI MN_DB_PORT=3414 MN_EXIGIR_11_8_9=SI CI=true ...
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { SignJWT } from 'jose';

if (process.env.MN_E2E !== 'SI') throw Error('Solo con MN_E2E=SI contra una base desechable');
const conf = { host: '127.0.0.1', port: Number(process.env.MN_DB_PORT) };
assert(conf.port, 'Falta MN_DB_PORT');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const destino = process.env.MN_E2E_OUT || 'artifacts/migracion-notas-navegador';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-e2e-'));
const PORT = process.env.MN_E2E_PORT || '3162', BASE = `http://127.0.0.1:${PORT}`;
const db = `mn_e2e_${crypto.randomBytes(10).toString('hex')}`, secret = crypto.randomBytes(32).toString('hex');
const c = await mysql.createConnection({ ...conf, user: 'root', password: '', multipleStatements: true });
const result = { ok: false, version: null, tests: [], screenshots: [] };
let next, browser, page, nextLog = '';
const check = (n, cond) => { assert.ok(cond, n); result.tests.push(n); };
const foto = async n => { await page.screenshot({ path: `${out}/${n}.png`, fullPage: true }); result.screenshots.push(`${n}.png`); };
const sql = f => fs.readFileSync(f, 'utf8');

try {
  const [[v]] = await c.query('SELECT VERSION() v'); result.version = v.v;
  if (process.env.MN_EXIGIR_11_8_9 === 'SI') assert.match(v.v, /^11\.8\.9-MariaDB/);
  await c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`));
  await c.query(`USE \`${db}\``);
  const schema = sql('sql/schema.sql');
  const tabla = n => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(';', i) + 1); };
  await c.query(`
    CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB;
    INSERT INTO empresas VALUES(1,'QA','Empresa sintetica','qa',NULL,1,'["contabilidad"]'),(2,'QB','Empresa ajena','qb',NULL,1,'["contabilidad"]');
    CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(80),nombre VARCHAR(100),rol_global VARCHAR(80),activo TINYINT,acceso_todas_empresas TINYINT) ENGINE=InnoDB;
    INSERT INTO usuarios VALUES(93,'conta_qa','Contador sintetico','Contabilidad',1,0),(94,'sinb1_qa','Sin B1','Contabilidad',1,0);
    CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;INSERT INTO usuario_empresa VALUES(93,1),(94,1);
    CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
    INSERT INTO usuario_modulo VALUES(93,NULL,'contabilidad',1,1,1,0),(94,NULL,'contabilidad',1,1,1,0);
    CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;
    CREATE TABLE fact_facturas (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL, estado_admin VARCHAR(20) NOT NULL DEFAULT 'Emitida', monto_total DECIMAL(14,2) NOT NULL, moneda VARCHAR(10) NOT NULL DEFAULT 'GTQ') ENGINE=InnoDB;
  `);
  for (const t of ['cont_entidades', 'cont_cuentas', 'cont_asientos', 'cont_asiento_detalle', 'cont_cxc', 'cont_cxp', 'cont_cuentas_rol', 'cont_eventos']) await c.query(tabla(t));
  await c.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (10,1,'A','Entidad A',1),(11,1,'B','Entidad B',1),(20,2,'X','Otra empresa',1);
    INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'1101','Banco A','Activo'),(1,11,'1101','Banco B','Activo'),(2,20,'1101','Banco X','Activo');
    CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
    CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(12) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;
    INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,10,'2026-12-01','2026-12-31','ABIERTO'),(1,11,'2026-12-01','2026-12-31','ABIERTO');
    INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,10,'ACTIVO',NOW()),(1,11,'ACTIVO',NOW());
    CREATE TABLE cont_cuentas_bancarias (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, banco VARCHAR(120) NOT NULL, alias VARCHAR(120) NOT NULL,
      referencia VARCHAR(60) NULL DEFAULT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', activa TINYINT(1) NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cont_cuenta_bancaria (empresa_id, entidad_id, cuenta_id), UNIQUE KEY uq_cont_cb_ambito (empresa_id, entidad_id, id),
      CONSTRAINT fk_cont_cb_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
      CONSTRAINT fk_cont_cb_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT) ENGINE=InnoDB;
    CREATE TABLE centros_costo (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL, activo TINYINT(1) NOT NULL DEFAULT 1) ENGINE=InnoDB;`);
  await c.query(sql('sql/lab-2026-12-motor-contable-migrate.sql'));
  for (const f of ['lab-2026-12-roles-unificados-migrate.sql', 'lab-2026-12-motor-marca-laboratorio.sql', 'migrate-2026-12-fiscal-fuente-preparada.sql', 'migrate-2026-12-fiscal-version-asignacion.sql', 'migrate-2026-12-fiscal-permisos-b1.sql',
    'lab-2026-12-estados-cierre-migrate.sql', 'lab-2026-12-cierre-guarda-migrate.sql', 'lab-2026-12-migracion-migrate.sql', 'lab-2026-12-centros-costo-migrate.sql', 'lab-2026-12-migracion-neutra-migrate.sql', 'lab-2026-12-agrupadoras-guarda-migrate.sql']) await c.query(sql(`sql/${f}`));
  await c.query(sql('sql/migrate-2026-10-fel-2a-modelo.sql'));
  await c.query(sql('sql/lab-2026-12-notas-fiscales-migrate.sql'));
  // B1: el usuario 93 gestiona/aprueba en las entidades 10 y 11 (sintético); el 94 no tiene asignación.
  await c.query('INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,93,1,94,1,1,1),(1,11,93,1,94,1,1,1)');
  // Facturas SINTÉTICAS emitidas y certificadas (entidad 10) para las notas.
  await c.query("INSERT INTO fact_facturas (id, empresa_id, entidad_id, estado_admin, monto_total) VALUES (501,1,10,'Emitida',1000.00),(502,1,10,'Emitida',500.00)");
  await c.query("INSERT INTO fel_emisores (empresa_id, entidad_id, modo) VALUES (1,10,'TEST')");
  await c.query("INSERT INTO fel_emisor_ambientes (empresa_id, emisor_id, ambiente, proveedor, nit_emisor, nombre_fiscal) SELECT 1, id, 'TEST','MOCK','NIT-PRUEBA','Emisor de prueba' FROM fel_emisores WHERE empresa_id=1");
  for (const [f, k] of [[501, 1], [502, 2]]) await c.query("INSERT INTO fel_documentos (empresa_id, factura_id, emisor_id, entidad_id, ambiente, proveedor, tipo_documento, estado, referencia_emisor, huella_dto, dto_json, autorizacion, serie, numero, fecha_certificacion, creado_por) SELECT 1,?,id,10,'TEST','MOCK','FACTURA','CERTIFICADO',?,?,'{}',?,'FAC-LAB',?,NOW(),93 FROM fel_emisores WHERE empresa_id=1", [f, `00000000-0000-4000-8000-00000000000${k}`, 'a'.repeat(64), `AUT-ORIG-${k}`, String(k)]);

  const env = { ...process.env, DB_HOST: '127.0.0.1', DB_PORT: String(conf.port), DB_USER: 'root', DB_PASSWORD: '', DB_NAME: db, AUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: '1', NOTAS_FISCALES_PUERTO: 'SIMULADO_LABORATORIO' };
  next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', PORT, ...(process.env.MN_E2E_WEBPACK === 'SI' ? ['--webpack'] : [])], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  next.stdout.on('data', d => { nextLog += d; }); next.stderr.on('data', d => { nextLog += d; });
  let ready = false;
  for (let i = 0; i < 120; i++) { if (next.exitCode !== null) throw Error('Next finalizó'); try { await fetch(`${BASE}/login`); ready = true; break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
  assert(ready, 'Next no arrancó');
  const now = Math.floor(Date.now() / 1000);
  const token = (id, username) => new SignJWT({ id, username, rol: 'Contabilidad', accesoTodas: false, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintetica', authAt: now, lastActivityAt: now })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret));
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  await context.addCookies([{ name: 'sitsa_session', value: await token(93, 'conta_qa'), url: BASE }]);
  page = await context.newPage();
  const T = 120000, API = `${BASE}/api/empresas/qa/contabilidad`;
  // Calentamiento de rutas (el servidor de desarrollo compila en el primer uso) con peticiones sin efecto.
  for (const u of ['bancos', 'migracion-neutra/formatos', 'migracion-neutra/lotes?entidad=10', 'migracion-neutra/preparados?entidad=10', 'notas-fiscales/catalogo?entidad=10', 'notas-fiscales/notas?entidad=10', 'notas-fiscales/efectos?entidad=10']) await context.request.get(`${API}/${u}`, { timeout: T });
  for (const u of ['migracion-neutra/inventario?entidad=10', 'migracion-neutra/previsualizar?entidad=10', 'notas-fiscales/notas?entidad=10']) await context.request.post(`${API}/${u}`, { data: {}, timeout: T });
  const [[previo]] = await c.query('SELECT (SELECT COUNT(*) FROM cont_mig_lotes)+(SELECT COUNT(*) FROM fact_notas_lab) n'); check('calentamiento sin efectos', previo.n === 0);

  // ===== MIGRACIÓN =====
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Migración operativa/ }).first().click();
  await page.getByRole('heading', { name: /Migración operativa/ }).waitFor({ timeout: 60000 });
  await page.getByLabel('Entidad fiscal').selectOption('10');
  await page.getByLabel('Formato neutral').waitFor({ timeout: 60000 });
  check('migración: enlace desde Contabilidad y pantalla', true);
  // plantilla descargable
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Plantilla CSV' }).click()]);
  check('migración: plantilla CSV descargable', /plantilla-NEUTRO-CUENTAS-1\.csv/.test(dl.suggestedFilename()));
  // carga con una fila inválida (tipo desconocido) y una duplicada
  const csv = 'codigo,nombre,tipo,codigo_padre,imputable\nG1,Activo corriente,Activo,,N\nG1-1,Caja,Activo,G1,S\nG1-2,Bancos,Activo,G1,S\nG1-3,Inventario,Zzz,G1,S\nG1-2,Bancos duplicada,Activo,G1,S\n';
  await page.getByLabel('Contenido del archivo de origen').fill(csv);
  await page.getByRole('button', { name: 'Inventariar archivo' }).click();
  await page.getByRole('status', { name: 'Inventario de la fuente' }).waitFor({ timeout: 30000 });
  await foto('m01-inventario');
  await page.getByRole('button', { name: 'Validar y previsualizar' }).click();
  await page.getByRole('status', { name: 'Resumen del lote' }).waitFor({ timeout: 30000 });
  const resumen = await page.getByRole('status', { name: 'Resumen del lote' }).innerText();
  check('migración: vista previa con 3 aceptados y 2 rechazados (tipo desconocido y código repetido)', /Aceptados: 3/.test(resumen) && /Rechazados: 2/.test(resumen));
  await page.getByRole('cell', { name: /tipo/i }).first().waitFor({ timeout: 10000 }).catch(() => {});
  check('migración: la vista previa no escribió contabilidad', (await c.query("SELECT COUNT(*) n FROM cont_cuentas WHERE codigo LIKE 'G1%'"))[0][0].n === 0);
  await foto('m02-vista-previa-rechazos');
  const [csvErr] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Informe de errores (CSV)' }).click()]);
  check('migración: informe de errores descargable', /rechazos-lote-\d+\.csv/.test(csvErr.suggestedFilename()));
  // importación autorizada
  await page.getByRole('button', { name: 'Autorizar e importar lote' }).click();
  await page.getByRole('status').filter({ hasText: 'Lote importado y conciliado.' }).waitFor({ timeout: 30000 });
  check('migración: importación escribió 3 cuentas con jerarquía', (await c.query("SELECT COUNT(*) n FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo LIKE 'G1%'"))[0][0].n === 3 && (await c.query('SELECT COUNT(*) n FROM cont_cuentas_jerarquia_lab WHERE entidad_id=10'))[0][0].n === 3);
  check('migración: control COINCIDE tras importar', /COINCIDE/.test(await page.getByRole('status', { name: 'Totales de control' }).innerText()) && !/NO COINCIDE/.test(await page.getByRole('status', { name: 'Totales de control' }).innerText()));
  await foto('m03-importado');
  await page.getByRole('button', { name: 'Conciliar lote' }).click();
  await page.getByRole('status').filter({ hasText: 'Conciliación consultada.' }).waitFor({ timeout: 30000 });
  // aislamiento: la entidad 11 de la MISMA empresa no ve el lote; la empresa ajena y el usuario sin B1 no acceden
  const lotes11 = await (await context.request.get(`${API}/migracion-neutra/lotes?entidad=11`)).json();
  check('migración: la otra entidad no ve el lote', Array.isArray(lotes11.lotes) && lotes11.lotes.length === 0);
  check('migración: empresa ajena denegada', (await context.request.get(`${BASE}/api/empresas/qb/contabilidad/migracion-neutra/lotes?entidad=20`)).status() === 403);
  const sinB1 = await browser.newContext(); await sinB1.addCookies([{ name: 'sitsa_session', value: await token(94, 'sinb1_qa'), url: BASE }]);
  const rsb = await sinB1.request.get(`${API}/migracion-neutra/lotes?entidad=10`);
  check('migración: usuario sin B1 denegado sin datos', rsb.status() >= 400 && !(await rsb.text()).includes('G1'));
  const [[antesInj]] = await c.query('SELECT COUNT(*) n FROM cont_mig_lotes');
  const inj = await context.request.post(`${API}/migracion-neutra/previsualizar?entidad=10`, { data: { formato: 'NEUTRO-CUENTAS-1', tipo: 'csv', texto: 'codigo,nombre,tipo\nZ9,Z,Activo\n', empresaId: 2, entidadId: 20 } });
  const [[despInj]] = await c.query("SELECT COUNT(*) n, SUM(empresa_id=1 AND entidad_id=10) propios FROM cont_mig_lotes");
  check('migración: empresa/entidad inyectadas en el cuerpo se ignoran', inj.status() < 300 && Number(despInj.n) === Number(antesInj.n) + 1 && Number(despInj.propios) === Number(despInj.n));
  // reversión controlada
  await page.getByRole('tab', { name: 'Historial de lotes' }).click();
  await page.getByRole('row', { name: /NEUTRO-CUENTAS-1.*IMPORTADO/ }).first().waitFor({ timeout: 30000 });
  await foto('m04-historial');
  await page.getByRole('row', { name: /IMPORTADO/ }).first().getByRole('button').click();
  await page.getByRole('button', { name: 'Revertir lote' }).click();
  await page.getByRole('status').filter({ hasText: /Lote revertido \(3 registro/ }).waitFor({ timeout: 30000 });
  check('migración: reversión elimina lo importado y deja trazabilidad', (await c.query("SELECT COUNT(*) n FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo LIKE 'G1%'"))[0][0].n === 0 && (await c.query("SELECT COUNT(*) n FROM cont_mig_lotes WHERE estado='REVERTIDO'"))[0][0].n === 1);
  await foto('m05-revertido');

  // ===== MIL-ACEL-20 P1/P4: CxC abiertos (NEUTRO-CXC-ABIERTOS-1) en el motor neutral, con la promoción BLOQUEADA fuera del perfil de laboratorio seguro =====
  const cargarFormato = async (formato, contenido, aceptados, rechazados, etiqueta) => {
    await page.getByRole('tab', { name: 'Cargar y validar' }).click();
    await page.getByLabel('Formato neutral').selectOption(formato);
    await page.getByLabel('Contenido del archivo de origen').fill(contenido);
    await page.getByRole('button', { name: 'Inventariar archivo' }).click();
    await page.getByRole('status', { name: 'Inventario de la fuente' }).waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Validar y previsualizar' }).click();
    await page.getByRole('status', { name: 'Resumen del lote' }).waitFor({ timeout: 30000 });
    const r = await page.getByRole('status', { name: 'Resumen del lote' }).innerText();
    check(`${etiqueta}: vista previa con ${aceptados} aceptados y ${rechazados} rechazados`, new RegExp(`Aceptados: ${aceptados}\\b`).test(r) && new RegExp(`Rechazados: ${rechazados}\\b`).test(r));
    return r;
  };
  const [[asientosAntes]] = await c.query('SELECT COUNT(*) n FROM cont_asientos');
  await cargarFormato('NEUTRO-CLIENTES-1', 'codigo,nombre,nit,estado\nC001,Cliente uno,1234567,ACTIVO\nC002,Cliente dos,7654321,ACTIVO\n', 2, 0, 'clientes');
  await page.getByRole('button', { name: 'Autorizar e importar lote' }).click();
  await page.getByRole('status').filter({ hasText: 'Lote importado y conciliado.' }).waitFor({ timeout: 30000 });
  await cargarFormato('NEUTRO-CXC-ABIERTOS-1',
    'cliente,documento,fecha,vencimiento,saldo,moneda\nC001,F-100,2026-11-01,2026-11-30,1500.50,GTQ\nC002,F-101,2026-11-05,2026-12-05,250.00,GTQ\nC999,F-102,2026-11-05,2026-12-05,10.00,GTQ\nC001,F-103,2026-11-05,,10.00,GTQ\nC001,F-104,2026-11-05,2026-12-05,10.00,USD\n', 2, 3, 'CxC abiertos');
  await foto('m06-cxc-abiertos-vista-previa');
  await page.getByRole('button', { name: 'Autorizar e importar lote' }).click();
  await page.getByRole('status').filter({ hasText: 'Lote importado y conciliado.' }).waitFor({ timeout: 30000 });
  const [[prepCxc]] = await c.query("SELECT COUNT(*) n, COALESCE(SUM(monto),0) m FROM cont_mig_preparados_lab WHERE empresa_id=1 AND entidad_id=10 AND clase='CXC_ABIERTO'");
  check('CxC abiertos: 2 documentos preparados por 1750.50 con identidad estable CXCA:<cliente>|<documento>', Number(prepCxc.n) === 2 && Number(prepCxc.m) === 1750.5 && (await c.query("SELECT COUNT(*) n FROM cont_mig_preparados_lab WHERE clase='CXC_ABIERTO' AND JSON_UNQUOTE(JSON_EXTRACT(datos,'$.identidad'))='CXCA:C001|F-100'"))[0][0].n === 1);
  const [[asientosDesp]] = await c.query('SELECT COUNT(*) n FROM cont_asientos');
  check('CxC abiertos: preparar no contabiliza (sin asientos nuevos)', Number(asientosDesp.n) === Number(asientosAntes.n));
  await page.getByRole('tab', { name: 'Preparados y promoción' }).click();
  await page.getByText(/NO son cartera operativa/).first().waitFor({ timeout: 30000 });
  await foto('m07-cxc-abiertos-preparados');
  check('CxC abiertos: la pantalla advierte que no son cartera operativa', true);
  const prom = await context.request.post(`${API}/migracion-neutra/preparados/promover?entidad=10`, { data: { clase: 'CXC_ABIERTO', autorizo: true } });
  const [[promovidos]] = await c.query("SELECT COUNT(*) n FROM cont_mig_preparados_lab WHERE clase='CXC_ABIERTO' AND promovido=1");
  check('CxC abiertos: la promoción queda BLOQUEADA fuera del perfil seguro de laboratorio y no deja efectos parciales', prom.status() >= 400 && Number(promovidos.n) === 0);
  const rev = await context.request.post(`${API}/migracion-neutra/preparados/revertir-promocion?entidad=10`, { data: { clase: 'CXC_ABIERTO', autorizo: true, motivo: 'prueba de bloqueo' } });
  check('CxC abiertos: la reversión sin promoción previa no altera nada', rev.status() < 500 && Number((await c.query("SELECT COUNT(*) n FROM cont_mig_preparados_lab WHERE clase='CXC_ABIERTO'"))[0][0].n) === 2);
  const ajeno = await (await (await browser.newContext()).request.get(`${BASE}/api/empresas/qa/contabilidad/migracion-neutra/preparados?entidad=10`)).status();
  check('CxC abiertos: sin sesión no se listan preparados', ajeno >= 300);

  // ===== NOTAS DE CRÉDITO/DÉBITO =====
  await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByRole('link', { name: /Notas de crédito y débito/ }).first().click();
  await page.getByRole('heading', { name: /Notas de crédito y débito/ }).waitFor({ timeout: 60000 });
  await page.getByLabel('Entidad fiscal').selectOption('10');
  await page.getByRole('tab', { name: 'Nueva nota' }).click();
  await page.getByLabel('Id de la factura').fill('501');
  await page.getByRole('button', { name: 'Ver saldo acreditable' }).click();
  await page.getByRole('status').filter({ hasText: /acreditable Q1000\.00/ }).waitFor({ timeout: 30000 });
  await foto('n01-saldo');
  const crear = async (tipo, monto, motivo) => {
    await page.getByRole('tab', { name: 'Nueva nota' }).click();
    await page.getByLabel('Id de la factura').fill('501'); await page.getByLabel('Tipo de nota').selectOption(tipo);
    await page.getByLabel('Monto de la nota').fill(monto); await page.getByLabel('Motivo de la nota').fill(motivo);
    await page.getByRole('button', { name: 'Crear nota (borrador)' }).click();
    await page.getByRole('heading', { name: /^Nota \d+ — BORRADOR$/ }).waitFor({ timeout: 30000 });
  };
  // monto que excede → rechazo visible
  await page.getByLabel('Monto de la nota').fill('1500.00'); await page.getByLabel('Motivo de la nota').fill('Excede el saldo');
  await page.getByRole('button', { name: 'Crear nota (borrador)' }).click();
  await page.locator('p[role="alert"]').filter({ hasText: /excede el saldo acreditable/ }).waitFor({ timeout: 30000 });
  check('notas: el monto que excede la factura se rechaza y es visible', (await c.query('SELECT COUNT(*) n FROM fact_notas_lab'))[0][0].n === 0);
  // NC normal (…00): certifica y publica el efecto
  await crear('NOTA_CREDITO', '100.00', 'Descuento por volumen');
  await page.getByRole('button', { name: 'Certificar (simulado)' }).click();
  await page.getByRole('heading', { name: /CERTIFICADA$/ }).waitFor({ timeout: 30000 });
  check('notas: certificada con efecto PENDIENTE para cartera y sin tocar saldos', (await c.query("SELECT efecto, estado FROM fact_notas_efectos_lab")).flat().length >= 1 && (await c.query("SELECT COUNT(*) n FROM fact_notas_efectos_lab WHERE efecto='APLICAR_NC_CXC' AND estado='PENDIENTE'"))[0][0].n === 1);
  const [xml] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Descargar XML/ }).click()]);
  check('notas: XML sintético descargable', /nota-\d+\.xml/.test(xml.suggestedFilename()));
  await foto('n02-certificada');
  // Respuesta perdida (…13): INCIERTA → reconciliar → CERTIFICADA sin duplicar
  await crear('NOTA_CREDITO', '50.13', 'Respuesta perdida de prueba');
  await page.getByRole('button', { name: 'Certificar (simulado)' }).click();
  await page.getByRole('heading', { name: /INCIERTA$/ }).waitFor({ timeout: 30000 });
  check('notas: respuesta perdida deja la nota INCIERTA y no ofrece reenviar', (await page.getByRole('button', { name: 'Certificar (simulado)' }).count()) === 0);
  await foto('n03-incierta');
  await page.getByRole('button', { name: 'Reconciliar con el certificador' }).click();
  await page.getByRole('heading', { name: /CERTIFICADA$/ }).waitFor({ timeout: 30000 });
  check('notas: la reconciliación recupera la certificación y publica UN efecto', (await c.query("SELECT COUNT(*) n FROM fact_notas_efectos_lab WHERE efecto='APLICAR_NC_CXC'"))[0][0].n === 2);
  // Rechazo (…66)
  await crear('NOTA_DEBITO', '10.66', 'Rechazo simulado');
  await page.getByRole('button', { name: 'Certificar (simulado)' }).click();
  await page.getByRole('heading', { name: /RECHAZADA$/ }).waitFor({ timeout: 30000 });
  check('notas: el rechazo es terminal y no publica efecto', (await c.query("SELECT COUNT(*) n FROM fact_notas_efectos_lab WHERE efecto='CARGAR_ND_CXC'"))[0][0].n === 0);
  // Anulación de la primera NC certificada (efecto aún PENDIENTE → CANCELADO)
  await page.getByRole('tab', { name: 'Notas' }).click();
  await page.getByLabel('Filtrar por estado').selectOption('CERTIFICADA');
  await page.getByRole('row', { name: /100\.00/ }).getByRole('button').click();
  await page.getByLabel('Motivo de anulación').fill('Error de captura');
  await page.getByRole('button', { name: 'Anular nota' }).click();
  await page.getByRole('heading', { name: /ANULADA$/ }).waitFor({ timeout: 30000 });
  check('notas: la anulación cancela el efecto aún no aplicado', (await c.query("SELECT COUNT(*) n FROM fact_notas_efectos_lab WHERE estado='CANCELADO'"))[0][0].n === 1);
  // Anulación con respuesta perdida (…13): queda «anulación incierta», se reconcilia sin duplicar.
  await page.getByLabel('Filtrar por estado').selectOption('CERTIFICADA');
  await page.getByRole('row', { name: /50\.13/ }).getByRole('button').click();
  await page.getByLabel('Motivo de anulación').fill('Anulación con respuesta perdida');
  await page.getByRole('button', { name: 'Anular nota' }).click();
  await page.getByText(/anulación incierta: reconcilie/).waitFor({ timeout: 30000 });
  await foto('n04b-anulacion-incierta');
  await page.getByRole('button', { name: 'Reconciliar con el certificador' }).click();
  await page.getByRole('heading', { name: /ANULADA$/ }).waitFor({ timeout: 30000 });
  check('notas: anulación con respuesta perdida se reconcilia y cancela el efecto', (await c.query("SELECT COUNT(*) n FROM fact_notas_efectos_lab WHERE estado='CANCELADO'"))[0][0].n === 2);
  await page.getByRole('table', { name: 'Historial de la nota' }).waitFor();
  check('notas: el historial muestra las transiciones', (await page.getByRole('table', { name: 'Historial de la nota' }).getByRole('row').count()) >= 4);
  await foto('n04-anulada');
  await page.getByRole('tab', { name: 'Efectos para cartera' }).click();
  await page.getByText('No hay efectos pendientes.').waitFor({ timeout: 30000 });
  check('notas: bandeja sin efectos pendientes tras anular (nada aplicado a cartera)', true);
  await page.getByLabel('Estado del efecto').selectOption('CANCELADO');
  await page.getByRole('table').first().waitFor({ timeout: 30000 });
  await foto('n05-efectos');
  // Aislamiento y permisos de notas
  check('notas: empresa ajena denegada', (await context.request.get(`${BASE}/api/empresas/qb/contabilidad/notas-fiscales/notas?entidad=20`)).status() === 403);
  const rn = await sinB1.request.get(`${API}/notas-fiscales/notas?entidad=10`);
  check('notas: usuario sin B1 denegado sin datos', rn.status() >= 400 && !(await rn.text()).includes('Descuento'));
  const rc = await sinB1.request.post(`${API}/notas-fiscales/notas?entidad=10`, { data: { facturaId: 502, tipo: 'NOTA_CREDITO', monto: '1.00', motivo: 'Sin permiso B1', claveIdempotencia: 'sin-permiso-0001' } });
  check('notas: crear sin B1 se rechaza sin efectos', rc.status() >= 400 && (await c.query("SELECT COUNT(*) n FROM fact_notas_lab WHERE factura_id=502"))[0][0].n === 0);
  const ent11 = await context.request.post(`${API}/notas-fiscales/notas?entidad=11`, { data: { facturaId: 501, tipo: 'NOTA_CREDITO', monto: '1.00', motivo: 'Otra entidad', claveIdempotencia: 'otra-entidad-0001' } });
  check('notas: factura de otra entidad no se ve ni se acredita', ent11.status() === 404 && (await c.query("SELECT COUNT(*) n FROM fact_notas_lab WHERE entidad_id=11"))[0][0].n === 0);
  result.ok = true;
} catch (e) {
  result.error = String(e?.stack || e);
  try { result.dump = { lotes: (await c.query('SELECT id,formato,estado FROM cont_mig_lotes'))[0], notas: (await c.query('SELECT id,estado FROM fact_notas_lab'))[0] }; } catch (x) { result.dumpError = String(x); }
  if (page) await page.screenshot({ path: `${out}/error.png`, fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (next) next.kill('SIGTERM');
  if (/^mn_e2e_[a-f0-9]{20}$/.test(db)) await c.query(`DROP DATABASE IF EXISTS \`${db}\``);
  await c.end();
  if (!result.ok) result.next_log_tail = nextLog.slice(-3000);
  fs.writeFileSync(`${out}/resultado.json`, JSON.stringify(result, null, 2));
  fs.mkdirSync(destino, { recursive: true }); fs.cpSync(out, destino, { recursive: true });
  console.log(JSON.stringify({ ok: result.ok, pruebas: result.tests.length, capturas: result.screenshots.length, error: result.error?.split('\n')[0] }));
}
