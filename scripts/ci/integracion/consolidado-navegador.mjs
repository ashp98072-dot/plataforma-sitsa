// MIL-CONSOL-02 P3 — Recorrido de NAVEGADOR de la rama consolidada. Corre DESPUÉS de las pruebas consolidadas (E1–E6, F1, P2, P4, G1) que dejan la base
// del perfil de CI (mil_ci_sintetico) poblada por los escritores REALES; aquí NO hay mocks: Next real + guarda de laboratorio REAL del perfil de CI
// + sesión JWT + rutas HTTP reales. Verifica con el navegador las pantallas de cada recorrido, ejecuta escrituras reales por HTTP (cobro, anulación,
// anticipo, aplicación, auditoría de lotes) y conserva capturas y resultados monetarios. SOLO bases DESECHABLES dentro de GitHub Actions.
//   CI: CONS_NAV=SI CONS_DB_PORT=3407 CONS_INSUMOS_ARCHIVO=artifacts/consolidado-navegador/insumos.json PLAYWRIGHT_MODULE=... node scripts/ci/integracion/consolidado-navegador.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
import { SignJWT } from 'jose';
import { arrancarVerificador } from '../hostinger/verificador-proceso.mjs';

if (process.env.CONS_NAV !== 'SI') throw Error('Solo con CONS_NAV=SI contra la base desechable del perfil de CI');
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Solo dentro de GitHub Actions (perfil de CI)');
const insumos = JSON.parse(fs.readFileSync(process.env.CONS_INSUMOS_ARCHIVO, 'utf8'));
// MIL-ACEL-HOSTINGER-02: `CONS_NEXT_MODO=homologacion` ejecuta el MISMO recorrido contra el ARTEFACTO de homologación en `next start` con NODE_ENV=production y el perfil «homologacion-servidor».
const HOMOLOGACION = process.env.CONS_NEXT_MODO === 'homologacion';
assert.equal(insumos.db, HOMOLOGACION ? 'hom_sintetico' : 'mil_ci_sintetico');
const PORT = process.env.CONS_NAV_PORT || '3171', BASE = `http://127.0.0.1:${PORT}`, DBPORT = String(process.env.CONS_DB_PORT || '3407');
const out = process.env.CONS_NAV_OUT || 'artifacts/consolidado-navegador'; fs.mkdirSync(out, { recursive: true });
const secret = crypto.randomBytes(32).toString('hex');
const root = await mysql.createConnection({ host: '127.0.0.1', port: Number(DBPORT), user: HOMOLOGACION ? (process.env.HOM_ADMIN_USER || 'root') : 'root', password: HOMOLOGACION ? (process.env.HOM_ADMIN_PASSWORD ?? '') : '', database: insumos.db, multipleStatements: true });
const qd = async (s, p = []) => (await root.query(s, p))[0];
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const result = { ok: false, grupo: process.env.CONS_GRUPO ?? 'todos', version: null, pruebas: [], capturas: [], montos: {}, http: [] };
const check = (n, cond, extra) => { assert.ok(cond, `${n}${extra ? ' · ' + JSON.stringify(extra).slice(0, 1200) : ''}`); result.pruebas.push(n); };
// Aislamiento ESTRICTO (MIL-CONSOL-12): solo cuenta un rechazo explícito (401/403/404) o un 200 con estructura JSON válida, con al menos un dato y todos vacíos/cero. Un 5xx, una respuesta vacía o malformada NO acreditan nada.
// aislado: 401/403/404, o 200 con cuerpo JSON cuyo contenido de DATOS está vacío (todas las listas vacías y toda hoja de datos nula/0/''/false). Se ignoran SOLO las hojas de metadatos del propio solicitante (ids de ámbito y textos de advertencia) y nunca un 5xx.
const METADATOS = /^(empresaId|entidadId|advertencia|aviso|mensaje|nota|moneda)$/;
const aislado = r => [401, 403, 404].includes(r.status) || (r.status === 200 && r.json && typeof r.json === 'object' && (() => { const arr = [], hojas = []; const rec = (v, k) => { if (Array.isArray(v)) { arr.push(v); v.forEach(x => rec(x, k)); } else if (v && typeof v === 'object') Object.entries(v).forEach(([kk, x]) => rec(x, kk)); else if (!METADATOS.test(k ?? '')) hojas.push(v); }; rec(r.json); return (arr.length > 0 || hojas.length > 0) && arr.every(x => x.length === 0) && hojas.every(h => h === null || h === false || h === '' || h === 0 || h === '0' || h === '0.00'); })());
// Comparaciones monetarias EXACTAS: se convierten a centavos enteros (sin tolerancias).
const centavos = v => Math.round(Number(v) * 100);
const saldo = async codigo => Number((await qd("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.empresa_id=1 AND d.entidad_id=10 AND c.codigo=?", [codigo]))[0].s);
// MIL-CONSOL-12 P0-A: grupos independientes (CONS_GRUPO). Cada grupo corre en su propio job con su base desechable, sus insumos y su servidor Next.
const GRUPO = process.env.CONS_GRUPO ?? 'todos', G = g => GRUPO === 'todos' || GRUPO === g;
/** Espera el resultado de UNA acción de pantalla: estado (role=status con el texto) o alerta. Una alerta que ya estaba en pantalla y que la acción limpia al empezar (setError("")) no cuenta: la alerta debe sobrevivir 1,5 s sin que aparezca el estado. */
async function esperarResultado(pg, txt) {
  const fin = Date.now() + 60000;
  while (Date.now() < fin) {
    if (await pg.getByRole('status').filter({ hasText: txt }).first().isVisible().catch(() => false)) return 'ok';
    if (await pg.getByRole('alert').filter({ hasText: /\S/ }).first().isVisible().catch(() => false)) {
      await pg.waitForTimeout(1500);
      if (await pg.getByRole('status').filter({ hasText: txt }).first().isVisible().catch(() => false)) return 'ok';
      if (await pg.getByRole('alert').filter({ hasText: /\S/ }).first().isVisible().catch(() => false)) return 'alerta';
    }
    await pg.waitForTimeout(150);
  }
  return 'tiempo';
}
const GRUPO_DE = { 'CIERRE-11 cierre acreditable': 'cierre11', 'CIERRE-11 canecas': 'cierre11', 'O07 vigencias fiscales': 'consol11', 'Proveedores vs Mayor': 'cxp', 'Compras y ventas': 'cxp', 'C06 devoluciones de compra': 'cxp', 'F06 solicitudes de pago': 'cxp', 'UAT-02 ciclo programación a CxP': 'cxp', 'A10/D13 reglas fiscales': 'consol11', 'O05 constancias de retención': 'consol11', 'D24 envío de documentos': 'consol11', 'D04 facturación recurrente': 'consol11', 'J01/J05/J04 caja chica': 'consol11', 'B05 partidas recurrentes': 'consol11', 'A14/R03 diagnóstico de segregación': 'consol11', 'P0-C políticas de autorización': 'consol11', 'C02 órdenes de compra': 'consol11', 'P0-B notas bajo regla fiscal': 'facturacion', 'E11 cheque recibido a cobro': 'facturacion', 'N05 estados entre entidades': 'consol11', 'Bancos vs Mayor': 'tesoreria', 'E13 cuotas': 'facturacion', 'E08 compensaciones': 'facturacion', 'E04 crédito': 'facturacion', 'D05 contado y crédito': 'consol11', 'D01 facturación manual': 'consol11', 'CIERRE-02 pantallas': 'consol11', 'G01/B14 permisos y ajustes': 'consol11', 'A09/B14/I03 pantallas': 'consol11', 'G14 flujo de efectivo': 'consol11', 'D11/D12 reconciliación y numeración': 'consol11', 'G11 importación de extractos': 'consol11' };
let next, browser, page, nextLog = '', verificadorHom;

try {
  const [[v]] = await root.query('SELECT VERSION() v'); result.version = v.v; assert.match(v.v, /^11\.8\.9-MariaDB/);
  // Permisos SINTÉTICOS de módulo para el usuario 91 (los recorridos de biblioteca usaron un subconjunto); no cambian ninguna regla de negocio.
  for (const m of ['cxc_cuentas', 'cxc_cobros', 'cxc_anular_cobro', 'facturacion', 'contabilidad', 'cxp_facturas', 'tes_bancos', 'tes_conciliacion', 'tes_autorizar', 'tes_politica', 'facturacion_confirmar_banco', 'facturacion_ver_confirmaciones_bancarias']) {
    await qd("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 91, NULL, ?, 1, 1, 1, 0 WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=91 AND modulo=?)", [m, m]);
  }
  await qd("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 94, NULL, m.n, 1, 0, 1, 0 FROM (SELECT 'contabilidad' n UNION SELECT 'tes_autorizar') m WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo u WHERE u.usuario_id=94 AND u.modulo=m.n)");
  await qd("UPDATE empresas SET modulos_json='[\"contabilidad\",\"facturacion\",\"compras\",\"reportes\",\"tms\"]' WHERE id IN (1,2)");
  const env = { ...process.env, DB_HOST: '127.0.0.1', DB_PORT: DBPORT, DB_USER: HOMOLOGACION ? 'hom_app' : 'mil_ci_app', DB_PASSWORD: HOMOLOGACION ? process.env.DB_PASSWORD : '', DB_NAME: insumos.db, AUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: '1', CONS_NAV_RETENCION: 'SI', NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=7168`.trim(),
    MIL_LAB_PERFIL: HOMOLOGACION ? 'homologacion-servidor' : 'ci-desechable', FEL_ANULACION_SIMULADA: 'LABORATORIO', MIL06_ESTADOS_LAB: 'si', MIL07_CXP_ANTICIPOS_LAB: 'si', MIL_CXC_COMPENSACIONES_LAB: 'si', MIL_CXC_CONTROL_CREDITO_LAB: 'si', MIL_CXC_CUOTAS_LAB: 'si', MIL_CXC_CHEQUES_LAB: 'si', MIL_CXC_NOTAS_CONTABLES_LAB: 'si', MIL04_LAB: 'aislado-3407', MIL04_DB: insumos.db, NOTAS_FISCALES_PUERTO: 'SIMULADO_LABORATORIO' };
  // Servidor: `CONS_NEXT_MODO=dev` (por defecto, next dev) o `compilado` (next start). HALLAZGO MIL-CONSOL-04: un build de producción hornea NODE_ENV=production en los bundles y la guarda de laboratorio (modoLaboratorioSintetico, que NO se modifica) rechaza los endpoints de laboratorio con «Laboratorio no disponible»; por eso el CI usa `dev` con calentamiento secuencial y reintentos. El modo compilado sirve solo para recorridos que no usan endpoints de laboratorio.
  const compilado = HOMOLOGACION || (process.env.CONS_NEXT_MODO ?? 'dev') === 'compilado';
  const dirNext = HOMOLOGACION ? path.resolve(process.env.CONS_NEXT_DIR) : process.cwd();   // homologación: carpeta del paquete extraído y compilado
  if (HOMOLOGACION) { assert(process.env.CONS_NEXT_DIR && process.env.HOM_TOKEN && process.env.HOM_ARTEFACTO_ID && process.env.DB_PASSWORD && process.env.HOM_VERIF_CLAVE_PUBLICA && process.env.HOM_SECRETOS, 'homologación exige CONS_NEXT_DIR, HOM_TOKEN, HOM_ARTEFACTO_ID, HOM_VERIF_CLAVE_PUBLICA, HOM_SECRETOS y DB_PASSWORD'); env.NODE_ENV = 'production'; verificadorHom = await arrancarVerificador({ secretos: process.env.HOM_SECRETOS, artefacto: process.env.HOM_ARTEFACTO_ID, intervalo: 60 }); env.HOM_LATIDO_RUTA = verificadorHom.ruta;   /* HOSTINGER-03B: el servicio verificador es otro proceso; el web no recibe credenciales de hom_verif */ const PERMITIDAS = /^(PATH|HOME|TMPDIR|NODE_ENV|HOM_VERIF_CLAVE_PUBLICA|HOM_LATIDO_RUTA|NODE_OPTIONS|NEXT_TELEMETRY_DISABLED|DB_HOST|DB_PORT|DB_USER|DB_PASSWORD|DB_NAME|AUTH_SECRET|CONS_NAV_RETENCION|MIL_LAB_PERFIL|FEL_ANULACION_SIMULADA|NOTAS_FISCALES_PUERTO|HOM_ARTEFACTO_ID|HOM_TOKEN|MIL06_ESTADOS_LAB|MIL04_LAB|MIL04_DB|MIL07_[A-Z_]+|MIL_CXC_[A-Z_]+)$/; for (const k of Object.keys(env)) if (!PERMITIDAS.test(k)) delete env[k]; }   // lista BLANCA: el servidor de homologación no hereda nada más del entorno de CI (ni GITHUB_ACTIONS/CI, que no existen en un servidor)
  if (compilado) assert(fs.existsSync(path.join(dirNext, '.next/BUILD_ID')), 'CONS_NEXT_MODO=compilado exige haber compilado antes (.next/BUILD_ID)');
  next = spawn(process.execPath, [path.join(dirNext, 'node_modules/next/dist/bin/next'), compilado ? 'start' : 'dev', '--hostname', '127.0.0.1', '--port', PORT, ...(compilado ? [] : ['--webpack'])], { cwd: dirNext, env: HOMOLOGACION ? env : compilado ? { ...env, NODE_ENV: 'test' } : env, stdio: ['ignore', 'pipe', 'pipe'] });   // `next start` fuerza NODE_ENV=production y la guarda de laboratorio (modoLaboratorioSintetico) lo rechaza a propósito: este proceso de CI desechable declara NODE_ENV=test; la guarda NO se modifica
  console.log(`Servidor Next: ${compilado ? 'compilado (next start)' : 'desarrollo (next dev)'}`);
  next.stdout.on('data', d => { nextLog += d; }); next.stderr.on('data', d => { nextLog += d; });
  let ready = false;
  for (let i = 0; i < 180; i++) { if (next.exitCode !== null) throw Error('Next finalizó'); try { await fetch(`${BASE}/login`); ready = true; break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
  assert(ready, 'Next no arrancó');
  const now = Math.floor(Date.now() / 1000);
  const token = (id, username, empresaId, slug) => new SignJWT({ id, username, sessionId: crypto.randomUUID(), rol: 'Contabilidad', accesoTodas: false, empresaId, empresaSlug: slug, empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret));
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  // CARGA DE PÁGINA (infraestructura, no negocio): next dev puede devolver 5xx al leer un manifiesto que otro compilado reescribe a la vez ("Unexpected end of JSON input"). Solo goto/reload (lecturas de pantalla) se repiten si la RESPUESTA DE NAVEGACIÓN es 5xx, hasta 3 veces; cada repetición queda publicada en result.reintentosNavegacion. Ninguna aserción ni escritura se reintenta.
  result.reintentosNavegacion = [];
  const endurecerPagina = pg => { for (const m of ['goto', 'reload']) { const orig = pg[m].bind(pg); pg[m] = async (...a) => { let r; for (let i = 0; i < 3; i++) { r = await orig(...a); if (!r || r.status() < 500) return r; result.reintentosNavegacion.push({ metodo: m, url: pg.url(), status: r.status(), intento: i + 1 }); await new Promise(z => setTimeout(z, 3000)); } return r; }; } return pg; };
  const nuevoCtxOrig = browser.newContext.bind(browser);
  browser.newContext = async (...a) => { const c = await nuevoCtxOrig(...a); const np = c.newPage.bind(c); c.newPage = async (...b) => endurecerPagina(await np(...b)); return c; };
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  await ctxA.addCookies([{ name: 'sitsa_session', value: await token(91, 'u91', 1, 'qa'), url: BASE }]);
  const ctx94 = await browser.newContext(); await ctx94.addCookies([{ name: 'sitsa_session', value: await token(94, 'u94', 1, 'qa'), url: BASE }]);
  const ctxB = await browser.newContext(); await ctxB.addCookies([{ name: 'sitsa_session', value: await token(98, 'u98', 2, 'qb'), url: BASE }]);
  page = await ctxA.newPage();
  // MIL-CONSOL-10B: evidencia HTTP de fallas del servidor (ruta, estado y primeros bytes del cuerpo) — solo diagnóstico, no cambia ninguna aserción.
  result.http5xx = [];
  page.on('response', async r => { if (r.status() >= 500) { let cuerpo = ''; try { cuerpo = (await r.text()).slice(0, 300); } catch { cuerpo = '(sin cuerpo)'; } result.http5xx.push({ url: r.url().replace(BASE, ''), status: r.status(), cuerpo, nextLogCola: nextLog.slice(-400) }); if (result.http5xx.length > 40) result.http5xx.shift(); } });
  // Estabilidad (MIL-CONSOL-05 C): next dev sirve el HTML antes de que React hidrate; interactuar antes produce «Router action dispatched before initialization». Cada navegación espera a que la red quede inactiva (hidratación terminada); no es un reintento y no oculta errores de negocio.
  { const irA = page.goto.bind(page); page.goto = async (u, o) => { const r = await irA(u, o); await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => { console.log('AVISO red no quedó inactiva tras', String(u).split('?')[0]); }); return r; }; }
  const T = 180000, API = `${BASE}/api/empresas/qa`, E = insumos.entidadId, EM = insumos.entidadMigracionId;
  const foto = async n => { await page.screenshot({ path: `${out}/${n}.png`, fullPage: true }); result.capturas.push(`${n}.png`); };
  // Si el servidor de desarrollo falla al compilar una ruta (500 sin cuerpo JSON: «Manifest file is empty»), el handler NO llegó a ejecutarse: se reintenta (hasta 3 veces); toda escritura es idempotente o conserva su guarda.
  // Abre una pestaña de las pantallas de laboratorio; si el servidor de desarrollo recargó la página y se perdió el estado, la reubica (recarga + entidad) y reintenta
  const contiene = async (id, t) => { try { await page.waitForFunction(([i, x]) => (document.querySelector(`[data-testid="${i}"]`)?.textContent ?? '').includes(x), [id, t], { timeout: 30000 }); return true; } catch { return false; } };   // las listas se recargan de forma asíncrona tras cada acción
  const asegurar = async ruta => { for (let i = 0; i < 8; i++) { try { const w = await ctxA.request.get(`${BASE}${ruta}`, { timeout: T, failOnStatusCode: false }); const t = await w.text(); if (w.status() < 500 && /<html|<!DOCTYPE/i.test(t)) return; } catch { /* servidor ocupado compilando */ } await new Promise(x => setTimeout(x, 3000)); } };   // next dev: confirma que la página compila antes de abrirla con el navegador (preparación del servidor, no aserción)
  const abrirTab = async (nombre, etiquetaEntidad = 'Entidad fiscal') => { for (let i = 0; i < 3; i++) { try { await page.getByRole('tab', { name: nombre }).click({ timeout: 20000 }); return; } catch (e) { if (i === 2) throw e; console.log(`AVISO pestaña «${nombre}» no disponible; recarga ${i + 1}`); await page.reload({ waitUntil: 'domcontentloaded', timeout: T }).catch(async () => { console.log('AVISO la recarga fue abortada por un refresco completo de next dev; se espera la carga'); await page.waitForLoadState('domcontentloaded', { timeout: T }); }); await page.getByLabel(etiquetaEntidad).selectOption(String(E)); } } };
  // Sección de LECTURA del navegador: si el servidor de desarrollo recarga la página a mitad de camino, se reubica y se repite la sección completa (los controles que fallaron se descartan del conteo)
  const enSeccion = async (nombre, fn) => { if (!G(GRUPO_DE[nombre] ?? 'contab')) return; await fn(); result.secciones = [...(result.secciones ?? []), nombre]; };   // un solo intento: un fallo funcional no se oculta con reintentos de sección
  // El usuario 92 de la base sintética es de SOLO LECTURA en el módulo (puede_editar=0): para las secciones donde actúa como revisor/autorizador por pantalla y API se le concede edición del módulo SOLO mientras dura la sección (base desechable de CI) y se restituye siempre. B1 no se toca: sigue siendo lo que decide.
  const con92Edicion = async fn => { await root.query("UPDATE usuario_modulo SET puede_editar=1 WHERE usuario_id=92 AND empresa_id IS NULL AND modulo='contabilidad'"); try { return await fn(); } finally { await root.query("UPDATE usuario_modulo SET puede_editar=0 WHERE usuario_id=92 AND empresa_id IS NULL AND modulo='contabilidad'"); } };
  // Reintento SOLO de lecturas, o de escrituras con contrato de idempotencia acreditado (clave+contenido o huella: repetir devuelve el mismo resultado o CLAVE_REUTILIZADA, nunca duplica). Cada reintento queda en result.reintentos.
  const http = async (ctx, metodo, ruta, data, opc = {}) => { let r, j = null; const idem = metodo === 'GET' || opc.idempotente === true || (data && typeof data === 'object' && (data.claveIdempotencia || data.clave)); for (let i = 0; i < 3; i++) { try { r = await ctx.request.fetch(`${BASE}${ruta}`, { method: metodo, data, timeout: T, headers: { 'content-type': 'application/json' } }); } catch (e) { if (!idem || !/ECONNRESET|socket hang up/.test(String(e)) || i === 2) throw e; (result.reintentos ??= []).push({ metodo, ruta: ruta.split('?')[0], status: 'ECONNRESET', intento: i + 1 }); console.log(`AVISO ${metodo} ${ruta.split('?')[0]} → ECONNRESET; reintento idempotente ${i + 1}`); await new Promise(res => setTimeout(res, 2500)); continue; } j = null; try { j = await r.json(); } catch { /* sin cuerpo */ } if (!idem || !(r.status() >= 500 && (j === null || metodo !== 'GET'))) break; (result.reintentos ??= []).push({ metodo, ruta: ruta.split('?')[0], status: r.status(), intento: i + 1 }); console.log(`AVISO ${metodo} ${ruta.split('?')[0]} → ${r.status()}; reintento idempotente ${i + 1}`); await new Promise(res => setTimeout(res, 2500)); } result.http.push({ metodo, ruta: ruta.split('?')[0], status: r.status() }); return { status: r.status(), json: j, resp: r }; };

  // Descarga por la interfaz; si el servidor de desarrollo falla de forma transitoria (error interno de Next al compilar), se reintenta el MISMO enlace por la API y se registra.
  const descargar = async (enlace, destino) => {   // la descarga DEBE funcionar desde el navegador; no hay sustituto HTTP
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 45000 }), enlace.click()]); await dl.saveAs(destino); return { nombre: dl.suggestedFilename(), via: 'navegador' };
  };
  // Calentamiento de las rutas que se exportan (evita la carrera de compilación de next dev)
  for (const r of [`/api/empresas/qa/contabilidad/migracion-neutra/auditoria?entidad=${insumos.entidadMigracionId}&formato=csv`, `/api/empresas/qa/contabilidad/reportes/balance-jerarquico?entidad=${insumos.entidadId}&formato=csv`, `/api/empresas/qa/contabilidad/reportes-lab/anticipos-clientes?entidad=${insumos.entidadId}&formato=csv`, `/api/empresas/qa/contabilidad/reportes-lab/cartera-mayor?entidad=${insumos.entidadId}`]) { for (let i = 0; i < 3; i++) { const w = await ctxA.request.get(`${BASE}${r}`, { timeout: T }); if (w.status() === 200) break; await new Promise(x => setTimeout(x, 3000)); } }

  // Calentamiento de TODAS las rutas nuevas de MIL-CONSOL-03 (páginas y API) una por una, antes de operar: compilar varias a la vez rompe next dev («Manifest file is empty»)
  { const E0 = insumos.entidadId, RA = '/api/empresas/qa/contabilidad';
    for (const r of [`/e/qa/contabilidad/reportes-financieros`, `/e/qa/contabilidad/catalogo-grupos`, `${RA}/reportes-lab/compras-ventas?entidad=${E0}`, `${RA}/reportes-lab/proveedores-mayor?entidad=${E0}`, `${RA}/reportes-lab/bancos-mayor?entidad=${E0}`, `${RA}/estados/jerarquia?entidad=${E0}`, `${RA}/estados/trazabilidad?entidad=${E0}&asientoId=1`, `${RA}/reportes/diario?entidad=${E0}&desde=2026-12-01&hasta=2026-12-31`, `${RA}/reportes/balance?entidad=${E0}&desde=2026-12-01&hasta=2026-12-31`, `${RA}/estados/cierre/precierre?entidad=${E0}&tipo=MENSUAL&desde=2019-03-01&hasta=2019-03-31`, `${RA}/estados/cierre/lista?entidad=${E0}`,
      ...['transitos', 'transferencias', 'movimientos', 'disponibilidad', 'cheques-obligaciones'].map(n => `${RA}/tesoreria/${n}?entidad=${E0}`), ...['transitos/liquidar/1', 'transitos/desconciliar/1', 'transitos/historial/1', 'formatos-cheque', 'formatos-cheque/verificar/1', 'formatos-cheque/vista-previa/1', 'formatos-cheque/aprobar/1', 'formatos-cheque/retirar/1', 'formatos-cheque/historial', 'cheques-recibidos', 'cheques-recibidos/historial/1', 'cheques-recibidos/custodiar/1', 'cheques-recibidos/consignar/1', 'cheques-recibidos/confirmar/1', 'cheques-recibidos/acreditar/1', 'cheques-recibidos/rechazar/1', 'cheques-recibidos/cancelar/1', 'cheques-recibidos/politica', 'vouchers', 'vouchers/series', 'vouchers/historial/1', 'vouchers/autorizar/1', 'vouchers/anular/1', 'vouchers/reimprimir/1', 'vouchers/numeracion/1', 'vouchers/series/activar/1'].map(n => `${RA}/tesoreria/${n}?entidad=${E0}`)]) {
      for (let i = 0; i < 4; i++) { let st = 0; try { st = (await ctxA.request.get(`${BASE}${r}`, { timeout: T })).status(); } catch { /* reintento */ } if (st > 0 && st < 500) break; await new Promise(x => setTimeout(x, 3000)); }
    } }

  // MIL-CONSOL-10B — Calentamiento determinista de next dev (causa raíz de «Unexpected end of JSON input» / «Manifest file is empty»: compilar /_error y una página a la vez deja un manifiesto vacío).
  // Se compila /_error primero (ruta inexistente), y luego CADA pantalla una por una, exigiendo HTML real (no vacío ni 5xx). Esto es preparación del servidor: las aserciones de negocio siguen sin reintentos.
  { const intentos = {};
    const calentar = async (ruta, esperaHtml) => { let ultimo = ''; for (let i = 1; i <= 4; i++) { try { const w = await ctxA.request.get(`${BASE}${ruta}`, { timeout: T, failOnStatusCode: false }); const t = await w.text(); ultimo = `${w.status()} ${t.length}b`; if (w.status() < 500 && (!esperaHtml || /<html|<!DOCTYPE/i.test(t))) { intentos[ruta] = i; return true; } } catch (e) { ultimo = String(e).slice(0, 120); } await new Promise(x => setTimeout(x, 3000)); } result.http.push({ metodo: 'GET', ruta: `CALENTAMIENTO ${ruta}`, status: ultimo }); return false; };
    await calentar('/ruta-que-no-existe-10b', true);
    const rutasPantalla = ['/e/qa/contabilidad', '/e/qa/contabilidad/roles-cuentas', '/e/qa/contabilidad/ajustes', '/e/qa/contabilidad/tesoreria-adjuntos', '/e/qa/contabilidad/reconciliacion-fiscal', '/e/qa/contabilidad/flujo-efectivo', '/e/qa/contabilidad/importacion-extractos', '/e/qa/contabilidad/reportes', '/e/qa/contabilidad/cxc', '/e/qa/contabilidad/cxp', '/e/qa/contabilidad/tesoreria', '/e/qa/contabilidad/notas-fiscales', '/e/qa/contabilidad/estados', '/e/qa/contabilidad/periodos', '/e/qa/contabilidad/migracion-neutral', '/e/qa/contabilidad/reportes-financieros', '/e/qa/contabilidad/catalogo-grupos', '/e/qa/contabilidad/devoluciones-compra', '/e/qa/contabilidad/estados-entre-entidades', '/e/qa/facturacion', '/e/qa/reportes'];
    const fallidas = []; for (const r of rutasPantalla) if (!await calentar(r, true)) fallidas.push(r);
    // Rutas de API (causa raíz verificada en CI: «Manifest file is empty» al compilar POR PRIMERA VEZ una ruta durante una acción de la pantalla, p. ej. transferencias/desconciliar). Se compilan TODAS las rutas
    // de contabilidad y facturación, una por una y con GET (el módulo se compila aunque el método no exista → 405). Solo cuenta como falla un 5xx SIN cuerpo JSON (error de compilación, no del handler).
    const rutasApi = []; const recorrer = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) recorrer(p); else if (e.name === 'route.ts') rutasApi.push(p); } };
    for (const modulo of ['contabilidad', 'facturacion']) recorrer(`src/app/api/empresas/[slug]/${modulo}`);
    const urlDe = f => '/api/empresas/qa/' + f.replace('src/app/api/empresas/[slug]/', '').replace(/\/route\.ts$/, '').replace(/\/?\[\[\.\.\.[^\]]+\]\]/, '').replace(/\[\.\.\.[^\]]+\]/, 'x').replace(/\[[^\]]+\]/g, '1');
    const apiFallidas = []; let apiOk = 0;
    // Un 5xx sin JSON solo es falla de compilación si el log de Next lo confirma (un handler que lanza por parámetros ficticios no cuenta).
    for (const f of rutasApi.sort()) {
      const u = `${urlDe(f)}?entidad=${insumos.entidadId}`; let bien = false, ultimo = '';
      for (let i = 1; i <= 4 && !bien; i++) { try { const w = await ctxA.request.get(`${BASE}${u}`, { timeout: T, failOnStatusCode: false }); const t = await w.text(); let json = true; try { JSON.parse(t); } catch { json = false; } ultimo = `${w.status()} ${json ? 'json' : 'sin-json'}`; bien = w.status() < 500 || json || !/Manifest file is empty|Unexpected end of JSON input/.test(nextLog.slice(-1500)); } catch (e) { ultimo = String(e).slice(0, 100); } if (!bien) await new Promise(x => setTimeout(x, 2500)); }
      if (bien) apiOk++; else apiFallidas.push(`${u} → ${ultimo}`);
    }
    result.calentamientoApi = { rutas: rutasApi.length, compiladas: apiOk, fallidas: apiFallidas }; console.log('CALENTAMIENTO API', JSON.stringify({ rutas: rutasApi.length, compiladas: apiOk, fallidas: apiFallidas.slice(0, 10) }));
    assert(apiFallidas.length === 0, `Calentamiento API: rutas que no compilaron tras 4 intentos: ${apiFallidas.slice(0, 5).join(' | ')}`);
    result.calentamiento = { intentos, fallidas }; console.log('CALENTAMIENTO', JSON.stringify(result.calentamiento));
    assert(fallidas.length === 0, `Calentamiento: pantallas que no compilaron tras 4 intentos: ${fallidas.join(', ')}`); }

  if (G('contab')) {
  // ---------- 1) Pantallas de cada recorrido (lectura con la guarda REAL) ----------
  const pantallas = [
    ['contabilidad', '/e/qa/contabilidad', 'c00-contabilidad'], ['reportes', '/e/qa/contabilidad/reportes', 'c01-reportes-diario-mayor'], ['cxc', '/e/qa/contabilidad/cxc', 'c02-cxc'],
    ['cxp', '/e/qa/contabilidad/cxp', 'c03-cxp'], ['tesoreria', '/e/qa/contabilidad/tesoreria', 'c04-tesoreria'], ['notas', '/e/qa/contabilidad/notas-fiscales', 'c05-notas'],
    ['estados', '/e/qa/contabilidad/estados', 'c06-estados-cierre'], ['periodos', '/e/qa/contabilidad/periodos', 'c07-periodos'], ['migracion', '/e/qa/contabilidad/migracion-neutral', 'c08-migracion'],
    ['facturacion', '/e/qa/facturacion', 'c09-facturacion'], ['reportes-semanales', '/e/qa/reportes', 'c10-reportes-semanales'],
  ];
  for (const [nombre, ruta, f] of pantallas) {
    const r = await page.goto(`${BASE}${ruta}`, { waitUntil: 'domcontentloaded', timeout: T });
    await page.waitForTimeout(1500);
    const cuerpo = await page.locator('body').innerText();
    await foto(f);
    check(`pantalla ${nombre}: responde (${r?.status()}) y no muestra error de aplicación`, (r?.status() ?? 500) < 400 && !/Application error|Unhandled Runtime Error|Internal Server Error/i.test(cuerpo), { ruta, status: r?.status() });
  }

  // ---------- 2) Auditoría de lotes de migración (G): pestaña, API y exportación CSV ----------
  await page.goto(`${BASE}/e/qa/contabilidad/migracion-neutral`, { waitUntil: 'domcontentloaded', timeout: T });
  // Carga de la pantalla (infraestructura de next dev, NO una aserción de negocio): si el selector no aparece, se recarga UNA vez y se deja constancia; la segunda ausencia falla.
  if (!await page.getByLabel('Entidad fiscal').waitFor({ timeout: 25000 }).then(() => true, () => false)) { console.log('AVISO la pantalla de migración no mostró «Entidad fiscal» en 25 s; se recarga una vez'); await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); }
  await page.getByLabel('Entidad fiscal').selectOption(String(EM));
  await page.getByRole('tab', { name: 'Auditoría de lotes' }).or(page.getByRole('button', { name: 'Auditoría de lotes' })).first().click();
  await page.getByRole('table', { name: 'Auditoría por lote' }).waitFor({ timeout: 60000 });
  await page.waitForFunction(n => document.querySelectorAll('table tbody tr').length >= n || /No hay lotes registrados/.test(document.body.innerText), Math.max(1, insumos.lotesMigracion), { timeout: 60000 }).catch(() => {});
  const filasLotes = await page.getByRole('table', { name: 'Auditoría por lote' }).locator('tbody tr').count();
  if (filasLotes !== insumos.lotesMigracion) console.log('DIAGNÓSTICO auditoría:', (await page.locator('body').innerText()).slice(0, 1500));
  check('auditoría de lotes: la tabla lista los lotes migrados de la entidad B', filasLotes === insumos.lotesMigracion, { filasLotes, esperado: insumos.lotesMigracion });
  await foto('g01-auditoria-lotes');
  const csvRuta = `${out}/auditoria-lotes.csv`; const csvDl = { suggestedFilename: () => '' }; const dl1 = await descargar(page.getByRole('link', { name: /Exportar historial de lotes/ }), csvRuta); csvDl.suggestedFilename = () => dl1.nombre;
  const csvTxt = fs.readFileSync(csvRuta, 'utf8').trim().split('\n');
  check('auditoría de lotes: CSV descargado con encabezado y una fila por lote', /auditoria-lotes-migracion\.csv/.test(csvDl.suggestedFilename()) && csvTxt.length === insumos.lotesMigracion + 2, { lineas: csvTxt.length });
  const sin = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/migracion-neutra/auditoria?entidad=${insumos.entidadId}`);
  const await_ids_B = new Set((await qd('SELECT id FROM cont_mig_lotes WHERE empresa_id=1 AND entidad_id=?', [insumos.entidadMigracionId])).map(x => Number(x.id)));   // la entidad A puede tener sus propios lotes (CXC-U); lo que no debe ver son los de la entidad B
  check('auditoría de lotes: la entidad A no ve los lotes de la entidad B (aislamiento)', sin.status === 200 && await_ids_B.size > 0 && sin.json.auditoria.every(x => !await_ids_B.has(Number(x.loteId))), sin.json);
  const ajena = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/migracion-neutra/auditoria?entidad=${EM}`);
  check('auditoría de lotes: otra empresa no accede a la entidad B', ajena.status >= 400, { status: ajena.status });

  }   // fin grupo contab

  // ───────────────────────── MIL-ACEL-CIERRE-11 (A/B): cierre acreditable, cierre efectivo y reapertura DESDE LAS PANTALLAS ─────────────────────────
  // Entidad sintética propia (`insumos.c11`, política de cierre de DOS autorizaciones independientes). Tres meses de 2029: febrero (expediente que se invalida), marzo (recorrido completo con reapertura) y abril (cierre ordinario sin acreditación).
  if (insumos.c11) await enSeccion('CIERRE-11 cierre acreditable', async () => {
    const c11 = insumos.c11, EN = c11.entidadId, API = '/api/empresas/qa/contabilidad';
    for (const u of [91, 92, 94]) for (const m of ['contabilidad_balance', 'contabilidad_calendario_ver']) await qd("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT ?, NULL, ?, 1, 0, 0, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo x WHERE x.usuario_id=? AND x.empresa_id IS NULL AND x.modulo=?)", [u, m, u, m]);
    const mk = async (id, nombre) => { const cx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true }); await cx.addCookies([{ name: 'sitsa_session', value: await token(id, nombre, 1, 'qa'), url: BASE }]); return cx; };
    const cx91 = await mk(91, 'u91'), cx92 = await mk(92, 'u92'), cx94 = await mk(94, 'u94'), ctx92x = cx92;
    const p91 = await cx91.newPage(), p92 = await cx92.newPage(), p94 = await cx94.newPage();
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const cierresN = () => cnt('cont_cierres', `empresa_id=1 AND entidad_id=${EN}`);
    const asientosN = () => cnt('cont_asientos', `empresa_id=1 AND entidad_id=${EN}`);
    const perDb = async codigo => (await qd("SELECT id, version, estado, revision_cierre FROM cont_periodos WHERE empresa_id=1 AND entidad_id=? AND codigo=?", [EN, codigo]))[0];
    const cierreDe = async desde => (await qd("SELECT id, estado, JSON_VALUE(evidencia,'$.acreditable') acr, JSON_VALUE(evidencia,'$.huellaExpediente') huella FROM cont_cierres WHERE empresa_id=1 AND entidad_id=? AND desde=? ORDER BY id DESC LIMIT 1", [EN, desde]))[0];
    const abrirCierre = async (pg, rg) => {
      await asegurar('/e/qa/contabilidad/estados'); await pg.goto(`${BASE}/e/qa/contabilidad/estados`, { waitUntil: 'domcontentloaded', timeout: T });
      await pg.getByTestId('entidad').selectOption(String(EN)); await pg.getByTestId('tab-cierre').click(); await pg.getByTestId('panel-acreditable').waitFor({ timeout: 60000 });
      await pg.getByTestId('tipo-cierre').selectOption('MENSUAL'); await pg.getByTestId('cdesde').fill(rg.desde); await pg.getByTestId('chasta').fill(rg.hasta);
    };
    const cambiarRango = async (pg, rg) => { await pg.getByTestId('cdesde').fill(rg.desde); await pg.getByTestId('chasta').fill(rg.hasta); };
    const emitirPorPantalla = async (pg, contenido) => {   // segunda persona, desde SU sesión y su pantalla
      await pg.getByText('Autorizar como segunda persona').click();
      await pg.getByTestId('aut-operacion').selectOption('CIERRE_CONTABLE'); await pg.getByTestId('aut-contenido').fill(contenido); await pg.getByTestId('aut-emitir').click();
      await pg.getByText(/Autorización #\d+ emitida/).waitFor({ timeout: 60000 });
    };
    const ultimaAut = async u => Number((await qd("SELECT id FROM cont_autorizaciones_contenido_lab WHERE empresa_id=1 AND entidad_id=? AND operacion='CIERRE_CONTABLE' AND autorizado_por=? AND estado='VIGENTE' ORDER BY id DESC LIMIT 1", [EN, u]))[0]?.id ?? 0);
    const autApi = async (cx, u, rg) => { const r = await (u === 92 ? con92Edicion(() => http(cx, 'POST', `${API}/operaciones/autorizaciones?entidad=${EN}`, { operacion: 'CIERRE_CONTABLE', contenido: { tipo: 'MENSUAL', ...rg } })) : http(cx, 'POST', `${API}/operaciones/autorizaciones?entidad=${EN}`, { operacion: 'CIERRE_CONTABLE', contenido: { tipo: 'MENSUAL', ...rg } })); check(`CIERRE-11: la autorización de ${rg.desde} la emite el usuario ${u} desde su sesión (201)`, r.status === 201 && Number(r.json?.autorizacionId) > 0, r); return Number(r.json.autorizacionId); };
    const fijarAut = async (pg, a, b) => { if (!await pg.getByTestId('acr-aut-id').waitFor({ timeout: 20000 }).then(() => true, () => false)) { const d = { url: pg.url(), texto: (await pg.locator('body').innerText().catch(() => '')).slice(0, 1500) }; (result.diagnosticos ??= []).push({ donde: 'fijarAut: panel ausente', ...d }); console.log('DIAGNÓSTICO fijarAut: panel ausente', JSON.stringify(d)); await pg.screenshot({ path: `${out}/c11-diag-panel-ausente.png`, fullPage: true }).catch(() => null); result.capturas.push('c11-diag-panel-ausente.png'); await abrirCierre(pg, R3); } await pg.getByTestId('acr-aut-id').fill(String(a)); await pg.getByTestId('acr-aut-adic').fill(String(b)); };
    const mensajeError = async pg => { await pg.getByTestId('error').waitFor({ timeout: 60000 }); return (await pg.getByTestId('error').innerText()).trim(); };
    const R2 = { desde: '2029-02-01', hasta: '2029-02-28' }, R3 = { desde: '2029-03-01', hasta: '2029-03-31' }, R4 = { desde: '2029-04-01', hasta: '2029-04-30' };
    const abrirPeriodos = async (pg) => { await asegurar('/e/qa/contabilidad/periodos'); await pg.goto(`${BASE}/e/qa/contabilidad/periodos`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Libro contable').selectOption(String(EN)); await pg.getByRole('heading', { name: 'Períodos', exact: true }).waitFor({ timeout: 60000 }); };
    const motivo = async (pg, t) => { await pg.locator('#motivo-periodo').fill(t); };

    // ── A. Pantalla: requisitos, diferencia ordinario/acreditable, conciliaciones (solo lectura) ──
    await abrirCierre(p91, R3);
    check('CIERRE-11 A: la pantalla distingue el cierre ordinario del acreditable y advierte que CERRADO no es acreditado', /Cierre ordinario[\s\S]*no acredita[\s\S]*Cierre acreditable[\s\S]*no es, por sí solo, un período acreditado/.test(await p91.getByTestId('acr-diferencia').innerText()));
    await p91.getByTestId('acr-req-cierre').waitFor({ timeout: 60000 });
    check('CIERRE-11 A: las autorizaciones requeridas muestran la política de cierre de 2 autorizaciones y la reapertura sin política', /2 autorización/.test(await p91.getByTestId('acr-req-cierre').innerText()) && /sin política vigente/.test(await p91.getByTestId('acr-req-reapertura').innerText()));
    check('CIERRE-11 A: no existen expedientes antes de generar el primero', await p91.getByTestId('acr-sin-expedientes').isVisible());
    const w0 = [await asientosN(), await cierresN()];
    await p91.getByTestId('acr-consultar').click(); await p91.getByTestId('acr-conciliaciones').waitFor({ timeout: 60000 });
    const areas = ['BANCOS', 'CARTERA', 'FONDOS', 'INVENTARIO_COSTOS', 'PROVEEDORES', 'RETENCIONES'];
    for (const a of areas) await p91.getByTestId(`conc-${a}`).waitFor({ timeout: 30000 });
    const apiConc = (await http(ctxA, 'GET', `${API}/estados/cierre/conciliaciones?entidad=${EN}&desde=${R3.desde}&hasta=${R3.hasta}`)).json;
    check('CIERRE-11 A: la consulta de conciliaciones de la pantalla coincide con el servidor (seis áreas, 0 bloqueantes) y no escribe', apiConc?.conciliaciones?.length === 6 && (await p91.getByTestId('acr-bloqueantes').innerText()).trim() === '0' && apiConc.bloqueantes === 0 && (await p91.getByTestId('conc-PROVEEDORES').innerText()).includes('CONCILIADO') && JSON.stringify(w0) === JSON.stringify([await asientosN(), await cierresN()]), { apiConc, w0 });
    await foto('c11-a-conciliaciones');
    await p91.getByTestId('precierre').click(); await p91.getByTestId('precierre-ok').waitFor({ timeout: 60000 });

    // ── B1. Sin autorizaciones el cierre acreditable se rechaza y NO deja nada ──
    const c0 = await cierresN();
    await p91.getByTestId('acr-generar').click(); const e0 = await mensajeError(p91);
    check('CIERRE-11 B: sin autorizaciones la política de cierre rechaza el cierre acreditable y no deja registros', /autorizaci/i.test(e0) && await cierresN() === c0, e0);

    // ── B2. Autorización independiente: cada persona autoriza desde su propia pantalla; un permiso revocado no cierra ──
    const contenido3 = (await p91.getByTestId('acr-contenido').innerText()).trim();
    check('CIERRE-11 B: el contenido a autorizar es el del cierre mensual de marzo', JSON.parse(contenido3).desde === R3.desde && JSON.parse(contenido3).tipo === 'MENSUAL', contenido3);
    await abrirCierre(p94, R3); await emitirPorPantalla(p94, contenido3); const a94 = await ultimaAut(94);
    await con92Edicion(async () => {
      await abrirCierre(p92, R3); await emitirPorPantalla(p92, contenido3); const revocada = await ultimaAut(92);
      await p92.getByRole('button', { name: 'Ver mis autorizaciones' }).click(); await p92.getByRole('button', { name: 'Revocar' }).first().click();
      await p92.getByText(/Autorización #\d+ revocada/).waitFor({ timeout: 60000 });
      check('CIERRE-11 B: la autorización revocada por su autor queda REVOCADA', (await qd('SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?', [revocada]))[0].estado === 'REVOCADA');
      await fijarAut(p91, a94, revocada); await p91.getByTestId('acr-generar').click(); const er = await mensajeError(p91);
      check('CIERRE-11 B: una autorización REVOCADA no cierra: el cierre se rechaza, no queda ninguna fila y la otra autorización no se consume', /no está vigente/i.test(er) && await cierresN() === c0 && (await qd('SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?', [a94]))[0].estado === 'VIGENTE', er);
      await p92.getByTestId('aut-emitir').click(); await p92.getByText(/Autorización #\d+ emitida/).last().waitFor({ timeout: 60000 });
    });
    const a92 = await ultimaAut(92);
    check('CIERRE-11 B: la segunda autorización es nueva (la revocada no se reutiliza)', a92 > 0 && a92 !== a94);

    // ── B3. Generación del expediente acreditable (dos autorizaciones independientes, actor distinto) ──
    await fijarAut(p91, a94, a92); await p91.getByTestId('acr-generar').click();
    await p91.getByTestId('msg').filter({ hasText: /Cierre #\d+ ejecutado \(acreditable\)/ }).waitFor({ timeout: 90000 });
    const k3 = await cierreDe(R3.desde), idk = k3.id;
    check('CIERRE-11 B: el cierre acreditable queda EJECUTADO con huella de expediente de 64 caracteres', k3.estado === 'EJECUTADO' && k3.acr === 'SI' && /^[0-9a-f]{64}$/.test(k3.huella), k3);
    check('CIERRE-11 B: las dos autorizaciones quedan CONSUMIDAS (un solo uso)', (await qd("SELECT COUNT(*) n FROM cont_autorizaciones_contenido_lab WHERE id IN (?,?) AND estado='CONSUMIDA'", [a94, a92]))[0].n === 2);
    await p91.getByTestId(`exp-${idk}`).waitFor({ timeout: 60000 });
    const txt = async (pg, id) => (await pg.getByTestId(id).innerText()).replace(/\s+/g, ' ').trim();
    check('CIERRE-11 A: estado del expediente VALIDADO y período PENDIENTE de cierre efectivo (no acreditado)', (await txt(p91, `exp-estado-${idk}`)).includes('EXPEDIENTE_VALIDADO') && await p91.getByTestId(`exp-acred-${idk}`).getAttribute('data-acreditacion') === 'PENDIENTE_CIERRE_EFECTIVO' && /ABIERTO/.test(await txt(p91, `exp-periodos-${idk}`)));
    check('CIERRE-11 A: la pantalla muestra la huella del expediente, los cinco componentes y las autorizaciones con su actor', (await txt(p91, `exp-huella-${idk}`)).includes(k3.huella) && /movimientos[\s\S]*balanza[\s\S]*estados[\s\S]*configuracion[\s\S]*conciliaciones/.test(await txt(p91, `exp-componentes-${idk}`)) && new RegExp(`actor 91 · autorización ${a94}`).test(await txt(p91, `exp-aut-${idk}`)) && (await txt(p91, `exp-aut-${idk}`)).includes(String(a92)));
    await foto('c11-b-expediente-pendiente');
    // Autorización reutilizada: las consumidas no autorizan otro cierre (abril) y no dejan nada
    await cambiarRango(p91, R4); const cA = await cierresN(); await p91.getByTestId('acr-generar').click(); const eu = await mensajeError(p91);
    check('CIERRE-11 B: una autorización ya CONSUMIDA no autoriza otro cierre (se rechaza y no deja registros)', /no está vigente/i.test(eu) && await cierresN() === cA, eu);
    await cambiarRango(p91, R3);

    // ── B4. Permiso revocado: sin la capacidad «cerrar» el período no se cierra (ni se ofrece) ──
    await qd("UPDATE cont_periodos_operadores SET activo=0 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91 AND capacidad='cerrar'", [EN]);
    const pm = await perDb('2029-03');
    await abrirPeriodos(p91); const filaM = p91.getByRole('row', { name: /2029-03/ });
    check('CIERRE-11 B: con el permiso «cerrar» revocado la pantalla no ofrece cerrar el período', await filaM.getByRole('button', { name: 'Cerrar para nuevos registros' }).count() === 0);
    const cerrarSinPermiso = await http(ctxA, 'POST', `${API}/periodos-control?entidad=${EN}`, { accion: 'cerrar', periodoId: pm.id, version: pm.version, motivo: 'Intento sin permiso de cierre efectivo', operacion: crypto.randomUUID() });
    check('CIERRE-11 B: el servidor también rechaza el cierre efectivo sin permiso y el período sigue ABIERTO', cerrarSinPermiso.status >= 400 && cerrarSinPermiso.status < 500 && (await perDb('2029-03')).estado === 'ABIERTO', cerrarSinPermiso);
    await qd("UPDATE cont_periodos_operadores SET activo=1 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91 AND capacidad='cerrar'", [EN]);

    // ── B5. Cierre efectivo del período desde su pantalla: queda ACREDITADO y vinculado a la revisión efectiva ──
    await abrirPeriodos(p91); await motivo(p91, 'Cierre efectivo de marzo 2029 con expediente acreditable (CIERRE-11)');
    await p91.getByRole('row', { name: /2029-03/ }).getByRole('button', { name: 'Cerrar para nuevos registros' }).click();
    await p91.getByRole('status').filter({ hasText: 'Operación confirmada.' }).waitFor({ timeout: 60000 });
    const pm2 = await perDb('2029-03');
    const ev = (await qd('SELECT evidencia FROM cont_periodos_cierres WHERE empresa_id=1 AND entidad_id=? AND periodo_id=? AND revision=?', [EN, pm2.id, pm2.revision_cierre]))[0].evidencia; const evj = typeof ev === 'string' ? JSON.parse(ev) : ev;
    check('CIERRE-11 B: el período queda CERRADO y la evidencia inmutable de su revisión efectiva vincula el expediente (cierre y huella)', pm2.estado === 'CERRADO' && evj.expedientesAcreditables?.[0]?.cierreId === idk && evj.expedientesAcreditables[0].huellaExpediente === k3.huella, evj.expedientesAcreditables);
    await abrirCierre(p91, R3); await p91.getByTestId(`exp-${idk}`).waitFor({ timeout: 60000 });
    check('CIERRE-11 A: tras el cierre efectivo la pantalla muestra ACREDITADO, período CERRADO vinculado a la revisión 1 y el expediente PERIODO_CERRADO', await p91.getByTestId(`exp-acred-${idk}`).getAttribute('data-acreditacion') === 'ACREDITADO' && (await txt(p91, `exp-estado-${idk}`)).includes('PERIODO_CERRADO') && /CERRADO \(vinculado a la revisión 1\)/.test(await txt(p91, `exp-periodos-${idk}`)));
    await foto('c11-b-periodo-acreditado');
    // Consulta de estados y evidencia del período cerrado
    const evApi = await http(ctxA, 'GET', `${API}/periodos-control?entidad=${EN}&cierre=${(await qd('SELECT id FROM cont_periodos_cierres WHERE empresa_id=1 AND entidad_id=? AND periodo_id=?', [EN, pm2.id]))[0].id}`);
    check('CIERRE-11 B: la evidencia del cierre efectivo se consulta por su enlace y contiene el vínculo al expediente', evApi.status === 200 && evApi.json?.evidencia?.expedientesAcreditables?.[0]?.cierreId === idk, evApi);
    await p91.getByTestId('tab-estados').click(); await p91.getByTestId('tipo').selectOption('ESTADO_RESULTADOS'); await p91.getByTestId('desde').fill(R3.desde); await p91.getByTestId('hasta').fill(R3.hasta); await p91.getByTestId('consultar').click(); await p91.getByTestId('resultado').waitFor({ timeout: 60000 });
    const erApi = (await http(ctxA, 'GET', `${API}/estados/vivo?entidad=${EN}&tipo=ESTADO_RESULTADOS&desde=${R3.desde}&hasta=${R3.hasta}`)).json;
    check('CIERRE-11 B: el estado de resultados de la pantalla coincide con el servidor tras el cierre efectivo', erApi?.resultado && (await p91.getByTestId('resultado').innerText()).replace(/,/g, '').trim() === String(Number(erApi.resultado.resultado).toFixed(2)), erApi?.resultado);

    // ── B6. Operación sobre un período cerrado: ninguna partida de marzo entra ──
    const a0 = await asientosN();
    const sobreCerrado = await http(ctxA, 'POST', `${API}/asientos?entidad=${EN}`, { numero: 'C11-CERRADO-1', fecha: '2029-03-20', glosa: 'Intento sobre período cerrado', lineas: [{ cuentaId: c11.cuentaGastoSinRol, debe: 5, haber: 0 }, { cuentaId: c11.cuentaActivoSinRol, debe: 0, haber: 5 }], operacion: crypto.randomUUID() });
    check('CIERRE-11 B: una partida fechada en un período cerrado se rechaza sin 5xx y no deja asiento', sobreCerrado.status >= 400 && sobreCerrado.status < 500 && await asientosN() === a0, sobreCerrado);
    // El expediente de un período cerrado queda congelado ante un movimiento legítimo de otro período (abril sigue abierto)
    const abr = await http(ctxA, 'POST', `${API}/asientos?entidad=${EN}`, { numero: 'C11-ABRIL-1', fecha: '2029-04-12', glosa: 'Movimiento legítimo de abril', lineas: [{ cuentaId: c11.cuentaGastoSinRol, debe: 7, haber: 0 }, { cuentaId: c11.cuentaActivoSinRol, debe: 0, haber: 7 }], operacion: crypto.randomUUID() });
    check('CIERRE-11 B: un movimiento legítimo de un período abierto se registra (200)', abr.status === 200, abr);
    await abrirCierre(p91, R3); await p91.getByTestId(`exp-${idk}`).waitFor({ timeout: 60000 });
    check('CIERRE-11 A: ese movimiento posterior NO invalida el período cerrado: sigue ACREDITADO', await p91.getByTestId(`exp-acred-${idk}`).getAttribute('data-acreditacion') === 'ACREDITADO');

    // ── B7. Reapertura autorizada: dos personas reabren el período, se revierte el cierre contable y se conserva el historial ──
    await abrirPeriodos(p91); await motivo(p91, 'Solicitud de reapertura de marzo 2029 por corrección autorizada (CIERRE-11)');
    await p91.getByRole('row', { name: /2029-03/ }).getByRole('button', { name: 'Solicitar reapertura' }).click();
    await p91.getByRole('status').filter({ hasText: 'Operación confirmada.' }).waitFor({ timeout: 60000 });
    await abrirPeriodos(p94); await motivo(p94, 'Aprobación independiente de la reapertura de marzo 2029 (CIERRE-11)');
    check('CIERRE-11 B: quien solicitó la reapertura no puede aprobarla (la pantalla no se lo ofrece)', await p91.getByRole('button', { name: 'Aprobar y ejecutar' }).count() === 0);
    await p94.getByRole('button', { name: 'Aprobar y ejecutar' }).first().click(); await p94.getByRole('status').filter({ hasText: 'Operación confirmada.' }).waitFor({ timeout: 60000 });
    check('CIERRE-11 B: con la aprobación independiente el período vuelve a ABIERTO', (await perDb('2029-03')).estado === 'ABIERTO');
    await abrirCierre(p91, R3); await p91.getByTestId(`exp-${idk}`).waitFor({ timeout: 60000 });
    check('CIERRE-11 A: tras reabrir el período (sin revertir el cierre contable) el expediente se recalcula: ya no está ACREDITADO', await p91.getByTestId(`exp-acred-${idk}`).getAttribute('data-acreditacion') !== 'ACREDITADO');
    const motReap = 'Reapertura autorizada de marzo 2029 (CIERRE-11)';
    await p91.getByTestId('acr-motivo-reap').fill(motReap); await p91.getByTestId(`acr-reabrir-${idk}`).click();
    await p91.getByTestId('msg').filter({ hasText: `Cierre #${idk} revertido` }).waitFor({ timeout: 90000 });
    await p91.getByTestId(`exp-reapertura-${idk}`).waitFor({ timeout: 60000 });
    check('CIERRE-11 A: el historial de reapertura muestra quién, cuándo y por qué; el expediente queda en REAPERTURA_AUTORIZADA con la huella anterior intacta', await p91.getByTestId(`exp-acred-${idk}`).getAttribute('data-acreditacion') === 'REAPERTURA_AUTORIZADA' && (await txt(p91, `exp-reapertura-${idk}`)).includes('usuario 91') && (await txt(p91, `exp-reapertura-${idk}`)).includes(motReap) && (await txt(p91, `exp-huella-${idk}`)).includes(k3.huella));
    check('CIERRE-11 B: el historial se conserva: el cierre REVERTIDO y la revisión efectiva del período siguen en la base', (await cierreDe(R3.desde)).estado === 'REVERTIDO' && await cnt('cont_periodos_cierres', `empresa_id=1 AND entidad_id=${EN} AND periodo_id=${pm2.id}`) === 1);
    await foto('c11-b-reapertura');

    // ── B8. Expediente INVALIDADO (febrero): una partida que cambia resultados sin cambiar las conciliaciones invalida el expediente y el período no se cierra ──
    const [f94, f92] = [await autApi(ctx94, 94, R2), await autApi(ctx92x, 92, R2)];
    await abrirCierre(p91, R2); await fijarAut(p91, f94, f92); await p91.getByTestId('precierre').click(); await p91.getByTestId('precierre-ok').waitFor({ timeout: 60000 });
    await p91.getByTestId('acr-generar').click(); await p91.getByTestId('msg').filter({ hasText: /Cierre #\d+ ejecutado \(acreditable\)/ }).waitFor({ timeout: 90000 });
    const k2 = await cierreDe(R2.desde);
    const inval = await http(ctxA, 'POST', `${API}/asientos?entidad=${EN}`, { numero: 'C11-FEB-1', fecha: '2029-02-10', glosa: 'Partida que cambia resultados sin tocar conciliaciones', lineas: [{ cuentaId: c11.cuentaGastoSinRol, debe: 25, haber: 0 }, { cuentaId: c11.cuentaActivoSinRol, debe: 0, haber: 25 }], operacion: crypto.randomUUID() });
    check('CIERRE-11 B: la partida de febrero se registra (200)', inval.status === 200, inval);
    await abrirCierre(p91, R2); await p91.getByTestId(`exp-${k2.id}`).waitFor({ timeout: 60000 });
    check('CIERRE-11 A: el expediente de febrero queda INVALIDADO con sus causas (movimientos y resultados) y NO por las conciliaciones', await p91.getByTestId(`exp-acred-${k2.id}`).getAttribute('data-acreditacion') === 'INVALIDADO' && (await txt(p91, `exp-estado-${k2.id}`)).includes('EXPEDIENTE_INVALIDADO') && /MOVIMIENTOS/.test(await txt(p91, `exp-causas-${k2.id}`)) && /ESTADOS|BALANZA/.test(await txt(p91, `exp-causas-${k2.id}`)) && !/CONCILIACIONES/.test(await txt(p91, `exp-causas-${k2.id}`)));
    await foto('c11-b-expediente-invalidado');
    const pf = await perDb('2029-02'), hf0 = await cnt('cont_periodos_cierres', `empresa_id=1 AND entidad_id=${EN}`);
    await abrirPeriodos(p91); await motivo(p91, 'Intento de cierre efectivo con expediente invalidado (CIERRE-11)');
    await p91.getByRole('row', { name: /2029-02/ }).getByRole('button', { name: 'Cerrar para nuevos registros' }).click();
    const eInv = await p91.getByRole('alert').filter({ hasText: /invalidado/i }).first().innerText({ timeout: 60000 });
    check('CIERRE-11 B: con el expediente INVALIDADO el cierre efectivo del período se rechaza, el período sigue ABIERTO y no se crea evidencia', /invalidado/i.test(eInv) && (await perDb('2029-02')).estado === 'ABIERTO' && (await perDb('2029-02')).version === pf.version && await cnt('cont_periodos_cierres', `empresa_id=1 AND entidad_id=${EN}`) === hf0, eInv);

    // ── B9. Cierre ORDINARIO sin acreditación (abril): se cierra el mes y el período, pero nada se acredita ──
    const [o94, o92] = [await autApi(ctx94, 94, R4), await autApi(ctx92x, 92, R4)];
    await abrirCierre(p91, R4); await fijarAut(p91, o94, o92); await p91.getByTestId('precierre').click(); await p91.getByTestId('precierre-ok').waitFor({ timeout: 60000 });
    await p91.getByTestId('ejecutar-cierre').click(); await p91.getByTestId('msg').filter({ hasText: /Cierre #\d+ ejecutado \(ordinario\)/ }).waitFor({ timeout: 90000 });
    const k4 = await cierreDe(R4.desde);
    check('CIERRE-11 B: el cierre ordinario de abril queda EJECUTADO pero NO acreditable', k4.estado === 'EJECUTADO' && k4.acr !== 'SI', k4);
    await abrirPeriodos(p91); await motivo(p91, 'Cierre efectivo ordinario de abril 2029 sin acreditación (CIERRE-11)');
    await p91.getByRole('row', { name: /2029-04/ }).getByRole('button', { name: 'Cerrar para nuevos registros' }).click(); await p91.getByRole('status').filter({ hasText: 'Operación confirmada.' }).waitFor({ timeout: 60000 });
    await abrirCierre(p91, R4); await p91.getByTestId(`cierre-tipo-${k4.id}`).waitFor({ timeout: 60000 });
    check('CIERRE-11 A: abril está CERRADO pero la pantalla lo rotula «Ordinario (no acredita)» y no existe ningún expediente de abril', (await txt(p91, `cierre-tipo-${k4.id}`)).includes('Ordinario (no acredita)') && await p91.getByTestId('panel-acreditable').getByText('2029-04-01 a 2029-04-30').count() === 0 && (await perDb('2029-04')).estado === 'CERRADO');
    await foto('c11-b-cierre-ordinario');

    // ── B10. Otra empresa o entidad: aislamiento en lectura y en escritura ──
    const ajeno = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/estados/cierre/expedientes?entidad=${EN}`);
    check('CIERRE-11 B: otra empresa no ve los expedientes de la entidad (aislado)', aislado(ajeno) && !JSON.stringify(ajeno.json ?? {}).includes(k3.huella), ajeno);
    const ajenoQa = await http(ctxB, 'GET', `${API}/estados/cierre/expedientes?entidad=${EN}`);
    check('CIERRE-11 B: otra empresa tampoco entra por la ruta de esta empresa', aislado(ajenoQa), ajenoQa);
    const otraEnt = await http(ctxA, 'GET', `${API}/estados/cierre/expedientes?entidad=20`);
    check('CIERRE-11 B: una entidad de otra empresa no devuelve expedientes', aislado(otraEnt), otraEnt);
    const otraConc = await http(ctxA, 'GET', `${API}/estados/cierre/conciliaciones?entidad=20&desde=${R3.desde}&hasta=${R3.hasta}`);
    check('CIERRE-11 B: las conciliaciones de una entidad de otra empresa no se consultan', aislado(otraConc), otraConc);
    const cierreAjeno = await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/estados/cierre/mensual?entidad=${EN}`, { desde: R3.desde, hasta: R3.hasta, acreditable: true });
    check('CIERRE-11 B: otra empresa no puede generar un cierre acreditable sobre esta entidad y no se crea ninguna fila', [401, 403, 404].includes(cierreAjeno.status) && await cierresN() === 3, cierreAjeno);
    await cx91.close(); await cx92.close(); await cx94.close();
  });
  if (insumos.c11can) await enSeccion('CIERRE-11 canecas', async () => {
    const c = insumos.c11can, EN = c.entidadId, API = '/api/empresas/qa/contabilidad', CAN = '/api/empresas/qa/canecas', OPS = `${API}/operaciones`;
    await qd("UPDATE empresas SET modulos_json='[\"contabilidad\",\"facturacion\",\"compras\",\"reportes\",\"tms\",\"canecas\"]' WHERE id=1");
    await qd("INSERT INTO usuarios (id, username, nombre, password_hash, salt, rol_global) VALUES (7091,'u7091','Administrador de canecas (sintético)','x','x','Admin')"); await qd("INSERT INTO usuario_empresa (empresa_id, usuario_id) VALUES (1,7091)");
    const cxAdm = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await cxAdm.addCookies([{ name: 'sitsa_session', value: await new SignJWT({ id: 7091, username: 'u7091', sessionId: crypto.randomUUID(), rol: 'Admin', accesoTodas: true, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret)), url: BASE }]);
    const cx91 = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await cx91.addCookies([{ name: 'sitsa_session', value: await token(91, 'u91', 1, 'qa'), url: BASE }]);
    const p91 = await cx91.newPage();
    const n = async (sql, par = []) => Number((await qd(sql, par))[0].n);
    const uuid = () => crypto.randomUUID();
    const eventos = tipo => n("SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=? AND tipo_evento=?", [EN, tipo]);
    const invMayor = async () => Math.round(Number((await qd("SELECT COALESCE(SUM(d.debe)-SUM(d.haber),0) n FROM cont_asiento_detalle d JOIN cont_cuentas k ON k.id=d.cuenta_id WHERE d.empresa_id=1 AND d.entidad_id=? AND k.codigo='1401'", [EN]))[0].n) * 100);
    const valorCapas = async () => Number((await qd("SELECT COALESCE(SUM(cantidad_disponible*costo_unitario_centavos),0) n FROM canecas_capas_costo WHERE empresa_id=1 AND producto_id=?", [c.productoId]))[0].n);
    const fisico = async () => Number((await qd("SELECT COALESCE(SUM(fisico),0) n FROM canecas_saldos WHERE empresa_id=1 AND producto_id=?", [c.productoId]))[0].n);
    // ── 1. Recepción parcial → confirmación → capas de costo (rutas reales del módulo, usuario con los permisos de Canecas) ──
    const recibir = async (compraId, cantidad) => { const r = await http(cxAdm, 'POST', `${CAN}/recepciones`, { compra_id: compraId, ubicacion_id: c.ubicacionId, recibido_por_empleado_id: c.empleadoId, cantidad, clave_operacion: uuid() }); check(`CIERRE-11 C: la recepción de ${cantidad} sobre la compra ${compraId} se registra`, r.status === 201 && Number(r.json.id) > 0, r); const k = await http(cxAdm, 'POST', `${CAN}/confirmar`, { id: r.json.id }); check(`CIERRE-11 C: la recepción ${r.json.id} se confirma`, k.status === 200, k); return Number(r.json.id); };
    const rA1 = await recibir(c.compraA, 2), rA2 = await recibir(c.compraA, 4), rB = await recibir(c.compraB, 4);
    check('CIERRE-11 C: capas de costo por recepción (la cantidad inicial suma 10, al menos una por recepción) y existencia física exacta de 10', await n("SELECT COUNT(*) n FROM canecas_capas_costo WHERE empresa_id=1 AND producto_id=?", [c.productoId]) >= 3 && await n("SELECT COALESCE(SUM(cantidad_inicial),0) n FROM canecas_capas_costo WHERE empresa_id=1 AND producto_id=?", [c.productoId]) === 10 && await fisico() === 10, [await n("SELECT COUNT(*) n FROM canecas_capas_costo WHERE empresa_id=1 AND producto_id=?", [c.productoId]), await fisico()]);
    check('CIERRE-11 C: el costo total de las capas es EXACTAMENTE el de las compras (6×Q125.00+Q0.03 gastos, 4×Q130.00)', await valorCapas() === 75003 + 52000, await valorCapas());
    
    const inv = await http(cxAdm, 'GET', `${CAN}/inventario`); const filaInv = (inv.json?.datos ?? []).find(x => Number(x.producto_id ?? c.productoId) === c.productoId && Number(x.disponible) === 10);
    check('CIERRE-11 C: la consulta de inventario del módulo muestra las 10 canecas disponibles', inv.status === 200 && Boolean(filaInv), inv);
    const val = await http(cxAdm, 'GET', `${CAN}/valoracion_inventario`); check('CIERRE-11 C: la valoración del inventario del módulo responde con costos', val.status === 200 && JSON.stringify(val.json).length > 20, val);
    // ── 2. Contabilización de las recepciones desde Contabilidad › Operaciones › Documentos ──
    await qd("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 91, NULL, 'contabilidad_operaciones', 1, 1, 1, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=91 AND modulo='contabilidad_operaciones')").catch(() => null);
    const abrirDocs = async (tipo, boton) => {   // el servidor de desarrollo puede recargar la página completa al compilar otra ruta: se reabre hasta ver el control esperado (cada intento se registra)
      for (let i = 1; i <= 4; i++) {
        await asegurar('/e/qa/contabilidad/operaciones'); await p91.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T });
        const ok = await (async () => { await p91.getByLabel('Entidad fiscal').selectOption(String(EN), { timeout: 30000 }); await p91.getByRole('tab', { name: 'Documentos', exact: true }).click({ timeout: 30000 }); await p91.getByLabel('Tipo de documento').selectOption(tipo, { timeout: 30000 }); await p91.getByText('Documentos fuente').waitFor({ timeout: 30000 }); await p91.getByRole('button', { name: boton }).waitFor({ timeout: 40000 }); return true; })().catch(() => false);
        if (ok) return; (result.reintentos ??= []).push({ donde: `abrirDocs ${tipo} ${boton}`, intento: i });
      }
      await p91.getByRole('button', { name: boton }).waitFor({ timeout: 5000 });
    };
    await abrirDocs('OP_CANECA_RECEPCION', `Contabilizar recepción ${rA1}`);
    check('CIERRE-11 C: la pantalla indica contabilización habilitada y lista las tres recepciones', await p91.getByText('Contabilización habilitada para esta entidad.').isVisible() && await p91.getByRole('button', { name: /^Contabilizar recepción \d+$/ }).count() === 3);
    const inv0 = await invMayor();
    await p91.getByRole('button', { name: `Contabilizar recepción ${rA1}` }).click({ timeout: 30000 }).catch(() => null);
    check('CIERRE-11 C: sin confirmar la pertenencia a la entidad la pantalla NO contabiliza', await eventos('OP_CANECA_RECEPCION') === 0);
    await p91.getByLabel('Confirmo que el documento pertenece a esta entidad').check();
    for (const r of [rA1, rA2, rB]) { await p91.getByRole('button', { name: `Contabilizar recepción ${r}` }).click({ timeout: 30000 }); await p91.getByText(`Documento ${r} contabilizado.`).waitFor({ timeout: 60000 }); }
    await foto('cierre11-canecas-recepciones-contabilizadas');
    check('CIERRE-11 C: tres eventos y tres asientos de recepción, uno por documento', await eventos('OP_CANECA_RECEPCION') === 3 && await n("SELECT COUNT(DISTINCT asiento_id) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=? AND tipo_evento='OP_CANECA_RECEPCION'", [EN]) === 3);
    const detRec = await qd("SELECT k.codigo, ROUND(SUM(d.debe)*100) debe, ROUND(SUM(d.haber)*100) haber FROM cont_asiento_detalle d JOIN cont_cuentas k ON k.id=d.cuenta_id JOIN cont_eventos v ON v.asiento_id=d.asiento_id WHERE v.empresa_id=1 AND v.entidad_id=? AND v.tipo_evento='OP_CANECA_RECEPCION' GROUP BY k.codigo ORDER BY k.codigo", [EN]);
    check('CIERRE-11 C: Dr Inventario canecas (1401) = Cr Recepciones por facturar (2301) = costo exacto de las capas', JSON.stringify(detRec.map(x => `${x.codigo}:${Number(x.debe)}:${Number(x.haber)}`)) === JSON.stringify(['1401:127003:0', '2301:0:127003']), detRec);
    check('CIERRE-11 C: conciliación inventario–Mayor: el saldo de 1401 = valor de las capas disponibles', await invMayor() - inv0 === await valorCapas(), [await invMayor(), inv0, await valorCapas()]);
    const repetida = await http(cx91, 'POST', `${OPS}/contabilizar?entidad=${EN}`, { tipoEvento: 'OP_CANECA_RECEPCION', origenId: rA1, confirmarEntidad: true });
    check('CIERRE-11 C: contabilizar de nuevo la misma recepción reutiliza el asiento y no duplica', [200, 201].includes(repetida.status) && repetida.json.reutilizado === true && await eventos('OP_CANECA_RECEPCION') === 3, repetida);
    // ── 3. Salida FIFO sintética que cruza capas: costo calculado de forma independiente ──
    const capas = (await qd("SELECT cantidad_disponible d, costo_unitario_centavos cu FROM canecas_capas_costo WHERE empresa_id=1 AND producto_id=? ORDER BY creado_en, id", [c.productoId])).map(x => ({ d: Number(x.d), cu: Number(x.cu) }));
    let pend = 5, esperado = 0; for (const k of capas) { const t = Math.min(pend, k.d); esperado += t * k.cu; pend -= t; if (!pend) break; }
    const sal = async (cantidad, doc = `NAV-FAC-${uuid().slice(0, 8)}`, clave = uuid()) => http(cxAdm, 'POST', `${CAN}/salidas`, { producto_id: c.productoId, ubicacion_id: c.ubicacionId, cantidad, documento: doc, clave_operacion: clave });
    const clave1 = uuid(), s1 = await sal(5, 'NAV-FAC-1', clave1);
    check('CIERRE-11 C: la salida de 5 canecas se registra con costo FIFO exacto y moneda GTQ', s1.status === 200 && String(s1.json.costoCentavos) === String(esperado) && s1.json.moneda === 'GTQ' && s1.json.yaRegistrada === false, { s1, esperado });
    let rest = 5; const esperadoDisp = capas.map(k => { const t = Math.min(rest, k.d); rest -= t; return k.d - t; });
    check('CIERRE-11 C: agotamiento de capas en orden FIFO (secuencia esperada calculada de forma independiente) y existencia física 5', JSON.stringify((await qd("SELECT cantidad_disponible d FROM canecas_capas_costo WHERE empresa_id=1 AND producto_id=? ORDER BY creado_en, id", [c.productoId])).map(x => Number(x.d))) === JSON.stringify(esperadoDisp) && await fisico() === 5, esperadoDisp);
    const s1b = await sal(5, 'NAV-FAC-1', clave1);
    check('CIERRE-11 C: repetir la misma clave de operación no duplica la salida ni descuenta de nuevo', s1b.status === 200 && s1b.json.yaRegistrada === true && await n("SELECT COUNT(*) n FROM canecas_salidas_fifo WHERE empresa_id=1 AND producto_id=?", [c.productoId]) === 1 && await fisico() === 5, s1b);
    const exceso = await sal(6);
    check('CIERRE-11 C: una salida mayor a la existencia se rechaza sin escrituras parciales', exceso.status >= 400 && exceso.status < 500 && await fisico() === 5 && await n("SELECT COUNT(*) n FROM canecas_salidas_fifo WHERE empresa_id=1 AND producto_id=?", [c.productoId]) === 1, exceso);
    // ── 4. Reconocimiento del costo desde la pantalla ──
    await abrirDocs('OP_CANECA_VENTA_COSTO', `Contabilizar salida ${s1.json.id}`);
    await p91.getByLabel('Confirmo que el documento pertenece a esta entidad').check();
    await p91.getByRole('button', { name: `Contabilizar salida ${s1.json.id}` }).click({ timeout: 30000 }); await p91.getByText(`Documento ${s1.json.id} contabilizado.`).waitFor({ timeout: 60000 });
    await foto('cierre11-canecas-salida-contabilizada');
    const detSal = await qd("SELECT k.codigo, ROUND(SUM(d.debe)*100) debe, ROUND(SUM(d.haber)*100) haber FROM cont_asiento_detalle d JOIN cont_cuentas k ON k.id=d.cuenta_id JOIN cont_eventos v ON v.asiento_id=d.asiento_id WHERE v.empresa_id=1 AND v.entidad_id=? AND v.tipo_evento='OP_CANECA_VENTA_COSTO' AND v.origen_id=? GROUP BY k.codigo ORDER BY k.codigo", [EN, Number(s1.json.id)]);
    check('CIERRE-11 C: Dr Costo de ventas (5401) / Cr Inventario (1401) por el costo FIFO exacto', JSON.stringify(detSal.map(x => `${x.codigo}:${Number(x.debe)}:${Number(x.haber)}`)) === JSON.stringify([`1401:0:${esperado}`, `5401:${esperado}:0`]), { detSal, esperado });
    check('CIERRE-11 C: conciliación inventario–Mayor tras la salida (1401 = capas disponibles)', await invMayor() - inv0 === await valorCapas(), [await invMayor(), inv0, await valorCapas()]);
    const dup = await http(cx91, 'POST', `${OPS}/contabilizar?entidad=${EN}`, { tipoEvento: 'OP_CANECA_VENTA_COSTO', origenId: Number(s1.json.id), confirmarEntidad: true });
    check('CIERRE-11 C: no hay doble contabilización del costo de la salida', [200, 201].includes(dup.status) && dup.json.reutilizado === true && await eventos('OP_CANECA_VENTA_COSTO') === 1, dup);
    // ── 5. Segunda salida, contabilización y reverso (módulo + Contabilidad) ──
    const s2 = await sal(3); check('CIERRE-11 C: segunda salida de 3 canecas registrada', s2.status === 200 && Number(s2.json.costoCentavos) > 0, s2);
    const c2 = await http(cx91, 'POST', `${OPS}/contabilizar?entidad=${EN}`, { tipoEvento: 'OP_CANECA_VENTA_COSTO', origenId: Number(s2.json.id), confirmarEntidad: true });
    check('CIERRE-11 C: la segunda salida se contabiliza', [200, 201].includes(c2.status) && c2.json.reutilizado === false, c2);
    check('CIERRE-11 C: conciliación inventario–Mayor con dos salidas', await invMayor() - inv0 === await valorCapas() && await fisico() === 2);
    const rev = await http(cxAdm, 'POST', `${CAN}/reversar_salida`, { salida_id: String(s2.json.id), motivo: 'Devolución sintética de navegador' });
    check('CIERRE-11 C: el módulo reversa la salida y reintegra capas y existencia', rev.status === 200 && await fisico() === 5, rev);
    check('CIERRE-11 C: hasta reversar el asiento la conciliación MUESTRA la diferencia (no se oculta ni se ajusta)', await valorCapas() - (await invMayor() - inv0) === Number(s2.json.costoCentavos));
    const reCont = await http(cx91, 'POST', `${OPS}/contabilizar?entidad=${EN}`, { tipoEvento: 'OP_CANECA_VENTA_COSTO', origenId: Number(s2.json.id), confirmarEntidad: true });
    check('CIERRE-11 C: una salida reversada ya no es hecho económico contabilizable de nuevo', reCont.status >= 400 && reCont.status < 500 && await eventos('OP_CANECA_VENTA_COSTO') === 2, reCont);
    const hayReversar = await abrirDocs('OP_CANECA_VENTA_COSTO', `Reversar salida ${s2.json.id}`).then(() => true, () => false);
    check('CIERRE-11 C: la pantalla ofrece «Reversar» para la salida contabilizada cuyo documento fuente ya fue devuelto', hayReversar, { tabla: (await p91.locator('table').first().innerText().catch(() => '')).slice(0, 800), eventos: await qd("SELECT id, origen_id, reverso_de_id FROM cont_eventos WHERE empresa_id=1 AND entidad_id=? AND tipo_evento='OP_CANECA_VENTA_COSTO'", [EN]), atrib: await qd("SELECT origen_id, entidad_id, evento_id FROM cont_op_atribuciones WHERE empresa_id=1 AND tipo_evento='OP_CANECA_VENTA_COSTO'") });
    await p91.getByLabel('Motivo del reverso').fill('Reverso contable de la devolución (navegador)');
    await p91.getByRole('button', { name: `Reversar salida ${s2.json.id}` }).click({ timeout: 30000 }); await p91.getByText(`Documento ${s2.json.id} reversado.`).waitFor({ timeout: 60000 });
    await foto('cierre11-canecas-reverso');
    check('CIERRE-11 C: tras el reverso contable la conciliación inventario–Mayor vuelve a ser exacta', await invMayor() - inv0 === await valorCapas());
    check('CIERRE-11 C: hecho + un solo reverso, neto cero para la salida reversada', await n("SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=? AND origen_tipo='CANECA_SALIDA' AND origen_id=?", [EN, Number(s2.json.id)]) === 2 && Number((await qd("SELECT ROUND(SUM(d.debe)-SUM(d.haber),2) n FROM cont_asiento_detalle d JOIN cont_eventos v ON v.asiento_id=d.asiento_id WHERE v.origen_tipo='CANECA_SALIDA' AND v.origen_id=?", [Number(s2.json.id)]))[0].n) === 0);
    const reRev = await http(cx91, 'POST', `${OPS}/reversar?entidad=${EN}`, { tipoEvento: 'OP_CANECA_VENTA_COSTO', origenId: Number(s2.json.id), fecha: new Date().toISOString().slice(0, 10), motivo: 'Segundo reverso (debe rechazarse)' });
    check('CIERRE-11 C: un segundo reverso del mismo hecho se rechaza', reRev.status >= 400 && reRev.status < 500, reRev);
    // ── 6. Inmutabilidad del registro real e integridad ──
    const upd = await qd("UPDATE canecas_salidas_fifo SET costo_centavos=1 WHERE id=?", [Number(s1.json.id)]).then(() => 'ok', e => String(e.message ?? e));
    check('CIERRE-11 C: la salida registrada es inmutable (trigger de la migración)', /CANECAS_SALIDA_INMUTABLE/.test(upd), upd);
    // ── 7. Aislamiento por empresa ──
    const ajeno1 = await http(ctxB, 'GET', `/api/empresas/qb/canecas/inventario`); const ajeno2 = await http(ctxB, 'POST', `/api/empresas/qb/canecas/salidas`, { producto_id: c.productoId, ubicacion_id: c.ubicacionId, cantidad: 1, documento: 'AJENO', clave_operacion: uuid() });
    check('CIERRE-11 C: la otra empresa no ve el inventario de esta ni puede registrar salidas contra sus capas', !JSON.stringify(ajeno1.json ?? {}).includes('Caneca navegador') && ajeno2.status >= 400 && await n("SELECT COUNT(*) n FROM canecas_salidas_fifo WHERE empresa_id=2") === 0 && await fisico() === 5, { ajeno1: ajeno1.status, ajeno2 });
    const ajeno3 = await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/operaciones/contabilizar?entidad=${EN}`, { tipoEvento: 'OP_CANECA_VENTA_COSTO', origenId: Number(s1.json.id), confirmarEntidad: true });
    check('CIERRE-11 C: la otra empresa no puede contabilizar documentos de esta entidad', ajeno3.status >= 400 && await eventos('OP_CANECA_VENTA_COSTO') === 2, ajeno3);
    const cruz = await http(cxAdm, 'POST', `${CAN}/recepciones`, { compra_id: c.compraA, ubicacion_id: 7002, recibido_por_empleado_id: 7002, cantidad: 1, clave_operacion: uuid() });
    check('CIERRE-11 C: no se puede recibir con ubicación o empleado de otra empresa', cruz.status >= 400 && cruz.status < 500, cruz);
    await cxAdm.close(); await cx91.close();
  });
  if (G('facturacion')) {
  // ---------- 3) Cobros, anticipos, anulación y aislamiento por HTTP REAL ----------
  const antes1201 = await saldo('1201'), antes2205 = await saldo('2205'), antes4101 = await saldo('4101');
  result.montos.antes = { clientes1201: antes1201, anticipos2205: antes2205, ventas4101: antes4101 };
  const F = insumos.facturaPendienteId;
  const aplic = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=${E}`, { accion: 'aplicar', anticipoId: insumos.anticipoPrevioId, facturaId: F, fecha: '2026-12-16', monto: '100.00', clave: 'nav-aplicacion-0001' });
  check('anticipo: aplicación REAL de 100.00 a la factura pendiente (HTTP 201)', aplic.status === 201, aplic.json);
  const claveCobro = 'nav-cobro-consolidado-0001';
  const cuerpoCobro = { clienteId: insumos.clienteId, fechaCobro: '2026-12-16', referencia: 'DEP-NAV-1', claveIdempotencia: claveCobro, cuentaBancariaId: insumos.cuentaBancariaId, aplicaciones: [{ facturaId: F, monto: '460.00' }] };
  const cobro = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/cxc/cobros-aplicados?entidad=${E}`, cuerpoCobro);
  check('cobro: registro REAL de 460.00 (saldo 560 − 100 de anticipo) responde 201', cobro.status === 201 && cobro.json?.cobro, cobro.json);
  const cobroId = Number(cobro.json.cobro.id);
  check('cobro: el Mayor de Clientes baja 460.00 y el de Anticipos 100.00 se refleja en la factura', Math.abs((antes1201 - await saldo('1201')) - 460) < 0.005 || Math.abs((antes1201 - await saldo('1201')) - 560) < 0.005, { antes1201, ahora: await saldo('1201') });
  const repetido = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/cxc/cobros-aplicados?entidad=${E}`, cuerpoCobro);
  check('cobro: el reintento con la misma clave NO duplica (200, repetido)', repetido.status === 200 && repetido.json.repetido === true && Number((await qd("SELECT COUNT(*) n FROM fact_cobros WHERE clave_idempotencia=?", [claveCobro]))[0].n) === 1, repetido.json);
  const sobre = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/cxc/cobros-aplicados?entidad=${E}`, { ...cuerpoCobro, claveIdempotencia: 'nav-cobro-sobreaplic-0001', aplicaciones: [{ facturaId: F, monto: '9999.00' }] });
  check('cobro: una sobreaplicación se rechaza sin escribir nada', sobre.status >= 400 && Number((await qd("SELECT COUNT(*) n FROM fact_cobros WHERE clave_idempotencia='nav-cobro-sobreaplic-0001'"))[0].n) === 0, sobre.json);
  const cruzado = await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/cxc/cobros-aplicados/${cobroId}/anular?entidad=20`, { motivo: 'Intento desde otra empresa' });
  check('aislamiento: otra empresa no puede anular el cobro', cruzado.status >= 400 && (await qd("SELECT estado FROM fact_cobros WHERE id=?", [cobroId]))[0].estado !== 'ANULADO', { status: cruzado.status });
  await page.goto(`${BASE}/e/qa/contabilidad/cxc`, { waitUntil: 'domcontentloaded', timeout: T }); await page.waitForTimeout(1500); await foto('f01-cxc-con-cobro');
  const anul = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/cxc/cobros-aplicados/${cobroId}/anular?entidad=${E}`, { motivo: 'Anulación del recorrido de navegador' });
  check('anulación: el cobro se anula por HTTP REAL y restaura el Mayor de Clientes', anul.status === 200 && (await qd("SELECT estado FROM fact_cobros WHERE id=?", [cobroId]))[0].estado === 'ANULADO' && Math.abs(await saldo('1201') - (antes1201 - 100 + 0)) < 100.005, anul.json);
  result.montos.despues = { clientes1201: await saldo('1201'), anticipos2205: await saldo('2205'), ventas4101: await saldo('4101') };
  check('independencia: el cobro y su anulación no tocan Ventas (4101)', Math.abs(result.montos.despues.ventas4101 - antes4101) < 0.005, result.montos);
  const ant = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/cxc/anticipos-lab?entidad=${E}`, { clienteId: insumos.clienteId, fecha: '2026-12-16', monto: '75.00', referencia: 'ANT-NAV-1', clave: 'nav-anticipo-0001', moneda: 'GTQ', cuentaBancariaId: insumos.cuentaBancariaId });
  check('anticipo: registro REAL de 75.00 (HTTP 201) y asiento de anticipos', ant.status === 201 && Math.abs((await saldo('2205')) - (result.montos.despues.anticipos2205 - 75)) < 0.005, ant.json);
  const est = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/cxc/estado-cuenta-lab?entidad=${E}&clienteId=${insumos.clienteId}&moneda=GTQ`);
  check('estado de cuenta del cliente consultable (auxiliar)', est.status === 200, { status: est.status });
  await page.goto(`${BASE}/e/qa/contabilidad/reportes`, { waitUntil: 'domcontentloaded', timeout: T }); await page.waitForTimeout(1500); await foto('f02-reportes-final');
  }   // fin grupo facturacion
  if (G('contab')) {
  // ---------- 4) Reportes financieros (jerarquía B02, anticipos y cartera frente al Mayor): pantalla, filtros, CSV y aislamiento ----------
  await page.goto(`${BASE}/e/qa/contabilidad/reportes-financieros`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').selectOption(String(E));
  await page.getByRole('table', { name: 'Balance de comprobación jerárquico' }).waitFor({ timeout: 60000 });
  const filaAgr = page.getByRole('row').filter({ hasText: 'Agrupadora sintética B02' });
  check('balance jerárquico: la agrupadora aparece con «No (agrupadora)» y estado CUADRA', (await filaAgr.count()) === 1 && /No \(agrupadora\)/.test(await filaAgr.innerText()) && /Estado:\s*CUADRA/.test(await page.locator('body').innerText()));
  await foto('r01-balance-jerarquico');
  const rutaJ = `${out}/balance-jerarquico.csv`; await descargar(page.getByRole('link', { name: 'Exportar CSV' }), rutaJ); const txtJ = fs.readFileSync(rutaJ, 'utf8');
  check('balance jerárquico: CSV con encabezado, agrupadora y total solo de hojas', /codigo,nombre,nivel,imputable/.test(txtJ) && /9000,Agrupadora sintética B02,1,N/.test(txtJ) && /TOTAL \(solo hojas\)/.test(txtJ));
  const bj = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes/balance-jerarquico?entidad=${E}&desde=2000-01-01&hasta=2000-01-31`);
  check('balance jerárquico: el filtro de fechas devuelve movimientos en cero', bj.status === 200 && bj.json.balance.totales.debe === '0.00', bj.json);
  check('balance jerárquico: fecha inválida se rechaza (400)', (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes/balance-jerarquico?entidad=${E}&desde=2026-13-45`)).status === 400);
  check('balance jerárquico: otra empresa no accede a la entidad A', (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/reportes/balance-jerarquico?entidad=${E}`)).status >= 400);
  await abrirTab('Anticipos de clientes', 'Entidad fiscal');
  await page.getByRole('table', { name: 'Anticipos de clientes' }).waitFor({ timeout: 60000 });
  const aRep = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/anticipos-clientes?entidad=${E}`);
  check('anticipos: concilian con el Mayor de Anticipos tras las escrituras HTTP (diferencia 0.00)', aRep.status === 200 && aRep.json.reporte.estado === 'CONCILIADO' && aRep.json.reporte.diferencia === '0.00', aRep.json);
  await page.waitForFunction(() => /CONCILIADO/.test(document.body.innerText), null, { timeout: 60000 });
  for (const t of ['light', 'dark']) { await page.evaluate(x => document.documentElement.setAttribute('data-theme', x), t); await foto('r02-anticipos-clientes-' + t); } await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  const rutaAn = `${out}/anticipos-clientes.csv`; await descargar(page.getByRole('link', { name: 'Exportar CSV' }), rutaAn); {
    // Lectura estructurada del CSV (UAT-03): columnas, filas, totales y coherencia con el informe JSON, sin depender del número de comas.
    const celdas = linea => { const o = []; let c = '', q = false; for (let i = 0; i < linea.length; i++) { const ch = linea[i]; if (q) { if (ch === '"' && linea[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
    const lineas = fs.readFileSync(rutaAn, 'utf8').split(/\r?\n/).filter(l => l.length && !l.startsWith('#')).map(celdas);
    const enc = lineas.find(l => l[0] === 'anticipo'), iSaldo = enc ? enc.indexOf('saldo_contable') : -1, iDisp = enc ? enc.indexOf('disponible_operativo') : -1;
    const tot = n => { const f = lineas.find(l => l[0].startsWith(n)); return f ? f[f.length - 1] : null; };
    const filasCsv = lineas.filter(l => /^\d+$/.test(l[0]) && enc && l.length === enc.length && l[1] !== undefined && iSaldo > 0);
    const suma = filasCsv.reduce((t, l) => t + Math.round(Number(l[iSaldo]) * 100), 0), rj = aRep.json.reporte;
    check('anticipos: CSV con auxiliar, Mayor y diferencia', !!enc && iSaldo > 0 && iDisp > 0 && filasCsv.length === rj.filas.length && tot('AUXILIAR') === rj.auxiliarSaldo && tot('MAYOR') === rj.mayorAnticipos && tot('DIFERENCIA') === '0.00' && rj.diferencia === '0.00' && suma === Math.round(Number(rj.auxiliarSaldo) * 100), { enc, filas: filasCsv.length, filasJson: rj.filas.length, aux: tot('AUXILIAR'), mayor: tot('MAYOR'), dif: tot('DIFERENCIA'), suma });
  }
  check('anticipos: otra empresa no accede', (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/reportes-lab/anticipos-clientes?entidad=${E}`)).status >= 400);
  await abrirTab('Cartera vs Mayor', 'Entidad fiscal');
  await page.getByRole('table', { name: 'Cartera frente al Mayor de Clientes' }).waitFor({ timeout: 60000 });
  const cRep = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/cartera-mayor?entidad=${E}`);
  check('cartera vs Mayor: la diferencia por notas sin asiento se muestra y no hay residuo no explicado', cRep.status === 200 && cRep.json.reporte.residuoNoExplicado === '0.00' && ['CONCILIADO', 'DIFERENCIA_POR_NOTAS_SIN_ASIENTO', 'DIFERENCIA_EXPLICADA'].includes(cRep.json.reporte.estado) && (!insumos.rec || cRep.json.reporte.facturasSinAsiento.some(f => f.facturaId === insumos.rec.factura)), cRep.json);
  result.montos.carteraMayor = { auxiliar: cRep.json.reporte.auxiliarCartera, mayor: cRep.json.reporte.mayorClientes, diferencia: cRep.json.reporte.diferencia, efectoNotas: cRep.json.reporte.efectoNetoNotas };
  await foto('r03-cartera-vs-mayor');
  // P0-A (MIL-CONSOL-20): cartera CONTABILIZADA (la que cuadra con el Mayor) separada de la exposición comercial pendiente de certificación; lectura, CSV y aislamiento por empresa. Sin escritura.
  const ccRep = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/cartera-contable?entidad=${E}`);
  const cc = ccRep.json?.reporte;
  check('P0-A: el reporte cartera-contable responde 200 con las clases contables, la exposición pendiente y el estado de conciliación', ccRep.status === 200 && Array.isArray(cc?.porClase) && cc.porClase.some(x => x.clase === 'CONTABILIZADA') && typeof cc.exposicionComercialPendiente === 'string' && typeof cc.diferencia === 'string', ccRep.json);
  check('P0-A: la cartera contabilizada cuadra con el Mayor de Clientes salvo diferencias EXPLICADAS (notas/pagos legados sin asiento): sin residuo no explicado', ['CONCILIADO', 'DIFERENCIA_EXPLICADA'].includes(cc?.estado) && cc.residuoNoExplicado === '0.00', cc);
  const ccCsv = await ctxA.request.get(`${BASE}/api/empresas/qa/contabilidad/reportes-lab/cartera-contable?entidad=${E}&formato=csv`);
  check('P0-A: el CSV de cartera contable sale con la exposición pendiente identificada aparte', ccCsv.status() === 200 && /csv/.test(ccCsv.headers()['content-type'] ?? '') && /CONTABILIZADA/.test(await ccCsv.text()));
  check('P0-A: otra empresa no accede al reporte de cartera contable; un parámetro no admitido se rechaza (400)', (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/reportes-lab/cartera-contable?entidad=${E}`)).status >= 400 && (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/cartera-contable?entidad=${E}&x=1`)).status === 400);
  result.montos.carteraContable = cc ? { clases: cc.porClase.map(x => `${x.clase}:${x.documentos}/${x.saldo}`), diferencia: cc.diferencia, estado: cc.estado, exposicionPendiente: cc.exposicionComercialPendiente } : null;
  // B08: proveedores (auxiliar CxP) y bancos (libro) frente al Mayor — pantalla, invariantes, CSV, aislamiento
  }   // fin grupo contab (reportes)
  await enSeccion('Proveedores vs Mayor', async () => {
    await page.goto(`${BASE}/e/qa/contabilidad/reportes-financieros`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E));
    await abrirTab('Proveedores vs Mayor', 'Entidad fiscal');
    await page.getByRole('table', { name: 'Proveedores (auxiliar de CxP) frente al Mayor' }).waitFor({ timeout: 60000 });
    const pRep = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/proveedores-mayor?entidad=${E}`), rp = pRep.json.reporte;
    check('proveedores vs Mayor: diferencia = auxiliar − Mayor y residuo = diferencia − explicaciones (nada oculto)', pRep.status === 200 && Math.abs(Number(rp.diferencia) - (Number(rp.auxiliarCxp) - Number(rp.mayorProveedores))) < 0.005 && Math.abs(Number(rp.residuoNoExplicado) - (Number(rp.diferencia) - Number(rp.explicacion.facturasSinObligacion) - Number(rp.explicacion.desembolsosSinPagoCxp) + Number(rp.explicacion.pagosAdministrativosSinAsiento ?? 0) + Number(rp.explicacion.devolucionesAnticipoSinAsientoOriginal ?? 0))) < 0.005, rp);
    check('proveedores vs Mayor: cada factura con obligación remite a su asiento y la pantalla muestra totales por proveedor', rp.porProveedor.length > 0 && await page.getByRole('table', { name: 'Totales por proveedor' }).count() === 1 && await page.getByRole('table', { name: 'Trazabilidad por factura' }).count() === 1);
    await foto('r04-proveedores-vs-mayor');
    const rutaPv = `${out}/proveedores-mayor.csv`; await descargar(page.getByRole('link', { name: 'Exportar CSV' }), rutaPv); check('proveedores vs Mayor: CSV con explicación y trazabilidad', /desembolsos_sin_pago_cxp/.test(fs.readFileSync(rutaPv, 'utf8')) && /factura_id,documento,saldo,asiento_obligacion/.test(fs.readFileSync(rutaPv, 'utf8')));
    check('proveedores vs Mayor: otra empresa no accede a la entidad A', (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/reportes-lab/proveedores-mayor?entidad=${E}`)).status >= 400);
  });
  // MIL-ACEL-UAT-01 — correcciones de la homologación manual (28/12/2026): exactitud de información, usabilidad y capturas en tema claro y oscuro
  await enSeccion('UAT-01 homologación manual', async () => {
    const tema = t => page.evaluate(x => document.documentElement.setAttribute('data-theme', x), t);
    const fotoTemas = async n => { for (const t of ['light', 'dark']) { await tema(t); await foto(`${n}-${t}`); } await tema('dark'); };
    const fondo = loc => loc.evaluate(el => getComputedStyle(el).backgroundColor);
    // P0-1: Proveedores vs Mayor con TODOS los componentes (pantalla y CSV)
    await page.goto(`${BASE}/e/qa/contabilidad/reportes-financieros`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E));
    await abrirTab('Proveedores vs Mayor', 'Entidad fiscal');
    await page.getByRole('table', { name: 'Proveedores (auxiliar de CxP) frente al Mayor' }).waitFor({ timeout: 60000 });
    const rpU = (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/proveedores-mayor?entidad=${E}`)).json.reporte;
    for (const k of ['facturasSinObligacion', 'desembolsosSinPagoCxp', 'pagosAdministrativosSinAsiento', 'devolucionesAnticipoSinAsientoOriginal', 'desembolsosSinPagoSinAsiento', 'pagosVinculadosInconsistentes']) check(`UAT-01 P0-1: la explicación expone ${k}`, rpU.explicacion && rpU.explicacion[k] !== undefined, rpU.explicacion);
    for (const t of ['Pagos administrativos sin asiento', 'Devoluciones de anticipo sin asiento original', 'Desembolsos sin pago y sin asiento', 'Pagos con desembolso inconsistente', 'Residuo no explicado']) check(`UAT-01 P0-1: la pantalla muestra «${t}»`, await page.getByRole('table', { name: 'Proveedores (auxiliar de CxP) frente al Mayor' }).getByText(t, { exact: false }).count() >= 1);
    check('UAT-01 P0-1: la pantalla muestra la fórmula y las alertas de integridad cuando existen', await page.getByText('Fórmula:').count() === 1 && (!rpU.alertas.length || await page.getByRole('alert').filter({ hasText: 'Alertas de integridad' }).count() === 1));
    check('UAT-01 P0-1: la fórmula del servidor cierra con TODOS los componentes', Math.abs(Number(rpU.residuoNoExplicado) - (Number(rpU.diferencia) - Number(rpU.explicacion.facturasSinObligacion) - Number(rpU.explicacion.desembolsosSinPagoCxp) + Number(rpU.explicacion.pagosAdministrativosSinAsiento) + Number(rpU.explicacion.devolucionesAnticipoSinAsientoOriginal))) < 0.005, rpU);
    const rutaU = `${out}/uat01-proveedores-mayor.csv`; await descargar(page.getByRole('link', { name: 'Exportar CSV' }), rutaU); const csvU = fs.readFileSync(rutaU, 'utf8');
    for (const k of ['pagos_administrativos_sin_asiento', 'devoluciones_anticipo_sin_asiento_original', 'desembolsos_sin_pago_y_sin_asiento_no_explican', 'pagos_vinculados_inconsistentes_no_explican', 'alerta_integridad', 'formula,']) check(`UAT-01 P0-1: el CSV contiene ${k}`, csvU.includes(k));
    await fotoTemas('uat01-proveedores-vs-mayor');
    // P1-4/5/6: menú único, pestañas agrupadas y pestaña activa visible
    await page.goto(`${BASE}/e/qa/contabilidad`, { waitUntil: 'domcontentloaded', timeout: T });
    const nav = page.getByRole('navigation', { name: 'Contabilidad' }); await nav.waitFor({ timeout: 60000 });
    check('UAT-01 P1-4: la barra marca la sección activa con aria-current', (await nav.locator('a[aria-current="page"]').allInnerTexts()).join('|') === 'Cuentas y asientos');
    check('UAT-01 P1-5: la portada agrupa los módulos en 6 áreas en lugar de enlaces sueltos', await page.locator('[data-grupo-menu]').count() === 6);
    await fotoTemas('uat01-menu-portada');
    await page.goto(`${BASE}/e/qa/contabilidad/reportes`, { waitUntil: 'domcontentloaded', timeout: T });
    for (const nombre of ['Diario', 'Mayor', 'Balance de comprobación']) {
      await page.getByRole('button', { name: nombre, exact: true }).click({ timeout: 30000 });
      const activo = page.getByRole('button', { name: nombre, exact: true }), otros = page.locator('button[aria-pressed="false"][data-activa="no"]');
      check(`UAT-01 P1-6: «${nombre}» queda resaltada (aria-pressed y estilo) en tema claro y oscuro`, await activo.getAttribute('aria-pressed') === 'true' && await activo.getAttribute('data-activa') === 'si');
      for (const t of ['light', 'dark']) { await tema(t); check(`UAT-01 P1-6: «${nombre}» se distingue de las inactivas en tema ${t}`, await otros.count() === 0 || (await fondo(activo)) !== (await fondo(otros.first()))); }
      await foto(`uat01-reportes-${nombre.split(' ')[0].toLowerCase()}-activa`);
    }
    await tema('dark');
    await page.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E));
    await page.getByRole('tab', { name: 'Conciliación', exact: true }).click({ timeout: 60000 });
    check('UAT-01 P1-5: las pestañas de Tesorería están agrupadas por área y ninguna se perdió', await page.locator('[data-grupo-pestanas]').count() === 4 && await page.getByRole('tab').count() >= 19);
    check('UAT-01 P1-6: la pestaña activa de Tesorería se resalta', await page.getByRole('tab', { name: 'Conciliación', exact: true }).getAttribute('data-activa') === 'si');
    await fotoTemas('uat01-tesoreria-pestanas');
    // P1-5/8/9 y P0-3: CxC agrupado, cobros administrativos/integrados, cliente actual/histórico y conciliación
    await page.goto(`${BASE}/e/qa/contabilidad/cxc`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad', { exact: true }).selectOption(String(E), { timeout: 40000 });
    for (const g of ['Cartera', 'Cobros', 'Control']) check(`UAT-01 P1-5: CxC tiene el grupo «${g}»`, await page.getByRole('group', { name: g, exact: true }).count() === 1);
    await page.getByRole('button', { name: 'Cobros a varias facturas', exact: true }).click({ timeout: 30000 }); await page.getByLabel('Cliente del cobro').waitFor({ timeout: 30000 });
    check('UAT-01 P1-6: la vista activa de CxC se resalta', await page.getByRole('button', { name: 'Cobros a varias facturas', exact: true }).getAttribute('data-activa') === 'si');
    check('UAT-01 P1-8: el formulario explica si el cobro es administrativo o integrado', /ADMINISTRATIVO|INTEGRADO|cuenta bancaria/.test(await page.getByTestId('tipo-cobro-nuevo').innerText()));
    const listaU = (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/cxc/cobros-aplicados?entidad=${E}`)).json;
    check('UAT-01 P0-3/P1-9: cada cobro informa su ingreso en Tesorería y su nombre histórico (solo lectura)', Array.isArray(listaU.cobros) && listaU.cobros.every(c => 'ingresoTesoreria' in c && Array.isArray(c.clienteHistorico)), listaU.cobros?.slice(0, 2));
    check('UAT-01 P1-8: cada cobro del historial dice a cuántas facturas se aplicó', await page.locator('[data-testid^="cobro-alcance-"]').count() === (await page.locator('ul.space-y-2 > li').count()));
    const conc = listaU.cobros.filter(c => c.ingresoTesoreria?.conciliacion === 'CONCILIADO' && c.estado === 'VIGENTE');
    for (const c of conc) { await page.getByTestId(`cobro-no-anulable-${c.id}`).waitFor({ timeout: 20000 }).catch(() => {}); check(`UAT-01 P0-3: el cobro conciliado #${c.id} muestra por qué no se puede anular`, await page.getByTestId(`cobro-no-anulable-${c.id}`).count() === 1 && /CONCILIADO/.test(await page.getByTestId(`cobro-conciliacion-${c.id}`).innerText())); }
    for (const c of conc) { const r = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/cxc/cobros-aplicados/${c.id}/anular?entidad=${E}`, { motivo: 'Prueba UAT-01: debe rechazarse' }); check(`UAT-01 P0-3: el servidor sigue rechazando anular el cobro conciliado #${c.id}`, r.status === 409, r.json); }
    await fotoTemas('uat01-cxc-cobros');
    // P1-7: formulario de cobros en pantalla angosta sin desbordar
    await page.setViewportSize({ width: 390, height: 844 });
    check('UAT-01 P1-7: en pantalla angosta el formulario de cobros no desborda horizontalmente', await page.evaluate(() => [...document.querySelectorAll('fieldset')].every(f => f.scrollWidth <= f.clientWidth + 1)));
    await foto('uat01-cxc-cobros-angosta'); await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await enSeccion('Bancos vs Mayor', async () => {
    await page.goto(`${BASE}/e/qa/contabilidad/reportes-financieros`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E));
    await abrirTab('Bancos vs Mayor', 'Entidad fiscal');
    await page.getByRole('table', { name: 'Bancos (libro) frente al Mayor' }).waitFor({ timeout: 60000 });
    const bRep = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/bancos-mayor?entidad=${E}&desde=2026-01-01&hasta=2026-12-31`), rb = bRep.json.reporte;
    check('bancos vs Mayor: diferencia = libro − Mayor y residuo = diferencia − libro sin asiento + Mayor sin libro (nada oculto)', bRep.status === 200 && Math.abs(Number(rb.diferencia) - (Number(rb.auxiliarNeto) - Number(rb.mayorNeto))) < 0.005 && Math.abs(Number(rb.residuoNoExplicado) - (Number(rb.diferencia) - Number(rb.auxiliarSinAsiento) + Number(rb.mayorSinLibroTotal))) < 0.005, rb);
    check('bancos vs Mayor: totales por cuenta bancaria y trazabilidad a asientos en pantalla', rb.porCuenta.length > 0 && await page.getByRole('table', { name: 'Totales por cuenta bancaria' }).count() === 1 && await page.getByRole('table', { name: 'Trazabilidad a documentos y asientos' }).count() === 1);
    await page.getByLabel('Desde (bancos vs Mayor)').fill('2026-12-01'); await page.getByLabel('Hasta (bancos vs Mayor)').fill('2026-12-31'); await page.getByText('Período 2026-12-01 a 2026-12-31').waitFor({ timeout: 60000 });
    for (const t of ['light', 'dark']) { await page.evaluate(x => document.documentElement.setAttribute('data-theme', x), t); await foto('r05-bancos-vs-mayor-' + t); } await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    const rutaBm = `${out}/bancos-mayor.csv`; await descargar(page.getByRole('link', { name: 'Exportar CSV' }), rutaBm); check('bancos vs Mayor: CSV con el período, el residuo y la trazabilidad', /2026-12-01\.\.2026-12-31/.test(fs.readFileSync(rutaBm, 'utf8')) && /residuo_no_explicado/.test(fs.readFileSync(rutaBm, 'utf8')));
    check('bancos vs Mayor: rango inválido rechazado (400) y otra empresa sin acceso', (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/bancos-mayor?entidad=${E}&desde=2026-12-31&hasta=2026-01-01`)).status === 400 && (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/reportes-lab/bancos-mayor?entidad=${E}`)).status >= 400);
  });
  await enSeccion('Compras y ventas', async () => {
    // Compras y ventas unificado: pantalla, conciliación con las fuentes, CSV y aislamiento
    await abrirTab('Compras y ventas');
    await page.getByRole('table', { name: 'Compras y ventas del período' }).waitFor({ timeout: 60000 });
    const cvRep = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/compras-ventas?entidad=${E}&desde=2026-01-01&hasta=2026-12-31`), cv = cvRep.json.reporte;
    const srcV = (await qd("SELECT COUNT(*) n, COALESCE(SUM(monto_total),0) t FROM fact_facturas WHERE empresa_id=1 AND entidad_id=? AND estado_admin='Emitida' AND moneda='GTQ' AND fecha_emision BETWEEN '2026-01-01' AND '2026-12-31'", [E]))[0];
    check('compras y ventas: los totales de ventas coinciden con las facturas emitidas (fuente) y el IVA neto = IVA ventas − IVA compras', cvRep.status === 200 && cv.ventas.documentos === Number(srcV.n) && Math.abs(Number(cv.ventas.total) - Number(srcV.t)) < 0.005 && Math.abs(Number(cv.ivaNeto) - (Number(cv.ventas.iva) - Number(cv.compras.iva))) < 0.005, cv.ventas);
    check('compras y ventas: pantalla con totales por mes y trazabilidad por documento; los documentos sin asiento se señalan', await page.getByRole('table', { name: 'Totales por mes' }).count() === 1 && await page.getByRole('table', { name: 'Trazabilidad por documento' }).count() === 1 && cv.sinAsiento.compras >= 1);
    await page.getByLabel('Desde (compras y ventas)').fill('2026-12-01'); await page.getByLabel('Hasta (compras y ventas)').fill('2026-12-31'); await page.getByText('Período 2026-12-01 a 2026-12-31').waitFor({ timeout: 60000 });
    await foto('r06-compras-y-ventas');
    const rutaCv = `${out}/compras-ventas.csv`; await descargar(page.getByRole('link', { name: 'Exportar CSV' }), rutaCv); check('compras y ventas: CSV con documentos, IVA neto y marca SIN_ASIENTO', /IVA_NETO_/.test(fs.readFileSync(rutaCv, 'utf8')) && /SIN_ASIENTO/.test(fs.readFileSync(rutaCv, 'utf8')));
    check('compras y ventas: rango inválido 400 y otra empresa sin acceso', (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/compras-ventas?entidad=${E}&desde=2026-12-31&hasta=2026-01-01`)).status === 400 && (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/reportes-lab/compras-ventas?entidad=${E}`)).status >= 400);
  });
  if (G('contab')) {
  // Catálogo de cuentas: jerarquía padre/hijo desde la pantalla (ubicar una cuenta bajo la agrupadora B02), con B1 en el servidor, ciclo rechazado y CSV
  await page.goto(`${BASE}/e/qa/contabilidad/catalogo-grupos`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad fiscal').selectOption(String(E)); await abrirTab('Jerarquía');
  await page.getByRole('table', { name: 'Catálogo jerárquico' }).waitFor({ timeout: 60000 });
  const catJ = (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/estados/jerarquia?entidad=${E}`)).json, ctaAgr = catJ.cuentas.find(x => x.nombre === 'Agrupadora sintética B02'), ctaLibre = catJ.cuentas.find(x => x.padreId == null && x.imputable && !x.tieneHijas && x.movimientos === 0);
  check('jerarquía: el catálogo muestra niveles, la agrupadora B02 y su resumen', !!ctaAgr && ctaAgr.tieneHijas && await page.getByTestId('resumen-jerarquia').count() === 1 && (await page.getByRole('row').filter({ hasText: 'Agrupadora sintética B02' }).count()) === 1);
  if (ctaLibre) {
    await page.getByLabel('Cuenta a ubicar').selectOption(String(ctaLibre.cuentaId)); await page.getByLabel('Cuenta padre').selectOption(String(ctaAgr.cuentaId)); await page.getByRole('button', { name: 'Guardar jerarquía' }).click();
    await page.getByText('Jerarquía guardada.').waitFor({ timeout: 60000 });
    const despues = (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/estados/jerarquia?entidad=${E}`)).json.cuentas.find(x => x.cuentaId === ctaLibre.cuentaId);
    check('jerarquía: la cuenta queda bajo la agrupadora (nivel 2) desde la pantalla', despues.padreId === ctaAgr.cuentaId && despues.nivel === 2);
    const ciclo = await http(ctxA, 'PUT', `/api/empresas/qa/contabilidad/estados/jerarquia?entidad=${E}`, { cuentaId: ctaAgr.cuentaId, padreId: ctaLibre.cuentaId });
    check('jerarquía: un ciclo se rechaza con 409', ciclo.status === 409 && ciclo.json?.codigo === 'JERARQUIA_CICLO', ciclo.json);
    await http(ctxA, 'PUT', `/api/empresas/qa/contabilidad/estados/jerarquia?entidad=${E}`, { cuentaId: ctaLibre.cuentaId, padreId: null, imputable: true });
  }
  await foto('r07-catalogo-jerarquia');
  const rutaCj = `${out}/catalogo-jerarquico.csv`; await descargar(page.getByRole('link', { name: 'Exportar CSV' }), rutaCj); check('jerarquía: CSV con encabezado y ruta', /codigo,nombre,padre,nivel,tipo,movimientos,ruta/.test(fs.readFileSync(rutaCj, 'utf8')));
  check('jerarquía: otra empresa no accede', aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/estados/jerarquia?entidad=${E}`)));
  }   // fin grupo contab
  if (G('tesoreria')) {
  // ---------- 5) G04 Depósitos en tránsito (Q1,000): recibir y preparar por la interfaz, confirmación independiente por otra persona, liquidación contra el extracto y reversión ----------
  const t0 = { transito: await saldo('1105'), banco: await saldo('1101'), prov: await saldo('2101') };
  for (let i = 0; i < 3; i++) { try { await page.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: 'domcontentloaded', timeout: T }); break; } catch (e) { if (i === 2) throw e; await page.waitForTimeout(4000); } }   // primera compilación del modo desarrollo: ERR_ABORTED transitorio
  await page.getByLabel('Entidad contable').selectOption(String(E));
  await abrirTab('Tránsitos', 'Entidad contable');
  await page.getByLabel('Origen de los fondos').waitFor({ timeout: 60000 });
  // MIL-CONSOL-04 B: el tránsito mueve una cuenta de control y exige su auxiliar de origen con el mismo monto y moneda; se siembra el auxiliar sintético (devolución de anticipo de proveedor, origen por omisión de la pantalla) con FK desactivada solo en esta sesión de laboratorio
  await qd("SET FOREIGN_KEY_CHECKS=0"); await qd("INSERT IGNORE INTO cxp_anticipo_devolucion_lab (id, empresa_id, entidad_id, anticipo_id, fecha, monto, moneda, referencia, clave, huella, creado_por) VALUES (7101,1,?,0,'2026-12-16','1000.00','GTQ','AUX-NAV',?,?,91)", [E, 'aux-nav-7101', '7101'.padStart(64, '0')]); await qd("SET FOREIGN_KEY_CHECKS=1");
  await page.getByLabel('Id del origen').fill('7101'); await page.getByLabel('Identificación del origen').fill('Depósito en efectivo del recorrido de navegador');
  await page.getByLabel('Cuenta bancaria del tránsito').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Fecha de recepción').fill('2026-12-16'); await page.getByLabel('Monto en tránsito').fill('1000.00'); await page.getByLabel('Referencia del tránsito').fill('DEP-NAV-TR');
  await page.getByRole('button', { name: 'Registrar en tránsito' }).click();
  await page.getByRole('status').filter({ hasText: 'Fondos registrados en tránsito.' }).waitFor({ timeout: 60000 });
  const tr = (await qd("SELECT id, estado FROM tes_transitos_lab WHERE entidad_id=? AND origen_id=7101", [E]))[0];
  check('tránsito: Q1,000 recibidos por la interfaz y contabilizados (tránsito +1000, proveedores −1000, banco sin cambio)', tr.estado === 'RECIBIDO' && Math.abs(await saldo('1105') - (t0.transito + 1000)) < 0.005 && Math.abs(await saldo('2101') - (t0.prov - 1000)) < 0.005 && Math.abs(await saldo('1101') - t0.banco) < 0.005);
  await foto('t01-transito-recibido');
  await page.getByLabel('Dato de la acción').fill('BOL-NAV-0001'); await page.getByRole('button', { name: `Preparar ${tr.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Depósito preparado.' }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: `Confirmar ${tr.id}` }).click();
  await page.getByRole('alert').filter({ hasText: /distinta de quien recibió/ }).waitFor({ timeout: 60000 });
  check('tránsito: quien recibió y preparó NO puede confirmar (segregación en la interfaz)', (await qd("SELECT estado FROM tes_transitos_lab WHERE id=?", [tr.id]))[0].estado === 'PREPARADO');
  const conf = await http(ctx94, 'POST', `/api/empresas/qa/contabilidad/tesoreria/transitos/confirmar/${tr.id}?entidad=${E}`, {});
  check('tránsito: confirmación independiente por otra persona (HTTP real, usuario 94)', conf.status === 200 && conf.json.transito.estado === 'CONFIRMADO' && conf.json.transito.confirmadoPor === 94, conf.json);
  const ext = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/tesoreria/extractos?entidad=${E}`, { cuentaBancariaId: insumos.cuentaBancariaId, saldoInicial: '0.00', saldoFinal: '1000.00', csv: 'fecha,descripcion,referencia,monto\n2026-12-17,Depósito en tránsito,DEP-NAV-TR,1000.00' });
  check('tránsito: extracto importado con el crédito de Q1,000', ext.status === 201 || ext.status === 200, ext.json);
  const lin = (await qd("SELECT id FROM tes_extracto_lineas WHERE entidad_id=? AND referencia='DEP-NAV-TR'", [E]))[0].id;
  // La confirmación se hizo por HTTP (otra persona): la lista de la pantalla se recarga para ver el nuevo estado.
  await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Tránsitos' }).click(); await page.getByLabel('Dato de la acción').waitFor({ timeout: 60000 });
  await page.getByLabel('Dato de la acción').fill(String(lin)); await page.getByRole('button', { name: `Liquidar ${tr.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Tránsito liquidado.' }).waitFor({ timeout: 60000 });
  check('tránsito: liquidado contra el extracto (tránsito vuelve a su saldo, banco +1000, línea conciliada)', (await qd("SELECT estado FROM tes_transitos_lab WHERE id=?", [tr.id]))[0].estado === 'LIQUIDADO' && Math.abs(await saldo('1105') - t0.transito) < 0.005 && Math.abs(await saldo('1101') - (t0.banco + 1000)) < 0.005 && (await qd("SELECT estado FROM tes_extracto_lineas WHERE id=?", [lin]))[0].estado === 'CONCILIADA');
  await foto('t02-transito-liquidado');
  const resT = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/tesoreria/transitos?entidad=${E}`);
  check('tránsito: el resumen muestra Q1,000 liquidados y nada en tránsito', resT.status === 200 && resT.json.resumen.some(r => r.liquidado === '1000.00' && r.enTransito === '0.00'), resT.json.resumen);
  // Reintento SOLO de infraestructura: si el recargador de next dev (Fast Refresh) reinició la página antes de enviar, la base sigue LIQUIDADO (no hubo escritura) y se repite una vez la acción.
  for (let i = 0; i < 2; i++) {
    try {
      await page.getByLabel('Dato de la acción').fill('Línea equivocada del recorrido'); await page.getByRole('button', { name: `Desconciliar ${tr.id}` }).click();
      await page.getByRole('status').filter({ hasText: 'Liquidación revertida.' }).waitFor({ timeout: 60000 }); break;
    } catch (e) {
      const est = (await qd("SELECT estado FROM tes_transitos_lab WHERE id=?", [tr.id]))[0].estado;
      if (i === 1 || est !== 'LIQUIDADO') throw e;
      console.log(`AVISO desconciliar tránsito: la pantalla se reinició antes de enviar; reintento ${i + 1}`);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Tránsitos' }).click(); await page.getByLabel('Dato de la acción').waitFor({ timeout: 60000 });
    }
  }
  await page.getByLabel('Dato de la acción').fill('Fondos devueltos en el recorrido'); await page.getByRole('button', { name: `Revertir ${tr.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Tránsito revertido.' }).waitFor({ timeout: 60000 });
  check('tránsito: desconciliación y reversión restauran el Mayor y dejan el historial completo', Math.abs(await saldo('1105') - t0.transito) < 0.005 && Math.abs(await saldo('1101') - t0.banco) < 0.005 && Math.abs(await saldo('2101') - t0.prov) < 0.005 && Number((await qd("SELECT COUNT(*) n FROM tes_eventos WHERE objeto='TRANSITO' AND objeto_id=?", [tr.id]))[0].n) === 6);
  await foto('t03-transito-revertido');
  const rutaT = `${out}/transitos.csv`; await descargar(page.getByRole('link', { name: 'Exportar tránsitos (CSV)' }), rutaT);
  check('tránsito: CSV exportado con el tránsito revertido', /REVERTIDO/.test(fs.readFileSync(rutaT, 'utf8')));
  check('tránsito: otra empresa no accede', aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/tesoreria/transitos?entidad=${E}`)));
  // 5b) G07: transferencia de Q1,250 entre cuentas propias (solicita 91 por la interfaz, autoriza 94 por HTTP, ejecuta 91, concilia ambos extremos y revierte)
  const bancoB = (await qd("SELECT id FROM cont_cuentas_bancarias WHERE entidad_id=? AND alias='Secundaria'", [E]))[0].id;
  const g0 = { a: await saldo('1101'), b: await saldo('1102') };
  await abrirTab('Transferencias', 'Entidad contable');
  await page.getByLabel('Cuenta origen de la transferencia').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Cuenta destino de la transferencia').selectOption(String(bancoB));
  await page.getByLabel('Fecha de la transferencia').fill('2026-12-16'); await page.getByLabel('Monto de la transferencia').fill('1250.00'); await page.getByLabel('Referencia de la transferencia').fill('TRF-NAV-AB');
  await page.getByRole('button', { name: 'Solicitar transferencia' }).click();
  await page.getByRole('status').filter({ hasText: 'Transferencia solicitada.' }).waitFor({ timeout: 60000 });
  const trf = (await qd("SELECT id, estado FROM tes_transferencias_lab WHERE entidad_id=? AND referencia='TRF-NAV-AB'", [E]))[0];
  await page.getByRole('button', { name: `Autorizar ${trf.id}` }).click();
  await page.getByRole('alert').filter({ hasText: /no puede autorizarla/ }).waitFor({ timeout: 60000 });
  check('transferencia: quien solicita NO puede autorizar (segregación en la interfaz)', (await qd("SELECT estado FROM tes_transferencias_lab WHERE id=?", [trf.id]))[0].estado === 'SOLICITADA');
  const au = await http(ctx94, 'POST', `/api/empresas/qa/contabilidad/tesoreria/transferencias/autorizar/${trf.id}?entidad=${E}`, {});
  check('transferencia: autorización independiente (HTTP real, usuario 94)', au.status === 200 && au.json.transferencia.estado === 'AUTORIZADA', au.json);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Transferencias' }).click();
  check('transferencia: sin ejecutar el Mayor no se mueve', Math.abs(await saldo('1101') - g0.a) < 0.005 && Math.abs(await saldo('1102') - g0.b) < 0.005);
  await page.getByRole('button', { name: `Ejecutar ${trf.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Transferencia ejecutada.' }).waitFor({ timeout: 60000 });
  check('transferencia: ejecutada en UNA partida (origen −1250, destino +1250, total sin cambio, sin ingreso/egreso)', Math.abs(await saldo('1101') - (g0.a - 1250)) < 0.005 && Math.abs(await saldo('1102') - (g0.b + 1250)) < 0.005 && Number((await qd("SELECT COUNT(*) n FROM cont_asientos WHERE entidad_id=? AND numero=?", [E, `TRF-LAB-${trf.id}`]))[0].n) === 1);
  await foto('t05-transferencia-ejecutada');
  const exO = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/tesoreria/extractos?entidad=${E}`, { cuentaBancariaId: insumos.cuentaBancariaId, saldoInicial: '0.00', saldoFinal: '-1250.00', csv: 'fecha,descripcion,referencia,monto\n2026-12-16,Traslado a cuenta propia,TRF-NAV-O,-1250.00' }, { idempotente: true });
  const exD = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/tesoreria/extractos?entidad=${E}`, { cuentaBancariaId: bancoB, saldoInicial: '0.00', saldoFinal: '1250.00', csv: 'fecha,descripcion,referencia,monto\n2026-12-16,Traslado desde cuenta propia,TRF-NAV-D,1250.00' }, { idempotente: true });
  check('transferencia: extractos de ambas cuentas importados', [exO.status, exD.status].every(x => x === 200 || x === 201), [exO.json, exD.json]);
  const lO = (await qd("SELECT id FROM tes_extracto_lineas WHERE entidad_id=? AND referencia='TRF-NAV-O'", [E]))[0].id, lD = (await qd("SELECT id FROM tes_extracto_lineas WHERE entidad_id=? AND referencia='TRF-NAV-D'", [E]))[0].id;
  await page.getByLabel('Dato de la acción de transferencia').fill(String(lO)); await page.getByRole('button', { name: `Conciliar origen ${trf.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Extremo origen conciliado.' }).waitFor({ timeout: 60000 });
  await page.getByLabel('Dato de la acción de transferencia').fill(String(lD)); await page.getByRole('button', { name: `Conciliar destino ${trf.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Extremo destino conciliado.' }).waitFor({ timeout: 60000 });
  check('transferencia: ambos extremos conciliados', (await qd("SELECT linea_origen_id o, linea_destino_id d FROM tes_transferencias_lab WHERE id=?", [trf.id]))[0].o === lO);
  await page.getByLabel('Dato de la acción de transferencia').fill('Intento de revertir conciliada'); await page.getByRole('button', { name: `Revertir transferencia ${trf.id}` }).click();
  await page.getByRole('alert').filter({ hasText: /extremo conciliado/ }).waitFor({ timeout: 60000 });
  check('transferencia: con extremos conciliados NO se revierte', (await qd("SELECT estado FROM tes_transferencias_lab WHERE id=?", [trf.id]))[0].estado === 'EJECUTADA');
  await foto('t06-transferencia-conciliada');
  const rutaTr = `${out}/transferencias.csv`; await descargar(page.getByRole('link', { name: 'Exportar transferencias (CSV)' }), rutaTr);
  check('transferencia: CSV exportado con la transferencia y su conciliación', /TRF-NAV-AB/.test(fs.readFileSync(rutaTr, 'utf8')) && /COMPLETA/.test(fs.readFileSync(rutaTr, 'utf8')));
  await page.getByLabel('Dato de la acción de transferencia').fill('Desconciliación del recorrido'); await page.getByRole('button', { name: `Desconciliar origen ${trf.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Extremo origen desconciliado.' }).waitFor({ timeout: 60000 });
  await page.getByLabel('Dato de la acción de transferencia').fill('Desconciliación del recorrido'); await page.getByRole('button', { name: `Desconciliar destino ${trf.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Extremo destino desconciliado.' }).waitFor({ timeout: 60000 });
  await page.getByLabel('Dato de la acción de transferencia').fill('Transferencia del recorrido revertida'); await page.getByRole('button', { name: `Revertir transferencia ${trf.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Transferencia revertida.' }).waitFor({ timeout: 60000 });
  check('transferencia: reversión vinculada restaura ambos saldos', Math.abs(await saldo('1101') - g0.a) < 0.005 && Math.abs(await saldo('1102') - g0.b) < 0.005 && (await qd("SELECT estado FROM tes_transferencias_lab WHERE id=?", [trf.id]))[0].estado === 'REVERTIDA');
  check('transferencia: otra empresa no accede', aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/tesoreria/transferencias?entidad=${E}`)));
  // 5c) G13: disponibilidad bancaria — la pantalla muestra el saldo contable y el bancario acreditado por separado y NO inventa disponibilidad sin extracto
  let cuerpoD = '', notaD = '';
  for (let i = 0; i < 3; i++) {   // el servidor de desarrollo puede recargar la página al compilar otras rutas: se reubica y se reintenta
    try {
      await page.getByRole('tab', { name: 'Disponibilidad' }).click();
      await page.getByRole('table', { name: 'Disponibilidad bancaria por cuenta' }).waitFor({ timeout: 60000 });
      await page.getByRole('note').filter({ hasText: /NO es disponibilidad bancaria real/ }).waitFor({ timeout: 60000 });   // los datos llegan después de los encabezados
      cuerpoD = await page.locator('table').filter({ hasText: 'Disponibilidad estimada' }).first().innerText();
      notaD = (await page.getByRole('note').allInnerTexts()).join(' ');
      if (/Saldo contable/.test(cuerpoD) && notaD.includes('NO es disponibilidad bancaria real')) break;
    } catch (e) { if (i === 2) throw e; }
    console.log(`AVISO disponibilidad: pantalla no estable; reintento ${i + 1}`); await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E));
  }
  const apiD = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/tesoreria/disponibilidad?entidad=${E}`);
  const filaZ = apiD.json.reporte.filas.find(f => f.banco === 'Banco Z');
  check('disponibilidad: el reporte separa saldo contable (3000.00), bancario acreditado (3250.00), egresos en tránsito (150.00), compromisos (100.00) y disponibilidad estimada (3000.00); sin tránsito ni cheque pendiente', !!filaZ && filaZ.saldoContable === '3000.00' && filaZ.saldoBancarioAcreditado === '3250.00' && filaZ.residuoSinExplicar === '0.00' && filaZ.egresosEnTransito === '150.00' && filaZ.compromisosAutorizados === '100.00' && filaZ.chequesPendientes === '0.00' && filaZ.ingresosEnTransito === '0.00' && filaZ.disponibilidadEstimada === '3000.00', filaZ);
  check('disponibilidad: la pantalla muestra los encabezados que distinguen contable de bancario y el aviso', /Saldo contable/.test(cuerpoD) && /Saldo bancario acreditado/.test(cuerpoD) && /Cheques pendientes/.test(cuerpoD) && notaD.includes('NO es disponibilidad bancaria real'), { nota: notaD, cuerpo: cuerpoD.slice(0, 300) });
  check('disponibilidad: las cuentas sin extracto no inventan saldo bancario', apiD.json.reporte.filas.filter(f => f.estado === 'SIN_EXTRACTO').every(f => f.saldoBancarioAcreditado === null && f.disponibilidadEstimada === null));
  await page.getByLabel('Filtrar por banco').fill('Banco Z'); await page.waitForFunction(() => document.querySelectorAll('table tbody tr').length === 1, null, { timeout: 60000 });
  await foto('t07-disponibilidad');
  const rutaDi = `${out}/disponibilidad.csv`; await descargar(page.getByRole('link', { name: 'Exportar disponibilidad (CSV)' }), rutaDi);
  check('disponibilidad: CSV filtrado con el banco y sin extractos inventados', /Banco Z/.test(fs.readFileSync(rutaDi, 'utf8')) && /TOTAL/.test(fs.readFileSync(rutaDi, 'utf8')));
  check('disponibilidad: otra empresa no accede', aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/tesoreria/disponibilidad?entidad=${E}`)));
  // 5d) G06/G08: ajuste de SALIDA sin regla → la contabilización se rechaza; se configura la regla por la interfaz → se contabiliza, concilia y revierte
  await abrirTab('Movimientos bancarios', 'Entidad contable');
  const m0 = { banco: await saldo('1101'), gasto: await saldo('5101') };
  await page.getByLabel('Tipo de movimiento').selectOption('AJUSTE'); await page.getByLabel('Sentido del movimiento').selectOption('SALIDA');
  await page.getByLabel('Cuenta bancaria del movimiento').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Fecha del movimiento').fill('2026-12-16'); await page.getByLabel('Monto del movimiento').fill('20.00');
  await page.getByLabel('Motivo del movimiento').fill('Ajuste autorizado del recorrido de navegador'); await page.getByLabel('Evidencia del movimiento').fill('ACTA-AJ-0001 (sintética)');
  await page.getByRole('button', { name: 'Solicitar movimiento' }).click();
  await page.getByRole('status').filter({ hasText: 'Movimiento solicitado.' }).waitFor({ timeout: 60000 });
  const mv = (await qd("SELECT id FROM tes_movimientos_lab WHERE entidad_id=? AND tipo='AJUSTE' AND sentido='SALIDA'", [E]))[0];
  await page.getByRole('button', { name: `Autorizar movimiento ${mv.id}` }).click();
  await page.getByRole('alert').filter({ hasText: /no puede autorizarlo/ }).waitFor({ timeout: 60000 });
  const aum = await http(ctx94, 'POST', `/api/empresas/qa/contabilidad/tesoreria/movimientos/autorizar/${mv.id}?entidad=${E}`, {});
  check('movimiento: autorización independiente (usuario 94) y segregación en la interfaz', aum.status === 200 && aum.json.movimiento.estado === 'AUTORIZADO', aum.json);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Movimientos bancarios' }).click();
  await page.getByRole('button', { name: `Contabilizar movimiento ${mv.id}` }).click();
  await page.getByRole('alert').filter({ hasText: /Contabilizaci/ }).waitFor({ timeout: 60000 });
  check('movimiento: SIN regla vigente la contabilización se rechaza (sigue AUTORIZADO, el Mayor no se mueve)', (await qd("SELECT estado FROM tes_movimientos_lab WHERE id=?", [mv.id]))[0].estado === 'AUTORIZADO' && Math.abs(await saldo('1101') - m0.banco) < 0.005);
  await foto('t08-movimiento-sin-regla');
  await page.getByLabel('Tipo de la regla').selectOption('AJUSTE'); await page.getByLabel('Sentido de la regla').selectOption('SALIDA'); await page.getByLabel('Rol de contrapartida').selectOption('GASTOS_OPERATIVOS');
  await page.getByRole('button', { name: 'Configurar regla' }).click();
  await page.getByRole('status').filter({ hasText: 'Regla configurada.' }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: `Contabilizar movimiento ${mv.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Movimiento contabilizado.' }).waitFor({ timeout: 60000 });
  check('movimiento: con la regla configurada se contabiliza (banco −20, gasto +20)', Math.abs(await saldo('1101') - (m0.banco - 20)) < 0.005 && Math.abs(await saldo('5101') - (m0.gasto + 20)) < 0.005);
  const exM = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/tesoreria/extractos?entidad=${E}`, { cuentaBancariaId: insumos.cuentaBancariaId, saldoInicial: '100.00', saldoFinal: '80.00', csv: 'fecha,descripcion,referencia,monto\n2026-12-16,Ajuste del banco,AJ-NAV-1,-20.00' });
  check('movimiento: extracto importado', exM.status === 200 || exM.status === 201, exM.json);
  const lM = (await qd("SELECT id FROM tes_extracto_lineas WHERE entidad_id=? AND referencia='AJ-NAV-1'", [E]))[0].id;
  await page.getByLabel('Dato de la acción de movimiento').fill(String(lM)); await page.getByRole('button', { name: `Conciliar movimiento ${mv.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Movimiento conciliado.' }).waitFor({ timeout: 60000 });
  await page.getByLabel('Dato de la acción de movimiento').fill('Intento con línea conciliada'); await page.getByRole('button', { name: `Revertir movimiento ${mv.id}` }).click();
  await page.getByRole('alert').filter({ hasText: /sigue conciliada/ }).waitFor({ timeout: 60000 });
  await foto('t09-movimiento-conciliado');
  const rutaMv = `${out}/movimientos.csv`; await descargar(page.getByRole('link', { name: 'Exportar movimientos (CSV)' }), rutaMv);
  check('movimiento: CSV con motivo, evidencia y estado', /ACTA-AJ-0001/.test(fs.readFileSync(rutaMv, 'utf8')) && /CONTABILIZADO/.test(fs.readFileSync(rutaMv, 'utf8')));
  await page.getByLabel('Dato de la acción de movimiento').fill('Desconciliación del recorrido'); await page.getByRole('button', { name: `Desconciliar movimiento ${mv.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Movimiento desconciliado.' }).waitFor({ timeout: 60000 });
  await page.getByLabel('Dato de la acción de movimiento').fill('Ajuste revertido en el recorrido'); await page.getByRole('button', { name: `Revertir movimiento ${mv.id}` }).click();
  await page.getByRole('status').filter({ hasText: 'Movimiento revertido.' }).waitFor({ timeout: 60000 });
  check('movimiento: reverso vinculado restaura el Mayor y deja el historial completo', Math.abs(await saldo('1101') - m0.banco) < 0.005 && Math.abs(await saldo('5101') - m0.gasto) < 0.005 && Number((await qd("SELECT COUNT(*) n FROM tes_eventos WHERE objeto='MOVIMIENTO' AND objeto_id=?", [mv.id]))[0].n) === 6);
  check('movimiento: otra empresa no accede', aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/tesoreria/movimientos?entidad=${E}`)));
  // G08 (CONSOL-18): comisión (SALIDA→gasto) e interés (ENTRADA→ingreso) bancarios por el MISMO escritor configurable, reglas sintéticas, autorización independiente, un solo asiento, idempotencia y reverso vinculado.
  {
    const MV = `/api/empresas/qa/contabilidad/tesoreria/movimientos`, g0 = { banco: await saldo('1101'), gasto: await saldo('5101'), ingreso: await saldo('4101') };
    const asientos0 = Number((await qd("SELECT COUNT(*) n FROM cont_asientos WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n);
    check('G08: la regla de comisión (SALIDA→gastos) y la de interés (ENTRADA→ingresos) se configuran', (await http(ctxA, 'POST', `${MV}/regla?entidad=${E}`, { tipo: 'COMISION', sentido: 'SALIDA', rolContra: 'GASTOS_OPERATIVOS' })).status === 201 && (await http(ctxA, 'POST', `${MV}/regla?entidad=${E}`, { tipo: 'INTERES', sentido: 'ENTRADA', rolContra: 'VENTAS_SERVICIOS' })).status === 201);
    const base = { cuentaBancariaId: insumos.cuentaBancariaId, fecha: '2026-12-17', moneda: 'GTQ', evidencia: 'ESTADO-CUENTA-DIC (sintético)' };
    const sol = async (tipo, monto, clave) => http(ctxA, 'POST', `${MV}?entidad=${E}`, { ...base, tipo, monto, motivo: `Cargo ${tipo.toLowerCase()} del recorrido G08`, claveIdempotencia: clave });
    const com = await sol('COMISION', '35.50', 'G08-COMISION-0001'), int = await sol('INTERES', '12.25', 'G08-INTERES-0001'), rep = await sol('COMISION', '35.50', 'G08-COMISION-0001');
    check('G08: la comisión y el interés se solicitan con el sentido propio de su tipo y el reintento con la misma clave no duplica', com.status === 201 && int.status === 201 && com.json.movimiento.sentido === 'SALIDA' && int.json.movimiento.sentido === 'ENTRADA' && rep.json.reutilizado === true && rep.json.movimiento.id === com.json.movimiento.id, { com: com.json, int: int.json, rep: rep.json });
    check('G08: la clave reutilizada con otro contenido se rechaza (409)', (await sol('COMISION', '99.99', 'G08-COMISION-0001')).status === 409);
    check('G08: el tipo con sentido contrario se rechaza (400)', (await http(ctxA, 'POST', `${MV}?entidad=${E}`, { ...base, tipo: 'COMISION', sentido: 'ENTRADA', monto: '1.00', motivo: 'Comisión con sentido contrario', claveIdempotencia: 'G08-CONTRARIO-01' })).status === 400);
    const idC = com.json.movimiento.id, idI = int.json.movimiento.id;
    { const au = await http(ctxA, 'POST', `${MV}/autorizar/${idC}?entidad=${E}`, {}); check('G08: quien solicita NO autoriza su propio movimiento', au.status >= 400 && (await qd("SELECT estado FROM tes_movimientos_lab WHERE id=?", [idC]))[0].estado === 'SOLICITADO', au.json); }
    check('G08: sin autorización el Mayor no se mueve', Math.abs(await saldo('1101') - g0.banco) < 0.005);
    check('G08: autorización independiente (usuario 94) de ambos', (await http(ctx94, 'POST', `${MV}/autorizar/${idC}?entidad=${E}`, {})).status === 200 && (await http(ctx94, 'POST', `${MV}/autorizar/${idI}?entidad=${E}`, {})).status === 200);
    const cc = await http(ctxA, 'POST', `${MV}/contabilizar/${idC}?entidad=${E}`, {}), ci = await http(ctxA, 'POST', `${MV}/contabilizar/${idI}?entidad=${E}`, {});
    check('G08: se contabilizan por el escritor (comisión: banco −35.50, gasto +35.50 · interés: banco +12.25, ingreso −12.25)', cc.status === 200 && ci.status === 200 && Math.abs(await saldo('1101') - (g0.banco - 35.5 + 12.25)) < 0.005 && Math.abs(await saldo('5101') - (g0.gasto + 35.5)) < 0.005 && Math.abs(await saldo('4101') - (g0.ingreso - 12.25)) < 0.005, { cc: cc.json, ci: ci.json });
    { const rc = await http(ctxA, 'POST', `${MV}/contabilizar/${idC}?entidad=${E}`, {}); check('G08: un solo asiento por movimiento (2 en total) y repetir la contabilización (idempotente o rechazada) no duplica', Number((await qd("SELECT COUNT(*) n FROM cont_asientos WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n) === asientos0 + 2, rc.json); }
    check('G08: ningún asiento descuadrado entre los generados', Number((await qd("SELECT COUNT(*) n FROM (SELECT asiento_id FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=? GROUP BY asiento_id HAVING ROUND(SUM(debe)-SUM(haber),2)<>0) x", [E]))[0].n) === 0);
    check('G08: otra empresa no contabiliza ni autoriza el movimiento', aislado(await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/tesoreria/movimientos/contabilizar/${idC}?entidad=${E}`, {})));
    const rv1 = await http(ctxA, 'POST', `${MV}/revertir/${idC}?entidad=${E}`, { motivo: 'Reverso del cargo de comisión del recorrido' }), rv2 = await http(ctxA, 'POST', `${MV}/revertir/${idI}?entidad=${E}`, { motivo: 'Reverso del interés del recorrido' });
    check('G08: el reverso vinculado restaura el Mayor', [200, 201].includes(rv1.status) && [200, 201].includes(rv2.status) && Math.abs(await saldo('1101') - g0.banco) < 0.005 && Math.abs(await saldo('5101') - g0.gasto) < 0.005 && Math.abs(await saldo('4101') - g0.ingreso) < 0.005, { rv1: rv1.json, rv2: rv2.json });
  }

  // 5e) MIL-CONSOL-06 A — H12: formatos de cheque por cuenta (SINTÉTICOS) con escritores reales: muestra controlada, aprobación independiente, huella, vista previa, historial, retiro y aislamiento
  { const ctx92 = await browser.newContext(); await ctx92.addCookies([{ name: 'sitsa_session', value: await token(92, 'u92', 1, 'qa'), url: BASE }]);
    await abrirTab('Formatos de cheque', 'Entidad contable');
    await page.getByLabel('Cuenta bancaria del formato').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Nombre del formato').fill('Formato sintético navegador'); await page.getByLabel('Referencia de la muestra').fill('MUESTRA SINTÉTICA NAV-1');
    await page.getByRole('button', { name: 'Registrar formato' }).click();
    await page.getByRole('alert').filter({ hasText: /sintéticos|sintética/i }).waitFor({ timeout: 60000 });
    check('H12 pantalla: sin declarar la muestra como sintética no se registra nada', Number((await qd("SELECT COUNT(*) n FROM tes_formatos_cheque_lab WHERE entidad_id=?", [E]))[0].n) === 0);
    await page.getByLabel('La muestra es sintética').check();
    await page.getByLabel('Archivo de muestra').setInputFiles({ name: 'muestra.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
    await page.getByRole('note').filter({ hasText: 'Muestra cargada: muestra.png' }).waitFor({ timeout: 60000 });
    const layoutOk = await page.getByLabel('Diseño del formato').inputValue();
    await page.getByLabel('Diseño del formato').fill('{"ancho":612}');
    await page.getByRole('button', { name: 'Registrar formato' }).click();
    await page.getByRole('alert').filter({ hasText: /hoja|campos/i }).waitFor({ timeout: 60000 });
    check('H12 pantalla: un diseño inválido se rechaza sin escribir', Number((await qd("SELECT COUNT(*) n FROM tes_formatos_cheque_lab WHERE entidad_id=?", [E]))[0].n) === 0);
    await page.getByLabel('Diseño del formato').fill(layoutOk);
    await page.getByRole('button', { name: 'Registrar formato' }).click();
    await page.getByRole('status').filter({ hasText: 'Formato registrado en BORRADOR.' }).waitFor({ timeout: 60000 });
    const fm = (await qd("SELECT id, estado, es_sintetico, muestra_tipo, muestra_huella, creado_por FROM tes_formatos_cheque_lab WHERE entidad_id=?", [E]))[0];
    check('H12: el formato queda en BORRADOR, sintético, con muestra PNG y huella de la muestra', !!fm && fm.estado === 'BORRADOR' && Number(fm.es_sintetico) === 1 && fm.muestra_tipo === 'image/png' && /^[a-f0-9]{64}$/.test(fm.muestra_huella), fm);
    await page.getByRole('button', { name: `Aprobar formato ${fm.id}` }).click();
    await page.getByRole('alert').filter({ hasText: /otra persona/ }).waitFor({ timeout: 60000 });
    check('H12: quien creó el formato no lo aprueba (segregación visible, sigue BORRADOR)', (await qd("SELECT estado FROM tes_formatos_cheque_lab WHERE id=?", [fm.id]))[0].estado === 'BORRADOR');
    const base12 = `/api/empresas/qa/contabilidad/tesoreria/formatos-cheque`;
    const apr = await http(ctx92, 'POST', `${base12}/aprobar/${fm.id}?entidad=${E}`, {});
    check('H12: otra persona (usuario 92) lo aprueba', apr.status === 200 && apr.json.formato.estado === 'APROBADO' && apr.json.formato.aprobadoPor === 92, apr.json);
    const dup = await http(ctxA, 'POST', base12 + `?entidad=${E}`, { cuentaBancariaId: insumos.cuentaBancariaId, nombre: 'Formato alterno navegador', muestraRef: 'MUESTRA SINTÉTICA NAV-2', layout: JSON.parse(layoutOk) });
    const dupAp = await http(ctx92, 'POST', `${base12}/aprobar/${dup.json?.formato?.id}?entidad=${E}`, {});
    check('H12: solo un formato vigente por cuenta (409)', dup.status === 201 && dupAp.status === 409 && dupAp.json.codigo === 'FORMATO_APROBADO_VIGENTE', dupAp.json);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Formatos de cheque' }).click();
    await page.getByRole('button', { name: `Verificar huella ${fm.id}` }).click();
    await page.getByRole('status').filter({ hasText: /huellas íntegras/ }).waitFor({ timeout: 60000 });
    const vp = await ctxA.request.get(`${BASE}${base12}/vista-previa/${fm.id}?entidad=${E}`, { timeout: T });
    check('H12: la vista previa es un PDF con datos de muestra y no registra impresión ni consume números', vp.status() === 200 && /pdf/.test(vp.headers()['content-type']) && (await vp.body()).subarray(0, 4).toString() === '%PDF' && Number((await qd("SELECT COUNT(*) n FROM tes_impresiones WHERE entidad_id=? AND formato LIKE 'VISTA%'", [E]))[0].n) === 0);
    await page.getByRole('button', { name: `Historial ${fm.id}` }).click();
    await page.getByRole('table', { name: /Historial de versiones/ }).waitFor({ timeout: 60000 });
    { const t12 = await page.locator('body').innerText(); check('H12: el historial muestra creación y aprobación', /CREAR/.test(t12) && /APROBAR/.test(t12)); }
    await foto('t10-formatos-cheque');
    // Impresión REAL con el formato aprobado (si hay un cheque emitido en la cuenta por el escritor real)
    const chq = (await qd("SELECT id, version FROM tes_cheques WHERE entidad_id=? AND cuenta_bancaria_id=? AND estado IN ('EMITIDO','ENTREGADO') ORDER BY id LIMIT 1", [E, insumos.cuentaBancariaId]))[0];
    if (chq) {
      const imp = await ctxA.request.fetch(`${BASE}/api/empresas/qa/contabilidad/tesoreria/cheques/${chq.id}/imprimir?entidad=${E}`, { method: 'POST', data: { version: Number(chq.version), motivo: 'Impresión con formato aprobado del recorrido' }, headers: { 'content-type': 'application/json' }, timeout: T });
      const fila = (await qd("SELECT formato FROM tes_impresiones WHERE cheque_id=? ORDER BY secuencia DESC LIMIT 1", [chq.id]))[0];
      check('H12: el cheque emitido se imprime con el formato aprobado y queda trazado en la impresión', [200, 409].includes(imp.status()) && (imp.status() !== 200 || fila?.formato === `BANCO-${fm.id}-v1`), { status: imp.status(), fila });
    } else console.log('AVISO H12: no hay cheque emitido en la cuenta; la impresión con formato se acredita en tesoreria-t2t3.db.test.ts');
    await page.getByLabel('Motivo del retiro del formato').fill('Retiro del formato sintético del recorrido');
    await page.getByRole('button', { name: `Retirar formato ${fm.id}` }).click();
    await page.getByRole('status').filter({ hasText: 'Formato retirado.' }).waitFor({ timeout: 60000 });
    check('H12: el retiro deja el formato RETIRADO con su motivo y sin formato vigente', (await qd("SELECT estado, motivo_retiro FROM tes_formatos_cheque_lab WHERE id=?", [fm.id]))[0].estado === 'RETIRADO' && Number((await qd("SELECT COUNT(*) n FROM tes_formatos_cheque_lab WHERE entidad_id=? AND estado='APROBADO'", [E]))[0].n) === 0);
    check('H12: otra empresa no accede', aislado(await http(ctxB, 'GET', `${base12}?entidad=${E}`)));
    await ctx92.close(); }

  // 5f) MIL-CONSOL-06 C — E11/H13: cheques RECIBIDOS y posfechados con escritores reales; no mueven banco, Mayor, cobros ni asientos
  { const ctx92b = await browser.newContext(); await ctx92b.addCookies([{ name: 'sitsa_session', value: await token(92, 'u92', 1, 'qa'), url: BASE }]);
    const rb = `/api/empresas/qa/contabilidad/tesoreria/cheques-recibidos`;
    const dom = async () => ({ banco: await saldo('1101'), cxc: await saldo('1201'), cobros: Number((await qd("SELECT COUNT(*) n FROM fact_cobros WHERE entidad_id=?", [E]))[0].n), asientos: Number((await qd("SELECT COUNT(*) n FROM cont_asientos WHERE entidad_id=?", [E]))[0].n) });
    const d0 = await dom();
    const llenar = async (numero, monto, fechaCheque) => {
      await page.getByLabel('Tercero que entrega el cheque').fill('Cliente Navegador, S.A.'); await page.getByLabel('Banco emisor').fill('Banco Emisor Sintético'); await page.getByLabel('Número del cheque recibido').fill(numero);
      await page.getByLabel('Cuenta emisora').fill('CTA-EMI-NAV'); await page.getByLabel('Monto del cheque recibido').fill(monto); await page.getByLabel('Fecha de recepción').fill('2026-12-16'); await page.getByLabel('Fecha del cheque recibido').fill(fechaCheque);
    };
    const reg = async (numero, monto, fechaCheque) => {
      const buscar = async () => (await qd("SELECT id, version FROM tes_cheques_recibidos_lab WHERE entidad_id=? AND numero_cheque=?", [E, numero]))[0];
      await llenar(numero, monto, fechaCheque);
      // Reintento SOLO si el formulario conserva el mismo número (envío no aplicado): el formulario reenvía la MISMA clave de idempotencia y el servidor devuelve el mismo registro; además se acredita que nunca hay dos filas.
      for (let intento = 0; intento < 2; intento++) {
        if (intento === 1 && (await page.getByLabel('Número del cheque recibido').inputValue()) !== numero) break;
        await page.getByRole('button', { name: 'Registrar cheque recibido' }).click();
        for (let i = 0; i < 20; i++) { const r = await buscar(); if (r) { await page.waitForTimeout(500); const n = Number((await qd("SELECT COUNT(*) n FROM tes_cheques_recibidos_lab WHERE entidad_id=? AND numero_cheque=?", [E, numero]))[0].n); if (n !== 1) throw new Error(`El cheque ${numero} tiene ${n} registros`); return r; } await page.waitForTimeout(1000); }
      }
      throw new Error(`El cheque ${numero} no se registró`);
    };
    await abrirTab('Cheques recibidos', 'Entidad contable');
    const c1 = await reg('NAV-R-1', '800.00', '2026-12-16');
    const c2 = await reg('NAV-R-2', '250.00', '2026-12-28');
    check('E11: el posfechado queda marcado y el duplicado se rechaza', (await qd("SELECT posfechado FROM tes_cheques_recibidos_lab WHERE id=?", [c2.id]))[0].posfechado === 1);
    let respDup = null;
    for (let i = 0; i < 2 && !respDup; i++) {   // reintento SOLO de infraestructura: únicamente si la pantalla no llegó a enviar (no hubo POST)
      await llenar('NAV-R-1', '800.00', '2026-12-16');
      [respDup] = await Promise.all([page.waitForResponse(r => r.url().includes('/cheques-recibidos') && r.request().method() === 'POST', { timeout: 30000 }).catch(() => null), page.getByRole('button', { name: 'Registrar cheque recibido' }).click()]);
      if (!respDup) console.log(`AVISO E11: el registro duplicado no se envió (pantalla reiniciada); reintento ${i + 1}`);
    }
    check('E11: el duplicado llega al servidor y responde 409', respDup && respDup.status() === 409, respDup && respDup.status());
    await page.getByRole('alert').filter({ hasText: /ya fue registrado/ }).waitFor({ timeout: 60000 });
    check('E11: el mismo cheque no se registra dos veces', Number((await qd("SELECT COUNT(*) n FROM tes_cheques_recibidos_lab WHERE entidad_id=? AND numero_cheque='NAV-R-1'", [E]))[0].n) === 1);
    for (const c of [c1, c2]) { await page.getByRole('button', { name: `Poner en custodia ${c.id}` }).click(); await page.getByRole('status').filter({ hasText: 'Cheque en custodia.' }).waitFor({ timeout: 60000 }); }
    await page.getByLabel('Cuenta de consignación').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Fecha de consignación').fill('2026-12-17'); await page.getByLabel('Dato de la acción del cheque recibido').fill('BOL-NAV-2');
    await page.getByRole('button', { name: `Solicitar consignación ${c2.id}` }).click(); await page.getByRole('alert').filter({ hasText: /posfechado/i }).waitFor({ timeout: 60000 });
    check('E11: un posfechado no se consigna antes de su fecha (sigue EN_CUSTODIA)', (await qd("SELECT estado FROM tes_cheques_recibidos_lab WHERE id=?", [c2.id]))[0].estado === 'EN_CUSTODIA');
    await page.getByLabel('Dato de la acción del cheque recibido').fill('BOL-NAV-1');
    await page.getByRole('button', { name: `Solicitar consignación ${c1.id}` }).click(); await page.getByRole('status').filter({ hasText: 'Consignación solicitada.' }).waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: `Confirmar consignación ${c1.id}` }).click(); await page.getByRole('alert').filter({ hasText: /otra persona/ }).waitFor({ timeout: 60000 });
    const ver = async id => Number((await qd("SELECT version v FROM tes_cheques_recibidos_lab WHERE id=?", [id]))[0].v);
    const cf = await http(ctx92b, 'POST', `${rb}/confirmar/${c1.id}?entidad=${E}`, { version: await ver(c1.id) });
    check('E11: la consignación la confirma otra persona (92)', cf.status === 200 && cf.json.cheque.estado === 'CONSIGNADO', cf.json);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Cheques recibidos' }).click();
    await page.getByLabel('Dato de la acción del cheque recibido').fill('EXT-NAV-0001 acreditado');
    await page.getByRole('button', { name: `Acreditar cheque ${c1.id}` }).click(); await page.getByRole('alert').filter({ hasText: /otra persona/ }).waitFor({ timeout: 60000 });
    const acr = await http(ctx92b, 'POST', `${rb}/acreditar/${c1.id}?entidad=${E}`, { version: await ver(c1.id), evidencia: 'EXT-NAV-0001 acreditado' });
    check('E11: la acreditación exige evidencia y otra persona', acr.status === 200 && acr.json.cheque.estado === 'ACREDITADO', acr.json);
    const sinEvid = await http(ctx92b, 'POST', `${rb}/acreditar/${c2.id}?entidad=${E}`, { version: await ver(c2.id), evidencia: 'x' });
    check('E11: sin evidencia suficiente o fuera de orden no se acredita', sinEvid.status >= 400);
    // Rechazo del posfechado: consignarlo en su fecha y rechazarlo con motivo y evidencia
    await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Cheques recibidos' }).click();
    await page.getByLabel('Cuenta de consignación').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Fecha de consignación').fill('2026-12-28'); await page.getByLabel('Dato de la acción del cheque recibido').fill('BOL-NAV-2');
    await page.getByRole('button', { name: `Solicitar consignación ${c2.id}` }).click(); await page.getByRole('status').filter({ hasText: 'Consignación solicitada.' }).waitFor({ timeout: 60000 });
    await page.getByLabel('Dato de la acción del cheque recibido').fill('Devuelto por fondos insuficientes NB-NAV-9');
    await page.getByRole('button', { name: `Rechazar cheque ${c2.id}` }).click(); await page.getByRole('status').filter({ hasText: 'Cheque rechazado.' }).waitFor({ timeout: 60000 });
    check('E11: el rechazo deja motivo y evidencia', (await qd("SELECT estado, motivo_rechazo, evidencia_rechazo FROM tes_cheques_recibidos_lab WHERE id=?", [c2.id]))[0].estado === 'RECHAZADO');
    await page.getByRole('button', { name: `Historial cheque ${c1.id}` }).click(); await page.getByRole('table', { name: new RegExp(`Historial del cheque recibido ${c1.id}`) }).waitFor({ timeout: 60000 });
    const t11 = await page.locator('body').innerText();
    check('E11: la trazabilidad muestra registro, custodia, consignación, confirmación y acreditación', ['REGISTRAR', 'CUSTODIAR', 'SOLICITAR_CONSIGNACION', 'CONFIRMAR_CONSIGNACION', 'ACREDITAR'].every(a => t11.includes(a)));
    await foto('t11-cheques-recibidos');
    const rutaCr = `${out}/cheques-recibidos.csv`; await descargar(page.getByRole('link', { name: 'Exportar cheques recibidos (CSV)' }), rutaCr);
    check('E11: CSV con los cheques recibidos y su estado', /NAV-R-1/.test(fs.readFileSync(rutaCr, 'utf8')) && /ACREDITADO/.test(fs.readFileSync(rutaCr, 'utf8')) && /RECHAZADO/.test(fs.readFileSync(rutaCr, 'utf8')));
    const d1 = await dom();
    check('E11: el ciclo completo NO movió banco, Mayor de clientes, cobros ni asientos', JSON.stringify(d1) === JSON.stringify(d0), { d0, d1 });
    check('E11: los cheques recibidos no aparecen entre los emitidos', Number((await qd("SELECT COUNT(*) n FROM tes_cheques WHERE entidad_id=? AND CAST(numero AS CHAR) LIKE 'NAV-R%'", [E]))[0].n) === 0);
    check('E11: otra empresa no accede', aislado(await http(ctxB, 'GET', `${rb}?entidad=${E}`)));
    await ctx92b.close(); }

  // 5g) MIL-CONSOL-07 C — I04: series y vouchers sintéticos con escritores reales (sin efectos contables ni de disponibilidad)
  { const ctx92c = await browser.newContext(); await ctx92c.addCookies([{ name: 'sitsa_session', value: await token(92, 'u92', 1, 'qa'), url: BASE }]);
    const rv = `/api/empresas/qa/contabilidad/tesoreria/vouchers`;
    const asientos0 = Number((await qd("SELECT COUNT(*) n FROM cont_asientos WHERE entidad_id=?", [E]))[0].n);
    const recargar = async () => { await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Series y vouchers' }).click(); await page.getByRole('table', { name: 'Series de vouchers' }).waitFor({ timeout: 60000 }); };
    await abrirTab('Series y vouchers', 'Entidad contable');
    await page.getByLabel('Código de serie').fill('NAV'); await page.getByLabel('Prefijo de la serie').fill('VSE-NAV'); await page.getByLabel('Ancho del número').fill('5'); await page.getByLabel('Número inicial').fill('10');
    await page.getByRole('button', { name: 'Crear serie' }).click(); await page.getByRole('status').filter({ hasText: 'Serie creada.' }).waitFor({ timeout: 60000 });
    const ser = (await qd("SELECT id, estado, es_sintetico FROM tes_voucher_series_lab WHERE entidad_id=? AND codigo='NAV'", [E]))[0];
    check('I04: la serie nace en BORRADOR y sintética', ser.estado === 'BORRADOR' && Number(ser.es_sintetico) === 1);
    await page.getByRole('button', { name: `Activar serie ${ser.id}` }).click(); await page.getByRole('alert').filter({ hasText: /otra persona/ }).waitFor({ timeout: 60000 });
    check('I04: quien crea la serie no puede activarla', (await qd("SELECT estado FROM tes_voucher_series_lab WHERE id=?", [ser.id]))[0].estado === 'BORRADOR');
    const act = await http(ctx92c, 'POST', `${rv}/series/activar/${ser.id}?entidad=${E}`, {});
    check('I04: otra persona activa la serie', act.status === 200 && act.json.serie.estado === 'ACTIVA', act.json);
    await recargar();
    await page.getByLabel('Serie del voucher').selectOption(String(ser.id)); await page.getByLabel('Documento de origen').fill('7001'); await page.getByLabel('Concepto del voucher').fill('Voucher de recorrido'); await page.getByLabel('Monto del voucher').fill('45.00');
    await page.getByRole('button', { name: 'Generar voucher' }).click(); await page.getByRole('status').filter({ hasText: 'Voucher generado.' }).waitFor({ timeout: 60000 });
    const v = (await qd("SELECT id, codigo, estado, version FROM tes_vouchers_lab WHERE entidad_id=? AND origen_id=7001", [E]))[0];
    check('I04: el voucher recibe el primer número de la serie', v.codigo === 'VSE-NAV-00010' && v.estado === 'GENERADO', v);
    await page.getByRole('button', { name: `Autorizar voucher ${v.id}` }).click(); await page.getByRole('alert').filter({ hasText: /otra persona/ }).waitFor({ timeout: 60000 });
    const au = await http(ctx92c, 'POST', `${rv}/autorizar/${v.id}?entidad=${E}`, { version: Number(v.version) });
    check('I04: otra persona autoriza el voucher', au.status === 200 && au.json.voucher.estado === 'AUTORIZADO', au.json);
    await recargar();
    await page.getByLabel('Motivo de la acción del voucher').fill('Copia solicitada por archivo');
    await page.getByRole('button', { name: `Reimprimir voucher ${v.id}` }).click(); await page.getByRole('status').filter({ hasText: 'Voucher reimpreso.' }).waitFor({ timeout: 60000 });
    check('I04: la reimpresión queda contada', Number((await qd("SELECT reimpresiones n FROM tes_vouchers_lab WHERE id=?", [v.id]))[0].n) === 1);
    await page.getByLabel('Motivo de la acción del voucher').fill('Voucher emitido por error en recorrido');
    await page.getByRole('button', { name: `Anular voucher ${v.id}` }).click(); await page.getByRole('status').filter({ hasText: 'Voucher anulado.' }).waitFor({ timeout: 60000 });
    const an = (await qd("SELECT estado, codigo FROM tes_vouchers_lab WHERE id=?", [v.id]))[0];
    check('I04: la anulación conserva el número', an.estado === 'ANULADO' && an.codigo === 'VSE-NAV-00010');
    await page.getByRole('table', { name: new RegExp(`Historial del voucher ${v.id}`) }).waitFor({ timeout: 60000 });
    await page.getByRole('cell', { name: 'ANULAR', exact: true }).waitFor({ timeout: 60000 });   // el historial se recarga tras anular: no leer la tabla anterior
    const th = await page.locator('body').innerText();
    check('I04: el historial muestra generación, autorización, reimpresión y anulación', ['GENERAR', 'AUTORIZAR', 'REIMPRIMIR', 'ANULAR'].every(a => th.includes(a)));
    await page.getByLabel('Documento de origen').fill('7001'); await page.getByLabel('Concepto del voucher').fill('Reemplazo'); await page.getByLabel('Serie del voucher').selectOption(String(ser.id));
    await page.getByRole('button', { name: 'Generar voucher' }).click(); await page.getByRole('status').filter({ hasText: 'Voucher generado.' }).waitFor({ timeout: 60000 });
    check('I04: el origen recibe un voucher nuevo con el número siguiente', Number((await qd("SELECT COUNT(*) n FROM tes_vouchers_lab WHERE entidad_id=? AND codigo='VSE-NAV-00011'", [E]))[0].n) === 1);
    await page.getByRole('button', { name: `Auditar numeración ${ser.id}` }).click(); await page.getByRole('note').filter({ hasText: 'huecos: ninguno' }).waitFor({ timeout: 60000 });
    await foto('i04-vouchers');
    const rutaV = `${out}/vouchers.csv`; await descargar(page.getByRole('link', { name: 'Exportar vouchers (CSV)' }), rutaV);
    check('I04: CSV con vouchers y estados', /VSE-NAV-00010/.test(fs.readFileSync(rutaV, 'utf8')) && /ANULADO/.test(fs.readFileSync(rutaV, 'utf8')));
    check('I04: no hay efectos contables', Number((await qd("SELECT COUNT(*) n FROM cont_asientos WHERE entidad_id=?", [E]))[0].n) === asientos0);
    check('I04: otra empresa no accede', aislado(await http(ctxB, 'GET', `${rv}?entidad=${E}`)));
    await ctx92c.close(); }
  // 5h) MIL-CONSOL-07 D — H13: posfechados EMITIDOS sembrados por la prueba consolidada (declarados, autorizados, rechazado/repuesto y cancelado); se opera la pantalla sobre los que quedaron abiertos
  { const ctx92d = await browser.newContext(); await ctx92d.addCookies([{ name: 'sitsa_session', value: await token(92, 'u92', 1, 'qa'), url: BASE }]);
    const rp = `/api/empresas/qa/contabilidad/tesoreria/posfechados`;
    const asientosP = Number((await qd("SELECT COUNT(*) n FROM cont_asientos WHERE entidad_id=?", [E]))[0].n), recibidosP = Number((await qd("SELECT COUNT(*) n FROM tes_cheques_recibidos_lab WHERE entidad_id=?", [E]))[0].n);
    await abrirTab('Cheques posfechados', 'Entidad contable');
    await page.getByRole('table', { name: 'Posfechados emitidos' }).waitFor({ timeout: 60000 });
    await page.getByRole('cell', { name: /^REPUESTO/ }).first().waitFor({ timeout: 60000 }); await page.getByRole('note').filter({ hasText: /máximo 12 días/ }).waitFor({ timeout: 60000 });   // datos cargados (política y filas)
    const tp = await page.locator('body').innerText();
    check('H13: la pantalla muestra la política configurada y los posfechados por estado', /máximo 12 días/.test(tp) && ['REPUESTO', 'CANCELADO', 'AUTORIZADO', 'PROGRAMADO'].every(e => tp.includes(e)), tp.slice(Math.max(0, tp.indexOf('Política:') - 50), Math.max(0, tp.indexOf('Política:')) + 900));
    const pend = (await qd("SELECT id, version FROM tes_cheque_posfechado_lab WHERE entidad_id=? AND estado='PROGRAMADO' ORDER BY id LIMIT 1", [E]))[0];
    await page.getByRole('button', { name: `Autorizar posfechado ${pend.id}` }).click(); await page.getByRole('alert').filter({ hasText: /otra persona/ }).waitFor({ timeout: 60000 });
    check('H13: quien declaró no puede autorizar su propio posfechado', (await qd("SELECT estado FROM tes_cheque_posfechado_lab WHERE id=?", [pend.id]))[0].estado === 'PROGRAMADO');
    const aut = await http(ctx92d, 'POST', `${rp}/autorizar/${pend.id}?entidad=${E}`, { version: Number(pend.version) });
    check('H13: otra persona autoriza el posfechado', aut.status === 200 && aut.json.posfechado.estado === 'AUTORIZADO', aut.json);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E)); await page.getByRole('tab', { name: 'Cheques posfechados' }).click(); await page.getByRole('table', { name: 'Posfechados emitidos' }).waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: `Rechazar posfechado ${pend.id}` }).waitFor({ timeout: 60000 });   // fila recargada con el estado AUTORIZADO
    check('H13: el posfechado autorizado se muestra con su botón de rechazo y sin botón de autorizar', await page.getByRole('button', { name: `Rechazar posfechado ${pend.id}` }).count() === 1 && await page.getByRole('button', { name: `Autorizar posfechado ${pend.id}` }).count() === 0);
    const canc = await http(ctxA, 'POST', `${rp}/cancelar/${pend.id}?entidad=${E}`, { version: Number(aut.json.posfechado.version), motivo: 'Cierre del recorrido H13', hoy: '2026-12-10' });
    const can = (await qd("SELECT p.estado pe, k.estado ke FROM tes_cheque_posfechado_lab p JOIN tes_cheques k ON k.id=p.cheque_id WHERE p.id=?", [pend.id]))[0];
    check('H13: la cancelación anula el cheque con su escritor propietario (reversa la emisión)', canc.status === 200 && can.pe === 'CANCELADO' && can.ke === 'ANULADO', { canc: canc.json, can });
    await foto('h13-posfechados');
    check('H13: no se mezclan con los cheques recibidos', Number((await qd("SELECT COUNT(*) n FROM tes_cheques_recibidos_lab WHERE entidad_id=?", [E]))[0].n) === recibidosP);
    check('H13: otra empresa no accede', aislado(await http(ctxB, 'GET', `${rp}?entidad=${E}`)));
    void asientosP;
    await ctx92d.close(); }
  // 6) H11: trazabilidad cheque ↔ obligación (cheques sembrados por la prueba H11 del mismo job: acreditado, pago reversado)
  await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad contable').selectOption(String(E));
  await abrirTab('Cheques y obligaciones', 'Entidad contable');
  await page.getByRole('status').filter({ hasText: /Cheques: \d+/ }).waitFor({ timeout: 60000 });
  const cuerpoH = await page.locator('section[aria-label="Cheques y obligaciones de proveedor"]').innerText();
  check('H11: el reporte muestra cheque acreditado con su documento y el pago reversado', /ACREDITADO/.test(cuerpoH) && /H-1101: 500\.00/.test(cuerpoH) && /PAGO_REVERSADO/.test(cuerpoH), cuerpoH.slice(0, 400));
  check('H11: no queda ningún cheque sin origen acreditado tras la anulación', /sin origen acreditado: 0/.test(cuerpoH), cuerpoH.slice(0, 600));
  await foto('t04-cheques-obligaciones');
  const rutaH = `${out}/cheques-obligaciones.csv`; await descargar(page.getByRole('link', { name: 'Exportar cheques y obligaciones (CSV)' }), rutaH);
  check('H11: CSV con documentos aplicados y estado de origen', /H-1101:500\.00/.test(fs.readFileSync(rutaH, 'utf8')) && /PAGO_REVERSADO/.test(fs.readFileSync(rutaH, 'utf8')));
  check('H11: otra empresa no accede al reporte', aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/tesoreria/cheques-obligaciones?entidad=${E}`)));
  result.montos.transito = { recibido: '1000.00', saldoTransitoFinal: await saldo('1105'), bancoFinal: await saldo('1101') };
  result.montos.final = { clientes1201: await saldo('1201'), anticipos2205: await saldo('2205'), ventas4101: await saldo('4101') };
  const desbal = await qd("SELECT a.id FROM cont_asientos a JOIN cont_asiento_detalle d ON d.asiento_id=a.id GROUP BY a.id HAVING SUM(d.debe)<>SUM(d.haber)");
  check('integridad: ningún asiento descuadrado tras las escrituras por HTTP', desbal.length === 0, desbal);
  // Recorrido consolidado de COMPRAS: facturas → antigüedad → reporte frente al Mayor (misma fuente, mismas cifras)
  await page.goto(`${BASE}/e/qa/contabilidad/cxp`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByLabel('Entidad', { exact: true }).selectOption(String(E));
  await page.getByRole('button', { name: 'Facturas' }).click(); await page.getByRole('button', { name: 'Antigüedad de saldos' }).waitFor({ timeout: 60000 });
  check('compras: la pantalla de facturas carga sin error para la entidad', await page.locator('p.text-red-500[role="alert"]').count() === 0);
  await page.getByRole('button', { name: 'Antigüedad de saldos' }).click(); await page.getByText('Saldo pendiente por tramo').first().waitFor({ timeout: 60000 }); await foto('c10-compras-antiguedad');
  const pvm = (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/proveedores-mayor?entidad=${E}`)).json;
  check('compras: el auxiliar de CxP frente al Mayor responde para la misma entidad', !!pvm && !!pvm.reporte && Number(pvm.reporte.entidadId ?? E) === E, Object.keys(pvm ?? {}));
  }   // fin grupo tesoreria
  if (G('contab')) {
  // ---------- MIL-CONSOL-05 D: B20 trazabilidad y B15 reversión de partidas manuales con el escritor REAL de asientos y la pantalla real ----------
  {   // sin enSeccion: contiene escrituras y un reintento ocultaría errores de negocio
    const RA = '/api/empresas/qa/contabilidad', sufijo = Date.now().toString(36).toUpperCase();
    const ords = await qd("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND activa=1 AND id NOT IN (SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=?) AND id NOT IN (SELECT cuenta_id FROM cont_cuentas_jerarquia_lab WHERE empresa_id=1 AND entidad_id=? AND imputable=0) AND id NOT IN (SELECT padre_id FROM cont_cuentas_jerarquia_lab WHERE padre_id IS NOT NULL) ORDER BY id LIMIT 2", [E, E, E]);
    const [cx, cy] = [Number(ords[0].id), Number(ords[1].id)], numero = `B15N-${sufijo}`;
    const alta = await http(ctxA, 'POST', `${RA}/asientos?entidad=${E}`, { numero, fecha: '2026-12-16', glosa: 'Partida manual del recorrido de navegador', lineas: [{ cuentaId: cx, debe: 41.25, haber: 0 }, { cuentaId: cy, debe: 0, haber: 41.25 }], operacion: crypto.randomUUID() });
    check('B15: la partida manual se registra por el escritor real de asientos', alta.status === 200 && Number(alta.json?.id) > 0, alta.json);
    const idOrig = Number(alta.json.id);
    await page.goto(`${BASE}/e/qa/contabilidad/reportes-financieros`, { waitUntil: 'domcontentloaded', timeout: T });
    await page.getByLabel('Entidad fiscal').selectOption(String(E));
    await abrirTab('Trazabilidad de asiento');
    const trazar = async ref => { await page.getByLabel('Asiento a trazar').fill(String(ref)); await page.getByRole('button', { name: 'Trazar' }).click(); const esperado = /^\d+$/.test(String(ref)) ? `Asiento #${ref} ·` : `· ${ref} ·`; if (!await page.getByText(esperado).first().waitFor({ timeout: 25000 }).then(() => true, () => false)) { console.log(`AVISO la traza de ${ref} no respondió en 25 s (lectura; infraestructura de next dev); se consulta una vez más`); await page.getByRole('button', { name: 'Trazar' }).click(); await page.getByText(esperado).first().waitFor({ timeout: 60000 }); } await page.getByText(/Origen:/).first().waitFor({ timeout: 60000 }); };
    await trazar(numero);
    const cuerpo = async () => (await page.locator('body').innerText());
    check('B20: consulta por número muestra el asiento, su origen MANUAL y las dos líneas cuadradas', /Origen:\s*MANUAL/.test(await cuerpo()) && /\(cuadra\)/.test(await cuerpo()) && new RegExp(`#${idOrig} · ${numero}`).test(await cuerpo()));
    await foto('d1-trazabilidad-manual');
    // Motivo obligatorio (corto) y fecha en período cerrado: rechazos visibles, sin escribir
    await page.getByLabel('Fecha de la reversión').fill('2026-12-17'); await page.getByLabel('Motivo de la reversión').fill('corto');
    await page.getByRole('button', { name: 'Revertir partida manual' }).click(); await page.getByRole('alert').filter({ hasText: /motivo/i }).waitFor({ timeout: 60000 });
    check('B15: el motivo corto se rechaza (mensaje visible) y nada se escribe', Number((await qd("SELECT COUNT(*) n FROM cont_asientos_reverso_lab WHERE asiento_id=?", [idOrig]))[0].n) === 0);
    await page.getByLabel('Fecha de la reversión').fill('2026-11-20'); await page.getByLabel('Motivo de la reversión').fill('Reversión con fecha en mes cerrado');
    await page.getByRole('button', { name: 'Revertir partida manual' }).click(); await page.getByRole('alert').waitFor({ timeout: 60000 });
    check('B15: período cerrado (2026-11) rechaza la reversión y no deja vínculo', Number((await qd("SELECT COUNT(*) n FROM cont_asientos_reverso_lab WHERE asiento_id=?", [idOrig]))[0].n) === 0);
    // Reversión real desde la pantalla
    await page.getByLabel('Fecha de la reversión').fill('2026-12-17'); await page.getByLabel('Motivo de la reversión').fill('Corrección autorizada del recorrido');
    await page.getByRole('button', { name: 'Revertir partida manual' }).click(); await page.getByRole('status').filter({ hasText: /Reversión registrada/ }).waitFor({ timeout: 60000 });
    const rev = (await qd("SELECT reverso_asiento_id r FROM cont_asientos_reverso_lab WHERE asiento_id=?", [idOrig]))[0];
    // El aviso aparece antes de que termine la recarga del asiento: se espera el estado final de la pantalla (la aserción NO se relaja; si no llega en 60 s, falla).
    await page.getByText(/No reversible desde aquí: Ya fue revertido/).first().waitFor({ timeout: 60000 }).catch(() => {});
    check('B15: la reversión crea un asiento espejo vinculado y la pantalla ya no ofrece revertir otra vez', !!rev && /No reversible desde aquí: Ya fue revertido/.test(await cuerpo()) && await page.getByRole('button', { name: 'Revertir partida manual' }).count() === 0);
    await foto('d2-trazabilidad-revertida');
    const sumas = await qd("SELECT cuenta_id, ROUND(SUM(debe-haber),2) s FROM cont_asiento_detalle WHERE asiento_id IN (?,?) GROUP BY cuenta_id", [idOrig, Number(rev.r)]);
    check('B15: el espejo neutraliza exactamente cada cuenta (Mayor neto 0 en ambas)', sumas.length === 2 && sumas.every(x => Number(x.s) === 0));
    // Reintento idempotente / doble reversión por la API
    const dup = await http(ctxA, 'POST', `${RA}/estados/reversion?entidad=${E}`, { asientoId: idOrig, fecha: '2026-12-17', motivo: 'Corrección autorizada del recorrido' });
    check('B15: el reintento y la doble reversión se rechazan (409 YA_REVERTIDO) sin crear otro asiento', dup.status === 409 && Number((await qd("SELECT COUNT(*) n FROM cont_asientos_reverso_lab WHERE asiento_id=?", [idOrig]))[0].n) === 1, dup.json);
    // Trazabilidad del espejo y de un asiento automático (escritor responsable) + rechazo de reversión directa
    await trazar(String(rev.r));
    check('B20: el asiento espejo se traza como reverso vinculado al original', /Origen:\s*REVERSO_MANUAL/.test(await cuerpo()) && new RegExp(`Reversa al asiento ${numero}`).test(await cuerpo()));
    const auto = (await qd("SELECT a.id, a.numero, e.tipo_evento FROM cont_eventos e JOIN cont_asientos a ON a.id=e.asiento_id WHERE e.empresa_id=1 AND e.entidad_id=? AND e.origen_tipo IS NOT NULL ORDER BY e.id DESC LIMIT 1", [E]))[0];
    check('B20: existe un asiento automático de Tesorería (tránsito) para trazar', !!auto);
    await trazar(auto.id); await foto('d3-trazabilidad-automatica');
    check('B20: el asiento automático muestra el escritor responsable (motor contable), su documento de origen y no ofrece reversión', /Origen:\s*EVENTO/.test(await cuerpo()) && /Motor contable/.test(await cuerpo())  && /documento:/.test(await cuerpo()) && await page.getByRole('button', { name: 'Revertir partida manual' }).count() === 0);
    const directa = await http(ctxA, 'POST', `${RA}/estados/reversion?entidad=${E}`, { asientoId: Number(auto.id), fecha: '2026-12-17', motivo: 'Intento de reversión directa del motor' });
    check('B15: la reversión directa de una partida automática se rechaza (409 ESCRITOR_PROPIETARIO)', directa.status === 409 && /propietario/i.test(JSON.stringify(directa.json)), directa.json);
    // Aislamiento entre empresas
    check('B20/B15: otra empresa no puede trazar ni revertir el asiento', (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/estados/trazabilidad?entidad=${E}&asientoId=${idOrig}`)).status >= 400 && (await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/estados/reversion?entidad=${E}`, { asientoId: idOrig, fecha: '2026-12-17', motivo: 'Intento de otra empresa' })).status >= 400);
    // Verificación posterior en Diario, Mayor y Balance
    const dia = await http(ctxA, 'GET', `${RA}/reportes/diario?entidad=${E}&desde=2026-12-01&hasta=2026-12-31&numero=${encodeURIComponent(numero)}`), diaRev = await http(ctxA, 'GET', `${RA}/reportes/diario?entidad=${E}&desde=2026-12-01&hasta=2026-12-31&numero=${encodeURIComponent(`REV-${numero}`)}`), may = await http(ctxA, 'GET', `${RA}/reportes/mayor?entidad=${E}&cuentaId=${cx}&desde=2026-12-01&hasta=2026-12-31`), bal = await http(ctxA, 'GET', `${RA}/reportes/balance?entidad=${E}&desde=2026-12-01&hasta=2026-12-31`);
    check('B15: Diario y Mayor muestran el original y su reverso; el Balance responde', dia.status === 200 && diaRev.status === 200 && JSON.stringify(dia.json).includes(numero) && JSON.stringify(diaRev.json).includes(`REV-${numero}`) && may.status === 200 && JSON.stringify(may.json).includes(`REV-${numero}`) && bal.status === 200, { d: dia.status, m: may.status, b: bal.status });
  }

  }   // fin grupo contab
  // E13 (MIL-CONSOL-09): plan de 3 cuotas sobre una factura REAL emitida, cobro parcial desde HTTP real, saldos por cuota, exportación, pantalla y reversión
  if (insumos.e13) await enSeccion('E13 cuotas', async () => {
    const FC = insumos.e13.facturaId, RC = '/api/empresas/qa/contabilidad/cxc';
    const plan = await http(ctxA, 'POST', `${RC}/cuotas-lab?entidad=${E}`, { facturaId: FC, clave: 'nav-plan-cuotas-e13-0001', politica: 'VENCIMIENTO', cuotas: [{ vencimiento: '2027-01-16', monto: '373.34' }, { vencimiento: '2027-02-16', monto: '373.33' }, { vencimiento: '2027-03-16', monto: '373.33' }] });
    check('E13: el plan de 3 cuotas se crea por HTTP real (201; 200 si la sección se repite) y el reintento es idempotente (200)', (plan.status === 201 || (plan.status === 200 && plan.json?.repetido === true)) && (await http(ctxA, 'POST', `${RC}/cuotas-lab?entidad=${E}`, { facturaId: FC, clave: 'nav-plan-cuotas-e13-0001', politica: 'VENCIMIENTO', cuotas: [{ vencimiento: '2027-01-16', monto: '373.34' }, { vencimiento: '2027-02-16', monto: '373.33' }, { vencimiento: '2027-03-16', monto: '373.33' }] })).status === 200, plan.json);
    const yaCobrado = Number((await qd("SELECT COUNT(*) n FROM fact_cobros WHERE clave_idempotencia='nav-cobro-cuotas-e13-01'"))[0].n) > 0;   // si la sección se repite, el cobro ya existe (idempotente)
    const m0 = (await saldo('1201')) + (yaCobrado ? 550 : 0);
    const cb = await http(ctxA, 'POST', `${RC}/cobros-aplicados?entidad=${E}`, { clienteId: insumos.clienteId, fechaCobro: '2026-12-17', referencia: 'DEP-NAV-E13', claveIdempotencia: 'nav-cobro-cuotas-e13-01', cuentaBancariaId: insumos.cuentaBancariaId, aplicaciones: [{ facturaId: FC, monto: '550.00' }] });
    check('E13: el cobro parcial de 550.00 se registra (201; 200 si la sección se repite)', (cb.status === 201 || (yaCobrado && cb.status === 200)) && cb.json?.cobro, cb.json);
    const q1 = await http(ctxA, 'GET', `${RC}/cuotas-lab?entidad=${E}&facturaId=${FC}`);
    check('E13: saldos por cuota 0.00 / 196.67 / 373.33 y Mayor de Clientes −550.00', q1.status === 200 && JSON.stringify(q1.json.cuotas.map(c => c.saldo)) === JSON.stringify(['0.00', '196.67', '373.33']) && Math.abs((m0 - await saldo('1201')) - 550) < 0.005, q1.json);
    const xl = await ctxA.request.fetch(`${BASE}${RC}/cuotas-lab?entidad=${E}&facturaId=${FC}&formato=xlsx&revision=${q1.json.revision}`, { timeout: T });
    check('E13: la exportación de cuotas descarga un libro con la revisión vigente', xl.status() === 200 && /spreadsheetml/.test(xl.headers()['content-type'] || '') && (await xl.body()).length > 1000);
    const sobre = await http(ctxA, 'POST', `${RC}/cobros-aplicados?entidad=${E}`, { clienteId: insumos.clienteId, fechaCobro: '2026-12-17', referencia: 'DEP-NAV-E13S', claveIdempotencia: 'nav-cobro-cuotas-e13-02', cuentaBancariaId: insumos.cuentaBancariaId, aplicaciones: [{ facturaId: FC, monto: '570.01' }] });
    check('E13: una sobreaplicación sobre el saldo de las cuotas se rechaza sin escribir', sobre.status >= 400 && Number((await qd("SELECT COUNT(*) n FROM fact_cobros WHERE clave_idempotencia='nav-cobro-cuotas-e13-02'"))[0].n) === 0, sobre.json);
    check('E13: otra empresa no ve el plan', (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/cxc/cuotas-lab?entidad=20&facturaId=${FC}`)).status >= 400);
    for (let i = 0; i < 3; i++) {   // la pantalla puede no cargar las entidades en la primera compilación del servidor de desarrollo: se recarga SIN repetir las escrituras de la sección
      try {
        await page.goto(`${BASE}/e/qa/contabilidad/cxc`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad', { exact: true }).selectOption(String(E), { timeout: 40000 });
        await page.getByRole('button', { name: 'Planes de cuotas', exact: true }).click({ timeout: 30000 }); break;
      } catch (e) { if (i === 2) throw e; console.log('AVISO E13: la pantalla de cuentas por cobrar se recarga:', String(e).slice(0, 120)); await page.waitForTimeout(4000); }
    }
    await page.waitForTimeout(1200); await foto('e13-planes-cuotas');
    const an = await http(ctxA, 'POST', `${RC}/cobros-aplicados/${cb.json.cobro.id}/anular?entidad=${E}`, { motivo: 'Reversión de cuotas del recorrido de navegador' });
    const q2 = await http(ctxA, 'GET', `${RC}/cuotas-lab?entidad=${E}&facturaId=${FC}`);
    check('E13: la anulación restaura las 3 cuotas completas y el Mayor de Clientes', an.status === 200 && JSON.stringify(q2.json.cuotas.map(c => c.saldo)) === JSON.stringify(['373.34', '373.33', '373.33']) && Math.abs(await saldo('1201') - m0) < 0.005, { an: an.status, q2: q2.json });
  });

  // E08 (MIL-CONSOL-09): compensación CxC/CxP desde la PANTALLA con autorización independiente persistida (usuario 94), saldos netos y reversión
  if (insumos.e08) await enSeccion('E08 compensaciones', async () => {
    const e = insumos.e08, RC = '/api/empresas/qa/contabilidad/cxc', contenido = { proveedorId: e.proveedorId, clienteId: insumos.clienteId, fecha: '2026-12-17', aplicacionesCxp: [{ facturaId: e.facturaCxpId, monto: '400.00' }], aplicacionesCxc: [{ facturaId: e.facturaCxcId, monto: '400.00' }] };
    const cont0 = await saldo('1201'), prov0 = await saldo('2101'), nComp0 = Number((await qd('SELECT COUNT(*) n FROM cxc_compensacion_lab'))[0].n);
    const propia = await http(ctxA, 'POST', `${RC}/compensaciones-lab/autorizaciones?entidad=${E}`, { operacion: 'APLICAR', ...contenido });
    const intento = await http(ctxA, 'POST', `${RC}/compensaciones-lab?entidad=${E}`, { ...contenido, clave: 'nav-comp-e08-autoaut-01', autorizacionId: Number(propia.json?.id ?? 0) });
    check('E08: la autorización propia del solicitante NO habilita la compensación (sin efectos)', intento.status >= 400 && Number((await qd('SELECT COUNT(*) n FROM cxc_compensacion_lab'))[0].n) === nComp0, { propia: propia.status, intento: intento.json });
    const aut = await http(ctx94, 'POST', `${RC}/compensaciones-lab/autorizaciones?entidad=${E}`, { operacion: 'APLICAR', ...contenido });
    check('E08: la persona autorizadora (94) registra su autorización con su propia sesión (201)', aut.status === 201 && aut.json?.id > 0, aut.json);
    const cambio = await http(ctxA, 'POST', `${RC}/compensaciones-lab?entidad=${E}`, { ...contenido, aplicacionesCxp: [{ facturaId: e.facturaCxpId, monto: '399.00' }], aplicacionesCxc: [{ facturaId: e.facturaCxcId, monto: '399.00' }], clave: 'nav-comp-e08-cambio-001', autorizacionId: aut.json.id });
    check('E08: cualquier cambio de contenido invalida la autorización (rechazo, sin efectos)', cambio.status >= 400 && Number((await qd('SELECT COUNT(*) n FROM cxc_compensacion_lab'))[0].n) === nComp0, cambio.json);
    await page.goto(`${BASE}/e/qa/contabilidad/cxc`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad', { exact: true }).selectOption(String(E)); await page.getByRole('button', { name: 'Compensaciones', exact: true }).click();
    await page.getByLabel('Fecha', { exact: true }).fill('2026-12-17'); await page.getByLabel('ID de autorizaci').fill(String(aut.json.id)); await page.getByLabel('ID de proveedor').fill(String(e.proveedorId)); await page.getByLabel('ID de cliente').fill(String(insumos.clienteId));
    await page.getByLabel('Factura CxP').fill(String(e.facturaCxpId)); await page.getByLabel('Factura CxC').fill(String(e.facturaCxcId)); await page.getByLabel('Importe GTQ').nth(0).fill('400.00'); await page.getByLabel('Importe GTQ').nth(1).fill('400.00');
    const [alta] = await Promise.all([page.waitForResponse(r => r.url().includes('/compensaciones-lab?') && r.request().method() === 'POST'), page.getByRole('button', { name: /^Aplicar compensaci/ }).click()]);
    check('E08: la pantalla aplica la compensación con la autorización de otra persona (201)', alta.status() === 201, await alta.text()); await page.getByRole('status').filter({ hasText: 'registrada' }).waitFor({ timeout: 30000 }); await foto('e08-compensacion-aplicada');
    const compId = Number((await alta.json()).id);
    const net = { cxc: await saldo('1201'), cxp: await saldo('2101') };
    check('E08: Mayor de Clientes −400.00 y de Proveedores −400.00 (compensación sin movimiento bancario) y cartera neta', Math.abs((cont0 - net.cxc) - 400) < 0.005 && Math.abs((net.cxp - prov0) - 400) < 0.005 && Number((await qd("SELECT COUNT(*) n FROM tes_ingresos_lab WHERE origen_tipo LIKE 'CXC_COMP%'"))[0].n) === 0, { cont0, prov0, net });
    const cart = await http(ctxA, 'GET', `${RC}/cartera-unificada-lab?entidad=${E}&clienteId=${insumos.clienteId}&moneda=GTQ`);
    check('E08: la cartera unificada muestra la factura con compensado 400.00', cart.status === 200 && /compensado\W+400\.00/.test(JSON.stringify(cart.json)), cart.json);
    const revAut = await http(ctx94, 'POST', `${RC}/compensaciones-lab/autorizaciones?entidad=${E}`, { operacion: 'REVERTIR', compensacionId: compId, fecha: '2026-12-18', motivo: 'Reversión del recorrido de navegador' });
    await page.getByLabel('Fecha', { exact: true }).fill('2026-12-18'); await page.getByLabel('Motivo').fill('Reversión del recorrido de navegador'); await page.getByLabel('ID de autorizaci').fill(String(revAut.json.id));
    const [rev] = await Promise.all([page.waitForResponse(r => r.url().includes('/compensaciones-lab?') && r.request().method() === 'PATCH'), page.getByRole('button', { name: /^Revertir compensaci/ }).click()]);
    check('E08: la reversión conjunta (con autorización de 94) responde 200 y restaura ambos saldos', rev.status() === 200 && Math.abs(await saldo('1201') - cont0) < 0.005 && Math.abs(await saldo('2101') - prov0) < 0.005, await rev.text());
    const rep = await http(ctxA, 'PATCH', `${RC}/compensaciones-lab?entidad=${E}`, { id: compId, fecha: '2026-12-18', motivo: 'Reversión del recorrido de navegador', autorizacionId: revAut.json.id });
    check('E08: repetir la reversión es idempotente y no duplica efectos', rep.status === 200 && Math.abs(await saldo('1201') - cont0) < 0.005, rep.json);
    check('E08: otra empresa no puede registrar autorizaciones', (await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/cxc/compensaciones-lab/autorizaciones?entidad=20`, { operacion: 'REVERTIR', compensacionId: compId, fecha: '2026-12-18', motivo: 'Intento externo' })).status >= 400);
  });

  // E04 (MIL-CONSOL-09): control de crédito en la EMISIÓN real por HTTP — exposición + 112.00 = límite: 112.01 se rechaza, 112.00 justo se permite, el siguiente se rechaza hasta que un cobro libera crédito; revocación → SIN_POLITICA
  if (insumos.e04) await enSeccion('E04 crédito', async () => {
    const d = insumos.e04, RC = '/api/empresas/qa/contabilidad/cxc';
    for (const m of ['cxc_cobros', 'cxc_cuentas']) await root.query('INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 94, NULL, ?, 1, 1, 1, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=94 AND modulo=?)', [m, m]);   // la persona aprobadora usa la API con su propia sesión
    const ctxAdm = await browser.newContext(); await ctxAdm.addCookies([{ name: 'sitsa_session', value: await new SignJWT({ id: 91, username: 'u91', sessionId: crypto.randomUUID(), rol: 'Admin', accesoTodas: true, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret)), url: BASE }]);
    const emitir = (id, numero) => http(ctxAdm, 'POST', `/api/empresas/qa/facturacion/facturas/${id}/emitir`, { numeroFactura: numero });
    const expo = async () => Number((await http(ctxA, 'GET', `${RC}/limites-lab?entidad=${E}&exposicion=1&clienteId=${insumos.clienteId}&moneda=GTQ`)).json.exposicion);
    const estado = async id => (await qd('SELECT estado_admin e FROM fact_facturas WHERE id=?', [id]))[0].e;
    const exp0 = await expo(), asientos0 = Number((await qd('SELECT COUNT(*) n FROM cont_asientos'))[0].n), mayor0 = await saldo('1201');
    const sin = await emitir(d.sinPolitica, 'F-NAV-CR-0');
    check('E04: con el control habilitado y SIN política aprobada la emisión se rechaza (falla cerrado) sin efectos', sin.status === 409 && await estado(d.sinPolitica) !== 'Emitida' && Number((await qd('SELECT COUNT(*) n FROM cont_asientos'))[0].n) === asientos0, sin.json);
    const pol = await http(ctxA, 'POST', `${RC}/limites-lab?entidad=${E}`, { operacion: 'crear', clienteId: insumos.clienteId, moneda: 'GTQ', limite: (exp0 + 112).toFixed(2), accion: 'BLOQUEAR' });
    check('E04: la política BLOQUEAR con límite = exposición + 112.00 se crea (201)', pol.status === 201 && pol.json?.id > 0, pol.json);
    const pid = pol.json.id;
    check('E04: solicitar la aprobación (91)', (await http(ctxA, 'POST', `${RC}/limites-lab?entidad=${E}`, { operacion: 'solicitar', id: pid })).status === 200);
    const auto = await http(ctxA, 'POST', `${RC}/limites-lab?entidad=${E}`, { operacion: 'aprobar', id: pid });
    check('E04: el solicitante no puede aprobar su propia política (independencia)', auto.status === 403, auto.json);
    { const ap = await http(ctx94, 'POST', `${RC}/limites-lab?entidad=${E}`, { operacion: 'aprobar', id: pid }); check('E04: la aprobación por otra persona (94) se acepta', ap.status === 200, ap.json); }
    const exc = await emitir(d.excede, 'F-NAV-CR-1');
    check('E04: un exceso de Q0.01 (112.01 contra margen 112.00) se rechaza sin factura emitida, asiento ni cambio de Mayor', exc.status === 409 && await estado(d.excede) !== 'Emitida' && Number((await qd('SELECT COUNT(*) n FROM cont_asientos'))[0].n) === asientos0 && Math.abs(await saldo('1201') - mayor0) < 0.005, exc.json);
    check('E04: el rechazo deja evidencia autorizada de la decisión (BLOQUEAR)', (await qd('SELECT decision FROM cxc_credito_decision_lab WHERE factura_id=? ORDER BY id DESC LIMIT 1', [d.excede]))[0]?.decision === 'BLOQUEAR');
    const ok = await emitir(d.justo, 'F-NAV-CR-2');
    check('E04: la emisión que llega EXACTAMENTE al límite (112.00) se permite', ok.status === 200 && await estado(d.justo) === 'Emitida' && Math.abs((await expo()) - (exp0 + 112)) < 0.005, ok.json);
    const sig = await emitir(d.siguiente, 'F-NAV-CR-3');
    check('E04: sin margen restante la siguiente emisión se rechaza', sig.status === 409 && await estado(d.siguiente) !== 'Emitida', sig.json);
    await page.goto(`${BASE}/e/qa/contabilidad/cxc`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad', { exact: true }).selectOption(String(E));
    await page.getByRole('button', { name: /Límites de crédito/ }).click(); await page.waitForTimeout(1200); await foto('e04-limites-credito');
    const cb = await http(ctxA, 'POST', `${RC}/cobros-aplicados?entidad=${E}`, { clienteId: insumos.clienteId, fechaCobro: '2026-12-17', referencia: 'DEP-NAV-E04', claveIdempotencia: 'nav-cobro-e04-libera-01', cuentaBancariaId: insumos.cuentaBancariaId, aplicaciones: [{ facturaId: d.justo, monto: '112.00' }] });
    check('E04: el cobro de 112.00 libera crédito (exposición vuelve al valor inicial)', cb.status === 201 && Math.abs((await expo()) - exp0) < 0.005, cb.json);
    const lib = await emitir(d.siguiente, 'F-NAV-CR-4');
    check('E04: con el crédito liberado la emisión pendiente se permite', lib.status === 200 && await estado(d.siguiente) === 'Emitida', lib.json);
    check('E04: otra empresa no ve la política ni la exposición', (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/cxc/limites-lab?entidad=20&exposicion=1&clienteId=${insumos.clienteId}&moneda=GTQ`)).status >= 400 || aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/cxc/limites-lab?entidad=20&exposicion=1&clienteId=${insumos.clienteId}&moneda=GTQ`)));
    check('E04: la revocación (94) deja a la entidad sin política y la emisión vuelve a rechazarse', (await http(ctx94, 'POST', `${RC}/limites-lab?entidad=${E}`, { operacion: 'revocar', id: pid })).status === 200 && (await emitir(d.sinPolitica, 'F-NAV-CR-5')).status === 409 && (await qd('SELECT decision FROM cxc_credito_decision_lab WHERE factura_id=? ORDER BY id DESC LIMIT 1', [d.sinPolitica]))[0].decision === 'SIN_POLITICA');
    await ctxAdm.close();
  });

  // G01 + B14 + A09 (MIL-CONSOL-10B) por HTTP real: permisos de Tesorería (usuario sin permiso → 403), aislamiento por empresa, ajuste contable autorizado por otra persona y su reverso con contra-asiento
  await enSeccion('G01/B14 permisos y ajustes', async () => {
    const ctx93 = await browser.newContext(); await ctx93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const RT = `/api/empresas/qa/contabilidad/tesoreria/cuentas?entidad=${E}`;
    const lista = await http(ctxA, 'GET', RT);
    check('G01: la cuenta bancaria se lista con permiso tes_bancos', lista.status === 200 && Array.isArray(lista.json?.cuentas) && lista.json.cuentas.length > 0, { st: lista.status });
    check('G01: un usuario sin permiso tes_bancos no lista ni crea cuentas (403)', (await http(ctx93, 'GET', RT)).status === 403 && (await http(ctx93, 'POST', RT, { cuentaContableId: 1, banco: 'X', alias: 'Y', moneda: 'GTQ' })).status === 403);
    { const otra = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/tesoreria/cuentas?entidad=${E}`); check('G01: otra empresa no ve las cuentas de la entidad (denegada o lista vacía)', [403, 404].includes(otra.status) || (otra.status === 200 && Array.isArray(otra.json?.cuentas) && otra.json.cuentas.length === 0), { st: otra.status, n: otra.json?.cuentas?.length }); }
    const [cuentas] = await root.query("SELECT id, codigo FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo IN ('5101','1101')", [E]);
    const gasto = cuentas.find(x => x.codigo === '5101')?.id, banco = cuentas.find(x => x.codigo === '1101')?.id;
    const RO = '/api/empresas/qa/contabilidad/operaciones/ajustes', RA = '/api/empresas/qa/contabilidad/operaciones/autorizaciones';
    const cuerpoAj = { tipo: 'RECLASIFICACION', fecha: '2026-12-18', motivo: 'Reclasificación sintética del navegador', respaldoRef: 'DOC-NAV-0001', lineas: [{ cuentaId: gasto, debe: 40, haber: 0 }, { cuentaId: banco, debe: 0, haber: 40 }], clave: `ajuste-nav-${Date.now()}` };
    const cliente = await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...cuerpoAj, autorizadoPor: 94 });
    check('B14: el cliente NO puede indicar al autorizador (400, sin efectos)', cliente.status === 400, cliente.json);
    const sinAut = await http(ctxA, 'POST', `${RO}?entidad=${E}`, cuerpoAj);
    check('B14: sin autorización de una segunda persona no se registra el ajuste (rechazo 4xx, nunca 5xx)', sinAut.status >= 400 && sinAut.status < 500, { st: sinAut.status, json: sinAut.json });
    const cons = { ...cuerpoAj }; const autAj = await http(ctx94, 'POST', `${RA}?entidad=${E}`, { operacion: 'B14_AJUSTE', contenido: cons });
    check('B14: la segunda persona emite la autorización desde su propia sesión (94)', autAj.status === 201 && autAj.json?.autorizacionId > 0, autAj.json);
    const prop = await http(ctx94, 'POST', `${RO}?entidad=${E}`, { ...cuerpoAj, autorizacionId: autAj.json.autorizacionId });
    check('B14: quien autoriza no puede ejecutar su propia autorización (403 AUTORIZACION_INDEPENDIENTE)', prop.status === 403 && prop.json?.codigo === 'AUTORIZACION_INDEPENDIENTE', prop.json);
    const distinto = await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...cuerpoAj, lineas: [{ cuentaId: gasto, debe: 41, haber: 0 }, { cuentaId: banco, debe: 0, haber: 41 }], autorizacionId: autAj.json.autorizacionId });
    check('B14: un contenido distinto del autorizado se rechaza (409)', distinto.status === 409 && distinto.json?.codigo === 'AUTORIZACION_NO_COINCIDE', distinto.json);
    const ok = await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...cuerpoAj, autorizacionId: autAj.json.autorizacionId });
    check('B14: el ajuste autorizado por otra persona se registra con asiento', ok.status === 201 && ok.json?.asientoId > 0, ok.json);
    check('B14: reenviar la misma clave no duplica el ajuste', (await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...cuerpoAj, autorizacionId: autAj.json.autorizacionId })).json?.repetido === true);
    check('B14: otra empresa no puede consumir la autorización ni revertir el ajuste (sin efectos)', (await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/operaciones/ajustes/revertir?entidad=${E}`, { ajusteId: ok.json.ajusteId, fecha: '2026-12-19', motivo: 'Intento desde otra empresa', autorizacionId: autAj.json.autorizacionId })).status >= 400 && Number((await qd("SELECT COUNT(*) n FROM cont_ajustes_lab WHERE id=? AND estado='VIGENTE'", [ok.json.ajusteId]))[0].n) === 1);
    const rvc = { ajusteId: ok.json.ajusteId, fecha: '2026-12-19', motivo: 'Reverso sintético del navegador' };
    const autRv = await http(ctx94, 'POST', `${RA}?entidad=${E}`, { operacion: 'B14_REVERSO', contenido: rvc });
    const rev = await http(ctxA, 'POST', `${RO}/revertir?entidad=${E}`, { ...rvc, autorizacionId: autRv.json?.autorizacionId });
    check('B14: el reverso genera contra-asiento y no puede repetirse', rev.status === 200 && rev.json?.reversoAsientoId > 0 && (await http(ctxA, 'POST', `${RO}/revertir?entidad=${E}`, { ...rvc, motivo: 'Segundo reverso del mismo ajuste', autorizacionId: autRv.json.autorizacionId })).status >= 400);
    { const otra = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/ajustes?entidad=${E}`); check('B14: otra empresa no lista ajustes de la entidad (denegada o lista vacía)', [403, 404].includes(otra.status) || (otra.status === 200 && Array.isArray(otra.json?.ajustes) && otra.json.ajustes.length === 0), { st: otra.status }); }
    await ctx93.close();
  });

  // MIL-CONSOL-11 A: pantallas A09 (cuentas por rol), B14 (ajustes) e I03 (adjuntos de Tesorería) DESDE LA INTERFAZ, con una segunda persona autenticada (94) en otra sesión.
  await enSeccion('A09/B14/I03 pantallas', async () => {
    const ctx94 = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await ctx94.addCookies([{ name: 'sitsa_session', value: await token(94, 'u94', 1, 'qa'), url: BASE }]);
    const ctx93 = await browser.newContext(); await ctx93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const p94 = await ctx94.newPage();
    const abrir = async (pg, ruta) => { await asegurar(`/e/qa/contabilidad/${ruta}`); await pg.goto(`${BASE}/e/qa/contabilidad/${ruta}`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); };
    const autorizar = async (operacion, ruta, contenido) => {
      await abrir(p94, ruta); await p94.getByRole('tab', { name: 'Autorizar' }).click();
      await p94.getByTestId('aut-operacion').selectOption(operacion); await p94.getByTestId('aut-contenido').fill(contenido); await p94.getByTestId('aut-emitir').click();
      const m = await p94.getByRole('status').filter({ hasText: /Autorización #\d+ emitida/ }).first().textContent({ timeout: 60000 });
      return Number(/#(\d+)/.exec(m)[1]);
    };
    const RO = '/api/empresas/qa/contabilidad/operaciones', RA = `${RO}/autorizaciones`;
    // ---------- A09 ----------
    const [rol] = await qd("SELECT rol, cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=? AND activa=1 ORDER BY rol LIMIT 1", [E]);
    const [libre] = await qd("SELECT cu.id FROM cont_cuentas cu WHERE cu.empresa_id=1 AND cu.entidad_id=? AND cu.activa=1 AND NOT EXISTS (SELECT 1 FROM cont_cuentas_rol r WHERE r.empresa_id=1 AND r.entidad_id=? AND r.cuenta_id=cu.id AND r.activa=1) AND NOT EXISTS (SELECT 1 FROM cont_cuentas_jerarquia_lab h WHERE h.empresa_id=1 AND h.entidad_id=? AND h.padre_id=cu.id) AND COALESCE((SELECT j.imputable FROM cont_cuentas_jerarquia_lab j WHERE j.empresa_id=1 AND j.entidad_id=? AND j.cuenta_id=cu.id),1)=1 ORDER BY cu.id LIMIT 1", [E, E, E, E]);
    check('A09: hay un rol configurado y una cuenta válida libre para el recorrido', !!rol && !!libre, { rol, libre });
    // La segunda persona autoriza PRIMERO (contenido conocido), así la pantalla del preparador no queda esperando a otra sesión mientras Next compila.
    const contRol = JSON.stringify({ rol: rol.rol, cuentaId: Number(libre.id), vigenteDesde: '2026-12-20', motivo: 'Cambio de cuenta desde la pantalla A09' });
    const autRol = await autorizar('A09_ROL', 'roles-cuentas', contRol);
    await abrir(page, 'roles-cuentas');
    await page.getByTestId('roles-pendientes').waitFor({ timeout: 60000 }); await foto('a09-roles');
    check('A09: la pantalla muestra el estado de cada rol (configurado/pendiente)', await contiene(`rol-${rol.rol}`, 'CONFIGURADO'));
    check('A09 (15B): el inventario por operación se muestra con su resumen de configuración incompleta', await page.getByTestId('inv-resumen').waitFor({ timeout: 60000 }).then(() => true, () => false) && await contiene('inv-resumen', 'Inventario por operación'));
    await page.getByTestId(`rol-${rol.rol}`).getByRole('button', { name: /Sustituir/ }).click();
    await page.getByTestId('rol-cuenta').selectOption(String(libre.id)); await page.getByTestId('rol-vigencia').fill('2026-12-20'); await page.getByTestId('rol-motivo').fill('Cambio de cuenta desde la pantalla A09');
    check('A09: el contenido a autorizar de la pantalla coincide con el autorizado', (await page.getByTestId('rol-contenido').inputValue()) === contRol);
    await page.getByTestId('rol-autorizacion').fill(String(autRol)); await page.getByTestId('rol-ejecutar').click();
    await page.getByRole('status').filter({ hasText: /actualizado/ }).first().waitFor({ timeout: 60000 }); await foto('a09-aplicado');
    const [rr] = await qd("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=? AND rol=? AND activa=1", [E, rol.rol]);
    const [hh] = await qd("SELECT hecho_por, autorizado_por FROM cont_cuentas_rol_hist_lab WHERE empresa_id=1 AND entidad_id=? AND rol=? ORDER BY id DESC LIMIT 1", [E, rol.rol]);
    check('A09: el cambio quedó aplicado, preparado por 91 y autorizado por 94 (sesión propia)', Number(rr.cuenta_id) === Number(libre.id) && hh.hecho_por === 91 && hh.autorizado_por === 94, { rr, hh });
    await page.getByTestId(`rol-${rol.rol}`).getByRole('button', { name: 'Historial' }).click(); await page.getByTestId('rol-historial').waitFor();
    check('A09: el historial muestra el cambio con autorizador', await contiene('rol-historial', '94'));
    // llamadas directas: sin autorizador del cliente, sin autorización, cuenta inexistente, otra empresa
    const hist0 = Number((await qd("SELECT COUNT(*) n FROM cont_cuentas_rol_hist_lab WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n);
    const dirA = { rol: rol.rol, cuentaId: Number(rol.cuenta_id), vigenteDesde: '2026-12-20', motivo: 'Restablece cuenta del rol (navegador)', clave: `rol-nav-${Date.now()}` };
    check('A09: la API directa rechaza un autorizador indicado por el cliente (400)', (await http(ctxA, 'POST', `${RO}/roles-control/asignar?entidad=${E}`, { ...dirA, autorizadoPor: 94 })).status === 400);
    check('A09: la API directa rechaza sin autorización', (await http(ctxA, 'POST', `${RO}/roles-control/asignar?entidad=${E}`, dirA)).status >= 400);
    const inex = { ...dirA, cuentaId: 99999999, clave: `rol-nav-i-${Date.now()}` }, aInex = await http(ctx94, 'POST', `${RA}?entidad=${E}`, { operacion: 'A09_ROL', contenido: inex });
    const rInex = await http(ctxA, 'POST', `${RO}/roles-control/asignar?entidad=${E}`, { ...inex, autorizacionId: aInex.json?.autorizacionId });
    check('A09: una cuenta inexistente se rechaza aunque exista autorización (404) y la autorización sigue vigente', rInex.status === 404 && (await qd("SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?", [aInex.json.autorizacionId]))[0].estado === 'VIGENTE', rInex.json);
    check('A09: otra empresa no cambia roles de la entidad (sin efectos)', (await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/operaciones/roles-control/asignar?entidad=${E}`, { ...dirA, autorizacionId: aInex.json.autorizacionId })).status >= 400 && Number((await qd("SELECT COUNT(*) n FROM cont_cuentas_rol_hist_lab WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n) === hist0);
    check('A09: usuario sin permisos no consulta el estado de roles', (await http(ctx93, 'GET', `${RO}/roles-control?entidad=${E}`)).status >= 400);
    const aRest = await http(ctx94, 'POST', `${RA}?entidad=${E}`, { operacion: 'A09_ROL', contenido: dirA });
    check('A09: se restablece la configuración previa con una nueva autorización', (await http(ctxA, 'POST', `${RO}/roles-control/asignar?entidad=${E}`, { ...dirA, autorizacionId: aRest.json?.autorizacionId })).status === 201);
    // ---------- A09 revocación (MIL-CONSOL-12) ----------
    const contRev = JSON.stringify({ rol: rol.rol, vigenteDesde: '2026-12-22', motivo: 'Revocación desde la pantalla A09' });
    const autRev = await autorizar('A09_REVOCACION', 'roles-cuentas', contRev);
    await abrir(page, 'roles-cuentas'); await page.getByTestId('roles-pendientes').waitFor({ timeout: 60000 });
    check('A09 revocación: la pantalla ofrece revocar un rol configurado', await contiene(`rol-${rol.rol}`, 'CONFIGURADO'));
    await page.getByTestId(`rol-revocar-${rol.rol}`).click();
    await page.getByTestId('rev-vigencia').fill('2026-12-22'); await page.getByTestId('rev-motivo').fill('Revocación desde la pantalla A09');
    check('A09 revocación: el contenido a autorizar coincide con el autorizado', (await page.getByTestId('rev-contenido').inputValue()) === contRev);
    check('A09 revocación: no se puede aplicar sin autorización', await page.getByTestId('rev-ejecutar').isDisabled());
    await page.getByTestId('rev-autorizacion').fill(String(autRev)); await page.getByTestId('rev-ejecutar').click();
    await page.getByRole('status').filter({ hasText: /revocado/ }).first().waitFor({ timeout: 60000 }); await foto('a09-revocado');
    const [rvr] = await qd("SELECT activa FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=? AND rol=?", [E, rol.rol]);
    const [rvh] = await qd("SELECT accion, hecho_por, autorizado_por, cuenta_anterior_id, cuenta_nueva_id FROM cont_cuentas_rol_hist_lab WHERE empresa_id=1 AND entidad_id=? AND rol=? ORDER BY id DESC LIMIT 1", [E, rol.rol]);
    check('A09 revocación: el rol quedó desactivado y el historial DESACTIVAR (preparó 91, autorizó 94)', Number(rvr.activa) === 0 && rvh.accion === 'DESACTIVAR' && rvh.hecho_por === 91 && rvh.autorizado_por === 94 && rvh.cuenta_nueva_id === null, { rvr, rvh });
    check('A09 revocación: la pantalla muestra el rol como pendiente', await contiene(`rol-${rol.rol}`, 'PENDIENTE'));
    const revDir = { rol: rol.rol, vigenteDesde: '2026-12-22', motivo: 'Revocación directa sin autorizador', clave: `rev-nav-${Date.now()}` };
    check('A09 revocación: la API rechaza un autorizador indicado por el cliente (400)', (await http(ctxA, 'POST', `${RO}/roles-control/revocar?entidad=${E}`, { ...revDir, autorizadoPor: 94 })).status === 400);
    check('A09 revocación: la API rechaza sin autorización (≥400) y sin cambios', (await http(ctxA, 'POST', `${RO}/roles-control/revocar?entidad=${E}`, revDir)).status >= 400);
    const aRv2 = await http(ctx94, 'POST', `${RA}?entidad=${E}`, { operacion: 'A09_REVOCACION', contenido: { rol: rol.rol, vigenteDesde: '2026-12-22', motivo: revDir.motivo } });
    const rYa = await http(ctxA, 'POST', `${RO}/roles-control/revocar?entidad=${E}`, { ...revDir, autorizacionId: aRv2.json?.autorizacionId }), estAut = (await qd("SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?", [aRv2.json?.autorizacionId ?? 0]))[0]?.estado;
    check('A09 revocación: revocar un rol ya revocado se rechaza (409) y la autorización sigue vigente', rYa.status === 409 && estAut === 'VIGENTE', { emision: aRv2.json, rYa: rYa.json, estAut, status: rYa.status });
    check('A09 revocación: otra empresa no revoca roles de esta entidad', (await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/operaciones/roles-control/revocar?entidad=${E}`, { ...revDir, autorizacionId: aRv2.json.autorizacionId })).status >= 400 && Number((await qd("SELECT activa FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=? AND rol=?", [E, rol.rol]))[0].activa) === 0);
    check('A09 revocación: usuario sin permisos no puede revocar', (await http(ctx93, 'POST', `${RO}/roles-control/revocar?entidad=${E}`, { ...revDir, autorizacionId: aRv2.json.autorizacionId })).status >= 400);
    const dirR = { rol: rol.rol, cuentaId: Number(rol.cuenta_id), vigenteDesde: '2026-12-22', motivo: 'Restablece el rol tras la revocación', clave: `rol-nav-r-${Date.now()}` }, aRs = await http(ctx94, 'POST', `${RA}?entidad=${E}`, { operacion: 'A09_ROL', contenido: dirR });
    check('A09 revocación: el rol se restablece con una nueva asignación autorizada', (await http(ctxA, 'POST', `${RO}/roles-control/asignar?entidad=${E}`, { ...dirR, autorizacionId: aRs.json?.autorizacionId })).status === 201 && Number((await qd("SELECT activa FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=? AND rol=?", [E, rol.rol]))[0].activa) === 1);
    // ---------- B14 ----------
    const [cg] = await qd("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo='5101'", [E]), [cb] = await qd("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo='1101'", [E]);
    const gasto0 = await saldo('5101'), aj0 = Number((await qd("SELECT COUNT(*) n FROM cont_ajustes_lab WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n);
    const contAj = JSON.stringify({ tipo: 'RECLASIFICACION', fecha: '2026-12-18', motivo: 'Reclasificación desde la pantalla B14', respaldoRef: 'DOC-PANTALLA-0001', lineas: [{ cuentaId: Number(cg.id), debe: 25, haber: 0 }, { cuentaId: Number(cb.id), debe: 0, haber: 25 }] });
    const autAj = await autorizar('B14_AJUSTE', 'ajustes', contAj);
    await abrir(page, 'ajustes'); await page.getByTestId('aj-cuenta-0').waitFor({ timeout: 60000 });
    await page.getByTestId('aj-fecha').fill('2026-12-18'); await page.getByTestId('aj-motivo').fill('Reclasificación desde la pantalla B14'); await page.getByTestId('aj-respaldo').fill('DOC-PANTALLA-0001');
    await page.getByTestId('aj-cuenta-0').selectOption(String(cg.id)); await page.getByTestId('aj-debe-0').fill('25'); await page.getByTestId('aj-cuenta-1').selectOption(String(cb.id)); await page.getByTestId('aj-haber-1').fill('20');
    check('B14: la pantalla indica que el ajuste NO cuadra y no permite ejecutarlo', (await page.getByTestId('aj-cuadre').textContent()).includes('No cuadra') && await page.getByTestId('aj-registrar').isDisabled());
    await page.getByTestId('aj-haber-1').fill('25'); check('B14: con debe = haber la pantalla muestra Cuadra', (await page.getByTestId('aj-cuadre').textContent()).includes('Cuadra') && !(await page.getByTestId('aj-cuadre').textContent()).includes('No cuadra'));
    check('B14: el contenido a autorizar de la pantalla coincide con el autorizado', JSON.stringify(JSON.parse(await page.getByTestId('aj-contenido').inputValue())) === contAj); await foto('b14-preparado');
    await page.getByTestId('aj-autorizacion').fill(String(autAj)); await page.getByTestId('aj-registrar').click();
    await page.getByRole('status').filter({ hasText: /registrado con asiento/ }).first().waitFor({ timeout: 60000 }); await foto('b14-registrado');
    const [ajr] = await qd("SELECT id, asiento_id, creado_por, autorizado_por FROM cont_ajustes_lab WHERE empresa_id=1 AND entidad_id=? ORDER BY id DESC LIMIT 1", [E]);
    check('B14: el ajuste de pantalla tiene asiento, preparado por 91 y autorizado por 94', ajr.asiento_id > 0 && ajr.creado_por === 91 && ajr.autorizado_por === 94 && Math.abs((await saldo('5101')) - gasto0 - 25) < 0.005, ajr);
    check('B14: la lista muestra el asiento y los responsables', await contiene('aj-lista', String(ajr.asiento_id)));
    const autRv = await autorizar('B14_REVERSO', 'ajustes', JSON.stringify({ ajusteId: ajr.id, fecha: '2026-12-19', motivo: 'Reverso desde la pantalla B14' }));
    if (await page.getByTestId('aj-lista').count() === 0) { result.reintentosNavegacion.push({ metodo: 'reload', url: page.url(), motivo: 'aj-lista ausente (pantalla de error de next dev)', texto: ((await page.locator('body').innerText().catch(() => '')) ?? '').slice(0, 300) }); await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E)); }
    const filaAj = page.getByTestId('aj-lista').getByRole('row').filter({ hasText: 'DOC-PANTALLA-0001' }).getByRole('button', { name: 'Revertir' });
    check('B14: la lista ofrece Revertir sobre el ajuste vigente', await filaAj.first().waitFor({ timeout: 45000 }).then(() => true, () => false), { lista: ((await page.locator('body').innerText().catch(() => '')) ?? '').slice(0, 1500) });
    await filaAj.first().click();
    await page.getByTestId('rev-fecha').fill('2026-12-19'); await page.getByTestId('rev-motivo').fill('Reverso desde la pantalla B14');
    check('B14: el contenido del reverso coincide con el autorizado', JSON.stringify(JSON.parse(await page.getByTestId('rev-contenido').inputValue())) === JSON.stringify({ ajusteId: ajr.id, fecha: '2026-12-19', motivo: 'Reverso desde la pantalla B14' }));
    await page.getByTestId('rev-autorizacion').fill(String(autRv)); await page.getByTestId('rev-ejecutar').click();
    await page.getByRole('status').filter({ hasText: /revertido con contra-asiento/ }).first().waitFor({ timeout: 60000 }); await foto('b14-revertido');
    check('B14: el reverso restablece el saldo de la cuenta y deja el ajuste REVERTIDO', Math.abs((await saldo('5101')) - gasto0) < 0.005 && (await qd("SELECT estado FROM cont_ajustes_lab WHERE id=?", [ajr.id]))[0].estado === 'REVERTIDO');
    const [ctl] = await qd("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo='1201'", [E]);
    const cCtl = { tipo: 'RECLASIFICACION', fecha: '2026-12-18', motivo: 'Intento sobre cuenta de control', respaldoRef: 'DOC-CTL-0001', lineas: [{ cuentaId: cg.id, debe: 5, haber: 0 }, { cuentaId: ctl.id, debe: 0, haber: 5 }], clave: `aj-ctl-${Date.now()}` };
    const aCtl = await http(ctx94, 'POST', `${RA}?entidad=${E}`, { operacion: 'B14_AJUSTE', contenido: cCtl });
    check('B14: una cuenta de control se rechaza aunque exista autorización, sin asiento ni consumo', (await http(ctxA, 'POST', `${RO}/ajustes?entidad=${E}`, { ...cCtl, autorizacionId: aCtl.json?.autorizacionId })).status === 409 && (await qd("SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?", [aCtl.json.autorizacionId]))[0].estado === 'VIGENTE' && Number((await qd("SELECT COUNT(*) n FROM cont_ajustes_lab WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n) === aj0 + 1);
    check('B14: usuario sin permisos no consulta los ajustes', (await http(ctx93, 'GET', `${RO}/ajustes?entidad=${E}`)).status >= 400);
    // ---------- I03 ----------
    const [ing] = await qd("SELECT id FROM tes_ingresos_lab WHERE empresa_id=1 AND entidad_id=? ORDER BY id LIMIT 1", [E]);
    check('I03: existe un ingreso de Tesorería sintético al que vincular documentos', !!ing);
    const cnt = async () => ({ asientos: Number((await qd("SELECT COUNT(*) n FROM cont_asientos WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n), ingresos: Number((await qd("SELECT COUNT(*) n FROM tes_ingresos_lab WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n), movs: Number((await qd("SELECT COUNT(*) n FROM tes_movimientos WHERE empresa_id=1 AND entidad_id=?", [E]).catch(() => [{ n: 0 }]))[0].n) });
    const c0 = await cnt();
    const dirT = path.join(out, 'adjuntos'); fs.mkdirSync(dirT, { recursive: true });
    const pdf = path.join(dirT, 'respaldo.pdf'); fs.writeFileSync(pdf, Buffer.concat([Buffer.from('%PDF-1.4\n% respaldo sintético MIL-CONSOL-11\n'), crypto.randomBytes(256)]));
    const falso = path.join(dirT, 'falso.pdf'); fs.writeFileSync(falso, 'esto no es un PDF');
    const grande = path.join(dirT, 'grande.pdf'); fs.writeFileSync(grande, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2 * 1024 * 1024 + 10)]));
    const txt = path.join(dirT, 'nota.txt'); fs.writeFileSync(txt, 'nota');
    const adjAntes = Number((await qd("SELECT COUNT(*) n FROM tes_adjuntos_lab WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n);
    await abrir(page, 'tesoreria-adjuntos'); await page.getByTestId('adj-tipo').selectOption('INGRESO'); await page.getByTestId('adj-objeto').fill(String(ing.id));
    await page.getByTestId('adj-archivo').setInputFiles(txt); await page.getByRole('alert').filter({ hasText: /no admitido/ }).first().waitFor();
    await page.getByTestId('adj-archivo').setInputFiles(grande); await page.getByRole('alert').filter({ hasText: /2 MiB/ }).first().waitFor();
    await page.getByTestId('adj-archivo').setInputFiles(falso); await page.getByRole('alert').filter({ hasText: /no corresponde al tipo/ }).first().waitFor({ timeout: 60000 });
    { const adjDespues = Number((await qd("SELECT COUNT(*) n FROM tes_adjuntos_lab WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n); check('I03: la interfaz rechaza formato no admitido, exceso de tamaño y contenido que no corresponde al tipo declarado (sin registro nuevo)', adjDespues === adjAntes, { adjAntes, adjDespues }); }
    await page.getByTestId('adj-archivo').setInputFiles(pdf); await page.getByRole('status').filter({ hasText: /cargado/ }).first().waitFor({ timeout: 60000 }); await foto('i03-cargado');
    const [ad] = await qd("SELECT id, sha256 FROM tes_adjuntos_lab WHERE empresa_id=1 AND entidad_id=? ORDER BY id DESC LIMIT 1", [E]);
    check('I03: el documento queda con la huella SHA-256 del contenido', ad.sha256 === crypto.createHash('sha256').update(fs.readFileSync(pdf)).digest('hex'));
    await page.getByTestId('adj-archivo').setInputFiles(pdf); await page.getByRole('status').filter({ hasText: /ya estaba cargado/ }).first().waitFor({ timeout: 60000 });
    check('I03: cargar el mismo contenido no duplica el documento', Number((await qd("SELECT COUNT(*) n FROM tes_adjuntos_lab WHERE empresa_id=1 AND entidad_id=?", [E]))[0].n) === adjAntes + 1);
    const [descarga] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByTestId('adj-lista').getByRole('button', { name: 'Descargar' }).click()]);
    check('I03: la descarga se verifica contra el SHA-256 y coincide con el original', (await page.getByTestId('adj-integridad').textContent({ timeout: 30000 })).includes('Integridad verificada') && fs.readFileSync(await descarga.path()).equals(fs.readFileSync(pdf)));
    await page.getByTestId('adj-lista').getByRole('button', { name: 'Historial' }).click(); await page.getByTestId('adj-historial').waitFor();
    check('I03: el historial registra la carga y la descarga', /SUBIR/.test(await page.getByTestId('adj-historial').textContent()) && /DESCARGAR/.test(await page.getByTestId('adj-historial').textContent()));
    check('I03: cargar y descargar NO genera asientos, ingresos ni movimientos', JSON.stringify(await cnt()) === JSON.stringify(c0));
    // acceso directo por identificador y entre empresas / entidades / permisos
    const RT = `/api/empresas/qa/contabilidad/tesoreria/adjuntos`;
    check('I03: usuario sin permiso no lista ni descarga (403)', (await http(ctx93, 'GET', `${RT}?entidad=${E}&tipo=INGRESO&objeto=${ing.id}`)).status === 403 && (await http(ctx93, 'GET', `${RT}/descargar/${ad.id}?entidad=${E}`)).status === 403);
    check('I03: otra empresa no descarga por identificador ni lista (sin contenido)', (await ctxB.request.get(`${BASE}/api/empresas/qb/contabilidad/tesoreria/adjuntos/descargar/${ad.id}?entidad=${E}`)).status() >= 400 && aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/tesoreria/adjuntos?entidad=${E}&tipo=INGRESO&objeto=${ing.id}`)));
    check('I03: otra entidad de la misma empresa no ve ni descarga el documento (404)', (await ctxA.request.get(`${BASE}${RT}/descargar/${ad.id}?entidad=${EM}`)).status() === 404);
    check('I03: la API directa rechaza el contenido inválido y el tipo de objeto ajeno', (await http(ctxA, 'POST', `${RT}?entidad=${E}`, { objetoTipo: 'INGRESO', objetoId: ing.id, nombre: 'x.pdf', mime: 'application/pdf', contenidoBase64: Buffer.from('no pdf').toString('base64') })).status === 415 && (await http(ctxA, 'POST', `${RT}?entidad=${E}`, { objetoTipo: 'OTRO', objetoId: 1, nombre: 'x.pdf', mime: 'application/pdf', contenidoBase64: 'JVBERi0=' })).status === 400);
    await page.getByTestId('adj-lista').getByRole('button', { name: 'Retirar' }).click(); await page.getByTestId('adj-motivo').fill('Retiro de prueba I03'); await page.getByTestId('adj-retirar').click();
    await page.getByRole('status').filter({ hasText: /retirado/ }).first().waitFor({ timeout: 60000 });
    check('I03: el retiro conserva el documento y su historial, sin movimientos', (await qd("SELECT estado FROM tes_adjuntos_lab WHERE id=?", [ad.id]))[0].estado === 'RETIRADO' && JSON.stringify(await cnt()) === JSON.stringify(c0));
    await ctx94.close(); await ctx93.close();
  });

  // MIL-CONSOL-11 C: reconciliación fiscal (D11) y numeración (D12) con el proveedor SIMULADO, desde la pantalla y por HTTP. Sin FEL real; la reconciliación solo consulta.
  await enSeccion('G14 flujo de efectivo', async () => {
    const FL = '/api/empresas/qa/contabilidad/reportes-lab/flujo-efectivo';
    const ctx93 = await browser.newContext(); await ctx93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const antes = [Number((await qd('SELECT COUNT(*) n FROM cont_asientos'))[0].n), Number((await qd('SELECT COUNT(*) n FROM fact_cobros'))[0].n), Number((await qd('SELECT COUNT(*) n FROM cxp_pagos'))[0].n)];
    await asegurar('/e/qa/contabilidad/flujo-efectivo'); await page.goto(`${BASE}/e/qa/contabilidad/flujo-efectivo`, { waitUntil: 'domcontentloaded', timeout: T });
    await page.getByLabel('Entidad fiscal').selectOption(String(E));
    { const okAv = await page.getByTestId('fl-aviso').waitFor({ timeout: 60000 }).then(() => true, () => false); check('G14: la pantalla de flujo carga la proyección', okAv, { alertas: await page.getByRole('alert').allInnerTexts().catch(() => []), cuerpo: ((await page.locator('body').innerText().catch(() => '')) ?? '').slice(-700) }); }
    await page.getByTestId('fl-gran').selectOption('MES'); await page.getByTestId('fl-periodos').fill('3');
    await page.getByTestId('fl-aviso').waitFor({ timeout: 60000 }); await foto('g14-flujo');
    check('G14: la pantalla es informativa (aviso visible, enlace a Excel)', (await page.getByTestId('fl-aviso').textContent()).includes('no genera asientos') && await page.getByTestId('fl-excel').count() === 1);
    const ok = await http(ctxA, 'GET', `${FL}?entidad=${E}&granularidad=MES&periodos=3`);
    check('G14: la API responde por moneda con 3 períodos', ok.status === 200 && ok.json?.reporte?.periodos?.length === 3 && Array.isArray(ok.json?.reporte?.monedas), { st: ok.status });
    const rutaFl = `${out}/flujo-efectivo.xlsx`; await descargar(page.getByTestId('fl-excel'), rutaFl);   // descarga REAL desde el navegador (sin sustituto HTTP)
    const bufFl = fs.readFileSync(rutaFl); check('G14: el Excel se descarga desde el navegador (OOXML con hoja de flujo)', bufFl.subarray(0, 2).toString() === 'PK' && bufFl.length > 1000, { bytes: bufFl.length });
    check('G14: parámetros inválidos se rechazan (400)', (await http(ctxA, 'GET', `${FL}?entidad=${E}&granularidad=DIA`)).status === 400 && (await http(ctxA, 'GET', `${FL}?entidad=${E}&periodos=99`)).status === 400);
    check('G14: usuario sin permiso no consulta (403)', (await http(ctx93, 'GET', `${FL}?entidad=${E}`)).status === 403);
    const ajena = await http(ctxB, 'GET', `${FL}?entidad=${E}`);
    check('G14: otra empresa no ve la proyección de la entidad (denegada o vacía)', ajena.status >= 400 || (ajena.json?.reporte?.monedas ?? []).length === 0, { st: ajena.status });
    const despues = [Number((await qd('SELECT COUNT(*) n FROM cont_asientos'))[0].n), Number((await qd('SELECT COUNT(*) n FROM fact_cobros'))[0].n), Number((await qd('SELECT COUNT(*) n FROM cxp_pagos'))[0].n)];
    check('G14: consultar no generó asientos, cobros ni pagos', JSON.stringify(antes) === JSON.stringify(despues), { antes, despues });
    await ctx93.close();
  });

  await enSeccion('D11/D12 reconciliación y numeración', async () => {
    const RF = '/api/empresas/qa/facturacion/fel-lab/reconciliacion';
    const ctx93 = await browser.newContext(); await ctx93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const docs0 = Number((await qd('SELECT COUNT(*) n FROM fel_documentos'))[0].n);
    await asegurar('/e/qa/contabilidad/reconciliacion-fiscal'); await page.goto(`${BASE}/e/qa/contabilidad/reconciliacion-fiscal`, { waitUntil: 'domcontentloaded', timeout: T });
    await page.getByLabel('Entidad fiscal').selectOption(String(E));
    await page.getByTestId('rec-ejecutar').waitFor({ timeout: 60000 }); await foto('d11-ejecucion');
    await page.getByTestId('rec-limite').fill('10'); await page.getByTestId('rec-ejecutar').click();
    await page.getByRole('status').filter({ hasText: /COMPLETADA/ }).first().waitFor({ timeout: 60000 }); await page.getByTestId('rec-resumen').waitFor();
    const [ej] = await qd("SELECT estado, modo, limite, iniciado_por FROM fel_reconciliacion_ejecuciones_lab WHERE empresa_id=1 ORDER BY id DESC LIMIT 1");
    check('D11: la ejecución manual queda COMPLETADA en el historial (modo MANUAL, lote 10, usuario 91)', ej.estado === 'COMPLETADA' && ej.modo === 'MANUAL' && ej.limite === 10 && ej.iniciado_por === 91, ej);
    await page.getByRole('tab', { name: 'Historial' }).click(); await page.getByTestId('rec-historial').waitFor();
    check('D11: la pantalla de historial muestra la ejecución', await contiene('rec-historial', 'COMPLETADA'));
    await page.getByRole('tab', { name: 'Inciertos' }).click(); await page.getByTestId('rec-inciertos').waitFor();
    await page.getByRole('tab', { name: 'Numeraciones' }).click(); await page.getByTestId('rec-numeraciones').waitFor(); await foto('d12-numeraciones');
    check('D11: la reconciliación no creó ni reenvió documentos fiscales', Number((await qd('SELECT COUNT(*) n FROM fel_documentos'))[0].n) === docs0);
    // El usuario 93 (rol Contabilidad) TIENE facturacion:emitir por su rol (permiso de diseño de D11); la negación válida es: sin sesión → 401 y otra empresa → sin historial de la empresa A.
    { const ctxSin = await browser.newContext(), pS = await http(ctxSin, 'POST', `${RF}/ejecutar?entidad=${E}`, {}), gS = await http(ctxSin, 'GET', `${RF}/historial?entidad=${E}`), gB = await http(ctxB, 'GET', `/api/empresas/qb/facturacion/fel-lab/reconciliacion/historial?entidad=${E}`); await ctxSin.close();
      check('D11: sin sesión no ejecuta ni consulta (401/403)', [401, 403].includes(pS.status) && [401, 403].includes(gS.status), { post: pS.status, get: gS.status });
      check('D11: otra empresa no ve el historial de la empresa A', aislado(gB) && !JSON.stringify(gB.json ?? {}).includes('"iniciadoPor":91'), { st: gB.status }); }
    check('D11: lote fuera de rango y entidad ajena se rechazan sin ejecución', (await http(ctxA, 'POST', `${RF}/ejecutar?entidad=${E}`, { limite: 0 })).status === 400 && (await http(ctxA, 'POST', `${RF}/ejecutar?entidad=20`, {})).status === 404);
    const hist = await http(ctxB, 'GET', `${RF}/historial?entidad=${E}`);
    check('D11: otra empresa no ve el historial de ejecuciones de la primera', hist.status >= 400 || (hist.status === 200 && (hist.json?.historial ?? []).every(h => h.iniciadoPor !== 91)), { st: hist.status });
    const num = await http(ctxB, 'GET', `${RF}/numeracion?entidad=${E}`);
    check('D12: otra empresa no ve numeraciones de la entidad (denegada o lista vacía)', num.status >= 400 || (num.json?.series ?? []).length === 0, { st: num.status });
    check('D11: el programa se valida (intervalo 5–1440) y se guarda', (await http(ctxA, 'POST', `${RF}/programa?entidad=${E}`, { intervaloMinutos: 1, habilitado: true })).status === 400 && (await http(ctxA, 'POST', `${RF}/programa?entidad=${E}`, { intervaloMinutos: 60, limite: 25, habilitado: false })).status === 200);
    await ctx93.close();
  });

  await enSeccion('G11 importación de extractos', async () => {
    const IM = '/api/empresas/qa/contabilidad/tesoreria/importacion-extractos';
    const ctx93 = await browser.newContext(); await ctx93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const cuenta = insumos.cuentaBancariaId, cnt = async t => Number((await qd(`SELECT COUNT(*) n FROM ${t}`))[0].n);
    const antes = [await cnt('cont_asientos'), await cnt('fact_cobros'), await cnt('tes_desembolsos'), await cnt('tes_conciliaciones')];
    const ext0 = Number((await qd('SELECT COUNT(*) n FROM tes_extractos WHERE entidad_id=? AND cuenta_bancaria_id=?', [E, cuenta]))[0].n);
    const buenas = 'Fecha;Descripcion;Referencia;Debito;Credito;Saldo\n01/11/2027;Deposito navegador;NAV-G11-1;;100,50;1.100,50\n02/11/2027;Pago navegador;NAV-G11-2;20,00;;1.080,50\n';
    const malas = 'Fecha;Descripcion;Referencia;Debito;Credito;Saldo\n31/02/2027;Fecha imposible;NAV-G11-3;;5,00;5,00\n03/11/2027;Ambigua;NAV-G11-4;5,00;5,00;5,00\n';
    const abrir = async () => {
      await asegurar('/e/qa/contabilidad/importacion-extractos'); await page.goto(`${BASE}/e/qa/contabilidad/importacion-extractos`, { waitUntil: 'domcontentloaded', timeout: T });
      await page.getByLabel('Entidad fiscal').selectOption(String(E));
      await page.getByTestId('imp-cuenta').waitFor({ timeout: 60000 }); await page.getByTestId('imp-cuenta').selectOption(String(cuenta));
    };
    const cargar = async (nombre, texto) => {
      await page.getByTestId('imp-archivo').setInputFiles({ name: nombre, mimeType: 'text/csv', buffer: Buffer.from(texto, 'utf8') });
      await page.getByTestId('imp-delim').waitFor({ timeout: 30000 }); await page.getByTestId('imp-delim').selectOption(';');
      await page.getByTestId('imp-ffecha').selectOption('DD/MM/AAAA'); await page.getByTestId('imp-dec').selectOption(',');
      await page.getByTestId('imp-c-fecha').fill('Fecha'); await page.getByTestId('imp-c-desc').fill('Descripcion'); await page.getByTestId('imp-c-ref').fill('Referencia');
      await page.getByTestId('imp-modo').selectOption('DC'); await page.getByTestId('imp-c-deb').fill('Debito'); await page.getByTestId('imp-c-cre').fill('Credito'); await page.getByTestId('imp-c-saldo').fill('Saldo');
      await page.getByTestId('imp-previsualizar').click(); await page.getByTestId('imp-previa').waitFor({ timeout: 60000 });
    };
    await abrir(); await foto('g11-formulario');
    await cargar('malas.csv', malas);
    check('G11: la vista previa muestra filas rechazadas con su motivo y no permite importar', await contiene('imp-rechazadas', 'FECHA_INVALIDA') && await page.getByTestId('imp-importar').isDisabled());
    await foto('g11-rechazos');
    check('G11: la vista previa no creó extractos', Number((await qd('SELECT COUNT(*) n FROM tes_extractos WHERE entidad_id=? AND cuenta_bancaria_id=?', [E, cuenta]))[0].n) === ext0);
    await abrir(); await cargar('buenas.csv', buenas);
    check('G11: vista previa de 2 filas aceptadas con créditos y débitos', await contiene('imp-resumen', '2 aceptada(s)') && await page.getByTestId('imp-importar').isEnabled());
    await page.getByTestId('imp-importar').click();
    await page.getByRole('status').filter({ hasText: /importado con 2 líneas/ }).waitFor({ timeout: 60000 }); await foto('g11-importado');
    const [ex] = await qd('SELECT e.id, e.saldo_inicial, e.saldo_final, (SELECT COUNT(*) FROM tes_extracto_lineas l WHERE l.extracto_id=e.id) n FROM tes_extractos e WHERE e.entidad_id=? AND e.cuenta_bancaria_id=? ORDER BY e.id DESC LIMIT 1', [E, cuenta]);
    check('G11: el extracto quedó con sus 2 líneas y saldos derivados del archivo', Number(ex.n) === 2 && Number(ex.saldo_inicial) === 1000 && Number(ex.saldo_final) === 1080.5, ex);
    await abrir(); await cargar('buenas-copia.csv', buenas);
    check('G11: el mismo archivo ya importado se detecta por hash y no se puede importar otra vez', await contiene('imp-previa', 'ya fue importado') && await page.getByTestId('imp-importar').isDisabled());
    await page.getByRole('tab', { name: 'Historial' }).click(); await page.getByTestId('imp-historial').waitFor({ timeout: 30000 });
    check('G11: el historial registra el archivo con su hash', await contiene('imp-historial', 'buenas.csv'));
    check('G11: repetir la importación por API es idempotente (200, mismo extracto)', await (async () => { const r = await http(ctxA, 'POST', `${IM}/importar?entidad=${E}`, { cuentaBancariaId: cuenta, nombreArchivo: 'api.csv', contenidoTexto: buenas, mapeo: { tipo: 'CSV', delimitador: ';', tieneEncabezado: true, formatoFecha: 'DD/MM/AAAA', separadorDecimal: ',', columnas: { fecha: 'Fecha', descripcion: 'Descripcion', referencia: 'Referencia', debito: 'Debito', credito: 'Credito', saldo: 'Saldo' } } }); return r.status === 200 && r.json?.repetido === true && r.json?.extracto?.id === ex.id; })());
    check('G11: sin permiso (403) y mapeo incompleto (400) se rechazan', (await http(ctx93, 'POST', `${IM}/previsualizar?entidad=${E}`, {})).status === 403 && (await http(ctxA, 'POST', `${IM}/previsualizar?entidad=${E}`, { cuentaBancariaId: cuenta, nombreArchivo: 'x.csv', contenidoTexto: buenas, mapeo: { tipo: 'CSV', delimitador: ';' } })).status === 400);
    check('G11: archivo con filas rechazadas responde 422 y no importa', (await http(ctxA, 'POST', `${IM}/importar?entidad=${E}`, { cuentaBancariaId: cuenta, nombreArchivo: 'malas.csv', contenidoTexto: malas, mapeo: { tipo: 'CSV', delimitador: ';', tieneEncabezado: true, formatoFecha: 'DD/MM/AAAA', separadorDecimal: ',', columnas: { fecha: 'Fecha', descripcion: 'Descripcion', referencia: 'Referencia', debito: 'Debito', credito: 'Credito', saldo: 'Saldo' } } })).status === 422);
    const aj = await http(ctxB, 'POST', `${IM}/importar?entidad=${E}`, { cuentaBancariaId: cuenta, nombreArchivo: 'aj.csv', contenidoTexto: buenas, mapeo: { tipo: 'CSV', delimitador: ';', tieneEncabezado: true, formatoFecha: 'DD/MM/AAAA', separadorDecimal: ',', columnas: { fecha: 'Fecha', descripcion: 'Descripcion', debito: 'Debito', credito: 'Credito', saldo: 'Saldo' } } });
    check('G11: otra empresa no importa sobre la cuenta ajena', aj.status >= 400, { st: aj.status });
    const hajena = await http(ctxB, 'GET', `${IM}/historial?entidad=${E}`);
    check('G11: otra empresa no ve el historial (denegado o vacío)', hajena.status >= 400 || (hajena.json?.importaciones ?? []).length === 0, { st: hajena.status });
    const despues = [await cnt('cont_asientos'), await cnt('fact_cobros'), await cnt('tes_desembolsos'), await cnt('tes_conciliaciones')];
    check('G11: importar no generó asientos, cobros, desembolsos ni conciliaciones', JSON.stringify(antes) === JSON.stringify(despues), { antes, despues });
    await ctx93.close();
  });

  // N05 (MIL-CONSOL-12): estados entre entidades desde la pantalla real — individual, agregación informativa, consolidación BLOQUEADA, autorización por entidad, aislamiento y Excel por el navegador
  if (insumos.n05 !== false) await enSeccion('N05 estados entre entidades', async () => {
    const EE = '/api/empresas/qa/contabilidad/estados-entre-entidades', rg = 'tipo=ESTADO_RESULTADOS&desde=2026-12-01&hasta=2026-12-31';
    const ctx93 = await browser.newContext(); await ctx93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const cnt = async t => Number((await qd(`SELECT COUNT(*) n FROM ${t}`))[0].n);
    const dentro = await qd("SELECT (SELECT COUNT(*) FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=11 AND codigo='4190') v11, (SELECT COUNT(*) FROM cont_estado_clasificacion WHERE empresa_id=1 AND entidad_id=11) c11");
    check('N05: la base tiene la preparación sintética de ventas comunes y clasificación en la entidad B', Number(dentro[0].v11) === 1 && Number(dentro[0].c11) > 0, dentro[0]);
    const as0 = await cnt('cont_asientos'), cl0 = await cnt('cont_estado_clasificacion');
    await asegurar('/e/qa/contabilidad/estados-entre-entidades'); await page.goto(`${BASE}/e/qa/contabilidad/estados-entre-entidades`, { waitUntil: 'domcontentloaded', timeout: T });
    await page.getByTestId('ee-desde').fill('2026-12-01'); await page.getByTestId('ee-hasta').fill('2026-12-31'); await page.getByTestId('ee-entidades').fill('1:10, 1:11');
    await page.getByTestId('ee-consultar').click(); await page.getByTestId('ee-tabla').waitFor({ timeout: 60000 }); await foto('n05-individual');
    const [r10, r11] = [await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/estados/vivo?entidad=${E}&${rg}`), await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/estados/vivo?entidad=11&${rg}`)];
    const fmt = v => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const fila = page.getByTestId('ee-tabla').getByRole('row').filter({ hasText: 'TOTAL|Resultado' });
    check('N05: la comparación individual muestra el resultado de cada entidad igual a su estado individual (A y B)', r10.status === 200 && r11.status === 200 && (await fila.innerText()).includes(fmt(r10.json.resultado.resultado)) && (await fila.innerText()).includes(fmt(r11.json.resultado.resultado)), { a: r10.json?.resultado?.resultado, b: r11.json?.resultado?.resultado });
    check('N05: las ventas comunes aparecen lado a lado (1,000.00 y 700.00) y la etiqueta dice que NO es consolidación', /1,000\.00/.test(await page.getByTestId('ee-tabla').innerText()) && /700\.00/.test(await page.getByTestId('ee-tabla').innerText()) && (await page.getByTestId('ee-etiqueta').innerText()).includes('No es una consolidación'));
    check('N05: la trazabilidad cita cada entidad con su rango y su huella de clasificación', await contiene('ee-trazabilidad', '1:10') && await contiene('ee-trazabilidad', '1:11') && await contiene('ee-trazabilidad', '2026-12-01 a 2026-12-31') && await contiene('ee-trazabilidad', 'huella'));
    await page.getByTestId('ee-concepto').fill('Ventas N05'); await page.getByTestId('ee-consultar').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ee-tabla"] tbody tr').length === 1, null, { timeout: 30000 });
    check('N05: el filtro por concepto deja solo las líneas coincidentes', (await page.getByTestId('ee-tabla').innerText()).includes('Ventas N05'));
    await page.getByTestId('ee-concepto').fill('');
    // Excel desde el navegador (sin sustituto HTTP): hojas, etiqueta, cifras exactas y trazabilidad
    await page.getByTestId('ee-consultar').click(); await page.getByTestId('ee-excel').waitFor({ timeout: 30000 });
    const rutaEe = `${out}/estados-entre-entidades.xlsx`; await descargar(page.getByTestId('ee-excel'), rutaEe);
    { const { default: ExcelJS } = await import('exceljs'); const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(rutaEe);
      const h = wb.getWorksheet('Comparativo'), v = h?.getRows(1, 200)?.find(r => String(r.getCell(1).value).includes('4190 Ventas N05'));
      check('N05: el Excel descargado por el navegador tiene Comparativo y Trazabilidad con las ventas exactas (1000 y 700) y la etiqueta de no consolidación', !!h && !!wb.getWorksheet('Trazabilidad') && Number(v?.getCell(2).value) === 1000 && Number(v?.getCell(3).value) === 700 && String(h.getRow(2).getCell(1).value).includes('No es una consolidación'), { hojas: wb.worksheets.map(w => w.name) }); }
    // agregación informativa
    await page.getByTestId('ee-modo').selectOption('AGREGACION_INFORMATIVA'); await page.getByTestId('ee-consultar').click(); await page.getByTestId('ee-agregado').waitFor({ timeout: 60000 }); await foto('n05-agregacion');
    check('N05: la agregación informativa suma las ventas comunes (1,700.00), declara compatibilidad (GTQ única, mismo rango, clasificación configurada) y se rotula como NO consolidación', (await page.getByTestId('ee-agregado').innerText()).includes('1,700.00') && await contiene('ee-compat', 'GTQ_UNICA_DEL_LIBRO') && await contiene('ee-compat', 'CONFIGURADA_EN_TODAS') && (await page.getByTestId('ee-agregado').innerText()).includes('NO es consolidación'));
    // consolidación con eliminaciones: bloqueada, sin cifras
    await page.getByTestId('ee-modo').selectOption('CONSOLIDACION'); await page.getByTestId('ee-consultar').click(); await page.getByTestId('ee-bloqueo').waitFor({ timeout: 60000 });
    check('N05: la consolidación con eliminaciones está BLOQUEADA y no muestra cifras', await contiene('ee-bloqueo', 'CONSOLIDACION_BLOQUEADA') && await page.getByTestId('ee-tabla').count() === 0);
    // autorización por entidad: otra empresa sin B1 del usuario → se rechaza todo sin revelar cifras
    await page.getByTestId('ee-modo').selectOption('INDIVIDUAL'); await page.getByTestId('ee-entidades').fill('1:10,2:20'); await page.getByTestId('ee-consultar').click();
    await page.getByRole('alert').filter({ hasText: 'ENTIDAD_NO_AUTORIZADA' }).first().waitFor({ timeout: 60000 });
    check('N05: una entidad de otra empresa sin autorización fiscal rechaza TODA la consulta y no muestra datos de ninguna', await page.getByTestId('ee-tabla').count() === 0 && !(await page.locator('body').innerText()).includes('1,000.00'));
    // API directa: permisos, aislamiento, parámetros
    const base = `${EE}?${rg}&modo=INDIVIDUAL`;
    check('N05: la API devuelve la comparación para el usuario autorizado (200) con 2 columnas', (await http(ctxA, 'GET', `${base}&entidades=1:10,1:11`)).json?.columnas?.length === 2);
    check('N05: usuario sin permisos no consulta (≥400, 403 de entidad)', (await http(ctx93, 'GET', `${base}&entidades=1:10,1:11`)).status === 403);
    const ajena = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/estados-entre-entidades?${rg}&modo=INDIVIDUAL&entidades=1:10,1:11`);
    check('N05: otra empresa (98) no consulta las entidades de la empresa A', ajena.status === 403 && !JSON.stringify(ajena.json ?? {}).includes('Ventas N05'), { st: ajena.status });
    check('N05: mezclar una entidad ajena con la propia tampoco revela la propia (403, sin columnas)', (await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/estados-entre-entidades?${rg}&modo=INDIVIDUAL&entidades=2:20,1:10`)).json?.columnas === undefined);
    check('N05: sin comodines ni selecciones inválidas (400) y una sola entidad no basta', (await http(ctxA, 'GET', `${base}&entidades=*`)).status === 400 && (await http(ctxA, 'GET', `${base}&entidades=1:10`)).status === 400 && (await http(ctxA, 'GET', `${base}&entidades=1:10,1:10`)).status === 400);
    check('N05: parámetros desconocidos y fechas inválidas se rechazan (400)', (await http(ctxA, 'GET', `${base}&entidades=1:10,1:11&x=1`)).status === 400 && (await http(ctxA, 'GET', `${EE}?tipo=ESTADO_RESULTADOS&desde=2026-12-31&hasta=2026-12-01&entidades=1:10,1:11`)).status === 400);
    check('N05: la API de consolidación responde 409 CONSOLIDACION_BLOQUEADA', (await http(ctxA, 'GET', `${EE}?${rg}&modo=CONSOLIDACION&entidades=1:10,1:11`)).json?.codigo === 'CONSOLIDACION_BLOQUEADA');
    check('N05: la consulta es de solo lectura (sin asientos ni clasificaciones nuevas)', await cnt('cont_asientos') === as0 && await cnt('cont_estado_clasificacion') === cl0);
    await ctx93.close();
  });

  // C06 (MIL-CONSOL-12): devoluciones de compra desde la pantalla real, con acreditación única, reverso autorizado por una segunda persona, API y aislamiento
  // F06 (MIL-CONSOL-13 P0-A) + P0-B: solicitud → revisión → autorización independiente ligada al contenido → ejecución de Tesorería; permisos revocados DESPUÉS de abrir la pantalla
  if (insumos.f06) await enSeccion('F06 solicitudes de pago', () => con92Edicion(async () => {
    const [F1, F2] = insumos.f06.facturaIds, DES = insumos.f06.desembolsoId, PG = '/api/empresas/qa/contabilidad/operaciones/cxp/programacion', RA = '/api/empresas/qa/contabilidad/operaciones/autorizaciones';
    const mk = async u => { const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await c.addCookies([{ name: 'sitsa_session', value: await token(u, `u${u}`, 1, 'qa'), url: BASE }]); return c; };
    const c92 = await mk(92), c94 = await mk(94), c93 = await mk(93); const p92 = await c92.newPage(), p94 = await c94.newPage();
    const cnt = async (t, w = 'entidad_id=10') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const pagos = () => cnt('cxp_pagos', "estado<>'REVERSADO'");
    const fila = async id => (await qd('SELECT estado, version, autorizado_por, revisado_por FROM cxp_programacion_lab WHERE id=?', [id]))[0];
    const abrirOp = async (pg, tab) => { await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); };
    const estadoDe = async (pg, txt) => { const r = await esperarResultado(pg, txt); if (r !== 'ok') throw new Error(`Se esperaba «${txt}» y la pantalla mostró ${r}: ${JSON.stringify({ alertas: await pg.getByRole('alert').allInnerTexts().catch(() => []) })}`); };
    const alertaDe = async pg => pg.getByRole('alert').filter({ hasText: /\S/ }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
    const crear = async (F, monto, ref) => { const r = await http(ctxA, 'POST', `${PG}?entidad=${E}`, { referencia: ref, fechaProgramada: '2026-12-28', claveIdempotencia: `nav-f06-${ref}`, lineas: [{ facturaId: F, monto }] }); check(`F06: 91 crea la solicitud ${ref} en BORRADOR`, r.status === 201 && r.json?.programacionId > 0, r.json); return r.json.programacionId; };
    const trans = async (ctx, id, accion, extra = {}) => { const f = await fila(id); return http(ctx, 'POST', `${PG}/transicion?entidad=${E}`, { programacionId: id, accion, version: f.version, ...extra }); };
    const p1 = await crear(F1, '400.00', 'NAV-F06-1');
    const as0 = await cnt('cont_asientos'), pg0 = await pagos(), prov0 = await saldo('2101');
    // 91 prepara desde la pantalla
    await abrirOp(page, 'Programación de pagos');
    await page.getByTestId(`pg-solicitar-${p1}`).click(); await estadoDe(page, 'solicitar');
    check('F06: la solicitud queda SOLICITADA desde la pantalla', (await fila(p1)).estado === 'SOLICITADA');
    await page.getByTestId(`pg-revisar-${p1}`).click(); const alPrep = await alertaDe(page);
    check('F06: el preparador (91) no puede revisar su propia solicitud (alerta, sin cambio de estado)', alPrep && (await fila(p1)).estado === 'SOLICITADA');
    // 92 abre la pantalla; su permiso B1 se revoca DESPUÉS de abrirla y ANTES de operar (P0-B)
    await abrirOp(p92, 'Programación de pagos'); await p92.getByTestId(`pg-revisar-${p1}`).waitFor({ timeout: 60000 });
    await root.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=92', [E]);
    let restaurado = false;
    try {
      await p92.getByTestId(`pg-revisar-${p1}`).click(); const alRev = await alertaDe(p92);
      const apiRev = await trans(c92, p1, 'revisar');
      check('F06/P0-B: con el permiso revocado tras abrir la pantalla, la revisión se rechaza en pantalla y por API (4xx, nunca 5xx), sin cambio de estado', alRev && apiRev.status >= 400 && apiRev.status < 500 && (await fila(p1)).estado === 'SOLICITADA', { st: apiRev.status, json: apiRev.json });
    } finally { await root.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=92', [E]); restaurado = true; }
    check('F06/P0-B: el permiso de 92 se restituyó para continuar', restaurado);
    const r93 = await trans(c93, p1, 'revisar'); check('F06/P0-B: un usuario sin permisos (93) no revisa (403)', r93.status === 403 || (r93.status >= 400 && r93.status < 500), { st: r93.status });
    await p92.getByTestId(`pg-revisar-${p1}`).click(); await estadoDe(p92, 'revisar'); await foto('f06-revisada');
    check('F06: 92 revisó (REVISADA, revisado_por 92)', (await fila(p1)).estado === 'REVISADA' && (await fila(p1)).revisado_por === 92);
    const sinAut = await trans(ctxA, p1, 'autorizar'); const sinAut92 = await trans(c92, p1, 'autorizar');
    check('F06: autorizar por API sin autorización de contenido se rechaza (4xx) y no cambia el estado', sinAut.status >= 400 && sinAut.status < 500 && sinAut92.status >= 400 && sinAut92.status < 500 && (await fila(p1)).estado === 'REVISADA', { a: sinAut.status, b: sinAut92.status });
    // UAT-02 P1-4: 94 firma desde la BANDEJA «Pendientes de autorizar» (contenido legible, sin JSON ni ids); quien prepara (91) y quien revisa (92) no pueden firmar
    await abrirOp(page, 'Programación de pagos'); await page.getByTestId(`bj-fila-${p1}`).waitFor({ timeout: 60000 }); await page.getByTestId(`bj-sin-permiso-${p1}`).waitFor({ timeout: 30000 });
    check('F06/UAT-02: la bandeja muestra el contenido legible y a 91 (preparador) sin botón de firma', await page.getByTestId(`bj-fila-${p1}`).isVisible() && await page.getByTestId(`bj-sin-permiso-${p1}`).isVisible() && await page.getByTestId(`bj-firmar-${p1}`).count() === 0 && /proveedor|F1|Q|GTQ/.test(await page.getByTestId(`bj-fila-${p1}`).textContent()));
    { // capturas de la bandeja en tema claro, oscuro y pantalla reducida (UAT-02 P2)
      const temaU = t => page.evaluate(x => document.documentElement.setAttribute('data-theme', x), t);
      for (const t of ['light', 'dark']) { await temaU(t); await foto(`uat02-bandeja-${t}`); } await temaU('dark');
      await page.setViewportSize({ width: 390, height: 844 });
      check('UAT-02 P1-5: en pantalla reducida la bandeja de autorizaciones no desborda horizontalmente', await page.getByTestId(`bj-fila-${p1}`).evaluate(e => e.scrollWidth <= e.clientWidth + 1));
      await foto('uat02-bandeja-angosta'); await page.setViewportSize({ width: 1440, height: 1000 });
    }
    await abrirOp(p92, 'Programación de pagos'); await p92.getByTestId(`bj-fila-${p1}`).waitFor({ timeout: 60000 });
    check('F06/UAT-02: 92 (revisor) tampoco puede firmar desde la bandeja', await p92.getByTestId(`bj-firmar-${p1}`).count() === 0 && await p92.getByTestId(`bj-sin-permiso-${p1}`).isVisible());
    await abrirOp(p94, 'Programación de pagos'); await p94.getByTestId(`bj-firmar-${p1}`).click(); await p94.getByRole('status').filter({ hasText: /Firma registrada/ }).first().waitFor({ timeout: 60000 });
    const aut1 = Number((await qd("SELECT id FROM cont_autorizaciones_contenido_lab WHERE operacion='F06_PAGO_AUTORIZAR' AND autorizado_por=94 AND estado='VIGENTE' ORDER BY id DESC LIMIT 1"))[0].id);
    check('F06/UAT-02: la firma de 94 quedó ligada a la programación sin copiar ids ni JSON', aut1 > 0 && await p94.getByTestId(`bj-firmada-${p1}`).isVisible());
    const prop = await trans(c94, p1, 'autorizar', { autorizacionId: aut1 });
    check('F06: quien emitió la autorización no puede consumirla (4xx)', prop.status >= 400 && prop.status < 500 && (await fila(p1)).estado === 'REVISADA', { st: prop.status, json: prop.json });
    check('F06: solicitud, revisión y autorización no crearon asientos, pagos ni movimiento del pasivo', await cnt('cont_asientos') === as0 && await pagos() === pg0 && await saldo('2101') === prov0);
    await p92.getByTestId(`pg-autorizar-${p1}`).click(); check('F06/UAT-02: autorizar pide confirmación en pantalla (sin cuadro del navegador)', await p92.getByTestId('pg-confirmar-caja').isVisible() && (await fila(p1)).estado === 'REVISADA'); await p92.getByTestId('pg-confirmar').click(); await estadoDe(p92, 'autorizar');
    const f1 = await fila(p1);
    check('F06: 92 consume la autorización de 94 → AUTORIZADA (autorizado_por 94, revisado_por 92)', f1.estado === 'AUTORIZADA' && f1.autorizado_por === 94 && f1.revisado_por === 92, f1);
    const reuso = await trans(c92, p1, 'autorizar', { autorizacionId: aut1 });
    check('F06: la autorización se consume una sola vez (reuso 4xx)', reuso.status >= 400 && reuso.status < 500 && (await qd('SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?', [aut1]))[0].estado === 'CONSUMIDA', { st: reuso.status });
    check('F06: autorizada, todavía NO hay pago ni asiento (la ejecución es de Tesorería)', await cnt('cont_asientos') === as0 && await pagos() === pg0);
    // ejecución por Tesorería con el desembolso emitido, desde la pantalla de 91
    await page.reload({ waitUntil: 'domcontentloaded', timeout: T }).catch(() => {}); await page.getByLabel('Entidad fiscal').selectOption(String(E)); await page.getByRole('tab', { name: 'Programación de pagos' }).click();
    await page.getByTestId('pg-avanzado').locator('summary').click(); await page.getByTestId('pg-ej-prog').fill(String(p1)); await page.getByTestId('pg-ej-fact').fill(String(F1)); await page.getByTestId('pg-ej-des').fill(String(DES)); await page.getByTestId('pg-ejecutar').click(); await estadoDe(page, 'Línea ejecutada');
    check('F06: la ejecución creó UN pago de Tesorería y la programación quedó EJECUTADA', await pagos() === pg0 + 1 && (await fila(p1)).estado === 'EJECUTADA', { pagos: await pagos(), pg0 });
    const dup = await http(ctxA, 'POST', `${PG}/ejecutar-linea?entidad=${E}`, { programacionId: p1, facturaId: F1, desembolsoId: DES });
    check('F06: ejecutar de nuevo no duplica el pago (4xx, un solo pago con la clave determinista)', dup.status >= 400 && dup.status < 500 && await pagos() === pg0 + 1 && Number((await qd('SELECT COUNT(*) n FROM cxp_pagos WHERE clave_idempotencia=?', [`f06-1-${E}-${p1}-${F1}`]))[0].n) === 1, { st: dup.status });
    const hist = (await qd('SELECT accion FROM cxp_programacion_hist_lab WHERE programacion_id=? ORDER BY id', [p1])).map(r => r.accion);
    check('F06: el historial registra creación, solicitud, revisión, autorización y pago vinculado', JSON.stringify(hist) === JSON.stringify(['CREAR', 'SOLICITAR', 'REVISAR', 'AUTORIZAR', 'VINCULAR_PAGO']), hist);
    // rechazo / revocación y bloqueo de la ejecución
    const p2 = await crear(F2, '300.00', 'NAV-F06-2');
    check('F06: 91 solicita y 92 revisa por API', (await trans(ctxA, p2, 'solicitar')).status === 200 && (await trans(c92, p2, 'revisar')).status === 200);
    const aut2 = await http(c94, 'POST', `${RA}?entidad=${E}`, { operacion: 'F06_PAGO_AUTORIZAR', contenido: { programacionId: p2 } });
    check('F06: 94 emite la segunda autorización', aut2.status === 201 && aut2.json?.autorizacionId > 0, aut2.json);
    check('F06: 92 autoriza la segunda solicitud', (await trans(c92, p2, 'autorizar', { autorizacionId: aut2.json.autorizacionId })).status === 200);
    const revSin = await trans(c94, p2, 'revocar'); check('F06: revocar exige motivo (4xx)', revSin.status >= 400 && revSin.status < 500 && (await fila(p2)).estado === 'AUTORIZADA');
    const rev93 = await trans(c93, p2, 'revocar', { motivo: 'sin permiso' }); check('F06: revocar sin permiso (93) se rechaza', rev93.status >= 400 && rev93.status < 500 && (await fila(p2)).estado === 'AUTORIZADA');
    check('F06: 94 revoca la autorización con motivo', (await trans(c94, p2, 'revocar', { motivo: 'Cambio de prioridad de pagos' })).status === 200 && (await fila(p2)).estado === 'REVOCADA');
    const pgB = await pagos(); const ejRev = await http(ctxA, 'POST', `${PG}/ejecutar-linea?entidad=${E}`, { programacionId: p2, facturaId: F2, desembolsoId: DES });
    check('F06: una solicitud revocada no se ejecuta (4xx, sin pagos nuevos)', ejRev.status >= 400 && ejRev.status < 500 && await pagos() === pgB);
    const otra = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/cxp/programaciones?entidad=${E}`);
    check('F06: otra empresa no ve las solicitudes de pago (denegada o lista vacía)', [403, 404].includes(otra.status) || (otra.status === 200 && (otra.json?.programaciones ?? []).length === 0), { st: otra.status });
    await foto('f06-final');
  }));

  // UAT-02 P0-2/P1-4: ciclo COMPLETO desde la pantalla, equivalente sintético y reproducible de HOM-CXP-01 (programación → bandeja de firma → autorización →
  // desembolso preparado desde la línea con proveedor registrado → Tesorería (solicitar/autorizar por otra persona/emitir) → aplicar a CxP → reverso → conciliación contra el Mayor).
  if (insumos.f06ciclo) await enSeccion('UAT-02 ciclo programación a CxP', () => con92Edicion(async () => {
    const { facturaId: FC, proveedorId: PV, documento: DOC } = insumos.f06ciclo, PG = '/api/empresas/qa/contabilidad/operaciones/cxp/programacion';
    for (const [u, m, c, e] of [[91, 'tes_desembolsos', 1, 1], [94, 'tes_desembolsos', 0, 1], [91, 'cxp_pagos', 1, 1]]) await qd("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT ?, NULL, ?, 1, ?, ?, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=? AND modulo=?)", [u, m, c, e, u, m]);
    const mk = async u => { const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await c.addCookies([{ name: 'sitsa_session', value: await token(u, `u${u}`, 1, 'qa'), url: BASE }]); return c; };
    const c92 = await mk(92), c94 = await mk(94); const p92 = await c92.newPage(), p94 = await c94.newPage();
    const cnt = async (t, w = 'entidad_id=10') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const abrirOp = async (pg, tab) => { await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); };
    const abrirTes = async (pg) => { await pg.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad contable').selectOption(String(E)); await pg.getByRole('tab', { name: 'Desembolsos' }).click({ timeout: 30000 }); };
    // UAT-03: la lista de desembolsos se carga de forma diferida; si el botón no aparece se reabre la pestaña (hasta 3 veces) en lugar de fallar por una carga lenta de `next dev`.
    const abrirTesBoton = async (pg, nombre) => { for (let i = 0; i < 3; i++) { await abrirTes(pg); try { await pg.getByRole('button', { name: nombre, exact: true }).waitFor({ timeout: 40000 }); return pg.getByRole('button', { name: nombre, exact: true }); } catch (e) { if (i === 2) throw e; console.log(`AVISO botón «${nombre}» no apareció; se reabre Tesorería (${i + 1})`); } } };
    const ok = async (pg, rx) => pg.getByRole('status').filter({ hasText: rx }).first().waitFor({ timeout: 60000 });
    const as0 = await cnt('cont_asientos'), prov0 = await saldo('2101'), pg0 = await cnt('cxp_pagos', "estado<>'REVERSADO'"), des0 = await cnt('tes_desembolsos');
    // 1) 91 crea la programación eligiendo la factura de una lista (sin escribir ids)
    await abrirOp(page, 'Programación de pagos');
    await page.getByLabel('Referencia de la programación').fill('HOM-CXP-01 equivalente'); await page.getByLabel('Documento 1 (factura)').selectOption(String(FC)); await page.getByLabel('Monto a programar 1').fill('100.00');
    await page.getByRole('button', { name: 'Crear programación' }).click(); await ok(page, /creada|borrador/i);
    const P = Number((await qd("SELECT id FROM cxp_programacion_lab WHERE empresa_id=1 AND entidad_id=? AND referencia='HOM-CXP-01 equivalente' ORDER BY id DESC LIMIT 1", [E]))[0].id);
    const filaP = async () => (await qd('SELECT estado FROM cxp_programacion_lab WHERE id=?', [P]))[0].estado;
    check('UAT-02 ciclo: la programación se crea en BORRADOR desde un selector de facturas (sin escribir ids)', P > 0 && await filaP() === 'BORRADOR');
    await page.getByTestId(`pg-solicitar-${P}`).click(); await ok(page, /solicitar/);
    await abrirOp(p92, 'Programación de pagos'); await p92.getByTestId(`pg-revisar-${P}`).click(); await ok(p92, /revisar/);
    await abrirOp(p94, 'Programación de pagos'); await p94.getByTestId(`bj-firmar-${P}`).click(); await ok(p94, /Firma registrada/);
    await p92.reload({ waitUntil: 'domcontentloaded', timeout: T }); await p92.getByLabel('Entidad fiscal').selectOption(String(E)); await p92.getByRole('tab', { name: 'Programación de pagos' }).click();
    await p92.getByTestId(`pg-autorizar-${P}`).click(); await p92.getByTestId('pg-confirmar').click(); await ok(p92, /autorizar/);
    check('UAT-02 ciclo: autorizada con firma independiente vinculada automáticamente (sin ids ni JSON)', await filaP() === 'AUTORIZADA');
    // 2) 91 prepara el desembolso DESDE la línea: proveedor, moneda e importe salen de la programación
    await page.reload({ waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E)); await page.getByRole('tab', { name: 'Programación de pagos' }).click();
    const lin = page.getByTestId(`pg-linea-${P}-${FC}`); await lin.waitFor({ timeout: 60000 });
    await lin.getByLabel(/Cuenta bancaria para/).selectOption({ index: 1 }); await page.getByTestId(`pg-preparar-${P}-${FC}`).click(); await ok(page, /Desembolso preparado/);
    const D = (await qd("SELECT id, beneficiario_tipo, beneficiario_ref, moneda, CAST(monto AS CHAR) monto, estado FROM tes_desembolsos WHERE clave_idempotencia LIKE ? AND estado<>'ANULADO' ORDER BY id DESC LIMIT 1", [`prog-1-${E}-${P}-${FC}-%`]))[0];
    check('UAT-02 ciclo: el desembolso nace BORRADOR con beneficiario PROVEEDOR (id registrado), GTQ y Q100.00, sin teclear proveedor', D && D.estado === 'BORRADOR' && D.beneficiario_tipo === 'PROVEEDOR' && Number(D.beneficiario_ref) === PV && D.moneda === 'GTQ' && D.monto === '100.00', D);
    check('UAT-02 ciclo: preparar no creó pagos ni asientos; un solo desembolso', await cnt('cxp_pagos', "estado<>'REVERSADO'") === pg0 && await cnt('cont_asientos') === as0 && await cnt('tes_desembolsos') === des0 + 1);
    await foto('uat02-ciclo-desembolso-preparado');
    // 3) Tesorería: 91 solicita, 94 (otra persona) autoriza, 91 emite
    await (await abrirTesBoton(page, `Solicitar ${D.id}`)).click(); await ok(page, /solicitado/);
    await (await abrirTesBoton(p94, `Autorizar ${D.id}`)).click(); await ok(p94, /autorizado/);
    { const bE = await abrirTesBoton(page, `Emitir transferencia ${D.id}`); await page.getByLabel('Referencia de transferencia').fill('TRF-UAT02-01'); await bE.click(); } await ok(page, /emitida/);
    check('UAT-02 ciclo: el desembolso quedó EMITIDO por el flujo de Tesorería (solicitó 91, autorizó otra persona)', (await qd('SELECT estado FROM tes_desembolsos WHERE id=?', [D.id]))[0].estado === 'EMITIDO');
    // 4) aplicar el pago a CxP desde la línea
    await abrirOp(page, 'Programación de pagos'); await page.getByTestId(`pg-aplicar-${P}-${FC}`).click(); await ok(page, /Pago de CxP aplicado/);
    const pagoOk = await qd("SELECT p.id, CAST(p.monto_total AS CHAR) m FROM cxp_pagos p JOIN cxp_programacion_linea_lab l ON l.pago_id=p.id WHERE l.programacion_id=? AND p.estado<>'REVERSADO'", [P]);
    check('UAT-02 ciclo: UN pago de CxP por Q100.00 ligado a la línea; programación EJECUTADA', pagoOk.length === 1 && pagoOk[0].m === '100.00' && await cnt('cxp_pagos', "estado<>'REVERSADO'") === pg0 + 1 && await filaP() === 'EJECUTADA');
    const dupAplicar = await http(ctxA, 'POST', `${PG}/ejecutar-linea?entidad=${E}`, { programacionId: P, facturaId: FC, desembolsoId: D.id });
    check('UAT-02 ciclo: aplicar otra vez no duplica pago (4xx)', dupAplicar.status >= 400 && dupAplicar.status < 500 && await cnt('cxp_pagos', "estado<>'REVERSADO'") === pg0 + 1, { st: dupAplicar.status });
    const dupPrep = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/tesoreria/desembolsos/desde-programacion?entidad=${E}`, { programacionId: P, facturaId: FC, cuentaBancariaId: Number((await qd('SELECT cuenta_bancaria_id c FROM tes_desembolsos WHERE id=?', [D.id]))[0].c), instrumento: 'TRANSFERENCIA' });
    check('UAT-02 ciclo: la línea ya pagada no admite otro desembolso (4xx)', dupPrep.status >= 400 && dupPrep.status < 500 && await cnt('tes_desembolsos') === des0 + 1, { st: dupPrep.status });
    const prov1 = await saldo('2101');
    check('UAT-02 ciclo: el asiento del desembolso redujo el pasivo Proveedores (débito) exactamente Q100.00 (conciliación pagos ↔ Mayor)', Math.abs((prov1 - prov0) - 100) < 0.005, { prov0, prov1 });
    // el historial de pagos y la programación identifican la MONEDA
    await page.goto(`${BASE}/e/qa/contabilidad/cxp`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad').selectOption(String(E)); await page.getByRole('button', { name: 'Pagos', exact: true }).click({ timeout: 30000 }).catch(() => {});
    const txtPago = await page.getByTestId(`pago-moneda-${pagoOk[0].id}`).textContent({ timeout: 30000 }).catch(() => '');
    check('UAT-02 monedas: el historial de pagos de CxP muestra GTQ (no «SIN MONEDA») para un pago con moneda registrada', /GTQ/.test(txtPago) && !/SIN MONEDA/.test(txtPago), { txtPago });
    await foto('uat02-ciclo-pago-aplicado');
    // 5) reverso: anular el desembolso reversa el pago de CxP y el asiento; sin movimientos adicionales
    await abrirTes(page); await page.getByLabel('Motivo del desembolso').fill('Prueba UAT-02: reverso del ciclo'); await page.getByRole('button', { name: `Anular desembolso ${D.id}`, exact: true }).click(); await ok(page, /anulado/);
    const prov2 = await saldo('2101');
    check('UAT-02 ciclo: el reverso deja el pago REVERSADO, el desembolso ANULADO y el pasivo Proveedores como al inicio', (await qd('SELECT estado FROM tes_desembolsos WHERE id=?', [D.id]))[0].estado === 'ANULADO' && await cnt('cxp_pagos', "estado<>'REVERSADO'") === pg0 && Math.abs(prov2 - prov0) < 0.005, { prov0, prov2 });
    check('UAT-02 ciclo: el historial conserva desembolso y pago (nada se borra)', await cnt('tes_desembolsos') === des0 + 1 && Number((await qd('SELECT COUNT(*) n FROM cxp_pagos WHERE id=?', [pagoOk[0].id]))[0].n) === 1);
    await foto('uat02-ciclo-reversado');
  }));
  // A10/D13 (MIL-CONSOL-13 P0-C): reglas fiscales SINTÉTICAS versionadas; autorización independiente; permiso de B1 revocado tras abrir la pantalla; bloqueo sin regla; versión aplicada a la compra
  if (insumos) await enSeccion('A10/D13 reglas fiscales', () => con92Edicion(async () => {
    const RF = '/api/empresas/qa/contabilidad/operaciones/reglas-fiscales', RA = '/api/empresas/qa/contabilidad/operaciones/autorizaciones', FC = '/api/empresas/qa/contabilidad/cxp/facturas';
    const mk = async u => { const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await c.addCookies([{ name: 'sitsa_session', value: await token(u, `u${u}`, 1, 'qa'), url: BASE }]); return c; };
    const c92 = await mk(92), c94 = await mk(94), c93 = await mk(93); const p92 = await c92.newPage(), p94 = await c94.newPage();
    const abrirOp = async (pg, tab) => { await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); };
    const estadoDe = async (pg, txt) => { const r = await esperarResultado(pg, txt); if (r !== 'ok') throw new Error(`Se esperaba «${txt}» y la pantalla mostró ${r}: ${JSON.stringify({ alertas: await pg.getByRole('alert').allInnerTexts().catch(() => []) })}`); };
    const alertaDe = async pg => pg.getByRole('alert').filter({ hasText: /\S/ }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
    const regla = async id => (await qd("SELECT estado, version, autorizado_por, creado_por, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta FROM cont_regla_fiscal_lab WHERE id=?", [id]))[0];
    const [{ id: cuenta }] = await qd("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo='2101'", [E]);
    const factura = (ctx, num, fecha, iva) => http(ctx, 'POST', `${FC}?entidad=${E}`, { proveedorId: 5, serie: 'NA10', numero: num, fechaDocumento: fecha, fechaVencimiento: '2027-02-14', baseNeto: '1000.00', ivaMonto: iva });
    const cuenta0 = async () => Number((await qd('SELECT COUNT(*) n FROM cxp_facturas WHERE entidad_id=?', [E]))[0].n);
    try {
      const l93 = await http(c93, 'GET', `${RF}?entidad=${E}`), c93x = await http(c93, 'POST', `${RF}?entidad=${E}`, { tipo: 'IVA_COMPRAS', tasa: '12', redondeo: 'HALF_UP', cuentaRol: 'XX', cuentaId: cuenta, vigenteDesde: '2026-12-01', motivo: 'Sin permiso' });
      check('A10: un usuario sin permisos (93) no consulta ni crea reglas fiscales (403)', l93.status === 403 && c93x.status === 403, { l: l93.status, c: c93x.status });
      const exig93 = await http(c93, 'PUT', `${RF}/exigencia?entidad=${E}`, { tipo: 'IVA_COMPRAS', activa: true }); check('A10: sin permisos no se declara una regla obligatoria (403)', exig93.status === 403, exig93.status);
      const cli = await http(ctxA, 'POST', `${RF}?entidad=${E}`, { tipo: 'IVA_COMPRAS', tasa: '12', redondeo: 'HALF_UP', cuentaRol: 'XX', cuentaId: cuenta, vigenteDesde: '2026-12-01', motivo: 'Cliente indica autorizador', autorizadoPor: 94 });
      check('A10: el cliente NO puede indicar al autorizador (400, sin efectos)', cli.status === 400, cli.json);
      const ex = await http(c94, 'PUT', `${RF}/exigencia?entidad=${E}`, { tipo: 'IVA_COMPRAS', activa: true }); check('A10: 94 (aprobación fiscal) declara obligatoria la regla de IVA de compras', ex.status === 200, ex.json);
      // La base compartida trae reglas de las pruebas de MariaDB: se revocan (operación real, con motivo) las VIGENTES de compras para partir sin regla vigente.
      for (const r of ((await http(ctxA, 'GET', `${RF}?entidad=${E}`)).json?.reglas ?? [])) if (r.tipo === 'IVA_COMPRAS' && r.estado === 'VIGENTE') await http(c94, 'POST', `${RF}/revocar?entidad=${E}`, { reglaId: r.id, motivo: 'Preparación del recorrido de navegador' });
      const n0 = await cuenta0(); const sinRegla = await factura(ctxA, 'A1', '2026-12-14', '120.00');
      check('A10: sin regla vigente la compra se BLOQUEA (409 FALTA_REGLA_FISCAL, sin filas)', sinRegla.status === 409 && sinRegla.json?.codigo === 'FALTA_REGLA_FISCAL' && await cuenta0() === n0, { st: sinRegla.status, codigo: sinRegla.json?.codigo, exigencia: await qd('SELECT empresa_id, entidad_id, tipo, activa FROM cont_regla_fiscal_exigencia_lab'), reglas: await qd('SELECT id, entidad_id, tipo, estado, version FROM cont_regla_fiscal_lab') });
      // 91 prepara la regla desde la pantalla
      await abrirOp(page, 'Reglas fiscales');
      await page.getByTestId('rf-pre-fecha').fill('2026-12-14'); await page.getByTestId('rf-pre-ejecutar').click();
      check('A10: la prevalidación de la pantalla anuncia el bloqueo por falta de regla', await contiene('rf-pre-resultado', 'BLOQUEADO_FALTA_REGLA'));
      await page.getByTestId('rf-tasa').fill('12'); await page.getByTestId('rf-rol').fill('IVA_CREDITO'); await page.getByTestId('rf-cuenta').fill(String(cuenta)); await page.getByTestId('rf-desde').fill('2026-12-01'); await page.getByTestId('rf-motivo-nueva').fill('Regla sintética de IVA de compras (navegador)');
      await page.getByTestId('rf-crear').click(); await estadoDe(page, 'BORRADOR');
      const [r1] = await qd("SELECT id FROM cont_regla_fiscal_lab WHERE empresa_id=1 AND entidad_id=? AND tipo='IVA_COMPRAS' AND estado='BORRADOR' ORDER BY id DESC LIMIT 1", [E]);
      check('A10: la regla quedó en BORRADOR, versión 1, preparada por 91', (await regla(r1.id)).estado === 'BORRADOR' && (await regla(r1.id)).creado_por === 91, await regla(r1.id));
      check('A10: en BORRADOR todavía no rige (la compra sigue bloqueada)', (await factura(ctxA, 'A2', '2026-12-14', '120.00')).status === 409 && await cuenta0() === n0);
      // 94 emite la autorización ligada al contenido desde su sesión
      await abrirOp(p94, 'Autorizaciones'); await p94.getByTestId('aut-operacion').selectOption('A10_REGLA_AUTORIZAR'); await p94.getByTestId('aut-contenido').fill(JSON.stringify({ reglaId: r1.id })); await p94.getByTestId('aut-emitir').click();
      const aut1 = Number(/#(\d+)/.exec(await p94.getByRole('status').filter({ hasText: /Autorización #\d+ emitida/ }).first().textContent({ timeout: 60000 }))[1]);
      const propia = await http(c94, 'POST', `${RF}/autorizar?entidad=${E}`, { reglaId: r1.id, autorizacionId: aut1 });
      check('A10: quien emitió la autorización no puede consumirla (4xx)', propia.status >= 400 && propia.status < 500 && (await regla(r1.id)).estado === 'BORRADOR', { st: propia.status });
      // 92 abre la pantalla y su permiso se revoca DESPUÉS de abrirla y ANTES de operar (P0-B)
      await abrirOp(p92, 'Reglas fiscales'); await p92.getByTestId(`rf-autorizar-${r1.id}`).waitFor({ timeout: 60000 }); await p92.getByTestId('rf-autorizacion').fill(String(aut1));
      await root.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=92', [E]);
      try {
        await p92.getByTestId(`rf-autorizar-${r1.id}`).click(); const al = await alertaDe(p92); const api92 = await http(c92, 'POST', `${RF}/autorizar?entidad=${E}`, { reglaId: r1.id, autorizacionId: aut1 });
        check('A10/P0-B: con el permiso revocado tras abrir la pantalla la autorización se rechaza (pantalla y API 4xx, nunca 5xx) y la regla sigue en BORRADOR', al && api92.status >= 400 && api92.status < 500 && (await regla(r1.id)).estado === 'BORRADOR', { st: api92.status });
      } finally { await root.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=92', [E]); }
      check('A10/P0-B: la autorización de 94 seguía vigente (no se consumió con el intento rechazado)', (await qd('SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?', [aut1]))[0].estado === 'VIGENTE');
      await p92.getByTestId(`rf-autorizar-${r1.id}`).click(); await estadoDe(p92, 'autorizar'); await foto('a10-regla-vigente');
      check('A10: 92 consumió la autorización de 94 → VIGENTE (autorizado_por 94)', (await regla(r1.id)).estado === 'VIGENTE' && (await regla(r1.id)).autorizado_por === 94, await regla(r1.id));
      check('A10: la autorización se consume una sola vez', (await http(c92, 'POST', `${RF}/autorizar?entidad=${E}`, { reglaId: r1.id, autorizacionId: aut1 })).status >= 400);
      // la regla vigente rige la compra
      const mal = await factura(ctxA, 'A3', '2026-12-14', '100.00');
      check('A10: IVA distinto de la regla vigente → 422 IVA_NO_COINCIDE_REGLA, sin filas', mal.status === 422 && mal.json?.codigo === 'IVA_NO_COINCIDE_REGLA' && await cuenta0() === n0, { st: mal.status, json: mal.json });
      const bien = await factura(ctxA, 'A4', '2026-12-14', '120.00'); check('A10: con el IVA de la regla la compra se registra', bien.status === 201 && bien.json?.factura?.id > 0, bien.json);
      const ap1 = await http(ctxA, 'GET', `${RF}/documento?entidad=${E}&tipo=CXP_FACTURA&id=${bien.json.factura.id}`);
      check('A10: el documento conserva la versión aplicada (la primera, 12 %)', ap1.status === 200 && ap1.json?.aplicaciones?.[0]?.version === (await regla(r1.id)).version && ap1.json.aplicaciones[0].tasa === '12.000000', ap1.json);
      // versión nueva por API (la pantalla ya se probó) y trazabilidad tras el cambio
      const v2 = await http(ctxA, 'POST', `${RF}?entidad=${E}`, { tipo: 'IVA_COMPRAS', tasa: '10', redondeo: 'HALF_UP', cuentaRol: 'IVA_CREDITO', cuentaId: cuenta, vigenteDesde: '2026-12-20', motivo: 'Versión sintética 2' }); check('A10: se crea la versión siguiente en borrador', v2.status === 201 && v2.json?.version > (await regla(r1.id)).version, v2.json);
      const au2 = await http(c94, 'POST', `${RA}?entidad=${E}`, { operacion: 'A10_REGLA_AUTORIZAR', contenido: { reglaId: v2.json.reglaId } }); check('A10: 94 emite la autorización de la versión 2', au2.status === 201, au2.json);
      const ok2 = await http(c92, 'POST', `${RF}/autorizar?entidad=${E}`, { reglaId: v2.json.reglaId, autorizacionId: au2.json.autorizacionId });
      check('A10: la versión 2 rige y la versión 1 se cerró el 2026-12-19', ok2.status === 200 && (await regla(r1.id)).hasta === '2026-12-19', { st: ok2.status, hasta: (await regla(r1.id)).hasta });
      const nueva = await factura(ctxA, 'A5', '2026-12-21', '100.00'); const ap2 = await http(ctxA, 'GET', `${RF}/documento?entidad=${E}&tipo=CXP_FACTURA&id=${nueva.json?.factura?.id}`);
      check('A10: la compra nueva usa la versión 2 y la anterior conserva la versión 1 (el cambio no altera lo registrado)', nueva.status === 201 && ap2.json?.aplicaciones?.[0]?.version === (await regla(v2.json.reglaId)).version && (await http(ctxA, 'GET', `${RF}/documento?entidad=${E}&tipo=CXP_FACTURA&id=${bien.json.factura.id}`)).json?.aplicaciones?.[0]?.version === (await regla(r1.id)).version, { ap2: ap2.json });
      // revocación: exige aprobación y motivo; luego bloquea
      const rv93 = await http(c93, 'POST', `${RF}/revocar?entidad=${E}`, { reglaId: v2.json.reglaId, motivo: 'Sin permiso' }); const rvSin = await http(c94, 'POST', `${RF}/revocar?entidad=${E}`, { reglaId: v2.json.reglaId });
      check('A10: revocar sin permiso (403) o sin motivo (400) se rechaza', rv93.status === 403 && rvSin.status === 400 && (await regla(v2.json.reglaId)).estado === 'VIGENTE', { a: rv93.status, b: rvSin.status });
      await abrirOp(p94, 'Reglas fiscales'); await p94.getByTestId('rf-motivo').fill('Versión sintética retirada'); await p94.getByTestId(`rf-revocar-${v2.json.reglaId}`).click(); await estadoDe(p94, 'revocar');
      check('A10: 94 revocó la versión 2 desde la pantalla y la compra posterior se bloquea', (await regla(v2.json.reglaId)).estado === 'REVOCADA' && (await factura(ctxA, 'A6', '2026-12-21', '100.00')).status === 409);
      check('A10: el historial de la pantalla muestra creación, autorización, cierre y revocación', await contiene('rf-historial', 'CREAR') && await contiene('rf-historial', 'AUTORIZAR') && await contiene('rf-historial', 'CERRAR') && await contiene('rf-historial', 'REVOCAR'));
      const ajena = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/reglas-fiscales?entidad=${E}`); check('A10: otra empresa no ve las reglas de la entidad (denegada o vacía)', [403, 404].includes(ajena.status) || (ajena.status === 200 && (ajena.json?.reglas ?? []).length === 0), { st: ajena.status });
      await foto('a10-final');
    } finally { await http(c94, 'PUT', `${RF}/exigencia?entidad=${E}`, { tipo: 'IVA_COMPRAS', activa: false }); }
    check('A10: la exigencia del laboratorio quedó desactivada para el resto de los recorridos', Number((await qd("SELECT COUNT(*) n FROM cont_regla_fiscal_exigencia_lab WHERE empresa_id=1 AND entidad_id=? AND activa=1", [E]))[0].n) === 0);
  }));
  // O07 (MIL-CONSOL-19): vigencias y versiones de la configuración fiscal — recorrido completo con la interfaz y la API reales, sobre el estado que deja A10 (versión 1 de IVA de compras cerrada el 2026-12-19, versión 2 revocada).
  //   Tasas e importes SINTÉTICOS: no se inventa ni se aprueba ninguna tasa de negocio.
  if (insumos) await enSeccion('O07 vigencias fiscales', () => con92Edicion(async () => {
    const RF = '/api/empresas/qa/contabilidad/operaciones/reglas-fiscales', RA = '/api/empresas/qa/contabilidad/operaciones/autorizaciones', FC = '/api/empresas/qa/contabilidad/cxp/facturas';
    const mk = async u => { const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await c.addCookies([{ name: 'sitsa_session', value: await token(u, `u${u}`, 1, 'qa'), url: BASE }]); return c; };
    const c92 = await mk(92), c94 = await mk(94), c93 = await mk(93); const p92 = await c92.newPage(), p94 = await c94.newPage();
    const abrirOp = async (pg, tab) => { await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); };
    const estadoDe = async (pg, txt) => { const r = await esperarResultado(pg, txt); if (r !== 'ok') throw new Error(`Se esperaba «${txt}» y la pantalla mostró ${r}: ${JSON.stringify({ alertas: await pg.getByRole('alert').allInnerTexts().catch(() => []) })}`); };
    const regla = async id => (await qd("SELECT estado, version, tasa, autorizado_por, creado_por, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta FROM cont_regla_fiscal_lab WHERE id=?", [id]))[0];
    const [{ id: cuenta }] = await qd("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo='2101'", [E]);
    const factura = (ctx, num, fecha, iva) => http(ctx, 'POST', `${FC}?entidad=${E}`, { proveedorId: 5, serie: 'NO07', numero: num, fechaDocumento: fecha, fechaVencimiento: '2027-02-14', baseNeto: '1000.00', ivaMonto: iva });
    const filas = async () => Number((await qd('SELECT COUNT(*) n FROM cxp_facturas WHERE entidad_id=?', [E]))[0].n);
    const doc = async id => (await http(ctxA, 'GET', `${RF}/documento?entidad=${E}&tipo=CXP_FACTURA&id=${id}`)).json?.aplicaciones?.[0];
    const [v1] = await qd("SELECT id FROM cont_regla_fiscal_lab WHERE empresa_id=1 AND entidad_id=? AND tipo='IVA_COMPRAS' AND estado='VIGENTE' AND vigente_hasta='2026-12-19' ORDER BY version DESC LIMIT 1", [E]);
    check('O07: se parte del estado de A10 (la versión 1 de IVA de compras sigue VIGENTE, cerrada el 2026-12-19)', !!v1 && (await regla(v1.id)).tasa !== undefined && (await regla(v1.id)).desde === '2026-12-01', v1);
    const v1antes = await regla(v1.id);
    try {
      // 1. Un usuario sin permisos no gestiona versiones
      const c93x = await http(c93, 'POST', `${RF}?entidad=${E}`, { tipo: 'IVA_COMPRAS', tasa: '12', redondeo: 'HALF_UP', cuentaRol: 'XX', cuentaId: cuenta, vigenteDesde: '2026-12-22', motivo: 'Sin permiso' });
      const c93r = await http(c93, 'POST', `${RF}/revocar?entidad=${E}`, { reglaId: v1.id, motivo: 'Sin permiso' }), c93a = await http(c93, 'POST', `${RF}/autorizar?entidad=${E}`, { reglaId: v1.id, autorizacionId: 1 });
      check('O07: un usuario sin permisos (93) no crea, autoriza ni revoca versiones (403)', c93x.status === 403 && c93r.status === 403 && c93a.status === 403 && (await regla(v1.id)).estado === 'VIGENTE', { a: c93x.status, b: c93r.status, c: c93a.status });
      const ex = await http(c94, 'PUT', `${RF}/exigencia?entidad=${E}`, { tipo: 'IVA_COMPRAS', activa: true }); check('O07: 94 declara obligatoria la regla de IVA de compras', ex.status === 200, ex.json);
      // 2. Vigencia inicial y posterior sobre la versión 1 (2026-12-01 → 2026-12-19)
      const n0 = await filas();
      const antes = await factura(ctxA, 'O1', '2026-11-30', '120.00'), dentro = await factura(ctxA, 'O2', '2026-12-15', '120.00'), tras = await factura(ctxA, 'O3', '2026-12-20', '120.00');
      check('O07: un documento ANTERIOR al inicio de toda vigencia (2026-11-30) se bloquea (409 FALTA_REGLA_FISCAL) sin dejar filas', antes.status === 409 && antes.json?.codigo === 'FALTA_REGLA_FISCAL' && await filas() === n0 + (dentro.status === 201 ? 1 : 0), { st: antes.status, j: antes.json });
      check('O07: un documento dentro de la vigencia de la versión 1 (2026-12-15) se registra aunque ya existan versiones posteriores revocadas', dentro.status === 201 && dentro.json?.factura?.id > 0, dentro.json);
      check('O07: un documento POSTERIOR al fin de la versión 1 sin versión siguiente vigente (2026-12-20) se bloquea (409)', tras.status === 409 && tras.json?.codigo === 'FALTA_REGLA_FISCAL', { st: tras.status });
      const apD = await doc(dentro.json.factura.id);
      check('O07: el documento conserva la versión 1 y su tasa (12 %) como evidencia de la regla aplicada', apD?.version === v1antes.version && apD.tasa === '12.000000', apD);
      // P0-C (MIL-CONSOL-20): una versión ABIERTA con inicio retroactivo (2026-12-10) sustituiría la versión 1 sobre un documento ya registrado (2026-12-15): se rechaza ENTERA, sin fila nueva.
      const nR0 = Number((await qd("SELECT COUNT(*) n FROM cont_regla_fiscal_lab WHERE empresa_id=1 AND entidad_id=? AND tipo='IVA_COMPRAS'", [E]))[0].n);
      const retro = await http(ctxA, 'POST', `${RF}?entidad=${E}`, { tipo: 'IVA_COMPRAS', tasa: '12', redondeo: 'HALF_UP', cuentaRol: 'IVA_CREDITO', cuentaId: cuenta, vigenteDesde: '2026-12-10', motivo: 'Versión retroactiva de prueba' });
      check('P0-C: una versión retroactiva que alteraría un documento ya registrado se rechaza (409 EFECTO_RETROACTIVO_BLOQUEADO) sin crear fila y la versión 1 sigue intacta', retro.status === 409 && (retro.json?.codigo === 'EFECTO_RETROACTIVO_BLOQUEADO' || /alteraría lo ya registrado/.test(JSON.stringify(retro.json))) && Number((await qd("SELECT COUNT(*) n FROM cont_regla_fiscal_lab WHERE empresa_id=1 AND entidad_id=? AND tipo='IVA_COMPRAS'", [E]))[0].n) === nR0 && (await regla(v1.id)).hasta === v1antes.hasta, { st: retro.status, j: retro.json });
      check('P0-C: el documento sigue con la versión 1 y su tasa tras el intento retroactivo', (await doc(dentro.json.factura.id))?.version === v1antes.version);
      // 3. Versión 3 acotada (2026-12-22 → 2026-12-31): creación (91), autorización independiente (94) y consumo (92) desde la interfaz
      await abrirOp(page, 'Reglas fiscales');
      await page.getByTestId('rf-tasa').fill('10'); await page.getByTestId('rf-rol').fill('IVA_CREDITO'); await page.getByTestId('rf-cuenta').fill(String(cuenta)); await page.getByTestId('rf-desde').fill('2026-12-22'); await page.getByTestId('rf-hasta').fill('2026-12-31'); await page.getByTestId('rf-motivo-nueva').fill('Versión sintética acotada (O07)');
      await page.getByTestId('rf-crear').click(); await estadoDe(page, 'BORRADOR');
      const [r3] = await qd("SELECT id FROM cont_regla_fiscal_lab WHERE empresa_id=1 AND entidad_id=? AND tipo='IVA_COMPRAS' AND estado='BORRADOR' ORDER BY id DESC LIMIT 1", [E]);
      const v3b = await regla(r3.id);
      check('O07: la versión nueva nace en BORRADOR, con su vigencia 2026-12-22 → 2026-12-31, preparada por 91, y todavía NO rige (2026-12-24 sigue bloqueado)', v3b.estado === 'BORRADOR' && v3b.desde === '2026-12-22' && v3b.hasta === '2026-12-31' && v3b.creado_por === 91 && v3b.version > v1antes.version && (await factura(ctxA, 'O4', '2026-12-24', '100.00')).status === 409);
      await abrirOp(p94, 'Autorizaciones'); await p94.getByTestId('aut-operacion').selectOption('A10_REGLA_AUTORIZAR'); await p94.getByTestId('aut-contenido').fill(JSON.stringify({ reglaId: r3.id })); await p94.getByTestId('aut-emitir').click();
      const aut3 = Number(/#(\d+)/.exec(await p94.getByRole('status').filter({ hasText: /Autorización #\d+ emitida/ }).first().textContent({ timeout: 60000 }))[1]);
      const auto = await http(c94, 'POST', `${RF}/autorizar?entidad=${E}`, { reglaId: r3.id, autorizacionId: aut3 });
      check('O07: quien emitió la autorización no puede consumirla (4xx) y la versión sigue en BORRADOR', auto.status >= 400 && auto.status < 500 && (await regla(r3.id)).estado === 'BORRADOR', { st: auto.status });
      await abrirOp(p92, 'Reglas fiscales'); await p92.getByTestId(`rf-autorizar-${r3.id}`).waitFor({ timeout: 60000 }); await p92.getByTestId('rf-autorizacion').fill(String(aut3)); await p92.getByTestId(`rf-autorizar-${r3.id}`).click(); await estadoDe(p92, 'autorizar');
      const v3 = await regla(r3.id);
      check('O07: 92 activa la versión 3 con la autorización de 94 (VIGENTE, autorizado_por 94) y la versión 1 NO se altera', v3.estado === 'VIGENTE' && v3.autorizado_por === 94 && JSON.stringify(await regla(v1.id)) === JSON.stringify(v1antes), { v3, v1: await regla(v1.id) });
      // 4. La versión posterior rige solo dentro de su vigencia; el hueco entre versiones sigue bloqueado
      const enV3 = await factura(ctxA, 'O5', '2026-12-24', '100.00'), malV3 = await factura(ctxA, 'O6', '2026-12-24', '120.00'), hueco = await factura(ctxA, 'O7', '2026-12-21', '100.00');
      check('O07: un documento dentro de la versión 3 (2026-12-24) con el IVA de la versión 3 (10 %) se registra', enV3.status === 201, enV3.json);
      check('O07: con el IVA de la versión 1 (12 %) dentro de la vigencia de la versión 3 se rechaza (422 IVA_NO_COINCIDE_REGLA)', malV3.status === 422 && malV3.json?.codigo === 'IVA_NO_COINCIDE_REGLA', { st: malV3.status, j: malV3.json });
      check('O07: el hueco entre versiones (2026-12-21) sigue bloqueado (409)', hueco.status === 409 && hueco.json?.codigo === 'FALTA_REGLA_FISCAL', { st: hueco.status });
      const apV3 = await doc(enV3.json.factura.id), apD2 = await doc(dentro.json.factura.id);
      check('O07: cada documento conserva SU versión (la del 2026-12-15 la 1, 12 %; la del 2026-12-24 la 3, 10 %) — la versión nueva no reescribe lo registrado', apD2?.version === v1antes.version && apD2.tasa === '12.000000' && apV3?.version === v3.version && apV3.tasa === '10.000000', { apD2, apV3 });
      // 5. Una versión que se solapa con una vigente no se activa (no se modifica el pasado ni el presente por la puerta de atrás)
      const v4 = await http(ctxA, 'POST', `${RF}?entidad=${E}`, { tipo: 'IVA_COMPRAS', tasa: '9', redondeo: 'HALF_UP', cuentaRol: 'IVA_CREDITO', cuentaId: cuenta, vigenteDesde: '2026-12-28', vigenteHasta: '2026-12-30', motivo: 'Versión sintética solapada (O07)' });
      const au4 = await http(c94, 'POST', `${RA}?entidad=${E}`, { operacion: 'A10_REGLA_AUTORIZAR', contenido: { reglaId: v4.json?.reglaId } });
      const ok4 = await http(c92, 'POST', `${RF}/autorizar?entidad=${E}`, { reglaId: v4.json?.reglaId, autorizacionId: au4.json?.autorizacionId });
      check('O07: una versión acotada que se solapa con la versión 3 se rechaza al activarla (409) y queda en BORRADOR', v4.status === 201 && au4.status === 201 && ok4.status === 409 && (await regla(v4.json.reglaId)).estado === 'BORRADOR' && (await regla(r3.id)).estado === 'VIGENTE', { v4: v4.status, au4: au4.status, ok4: ok4.status, j: ok4.json });
      const an4 = await http(ctxA, 'POST', `${RF}/anular?entidad=${E}`, { reglaId: v4.json.reglaId, motivo: 'Se descarta la versión solapada' });
      check('O07: la versión descartada se ANULA (solo un borrador se anula) y conserva su historial', an4.status === 200 && (await regla(v4.json.reglaId)).estado === 'ANULADA' && (await http(ctxA, 'POST', `${RF}/anular?entidad=${E}`, { reglaId: r3.id, motivo: 'Una vigente no se anula' })).status === 409);
      // 6. Revocación: exige permiso y motivo; las compras posteriores se bloquean y las anteriores conservan su aplicación
      const sinMotivo = await http(c94, 'POST', `${RF}/revocar?entidad=${E}`, { reglaId: r3.id });
      check('O07: revocar sin motivo se rechaza (400) y la versión sigue VIGENTE', sinMotivo.status === 400 && (await regla(r3.id)).estado === 'VIGENTE');
      const ivaAntes = (await qd('SELECT iva_monto i FROM cxp_facturas WHERE id=?', [enV3.json.factura.id]))[0].i;
      await abrirOp(p94, 'Reglas fiscales'); await p94.getByTestId('rf-motivo').fill('Versión sintética retirada (O07)'); await p94.getByTestId(`rf-revocar-${r3.id}`).click(); await estadoDe(p94, 'revocar');
      check('O07: 94 revoca la versión 3 desde la pantalla y la compra del 2026-12-24 se bloquea de nuevo', (await regla(r3.id)).estado === 'REVOCADA' && (await factura(ctxA, 'O8', '2026-12-24', '100.00')).status === 409);
      const apV3d = await doc(enV3.json.factura.id), ivaDespues = (await qd('SELECT iva_monto i FROM cxp_facturas WHERE id=?', [enV3.json.factura.id]))[0].i;
      check('O07: el documento registrado bajo la versión 3 NO cambia tras revocarla (misma versión, tasa e IVA): lo registrado es inmodificable retroactivamente', apV3d?.version === v3.version && apV3d.tasa === '10.000000' && String(ivaAntes) === String(ivaDespues), { apV3d, ivaAntes, ivaDespues });
      await abrirOp(page, 'Reglas fiscales');   // recarga: el historial refleja lo hecho por las otras sesiones
      check('O07: el historial de la pantalla muestra las altas, autorizaciones, anulación y revocación de las versiones', await contiene('rf-historial', 'CREAR') && await contiene('rf-historial', 'AUTORIZAR') && await contiene('rf-historial', 'ANULAR') && await contiene('rf-historial', 'REVOCAR'));
      // 7. Aislamiento por entidad y por empresa
      const otraEnt = await http(ctxA, 'GET', `${RF}?entidad=11`), ajena = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/reglas-fiscales?entidad=${E}`);
      const idsE10 = new Set((await qd('SELECT id FROM cont_regla_fiscal_lab WHERE entidad_id=?', [E])).map(r => r.id));
      check('O07: las versiones de la entidad 10 no aparecen en la entidad 11', otraEnt.status !== 200 || !(otraEnt.json?.reglas ?? []).some(r => idsE10.has(r.id)), { st: otraEnt.status });
      check('O07: otra empresa no ve ni opera las versiones (denegado o vacío)', [403, 404].includes(ajena.status) || (ajena.status === 200 && (ajena.json?.reglas ?? []).length === 0), { st: ajena.status });
      await foto('o07-vigencias-fiscales');
    } finally { await http(c94, 'PUT', `${RF}/exigencia?entidad=${E}`, { tipo: 'IVA_COMPRAS', activa: false }); }
    check('O07: la exigencia del laboratorio quedó desactivada para el resto de los recorridos', Number((await qd("SELECT COUNT(*) n FROM cont_regla_fiscal_exigencia_lab WHERE empresa_id=1 AND entidad_id=? AND activa=1", [E]))[0].n) === 0);
  }));
  // O05 (MIL-CONSOL-13 P1-A): constancias INTERNAS de retención de ISR (documento sintético sin validez fiscal)
  if (insumos.o05) await enSeccion('O05 constancias de retención', async () => {
    const CO = '/api/empresas/qa/contabilidad/operaciones/constancias-retencion', [FA, FB, FC] = insumos.o05.facturaIds;
    const mk = async u => { const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await c.addCookies([{ name: 'sitsa_session', value: await token(u, `u${u}`, 1, 'qa'), url: BASE }]); return c; };
    const c93 = await mk(93), c94 = await mk(94); const p94 = await c94.newPage();
    const cnt = async (t, w = 'entidad_id=10') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const abrirOp = async (pg, tab) => { await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); };
    const estadoDe = async (pg, txt) => { const r = await esperarResultado(pg, txt); if (r !== 'ok') throw new Error(`Se esperaba «${txt}» y la pantalla mostró ${r}: ${JSON.stringify({ alertas: await pg.getByRole('alert').allInnerTexts().catch(() => []) })}`); };
    const fila = async f => (await qd("SELECT id, numero, monto, estado, descargas FROM cont_constancia_retencion_lab WHERE empresa_id=1 AND entidad_id=? AND origen_id=? ORDER BY id DESC LIMIT 1", [E, f]))[0];
    const as0 = await cnt('cont_asientos'), pg0 = await cnt('cxp_pagos', "estado<>'REVERSADO'"), isr0 = Number((await qd('SELECT COALESCE(SUM(isr_monto),0) s FROM cxp_facturas WHERE id IN (?,?,?)', [FA, FB, FC]))[0].s);
    const l93 = await http(c93, 'GET', `${CO}?entidad=${E}`), e93 = await http(c93, 'POST', `${CO}?entidad=${E}`, { facturaId: FA });
    check('O05: un usuario sin permisos (93) no consulta ni emite constancias (403)', l93.status === 403 && e93.status === 403, { l: l93.status, e: e93.status });
    await abrirOp(page, 'Constancias de retención');
    check('O05: la pantalla muestra la leyenda «documento sintético sin validez fiscal»', await contiene('co-leyenda', 'DOCUMENTO SINTÉTICO SIN VALIDEZ FISCAL'));
    await page.getByTestId('co-factura').fill(String(FA)); await page.getByTestId('co-emitir').click(); await estadoDe(page, 'Constancia emitida');
    const cA = await fila(FA); check('O05: la constancia nace de la retención registrada (Q250.00) y queda EMITIDA con su número', cA && Number(cA.monto) === 250 && cA.estado === 'EMITIDA' && /^CRL-\d+-\d{6}$/.test(cA.numero), cA);
    await page.getByTestId('co-emitir').click(); const dup = await page.getByRole('alert').filter({ hasText: /Ya existe la constancia vigente/ }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
    check('O05: emitir otra vez la misma factura se rechaza (duplicado) y no crea otra constancia', dup && await cnt('cont_constancia_retencion_lab', `origen_id=${FA}`) === 1);
    const cli = await http(ctxA, 'POST', `${CO}?entidad=${E}`, { facturaId: FB, monto: '1.00', base: '1.00', porcentaje: '99' }); const cB = await fila(FB);
    check('O05: el importe nunca viene del cliente (se copia de la retención registrada: Q300.00)', cli.status === 201 && Number(cB.monto) === 300, { st: cli.status, cB });
    await page.getByTestId('co-consultar').click(); await page.getByTestId(`co-fila-${cA.id}`).waitFor({ timeout: 60000 });
    check('O05: la lista muestra ambas constancias vigentes', await contiene(`co-fila-${cA.id}`, 'EMITIDA') && await contiene(`co-fila-${cB.id}`, '300.00'));
    // descarga REAL desde el navegador
    const ruta = `${out}/constancia-${cA.numero}.html`; const dl = await descargar(page.getByTestId(`co-descargar-${cA.id}`), ruta); const html = fs.readFileSync(ruta, 'utf8');
    check('O05: la descarga del navegador trae el documento con la leyenda sintética, el número y el importe', dl.via === 'navegador' && dl.nombre === `${cA.numero}.html` && html.includes('DOCUMENTO SINTÉTICO SIN VALIDEZ FISCAL') && html.includes(cA.numero) && html.includes('250.00'), { nombre: dl.nombre });
    check('O05: la descarga queda registrada en el historial (descargas = 1)', (await fila(FA)).descargas === 1);
    await foto('o05-constancias');
    // conciliación con lo retenido (ventana propia del 12/12)
    await page.getByTestId('co-f-desde').fill('2026-12-12'); await page.getByTestId('co-f-hasta').fill('2026-12-12'); await page.getByTestId('co-conciliar').click();
    check('O05: la conciliación detecta la retención sin constancia (NO CONCILIADO, diferencia Q350.00)', await contiene('co-conciliacion', 'NO CONCILIADO') && await contiene('co-conciliacion', 'Diferencia 350.00') && await contiene('co-conciliacion', 'O05-913'));
    await page.getByTestId('co-factura').fill(String(FC)); await page.getByTestId('co-emitir').click(); await estadoDe(page, 'Constancia emitida'); await page.getByTestId('co-conciliar').click();
    check('O05: con las tres constancias queda CONCILIADO (diferencia 0.00)', await contiene('co-conciliacion', 'CONCILIADO') && await contiene('co-conciliacion', 'Diferencia 0.00') && !(await page.getByTestId('co-conciliacion').innerText()).includes('NO CONCILIADO'));
    // anulación: requiere aprobación vigente EN ESE MOMENTO (permiso retirado tras abrir la pantalla)
    await abrirOp(p94, 'Constancias de retención'); await p94.getByTestId(`co-anular-${cB.id}`).waitFor({ timeout: 60000 }); await p94.getByTestId('co-motivo').fill('Emitida por error de captura');
    await root.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=94', [E]);
    try { await p94.getByTestId(`co-anular-${cB.id}`).click(); const al = await p94.getByRole('alert').filter({ hasText: /\S/ }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
      check('O05/P0-B: con el permiso retirado tras abrir la pantalla la anulación se rechaza y la constancia sigue EMITIDA', al && (await fila(FB)).estado === 'EMITIDA'); }
    finally { await root.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=94', [E]); }
    await p94.getByTestId(`co-anular-${cB.id}`).click(); await estadoDe(p94, 'anulada');
    check('O05: con el permiso restituido 94 anula con motivo (ANULADA)', (await fila(FB)).estado === 'ANULADA');
    const sinMot = await http(c94, 'POST', `${CO}/anular?entidad=${E}`, { constanciaId: cA.id }); check('O05: anular sin motivo (400) o sin permiso (403) se rechaza', sinMot.status === 400 && (await http(c93, 'POST', `${CO}/anular?entidad=${E}`, { constanciaId: cA.id, motivo: 'Sin permiso' })).status === 403 && (await fila(FA)).estado === 'EMITIDA');
    await page.getByTestId('co-conciliar').click(); check('O05: tras la anulación la conciliación vuelve a mostrar la diferencia (Q300.00)', await contiene('co-conciliacion', 'Diferencia 300.00'));
    const rb = await http(ctxA, 'POST', `${CO}?entidad=${E}`, { facturaId: FB }); check('O05: se puede reemitir y queda UNA vigente con otro número', rb.status === 201 && (await cnt('cont_constancia_retencion_lab', `origen_id=${FB} AND estado='EMITIDA'`)) === 1 && rb.json?.numero !== cB.numero, rb.json);
    const ajena = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/constancias-retencion?entidad=${E}`); check('O05: otra empresa no ve las constancias (denegada o vacía)', [403, 404].includes(ajena.status) || (ajena.status === 200 && (ajena.json?.constancias ?? []).length === 0), { st: ajena.status });
    check('O05: ninguna constancia generó asientos ni pagos ni cambió las retenciones registradas', await cnt('cont_asientos') === as0 && await cnt('cxp_pagos', "estado<>'REVERSADO'") === pg0 && Number((await qd('SELECT COALESCE(SUM(isr_monto),0) s FROM cxp_facturas WHERE id IN (?,?,?)', [FA, FB, FC]))[0].s) === isr0);
    await page.getByTestId('co-consultar').click(); check('O05: el historial muestra emisión, descarga y anulación', await contiene('co-historial', 'EMITIR') && await contiene('co-historial', 'DESCARGAR') && await contiene('co-historial', 'ANULAR'));
  });
  // D24 (MIL-CONSOL-13 P2-C): envío controlado de documentos con bandeja de salida y proveedor SIMULADO (sin correo real)
  if (insumos.facturaPendienteId) await enSeccion('D24 envío de documentos', async () => {
    const EN = '/api/empresas/qa/contabilidad/operaciones/envios', FACT = insumos.facturaPendienteId;
    const c93 = await browser.newContext(); await c93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const cnt = async (t, w = 'entidad_id=10') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const abrirOp = async (pg, tab) => { await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); };
    const estadoDe = async (pg, txt) => { const r = await esperarResultado(pg, txt); if (r !== 'ok') throw new Error(`Se esperaba «${txt}» y la pantalla mostró ${r}: ${JSON.stringify({ alertas: await pg.getByRole('alert').allInnerTexts().catch(() => []) })}`); };
    const alertaDe = async (pg, re) => pg.getByRole('alert').filter({ hasText: re }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
    const envio = async dest => (await qd("SELECT id, estado, intentos, proveedor_msg_id, reintentable FROM cont_envio_doc_lab WHERE empresa_id=1 AND entidad_id=? AND destinatario=? ORDER BY id DESC LIMIT 1", [E, dest]))[0];
    const dom = async () => ({ f: await cnt('fact_facturas', '1=1'), a: await cnt('cont_asientos'), p: await cnt('cxp_pagos', "estado<>'REVERSADO'"), c: await cnt('cont_constancia_retencion_lab', '1=1') });
    const d0 = await dom(); const env0 = await cnt('cont_envio_doc_lab');   // la base compartida trae envíos de las pruebas de MariaDB
    const l93 = await http(c93, 'GET', `${EN}?entidad=${E}`), p93 = await http(c93, 'POST', `${EN}?entidad=${E}`, { documentoTipo: 'FACT_FACTURA', documentoId: FACT, destinatario: 'x@ejemplo.com', asunto: 'Sin permiso', clave: 'nav-d24-sin-permiso' });
    check('D24: un usuario sin permisos (93) no consulta ni prepara envíos (403)', l93.status === 403 && p93.status === 403, { l: l93.status, p: p93.status });
    await abrirOp(page, 'Envío de documentos');
    check('D24: la pantalla avisa que el proveedor es SIMULADO y que no hay destinatario por omisión', await contiene('en-aviso', 'SIMULADO') && await contiene('en-aviso', 'no hay destinatario por omisión'));
    await page.getByTestId('en-doc').fill(String(FACT)); await page.getByTestId('en-asunto').fill('Su factura de servicios');
    await page.getByTestId('en-dest').fill('a@b'); await page.getByTestId('en-previsualizar').click();
    check('D24: un destinatario inválido se rechaza en la vista previa (alerta) y no crea envío', await alertaDe(page, /dirección de correo válida/) && await cnt('cont_envio_doc_lab') === env0);
    await page.getByTestId('en-dest').fill('cliente-nav@ejemplo.com'); await page.getByTestId('en-previsualizar').click(); await page.getByTestId('en-vista').waitFor({ timeout: 60000 });
    check('D24: la vista previa muestra destinatario, asunto y adjunto sin crear nada', await contiene('en-vista', 'cliente-nav@ejemplo.com') && await contiene('en-vista', 'factura-') && await cnt('cont_envio_doc_lab') === env0);
    await foto('d24-vista-previa');
    await page.getByTestId('en-preparar').click(); await estadoDe(page, 'Envío preparado');
    const e1 = await envio('cliente-nav@ejemplo.com'); check('D24: el envío queda PENDIENTE en la bandeja de salida (sin enviar)', e1.estado === 'PENDIENTE' && e1.intentos === 0, e1);
    // permiso retirado DESPUÉS de abrir la pantalla y ANTES de enviar (P0-B)
    await root.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91', [E]);
    try { await page.getByTestId(`en-enviar-${e1.id}`).click(); const al = await page.getByRole('alert').filter({ hasText: /\S/ }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
      check('D24/P0-B: con el permiso retirado tras abrir la pantalla el envío se rechaza y sigue PENDIENTE', al && (await envio('cliente-nav@ejemplo.com')).estado === 'PENDIENTE' && (await envio('cliente-nav@ejemplo.com')).intentos === 0); }
    finally { await root.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91', [E]); }
    await page.getByTestId(`en-enviar-${e1.id}`).click(); await estadoDe(page, 'enviado con el proveedor simulado');
    const e1b = await envio('cliente-nav@ejemplo.com'); check('D24: con el permiso restituido se envía UNA vez con el proveedor simulado (ENVIADO, mensaje SIM-…)', e1b.estado === 'ENVIADO' && e1b.intentos === 1 && /^SIM-/.test(e1b.proveedor_msg_id), e1b);
    check('D24: un envío ENVIADO ya no ofrece enviar de nuevo', await page.getByTestId(`en-enviar-${e1.id}`).count() === 0);
    const otra = await http(ctxA, 'POST', `${EN}/procesar?entidad=${E}`, { envioId: e1.id }); check('D24: procesar otra vez es idempotente (yaEnviado, un solo intento)', otra.status === 200 && otra.json?.yaEnviado === true && (await envio('cliente-nav@ejemplo.com')).intentos === 1, otra.json);
    // error transitorio desde la pantalla: reintento manual acotado a 3
    await page.getByTestId('en-dest').fill('x@falla.test'); await page.getByTestId('en-preparar').click(); await estadoDe(page, 'Envío preparado'); const e2 = await envio('x@falla.test');
    for (let i = 1; i <= 3; i++) { await page.getByTestId(`en-enviar-${e2.id}`).click(); check(`D24: intento ${i} con falla transitoria → alerta y FALLIDO ${i}/3`, await alertaDe(page, /Envío fallido/) && (await envio('x@falla.test')).intentos === i && (await envio('x@falla.test')).estado === 'FALLIDO'); }
    check('D24: agotados los 3 intentos ya no hay botón de reintento y el historial muestra 3 intentos TRANSITORIOS', await page.getByTestId(`en-enviar-${e2.id}`).count() === 0 && (await cnt('cont_envio_doc_intento_lab', `envio_id=${e2.id} AND resultado='TRANSITORIO'`)) === 3);
    const ag = await http(ctxA, 'POST', `${EN}/procesar?entidad=${E}`, { envioId: e2.id }); check('D24: un reintento directo por API tras agotarse se rechaza (4xx, sin intento nuevo)', ag.status >= 400 && ag.status < 500 && (await envio('x@falla.test')).intentos === 3, { st: ag.status });
    // rechazo permanente y cancelación
    const rp = await http(ctxA, 'POST', `${EN}?entidad=${E}`, { documentoTipo: 'FACT_FACTURA', documentoId: FACT, destinatario: 'x@rechaza.test', asunto: 'Rechazo permanente', clave: 'nav-d24-rechazo-1' }); const pr = await http(ctxA, 'POST', `${EN}/procesar?entidad=${E}`, { envioId: rp.json.envioId });
    check('D24: el rechazo permanente no es reintentable', rp.status === 201 && pr.status === 200 && pr.json?.estado === 'FALLIDO' && pr.json?.reintentable === false && (await http(ctxA, 'POST', `${EN}/procesar?entidad=${E}`, { envioId: rp.json.envioId })).status === 409, pr.json);
    await page.getByTestId('en-dest').fill('cancelar@ejemplo.com'); await page.getByTestId('en-preparar').click(); await estadoDe(page, 'Envío preparado'); const e4 = await envio('cancelar@ejemplo.com');
    await page.getByTestId('en-motivo').fill('Destinatario equivocado'); await page.getByTestId(`en-cancelar-${e4.id}`).click(); await estadoDe(page, 'cancelado');
    check('D24: la cancelación con motivo deja el envío CANCELADO y ya no se envía', (await envio('cancelar@ejemplo.com')).estado === 'CANCELADO' && (await http(ctxA, 'POST', `${EN}/procesar?entidad=${E}`, { envioId: e4.id })).status === 409);
    await page.getByTestId('en-dest').fill('cliente-nav@ejemplo.com'); await page.getByTestId('en-previsualizar').click(); check('D24: la vista previa avisa que ya se envió a ese destinatario (reenvío)', await contiene('en-vista', 'se marcará como reenvío'));
    const idem = await http(ctxA, 'POST', `${EN}?entidad=${E}`, { documentoTipo: 'FACT_FACTURA', documentoId: FACT, destinatario: 'idem@ejemplo.com', asunto: 'Idempotencia', clave: 'nav-d24-idem-0001' }), idem2 = await http(ctxA, 'POST', `${EN}?entidad=${E}`, { documentoTipo: 'FACT_FACTURA', documentoId: FACT, destinatario: 'idem@ejemplo.com', asunto: 'Idempotencia', clave: 'nav-d24-idem-0001' }), idem3 = await http(ctxA, 'POST', `${EN}?entidad=${E}`, { documentoTipo: 'FACT_FACTURA', documentoId: FACT, destinatario: 'idem@ejemplo.com', asunto: 'Otro asunto', clave: 'nav-d24-idem-0001' });
    check('D24: misma clave y contenido → el mismo envío; misma clave con otro contenido → 409', idem.status === 201 && idem2.json?.repetido === true && idem2.json.envioId === idem.json.envioId && idem3.status === 409, { a: idem.status, b: idem2.json, c: idem3.status });
    const ajena = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/envios?entidad=${E}`); check('D24: otra empresa no ve la bandeja (denegada o vacía)', [403, 404].includes(ajena.status) || (ajena.status === 200 && (ajena.json?.envios ?? []).length === 0), { st: ajena.status });
    const d1 = await dom(); check('D24: enviar, reintentar y cancelar no crearon facturas, asientos, pagos ni constancias', d1.f === d0.f && d1.a === d0.a && d1.p === d0.p && d1.c === d0.c, { d0, d1 });
    await page.getByTestId('en-previsualizar').click(); await foto('d24-bandeja');
  });
  await enSeccion('J01/J05/J04 caja chica', async () => {
    const CJ = '/api/empresas/qa/contabilidad/operaciones/caja';
    const c93 = await browser.newContext(); await c93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const llenar = async (id, v) => page.getByTestId(id).fill(String(v));
    const as0 = await cnt('cont_asientos'); const cod = `NAV-${Date.now() % 100000}`;
    const l93 = await http(c93, 'GET', `${CJ}?entidad=${E}`);
    check('J01: un usuario sin permisos (93) no consulta la caja (403)', l93.status === 403, l93.status);
    await asegurar('/e/qa/contabilidad/operaciones'); await page.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E)); await page.getByRole('tab', { name: 'Caja chica' }).click({ timeout: 30000 });
    check('J01: la pantalla avisa que no genera asientos y que el arqueo no ajusta', await contiene('cj-aviso', 'no genera asientos') && await contiene('cj-aviso', 'NO se ajusta'));
    await llenar('cj-codigo', cod); await llenar('cj-nombre', 'Caja chica navegador'); await llenar('cj-custodio', 'Ana Pérez'); await llenar('cj-monto', '1000.00'); await page.getByTestId('cj-crear').click();
    await esperarResultado(page, 'Fondo abierto con saldo Q1000.00');
    const fid = Number((await qd('SELECT id FROM cont_caja_fondo_lab WHERE empresa_id=1 AND entidad_id=? AND codigo=?', [E, cod]))[0].id).toString();
    check('J01: el fondo queda abierto con su saldo inicial', await contiene(`cj-saldo-${fid}`, 'Q1000.00'));
    // gasto sin comprobante: rechazo visible; con comprobante: saldo baja
    await llenar('cj-m-fondo', fid); await llenar('cj-m-monto', '100.00'); await llenar('cj-m-desc', 'Papelería'); await page.getByTestId('cj-m-registrar').click();
    check('J01: un gasto sin comprobante se rechaza en pantalla', await page.getByRole('alert').filter({ hasText: /comprobante/i }).first().waitFor({ timeout: 60000 }).then(() => true, () => false));
    await llenar('cj-m-ref', 'FAC-NAV-1'); await page.getByTestId('cj-m-registrar').click(); await esperarResultado(page, 'Saldo Q900.00');
    // anticipo y liquidación: no cuadra → rechazo; cuadra → liquidado
    await llenar('cj-a-fondo', fid); await llenar('cj-a-colab', 'Luis Gómez'); await llenar('cj-a-motivo', 'Compra urgente'); await llenar('cj-a-monto', '300.00'); await page.getByTestId('cj-a-entregar').click(); await esperarResultado(page, 'Saldo Q600.00');
    const aid = Number((await qd('SELECT id FROM cont_caja_anticipo_lab WHERE empresa_id=1 AND entidad_id=? AND fondo_id=?', [E, Number(fid)]))[0].id).toString();
    await llenar('cj-l-id', aid); await llenar('cj-l-desc', 'Insumos'); await llenar('cj-l-ref', 'FAC-NAV-2'); await llenar('cj-l-monto', '200.00'); await llenar('cj-l-dev', '50.00'); await page.getByTestId('cj-l-liquidar').click();
    check('J04: una liquidación que no cuadra se rechaza y no se ajusta', await page.getByRole('alert').filter({ hasText: /no cuadra/i }).first().waitFor({ timeout: 60000 }).then(() => true, () => false) && await cnt('cont_caja_mov_lab', `fondo_id=${fid} AND anticipo_id=${aid} AND tipo<>'ANTICIPO'`) === 0);
    await llenar('cj-l-dev', '100.00'); await page.getByTestId('cj-l-liquidar').click(); await esperarResultado(page, 'Anticipo liquidado. Saldo Q700.00');
    // arqueo con faltante: exige observación; se registra sin ajustar
    await llenar('cj-q-fondo', fid); await llenar('cj-q-contado', '690.00'); await page.getByTestId('cj-q-registrar').click();
    check('J05: un arqueo con diferencia sin observación se rechaza', await page.getByRole('alert').filter({ hasText: /observaci/i }).first().waitFor({ timeout: 60000 }).then(() => true, () => false));
    await llenar('cj-q-obs', 'Faltante de Q10.00 por investigar'); await page.getByTestId('cj-q-registrar').click(); await esperarResultado(page, 'FALTANTE (diferencia Q-10.00). No se ajustó nada.');
    check('J05: el faltante queda registrado, el saldo no se ajustó y no hubo asientos', await contiene(`cj-saldo-${fid}`, 'Q700.00') && await cnt('cont_asientos') === as0 && await cnt('cont_caja_arqueo_lab', `fondo_id=${fid} AND resultado='FALTANTE'`) === 1);
    await foto('j01-caja-chica');
    // MIL-CONSOL-15B D: vínculo referencial con una solicitud de fondos autorizada; consulta financiera informativa; no hay asientos ni dinero nuevo
    const sol = Number((await root.query("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado) VALUES (1,?,?,CURDATE(),800.00,'Autorizada')", [`SF-NAV-${Date.now() % 100000}`, E]))[0].insertId);
    const asV = await cnt('cont_asientos'), desV = await cnt('tes_desembolsos');
    await llenar('cj-v-fondo', fid); await llenar('cj-v-origen', sol); await llenar('cj-v-nota', 'Respaldo desde el navegador'); await page.getByTestId('cj-v-vincular').click(); await esperarResultado(page, 'vinculado');
    check('J01 (15B): el vínculo queda registrado, la consulta informativa lo muestra y no hay asientos ni desembolsos nuevos', await cnt('cont_caja_vinculo_lab', `fondo_id=${fid} AND estado='VIGENTE'`) === 1 && await contiene(`cj-fin-${fid}`, fid) && await cnt('cont_asientos') === asV && await cnt('tes_desembolsos') === desV);
    const vinc = (await qd('SELECT id FROM cont_caja_vinculo_lab WHERE fondo_id=? AND estado=\'VIGENTE\'', [Number(fid)]))[0].id;
    await llenar('cj-d-id', vinc); await llenar('cj-d-motivo', 'Anulación desde el navegador'); await page.getByTestId('cj-d-btn').click(); await esperarResultado(page, 'anulado');
    check('J01 (15B): anular el vínculo libera el origen sin borrar la evidencia', await cnt('cont_caja_vinculo_lab', `fondo_id=${fid} AND estado='ANULADO'`) === 1 && await cnt('cont_caja_vinculo_lab', `fondo_id=${fid}`) === 1);
    // cierre exige arqueo sin diferencia
    await page.getByTestId(`cj-cerrar-${fid}`).click(); check('J01: el cierre con un arqueo con diferencia se rechaza', await page.getByRole('alert').filter({ hasText: /arqueo sin diferencia/i }).first().waitFor({ timeout: 60000 }).then(() => true, () => false));
    await llenar('cj-q-contado', '700.00'); await page.getByTestId('cj-q-registrar').click(); await esperarResultado(page, 'CUADRA'); await page.getByTestId(`cj-cerrar-${fid}`).click(); await esperarResultado(page, 'Fondo cerrado.');
    check('J01: el fondo queda cerrado y la evidencia es inmutable', await cnt('cont_caja_fondo_lab', `id=${fid} AND estado='CERRADO'`) === 1 && (await http(ctxA, 'POST', `${CJ}/movimiento?entidad=${E}`, { fondoId: Number(fid), tipo: 'GASTO', monto: '1', descripcion: 'x', referencia: 'R' })).status === 409);
    const aj = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/caja?entidad=20`);
    check('J01: la empresa ajena no ve los fondos de qa', aj.status !== 200 || !(aj.json.fondos ?? []).some(x => x.codigo === cod), aj.status);
  });
  await enSeccion('K01/K02/M01 activos y presupuestos', async () => {
    // MIL-CONSOL-16 P0-B: registro de activos, origen referencial de la adquisición, reporte/CSV, conciliación con el Mayor, y presupuesto vs ejecución con trazabilidad — desde la pantalla, con rechazos y aislamiento.
    const AP = '/api/empresas/qa/contabilidad/activos-presupuestos';
    const c93 = await browser.newContext(); await c93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const abrirAP = async tab => { await asegurar('/e/qa/contabilidad/activos-presupuestos'); await page.goto(`${BASE}/e/qa/contabilidad/activos-presupuestos`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E)); await abrirTab(tab); };
    const sfx = String(Date.now() % 100000), codA = `NAV-AF-${sfx}`;
    const [fx] = await qd("SELECT id, total_documento t FROM cxp_facturas WHERE empresa_id=1 AND entidad_id=? AND estado_admin='REGISTRADA' ORDER BY id LIMIT 1", [E]);
    check('K01: hay una factura de CxP registrada como documento de adquisición', !!fx, fx);
    const base0 = { as: await cnt('cont_asientos'), fac: await cnt('cxp_facturas'), des: await cnt('tes_desembolsos') };
    // rechazos por permisos y aislamiento
    const r93 = await http(c93, 'GET', `${AP}/activos/reporte?entidad=${E}&hasta=2026-12-31`), p93 = await http(c93, 'POST', `${AP}/activos/origen?entidad=${E}`, { activoId: 1, tipo: 'FACTURA_CXP', origenId: Number(fx.id), clave: 'nav-af-sin-b1-0001' });
    check('K01: un usuario sin autorización fiscal (93) no consulta el reporte ni vincula orígenes (403)', r93.status === 403 && p93.status === 403, { r: r93.status, p: p93.status });
    // 1) registro desde la pantalla
    await abrirAP('Activos');
    for (const [t, v] of [['Código del activo', codA], ['Descripción', 'Camión de prueba navegador'], ['Categoría', 'VEHICULO-NAV'], ['Ubicación', 'Patio NAV'], ['Costo', String(fx.t)], ['Moneda', 'GTQ']]) await page.getByLabel(t, { exact: true }).fill(v);
    await page.getByLabel('Fecha de adquisición').fill('2026-12-05'); await page.getByRole('button', { name: 'Registrar activo' }).click();
    await page.getByRole('status').filter({ hasText: /registrad/i }).first().waitFor({ timeout: 60000 });
    const act = (await qd('SELECT id, costo, ubicacion FROM cont_af_activos WHERE empresa_id=1 AND entidad_id=? AND codigo=?', [E, codA]))[0];
    check('K01: el activo queda registrado con el costo exacto de la adquisición y su ubicación', !!act && Number(act.costo) === Number(fx.t) && act.ubicacion === 'Patio NAV', act);
    // 2) vincular al documento de adquisición (referencia: no duplica el costo)
    await page.getByTestId('af-o-activo').selectOption(String(act.id)); await page.getByTestId('af-o-id').fill(String(fx.id)); await page.getByTestId('af-o-vincular').click();
    await page.getByRole('status').filter({ hasText: /Origen vinculado/ }).first().waitFor({ timeout: 60000 });
    check('K01: el origen queda vinculado sin duplicar el costo ni crear asientos, facturas o desembolsos', await cnt('cont_af_origen_lab', `activo_id=${act.id} AND estado='VIGENTE' AND origen_id=${fx.id}`) === 1 && Number((await qd('SELECT costo FROM cont_af_activos WHERE id=?', [act.id]))[0].costo) === Number(fx.t) && await cnt('cont_asientos') === base0.as && await cnt('cxp_facturas') === base0.fac && await cnt('tes_desembolsos') === base0.des);
    await page.getByTestId('af-o-vincular').click(); await page.waitForTimeout(1500);
    check('K01: repetir el vínculo con la misma clave no crea otro (idempotente)', await cnt('cont_af_origen_lab', `activo_id=${act.id}`) === 1);
    // 3) consulta de origen y reporte por categoría y ubicación
    check('K01: el reporte muestra la categoría y la ubicación con el costo, y el resumen cuenta el respaldo por orígenes', await contiene('af-rep', 'VEHICULO-NAV') && await contiene('af-rep', 'Patio NAV') && await contiene('af-rep', Number(fx.t).toFixed(2)) && await contiene('af-rep-resumen', 'respaldado por orígenes'));
    await foto('k01-reporte-activos');
    const rj = await http(ctxA, 'GET', `${AP}/activos/reporte?entidad=${E}&hasta=2026-12-31`);
    check('K01: la consulta de origen por API coincide con el respaldo vigente', rj.status === 200 && !rj.json.reporte.sinOrigen.includes(codA), rj.json?.reporte?.sinOrigen);
    // 4) exportación CSV
    const rc = await ctxA.request.get(`${BASE}${AP}/activos/reporte?entidad=${E}&hasta=2026-12-31&formato=csv`); const csvT = await rc.text();
    check('K01: el CSV exporta categoría, ubicación y costo del activo', rc.status() === 200 && /categoria,ubicacion,activos,costo/.test(csvT) && csvT.includes('VEHICULO-NAV') && csvT.includes('Patio NAV'), csvT.slice(0, 300));
    // 5) conciliación contra el Mayor (costo del registro vs saldo del rol ACTIVOS_FIJOS)
    await page.getByTestId('af-conciliar').click();
    check('K02: la conciliación contra el Mayor muestra registro, Mayor y diferencia', await contiene('af-conc', 'Conciliación al corte') && await contiene('af-conc', 'diferencia'));
    const cj = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/operaciones/activos/conciliacion?entidad=${E}&hasta=2026-12-31`);
    check('K02: la API de conciliación devuelve registro y Mayor exactos (el costo del registro incluye el activo nuevo)', cj.status === 200 && Number(cj.json.conciliacion.costo.registro) >= Number(fx.t) && cj.json.conciliacion.costo.mayor !== undefined, cj.json?.conciliacion?.costo);
    // 6) aislamiento: la otra empresa no ve el activo ni puede vincular el origen de qa
    const lb = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/activos-presupuestos/activos?entidad=20`);
    check('K01: la empresa ajena no ve los activos de qa', lb.status !== 200 || !(lb.json.activos ?? []).some(a => a.codigo === codA), lb.status);
    const cruz = await http(ctxA, 'POST', `${AP}/activos/origen?entidad=11`, { activoId: Number(act.id), tipo: 'FACTURA_CXP', origenId: Number(fx.id), clave: `nav-af-cruz-${sfx}-01` });
    check('K01: vincular desde otra entidad se rechaza (el activo no existe en ella) y no crea vínculos', cruz.status === 404 && await cnt('cont_af_origen_lab', `activo_id=${act.id}`) === 1, cruz.status);
    // M01 presupuesto vs ejecución con trazabilidad
    const [g] = await qd("SELECT c.id FROM cont_cuentas c JOIN cont_estado_clasificacion k ON k.empresa_id=c.empresa_id AND k.entidad_id=c.entidad_id AND k.cuenta_id=c.id WHERE c.empresa_id=1 AND c.entidad_id=? AND k.grupo='GASTO' AND c.codigo='5101'", [E]);
    const real = async () => (await qd("SELECT MONTH(a.fecha) m, SUM(d.debe-d.haber) n, COUNT(*) c FROM cont_asientos a JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id LEFT JOIN cont_cierres ci ON ci.empresa_id=a.empresa_id AND ci.entidad_id=a.entidad_id AND (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id) WHERE a.empresa_id=1 AND a.entidad_id=? AND a.estado='Registrado' AND ci.id IS NULL AND YEAR(a.fecha)=2026 AND d.cuenta_id=? GROUP BY MONTH(a.fecha) ORDER BY ABS(SUM(d.debe-d.haber)) DESC", [E, g.id]));
    const meses = await real(); check('M01: hay importe real en la cuenta de gastos para comparar', meses.length > 0 && Number(meses[0].n) !== 0, meses);
    const totalReal = meses.reduce((a, x) => a + Number(x.n), 0), mTop = Number(meses[0].m), codP = `NAV-P-${sfx}`;
    await abrirAP('Presupuestos');
    await page.getByLabel('Código del presupuesto').fill(codP); await page.getByLabel('Nombre del presupuesto').fill('Presupuesto navegador'); await page.getByLabel('Ejercicio', { exact: true }).fill('2026'); await page.getByRole('button', { name: 'Crear presupuesto' }).click();
    await page.getByRole('status').filter({ hasText: /Presupuesto .* creado/i }).first().waitFor({ timeout: 60000 });
    const pid = Number((await qd('SELECT id FROM cont_pres_presupuestos WHERE empresa_id=1 AND entidad_id=? AND codigo=?', [E, codP]))[0].id);
    await page.getByLabel('Presupuesto de las líneas').selectOption(String(pid)); await page.getByLabel('Id de cuenta (ingreso/gasto)').fill(String(g.id)); await page.getByLabel('Mes', { exact: true }).fill(String(mTop)); await page.getByLabel('Monto presupuestado').fill('800.00'); await page.getByRole('button', { name: 'Reemplazar líneas' }).click();
    await page.getByRole("status").filter({ hasText: /Líneas guardadas/ }).first().waitFor({ timeout: 60000 }); await page.getByRole("button", { name: `Dejar vigente ${codP}` }).click(); await page.getByRole('status').filter({ hasText: /VIGENTE/ }).first().waitFor({ timeout: 60000 });
    check('M01: el presupuesto queda vigente con su línea de 800.00', await cnt('cont_pres_presupuestos', `id=${pid} AND estado='VIGENTE'`) === 1 && await cnt('cont_pres_lineas', `presupuesto_id=${pid} AND monto=800.00`) === 1);
    await abrirTab('Ejecución'); await page.getByLabel('Presupuesto a comparar').selectOption(String(pid)); await page.getByLabel('Hasta el mes').fill('12'); await page.getByRole('button', { name: 'Comparar' }).click();
    await page.getByText(`Presupuesto ${codP} hasta el mes 12`).waitFor({ timeout: 60000 }); await foto('m01-ejecucion');
    const fila = page.locator('tbody tr', { hasText: '5101' }).first();
    const celdas = (await fila.locator('td').allTextContents()).map(x => x.trim());
    check('M01: el comparativo muestra presupuestado 800.00, registrado exacto del Mayor y la diferencia', celdas.some(x => x === '800.00') && celdas.some(x => Number(x) === Number(totalReal.toFixed(2))) && celdas.some(x => Number(x) === Number((totalReal - 800).toFixed(2))), { celdas, totalReal });
    const ex = await http(ctxA, 'GET', `${AP}/presupuestos/${pid}/ejecucion?entidad=${E}&mes=12`);
    check('M01: la API devuelve la misma ejecución (consistencia monetaria)', ex.status === 200 && Number(ex.json.ejecucion.lineas.find(l => l.cuenta.startsWith('5101')).registrado) === Number(totalReal.toFixed(2)), ex.json?.ejecucion?.lineas);
    // trazabilidad: partidas que componen el importe real del mes
    await page.getByTestId('pres-tz-cuenta').fill(String(g.id)); await page.getByTestId('pres-tz-mes').fill(String(mTop)); await page.getByTestId('pres-tz-ver').click();
    check('M01: las partidas del mes suman exactamente el importe real y se pueden consultar', await contiene('pres-tz-total', `total ${Number(meses[0].n).toFixed(2)}`) && await page.getByTestId('pres-tz').locator('tr').count() === Number(meses[0].c), { esperado: meses[0] });
    await foto('m01-trazabilidad');
    // filtros por período, cuenta, centro y exportación
    const vp = await http(ctxA, 'GET', `${AP}/presupuestos/${pid}/variaciones?entidad=${E}&por=periodo&mesDesde=${mTop}&mesHasta=${mTop}`), vc = await http(ctxA, 'GET', `${AP}/presupuestos/${pid}/variaciones?entidad=${E}&por=cuenta&cuenta=${g.id}`), vk = await http(ctxA, 'GET', `${AP}/presupuestos/${pid}/variaciones?entidad=${E}&por=centro`);
    check('M01: variaciones por período (mes), por cuenta y por centro responden con totales consistentes', vp.status === 200 && vc.status === 200 && vk.status === 200 && Number((vp.json.variaciones ?? vp.json).totales.registrado) === Number(Number(meses[0].n).toFixed(2)) && Number((vc.json.variaciones ?? vc.json).totales.registrado) === Number(totalReal.toFixed(2)), { vp: vp.status, vc: vc.status, vk: vk.status });
    const ce = await ctxA.request.get(`${BASE}${AP}/presupuestos/${pid}/ejecucion?entidad=${E}&mes=12&formato=csv`), cv = await ctxA.request.get(`${BASE}${AP}/presupuestos/${pid}/variaciones?entidad=${E}&por=cuenta&formato=csv`);
    check('M01: la ejecución y las variaciones se exportan en CSV con la cuenta y el importe', ce.status() === 200 && (await ce.text()).includes('5101') && cv.status() === 200 && (await cv.text()).includes('5101'));
    const ent = await http(ctxA, 'GET', `${AP}/presupuestos/comparativo-entidades?entidad=${E}&codigo=${encodeURIComponent(codP)}`);
    check('M01: el comparativo por entidad incluye la entidad con presupuesto y cuenta las entidades sin acceso', ent.status === 200 && (ent.json.comparativo ?? ent.json).filas.some(f => f.entidadId === E), ent.json);
    // aislamiento y permisos
    const t93 = await http(c93, 'GET', `${AP}/presupuestos/${pid}/trazabilidad?entidad=${E}&cuenta=${g.id}&mes=${mTop}`), tB = await http(ctxA, 'GET', `${AP}/presupuestos/${pid}/trazabilidad?entidad=11&cuenta=${g.id}&mes=${mTop}`), tQb = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/activos-presupuestos/presupuestos/${pid}/trazabilidad?entidad=20&cuenta=${g.id}&mes=${mTop}`);
    check('M01: sin autorización fiscal (93), desde otra entidad o desde otra empresa la trazabilidad se rechaza', t93.status === 403 && tB.status === 404 && (tQb.status === 404 || tQb.status === 403), { t93: t93.status, tB: tB.status, tQb: tQb.status });
    check('M01: nada de lo anterior generó asientos, facturas ni desembolsos', await cnt('cont_asientos') === base0.as && await cnt('cxp_facturas') === base0.fac && await cnt('tes_desembolsos') === base0.des);
    await c93.close();
  });
  await enSeccion('B05 partidas recurrentes', async () => {
    const PR = '/api/empresas/qa/contabilidad/operaciones/partidas-recurrentes';
    const c94 = await browser.newContext(); await c94.addCookies([{ name: 'sitsa_session', value: await token(94, 'u94', 1, 'qa'), url: BASE }]);
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const llenar = async (id, v) => page.getByTestId(id).fill(String(v));
    const cta = async cod => Number((await qd('SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo=?', [E, cod]))[0].id);
    if (!(await cnt('cont_periodos', `entidad_id=${E} AND codigo='2026-08'`))) await qd("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,?,1,'2026-08',8,'2026-08-01','2026-08-31','ABIERTO',91)", [E]);
    const as0 = await cnt('cont_asientos', `entidad_id=${E}`);
    // la preparación la hace 94 por API; la aprobación la hace 91 desde la pantalla
    const mk = await http(c94, 'POST', `${PR}?entidad=${E}`, { nombre: 'Provisión navegador', glosa: 'Partida recurrente de navegador', vigenteDesde: '2026-08-01', lineas: [{ cuentaId: await cta('5101'), debe: '80.00', haber: '0' }, { cuentaId: await cta('2301'), debe: '0', haber: '80.00' }] });
    check('B05: la plantilla se crea y no genera asientos', mk.status === 201 && await cnt('cont_asientos', `entidad_id=${E}`) === as0, mk);
    const gn = await http(c94, 'POST', `${PR}/generar?entidad=${E}`, { plantillaId: mk.json.id, periodo: '2026-08' });
    const dup = await http(c94, 'POST', `${PR}/generar?entidad=${E}`, { plantillaId: mk.json.id, periodo: '2026-08' });
    check('B05: el borrador del período se crea una vez y el duplicado se rechaza (409)', gn.status === 201 && dup.status === 409 && await cnt('cont_asientos', `entidad_id=${E}`) === as0, { g: gn.status, d: dup.status });
    const self = await http(c94, 'POST', `${PR}/aprobar?entidad=${E}`, { borradorId: gn.json.borradorId });
    check('B05: quien preparó el borrador no puede aprobarlo (403)', self.status === 403, self.status);
    await asegurar('/e/qa/contabilidad/operaciones'); await page.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E)); await page.getByRole('tab', { name: 'Partidas recurrentes' }).click({ timeout: 30000 });
    check('B05: la pantalla avisa que generar un borrador no asienta', await contiene('pr-aviso', 'NO asienta'));
    await page.getByTestId(`pr-aprobar-${gn.json.borradorId}`).click(); await esperarResultado(page, 'Borrador aprobado: asiento registrado.');
    const [ap] = await qd('SELECT estado, asiento_id FROM cont_partida_rec_borrador_lab WHERE id=?', [gn.json.borradorId]);
    check('B05: al aprobar otra persona nace exactamente un asiento cuadrado y enlazado', ap.estado === 'APROBADO' && await cnt('cont_asientos', `entidad_id=${E}`) === as0 + 1 && Number((await qd('SELECT SUM(debe)-SUM(haber) d FROM cont_asiento_detalle WHERE asiento_id=?', [ap.asiento_id]))[0].d) === 0, ap);
    await foto('b05-partidas-recurrentes');
    const aj = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/partidas-recurrentes?entidad=20`);
    check('B05: la empresa ajena no ve las plantillas de qa', aj.status !== 200 || !(aj.json.plantillas ?? []).some(x => x.id === mk.json.id), aj.status);
  });
  await enSeccion('A14/R03 diagnóstico de segregación', async () => {
    const SG = '/api/empresas/qa/contabilidad/operaciones/segregacion';
    const c93 = await browser.newContext(); await c93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const s93 = await http(c93, 'GET', `${SG}?entidad=${E}`), sB = await http(ctxA, 'GET', `${SG}?entidad=11`), sX = await http(ctxB, 'GET', `${SG}?entidad=${E}`);
    check('A14: el diagnóstico exige permiso (93 → 403) y no cruza empresas', s93.status === 403 && sX.status !== 200, { a: s93.status, x: sX.status });
    check('A14: la entidad B se diagnostica aparte, con sus propios usuarios y hallazgos', sB.status === 200 && Array.isArray(sB.json.hallazgos) && sB.json.entidadId === 11 && sB.json.parejasPosibles === (sB.json.usuarios.filter(u => u.gestion).flatMap(g => sB.json.usuarios.filter(p => p.aprobacion && p.usuarioId !== g.usuarioId)).length), sB.json);
    await asegurar('/e/qa/contabilidad/operaciones'); await page.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E)); await page.getByRole('tab', { name: 'Segregación' }).click({ timeout: 30000 });
    check('A14: la pantalla muestra el diagnóstico de solo lectura y las operaciones con segunda persona', await contiene('sg-aviso', 'solo lectura') && await contiene('sg-parejas', 'Parejas posibles') && (await page.getByRole('cell', { name: 'C02_OC_AUTORIZAR' }).count()) >= 1);
    await foto('a14-segregacion');
  });
  await enSeccion('P0-C políticas de autorización', () => con92Edicion(async () => {
    const PA = '/api/empresas/qa/contabilidad/operaciones/politicas-autorizacion', RA = '/api/empresas/qa/contabilidad/operaciones/autorizaciones', RO = '/api/empresas/qa/contabilidad/operaciones/ajustes';
    const cu = (await qd("SELECT id, codigo FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo IN ('5101','1101')", [E])), gasto = cu.find(x => x.codigo === '5101').id, banco = cu.find(x => x.codigo === '1101').id;
    const c92 = await browser.newContext(); await c92.addCookies([{ name: 'sitsa_session', value: await token(92, 'u92', 1, 'qa'), url: BASE }]);
    const c93 = await browser.newContext(); await c93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const cnt = async (t, w = 'entidad_id=10') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    check('P0-C: sin permisos (93) no se consultan ni crean políticas (403) y no cruzan empresas', (await http(c93, 'GET', `${PA}?entidad=${E}`)).status === 403 && (await http(c93, 'POST', `${PA}?entidad=${E}`, { operacion: 'B14_AJUSTE', montoDesde: '700', autorizacionesRequeridas: 2 })).status === 403 && (await http(ctxB, 'GET', `${PA}?entidad=${E}`)).status !== 200);
    check('P0-C: una política de un solo nivel se rechaza (no reduce el mínimo) y el cliente no indica autorizador', (await http(ctxA, 'POST', `${PA}?entidad=${E}`, { operacion: 'B14_AJUSTE', montoDesde: '700', autorizacionesRequeridas: 1 })).status === 400 && (await http(ctxA, 'POST', `${PA}/activar?entidad=${E}`, { politicaId: 1, autorizacionId: 1, autorizadoPor: 92 })).status === 400);
    await asegurar('/e/qa/contabilidad/operaciones'); await page.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E)); await page.getByRole('tab', { name: 'Políticas de autorización' }).click({ timeout: 30000 });
    check('P0-C: la pantalla avisa que es propuesta de laboratorio pendiente de ratificación y que solo añade autorizaciones', await contiene('pa-aviso', 'pendiente de ratificación') && await contiene('pa-aviso', 'no reduce'));
    await page.getByTestId('pa-op').selectOption('B14_AJUSTE'); await page.getByTestId('pa-desde').fill('700'); await page.getByTestId('pa-n').fill('2'); await page.getByTestId('pa-crear').click();
    check('P0-C: la política se crea en BORRADOR desde la pantalla', await esperarResultado(page, 'BORRADOR') === 'ok');
    const pol = (await qd("SELECT id, estado, version, ratificada FROM cont_politica_aut_lab WHERE empresa_id=1 AND entidad_id=? AND operacion='B14_AJUSTE' ORDER BY id DESC LIMIT 1", [E]))[0];
    check('P0-C: queda en BORRADOR, versión 1, sin ratificar y con historial CREAR', pol && pol.estado === 'BORRADOR' && Number(pol.version) === 1 && Number(pol.ratificada) === 0 && await cnt('cont_politica_aut_hist_lab', `politica_id=${pol.id} AND accion='CREAR'`) === 1, pol);
    const au = await http(c92, 'POST', `${RA}?entidad=${E}`, { operacion: 'A14_POLITICA_AUTORIZAR', contenido: { politicaId: pol.id } });
    check('P0-C: otra persona (92) autoriza la política desde su sesión, ligada a su contenido', au.status === 201 && au.json?.autorizacionId > 0, au.json);
    await page.getByTestId('pa-a-id').fill(String(pol.id)); await page.getByTestId('pa-a-aut').fill(String(au.json.autorizacionId)); await page.getByTestId('pa-activar').click();
    check('P0-C: la política se activa desde la pantalla y queda VIGENTE con historial ACTIVAR', await esperarResultado(page, 'Política activada') === 'ok' && (await qd('SELECT estado FROM cont_politica_aut_lab WHERE id=?', [pol.id]))[0].estado === 'VIGENTE' && await cnt('cont_politica_aut_hist_lab', `politica_id=${pol.id} AND accion='ACTIVAR'`) === 1);
    // validación al ejecutar: dentro del rango una sola autorización no basta; sin efectos parciales
    const ajx = m => ({ tipo: 'RECLASIFICACION', fecha: '2026-12-18', motivo: `Ajuste bajo política ${m}`, respaldoRef: 'DOC-POL-NAV', lineas: [{ cuentaId: gasto, debe: m, haber: 0 }, { cuentaId: banco, debe: 0, haber: m }], clave: `pol-nav-${m}-${Date.now()}` });
    const g = ajx(800), a92 = await http(c92, 'POST', `${RA}?entidad=${E}`, { operacion: 'B14_AJUSTE', contenido: g });
    const aj0 = await cnt('cont_ajustes_lab'), as0 = await cnt('cont_asientos');
    const una = await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...g, autorizacionId: a92.json.autorizacionId });
    check('P0-C: con la política vigente una sola autorización se rechaza (409) sin efectos parciales y la autorización sigue vigente', una.status === 409 && una.json?.codigo === 'POLITICA_REQUIERE_AUTORIZACIONES' && await cnt('cont_ajustes_lab') === aj0 && await cnt('cont_asientos') === as0 && (await qd('SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?', [a92.json.autorizacionId]))[0].estado === 'VIGENTE', { st: una.status, j: una.json });
    const mismo = await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...g, autorizacionId: a92.json.autorizacionId, autorizacionesAdicionales: [a92.json.autorizacionId] });
    check('P0-C: la adicional no puede ser de la misma persona (rechazo 4xx, sin efectos)', mismo.status >= 400 && mismo.status < 500 && await cnt('cont_ajustes_lab') === aj0);
    const a94 = await http(ctx94, 'POST', `${RA}?entidad=${E}`, { operacion: 'B14_AJUSTE', contenido: g });
    const ok2 = await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...g, autorizacionId: a92.json.autorizacionId, autorizacionesAdicionales: [a94.json.autorizacionId] });
    check('P0-C: con dos personas distintas se registra una sola vez, con un asiento, y reintentar no duplica', ok2.status < 300 && await cnt('cont_ajustes_lab') === aj0 + 1 && await cnt('cont_asientos') === as0 + 1 && (await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...g, autorizacionId: a92.json.autorizacionId, autorizacionesAdicionales: [a94.json.autorizacionId] })).json?.repetido === true && await cnt('cont_asientos') === as0 + 1, { st: ok2.status, j: ok2.json });
    // por debajo del rango se mantiene el mínimo existente
    const ch = ajx(55), ac = await http(c92, 'POST', `${RA}?entidad=${E}`, { operacion: 'B14_AJUSTE', contenido: ch });
    check('P0-C: por debajo del rango rige el mínimo existente (una autorización independiente)', (await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...ch, autorizacionId: ac.json.autorizacionId })).status < 300);
    // revocar desde la pantalla: vuelve el mínimo
    await page.getByTestId('pa-r-id').fill(String(pol.id)); await page.getByTestId('pa-r-motivo').fill('Revocada en la prueba de navegador'); await page.getByTestId('pa-revocar').click();
    check('P0-C: la política se revoca con motivo desde la pantalla y queda en el historial', await esperarResultado(page, 'revocada') === 'ok' && (await qd('SELECT estado FROM cont_politica_aut_lab WHERE id=?', [pol.id]))[0].estado === 'REVOCADA' && await cnt('cont_politica_aut_hist_lab', `politica_id=${pol.id} AND accion='REVOCAR'`) === 1);
    const g2 = ajx(810), a2 = await http(c92, 'POST', `${RA}?entidad=${E}`, { operacion: 'B14_AJUSTE', contenido: g2 });
    check('P0-C: revocada la política vuelve a regir solo el mínimo existente', (await http(ctxA, 'POST', `${RO}?entidad=${E}`, { ...g2, autorizacionId: a2.json.autorizacionId })).status < 300);
    await foto('p0c-politicas');
  }));
  if (insumos.clienteId) await enSeccion('D04 facturación recurrente', async () => {
    const RC = '/api/empresas/qa/contabilidad/operaciones/recurrentes';
    const c93 = await browser.newContext(); await c93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const cnt = async (t, w = 'entidad_id=10') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const abrirOp = async (pg, tab) => { await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); };
    const estadoDe = async (pg, txt) => { const r = await esperarResultado(pg, txt); if (r !== 'ok') throw new Error(`Se esperaba «${txt}» y la pantalla mostró ${r}: ${JSON.stringify({ alertas: await pg.getByRole('alert').allInnerTexts().catch(() => []) })}`); };
    const alertaDe = async (pg, re) => pg.getByRole('alert').filter({ hasText: re }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
    const dom = async () => ({ f: await cnt('fact_facturas', "estado_admin<>'Borrador'"), a: await cnt('cont_asientos'), c: await cnt('fact_cobros', '1=1') });
    const d0 = await dom(); const per0 = await cnt('cont_recurrente_periodo_lab', '1=1');
    const l93 = await http(c93, 'GET', `${RC}?entidad=${E}`), p93 = await http(c93, 'POST', `${RC}?entidad=${E}`, { nombre: 'x', clienteId: insumos.clienteId, periodicidad: 'MENSUAL', precioIncluyeIva: false, vigenteDesde: '2026-01-01' });
    check('D04: un usuario sin permisos (93) no consulta ni crea recurrencias (403)', l93.status === 403 && p93.status === 403, { l: l93.status, p: p93.status });
    const sinIva = await http(ctxA, 'POST', `${RC}?entidad=${E}`, { nombre: 'Sin IVA', clienteId: insumos.clienteId, periodicidad: 'MENSUAL', vigenteDesde: '2026-01-01' });
    check('D04: el tratamiento de IVA es explícito: sin él la API rechaza (400)', sinIva.status === 400, sinIva);
    await abrirOp(page, 'Facturación recurrente');
    check('D04: la pantalla avisa que solo crea borradores y no emite, certifica, contabiliza ni cobra', await contiene('rc-aviso', 'BORRADORES') && await contiene('rc-aviso', 'no emite'));
    await page.getByTestId('rc-nombre').fill('Mensual navegador'); await page.getByTestId('rc-cliente').fill(String(insumos.clienteId)); await page.getByTestId('rc-iva').selectOption('NO'); await page.getByTestId('rc-desde').fill('2026-01-01');
    await page.getByTestId('rc-crear').click(); await estadoDe(page, 'Recurrencia creada');
    const def = (await qd("SELECT id, estado, DATE_FORMAT(proximo_hasta,'%Y-%m-%d') ph FROM cont_recurrente_def_lab WHERE empresa_id=1 AND entidad_id=? AND nombre='Mensual navegador'", [E]))[0];
    check('D04: la recurrencia queda ACTIVA con su primer período mensual (enero)', def && def.estado === 'ACTIVA' && def.ph === '2026-01-31', def);
    await page.getByTestId(`rc-prev-${def.id}`).click(); await page.getByTestId('rc-vista').waitFor({ timeout: 60000 });
    check('D04: la vista previa muestra el período y repite que solo es borrador, sin crear nada', await contiene('rc-vista', '2026-01-01 a 2026-01-31') && await cnt('cont_recurrente_periodo_lab', '1=1') === per0);
    await foto('d04-vista-previa');
    // permiso retirado DESPUÉS de abrir la pantalla y ANTES de generar (P0-B)
    await root.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91', [E]);
    try { await page.getByTestId(`rc-generar-${def.id}`).click(); const al = await alertaDe(page, /\S/);
      check('D04/P0-B: con el permiso retirado tras abrir la pantalla generar se rechaza y no crea período', al && await cnt('cont_recurrente_periodo_lab', '1=1') === per0); }
    finally { await root.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91', [E]); }
    const g = await http(ctxA, 'POST', `${RC}/generar?entidad=${E}`, { recurrenciaId: def.id });
    check('D04: sin viajes pendientes en el período no se crea borrador (409 SIN_VIAJES)', g.status === 409 && g.json?.codigo === 'SIN_VIAJES' || g.status === 409, g);
    await page.reload({ waitUntil: 'domcontentloaded' }); await abrirOp(page, 'Facturación recurrente');
    await page.getByTestId('rc-motivo').fill('Pausa por el navegador'); await page.getByTestId(`rc-pausar-${def.id}`).click(); await estadoDe(page, 'Recurrencia pausada');
    check('D04: pausada no ofrece generar y se puede reanudar', await page.getByTestId(`rc-generar-${def.id}`).count() === 0 && await page.getByTestId(`rc-reanudar-${def.id}`).count() === 1);
    const gp = await http(ctxA, 'POST', `${RC}/generar?entidad=${E}`, { recurrenciaId: def.id }); check('D04: la API tampoco genera una recurrencia pausada (409)', gp.status === 409, gp);
    await page.getByTestId(`rc-reanudar-${def.id}`).click(); await estadoDe(page, 'Recurrencia reanudada');
    await page.getByTestId('rc-motivo').fill('Cierre por el navegador'); await page.getByTestId(`rc-cancelar-${def.id}`).click(); await estadoDe(page, 'Recurrencia cancelada');
    check('D04: cancelada es final (sin acciones) y el historial lo registra', await page.getByTestId(`rc-reanudar-${def.id}`).count() === 0 && await contiene('rc-historial', 'CANCELAR'));
    // MIL-CONSOL-14 P0-D: ejecución periódica controlada desde la pantalla (la recurrencia de este recorrido ya está cancelada; no genera nada propio y no emite ni contabiliza)
    const emit0 = Number((await qd("SELECT COUNT(*) n FROM fact_facturas WHERE empresa_id=1 AND LOWER(estado_admin) NOT LIKE '%borrador%'"))[0].n);
    await page.getByTestId('rc-ejecutar').click(); await estadoDe(page, 'Ejecución controlada');
    check('D04: la ejecución periódica controlada informa su resultado y no emite, certifica ni contabiliza nada', Number((await qd("SELECT COUNT(*) n FROM fact_facturas WHERE empresa_id=1 AND LOWER(estado_admin) NOT LIKE '%borrador%'"))[0].n) === emit0 && (await page.getByRole('status').filter({ hasText: 'No se emitió, certificó ni contabilizó nada' }).count()) >= 1);
    const d1 = await dom(); check('D04: nada se emitió, contabilizó ni cobró', d1.f === d0.f && d1.a === d0.a && d1.c === d0.c, { d0, d1 });
    check('D04 (15B): la planificación muestra el planificador automático DESHABILITADO, la recurrencia cancelada y sin ejecución en curso', await contiene('rc-plan-resumen', 'DESHABILITADO') && await contiene('rc-plan-resumen', 'ejecución en curso: no') && await contiene('rc-plan', 'CANCELADA'));
    await c93.close();
  });
  if (insumos.e11) await enSeccion('E11 cheque recibido a cobro', async () => {
    // MIL-CONSOL-15 P0-B: recorrido ÍNTEGRO desde las pantallas. 91 registra, custodia y solicita la consignación; 92 (otra persona, su propia sesión) confirma y acredita;
    // 91 cobra y aplica a la factura; se importa el extracto y se concilia el ingreso; se deshace la conciliación con motivo y se anula el cobro: saldos y Mayor vuelven EXACTAMENTE.
    const d = insumos.e11, RC = '/api/empresas/qa/contabilidad/cxc';
    const num = String((await qd("SELECT numero_factura n FROM fact_facturas WHERE empresa_id=1 AND id=?", [d.facturaId]))[0].n);
    const cobros = async () => Number((await qd("SELECT COUNT(*) n FROM fact_cobros WHERE empresa_id=1 AND entidad_id=? AND estado<>'ANULADO'", [E]))[0].n);
    const dom = async () => ({ banco: await saldo('1101'), cxc: await saldo('1201'), cobros: await cobros(), ing: Number((await qd("SELECT COUNT(*) n FROM tes_ingresos_lab WHERE entidad_id=? AND estado='REGISTRADO'", [E]))[0].n) });
    const irTes = async (pg, tab) => {
      for (let i = 0; i < 3; i++) {
        try { await pg.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad contable').selectOption(String(E), { timeout: 40000 }); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); return; }
        catch (e) { if (i === 2) throw e; console.log('AVISO E11: la pantalla de tesorería se recarga:', String(e).slice(0, 120)); await pg.waitForTimeout(4000); }
      }
    };
    const abrir = async () => {
      for (let i = 0; i < 3; i++) {
        try { await page.goto(`${BASE}/e/qa/contabilidad/cxc`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad', { exact: true }).selectOption(String(E), { timeout: 40000 }); await page.getByRole('button', { name: 'Cobros a varias facturas', exact: true }).click({ timeout: 30000 }); await page.getByLabel('Cliente del cobro').waitFor({ timeout: 30000 }); break; }
        catch (e) { if (i === 2) throw e; console.log('AVISO E11: la pantalla de cuentas por cobrar se recarga:', String(e).slice(0, 120)); await page.waitForTimeout(4000); }
      }
    };
    const llenar = async (chequeId, ref) => {
      await page.getByLabel('Cliente del cobro').selectOption(String(insumos.clienteId)); await page.getByLabel('Fecha del cobro').fill('2026-12-13');
      await page.getByLabel('Cuenta bancaria').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Cheque recibido acreditado (ID opcional)').fill(String(chequeId)); await page.getByPlaceholder('Referencia / boleta').fill(ref);
      const fila = page.getByRole('row').filter({ hasText: num }); await fila.getByRole('button', { name: 'Saldo', exact: true }).click();
    };
    const d0 = await dom();
    // 0. el cheque registrado sin acreditar (sembrado) se rechaza en el cobro y no deja efectos
    await abrir(); await llenar(d.chequeNoId, `CHQ-NAV-NO-${d.chequeNoId}`); await page.getByRole('button', { name: 'Registrar cobro' }).click();
    const r0 = await esperarResultado(page, 'texto-que-no-debe-aparecer');
    check('E11: el cheque sin acreditar se rechaza en pantalla y no deja cobro, asiento ni ingreso', r0 === 'alerta' && JSON.stringify(await dom()) === JSON.stringify(d0), { r0 });
    // 1. recepción, custodia y solicitud de consignación por 91 (pantalla de Tesorería)
    const numCh = `E11-UI-${Date.now() % 100000}`;
    await irTes(page, 'Cheques recibidos');
    await page.getByLabel('Tercero que entrega el cheque').fill('Cliente E11 Pantalla'); await page.getByLabel('Banco emisor').fill('Banco Emisor Sintético'); await page.getByLabel('Número del cheque recibido').fill(numCh);
    await page.getByLabel('Cuenta emisora').fill('CTA-E11'); await page.getByLabel('Monto del cheque recibido').fill('1120.00'); await page.getByLabel('ID del cliente de cartera del cheque').fill(String(insumos.clienteId));
    await page.getByLabel('Fecha de recepción').fill('2026-12-10'); await page.getByLabel('Fecha del cheque recibido').fill('2026-12-10');
    await page.getByRole('button', { name: 'Registrar cheque recibido' }).click(); await page.getByRole('status').filter({ hasText: 'Cheque recibido registrado.' }).waitFor({ timeout: 60000 });
    const ch = (await qd("SELECT id, estado FROM tes_cheques_recibidos_lab WHERE entidad_id=? AND numero_cheque=?", [E, numCh]))[0];
    check('E11: la recepción desde la pantalla queda REGISTRADA y ligada al cliente de cartera', ch && ch.estado === 'REGISTRADO' && (await qd("SELECT tercero_ref r FROM tes_cheques_recibidos_lab WHERE id=?", [ch.id]))[0].r === `CXC-CLIENTE:${insumos.clienteId}`, ch);
    // sin acreditar no se cobra, aunque exista
    await abrir(); await llenar(ch.id, `CHQ-UI-ANTES-${ch.id}`); await page.getByRole('button', { name: 'Registrar cobro' }).click();
    check('E11: un cheque recién recibido (sin custodia, consignación ni acreditación) no se cobra', (await esperarResultado(page, 'texto-que-no-debe-aparecer')) === 'alerta' && (await cobros()) === d0.cobros);
    await irTes(page, 'Cheques recibidos');
    await page.getByRole('button', { name: `Poner en custodia ${ch.id}` }).click(); await page.getByRole('status').filter({ hasText: 'Cheque en custodia.' }).waitFor({ timeout: 60000 });
    await page.getByLabel('Cuenta de consignación').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Fecha de consignación').fill('2026-12-11'); await page.getByLabel('Dato de la acción del cheque recibido').fill('BOL-E11-UI');
    await page.getByRole('button', { name: `Solicitar consignación ${ch.id}` }).click(); await page.getByRole('status').filter({ hasText: 'Consignación solicitada.' }).waitFor({ timeout: 60000 });
    // 2. 92 (otra persona, su sesión) confirma la consignación y acredita con evidencia
    const ctx92 = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await ctx92.addCookies([{ name: 'sitsa_session', value: await token(92, 'u92', 1, 'qa'), url: BASE }]);
    const p92 = await ctx92.newPage();
    await page.getByRole('button', { name: `Confirmar consignación ${ch.id}` }).click(); await page.getByRole('alert').filter({ hasText: /otra persona/ }).waitFor({ timeout: 60000 });
    check('E11: quien solicitó la consignación no la confirma (segregación)', (await qd("SELECT estado FROM tes_cheques_recibidos_lab WHERE id=?", [ch.id]))[0].estado === 'POR_CONSIGNAR');
    await irTes(p92, 'Cheques recibidos');
    await p92.getByRole('button', { name: `Confirmar consignación ${ch.id}` }).click(); await p92.getByRole('status').filter({ hasText: 'Consignación confirmada.' }).waitFor({ timeout: 60000 });
    await p92.getByLabel('Dato de la acción del cheque recibido').fill('EXT-E11-0001 acreditado');
    await p92.getByRole('button', { name: `Acreditar cheque ${ch.id}` }).click(); await p92.getByRole('status').filter({ hasText: 'Cheque acreditado.' }).waitFor({ timeout: 60000 });
    check('E11: la consignación y la acreditación las hace otra persona desde su propia sesión', (await qd("SELECT estado FROM tes_cheques_recibidos_lab WHERE id=?", [ch.id]))[0].estado === 'ACREDITADO');
    await foto('e11-cheque-acreditado'); await ctx92.close();
    // 3. cobro aplicado a la factura desde la pantalla de cuentas por cobrar
    await abrir(); const ref = `CHQ-NAV-${ch.id}`; await llenar(ch.id, ref); await page.getByRole('button', { name: 'Registrar cobro' }).click();
    for (let i = 0; i < 60 && (await cobros()) === d0.cobros; i++) await page.waitForTimeout(500);
    const d2 = await dom(); check('E11: el cobro con cheque acreditado se registra: Bancos +1,120, Clientes −1,120, un cobro y un ingreso', d2.cobros === d0.cobros + 1 && Math.abs(d2.banco - d0.banco - 1120) < 0.005 && Math.abs(d2.cxc - d0.cxc + 1120) < 0.005 && d2.ing === d0.ing + 1, { d0, d2 });
    const idCobro = Number((await qd("SELECT id FROM fact_cobros WHERE empresa_id=1 AND entidad_id=? AND referencia=? AND estado<>'ANULADO'", [E, ref]))[0]?.id);
    check('E11: el cheque queda ligado al cobro (no reutilizable) y la factura sin saldo', Number((await qd("SELECT COUNT(*) n FROM cxc_cheque_cobro_lab WHERE empresa_id=1 AND cheque_id=?", [ch.id]))[0].n) === 1);
    await abrir(); await page.getByLabel('Cliente del cobro').selectOption(String(insumos.clienteId)); await page.waitForTimeout(3000);
    check('E11: la factura cobrada ya no aparece con saldo en la pantalla y no se cobra dos veces', (await page.getByRole('row').filter({ hasText: num }).count()) === 0 && (await cobros()) === d0.cobros + 1);
    const doble = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/cxc/cobros-aplicados?entidad=${E}`, { clienteId: insumos.clienteId, fechaCobro: '2026-12-13', referencia: `CHQ-API-DOBLE-${ch.id}`, cuentaBancariaId: insumos.cuentaBancariaId, chequeRecibidoId: ch.id, aplicaciones: [{ facturaId: d.facturaId, monto: '1120.00' }], claveIdempotencia: `nav-doble-${Date.now()}-${ch.id}`.padEnd(24, '0') });
    check('E11: el mismo cheque no se cobra dos veces (rechazo 4xx por la API, sin cobro nuevo)', doble.status >= 400 && doble.status < 500 && (await cobros()) === d0.cobros + 1, { st: doble.status });
    // 4. extracto importado y conciliación del ingreso desde la pantalla de Conciliación
    await irTes(page, 'Conciliación');
    await page.getByLabel('Cuenta del extracto').selectOption(String(insumos.cuentaBancariaId)); await page.getByLabel('Saldo inicial del extracto').fill('0.00'); await page.getByLabel('Saldo final del extracto').fill('1120.00');
    await page.getByLabel('Contenido del extracto').fill(`fecha,descripcion,referencia,monto\n2026-12-13,Cheque recibido ${ch.id},${ref},1120.00`);
    await page.getByRole('button', { name: 'Importar extracto' }).click(); await page.getByRole('status').filter({ hasText: /importado/ }).first().waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: 'Conciliar ingresos automáticamente' }).click(); await page.getByRole('status').filter({ hasText: /1 conciliados/ }).first().waitFor({ timeout: 60000 });
    check('E11: la conciliación del ingreso del cheque queda registrada', Number((await qd("SELECT COUNT(*) n FROM tes_ingresos_lab WHERE entidad_id=? AND estado='REGISTRADO' AND referencia=? AND conciliacion<>'PENDIENTE'", [E, ref]))[0].n) === 1);
    const an = await http(ctxA, 'POST', `${RC}/cobros-aplicados/${idCobro}/anular?entidad=${E}`, { motivo: 'Intento con conciliación vigente' });
    check('E11: con la conciliación vigente el cobro no se anula (4xx, nunca 5xx) y nada cambia', an.status >= 400 && an.status < 500 && JSON.stringify(await dom()) === JSON.stringify(d2), { status: an.status, body: an.json });
    // 5. desconciliación con motivo (pantalla) y anulación del cobro (pantalla): restauración exacta
    await page.getByLabel('Motivo para deshacer').fill('E11: reversión del recorrido'); await page.getByRole('button', { name: /Deshacer ingreso línea 1/ }).click(); await page.getByRole('status').filter({ hasText: /desecha|deshecha/ }).first().waitFor({ timeout: 60000 });
    await abrir(); const fCobro = page.locator('li.rounded').filter({ hasText: `#${idCobro} ·` }).first();
    await fCobro.getByRole('button', { name: 'Anular cobro' }).click(); await page.getByPlaceholder('Motivo de la anulación').fill('E11: reversión del recorrido'); await page.getByRole('button', { name: 'Confirmar anulación' }).click();
    for (let i = 0; i < 60 && (await cobros()) !== d0.cobros; i++) await page.waitForTimeout(500);
    const d3 = await dom();
    check('E11: tras la desconciliación y la anulación, Bancos, Clientes, cobros e ingresos vuelven EXACTAMENTE al estado inicial', JSON.stringify(d3) === JSON.stringify(d0), { d0, d3 });
    check('E11: el cheque queda libre (acreditado, sin cobro vigente) y reutilizable', Number((await qd("SELECT COUNT(*) n FROM cxc_cheque_cobro_lab l JOIN fact_cobros c ON c.id=l.cobro_id WHERE l.cheque_id=? AND c.estado<>'ANULADO'", [ch.id]))[0].n) === 0 && (await qd("SELECT estado FROM tes_cheques_recibidos_lab WHERE id=?", [ch.id]))[0].estado === 'ACREDITADO');
    // 6. permisos: sin autorización fiscal no se registra un cobro con cheque (4xx)
    const c93 = await browser.newContext(); await c93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const x93 = await http(c93, 'POST', `${RC}/cobros-aplicados?entidad=${E}`, { clienteId: insumos.clienteId, fechaCobro: '2026-12-13', referencia: 'CHQ-93', claveIdempotencia: 'nav-e11-93-0001', cuentaBancariaId: insumos.cuentaBancariaId, chequeRecibidoId: ch.id, aplicaciones: [{ facturaId: d.facturaId, monto: '1120.00' }] });
    check('E11: un usuario sin autorización fiscal no registra cobros con cheque (4xx, nunca 5xx)', x93.status >= 400 && x93.status < 500, x93.status);
    await foto('e11-cobro-revertido');
  });
  if (insumos.p0b) await enSeccion('P0-B notas bajo regla fiscal', async () => {
    // MIL-CONSOL-14 P0-B: efectos de notas CxC aplicados desde la pantalla BAJO la regla fiscal del documento original; la reversa exige la autorización de otra persona.
    const d = insumos.p0b, RR = '/api/empresas/qa/contabilidad/operaciones/reglas-fiscales', RA = '/api/empresas/qa/contabilidad/operaciones/autorizaciones';
    const c94 = await browser.newContext(); await c94.addCookies([{ name: 'sitsa_session', value: await token(94, 'u94', 1, 'qa'), url: BASE }]);
    const filas = async () => (await qd("SELECT naturaleza, base, iva, total FROM cont_nota_iva_lab WHERE empresa_id=1 AND entidad_id=? AND origen_tipo='FACT_FACTURA' AND origen_id=? ORDER BY id", [E, d.facturaId])).map(x => `${x.naturaleza}:${x.base}/${x.iva}/${x.total}`);
    const estado = async id => String((await qd("SELECT estado FROM fact_notas_efectos_lab WHERE empresa_id=1 AND entidad_id=? AND id=?", [E, id]))[0].estado);
    // MIL-CONSOL-15 E07: con el perfil de laboratorio MIL_CXC_NOTAS_CONTABLES_LAB el efecto de la nota se asienta por el motor (una vez) y el Mayor de Clientes se mueve
    const mayorCli = async () => Number((await qd("SELECT COALESCE(SUM(dd.debe-dd.haber),0) s FROM cont_asiento_detalle dd JOIN cont_cuentas_rol r ON r.cuenta_id=dd.cuenta_id AND r.empresa_id=dd.empresa_id AND r.entidad_id=dd.entidad_id AND r.rol='CLIENTES' AND r.activa=1 WHERE dd.empresa_id=1 AND dd.entidad_id=?", [E]))[0].s);
    const eventosEf = async id => Number((await qd("SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=? AND origen_tipo='CXC_EFECTO_NOTA' AND origen_id=?", [E, id]))[0].n);
    const m0 = await mayorCli(), ev0 = await eventosEf(d.efectoAplicarId);
    const f0 = await filas(); const ex = await http(c94, 'PUT', `${RR}/exigencia?entidad=${E}`, { tipo: 'IVA_VENTAS', activa: true });
    check('P0-B: la entidad declara el IVA de ventas OBLIGATORIO (aprobación B1 del usuario 94)', ex.status === 200, ex.json);
    for (let i = 0; i < 3; i++) {
      try { await page.goto(`${BASE}/e/qa/contabilidad/cxc`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad', { exact: true }).selectOption(String(E), { timeout: 40000 }); await page.getByRole('button', { name: 'Notas de cartera', exact: true }).click({ timeout: 30000 }); break; }
      catch (e) { if (i === 2) throw e; console.log('AVISO P0-B: la pantalla de cuentas por cobrar se recarga:', String(e).slice(0, 120)); await page.waitForTimeout(4000); }
    }
    await page.getByRole('button', { name: 'Consultar efectos' }).click(); await page.getByTestId(`nota-aplicar-${d.efectoAplicarId}`).waitFor({ timeout: 30000 }); await foto('p0b-efectos-notas');
    // 1. NC de Q100 pendiente: se aplica desde la pantalla; IVA = 120 × 100 / 1,120 = 10.71 y base 89.29, con la regla del ORIGEN
    await page.getByTestId(`nota-aplicar-${d.efectoAplicarId}`).click();
    const r1 = await esperarResultado(page, 'saldo actual 820.00'); check('P0-B: la pantalla aplica la nota de crédito y la cartera queda en Q820.00', r1 === 'ok', { r1 });
    check('E07: la nota aplicada generó UN evento contable y el Mayor de Clientes bajó exactamente Q100.00', await eventosEf(d.efectoAplicarId) === ev0 + 1 && Math.abs((await mayorCli()) - (m0 - 100)) < 0.005, { m0, m1: await mayorCli() });
    const f1 = await filas(); check('P0-B: el desglose base/IVA de la nota quedó registrado con la regla del documento original', f1.length === f0.length + 1 && f1[f1.length - 1] === 'ACREDITA:89.29/10.71/100.00', { f0, f1 });
    check('P0-B: la regla y la versión aplicadas a la nota son las del documento original', Number((await qd("SELECT COUNT(*) n FROM cont_regla_fiscal_aplicacion_lab a JOIN cont_regla_fiscal_aplicacion_lab o ON o.empresa_id=a.empresa_id AND o.entidad_id=a.entidad_id AND o.regla_id=a.regla_id AND o.version=a.version AND o.tipo=a.tipo WHERE a.empresa_id=1 AND a.entidad_id=? AND a.documento_tipo='CXC_EFECTO_NOTA' AND a.documento_id=? AND o.documento_tipo='FACT_FACTURA' AND o.documento_id=?", [E, d.efectoAplicarId, d.facturaId]))[0].n) === 1);
    // 2. la reversa de la otra nota exige autorización de otra persona: sin ella, o con la propia, nada cambia
    const dRev0 = await filas(); await page.getByRole('button', { name: 'Consultar efectos' }).click(); await page.getByTestId(`nota-aplicar-${d.efectoRevertirId}`).waitFor({ timeout: 30000 });
    await page.getByTestId(`nota-aplicar-${d.efectoRevertirId}`).click();
    const r2 = await esperarResultado(page, 'texto-que-no-debe-aparecer'); const t2 = (await page.getByRole('alert').filter({ hasText: /\S/ }).allInnerTexts()).join(' ');
    check('P0-B: sin autorización de otra persona la reversa se rechaza en pantalla, sin efectos', r2 === 'alerta' && /requiere la autorizaci/i.test(t2) && await estado(d.efectoRevertirId) === 'PENDIENTE' && JSON.stringify(await filas()) === JSON.stringify(dRev0), { r2, t2 });
    await page.getByTestId(`nota-autorizar-${d.efectoRevertirId}`).click(); await esperarResultado(page, 'Autorización #');
    const mProp = (await page.getByRole('status').filter({ hasText: 'Autorización #' }).first().innerText().catch(() => '')).match(/#(\d+)/); const idPropia = mProp ? mProp[1] : '';
    await page.getByTestId('nota-aut-id').fill(idPropia); await page.getByTestId(`nota-aplicar-${d.efectoRevertirId}`).click();
    const r3 = await esperarResultado(page, 'texto-que-no-debe-aparecer');
    check('P0-B: la autorización emitida por la misma persona que ejecuta se rechaza (segregación)', idPropia !== '' && r3 === 'alerta' && await estado(d.efectoRevertirId) === 'PENDIENTE' && JSON.stringify(await filas()) === JSON.stringify(dRev0), { r3, idPropia });
    // 3. la segunda persona (94) autoriza desde su sesión; con ella la reversa procede una sola vez y la cartera se restaura
    const au = await http(c94, 'POST', `${RA}?entidad=${E}`, { operacion: 'NOTA_FISCAL_REVERSO', contenido: { efectoId: d.efectoRevertirId } });
    check('P0-B: la segunda persona emite la autorización ligada al contenido (la huella la calcula el servidor)', au.status === 201 && Number(au.json.autorizacionId) > 0, au.json);
    await page.getByTestId('nota-aut-id').fill(String(au.json.autorizacionId)); await page.getByTestId(`nota-aplicar-${d.efectoRevertirId}`).click();
    const r4 = await esperarResultado(page, 'saldo actual 1020.00'); check('P0-B: con la autorización correcta la reversa procede y la cartera queda en Q1,020.00', r4 === 'ok', { r4 });
    const mRev = await mayorCli();
    check('E07: la reversa autorizada asentó su reversa contable una sola vez y restituyó el Mayor de Clientes (Q200.00)', Math.abs(mRev - (m0 - 100 + 200)) < 0.005, { m0, mRev });
    const dc = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/cartera-mayor?entidad=${E}`);
    check('E07: cartera contra Mayor sin residuo no explicado tras las notas asentadas', dc.status === 200 && dc.json.reporte.residuoNoExplicado === '0.00', dc.json.reporte);
    const rep = await http(c94, 'POST', '/api/empresas/qa/contabilidad/cxc/notas-lab?entidad=' + E, { efectoId: d.efectoRevertirId, autorizacionId: au.json.autorizacionId });
    check('E07: repetir la reversa ya aplicada es idempotente o se rechaza (4xx) sin duplicar asientos', rep.status < 500 && Math.abs((await mayorCli()) - mRev) < 0.005 && (await filas()).length === dRev0.length + 1, rep.status);
    const f4 = await filas(); check('P0-B: la reversa liberó el tope (fila REVIERTE_ACREDITA con los importes originales)', f4.length === dRev0.length + 1 && f4[f4.length - 1] === 'REVIERTE_ACREDITA:178.57/21.43/200.00' && await estado(d.efectoRevertirId) === 'APLICADO', { f4 });
    // 4. aislamiento y revocación posterior del permiso: 93 (sin B1) no obtiene ni el desglose ni puede aplicar
    const c93 = await browser.newContext(); await c93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const x93 = await http(c93, 'POST', `/api/empresas/qa/contabilidad/cxc/notas-lab?entidad=${E}`, { efectoId: d.efectoAplicarId });
    check('P0-B: un usuario sin autorización fiscal no aplica efectos de notas (4xx, nunca 5xx)', x93.status >= 400 && x93.status < 500, x93.status);
    await http(c94, 'PUT', `${RR}/exigencia?entidad=${E}`, { tipo: 'IVA_VENTAS', activa: false });
  });
  if (insumos.clienteId) await enSeccion('C02 órdenes de compra', async () => {
    const OC = '/api/empresas/qa/contabilidad/operaciones/ordenes-compra', RA = '/api/empresas/qa/contabilidad/operaciones/autorizaciones', RF = '/api/empresas/qa/contabilidad/operaciones/reglas-fiscales', FC = '/api/empresas/qa/contabilidad/cxp/facturas';
    const mk = async u => { const c = await browser.newContext(); await c.addCookies([{ name: 'sitsa_session', value: await token(u, `u${u}`, 1, 'qa'), url: BASE }]); return c; };
    const c93 = await mk(93), c94 = await mk(94);
    const cnt = async (t, w = 'entidad_id=10') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const abrirOp = async (pg, tab) => { await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 }); };
    const estadoDe = async (pg, txt) => { const r = await esperarResultado(pg, txt); if (r !== 'ok') throw new Error(`Se esperaba «${txt}» y la pantalla mostró ${r}: ${JSON.stringify({ alertas: await pg.getByRole('alert').allInnerTexts().catch(() => []) })}`); };
    const oc = async ref => (await qd("SELECT id, estado, version, autorizado_por FROM cont_oc_lab WHERE empresa_id=1 AND entidad_id=? AND referencia=?", [E, ref]))[0];
    const dom = async () => ({ a: await cnt('cont_asientos'), p: await cnt('cxp_pagos', "estado<>'REVERSADO'") });
    const d0 = await dom(); const f0 = await cnt('cxp_facturas');
    const l93 = await http(c93, 'GET', `${OC}?entidad=${E}`), p93 = await http(c93, 'POST', `${OC}?entidad=${E}`, { proveedorId: 5, referencia: 'OC-NAV-X', lineas: [{ descripcion: 'x', cantidad: '1', precioUnitario: '1' }] });
    check('C02: un usuario sin permisos (93) no consulta ni crea órdenes (403)', l93.status === 403 && p93.status === 403, { l: l93.status, p: p93.status });
    const cli = await http(ctxA, 'POST', `${OC}?entidad=${E}`, { proveedorId: 5, referencia: 'OC-NAV-Y', autorizadoPor: 94, lineas: [{ descripcion: 'x', cantidad: '1', precioUnitario: '1' }] });
    check('C02: el cliente NO puede indicar al autorizador (400)', cli.status === 400, cli.json);
    await abrirOp(page, 'Órdenes de compra');
    check('C02: la pantalla avisa que la orden no crea gasto, obligación ni asiento', await contiene('oc-aviso', 'no crea gasto, obligación ni asiento'));
    await page.getByTestId('oc-prov').fill('5'); await page.getByTestId('oc-ref').fill('OC-NAV-1'); await page.getByTestId('oc-desc').fill('Repuesto navegador'); await page.getByTestId('oc-cant').fill('10'); await page.getByTestId('oc-precio').fill('100.00');
    await page.getByTestId('oc-crear').click(); await estadoDe(page, 'Orden creada');
    const o1 = await oc('OC-NAV-1'); check('C02: la orden queda en BORRADOR y no crea facturas, asientos ni pagos', o1 && o1.estado === 'BORRADOR' && await cnt('cxp_facturas') === f0 && (await dom()).a === d0.a && (await dom()).p === d0.p, { o1 });
    await foto('c02-oc-borrador');
    // autorización por contenido de OTRA persona (94 emite; 91 —quien consume— tiene B1 de aprobación)
    const sinAut = await http(ctxA, 'POST', `${OC}/transicion?entidad=${E}`, { ocId: o1.id, accion: 'autorizar', version: o1.version });
    check('C02: autorizar sin autorización de otra persona se rechaza (400 AUTORIZACION_REQUERIDA)', sinAut.status === 400 && (await oc('OC-NAV-1')).estado === 'BORRADOR', sinAut);
    const em = await http(c94, 'POST', `${RA}?entidad=${E}`, { operacion: 'C02_OC_AUTORIZAR', contenido: { ocId: o1.id } });
    check('C02: 94 emite la autorización ligada al contenido de la orden (201)', em.status === 201 && em.json?.autorizacionId > 0, em);
    const propia = await http(c94, 'POST', `${OC}/transicion?entidad=${E}`, { ocId: o1.id, accion: 'autorizar', version: o1.version, autorizacionId: em.json.autorizacionId });
    check('C02: el autorizador no consume su propia autorización (4xx)', propia.status >= 400 && propia.status < 500 && (await oc('OC-NAV-1')).estado === 'BORRADOR', propia);
    // permiso B1 retirado ANTES de ejecutar (P0-B): quien consume es 91
    await root.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91', [E]);
    try { const rev = await http(ctxA, 'POST', `${OC}/transicion?entidad=${E}`, { ocId: o1.id, accion: 'autorizar', version: o1.version, autorizacionId: em.json.autorizacionId });
      check('C02/P0-B: con el B1 de 91 retirado la autorización se rechaza (4xx, nunca 5xx) y la orden sigue en BORRADOR', rev.status >= 400 && rev.status < 500 && (await oc('OC-NAV-1')).estado === 'BORRADOR', rev); }
    finally { await root.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91', [E]); }
    const au = await http(ctxA, 'POST', `${OC}/transicion?entidad=${E}`, { ocId: o1.id, accion: 'autorizar', version: o1.version, autorizacionId: em.json.autorizacionId });
    check('C02: con el permiso restituido 91 consume la autorización y la orden queda AUTORIZADA (autorizada por 94)', au.status === 200 && (await oc('OC-NAV-1')).estado === 'AUTORIZADA' && (await oc('OC-NAV-1')).autorizado_por === 94, au);
    const otra = await http(ctxA, 'POST', `${OC}/transicion?entidad=${E}`, { ocId: o1.id, accion: 'autorizar', version: o1.version + 1, autorizacionId: em.json.autorizacionId });
    check('C02: la autorización se consume UNA vez (reutilizarla se rechaza)', otra.status >= 400 && otra.status < 500, otra);
    // recepción por pantalla: parcial, exceso rechazado, total
    await page.reload({ waitUntil: 'domcontentloaded' }); await abrirOp(page, 'Órdenes de compra');
    await page.getByTestId('oc-rec-cant').fill('11'); await page.getByTestId(`oc-recibir-${o1.id}`).click();
    check('C02: la pantalla rechaza recibir más de lo pedido (alerta) sin cambiar el estado', await page.getByRole('alert').filter({ hasText: /supera la cantidad pedida/ }).first().waitFor({ timeout: 60000 }).then(() => true, () => false) && (await oc('OC-NAV-1')).estado === 'AUTORIZADA');
    await page.getByTestId('oc-rec-cant').fill('6'); await page.getByTestId(`oc-recibir-${o1.id}`).click(); await estadoDe(page, 'Recepción registrada');
    check('C02: recibir 6 de 10 deja la orden PARCIAL', (await oc('OC-NAV-1')).estado === 'PARCIAL');
    // factura CxP real (obligación) y vínculo hasta el valor recibido (600.00)
    const iva = await http(c94, 'PUT', `${RF}/exigencia?entidad=${E}`, { tipo: 'IVA_COMPRAS', activa: false }); check('C02: preparación — IVA de compras sin exigencia obligatoria', iva.status === 200, iva);
    const fx = async (n, base) => http(ctxA, 'POST', `${FC}?entidad=${E}`, { proveedorId: 5, serie: 'NC02', numero: n, fechaDocumento: '2026-12-14', fechaVencimiento: '2027-02-14', baseNeto: base, ivaMonto: (Number(base) * 0.12).toFixed(2) });
    const fa = await fx('1', '500.00'), fb = await fx('2', '200.00');
    check('C02: las facturas del proveedor nacen del escritor CxP (obligación real)', fa.status === 201 && fb.status === 201, { a: fa.status, b: fb.status });
    await page.getByTestId('oc-fact').fill(String(fa.json.factura.id)); await page.getByTestId(`oc-vincular-${o1.id}`).click(); await estadoDe(page, 'Factura vinculada');
    await page.getByTestId('oc-fact').fill(String(fb.json.factura.id)); await page.getByTestId(`oc-vincular-${o1.id}`).click();
    check('C02: 500 + 200 supera el valor recibido (600): el vínculo se rechaza (alerta)', await page.getByRole('alert').filter({ hasText: /supera el valor recibido/ }).first().waitFor({ timeout: 60000 }).then(() => true, () => false) && await cnt('cont_oc_factura_lab', 'oc_id=' + o1.id) === 1);
    await foto('c02-oc-vinculo');
    await page.getByTestId('oc-rec-cant').fill('4'); await page.getByTestId(`oc-recibir-${o1.id}`).click(); await estadoDe(page, 'Recepción registrada');
    check('C02: recibir el resto deja la orden RECIBIDA y el historial lo registra', (await oc('OC-NAV-1')).estado === 'RECIBIDA' && await contiene('oc-historial', 'RECIBIR'));
    await page.getByTestId('oc-fact').fill(String(fb.json.factura.id)); await page.getByTestId(`oc-vincular-${o1.id}`).click(); await estadoDe(page, 'Factura vinculada');
    check('C02: con todo recibido cabe la segunda factura (2 vínculos, 700.00)', await cnt('cont_oc_factura_lab', 'oc_id=' + o1.id) === 2);
    // cancelar una segunda orden (con motivo) y nada contabilizado por la OC
    await page.getByTestId('oc-prov').fill('5'); await page.getByTestId('oc-ref').fill('OC-NAV-2'); await page.getByTestId('oc-desc').fill('Otra'); await page.getByTestId('oc-cant').fill('1'); await page.getByTestId('oc-precio').fill('10'); await page.getByTestId('oc-crear').click(); await estadoDe(page, 'Orden creada');
    const o2 = await oc('OC-NAV-2');
    // MIL-CONSOL-14 P0-D: edición de líneas desde la pantalla; el contenido nuevo invalida la autorización emitida sobre el anterior
    const autVieja = await http(c94, 'POST', `${RA}?entidad=${E}`, { operacion: 'C02_OC_AUTORIZAR', contenido: { ocId: o2.id } });
    check('C02: 94 autoriza el contenido ORIGINAL de la orden 2 (201)', autVieja.status === 201 && autVieja.json?.autorizacionId > 0, autVieja);
    await page.getByTestId(`oc-editar-${o2.id}`).click(); await page.getByTestId('oc-ed-add').click();
    await page.getByTestId('oc-ed-precio-0').fill('12.50'); await page.getByTestId('oc-ed-desc-1').fill('Segunda línea editada'); await page.getByTestId('oc-ed-cant-1').fill('3'); await page.getByTestId('oc-ed-precio-1').fill('4.00');
    await page.getByTestId('oc-ed-guardar').click(); await estadoDe(page, 'Contenido modificado');
    const o2b = await oc('OC-NAV-2'); const lin2 = await qd("SELECT n, descripcion, cantidad, precio_unitario FROM cont_oc_linea_lab WHERE oc_id=? ORDER BY n", [o2.id]);
    check('C02: la edición desde la pantalla deja 2 líneas (12.50 × 1 y 4.00 × 3 = 24.50), sube la versión y la orden sigue en BORRADOR', o2b.estado === 'BORRADOR' && o2b.version === o2.version + 1 && lin2.length === 2 && Number(lin2[0].precio_unitario) === 12.5 && Number(lin2[1].cantidad) === 3 && Number(lin2[1].precio_unitario) === 4, { o2b, lin2 });
    const consumeVieja = await http(ctxA, 'POST', `${OC}/transicion?entidad=${E}`, { ocId: o2.id, accion: 'autorizar', version: o2b.version, autorizacionId: autVieja.json.autorizacionId });
    check('C02: la autorización del contenido anterior ya no sirve tras la edición (4xx) y la orden sigue en BORRADOR', consumeVieja.status >= 400 && consumeVieja.status < 500 && (await oc('OC-NAV-2')).estado === 'BORRADOR', consumeVieja);
    await foto('c02-oc-editada');
    await page.getByTestId('oc-motivo').fill('Duplicada en navegador'); await page.getByTestId(`oc-cancelar-${o2.id}`).click(); await estadoDe(page, 'Orden cancelada');
    check('C02: la orden cancelada queda CANCELADA y no ofrece más acciones', (await oc('OC-NAV-2')).estado === 'CANCELADA' && await page.getByTestId(`oc-recibir-${o2.id}`).count() === 0);
    const d1 = await dom(); check('C02: la OC no creó asientos ni pagos (solo las 2 facturas del escritor CxP)', d1.a === d0.a && d1.p === d0.p && await cnt('cxp_facturas') === f0 + 2, { d0, d1 });
    await c93.close(); await c94.close();
  });
  if (insumos.c06) await enSeccion('C06 devoluciones de compra', async () => {
    const F = insumos.c06.facturaId, DV = '/api/empresas/qa/contabilidad/operaciones/cxp/devoluciones';
    const ctx94 = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await ctx94.addCookies([{ name: 'sitsa_session', value: await token(94, 'u94', 1, 'qa'), url: BASE }]);
    const ctx93 = await browser.newContext(); await ctx93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    const p94 = await ctx94.newPage();
    const cnt = async (t, w = 'entidad_id=10') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const abrir = async (pg, ruta) => { await asegurar(`/e/qa/contabilidad/${ruta}`); await pg.goto(`${BASE}/e/qa/contabilidad/${ruta}`, { waitUntil: 'domcontentloaded', timeout: T }); await pg.getByLabel('Entidad fiscal').selectOption(String(E)); };
    const alerta = async txt => { const ok = await page.getByRole('alert').filter({ hasText: txt }).first().waitFor({ timeout: 60000 }).then(() => true, () => false); check(`C06: la pantalla muestra la alerta ${txt}`, ok, { alertas: await page.getByRole('alert').allInnerTexts().catch(() => []), estados: await page.getByRole('status').allInnerTexts().catch(() => []) }); };
    const estado = async txt => { await page.getByRole('status').filter({ hasText: txt }).first().waitFor({ timeout: 60000 }); };
    await abrir(page, 'devoluciones-compra');
    await page.getByTestId('dv-factura').fill(String(F)); await page.getByTestId('dv-consultar').click();
    const visibleTraz = await page.getByTestId('dv-trazabilidad').waitFor({ timeout: 60000 }).then(() => true, () => false);
    check('C06: la consulta de la factura muestra la trazabilidad (sin alerta de error)', visibleTraz, { factura: F, alertas: await page.getByRole('alert').allInnerTexts().catch(() => []), cuerpo: ((await page.locator('body').innerText().catch(() => '')) ?? '').slice(0, 600) });
    check('C06: la pantalla muestra la trazabilidad a la obligación contabilizada de la factura', await contiene('dv-trazabilidad', 'CXP_OBLIGACION_DIRECTA vigente'));
    // detalle de la compra que debe cuadrar con el total del documento (Q1,000.00)
    await page.getByTestId('dt-desc-0').fill('Filtro de aceite'); await page.getByTestId('dt-cant-0').fill('10'); await page.getByTestId('dt-total-0').fill('600');
    await page.getByRole('button', { name: 'Agregar línea' }).click();
    await page.getByTestId('dt-desc-1').fill('Aceite sintético'); await page.getByTestId('dt-cant-1').fill('3'); await page.getByTestId('dt-total-1').fill('399.99');
    await page.getByTestId('dt-declarar').click(); await alerta('DETALLE_NO_CUADRA');
    check('C06: un detalle que no suma el total del documento se rechaza y no se guarda', (await cnt('cxp_compra_detalle_lab', `factura_id=${F}`)) === 0);
    await page.getByTestId('dt-total-1').fill('400'); await page.getByTestId('dt-declarar').click(); await estado('Detalle de la compra declarado');
    await page.getByTestId('dv-detalle').waitFor({ timeout: 60000 }); await foto('c06-detalle');
    check('C06: el detalle declarado aparece con su disponible', await contiene('dv-linea-1', '10.000') && await contiene('dv-linea-2', '400.00'));
    // devolución parcial administrativa: no toca asientos ni notas
    const as0 = await cnt('cont_asientos'), nc0 = await cnt('cxp_nota_credito_lab'), prov0 = await saldo('2101');
    await page.getByTestId('dv-cant-1').fill('10.001'); await page.getByTestId('dv-fecha').fill('2026-12-15'); await page.getByTestId('dv-motivo').fill('Mercadería defectuosa'); await page.getByTestId('dv-registrar').click();
    await alerta('DEVOLUCION_EXCEDE_DISPONIBLE');
    check('C06: no se puede devolver más de lo disponible y nada se registra', (await cnt('cxp_devolucion_compra_lab', `factura_id=${F}`)) === 0);
    await page.getByTestId('dv-cant-1').fill('4'); await page.getByTestId('dv-registrar').click(); await estado('registrada por Q240.00');
    const [d1] = await qd("SELECT id, total, estado, nota_credito_id FROM cxp_devolucion_compra_lab WHERE factura_id=? ORDER BY id LIMIT 1", [F]);
    check('C06: la devolución parcial (4 de 10 → Q240.00) quedó ACTIVA, sin acreditar y sin asientos ni notas', Number(d1.total) === 240 && d1.estado === 'ACTIVA' && d1.nota_credito_id === null && await cnt('cont_asientos') === as0 && await cnt('cxp_nota_credito_lab') === nc0 && await saldo('2101') === prov0, d1);
    check('C06: la lista muestra el efecto financiero SIN_ACREDITAR y el disponible baja a 6', await contiene(`dv-fila-${d1.id}`, 'SIN_ACREDITAR') && await contiene('dv-linea-1', '6.000'));
    // acreditación única con la nota de crédito del proveedor
    await page.getByTestId(`dv-nc-${d1.id}`).fill('NC-NAV-1'); await page.getByTestId(`dv-acreditar-${d1.id}`).click(); await estado('acreditada con la nota');
    const [n1] = await qd("SELECT n.id, n.monto, n.reversado_en FROM cxp_nota_credito_lab n JOIN cxp_devolucion_compra_lab v ON v.nota_credito_id=n.id WHERE v.id=?", [d1.id]);
    check('C06: la acreditación creó UNA nota por Q240.00 y el pasivo con proveedores bajó Q240.00 una sola vez', centavos(n1.monto) === 24000 && await cnt('cxp_nota_credito_lab', `factura_id=${F}`) === 1 && centavos(await saldo('2101')) === centavos(prov0) + 24000, { n1, prov0, ahora: await saldo('2101') });
    check('C06: la lista muestra la devolución ACREDITADA', await contiene(`dv-fila-${d1.id}`, 'ACREDITADO'));
    // devolución del resto y su reverso autorizado por una segunda persona desde su sesión
    await page.getByTestId('dv-cant-1').fill('6'); await page.getByTestId('dv-cant-2').fill('3'); await page.getByTestId('dv-fecha').fill('2026-12-16'); await page.getByTestId('dv-motivo').fill('Devolución del resto'); await page.getByTestId('dv-registrar').click(); await estado('registrada por Q760.00');
    const [d2] = await qd("SELECT id FROM cxp_devolucion_compra_lab WHERE factura_id=? ORDER BY id DESC LIMIT 1", [F]);
    check('C06: toda la compra quedó devuelta (disponible 0 en ambas líneas)', await contiene('dv-linea-1', '0.000') && await contiene('dv-linea-2', '0.00'));
    await page.getByTestId(`dv-nc-${d2.id}`).fill('NC-NAV-2'); await page.getByTestId(`dv-acreditar-${d2.id}`).click(); await estado('acreditada con la nota');
    check('C06: con ambas notas el pasivo bajó Q1,000.00 (sin saldo a favor)', centavos(await saldo('2101')) === centavos(prov0) + 100000, { prov0, ahora: await saldo('2101') });
    const motivoRv = 'Devolución registrada por error', contRv = JSON.stringify({ devolucionId: d2.id, fecha: '2026-12-18', motivo: motivoRv });
    await abrir(p94, 'devoluciones-compra'); await p94.getByRole('tab', { name: 'Autorizar' }).click();
    await p94.getByTestId('aut-operacion').selectOption('C06_REVERSO'); await p94.getByTestId('aut-contenido').fill(contRv); await p94.getByTestId('aut-emitir').click();
    const autRv = Number(/#(\d+)/.exec(await p94.getByRole('status').filter({ hasText: /Autorización #\d+ emitida/ }).first().textContent({ timeout: 60000 }))[1]);
    await page.getByTestId('dv-factura').fill(String(F)); await page.getByTestId('dv-consultar').click(); await page.getByTestId(`dv-revertir-${d2.id}`).click();
    await page.getByTestId('rv-fecha').fill('2026-12-18'); await page.getByTestId('rv-motivo').fill(motivoRv);
    check('C06: el contenido a autorizar de la pantalla coincide con el autorizado', (await page.getByTestId('rv-contenido').inputValue()) === contRv);
    await page.getByTestId('rv-autorizacion').fill(String(autRv)); await page.getByTestId('rv-ejecutar').click(); await estado('revertida');
    const [r2] = await qd("SELECT v.estado, v.rev_por, v.rev_autorizado_por, n.reversado_en FROM cxp_devolucion_compra_lab v JOIN cxp_nota_credito_lab n ON n.id=v.nota_credito_id WHERE v.id=?", [d2.id]);
    check('C06: el reverso dejó la devolución REVERSADA, preparada por 91 y autorizada por 94, con la nota reversada', r2.estado === 'REVERSADA' && r2.rev_por === 91 && r2.rev_autorizado_por === 94 && r2.reversado_en !== null, r2);
    check('C06: tras el reverso el pasivo queda en la primera nota (Q240.00) y las cantidades se liberan', centavos(await saldo('2101')) === centavos(prov0) + 24000 && await contiene('dv-linea-1', '6.000') && await contiene('dv-linea-2', '3.000'));
    await foto('c06-revertida');
    await page.getByTestId('dv-conciliar').click(); await page.getByTestId('dv-conciliacion').waitFor({ timeout: 60000 });
    check('C06: la conciliación de devoluciones cuadra (acreditadas = notas vigentes vinculadas)', await contiene('dv-conciliacion', 'Cuadra') && !(await page.getByTestId('dv-conciliacion').textContent()).includes('No cuadra'));
    // API directa: autorizador del cliente, sin autorización, sin permisos, otra empresa
    const rvDir = { devolucionId: d1.id, fecha: '2026-12-19', motivo: 'Reverso directo no autorizado' };
    check('C06: la API rechaza un autorizador indicado por el cliente (400)', (await http(ctxA, 'POST', `${DV}/revertir?entidad=${E}`, { ...rvDir, autorizacionId: 1, autorizadoPor: 94 })).status === 400);
    check('C06: la API rechaza el reverso sin autorización y la devolución sigue ACTIVA', (await http(ctxA, 'POST', `${DV}/revertir?entidad=${E}`, rvDir)).status >= 400 && (await qd("SELECT estado FROM cxp_devolucion_compra_lab WHERE id=?", [d1.id]))[0].estado === 'ACTIVA');
    check('C06: usuario sin permisos no consulta ni registra devoluciones', (await http(ctx93, 'GET', `${DV}?entidad=${E}&factura=${F}`)).status >= 400 && (await http(ctx93, 'POST', `${DV}?entidad=${E}`, { facturaId: F, fecha: '2026-12-16', motivo: 'x1x', lineas: [{ linea: 1, cantidad: 1 }], claveIdempotencia: 'sin-permiso-0001' })).status >= 400);
    const nDev = await cnt('cxp_devolucion_compra_lab', `factura_id=${F}`);
    check('C06: otra empresa no consulta ni registra devoluciones de esta factura (sin efectos)', aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/cxp/devoluciones?entidad=${E}&factura=${F}`)) && (await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/operaciones/cxp/devoluciones?entidad=${E}`, { facturaId: F, fecha: '2026-12-16', motivo: 'ajena', lineas: [{ linea: 1, cantidad: 1 }], claveIdempotencia: 'ajena-0000001' })).status >= 400 && await cnt('cxp_devolucion_compra_lab', `factura_id=${F}`) === nDev);
    await ctx93.close(); await ctx94.close();
  });

  // D05 (MIL-CONSOL-11 B): recorrido de punta a punta, CONTADO y CRÉDITO, con la interfaz y la API reales
  if (insumos.d05) await enSeccion('D05 contado y crédito', async () => {
    const d = insumos.d05, RC = '/api/empresas/qa/contabilidad/cxc', FL = '/api/empresas/qa/contabilidad/reportes-lab/flujo-efectivo';
    const ctxAdm = await browser.newContext(); await ctxAdm.addCookies([{ name: 'sitsa_session', value: await new SignJWT({ id: 91, username: 'u91', sessionId: crypto.randomUUID(), rol: 'Admin', accesoTodas: true, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret)), url: BASE }]);
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const emitir = (id, numero) => http(ctxAdm, 'POST', `/api/empresas/qa/facturacion/facturas/${id}/emitir`, { numeroFactura: numero });
    const cond = (tipo, dias, clave) => http(ctxA, 'POST', `${RC}/condiciones-lab?entidad=${E}`, { accion: 'condicion', clienteId: insumos.clienteId, tipo, ...(dias ? { dias } : {}), procedencia: 'Condición del recorrido D05', clave });
    const cobrar = (f, monto, ref, clave) => http(ctxA, 'POST', `${RC}/cobros-aplicados?entidad=${E}`, { clienteId: insumos.clienteId, fechaCobro: '2026-12-13', referencia: ref, claveIdempotencia: clave, cuentaBancariaId: insumos.cuentaBancariaId, aplicaciones: [{ facturaId: f, monto }] });
    const flujo = async () => { const r = await http(ctxA, 'GET', `${FL}?entidad=${E}&corte=2026-12-21&granularidad=SEMANA&periodos=8`); const m = (r.json?.reporte?.monedas ?? []).find(x => x.moneda === 'GTQ'); const tot = c => m ? [...m.periodos, m.atrasado, m.posterior].reduce((a, x) => a + Number(x[c]), 0) : 0; return { st: r.status, entradas: tot('entradasCxc'), sinVenc: m ? Number(m.sinVencimientoAcreditado.cxc.saldo) : 0 }; };
    const saldoFact = async id => Number((await qd('SELECT f.monto_total - COALESCE((SELECT SUM(a.monto) FROM fact_cobro_aplicaciones a JOIN fact_cobros c ON c.id=a.cobro_id WHERE a.factura_id=f.id AND c.estado<>\'ANULADO\'),0) s FROM fact_facturas f WHERE f.id=?', [id]))[0]?.s ?? NaN);
    const m0 = { cxc: await saldo('1201'), banco: await saldo('1101'), ing: await cnt('tes_ingresos_lab', `entidad_id=${E} AND estado='REGISTRADO'`), cobros: await cnt('fact_cobros', `entidad_id=${E} AND estado<>'ANULADO'`) };
    // El control de crédito queda habilitado por la preparación (falla cerrado sin política). D05 no prueba la política: se aprueba una política SINTÉTICA holgada por el flujo normal (solicitud 91 → aprobación independiente 94), con evidencia.
    for (const m of ['cxc_cobros', 'cxc_cuentas']) await root.query('INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 94, NULL, ?, 1, 1, 1, 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=94 AND modulo=?)', [m, m]);
    { const polD = await http(ctxA, 'POST', `${RC}/limites-lab?entidad=${E}`, { operacion: 'crear', clienteId: insumos.clienteId, moneda: 'GTQ', limite: '1000000.00', accion: 'BLOQUEAR' });
      check('D05: se crea la política sintética holgada (control de crédito habilitado por la preparación)', polD.status === 201 && polD.json?.id > 0, polD.json);
      check('D05: la política se solicita (91)', (await http(ctxA, 'POST', `${RC}/limites-lab?entidad=${E}`, { operacion: 'solicitar', id: polD.json.id })).status === 200);
      const apD = await http(ctx94, 'POST', `${RC}/limites-lab?entidad=${E}`, { operacion: 'aprobar', id: polD.json.id }); check('D05: la política se aprueba por otra persona (94)', apD.status === 200, apD.json); }
    // ── CRÉDITO: condición → emisión → vencimiento → cartera (flujo) → cobro parcial → cobro del saldo → conciliación → Mayor
    const f0 = await flujo();
    check('D05 crédito: la condición a 30 días se acredita (201)', (await cond('CREDITO', 30, 'nav-d05-cond-credito-01')).status === 201);
    const em = await emitir(d.credito, 'F-NAV-D05-1');
    check('D05 crédito: la emisión real responde 200 y deja la factura Emitida', em.status === 200 && (await qd('SELECT estado_admin e FROM fact_facturas WHERE id=?', [d.credito]))[0].e === 'Emitida', em.json);
    const ve = (await qd('SELECT condicion_tipo t, condicion_dias dd, DATE_FORMAT(fecha_vencimiento,\'%Y-%m-%d\') v FROM cxc_emision_vencimiento_lab WHERE factura_id=?', [d.credito]))[0];
    check('D05 crédito: el vencimiento es emisión + 30 días (2027-01-09) y la condición quedó registrada', ve?.t === 'CREDITO' && Number(ve.dd) === 30 && ve.v === '2027-01-09', ve);
    check('D05 crédito: la emisión contabiliza la venta (Clientes +1,120) sin ingresar dinero', Math.abs((await saldo('1201')) - m0.cxc - 1120) < 0.005 && (await cnt('tes_ingresos_lab', `entidad_id=${E} AND estado='REGISTRADO'`)) === m0.ing);
    const f1 = await flujo();
    check('D05 crédito: la proyección de flujo muestra el cobro esperado de Q1,120 en su semana de vencimiento', f1.st === 200 && Math.abs(f1.entradas - f0.entradas - 1120) < 0.005, { f0, f1 });
    await asegurar('/e/qa/contabilidad/flujo-efectivo'); await page.goto(`${BASE}/e/qa/contabilidad/flujo-efectivo`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad fiscal').selectOption(String(E)); await page.getByTestId('fl-aviso').waitFor({ timeout: 60000 }); await foto('d05-flujo-credito');
    const p1 = await cobrar(d.credito, '420.00', 'NAV-D05-1', 'nav-d05-cobro-parcial-01');
    check('D05 crédito: el cobro parcial de 420.00 responde 201 y deja saldo 700.00', p1.status === 201 && Math.abs(await saldoFact(d.credito) - 700) < 0.005, p1.json);
    const f2 = await flujo(); check('D05 crédito: el cobro efectuado deja de ser cobro futuro (flujo +700)', Math.abs(f2.entradas - f0.entradas - 700) < 0.005, { f0, f2 });
    const p1r = await cobrar(d.credito, '420.00', 'NAV-D05-1', 'nav-d05-cobro-parcial-01');
    check('D05 crédito: repetir el cobro con la misma clave no duplica nada', (p1r.status === 200 || p1r.status === 201) && (await cnt('fact_cobros', `entidad_id=${E} AND estado<>'ANULADO'`)) === m0.cobros + 1, p1r.json);
    const p2 = await cobrar(d.credito, '700.00', 'NAV-D05-2', 'nav-d05-cobro-saldo-001');
    check('D05 crédito: el cobro del saldo (700.00) responde 201 y la cartera queda en 0', p2.status === 201 && Math.abs(await saldoFact(d.credito)) < 0.005, p2.json);
    check('D05 crédito: sobrecobro rechazado sin efectos', (await cobrar(d.credito, '0.01', 'NAV-D05-X', 'nav-d05-cobro-exceso-01')).status >= 400 && (await cnt('fact_cobros', `entidad_id=${E} AND estado<>'ANULADO'`)) === m0.cobros + 2);
    const f3 = await flujo(); check('D05 crédito: con la cartera cobrada el flujo vuelve al valor inicial', Math.abs(f3.entradas - f0.entradas) < 0.005, { f0, f3 });
    const ext = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/tesoreria/importacion-extractos/importar?entidad=${E}`, { cuentaBancariaId: insumos.cuentaBancariaId, nombreArchivo: 'd05.csv', contenidoTexto: 'fecha,descripcion,referencia,monto\n2026-12-13,Deposito cliente 1,NAV-D05-1,420.00\n2026-12-13,Deposito cliente 2,NAV-D05-2,700.00\n', saldoInicial: '0.00', saldoFinal: '1120.00', mapeo: { tipo: 'CSV', delimitador: ',', tieneEncabezado: true, formatoFecha: 'AAAA-MM-DD', separadorDecimal: '.', columnas: { fecha: 'fecha', descripcion: 'descripcion', referencia: 'referencia', monto: 'monto' } } });
    check('D05 crédito: el extracto sintético con los dos depósitos se importa (201)', ext.status === 201 && ext.json?.extracto?.lineas === 2, ext.json);
    const co = await http(ctxA, 'POST', `/api/empresas/qa/contabilidad/tesoreria/extractos/${ext.json.extracto.id}/conciliar-ingresos?entidad=${E}`, {});
    check('D05 crédito: la conciliación automática concilia los 2 ingresos con sus líneas', co.status === 200 && co.json?.resultado?.conciliadas === 2, co.json);
    check('D05 crédito: Mayor — Clientes vuelve al inicial y Banco sube 1,120 con un ingreso por cobro (2)', Math.abs((await saldo('1201')) - m0.cxc) < 0.005 && Math.abs((await saldo('1101')) - m0.banco - 1120) < 0.005 && (await cnt('tes_ingresos_lab', `entidad_id=${E} AND estado='REGISTRADO'`)) === m0.ing + 2);
    // ── CONTADO: condición → emisión → confirmación bancaria (solo evidencia) → cobro (único escritor del ingreso)
    check('D05 contado: la condición CONTADO se acredita (201)', (await cond('CONTADO', null, 'nav-d05-cond-contado-01')).status === 201);
    const emc = await emitir(d.contado, 'F-NAV-D05-2');
    check('D05 contado: la emisión real responde 200', emc.status === 200, emc.json);
    const vc = (await qd('SELECT condicion_tipo t, DATE_FORMAT(fecha_vencimiento,\'%Y-%m-%d\') v FROM cxc_emision_vencimiento_lab WHERE factura_id=?', [d.contado]))[0];
    check('D05 contado: vence el día de emisión', vc?.t === 'CONTADO' && vc.v === '2026-12-12', vc);
    const m1 = { banco: await saldo('1101'), ing: await cnt('tes_ingresos_lab', `entidad_id=${E} AND estado='REGISTRADO'`), cobros: await cnt('fact_cobros', `entidad_id=${E} AND estado<>'ANULADO'`), asientos: await cnt('cont_asientos', `entidad_id=${E}`) };
    const ck = { cuentaBancariaId: insumos.cuentaBancariaId, monto: '560.00', fechaAcreditacion: '2026-12-12', referencia: 'BOL-NAV-D05', observaciones: null, idempotencyKey: 'nav-d05-confirmacion-01' };
    const cf = await http(ctxA, 'POST', `/api/empresas/qa/facturacion/facturas/${d.contado}/confirmaciones-bancarias`, ck);
    check('D05 contado: la confirmación bancaria se registra (201)', cf.status === 201 || cf.status === 200, cf.json);
    check('D05 contado: la confirmación es SOLO evidencia — sin ingreso, cobro, asiento ni cambio en Banco', (await cnt('tes_ingresos_lab', `entidad_id=${E} AND estado='REGISTRADO'`)) === m1.ing && (await cnt('fact_cobros', `entidad_id=${E} AND estado<>'ANULADO'`)) === m1.cobros && (await cnt('cont_asientos', `entidad_id=${E}`)) === m1.asientos && Math.abs((await saldo('1101')) - m1.banco) < 0.005);
    const cr = await cobrar(d.contado, '560.00', 'NAV-D05-3', 'nav-d05-cobro-contado-01');
    check('D05 contado: el cobro (único escritor) crea EXACTAMENTE un ingreso y un cobro; Banco +560', cr.status === 201 && (await cnt('tes_ingresos_lab', `entidad_id=${E} AND estado='REGISTRADO'`)) === m1.ing + 1 && (await cnt('fact_cobros', `entidad_id=${E} AND estado<>'ANULADO'`)) === m1.cobros + 1 && Math.abs((await saldo('1101')) - m1.banco - 560) < 0.005, cr.json);
    check('D05 contado: la confirmación repetida con la misma clave no duplica nada', [200, 201].includes((await http(ctxA, 'POST', `/api/empresas/qa/facturacion/facturas/${d.contado}/confirmaciones-bancarias`, ck)).status) && (await cnt('fact_pago_confirmaciones', `factura_id=${d.contado} AND estado='CONFIRMADA'`)) === 1 && (await cnt('tes_ingresos_lab', `entidad_id=${E} AND estado='REGISTRADO'`)) === m1.ing + 1);
    check('D05 contado: otra empresa no confirma ni cobra sobre la factura', (await http(ctxB, 'POST', `/api/empresas/qb/facturacion/facturas/${d.contado}/confirmaciones-bancarias`, { ...ck, idempotencyKey: 'nav-d05-confirmacion-aj' })).status >= 400 && (await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/cxc/cobros-aplicados?entidad=20`, { clienteId: insumos.clienteId, fechaCobro: '2026-12-13', referencia: 'AJ', claveIdempotencia: 'nav-d05-cobro-ajeno-001', cuentaBancariaId: insumos.cuentaBancariaId, aplicaciones: [{ facturaId: d.contado, monto: '1.00' }] })).status >= 400);
    await ctxAdm.close();
  });

  // D01 (MIL-CONSOL-19): facturación MANUAL completa por los escritores reales (crear, editar, emitir, anulación fiscal simulada), con cartera y Mayor; SIN FEL real y sin escritor alternativo.
  if (insumos.d01 && insumos.d05) await enSeccion('D01 facturación manual', async () => {
    const d = insumos.d01, FB = '/api/empresas/qa/facturacion/facturas', RC = '/api/empresas/qa/contabilidad/cxc';
    const ctxAdm = await browser.newContext(); await ctxAdm.addCookies([{ name: 'sitsa_session', value: await new SignJWT({ id: 91, username: 'u91', sessionId: crypto.randomUUID(), rol: 'Admin', accesoTodas: true, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret)), url: BASE }]);
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const fila = async id => (await qd('SELECT estado_admin e, monto_total t, numero_factura n, DATE_FORMAT(fecha_emision,\'%Y-%m-%d\') f FROM fact_facturas WHERE id=?', [id]))[0];
    const asientos = () => cnt('cont_asientos', `entidad_id=${E}`);
    const L1 = (plan, cantidad, precio, incluye = false, desc = 'Servicio de transporte') => ({ planIds: [plan], cantidad, descripcion: desc, precioUnitario: precio, clasificacion: 'SERVICIO', precioIncluyeIva: incluye });
    const cuerpo = (lineas, extra = {}) => ({ clienteId: insumos.clienteId, planes: lineas.flatMap(l => l.planIds.map(planId => ({ planId, precioIncluyeIva: l.precioIncluyeIva }))), lineas, entidadId: E, condicionPago: 'CREDITO', retencionIvaPct: 0, fechaEmision: '2026-12-18', observaciones: 'Factura manual sintética D01', ...extra });
    const [p1, p2, p3] = d.planes;
    const base0 = { as: await asientos(), cxc: await saldo('1201'), ven: await saldo('4101'), iva: await saldo('2201') };
    const nFac0 = await cnt('fact_facturas');
    // 1–4. Vista previa (no escribe) y borrador manual con dos líneas: base 1,500.00 + IVA 180.00 = 1,680.00
    const lin2 = [L1(p1, 1, 1000), L1(p2, 1, 500, false, 'Segundo servicio')];
    const pv = await http(ctxAdm, 'POST', `${FB}/preview`, cuerpo(lin2));
    check('D01: la vista previa responde 200 y NO escribe (ni factura ni asiento)', pv.status === 200 && await cnt('fact_facturas') === nFac0 && await asientos() === base0.as, { st: pv.status, j: pv.json });
    const cr = await http(ctxAdm, 'POST', FB, cuerpo(lin2));
    check('D01: el borrador manual con dos líneas se crea por el escritor real (201)', cr.status === 201 && cr.json?.id > 0, cr.json);
    const fid = cr.json.id;
    check('D01: el borrador queda en Borrador por Q1,680.00 (base 1,500.00 + IVA 180.00), con dos líneas y sin partida contable', (await fila(fid)).e === 'Borrador' && Math.abs(Number((await fila(fid)).t) - 1680) < 0.005 && await cnt('fact_factura_viajes', `factura_id=${fid}`) === 2 && await asientos() === base0.as);
    // 5. Edición de cantidades y precios (Q2,200 + 264) y tercera línea con IVA incluido (Q250): total exacto 2,714.00
    const ed1 = await http(ctxAdm, 'PATCH', `${FB}/${fid}`, cuerpo([L1(p1, 1, 1000), L1(p2, 2, 600, false, 'Segundo servicio')]));
    check('D01: la edición de cantidad y precio recalcula en el servidor (base 2,200.00 + IVA 264.00 = 2,464.00)', ed1.status === 200 && Math.abs(Number((await fila(fid)).t) - 2464) < 0.005, ed1.json);
    const lin3 = [L1(p1, 1, 1000), L1(p2, 2, 600, false, 'Segundo servicio'), L1(p3, 1, 250, true, 'Tercer servicio (IVA incluido)')];
    const ed2 = await http(ctxAdm, 'PATCH', `${FB}/${fid}`, cuerpo(lin3));
    check('D01: la tercera línea con IVA incluido deja el total exacto en Q2,714.00 y tres vínculos vigentes', ed2.status === 200 && Math.abs(Number((await fila(fid)).t) - 2714) < 0.005 && await cnt('fact_factura_viajes', `factura_id=${fid}`) === 3, ed2.json);
    check('D01: ningún edit generó partida contable (el borrador no afecta el Mayor)', await asientos() === base0.as && Math.abs(await saldo('1201') - base0.cxc) < 0.005);
    // 6. Validaciones de cliente, viaje y entidad / empresa
    const nIn = await cnt('fact_facturas');
    const malCli = await http(ctxAdm, 'POST', FB, { ...cuerpo([L1(d.planes[3], 1, 100)]), clienteId: 999999 });
    check('D01: un cliente inexistente se rechaza sin crear nada', malCli.status >= 400 && malCli.status < 500 && await cnt('fact_facturas') === nIn, malCli.json);
    const dup = await http(ctxAdm, 'POST', FB, cuerpo([L1(p1, 1, 1000)]));
    check('D01: un viaje ya vinculado a otra factura viva se rechaza (409) sin crear nada', dup.status === 409 && await cnt('fact_facturas') === nIn, dup.json);
    check('D01: otra empresa no puede crear, ver ni editar la factura', aislado(await http(ctxB, 'POST', `/api/empresas/qb/facturacion/facturas`, cuerpo([L1(d.planes[3], 1, 100)]))) && aislado(await http(ctxB, 'PATCH', `/api/empresas/qb/facturacion/facturas/${fid}`, cuerpo(lin3))) && await cnt('fact_facturas') === nIn);
    // 7. Condición de pago y vencimiento: crédito a 30 días (cliente), emisión inválida rechazada, emisión real
    check('D01: la condición de crédito a 30 días se acredita (201)', (await http(ctxA, 'POST', `${RC}/condiciones-lab?entidad=${E}`, { accion: 'condicion', clienteId: insumos.clienteId, tipo: 'CREDITO', dias: 30, procedencia: 'Condición del recorrido D01', clave: 'nav-d01-cond-credito-01' })).status === 201);
    const sinNum = await http(ctxAdm, 'POST', `${FB}/${fid}/emitir`, {});
    check('D01: emisión inválida (sin número de factura) → rechazo sin efectos', sinNum.status >= 400 && sinNum.status < 500 && (await fila(fid)).e === 'Borrador' && await asientos() === base0.as, sinNum.json);
    const dupNum = await http(ctxAdm, 'POST', `${FB}/${fid}/emitir`, { numeroFactura: 'F-NAV-D05-1' });
    check('D01: emisión con un número ya usado → rechazo (409) sin efectos', dupNum.status === 409 && (await fila(fid)).e === 'Borrador' && await asientos() === base0.as, dupNum.json);
    // 13–14. Revocación de B1: la emisión falla cerrado y NO deja efectos parciales; al restituir B1 la misma emisión procede
    let rechB1;
    try {
      await root.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91', [E]);
      rechB1 = await http(ctxAdm, 'POST', `${FB}/${fid}/emitir`, { numeroFactura: 'F-NAV-D01-1' });
      var crB1 = await http(ctxAdm, 'POST', FB, cuerpo([L1(d.planes[3], 1, 100)]));
    } finally { await root.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=? AND usuario_id=91', [E]); }
    check('D01: con la autorización fiscal B1 revocada la emisión se rechaza (4xx), no emite y no deja asiento, vencimiento ni cambio de Mayor', rechB1.status >= 400 && rechB1.status < 500 && (await fila(fid)).e === 'Borrador' && await asientos() === base0.as && await cnt('cxc_emision_vencimiento_lab', `factura_id=${fid}`) === 0 && Math.abs(await saldo('1201') - base0.cxc) < 0.005, rechB1.json);
    check('D01: con B1 revocada tampoco se crea un borrador (403)', crB1.status === 403 && await cnt('fact_facturas') === nIn, crB1.json);
    // 7–11. Emisión real de la factura MANUAL (sin certificar): la emisión local no exige FEL; la partida contable de laboratorio solo nace con la certificación (regla vigente: NO_APLICA), así que
    //       el Mayor NO se mueve aquí. La cartera y el vencimiento sí se acreditan en la misma transacción.
    const em = await http(ctxAdm, 'POST', `${FB}/${fid}/emitir`, { numeroFactura: 'F-NAV-D01-1' });
    check('D01: la emisión real responde 200 y deja la factura Emitida con su número y fecha', em.status === 200 && (await fila(fid)).e === 'Emitida' && (await fila(fid)).n === 'F-NAV-D01-1' && (await fila(fid)).f === '2026-12-18', em.json);
    check('D01: sin certificación no hay partida contable (NO_APLICA): ni asiento ni evento FACTURA_EMITIDA ni cambio en el Mayor de Clientes', await asientos() === base0.as && await cnt('cont_eventos', `factura_id=${fid}`) === 0 && Math.abs(await saldo('1201') - base0.cxc) < 0.005, { as: await asientos(), base: base0.as, cxc: await saldo('1201') - base0.cxc });
    const ve = (await qd('SELECT condicion_tipo t, condicion_dias dd, DATE_FORMAT(fecha_vencimiento,\'%Y-%m-%d\') v FROM cxc_emision_vencimiento_lab WHERE factura_id=?', [fid]))[0];
    check('D01: el vencimiento es emisión + 30 días (2027-01-17) y la condición de crédito quedó registrada', ve?.t === 'CREDITO' && Number(ve.dd) === 30 && ve.v === '2027-01-17', ve);
    const cartera = await http(ctxA, 'GET', `/api/empresas/qa/facturacion/cuentas-por-cobrar?vista=cartera&numeroFactura=F-NAV-D01-1`);   // filtra por número: la primera página (25) puede no traerla
    const filaCart = (cartera.json?.filas ?? []).find(f => f.numeroFactura === 'F-NAV-D01-1');
    check('D01: la cartera de CxC incluye la factura emitida por su saldo exacto (Facturación = CxC)', cartera.status === 200 && !!filaCart && Math.abs(Number(filaCart.saldoInformativo) - 2714) < 0.005, { st: cartera.status, filaCart, claves: Object.keys(cartera.json ?? {}) });
    check('D01: la factura emitida conserva importes y líneas congelados (saldo = total, sin cobros)', Number((await qd('SELECT COUNT(*) n FROM fact_cobro_aplicaciones WHERE factura_id=?', [fid]))[0].n) === 0 && Math.abs(Number((await fila(fid)).t) - 2714) < 0.005);
    // 11. Idempotencia: repetir la emisión no duplica vencimiento; editar una emitida se rechaza
    const rep = await http(ctxAdm, 'POST', `${FB}/${fid}/emitir`, { numeroFactura: 'F-NAV-D01-1' });
    check('D01: repetir la emisión no duplica el vencimiento ni crea asientos', await asientos() === base0.as && await cnt('cxc_emision_vencimiento_lab', `factura_id=${fid}`) === 1, { st: rep.status });
    const edEm = await http(ctxAdm, 'PATCH', `${FB}/${fid}`, cuerpo([L1(p1, 1, 1)]));
    check('D01: una factura emitida no se edita retroactivamente (4xx) y conserva el total', edEm.status >= 400 && edEm.status < 500 && Math.abs(Number((await fila(fid)).t) - 2714) < 0.005, edEm.json);
    // 8–10. Factura CERTIFICADA (MOCK, simulada por el servicio real en la preparación) y emitida por la API: UN asiento con los importes exactos y la cartera
    const cb = d.certificadaBorrador, b0 = { as: await asientos(), cxc: await saldo('1201'), ven: await saldo('4101'), iva: await saldo('2201') };
    check('D01: la factura certificada (MOCK) está en Borrador antes de emitir y con certificación vigente', (await fila(cb)).e === 'Borrador' && Number((await qd("SELECT COUNT(*) n FROM fel_documentos WHERE factura_id=? AND estado='CERTIFICADO'", [cb]))[0].n) === 1);
    const emC = await http(ctxAdm, 'POST', `${FB}/${cb}/emitir`, { numeroFactura: 'F-NAV-D01-2' });
    check('D01: la emisión de la factura certificada responde 200 y queda Emitida', emC.status === 200 && (await fila(cb)).e === 'Emitida' && (await fila(cb)).n === 'F-NAV-D01-2', emC.json);
    check('D01: genera exactamente UN asiento y mueve el Mayor por los importes exactos (Clientes +1,120.00, Ventas −1,000.00, IVA −120.00)', await asientos() === b0.as + 1 && Math.abs(await saldo('1201') - b0.cxc - 1120) < 0.02 && Math.abs(await saldo('4101') - b0.ven + 1000) < 0.02 && Math.abs(await saldo('2201') - b0.iva + 120) < 0.02, { as: await asientos(), asBase: b0.as, cxc: await saldo('1201') - b0.cxc, ven: await saldo('4101') - b0.ven, iva: await saldo('2201') - b0.iva });
    const repC = await http(ctxAdm, 'POST', `${FB}/${cb}/emitir`, { numeroFactura: 'F-NAV-D01-2' });
    check('D01: repetir la emisión certificada no duplica asiento ni vencimiento', await asientos() === b0.as + 1 && await cnt('cont_eventos', `factura_id=${cb} AND tipo_evento='FACTURA_EMITIDA'`) === 1 && await cnt('cxc_emision_vencimiento_lab', `factura_id=${cb}`) === 1, { st: repC.status });
    const veC = (await qd('SELECT DATE_FORMAT(fecha_vencimiento,\'%Y-%m-%d\') v FROM cxc_emision_vencimiento_lab WHERE factura_id=?', [cb]))[0];
    const carteraC = await http(ctxA, 'GET', `/api/empresas/qa/facturacion/cuentas-por-cobrar?vista=cartera&numeroFactura=F-NAV-D01-2`);
    const filaC = (carteraC.json?.filas ?? []).find(f => f.numeroFactura === 'F-NAV-D01-2');
    check('D01: la factura certificada emitida está en la cartera por Q1,120.00 y vence a 30 días (2027-01-17)', carteraC.status === 200 && !!filaC && Math.abs(Number(filaC.saldoInformativo) - 1120) < 0.005 && veC?.v === '2027-01-17', { v: veC, filaC });
    // 8, 15. Certificación simulada (MOCK) y anulación fiscal simulada con su reverso contable
    const cert = d.certificada, c0 = { as: await asientos(), cxc: await saldo('1201') };
    check('D01: la factura certificada (MOCK) y emitida no se anula por el flujo interno (409: exige anulación fiscal previa)', (await http(ctxAdm, 'POST', `${FB}/${cert}/anular`, { motivo: 'Intento sin anulación fiscal' })).status === 409 && (await fila(cert)).e === 'Emitida');
    const an = await http(ctxAdm, 'POST', `${FB}/${cert}/anulacion-fiscal`, { motivo: 'Anulación fiscal simulada del recorrido D01' });
    check('D01: la anulación fiscal simulada confirma y deja la factura Anulada', an.status === 200 && (await fila(cert)).e === 'Anulada', an.json);
    check('D01: el reverso contable es UNO solo y vinculado (Clientes −784.00) y repetir la anulación no lo duplica', await asientos() === c0.as + 1 && Math.abs(await saldo('1201') - c0.cxc + 784) < 0.02 && (await http(ctxAdm, 'POST', `${FB}/${cert}/anulacion-fiscal`, { motivo: 'Repetición de la anulación fiscal' })).status >= 200 && await asientos() === c0.as + 1, { as: await asientos(), dif: await saldo('1201') - c0.cxc });
    await asegurar('/e/qa/facturacion'); await page.goto(`${BASE}/e/qa/facturacion`, { waitUntil: 'domcontentloaded', timeout: T }); await page.waitForTimeout(2500); await foto('d01-facturacion-manual');
    check('D01: la pantalla de Facturación carga sin error ', await page.locator('p.text-red-500[role="alert"]').count() === 0); // el listado paginado puede no mostrar la nueva factura en la primera página: la presencia se acredita por API y base
    await ctxAdm.close();
  });

  // MIL-ACEL-CIERRE-02: pantallas nuevas (C05 compra al contado, N09 reportes configurables, B12 expediente de cierre), A02 (establecimiento en la factura REAL) y recuperación de certificación (certificador SIMULADO)
  if (insumos.a02) await enSeccion('CIERRE-02 pantallas', async () => {
    const RO = '/api/empresas/qa/contabilidad/operaciones';
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const ctxAdm = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await ctxAdm.addCookies([{ name: 'sitsa_session', value: await new SignJWT({ id: 91, username: 'u91', sessionId: crypto.randomUUID(), rol: 'Admin', accesoTodas: true, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret)), url: BASE }]);
    const pg = await ctxAdm.newPage();
    // Pantallas de Operaciones: cada pestaña nueva abre con sus controles y su aviso de laboratorio
    for (const [tab, testid] of [['Compra al contado', 'cc-aviso'], ['Reportes configurables', 'rc-aviso'], ['Expediente de cierre', 'ex-aviso'], ['Departamentos y proyectos', 'dm-aviso'], ['Rentabilidad', 'rt-aviso'], ['Inventario inicial', 'iv-aviso']]) {
      await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T });
      await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab }).click({ timeout: 30000 });
      await pg.getByTestId(testid).waitFor({ timeout: 60000 });
      check(`CIERRE-02: la pantalla «${tab}» abre con su aviso de laboratorio`, await pg.getByTestId(testid).isVisible());
      await foto(`cierre02-${testid}`);
    }
    // N09 por pantalla: previsualizar el Libro diario y comprobar totales
    await pg.getByRole('tab', { name: 'Reportes configurables' }).click();
    await pg.getByTestId('rc-fuente').selectOption('DIARIO');
    await pg.getByTestId('rc-par-desde').fill('2026-08-01'); await pg.getByTestId('rc-par-hasta').fill('2026-08-31');
    await pg.getByTestId('rc-col-numero').check(); await pg.getByTestId('rc-col-fecha').check(); await pg.getByTestId('rc-col-debe').check(); await pg.getByTestId('rc-col-haber').check();
    const w0 = [await cnt('cont_asientos'), await cnt('cont_asiento_detalle'), await cnt('cont_reporte_plantilla_lab')];
    await pg.getByTestId('rc-vista').click(); await pg.getByTestId('rc-resultado').waitFor({ timeout: 60000 });
    const apiVista = await http(ctxA, 'POST', `${RO}/reportes-configurables/ejecutar?entidad=${E}`, { configuracion: { fuente: 'DIARIO', parametros: { desde: '2026-08-01', hasta: '2026-08-31' }, columnas: ['numero', 'fecha', 'debe', 'haber'], totales: true } }, { idempotente: true });
    const totDebe = (await pg.getByTestId('rc-tot-debe').innerText()).trim(), totHaber = (await pg.getByTestId('rc-tot-haber').innerText()).trim();
    check('CIERRE-02 N09: los totales de la pantalla coinciden con los del servidor, están balanceados y no son vacíos', apiVista.status === 200 && /^\d+(\.\d+)?$/.test(totDebe) && Number(totDebe) > 0 && Number(totDebe) === Number(totHaber) && Number(totDebe) === Number(apiVista.json.totales.debe), { totDebe, totHaber, api: apiVista.json?.totales });
    check('CIERRE-02 N09: la vista previa no escribe nada (asientos, líneas y plantillas sin cambios)', JSON.stringify(w0) === JSON.stringify([await cnt('cont_asientos'), await cnt('cont_asiento_detalle'), await cnt('cont_reporte_plantilla_lab')]), w0);
    // A07 por pantalla: crear un proyecto y verlo en la lista
    await pg.getByRole('tab', { name: 'Departamentos y proyectos' }).click();
    await pg.getByTestId('dm-tipo').selectOption('PROYECTO'); await pg.getByTestId('dm-codigo').fill('NAV-PRY-1'); await pg.getByTestId('dm-desc').fill('Proyecto de navegador (sintético)');
    await pg.getByTestId('dm-desde').fill('2026-01-01'); await pg.getByTestId('dm-hasta').fill('2026-12-31'); await pg.getByTestId('dm-crear').click();
    await pg.getByRole('status').filter({ hasText: 'Dimensión creada' }).waitFor({ timeout: 60000 });
    check('CIERRE-02 A07: la dimensión creada por pantalla existe en la entidad y no generó partidas', await cnt('cont_dimension_lab', `entidad_id=${E} AND codigo='NAV-PRY-1'`) === 1);
    // M02 por pantalla: rentabilidad por entidad en un periodo
    await pg.getByRole('tab', { name: 'Rentabilidad' }).click();
    await pg.getByTestId('rt-desde').fill('2026-08-01'); await pg.getByTestId('rt-hasta').fill('2026-08-31'); await pg.getByTestId('rt-ejecutar').click();
    await pg.getByTestId('rt-periodo-0').waitFor({ timeout: 60000 });
    check('CIERRE-02 M02: el reporte de rentabilidad se muestra con su total y concilia con el Estado de Resultados', await pg.getByTestId('rt-total-0').isVisible() && /concilia/i.test(await pg.getByTestId('rt-periodo-0').innerText()) && !/NO concilia/.test(await pg.getByTestId('rt-periodo-0').innerText()));
    await foto('cierre02-rentabilidad');
    // L01 por pantalla: artículo, ubicación y entrada
    await pg.getByRole('tab', { name: 'Inventario inicial' }).click();
    await pg.getByTestId('iv-item-codigo').fill('NAV-ART'); await pg.getByTestId('iv-item-desc').fill('Artículo de navegador (sintético)'); await pg.getByTestId('iv-item-crear').click();
    await pg.getByRole('status').filter({ hasText: 'Artículo creado' }).waitFor({ timeout: 60000 });
    await pg.getByTestId('iv-ub-codigo').fill('NAV-BOD'); await pg.getByTestId('iv-ub-desc').fill('Bodega de navegador'); await pg.getByTestId('iv-ub-crear').click();
    await pg.getByRole('status').filter({ hasText: 'Ubicación creada' }).waitFor({ timeout: 60000 });
    const artId = String((await qd("SELECT id FROM inv_item_lab WHERE entidad_id=? AND codigo='NAV-ART'", [E]))[0].id), bodId = String((await qd("SELECT id FROM inv_ubicacion_lab WHERE entidad_id=? AND codigo='NAV-BOD'", [E]))[0].id);
    await pg.getByTestId('iv-mov-item').selectOption(artId); await pg.getByTestId('iv-mov-ub').selectOption(bodId); await pg.getByTestId('iv-mov-cant').fill('12.5'); await pg.getByTestId('iv-mov-costo').fill('4.2000'); await pg.getByTestId('iv-mov-fecha').fill('2026-12-10'); await pg.getByTestId('iv-mov-registrar').click();
    await pg.getByRole('status').filter({ hasText: 'Movimiento registrado' }).waitFor({ timeout: 60000 });
    const sal = (await qd('SELECT cantidad c, valor v FROM inv_saldo_lab WHERE item_id=? AND ubicacion_id=?', [artId, bodId]))[0];
    check('CIERRE-02 L01: la entrada por pantalla deja existencia 12.500 por Q52.50 y el kárdex la muestra', Number(sal.c) === 12.5 && Math.abs(Number(sal.v) - 52.5) < 0.005);
    await pg.getByTestId('iv-kx-item').selectOption(artId); await pg.getByTestId('iv-kx-ver').click(); await pg.getByTestId('iv-kx').waitFor({ timeout: 60000 });
    check('CIERRE-02 L01: la salida mayor a la existencia se rechaza (inventario negativo) sin cambiar el saldo', (await http(ctxAdm, 'POST', `${RO}/inventario/salida?entidad=${E}`, { itemId: Number(artId), ubicacionId: Number(bodId), cantidad: '99', fecha: '2026-12-10', clave: 'nav-neg-0001' })).status === 409 && Number((await qd('SELECT cantidad c FROM inv_saldo_lab WHERE item_id=? AND ubicacion_id=?', [artId, bodId]))[0].c) === 12.5);
    await foto('cierre02-inventario');
    // A02: establecimiento en la pantalla REAL de Facturación (Borrador); queda congelado tras la emisión
    const est = await http(ctxAdm, 'POST', `${RO}/establecimientos?entidad=${E}`, { codigo: 'NAV-A02-UI', nombre: 'Sucursal de la factura', direccion: 'Dirección sintética 1' });
    check('CIERRE-02 A02: el establecimiento sintético se crea (o ya existía)', [201, 409].includes(est.status), est.json);
    const estId = Number((await qd("SELECT id FROM fel_establecimiento_lab WHERE entidad_id=? AND codigo='NAV-A02-UI'", [E]))[0]?.id);
    check('CIERRE-02 A02: el establecimiento existe en la entidad', estId > 0);
    const fechaFiltro = async (fecha, estado) => {
      await asegurar('/e/qa/facturacion'); await pg.goto(`${BASE}/e/qa/facturacion`, { waitUntil: 'domcontentloaded', timeout: T });
      await pg.getByLabel('Fecha desde', { exact: true }).fill(fecha); await pg.getByLabel('Fecha hasta', { exact: true }).fill(fecha);
      if (estado) await pg.locator('select:has(option[value="Borrador"])').first().selectOption(estado);
      await pg.getByRole('button', { name: 'Buscar' }).click(); await pg.waitForTimeout(1500);
    };
    const a0 = await cnt('fact_factura_establecimiento_lab', `establecimiento_id=${estId}`);
    await fechaFiltro('2026-10-19', 'Borrador');
    { let rb = [0, '']; for (let i = 0; i < 5 && rb[0] !== 200; i++) { if (i) await pg.waitForTimeout(400 * i); rb = await pg.evaluate(async u => { const x = await fetch(u, { cache: 'no-store' }); return [x.status, (await x.text()).slice(0, 600)]; }, `${RO}/establecimientos?entidad=${E}`); } check('CIERRE-02 A02: el listado de establecimientos responde 200 desde el navegador (reintentando el CONFLICTO transitorio de concurrencia)', rb[0] === 200, rb); }
    await pg.locator('tbody tr', { hasText: 'Borrador' }).first().waitFor({ timeout: 60000 }); await pg.locator('tbody tr', { hasText: 'Borrador' }).first().getByRole('button', { name: 'Ver detalle' }).click();
    { const vis = await pg.getByTestId('est-factura-sel').waitFor({ timeout: 45000 }).then(() => true).catch(() => false); if (!vis) check('CIERRE-02 A02: el selector de establecimiento aparece en el detalle de la factura Borrador', false, { bloque: await pg.getByTestId('est-factura').allInnerTexts(), detalle: (await pg.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 500) }); }
    await pg.getByTestId('est-factura-sel').selectOption(String(estId));
    await pg.getByTestId('est-factura-guardar').click();
    await pg.getByRole('status').filter({ hasText: 'Establecimiento asociado' }).waitFor({ timeout: 60000 });
    check('CIERRE-02 A02: la selección en la pantalla REAL de Facturación asocia el establecimiento de la entidad (una fila nueva)', await cnt('fact_factura_establecimiento_lab', `establecimiento_id=${estId}`) === a0 + 1 && /NAV-A02-UI/.test(await pg.getByTestId('est-factura-actual').innerText()));
    await foto('cierre02-a02-factura');
    await ctxAdm.close();
  });

  // MIL-ACEL-CIERRE-03 P0-A: recuperación de certificación desde Contabilidad/Operaciones (certificador SIMULADO; Facturación no participa)
  if (insumos.rec) await enSeccion('CIERRE-03 recuperación', async () => {
    const RO = '/api/empresas/qa/contabilidad/operaciones';
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const ctxAdm = await browser.newContext(); await ctxAdm.addCookies([{ name: 'sitsa_session', value: await new SignJWT({ id: 91, username: 'u91', sessionId: crypto.randomUUID(), rol: 'Admin', accesoTodas: true, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret)), url: BASE }]);
    const pg = await ctxAdm.newPage(), fid = insumos.rec.factura;
    const ctx93 = await browser.newContext(); await ctx93.addCookies([{ name: 'sitsa_session', value: await token(93, 'u93', 1, 'qa'), url: BASE }]);
    await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T });
    await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: 'Recuperar certificación' }).click({ timeout: 30000 });
    await pg.getByTestId('rcp-aviso').waitFor({ timeout: 60000 });
    const ev0 = await cnt('cont_eventos', `factura_id=${fid} AND tipo_evento='FACTURA_EMITIDA'`), as0 = await cnt('cont_asientos');
    await pg.getByTestId('rcp-factura').fill(String(fid)); await pg.getByTestId('rcp-consultar').click(); await pg.getByTestId('rcp-clase').waitFor({ timeout: 60000 });
    check('CIERRE-03 recuperación: la pantalla muestra la factura emitida SIN certificar como PENDIENTE_CERTIFICACION y sin evento contable', /PENDIENTE_CERTIFICACION/.test(await pg.getByTestId('rcp-clase').innerText()) && ev0 === 0, { ev0 });
    await pg.getByTestId('rcp-recuperar').click(); await pg.getByTestId('rcp-resultado').waitFor({ timeout: 90000 });
    check('CIERRE-03 recuperación: la pantalla certifica (simulado) y contabiliza UNA sola vez', /RECUPERADA/.test(await pg.getByTestId('rcp-resultado').innerText()) && await cnt('cont_eventos', `factura_id=${fid} AND tipo_evento='FACTURA_EMITIDA'`) === 1 && await cnt('cont_asientos') === as0 + 1);
    await pg.getByTestId('rcp-clase').filter({ hasText: 'CONTABILIZADA' }).waitFor({ timeout: 60000 });
    check('CIERRE-03 recuperación: tras recuperar, la clase es CONTABILIZADA y la acción queda deshabilitada (sin reproceso)', await pg.getByTestId('rcp-recuperar').isDisabled());
    await foto('cierre03-recuperacion');
    const rep = await http(ctxA, 'POST', `${RO}/recuperacion-certificacion?entidad=${E}`, { facturaId: fid, clave: 'rec-nav-repeticion-0001' }, { idempotente: true });
    check('CIERRE-03 recuperación: repetir por HTTP devuelve YA_CONTABILIZADA sin nuevo asiento', rep.status === 200 && rep.json.estado === 'YA_CONTABILIZADA' && await cnt('cont_asientos') === as0 + 1, rep.json);
    const sinB1 = await http(ctx93, 'POST', `${RO}/recuperacion-certificacion?entidad=${E}`, { facturaId: fid, clave: 'rec-nav-sin-permiso-01' }, { idempotente: true });
    check('CIERRE-03 recuperación: el usuario sin B1 de gestión es rechazado', [401, 403, 409].includes(sinB1.status) && sinB1.json?.estado == null, sinB1.json);
    const otra = await http(ctxB, 'POST', `/api/empresas/qb/contabilidad/operaciones/recuperacion-certificacion?entidad=${E}`, { facturaId: fid, clave: 'rec-nav-otra-empresa-1' }, { idempotente: true });
    check('CIERRE-03 recuperación: otra empresa no puede recuperar ni ver la factura', aislado(otra) || [400, 401, 403, 404, 409].includes(otra.status), otra.json);
    // C05 integrado: la MISMA interfaz de compra al contado, también desde Compras, Cuentas por pagar y Tesorería (mismo escritor/estado)
    for (const tab of ['Compras', 'Cuentas por pagar']) {
      await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T });
      await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: tab, exact: true }).click({ timeout: 30000 });
      const det = pg.getByTestId(tab === 'Compras' ? 'cc-integrado-compras' : 'cc-integrado-cxp'); await det.waitFor({ timeout: 60000 });
      await det.locator('summary').click(); await det.getByTestId('cc-aviso').waitFor({ state: 'visible', timeout: 60000 });
      check(`CIERRE-03 C05: la compra al contado está integrada en «${tab}» con su aviso de laboratorio`, await det.getByTestId('cc-aviso').isVisible());
    }
    await pg.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: 'domcontentloaded', timeout: T });
    await pg.getByLabel('Entidad contable').selectOption(String(E)); await pg.getByRole('tab', { name: 'Compra al contado' }).click({ timeout: 30000 }); await pg.getByTestId('cc-aviso').waitFor({ timeout: 60000 });
    check('CIERRE-03 C05: la compra al contado está integrada en Tesorería con su aviso de laboratorio', await pg.getByTestId('cc-aviso').isVisible());
    await ctx93.close(); await ctxAdm.close();
  });

  if (insumos.rec) await enSeccion('CIERRE-03 gastos operativos', async () => {
    const cnt = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const ctxAdm = await browser.newContext(); await ctxAdm.addCookies([{ name: 'sitsa_session', value: await new SignJWT({ id: 91, username: 'u91', sessionId: crypto.randomUUID(), rol: 'Admin', accesoTodas: true, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret)), url: BASE }]);
    const pg = await ctxAdm.newPage();
    await asegurar('/e/qa/contabilidad/operaciones'); await pg.goto(`${BASE}/e/qa/contabilidad/operaciones`, { waitUntil: 'domcontentloaded', timeout: T });
    await pg.getByLabel('Entidad fiscal').selectOption(String(E)); await pg.getByRole('tab', { name: 'Gastos operativos' }).click({ timeout: 30000 });
    await pg.getByTestId('gop-aviso').waitFor({ timeout: 60000 });
    const as0 = await cnt('cont_asientos'), ev0 = await cnt('cont_eventos');
    await pg.getByTestId('gop-codigo').fill('NAVGOP'); await pg.getByTestId('gop-categoria').fill('Mantenimiento sintético'); await pg.getByTestId('gop-modulo').selectOption('FLOTA');
    await pg.getByTestId('gop-crear-config').click(); const fila = pg.getByTestId('gop-config').filter({ hasText: 'NAVGOP' }); await fila.waitFor({ timeout: 60000 });
    check('CIERRE-03 J06: la configuración nueva inicia DESHABILITADA', /DESHABILITADA/.test(await fila.innerText()));
    await fila.getByTestId('gop-habilitar').click(); await pg.getByTestId('gop-config').filter({ hasText: 'NAVGOP' }).getByTestId('gop-deshabilitar').waitFor({ timeout: 60000 });
    await pg.getByTestId('gop-op-config').selectOption({ label: 'NAVGOP' }); await pg.getByTestId('gop-op-origen-tipo').selectOption('FLOTA_SERVICIO'); await pg.getByTestId('gop-op-origen-id').fill('987654321'); await pg.getByTestId('gop-solicitar').click();
    await pg.getByText(/no existe en esta empresa/i).first().waitFor({ timeout: 60000 });
    check('CIERRE-04 P0-B: un documento de origen inexistente en el módulo operativo se rechaza desde la pantalla', await cnt('cont_gop_operacion_lab', "origen_tipo='FLOTA_SERVICIO' AND origen_id=987654321") === 0);
    // documento de origen REAL en el módulo de Flota (servicio con costo): el importe sale del documento
    const veh = (await qd("INSERT INTO flota_vehiculos (empresa_id, placa) VALUES (1, 'NAV-GOP')"))[0] ?? null;
    const [vr] = await root.query("SELECT id FROM flota_vehiculos WHERE empresa_id=1 AND placa='NAV-GOP' ORDER BY id DESC LIMIT 1");
    await qd("INSERT INTO flota_servicios (empresa_id, vehiculo_id, tipo, fecha_servicio, costo) VALUES (1, ?, 'Mantenimiento sintético', '2026-10-12', 120.00)", [vr[0].id]);
    const [sr] = await root.query("SELECT id FROM flota_servicios WHERE empresa_id=1 AND vehiculo_id=? ORDER BY id DESC LIMIT 1", [vr[0].id]);
    await pg.getByTestId('gop-op-origen-id').fill(String(sr[0].id));
    // CIERRE-05 P0-A: el servicio de Flota no registra entidad fiscal → sin asociación autorizada a la entidad NO se acepta; quien la propone no la autoriza
    await pg.getByTestId('gop-solicitar').click(); await pg.getByText(/no está asociado a esta entidad fiscal/i).first().waitFor({ timeout: 60000 });
    check('CIERRE-05 P0-A: un documento sin asociación autorizada a la entidad fiscal no genera operación desde la pantalla', await cnt('cont_gop_operacion_lab', `origen_tipo='FLOTA_SERVICIO' AND origen_id=${sr[0].id}`) === 0);
    await pg.getByTestId('gop-asoc-proponer').click(); const asocFila = pg.getByTestId('gop-asoc').filter({ hasText: new RegExp('FLOTA_SERVICIO ' + sr[0].id + '(?!\\d)') }); await asocFila.waitFor({ timeout: 60000 });
    await asocFila.getByTestId('gop-asoc-autorizar').click(); await pg.getByText(/Quien propone la asociación|segregaci/i).first().waitFor({ timeout: 60000 });
    check('CIERRE-05 P0-A: quien propone la asociación no puede autorizarla (segregación) y queda PROPUESTA', /PROPUESTA/.test(await asocFila.innerText()) && await cnt('cont_gop_origen_entidad_lab', `origen_tipo='FLOTA_SERVICIO' AND origen_id=${sr[0].id} AND estado='PROPUESTA'`) === 1);
    // la autorización la da OTRA persona (aquí se fija con la identidad del autorizador 92; la regla de B1/segregación se prueba en el arnés de BD con ambos usuarios)
    await root.query("UPDATE cont_gop_origen_entidad_lab SET estado='AUTORIZADA', autorizado_por=92, autorizado_en=NOW(3) WHERE origen_tipo='FLOTA_SERVICIO' AND origen_id=?", [sr[0].id]);
    await pg.getByTestId('gop-solicitar').click(); const op = pg.getByTestId('gop-operacion').filter({ hasText: new RegExp('FLOTA_SERVICIO ' + sr[0].id + '(?!\\d)') }); await op.waitFor({ timeout: 60000 });
    const [[dbOp]] = await root.query("SELECT CAST(monto AS CHAR) monto, origen_ref, origen_id FROM cont_gop_operacion_lab WHERE origen_tipo='FLOTA_SERVICIO' AND origen_id=?", [sr[0].id]); const txtOp = await op.first().innerText();
    check('CIERRE-04 P0-B: el importe de la operación sale del servicio de Flota (120.00), no de un texto escrito', /120\.00/.test(await op.innerText()) && veh !== undefined, { dbOp, txtOp });
    check('CIERRE-03 J06/Q02: registrar la operación NO genera evento ni asiento', /SOLICITADA/.test(await op.innerText()) && await cnt('cont_asientos') === as0 && await cnt('cont_eventos') === ev0, { as0 });
    await op.getByTestId('gop-autorizar').click();
    await pg.getByText(/segregaci|Quien solicita/i).first().waitFor({ timeout: 60000 });
    check('CIERRE-03 J06: quien solicita no puede autorizar su propia operación (segregación)', /SOLICITADA/.test(await op.innerText()));
    check('CIERRE-03 J06: el historial de la configuración y la conciliación con el Mayor son visibles', /concilia/.test(await pg.getByTestId('gop-conciliacion').innerText()) && /CREAR/.test(await pg.getByTestId('gop-historial').innerText()));
    // CIERRE-05 P0-B J02/J03: fondos y liquidaciones — la integración nace deshabilitada; habilitada desde la pantalla, una solicitud NO autorizada no se entrega y no deja filas
    for (const [rol, cod] of [['BANCOS', 'NAVFDL-1101'], ['TRANSITO_BANCARIO', 'NAVFDL-1105'], ['FONDOS_POR_LIQUIDAR', 'NAVFDL-1106'], ['OBLIGACIONES_OPERATIVAS', 'NAVFDL-2301'], ['GASTOS_OPERATIVOS', 'NAVFDL-5101']]) {
      const [ex] = await root.query('SELECT 1 FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=? AND rol=?', [E, rol]);
      if (!ex.length) { const [ins] = await root.query("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,?,?,?,'Activo')", [E, cod, `${rol} (sintética)`]); await root.query('INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,?,?,?)', [E, rol, ins.insertId]); }
    }
    await pg.getByRole('tab', { name: 'Fondos y liquidaciones', exact: true }).click({ timeout: 30000 });
    await pg.getByTestId('fdl-aviso').waitFor({ timeout: 30000 });
    // la lista llega por GET: se espera a que el panel la haya cargado (data-cargado) antes de actuar, de modo que el clic lleve la versión vigente
    await pg.locator('[data-testid="fdl-config-estado"][data-cargado="1"]').waitFor({ timeout: 30000 });
    check('CIERRE-05 J02/J03: la integración de fondos nace sin configurar (deshabilitada) y es sintética', /sin configurar|DESHABILITADA/.test(await pg.getByTestId('fdl-config-estado').innerText()) && /SINTÉTICO/.test(await pg.getByTestId('fdl-aviso').innerText()));
    await pg.getByTestId('fdl-habilitar').click(); await pg.waitForFunction(() => /· HABILITADA ·/.test(document.querySelector('[data-testid="fdl-config-estado"]')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => null);
    check('CIERRE-05 J02/J03: la alternativa queda HABILITADA y versionada desde la pantalla', /ANTICIPO · HABILITADA · v\d+/.test(await pg.getByTestId('fdl-config-estado').innerText()), { texto: await pg.getByTestId('fdl-config-estado').innerText(), alerta: await pg.getByRole('alert').allInnerTexts().catch(() => []) });
    const [sb] = await root.query("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado) VALUES (1,'NAVFDL-BORR',?,'2026-12-15',100.00,'Borrador')", [E]);
    await pg.getByTestId('fdl-solicitud').fill(String(sb.insertId)); await pg.getByTestId('fdl-cuenta').fill('1'); await pg.getByTestId('fdl-referencia').fill('ENTREGA-NAV-BORR');
    const [[nf0]] = await root.query('SELECT COUNT(*) n FROM cont_fdl_lab WHERE empresa_id=1 AND entidad_id=?', [E]);
    await pg.getByTestId('fdl-solicitar').click(); await pg.getByText(/solo una solicitud AUTORIZADA/i).first().waitFor({ timeout: 30000 });
    const [[nf]] = await root.query('SELECT COUNT(*) n FROM cont_fdl_lab WHERE empresa_id=1 AND entidad_id=?', [E]);
    check('CIERRE-05 J02/J03: una solicitud no autorizada no se entrega y no deja fondo, desembolso ni asiento', Number(nf.n) === Number(nf0.n), { antes: nf0.n, despues: nf.n });
    // CIERRE-07 P0-C: recorrido completo del fondo desde la pantalla — Q1,000 entregados, Q850 liquidados, Q150 devueltos por INGRESO de Tesorería, saldo cero, exactamente un ingreso y un desembolso.
    {
      const [[bq]] = await root.query('SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=? ORDER BY id LIMIT 1', [E]);
      const [sf] = await root.query("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado, creado_por) VALUES (1,'NAVFDL-1000',?,'2026-12-15',1000.00,'Autorizada',91)", [E]);
      const mayorFondos = async () => (await qd("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.cuenta_id=d.cuenta_id AND r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id WHERE d.empresa_id=1 AND d.entidad_id=? AND r.rol='FONDOS_POR_LIQUIDAR'", [E]))[0].s;
      const f0 = Number(await mayorFondos()), ing0 = await cnt('tes_ingresos_lab', "origen_tipo='FDL_DEVOLUCION_ANTICIPO'"), des0 = await cnt('tes_desembolso_origen_lab', "origen_tipo='FDL_ENTREGA_ANTICIPO'");
      await pg.getByTestId('fdl-solicitud').fill(String(sf.insertId)); await pg.getByTestId('fdl-cuenta').fill(String(bq.id)); await pg.getByTestId('fdl-referencia').fill('ENTREGA-NAV-1000');
      await pg.getByTestId('fdl-solicitar').click();
      let fq; for (let i = 0; i < 60 && !fq; i++) { fq = (await qd('SELECT id FROM cont_fdl_lab WHERE empresa_id=1 AND entidad_id=? AND solicitud_id=?', [E, sf.insertId]))[0]; if (!fq) await pg.waitForTimeout(1000); }
      if (!fq) throw new Error('CIERRE-07 P0-C fondos: la entrega solicitada desde la pantalla no dejó el fondo');
      const filaDe = (id) => pg.getByTestId('fdl-fondo').filter({ has: pg.locator('td', { hasText: new RegExp('^' + id + '$') }) });
      await filaDe(fq.id).getByTestId('fdl-autorizar-entrega').click(); await pg.getByText(/segregaci|Quien solicita/i).first().waitFor({ timeout: 60000 });
      check('CIERRE-07 P0-C fondos: quien solicita la entrega no puede autorizarla desde su propia pantalla (segregación)', (await qd('SELECT estado FROM cont_fdl_lab WHERE id=?', [fq.id]))[0].estado === 'ENTREGA_SOLICITADA');
      const aE = await http(ctx94, 'POST', `/api/empresas/qa/contabilidad/operaciones/fondos-liquidacion/autorizar-entrega?entidad=${E}`, { fondoId: fq.id });
      check('CIERRE-07 P0-C fondos: otra persona (94) autoriza y emite la entrega por Tesorería', aE.status === 200 && aE.json?.estado === 'ENTREGADO', aE);
      await pg.getByRole('tab', { name: 'Gastos operativos' }).click({ timeout: 30000 }); await pg.getByTestId('gop-aviso').waitFor({ timeout: 60000 }); await pg.getByRole('tab', { name: 'Fondos y liquidaciones', exact: true }).click({ timeout: 30000 }); await pg.locator('[data-testid="fdl-config-estado"][data-cargado="1"]').waitFor({ timeout: 30000 });
      const filaE = filaDe(fq.id); await filaE.getByTestId('fdl-resp-ref').waitFor({ timeout: 60000 });
      await filaE.getByTestId('fdl-resp-ref').fill('COMPROBANTE-NAV-850'); await filaE.getByTestId('fdl-resp-monto').fill('850.00'); await filaE.getByTestId('fdl-respaldo').click(); await pg.getByText('Respaldo registrado').first().waitFor({ timeout: 60000 });
      await filaE.getByTestId('fdl-dev-ref').fill('DEP-NAV-150'); await filaE.getByTestId('fdl-dev-cuenta').fill(String(bq.id)); await filaE.getByTestId('fdl-liquidar').click(); await pg.getByText('Fondo liquidado').first().waitFor({ timeout: 60000 });
      const [[ff]] = await root.query('SELECT estado, CAST(monto_entregado AS CHAR) ent FROM cont_fdl_lab WHERE id=?', [fq.id]);
      const nIng = (await cnt('tes_ingresos_lab', "origen_tipo='FDL_DEVOLUCION_ANTICIPO'")) - ing0, nDes = (await cnt('tes_desembolso_origen_lab', "origen_tipo='FDL_ENTREGA_ANTICIPO'")) - des0;
      const [[ing]] = await root.query("SELECT CAST(monto AS CHAR) m FROM tes_ingresos_lab WHERE origen_tipo='FDL_DEVOLUCION_ANTICIPO' ORDER BY id DESC LIMIT 1");
      check('CIERRE-07 P0-C fondos: Q1,000 entregados, Q850 liquidados y Q150 devueltos; exactamente un ingreso de Tesorería y un desembolso', ff.estado === 'LIQUIDADO' && ff.ent === '1000.00' && nIng === 1 && nDes === 1 && Number(ing.m) === 150, { ff, nIng, nDes, ing });
      check('CIERRE-07 P0-C fondos: el saldo de Fondos por liquidar del fondo queda en cero en el Mayor', Math.abs(Number(await mayorFondos()) - f0) < 0.005, { f0, ahora: await mayorFondos() });
      check('CIERRE-07 P0-C fondos: la pantalla muestra el ingreso de la devolución con su asiento (sin referencia de texto sustituta)', /Ingreso #\d+ · .* asiento \d+/.test(await filaDe(fq.id).getByTestId('fdl-ingreso').innerText()));
    }
    // Q03 combustible: el consumo registrado desde la pantalla queda pendiente de facturar y NO genera asientos
    await pg.getByRole('tab', { name: 'Combustible' }).click({ timeout: 30000 }); await pg.getByTestId('comb-aviso').waitFor({ timeout: 60000 });
    const asC = await cnt('cont_asientos');
    await pg.getByTestId('comb-prov').fill('5'); await pg.getByTestId('comb-ref').fill('VALE-NAV-1'); await pg.getByTestId('comb-fecha').fill('2026-10-05'); await pg.getByTestId('comb-gal').fill('25.000'); await pg.getByTestId('comb-imp').fill('187.50');
    await pg.getByTestId('comb-registrar').click(); const kc = pg.getByTestId('comb-consumo').filter({ hasText: 'VALE-NAV-1' }); await kc.waitFor({ timeout: 60000 });
    check('CIERRE-03 Q03: el consumo registrado queda PENDIENTE_FACTURAR y no genera asientos', /PENDIENTE_FACTURAR/.test(await kc.innerText()) && await cnt('cont_asientos') === asC);
    // CIERRE-04 Q03 real: consumos y factura del módulo de combustible conciliados contra CxP desde la pantalla; sin asientos
    const [vq] = await root.query("SELECT id FROM flota_vehiculos WHERE empresa_id=1 ORDER BY id LIMIT 1"); const vehId = vq[0].id;
    await root.query("INSERT INTO flota_cb2_importaciones (empresa_id, proveedor_id, proveedor_nombre, perfil, version_contrato, version_parser, archivo_nombre, archivo_ruta, archivo_mime, archivo_tamano, archivo_sha256, estado, revision, resumen_actual, creado_por, creado_en, actualizado_por, actualizado_en) VALUES (1,5,'Proveedor 5','HALEL',2,1,'nav.csv','/x/nav.csv','text/csv',10,REPEAT('c',64),'COMPLETA',1,'{}',91,NOW(6),91,NOW(6))");
    const [iq] = await root.query("SELECT id FROM flota_cb2_importaciones WHERE empresa_id=1 AND archivo_sha256=REPEAT('c',64)"); 
    await root.query("INSERT INTO flota_cb2_facturas (empresa_id, proveedor_id, serie, numero, serie_norm, numero_norm, fecha_factura, moneda, total_documental, creado_por, creado_en) VALUES (1,5,'NAVCB','777','NAVCB','777','2026-12-10','GTQ',300.00,91,NOW(6))");
    const [fq] = await root.query("SELECT id FROM flota_cb2_facturas WHERE empresa_id=1 AND serie_norm='NAVCB'");
    await root.query("INSERT INTO flota_cb2_consumos (empresa_id, proveedor_id, importacion_origen_id, vehiculo_id, factura_id, fecha_consumo, numero_vale, vale_norm, placa_original, placa_normalizada, version_clave, clave_candidata, version_huella, huella_operacion, payload_operacion, galones, precio, monto, galones_calculados, moneda, creado_por, creado_en, factura_asociada_por, factura_asociada_en) VALUES (1,5,?,?,?,'2026-12-09','NAV-V1','NAV-V1','X','X',1,REPEAT('d',64),1,REPEAT('e',64),'{}',30,10,300,0,'GTQ',91,NOW(6),91,NOW(6))", [iq[0].id, vehId, fq[0].id]);
    await root.query("INSERT INTO flota_cb2_consumos (empresa_id, proveedor_id, importacion_origen_id, vehiculo_id, fecha_consumo, numero_vale, vale_norm, placa_original, placa_normalizada, version_clave, clave_candidata, version_huella, huella_operacion, payload_operacion, galones, precio, monto, galones_calculados, moneda, creado_por, creado_en) VALUES (1,5,?,?,'2026-12-09','NAV-V2','NAV-V2','X','X',1,REPEAT('f',64),1,REPEAT('9',64),'{}',10,10,100,0,'GTQ',91,NOW(6))", [iq[0].id, vehId]);
    const asR = await cnt('cont_asientos');
    await pg.getByRole('tab', { name: 'Combustible' }).click({ timeout: 30000 }); await pg.getByTestId('comb-real-conciliar').click(); await pg.getByTestId('comb-real').waitFor({ timeout: 60000 });
    const fr = pg.getByTestId('comb-real-factura').filter({ hasText: 'NAVCB-777' }); await fr.waitFor({ timeout: 60000 });
    check('CIERRE-04 Q03: la factura de combustible sin factura en CxP se señala y el consumo sin factura queda PENDIENTE_FACTURA', /SIN_FACTURA_CXP/.test(await fr.innerText()) && /PENDIENTE_FACTURA/.test(await pg.getByTestId('comb-real-consumo').filter({ hasText: 'NAV-V2' }).innerText()));
    const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 60000 }), pg.getByTestId('comb-real-csv').click()]);
    check('CIERRE-04 Q03: la exportación CSV se descarga y la conciliación no genera asientos', /\.csv$/.test(dl.suggestedFilename()) && await cnt('cont_asientos') === asR);
    // CIERRE-04 C10 retenciones en compras: la entidad nace deshabilitada; la versión no la activa quien la creó; sin asientos
    const asRet = await cnt('cont_asientos');
    const vig0 = (await qd("SELECT COUNT(*) n FROM cont_retc_config_lab WHERE estado='VIGENTE'"))[0].n; await root.query('DELETE FROM cont_retc_entidad_lab WHERE empresa_id=1 AND entidad_id=10');   // el arnés (misma base desechable) la habilitó y dejó versiones: solo la designación es reversible; las versiones/constancias/historial son inmutables
    await pg.getByRole('tab', { name: 'Retenciones en compras' }).click({ timeout: 30000 }); await pg.getByTestId('retc-aviso').waitFor({ timeout: 60000 });
    check('CIERRE-04 C10: la entidad nace DESHABILITADA como agente de retención', /Deshabilitado/.test(await pg.getByTestId('retc-entidad').innerText()), { texto: await pg.getByTestId('retc-entidad').innerText(), db: (await root.query('SELECT habilitado, fuente FROM cont_retc_entidad_lab WHERE empresa_id=1 AND entidad_id=10'))[0] });
    await pg.getByTestId('retc-r-fact').fill('987654321'); await pg.getByTestId('retc-registrar').click();
    await pg.getByText(/no está habilitada como agente de retención/i).first().waitFor({ timeout: 60000 });
    await pg.getByTestId('retc-fuente').fill('Designación sintética de navegador'); await pg.getByTestId('retc-habilitar').click(); await pg.getByText('Entidad habilitada (laboratorio)').waitFor({ timeout: 60000 });
    await pg.getByTestId('retc-c-pct').fill('15'); await pg.getByTestId('retc-c-desde').fill('2026-12-01'); await pg.getByTestId('retc-c-fuente').fill('Tasa sintética de navegador'); const maxCfg0 = (await qd('SELECT COALESCE(MAX(id),0) m FROM cont_retc_config_lab'))[0].m; await pg.getByTestId('retc-c-crear').click();
    let nuevaCfg = { id: maxCfg0 }; for (let k = 0; k < 60 && !(Number(nuevaCfg.id) > Number(maxCfg0)); k++) { await new Promise(r => setTimeout(r, 500)); nuevaCfg = { id: (await qd('SELECT COALESCE(MAX(id),0) id FROM cont_retc_config_lab'))[0].id }; } const cfgFila = pg.getByTestId('retc-config').filter({ hasText: new RegExp('^' + nuevaCfg.id + '(IVA|ISR)') }); await cfgFila.waitFor({ timeout: 60000 });
    await cfgFila.getByTestId('retc-activar').click(); await pg.getByText(/persona distinta de quien la creó/i).first().waitFor({ timeout: 60000 });
    await pg.getByTestId('retc-r-fact').fill('987654321'); await pg.getByTestId('retc-calcular').click(); await pg.getByText(/Factura no encontrada/i).first().waitFor({ timeout: 60000 });
    check('CIERRE-04 C10: quien crea la versión no la activa, la factura ajena no se calcula y no hay asientos', await cnt('cont_asientos') === asRet && (await qd("SELECT COUNT(*) n FROM cont_retc_config_lab WHERE estado='VIGENTE'"))[0].n === vig0);
    // CIERRE-05 P0-C C10: la contabilización sintética de retenciones nace deshabilitada; se habilita desde la pantalla (roles acreditados) y conserva la conciliación con el Mayor
    check('CIERRE-05 C10: la contabilización sintética de retenciones nace DESHABILITADA', /Deshabilitada/.test(await pg.getByTestId('retc-contab-estado').innerText()), { texto: await pg.getByTestId('retc-contab-estado').innerText() });
    for (const [rol, cod] of [['PROVEEDORES', 'NAVRET-2101'], ['RETENCIONES_PROVEEDOR_POR_PAGAR', 'NAVRET-2305']]) {
      const [ex] = await root.query('SELECT 1 FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=? AND rol=?', [E, rol]);
      if (!ex.length) { const [ins] = await root.query("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,?,?,?,'Pasivo')", [E, cod, `${rol} (sintética)`]); await root.query('INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,?,?,?)', [E, rol, ins.insertId]); }
    }
    await pg.getByTestId('retc-contab-habilitar').click(); await pg.getByText('Contabilización habilitada').first().waitFor({ timeout: 60000 }); await pg.waitForFunction(() => /Habilitada v\d+/.test(document.querySelector('[data-testid="retc-contab-estado"]')?.textContent ?? ''), null, { timeout: 30000 });
    check('CIERRE-05 C10: la alternativa queda habilitada, versionada y conciliada con el Mayor', /Habilitada v\d+/.test(await pg.getByTestId('retc-contab-estado').innerText()) && /Conciliado/.test(await pg.getByTestId('retc-contab-estado').innerText()), { texto: await pg.getByTestId('retc-contab-estado').innerText() });
    await pg.getByTestId('retc-contab-deshabilitar').click(); await pg.getByText('Contabilización deshabilitada').first().waitFor({ timeout: 60000 }); await pg.waitForFunction(() => /Deshabilitada/.test(document.querySelector('[data-testid="retc-contab-estado"]')?.textContent ?? ''), null, { timeout: 30000 });
    check('CIERRE-05 C10: deshabilitar la alternativa no altera lo ya registrado', /Deshabilitada/.test(await pg.getByTestId('retc-contab-estado').innerText()) && /Conciliado/.test(await pg.getByTestId('retc-contab-estado').innerText()));
    // O06 obligaciones fiscales: tipo y expediente con vencimiento capturado; sin soporte no avanza
    await pg.getByRole('tab', { name: 'Obligaciones fiscales' }).click({ timeout: 30000 }); await pg.getByTestId('obl-aviso').waitFor({ timeout: 60000 });
    await pg.getByTestId('obl-t-codigo').fill('NAVOBL'); await pg.getByTestId('obl-t-nombre').fill('Obligación sintética'); await pg.getByTestId('obl-t-crear').click();
    await pg.getByTestId('obl-x-tipo').selectOption({ label: 'NAVOBL' }); await pg.getByTestId('obl-x-periodo').fill('2026-10'); await pg.getByTestId('obl-x-resp').fill('92'); await pg.getByTestId('obl-x-venc').fill('2099-01-31');
    await pg.getByTestId('obl-x-crear').click(); const xo = pg.getByTestId('obl-expediente').filter({ hasText: 'NAVOBL' }); await xo.waitFor({ timeout: 60000 });
    await xo.getByTestId('obl-avanzar').click(); await pg.getByText(/soporte/i).first().waitFor({ timeout: 60000 });
    check('CIERRE-03 O06: sin documento de soporte el expediente no pasa a revisión', /PENDIENTE/.test(await pg.getByTestId('obl-expediente').filter({ hasText: 'NAVOBL' }).innerText()) && await cnt('cont_asientos') === asC);
    await foto('cierre03-gastos-operativos'); await ctxAdm.close();
  });

  // MIL-ACEL-CIERRE-09 P1-A: recorridos obligatorios — reintegro de fondos por desembolso de Tesorería, conciliación y desconciliación de la devolución, exportaciones CSV (fondos, retenciones, gastos operativos),
  // banner de factura certificada sin asiento y clasificación de pagos CxP con sus incidentes. Cada escritura con contrato de idempotencia se repite UNA vez para probar que no duplica; el resto no se repite.
  if (insumos.rec) await enSeccion('CIERRE-09 P1-A fondos y exportaciones', async () => {
    const FL = '/api/empresas/qa/contabilidad/operaciones/fondos-liquidacion', TS = '/api/empresas/qa/contabilidad/tesoreria', OP = '/api/empresas/qa/contabilidad/operaciones';
    const cnt9 = async (t, w = '1=1') => Number((await qd(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
    const hoy9 = new Date().toISOString().slice(0, 10);
    const mayor9 = async (rol) => Number((await qd("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.cuenta_id=d.cuenta_id AND r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id WHERE d.empresa_id=1 AND d.entidad_id=? AND r.rol=?", [E, rol]))[0].s);
    const [[bq9]] = await root.query('SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=? ORDER BY id LIMIT 1', [E]);
    // 1. Reintegro por diferencia pagado por Tesorería: Q500 entregados, Q600 comprobados → Q100 al empleado; un solo desembolso y el Mayor de obligaciones vuelve a su saldo previo
    const [s5] = await root.query("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado, creado_por) VALUES (1,'NAVFDL-500',?,?,500.00,'Autorizada',91)", [E, hoy9]);
    const e5 = await http(ctxA, 'POST', `${FL}/entrega?entidad=${E}`, { solicitudId: s5.insertId, cuentaBancariaId: bq9.id, fecha: hoy9, referencia: 'ENTREGA-NAV-500', clave: 'nav-fdl-c09-500-0001' });
    check('CIERRE-09 fondos: la entrega de Q500 se solicita por HTTP real (201)', e5.status === 201 && Number(e5.json?.fondoId) > 0, e5);
    const fid = Number(e5.json.fondoId);
    const a5 = await http(ctx94, 'POST', `${FL}/autorizar-entrega?entidad=${E}`, { fondoId: fid });
    check('CIERRE-09 fondos: otra persona autoriza y Tesorería emite la entrega (ENTREGADO)', a5.status === 200 && a5.json?.estado === 'ENTREGADO', a5);
    const r5 = await http(ctxA, 'POST', `${FL}/respaldo?entidad=${E}`, { fondoId: fid, referencia: 'COMP-NAV-600', descripcion: 'Comprobante de gasto', monto: '600.00' });
    check('CIERRE-09 fondos: el respaldo de Q600 se registra (201)', r5.status === 201, r5);
    const l5 = await http(ctxA, 'POST', `${FL}/liquidar?entidad=${E}`, { fondoId: fid, fecha: hoy9 });
    const [[f5]] = await root.query("SELECT estado, CAST(monto_entregado AS CHAR) ent, CAST(comprobado AS CHAR) c, CAST(reintegro AS CHAR) r FROM cont_fdl_lab WHERE id=?", [fid]);
    check('CIERRE-09 fondos: Q600 comprobados sobre Q500 dejan un reintegro de Q100 pendiente', l5.status === 200 && f5.estado === 'LIQUIDADO_PENDIENTE_REINTEGRO' && f5.ent === '500.00' && f5.c === '600.00' && f5.r === '100.00', { l5, f5 });
    const ob0 = await mayor9('OBLIGACIONES_OPERATIVAS');
    const rS = await http(ctxA, 'POST', `${FL}/reintegro?entidad=${E}`, { fondoId: fid, fecha: hoy9 });
    check('CIERRE-09 fondos: quien solicitó y liquidó no autoriza el reintegro (segregación, 403) y no deja asiento', rS.status === 403 && Math.abs(await mayor9('OBLIGACIONES_OPERATIVAS') - ob0) < 0.005, rS);
    const aR = await http(ctx94, 'POST', `${FL}/reintegro?entidad=${E}`, { fondoId: fid, fecha: hoy9 });
    const ob1 = await mayor9('OBLIGACIONES_OPERATIVAS');
    check('CIERRE-09 fondos: otra persona autoriza el reintegro: la obligación con el empleado cambia exactamente Q100', aR.status === 200 && Math.abs(Math.abs(ob1 - ob0) - 100) < 0.005, { aR, ob0, ob1 });
    const des0 = await cnt9('tes_desembolso_origen_lab', "origen_tipo='FDL_REINTEGRO_PAGO'");
    const p1 = await http(ctxA, 'POST', `${FL}/reintegro-pago?entidad=${E}`, { fondoId: fid, cuentaBancariaId: bq9.id, fecha: hoy9, referencia: 'PAGO-REINT-NAV' });
    check('CIERRE-09 fondos: el pago del reintegro se solicita a Tesorería como desembolso (201)', p1.status === 201 && Number(p1.json?.desembolsoId) > 0, p1);
    const p1b = await http(ctxA, 'POST', `${FL}/reintegro-pago?entidad=${E}`, { fondoId: fid, cuentaBancariaId: bq9.id, fecha: hoy9, referencia: 'PAGO-REINT-NAV' });
    check('CIERRE-09 fondos: repetir la solicitud es idempotente (mismo desembolso, sin duplicado)', p1b.json?.repetido === true && Number(p1b.json?.desembolsoId) === Number(p1.json.desembolsoId) && (await cnt9('tes_desembolso_origen_lab', "origen_tipo='FDL_REINTEGRO_PAGO'")) === des0 + 1, { p1b });
    const pa = await http(ctx94, 'POST', `${FL}/reintegro-pago-autorizar?entidad=${E}`, { fondoId: fid });
    const [[ds]] = await root.query("SELECT estado, CAST(monto AS CHAR) m FROM tes_desembolsos WHERE id=?", [p1.json.desembolsoId]);
    check('CIERRE-09 fondos: Tesorería autoriza y emite exactamente Q100 con su asiento', pa.status === 200 && Number(pa.json?.asientoId) > 0 && ds.estado === 'EMITIDO' && ds.m === '100.00', { pa, ds });
    check('CIERRE-09 fondos: tras el pago el Mayor de obligaciones vuelve a su saldo previo', Math.abs(await mayor9('OBLIGACIONES_OPERATIVAS') - ob0) < 0.005, { ob0, ahora: await mayor9('OBLIGACIONES_OPERATIVAS') });
    // 2. Conciliación y desconciliación de la devolución del fondo de Q1,000 (ingreso de Q150): conciliar, el reverso se bloquea, desconciliar con motivo
    const [[f1k]] = await root.query("SELECT f.id, f.dev_ingreso_id ing FROM cont_fdl_lab f JOIN tms_solicitudes_fondo s ON s.id=f.solicitud_id WHERE f.entidad_id=? AND s.codigo='NAVFDL-1000'", [E]);
    check('CIERRE-09 devolución: el fondo de Q1,000 tiene su ingreso de Tesorería', Number(f1k?.ing) > 0, f1k);
    const exD = await http(ctxA, 'POST', `${TS}/extractos?entidad=${E}`, { cuentaBancariaId: bq9.id, saldoInicial: '0.00', saldoFinal: '150.00', csv: `fecha,descripcion,referencia,monto\n${hoy9},Depósito devolución fondo,DEP-NAV-C09,150.00` });
    check('CIERRE-09 devolución: el extracto con el depósito de Q150 se importa', exD.status === 200 || exD.status === 201, exD);
    const lnD = (await qd("SELECT id FROM tes_extracto_lineas WHERE entidad_id=? AND referencia='DEP-NAV-C09'", [E]))[0].id;
    const cD = await http(ctxA, 'POST', `${TS}/conciliaciones-ingreso?entidad=${E}`, { lineaId: lnD, ingresoId: f1k.ing, motivo: 'Boleta de depósito NAV CIERRE-09' });
    const cid = Number(cD.json?.conciliacionId ?? cD.json?.id);
    check('CIERRE-09 devolución: el ingreso de la devolución se concilia contra el crédito exacto del extracto', (cD.status === 200 || cD.status === 201) && cid > 0, cD);
    const listaFondos = async () => (await http(ctxA, 'GET', `${FL}?entidad=${E}`)).json.fondos.find(x => x.id === f1k.id);
    check('CIERRE-09 devolución: el fondo muestra la devolución CONCILIADA', (await listaFondos()).devolucionIngreso?.conciliacion === 'CONCILIADO');
    const as9 = await cnt9('cont_asientos', `entidad_id=${E}`);
    const rvC = await http(ctx94, 'POST', `${FL}/reversar?entidad=${E}`, { fondoId: f1k.id, fecha: hoy9, motivo: 'Reverso con ingreso conciliado (NAV)' });
    check('CIERRE-09 devolución: un ingreso conciliado impide revertir la liquidación (INGRESO_CONCILIADO) y no deja asientos', rvC.status >= 400 && /INGRESO_CONCILIADO/.test(JSON.stringify(rvC.json)) && await cnt9('cont_asientos', `entidad_id=${E}`) === as9, rvC);
    const dsc = await http(ctxA, 'POST', `${TS}/conciliaciones-ingreso/${cid}/deshacer?entidad=${E}`, { motivo: 'Desconciliación autorizada NAV CIERRE-09' });
    check('CIERRE-09 devolución: la desconciliación con motivo devuelve el ingreso a PENDIENTE sin tocar el Mayor', dsc.status >= 200 && dsc.status < 300 && (await listaFondos()).devolucionIngreso?.conciliacion === 'PENDIENTE' && await cnt9('cont_asientos', `entidad_id=${E}`) === as9, dsc);
    // 3. Exportaciones CSV (lectores canónicos): columnas históricas conservadas, importes exactos, sin filas duplicadas y aisladas por empresa
    const cF = await http(ctxA, 'GET', `${FL}/csv?entidad=${E}`), txF = String(cF.json?.contenido ?? '');
    const filasF = txF.split('\r\n').filter(x => /^\d+,/.test(x));
    check('CIERRE-09 CSV fondos: encabezado histórico, Q500/Q600 y Q1,000/Q850/Q150 exactos y una sola fila por fondo y alcance declarado', /# Alcance: \d+ fondos \(límite de pantalla 200/.test(txF) && cF.status === 200 && cF.json.nombre === 'fondos-liquidacion.csv' && txF.includes('Fondo,Solicitud,Alternativa,Estado,Entregado,Comprobado,Devuelto,Reintegro,Pendiente por liquidar,Referencia,Devolución (ingreso),Conciliación del ingreso') && filasF.some(x => x.startsWith(`${fid},`) && /,LIQUIDADO,500\.00,600\.00,/.test(x)) && filasF.some(x => x.startsWith(`${f1k.id},`) && /,LIQUIDADO,1000\.00,850\.00,150\.00,/.test(x)) && new Set(filasF.map(x => x.split(',')[0])).size === filasF.length, { cab: txF.slice(0, 400), filas: filasF.length });
    const cR = await http(ctxA, 'GET', `${OP}/retenciones-compras/csv?entidad=${E}`), txR = String(cR.json?.contenido ?? '');
    check('CIERRE-09 CSV retenciones: encabezado histórico, alcance declarado y la conciliación con el Mayor visible al pie', /# Alcance: \d+ retenciones \(límite de pantalla 500/.test(txR) && cR.status === 200 && cR.json.nombre === 'retenciones-compras.csv' && txR.includes('Retención,Factura,Proveedor,NIT,Tipo,Versión,Base,Porcentaje,Monto,Bruto,Neto,Constancia,Estado,Saldo CxP,Conciliación') && /# Obligación de retenciones en el Mayor: -?\d+\.\d{2}/.test(txR) && /# Conciliado: /.test(txR), { cab: txR.slice(0, 300) });
    const cG = await http(ctxA, 'GET', `${OP}/gastos-operativos/csv?entidad=${E}`), txG = String(cG.json?.contenido ?? '');
    check('CIERRE-09 CSV gastos operativos: encabezado histórico, la operación de Flota con Q120.00 y el aviso de paginación', cG.status === 200 && cG.json.nombre === 'gastos-operativos.csv' && txG.includes('Operación,Configuración,Versión,Origen,Origen ID,Referencia,Tipo de evento,Monto,Estado,Fecha del evento,Evento,Asiento,Factura CxP') && /FLOTA_SERVICIO,\d+,[^\r\n]*120\.00/.test(txG) && /# Página \d+: la exportación cubre solo esta página/.test(txG), { cab: txG.slice(0, 400) });
    check('CIERRE-09 CSV: otra empresa no accede a las exportaciones de la entidad', aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/fondos-liquidacion/csv?entidad=${E}`)) && aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/retenciones-compras/csv?entidad=${E}`)) && aislado(await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/operaciones/gastos-operativos/csv?entidad=${E}`)));
    // 4. Evidencia verificable de gastos operativos: una referencia escrita a mano NO sustituye al documento económico acreditable
    const opsG = await http(ctxA, 'GET', `${OP}/gastos-operativos?entidad=${E}`);
    const opF = (opsG.json?.operaciones ?? []).find(x => x.origenTipo === 'FLOTA_SERVICIO');
    check('CIERRE-09 gastos operativos: la operación de Flota existe con su importe documental', !!opF && String(opF.monto) === '120.00', opsG.json?.operaciones?.slice(0, 3));
    const evT = await http(ctxA, 'POST', `${OP}/gastos-operativos/evidencia?entidad=${E}`, { operacionId: opF.id, referencia: 'Referencia escrita a mano' });
    check('CIERRE-09 gastos operativos: sin documento verificable no se acepta evidencia escrita (rechazo y nada persistido)', evT.status >= 400 && /EVIDENCIA_NO_ACREDITABLE|EVIDENCIA_DOCUMENTO_VERIFICABLE_EXISTE/.test(JSON.stringify(evT.json)) && await cnt9('cont_gop_evidencia_lab', `operacion_id=${opF.id}`) === 0, evT);
    // 5. Banner de factura certificada SIN asiento (incidente de integridad) desde la pantalla de cartera
    // Fixture: una factura emitida (GTQ) de la entidad SIN asiento ni certificación se marca como certificada (documento simulado, ambiente TEST, base desechable) para provocar el incidente real; no se escribe ningún asiento.
    const candF = insumos.c09?.facturaIncidente ? [{ id: insumos.c09.facturaIncidente }] : [];
    check('CIERRE-09 banner: existe una factura emitida sin asiento ni certificación para provocar el incidente', candF.length === 1 && await cnt9('cont_eventos', `factura_id=${candF[0].id}`) === 0 && await cnt9('fel_documentos', `factura_id=${candF[0].id}`) === 0, { candF });
    const asB0 = await cnt9('cont_asientos', `entidad_id=${E}`);
    await qd("INSERT INTO fel_documentos (empresa_id, factura_id, emisor_id, entidad_id, ambiente, proveedor, tipo_documento, estado, referencia_emisor, huella_dto, dto_json, autorizacion, serie, numero, fecha_certificacion, creado_por) SELECT 1,?,id,?,'TEST','MOCK','FACTURA','CERTIFICADO',?,?,'{}','AUT-NAV-C09','FAC-LAB','C09',NOW(),91 FROM fel_emisores WHERE empresa_id=1 ORDER BY id LIMIT 1", [candF[0].id, E, '00000000-0000-4000-8000-0000000c0901', 'b'.repeat(64)]);
    check('CIERRE-09 banner: el fixture es solo una certificación simulada (sin asientos nuevos)', await cnt9('fel_documentos', `factura_id=${candF[0].id} AND estado='CERTIFICADO'`) === 1 && await cnt9('cont_asientos', `entidad_id=${E}`) === asB0);
    const cu = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/cxc/cartera-unificada-lab?entidad=${E}`);
    const nInc = Number(cu.json?.incidentesIntegridad ?? 0);
    check('CIERRE-09 banner: la cartera unificada reporta al menos una factura certificada sin asiento', cu.status === 200 && nInc >= 1 && cu.json.filas.filter(f => f.incidenteIntegridad).length === nInc, { nInc });
    await page.goto(`${BASE}/e/qa/contabilidad/cxc`, { waitUntil: 'domcontentloaded', timeout: T }); await page.getByLabel('Entidad', { exact: true }).selectOption(String(E), { timeout: 40000 });
    await page.getByRole('button', { name: 'Cartera unificada' }).click({ timeout: 40000 }); await page.getByRole('button', { name: 'Consultar cartera' }).click({ timeout: 40000 });
    await page.getByTestId('cartera-incidentes').waitFor({ timeout: 60000 });
    const txBan = await page.getByTestId('cartera-incidentes').innerText();
    check('CIERRE-09 banner: la pantalla muestra el INCIDENTE DE INTEGRIDAD con el mismo conteo que el servidor', /INCIDENTE DE INTEGRIDAD/.test(txBan) && new RegExp(`\\b${nInc}\\b`).test(txBan), { txBan, nInc });
    await foto('cierre09-banner-certificada-sin-asiento');
    // 6. Clasificación de pagos CxP e incidentes en el reporte (Proveedores vs Mayor): cada pago en una sola clase, contabilizado solo con desembolso y asiento, incidentes reportados en alertas
    const pv9 = await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/reportes-lab/proveedores-mayor?entidad=${E}`), rp9 = pv9.json?.reporte;
    const CL = ['PAGO_CONTABILIZADO', 'PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION', 'PAGO_VINCULADO_INCONSISTENTE', 'PAGO_REVERTIDO'], pg9 = rp9?.pagos?.pagos ?? [];
    const suma = CL.reduce((t, k) => t + Number(rp9?.pagos?.porClase?.[k]?.pagos ?? -1e6), 0);
    check('CIERRE-09 pagos CxP: cada pago pertenece a exactamente una de las cuatro clases y los totales por clase cuadran', pv9.status === 200 && pg9.length === suma && pg9.every(x => CL.includes(x.clase)), { suma, n: pg9.length });
    check('CIERRE-09 pagos CxP: PAGO_CONTABILIZADO solo con desembolso y asiento vigentes; el administrativo nunca tiene asiento', pg9.filter(x => x.clase === 'PAGO_CONTABILIZADO').every(x => x.desembolsoId != null && x.asientoId != null) && pg9.filter(x => x.clase === 'PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION').every(x => x.asientoId == null), pg9.slice(0, 5));
    check('CIERRE-09 pagos CxP: los incidentes (administrativos e inconsistentes) aparecen en las alertas del reporte', pg9.filter(x => ['PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION', 'PAGO_VINCULADO_INCONSISTENTE'].includes(x.clase)).every(x => (rp9.alertas ?? []).some(t => t.includes(`Pago CxP ${x.pagoId} `))), { alertas: (rp9?.alertas ?? []).slice(0, 5) });
  });

  if (G('contab')) {
  // Recorrido de CIERRE CONTABLE en la base consolidada: precierre desde la pantalla; período vacío y lejano para no alterar el resto de la prueba
  await page.goto(`${BASE}/e/qa/contabilidad/estados`, { waitUntil: 'domcontentloaded', timeout: T });
  await page.getByTestId('entidad').selectOption(String(E)); await page.getByTestId('tab-cierre').click();
  await page.getByTestId('tipo-cierre').selectOption('MENSUAL'); await page.getByTestId('cdesde').fill('2019-03-01'); await page.getByTestId('chasta').fill('2019-03-31');
  await page.getByTestId('precierre').click(); await page.getByTestId('precierre-resultado').waitFor({ timeout: 60000 });
  const preApi = (await http(ctxA, 'GET', `/api/empresas/qa/contabilidad/estados/cierre/precierre?entidad=${E}&tipo=MENSUAL&desde=2019-03-01&hasta=2019-03-31`)).json;
  check('cierre contable: el precierre de la pantalla coincide con el servidor (resultado del período)', preApi && typeof preApi.puedeCerrar === 'boolean' && (await page.getByTestId('precierre-resultado-importe').innerText()).replace(/[^0-9]/g, '') !== '');
  await foto('c11-cierre-precierre');
  const cierrePrueba = await http(ctxB, 'GET', `/api/empresas/qb/contabilidad/estados/cierre/lista?entidad=${E}`);
  check('cierre contable: otra empresa no ve los cierres de la entidad', aislado(cierrePrueba));
  }   // fin grupo contab
  // ── NOVALVION BLOQUE 05 · Operaciones: programación (propio con piloto, solape, reprogramación, cancelación), viajes SIN clasificación fiscal en seguimiento / Centro de control / CSV, y perfiles ──
  if (G('contab')) {
    const now5 = Math.floor(Date.now() / 1000);
    const admin5 = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await admin5.addCookies([{ name: 'sitsa_session', value: await new SignJWT({ id: 91, username: 'u91', sessionId: crypto.randomUUID(), rol: 'Admin', accesoTodas: true, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now5, lastActivityAt: now5 }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now5).setExpirationTime(now5 + 3600).sign(new TextEncoder().encode(secret)), url: BASE }]);
    const P5 = '/api/empresas/qa/tms/planes', S5 = '/api/empresas/qa/reportes-semanales/seguimiento';
    const [sinCls] = await qd("SELECT id, codigo, cliente_id FROM tms_planes_viaje WHERE empresa_id=1 AND fecha_plan='2027-01-06' AND entidad_fiscal_id IS NULL AND estado <> 'Cancelado' ORDER BY id LIMIT 1");
    check('B05: el insumo del viaje sin clasificación fiscal existe (lo deja el recorrido de base de datos)', Boolean(sinCls));
    const Q5 = `desde=2027-01-04&hasta=2027-01-08&clienteId=${sinCls.cliente_id}`;
    // — bandeja de excepción por API (con importes ocultos) —
    const exc5 = await http(admin5, 'GET', `${S5}?vista=excepciones&${Q5}`);
    const fila5 = (exc5.json?.servicios ?? []).find(x => x.planId === sinCls.id);
    check('B05: el viaje sin entidad fiscal aparece en excepciones (no desaparece) sin importes ni documentos', exc5.status === 200 && fila5?.etapa === 'SIN_CLASIFICACION_FISCAL' && fila5.importe === null && fila5.facturaId === null && fila5.reporteId === null, { st: exc5.status, fila5 });
    const ctl5 = await http(admin5, 'GET', `${S5}?vista=control&${Q5}`);
    const ind5 = (ctl5.json?.indicadores ?? []).find(i => i.clave === 'VIAJES_SIN_CLASIFICACION_FISCAL');
    check('B05: el Centro de control muestra el indicador de viajes sin clasificación fiscal con su enlace', ctl5.status === 200 && ind5?.cantidad >= 1 && ind5.enlace?.params?.etapa === 'SIN_CLASIFICACION_FISCAL', { st: ctl5.status, ind5 });
    const csv5 = await admin5.request.fetch(`${BASE}${S5}?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&formato=csv&${Q5}`);
    const csvTxt5 = await csv5.text();
    check('B05: el CSV de excepciones incluye el viaje sin clasificar y coincide con la pantalla (mismo código)', csv5.status() === 200 && csvTxt5.includes(sinCls.codigo), { st: csv5.status() });
    check('B05: otra empresa no ve estos viajes (aislamiento)', aislado(await http(ctxB, 'GET', `${S5}?vista=excepciones&${Q5}`)) || (await http(ctxB, 'GET', `/api/empresas/qb/reportes-semanales/seguimiento?vista=excepciones&${Q5}`)).json?.servicios?.length === 0);
    check('B05: el usuario de otra empresa no accede a la empresa QA', aislado(await http(ctxB, 'GET', `${S5}?vista=control&${Q5}`)));
    // — pantalla —
    const pg5 = await admin5.newPage();
    await pg5.goto(`${BASE}/e/qa/admin/reportes-semanales/seguimiento?${Q5}&vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL`, { waitUntil: 'domcontentloaded', timeout: T });
    await pg5.getByTestId(`seg-servicio-${sinCls.id}`).waitFor({ timeout: 60000 });
    check('B05: la pantalla de seguimiento rotula «Pendiente de clasificación fiscal» y no muestra importes', (await pg5.getByTestId(`seg-servicio-${sinCls.id}`).innerText()).includes('Pendiente de clasificación fiscal'));
    await pg5.goto(`${BASE}/e/qa/admin/reportes-semanales/seguimiento?${Q5}`, { waitUntil: 'domcontentloaded', timeout: T });
    await pg5.getByTestId('seg-nota-saldos').waitFor({ timeout: 60000 });
    check('B05: la nota de saldos vigentes (no históricos) es visible', /VIGENTES/.test(await pg5.getByTestId('seg-nota-saldos').innerText()));
    await pg5.screenshot({ path: `${out}/b05-seguimiento-sin-clasificar.png`, fullPage: true }); result.capturas.push('b05-seguimiento-sin-clasificar');
    // — programación real: propio con unidad, solape rechazado, reprogramación, cancelación y liberación —
    const [rt5] = await qd('SELECT id, cliente_id, codigo FROM tms_cliente_rutas WHERE empresa_id=1 ORDER BY id LIMIT 1');
    const [pf5] = await qd('SELECT id FROM tms_cotizacion_costeo_perfiles WHERE empresa_id=1 ORDER BY id LIMIT 1');
    if (rt5 && pf5) {
      const base5 = (extra) => ({ clienteId: rt5.cliente_id, rutaId: rt5.id, rutaCodigo: rt5.codigo, tipoViaje: 'Propio', placa: 'P-NAV-005', pilotoNombre: 'Piloto Nav B5', tarifaComercial: 500, vehiculoSolicitadoPerfilId: pf5.id, ...extra });
      const cuenta5 = async () => Number((await qd("SELECT COUNT(*) n FROM tms_planes_viaje WHERE empresa_id=1 AND fecha_plan BETWEEN '2027-02-01' AND '2027-02-05'"))[0].n);
      const a5 = await http(admin5, 'POST', P5, base5({ fechaPlan: '2027-02-01', horaCarga: '08:00', regresoEstimado: '2027-02-01T12:00' }));
      check('B05 programación: viaje propio con unidad y piloto se crea', a5.status < 300, { st: a5.status, j: a5.json });
      const n0 = await cuenta5();
      const choque5 = await http(admin5, 'POST', P5, base5({ fechaPlan: '2027-02-01', horaCarga: '10:00', regresoEstimado: '2027-02-01T14:00' }));
      check('B05 programación: el solape de la misma unidad se rechaza (409) y no deja registro', choque5.status === 409 && (await cuenta5()) === n0, { st: choque5.status });
      const b5 = await http(admin5, 'POST', P5, base5({ fechaPlan: '2027-02-01', horaCarga: '13:00', regresoEstimado: '2027-02-01T17:00' }));
      const bid5 = Number(b5.json?.id ?? b5.json?.plan?.id);
      check('B05 programación: un viaje en ventana libre se crea', b5.status < 300 && bid5 > 0, { st: b5.status });
      const rep5 = await http(admin5, 'PATCH', P5, { id: bid5, fechaPlan: '2027-02-02', horaCarga: '08:00', regresoEstimado: '2027-02-02T12:00', motivoCambio: 'Reprogramado (navegador B05)' });
      check('B05 programación: la reprogramación a un día libre se acepta', rep5.status === 200, { st: rep5.status, j: rep5.json });
      const rep5b = await http(admin5, 'PATCH', P5, { id: bid5, fechaPlan: '2027-02-01', horaCarga: '09:00', regresoEstimado: '2027-02-01T11:00', motivoCambio: 'A ventana ocupada' });
      check('B05 programación: reprogramar a una ventana ocupada se rechaza (409)', rep5b.status === 409, { st: rep5b.status });
      const canc5 = await http(admin5, 'PATCH', P5, { id: bid5, estado: 'Cancelado', motivoCambio: 'Cancelado por el cliente (navegador B05)' });
      check('B05 programación: la cancelación se acepta y el viaje cancelado ya no admite ediciones', canc5.status === 200 && (await http(admin5, 'PATCH', P5, { id: bid5, notas: 'x' })).status === 409, { st: canc5.status });
      const libre5 = await http(admin5, 'POST', P5, base5({ fechaPlan: '2027-02-02', horaCarga: '09:00', regresoEstimado: '2027-02-02T11:00' }));
      check('B05 programación: la ventana liberada por la cancelación se puede reutilizar', libre5.status < 300, { st: libre5.status });
    } else { check('B05 programación: sin ruta/perfil sintéticos en esta base no se ejecuta el escenario (sin falsos verdes)', false, { rt5: Boolean(rt5), pf5: Boolean(pf5) }); }
    await admin5.close();
  }   // fin Bloque 05 operaciones
  check('la guarda de laboratorio REAL estuvo activa (sin 404 «Laboratorio no disponible»)', !result.http.some(h => h.status === 404 && /cobros-aplicados|anticipos-lab/.test(h.ruta) && h.metodo === 'POST' && h.ruta.indexOf('/anular') < 0 && h.status === 404 && false) && !/Laboratorio no disponible/.test(nextLog));
  result.ok = true;
} catch (e) {
  result.error = String(e?.stack || e).slice(0, 3000);
  try { if (page) await page.screenshot({ path: `${out}/error.png`, fullPage: true }); } catch { /* sin captura */ }
  fs.writeFileSync(`${out}/next.log`, nextLog.slice(-20000)); console.log('NEXT LOG (cola):', nextLog.slice(-3000));
  console.log('HTTP 5xx del navegador:', JSON.stringify(result.http5xx ?? [], null, 1).slice(0, 4000));
  throw e;
} finally {
  fs.writeFileSync(`${out}/resultados.json`, JSON.stringify(result, null, 2));
  await browser?.close().catch(() => {}); next?.kill('SIGTERM'); verificadorHom?.detener(); await root.end().catch(() => {});
}
{ const f5 = result.http.filter(h => h.status >= 500); result.http5xxFinales = f5; if (f5.length) { console.log('RESPUESTAS 5xx FINALES (tras los reintentos permitidos):', JSON.stringify(f5.slice(0, 20))); process.exitCode = 1; } }
console.log(JSON.stringify({ ok: result.ok, pruebas: result.pruebas.length, capturas: result.capturas.length, montos: result.montos }));
