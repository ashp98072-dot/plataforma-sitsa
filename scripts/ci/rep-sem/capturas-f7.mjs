// MIL-ACEL-07 (F7) — recorrido con Playwright + Chrome real desde la INTERFAZ: reporte aprobado → borrador de factura → Facturación. Datos SINTÉTICOS; proveedor fiscal sintético de laboratorio.
// Se ejecuta DESPUÉS de capturas-f6 (deja el reporte APROBADO) con el mismo laboratorio:  node capturas-f7.mjs [--salida=docs/MIL-ACEL/evidencia-f7]   (ver recorrido-f7.sh)
import { createRequire } from "node:module";
import { conexionCli } from "./lib/cli.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const require = createRequire(process.env.PW_NODE_MODULES || "/opt/npm-tools/node_modules/");
const { chromium } = require("playwright");
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const OUT = arg.salida || "docs/MIL-ACEL/evidencia-f7";
mkdirSync(OUT, { recursive: true });
const lab = JSON.parse(readFileSync(arg.lab || "/tmp/rep-lab/laboratorio-f2.json", "utf8"));
const BASE = arg.base || "http://127.0.0.1:3111";
const slug = lab.empresas.e1;
const SOCK = process.env.REP_DB_SOCKET || "/tmp/mdb.sock";
const resultados = [];
const marca = (id, ok, detalle = "") => { resultados.push({ id, ok, detalle }); console.log(`${ok ? "OK   " : "FALLA"} ${id} ${detalle}`); };
const mdb = (q, input) => execFileSync("mariadb", [...conexionCli(), "-uroot", "-N", "-B", lab.env.DB_NAME, ...(q ? ["-e", q] : [])], { encoding: "utf8", input }).trim();
const sql = (q) => mdb(q);
const hasta = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((x) => setTimeout(x, 400)); } return false; };
async function api(fn) { let r; for (let i = 0; i < 4; i++) { r = await fn(); if (r.status() !== 500) return r; await new Promise((x) => setTimeout(x, 2500)); } return r; }

const id = Number(sql("SELECT id FROM rep_reportes ORDER BY id LIMIT 1"));
marca("P0", sql(`SELECT estado FROM rep_reportes WHERE id=${id}`) === "APROBADO", "precondición: el reporte del laboratorio quedó APROBADO por el recorrido F6");

// ---------- Preparación de Facturación en el laboratorio (migraciones fiscales de Milenium + atribución; sin tocar el reporte) ----------
const e1 = Number(sql(`SELECT id FROM empresas WHERE slug='${slug}'`)), entA = lab.entidades.a;
const adminId = Number(sql("SELECT id FROM usuarios WHERE username='lab.admin'"));
const clienteTms = Number(sql(`SELECT cliente_tms_id FROM rep_reportes WHERE id=${id}`));
const yaMigrado = sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='cont_fiscal_asignaciones'") === "1";
if (!yaMigrado) for (const f of ["fiscal-fuente-preparada", "fiscal-permisos-b1", "fiscal-version-asignacion", "fiscal-estado-reportes", "tms-atribucion-fiscal"]) mdb(null, readFileSync(`sql/migrate-2026-12-${f}.sql`));
sql(`INSERT IGNORE INTO usuario_empresa(usuario_id,empresa_id) VALUES (${adminId},${e1})`);   // la autorización fiscal B1 exige vínculo explícito usuario↔empresa (no basta acceso_todas_empresas)
sql(`INSERT IGNORE INTO cont_fiscal_autoridades(empresa_id,usuario_id,activa) VALUES (${e1},${adminId},1)`);
sql(`INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (${e1},${entA},${adminId},1,${adminId},1,1,1) ON DUPLICATE KEY UPDATE vigente=1,puede_consultar=1,puede_gestionar=1,puede_aprobar=1`);
sql(`INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (${e1},${clienteTms},${entA},1) ON DUPLICATE KEY UPDATE vigente=1`);
sql(`INSERT IGNORE INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (${e1},'HABILITADO',1,${adminId})`);
sql(`UPDATE tms_planes_viaje SET entidad_fiscal_id=${entA} WHERE id IN (SELECT plan_id FROM rep_reporte_lineas WHERE reporte_id=${id} AND vigente=1)`);

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
async function sesion(u) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const r = await ctx.request.post(`${BASE}/api/auth/login`, { data: { username: u.username, password: u.password } });
  if (!r.ok()) throw new Error(`login ${u.username}: ${r.status()}`);
  return ctx;
}
const prep = await sesion(lab.usuarios.admin);            // :G generar borrador de factura
const lector = await sesion(lab.usuarios.lector);         // sin :G
const URL_R = `${BASE}/e/${slug}/admin/reportes-semanales/reportes/${id}`;
const facturaPanel = (pg) => pg.getByTestId("factura-panel");
async function abrir(ctx) {
  const pg = await ctx.newPage();
  for (let i = 0; i < 3; i++) { await pg.goto(URL_R, { waitUntil: "networkidle" }); try { await facturaPanel(pg).waitFor({ timeout: 40000 }); break; } catch { /* next dev compila bajo demanda */ } }
  return pg;
}
const nFact = () => Number(sql("SELECT COUNT(*) FROM fact_facturas WHERE estado_admin<>'Anulada' AND id IN (SELECT factura_id FROM rep_linea_facturas)"));

// 1) Sin permiso :G el botón no existe y el POST directo se rechaza
let pg = await abrir(lector);
marca("F0", (await pg.getByTestId("factura-generar").count()) === 0, "un usuario sin permiso F7 no ve el botón de generar");
await pg.screenshot({ path: `${OUT}/01-sin-permiso.png`, fullPage: true }); await pg.close();
const sinPerm = await api(() => lector.request.post(`${BASE}/api/empresas/${slug}/reportes-semanales/reportes/${id}/factura`, { data: {} }));
marca("F1", [403, 404].includes(sinPerm.status()) && nFact() === 0, `POST directo sin permiso: ${sinPerm.status()} y sin facturas`);

// 2) Generar desde la pantalla
pg = await abrir(prep);
await pg.getByTestId("factura-vacio").waitFor({ timeout: 30000 });
await pg.screenshot({ path: `${OUT}/02-reporte-aprobado-sin-factura.png`, fullPage: true });
await pg.getByTestId("factura-generar").click();
const aparecio = await hasta(async () => nFact() === 1);
marca("F2", aparecio, "clic en «Generar borrador de factura»: se crea UNA factura");
await pg.getByTestId("factura-tabla").waitFor({ timeout: 30000 });
await pg.screenshot({ path: `${OUT}/03-borrador-generado.png`, fullPage: true });
const fila = sql(`SELECT CONCAT(f.estado_admin,'|',f.entidad_id,'|',f.monto_total,'|',(SELECT COUNT(*) FROM rep_linea_facturas WHERE factura_id=f.id AND vigente=1)) FROM fact_facturas f WHERE f.id IN (SELECT factura_id FROM rep_linea_facturas) LIMIT 1`).split("|");
const totalReporte = sql(`SELECT aprobado_total FROM rep_reportes WHERE id=${id}`);
marca("F3", fila[0] === "Borrador" && Number(fila[1]) === entA && Number(fila[3]) === Number(sql(`SELECT COUNT(*) FROM rep_reporte_lineas WHERE reporte_id=${id} AND vigente=1`)), `estado ${fila[0]}, entidad ${fila[1]}, ${fila[3]} vínculos vigentes`);
marca("F4", Number(fila[2]) >= Number(totalReporte) && Number(fila[2]) <= Number(totalReporte) * 1.0001 + 0.01, `importe de la factura ${fila[2]} = total aprobado del reporte ${totalReporte} (IVA definido por línea: incluido)`);
marca("F5", sql("SELECT COUNT(*) FROM fel_documentos") === "0" && sql("SELECT COUNT(*) FROM fact_facturas WHERE estado_admin='Emitida' AND id IN (SELECT factura_id FROM rep_linea_facturas)") === "0", "no se emitió ni certificó nada");

// 3) Recargar: ya no ofrece generar (idempotencia en pantalla) y el reintento por API devuelve la MISMA factura
await pg.reload({ waitUntil: "networkidle" }); await facturaPanel(pg).waitFor({ timeout: 40000 });
// Causa del fallo del run 51707696735: el panel se pinta con «Cargando…» y la consulta de facturas vinculadas termina después de la red inactiva; la aserción F6 (sin cambios) se evaluaba antes de que terminara la carga. Se espera el final de la carga (tabla o aviso de vacío), no se relaja la aserción.
await pg.locator('[data-testid="factura-tabla"], [data-testid="factura-vacio"]').first().waitFor({ timeout: 40000 });
marca("F6", (await pg.getByTestId("factura-generar").count()) === 0 && (await pg.getByTestId("factura-tabla").count()) === 1, "tras recargar se muestra la factura vinculada y no se ofrece generar otra");
await pg.close();
const antes = sql("SELECT MIN(factura_id) FROM rep_linea_facturas");
const rs = await Promise.all([1, 2, 3, 4].map(() => api(() => prep.request.post(`${BASE}/api/empresas/${slug}/reportes-semanales/reportes/${id}/factura`, { data: {} }))));
const cuerpos = await Promise.all(rs.map((r) => r.json()));
marca("F7", rs.every((r) => r.status() === 200) && cuerpos.every((c) => String(c.facturaId) === antes && c.reutilizada === true) && nFact() === 1, "4 reintentos simultáneos: la misma factura, sin duplicar");

// 4) La factura es visible en Facturación como Borrador
const fp = await prep.newPage();
for (let i = 0; i < 3; i++) { await fp.goto(`${BASE}/e/${slug}/facturacion`, { waitUntil: "networkidle" }); if (await fp.locator("tbody tr", { hasText: "Borrador" }).first().isVisible().catch(() => false)) break; await new Promise((x) => setTimeout(x, 3000)); }
await fp.screenshot({ path: `${OUT}/04-facturacion-borrador.png`, fullPage: true });
const filaUi = fp.locator("tbody tr", { hasText: "Borrador" }).filter({ hasText: /2,480\.50/ });
marca("F8", (await filaUi.count()) >= 1, "la pantalla de Facturación lista el borrador creado (Borrador · Q2,480.50)");
await fp.close();

// 5) Anular la factura libera las líneas: se puede generar otra y queda historial
const fid = Number(antes);
const an = await api(() => prep.request.post(`${BASE}/api/empresas/${slug}/facturacion/facturas/${fid}/anular`, { data: { motivo: "Prueba F7 del recorrido" } }));
marca("F9", an.status() === 200 && sql(`SELECT COUNT(*) FROM rep_linea_facturas WHERE factura_id=${fid} AND vigente=0`) !== "0", `anular el borrador cierra los vínculos (${an.status()})`);
pg = await abrir(prep);
await pg.getByTestId("factura-generar").waitFor({ timeout: 30000 });
await pg.screenshot({ path: `${OUT}/05-tras-anular-puede-regenerar.png`, fullPage: true });
await pg.getByTestId("factura-generar").click();
marca("F10", await hasta(async () => nFact() === 1 && sql("SELECT COUNT(DISTINCT factura_id) FROM rep_linea_facturas") === "2"), "tras anular se genera una factura nueva; el vínculo anterior se conserva cerrado");
await pg.getByTestId("factura-tabla").waitFor({ timeout: 30000 });
await pg.screenshot({ path: `${OUT}/06-historial-vinculos.png`, fullPage: true });
await pg.close();

// 6) Recorrido de Facturación desde la pantalla: Borrador → Emitida → Anulada (sin certificación: no hay partida; el flujo certificado se acredita en recorrido-contable-factura.db.test.ts)
const fid2 = Number(sql("SELECT id FROM fact_facturas ORDER BY id DESC LIMIT 1"));
const fz = await prep.newPage();
async function abrirFila(estado) {
  for (let i = 0; i < 3; i++) { await fz.goto(`${BASE}/e/${slug}/facturacion`, { waitUntil: "networkidle" }); if (await fz.locator("tbody tr", { hasText: estado }).first().isVisible().catch(() => false)) break; await new Promise((x) => setTimeout(x, 3000)); }
  await fz.locator("tbody tr", { hasText: estado }).filter({ hasText: /2,480\.50/ }).first().getByRole("button", { name: "Ver detalle" }).click();
}
await abrirFila("Borrador");
await fz.getByRole("button", { name: "Emitir factura" }).click();
await fz.getByPlaceholder("Requerido").fill("A-0001");
await fz.locator('input[type="date"]').last().fill("2026-12-14");
await fz.screenshot({ path: `${OUT}/07-facturacion-confirmar-emision.png`, fullPage: true });
const respEmitir = fz.waitForResponse((r) => /\/facturas\/\d+\/emitir/.test(r.url()), { timeout: 30000 }).catch(() => null);
await fz.getByRole("button", { name: "Confirmar emisión" }).click();
const re = await respEmitir;
if (re && re.status() !== 200) console.log(`DIAGNÓSTICO F11: POST emitir → ${re.status()} ${(await re.text()).slice(0, 300)}`);
else if (!re) console.log("DIAGNÓSTICO F11: no hubo respuesta de /emitir en 30 s");
marca("F11", await hasta(async () => sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid2}`) === "Emitida"), "desde la pantalla: Borrador → Emitida con número y fecha");
marca("F12", sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='cont_eventos'") === "0" || sql("SELECT COUNT(*) FROM cont_eventos") === "0", "sin certificación ni marca de laboratorio la emisión no genera evento ni partida");
await fz.screenshot({ path: `${OUT}/08-facturacion-emitida.png`, fullPage: true });
await abrirFila("Emitida");
await fz.getByRole("button", { name: /Anular factura/ }).first().click();
await fz.getByLabel(/Motivo de la anula/).fill("Prueba del recorrido de Facturación");
await fz.getByRole("button", { name: "Confirmar anulación" }).click();
marca("F13", await hasta(async () => sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid2}`) === "Anulada") && sql(`SELECT COUNT(*) FROM rep_linea_facturas WHERE factura_id=${fid2} AND vigente=1`) === "0", "desde la pantalla: Emitida → Anulada, el reporte queda libre (vínculos cerrados)");
await fz.screenshot({ path: `${OUT}/09-facturacion-anulada.png`, fullPage: true });
await fz.close();

// 7) Anulación de factura CERTIFICADA (documento fiscal SIMULADO sembrado en el laboratorio): la anulación interna se rechaza; la solicitud fiscal simulada la completa; una respuesta incierta deja la factura pendiente.
const yaFel = sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='fel_documentos'") === "1";
if (!yaFel) mdb(null, readFileSync("sql/migrate-2026-10-fel-2a-modelo.sql"));
sql(`INSERT IGNORE INTO fel_emisores(empresa_id,entidad_id,modo) VALUES (${e1},${entA},'TEST')`);
const emisor = Number(sql(`SELECT id FROM fel_emisores WHERE empresa_id=${e1} AND entidad_id=${entA}`));
sql(`INSERT IGNORE INTO fel_emisor_ambientes(empresa_id,emisor_id,ambiente,proveedor,nit_emisor,nombre_fiscal) VALUES (${e1},${emisor},'TEST','MOCK','NIT-PRUEBA','Emisor de prueba')`);
let secuenciaFel = 0;
function sembrarCertificada(facturaId, ref) {
  secuenciaFel++;
  sql(`INSERT INTO fel_documentos(empresa_id,factura_id,emisor_id,entidad_id,ambiente,proveedor,tipo_documento,estado,referencia_emisor,huella_dto,dto_json,autorizacion,serie,numero,fecha_certificacion,creado_por)
       VALUES (${e1},${facturaId},${emisor},${entA},'TEST','MOCK','FACTURA','CERTIFICADO','${ref}','${"a".repeat(63)}${secuenciaFel}','{}','MOCK-LAB-${secuenciaFel}','MOCK','${secuenciaFel}0001',NOW(),${adminId})`);
}
async function nuevoBorrador() {
  const p2 = await abrir(prep);
  await p2.getByTestId("factura-generar").waitFor({ timeout: 30000 });
  await p2.getByTestId("factura-generar").click();
  const ok = await hasta(async () => nFact() === 1);
  await p2.close();
  return ok ? Number(sql("SELECT id FROM fact_facturas ORDER BY id DESC LIMIT 1")) : 0;
}
// 7a) certificada y anulable por la vía fiscal
const fidA = await nuevoBorrador();
sembrarCertificada(fidA, "11111111-1111-4111-8111-111111111111");
const fa = await prep.newPage();
async function filaEstado(pagina, estado) {
  for (let i = 0; i < 3; i++) { await pagina.goto(`${BASE}/e/${slug}/facturacion`, { waitUntil: "networkidle" }); if (await pagina.locator("tbody tr", { hasText: estado }).first().isVisible().catch(() => false)) break; await new Promise((x) => setTimeout(x, 3000)); }
  await pagina.locator("tbody tr", { hasText: estado }).filter({ hasText: /2,480\.50/ }).first().getByRole("button", { name: "Ver detalle" }).click();
}
async function emitirEn(pagina, facturaId, numero) {
  await filaEstado(pagina, "Borrador");
  await pagina.getByRole("button", { name: "Emitir factura" }).click();
  await pagina.getByPlaceholder("Requerido").fill(numero);
  await pagina.locator('input[type="date"]').last().fill("2026-12-14");
  const respuesta = pagina.waitForResponse((r) => /\/facturas\/\d+\/emitir/.test(r.url()), { timeout: 30000 }).catch(() => null);
  await pagina.getByRole("button", { name: "Confirmar emisión" }).click();
  const rr = await respuesta;
  if (!rr) console.log("DIAGNÓSTICO emitirEn: sin respuesta de /emitir en 30 s");
  else if (rr.status() !== 200) console.log(`DIAGNÓSTICO emitirEn: POST emitir → ${rr.status()} ${(await rr.text()).slice(0, 300)}`);
  return hasta(async () => sql(`SELECT estado_admin FROM fact_facturas WHERE id=${facturaId}`) === "Emitida");
}
marca("F14", fidA > 0 && await emitirEn(fa, fidA, "A-0002"), "factura con documento fiscal simulado CERTIFICADO: se emite desde la pantalla");
await filaEstado(fa, "Emitida");
await fa.getByRole("button", { name: "Anular factura" }).first().click();
await fa.getByLabel(/Motivo de la anula/).fill("Error en el documento original");
await fa.getByRole("button", { name: "Confirmar anulación" }).click();
await fa.getByTestId("anulacion-fiscal-solicitar").waitFor({ timeout: 30000 });
marca("F15", sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fidA}`) === "Emitida" && /ANULACION_FISCAL_REQUERIDA/.test(await fa.getByTestId("anular-error").innerText()), "anulación interna de una factura certificada: rechazada; la pantalla ofrece solicitar la anulación fiscal");
await fa.screenshot({ path: `${OUT}/10-anulacion-certificada-requerida.png`, fullPage: true });
await fa.getByTestId("anulacion-fiscal-solicitar").click();
marca("F16", await hasta(async () => sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fidA}`) === "Anulada") && sql(`SELECT COUNT(*) FROM fel_intentos WHERE tipo='ANULAR'`) === "1", "solicitud fiscal simulada confirmada: la factura queda Anulada (una sola solicitud externa)");
await fa.screenshot({ path: `${OUT}/11-anulacion-certificada-completada.png`, fullPage: true });
// 7b) respuesta fiscal incierta: queda pendiente y NO se anula ni se reenvía
const fidB = await nuevoBorrador();
sembrarCertificada(fidB, "99999999-9999-4999-8999-999999999999");
marca("F17", fidB > 0 && fidB !== fidA && await emitirEn(fa, fidB, "A-0003"), "segunda factura certificada se emite desde la pantalla");
await filaEstado(fa, "Emitida");
await fa.getByRole("button", { name: "Anular factura" }).first().click();
await fa.getByLabel(/Motivo de la anula/).fill("Anulación con respuesta incierta");
await fa.getByRole("button", { name: "Confirmar anulación" }).click();
await fa.getByTestId("anulacion-fiscal-solicitar").waitFor({ timeout: 30000 });
await fa.getByTestId("anulacion-fiscal-solicitar").click();
await fa.getByTestId("anulacion-fiscal-pendiente").waitFor({ timeout: 30000 });
const intentosTrasPrimera = sql(`SELECT COUNT(*) FROM fel_intentos WHERE tipo='ANULAR'`);
marca("F18", sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fidB}`) === "Emitida" && sql(`SELECT estado FROM fel_documentos WHERE factura_id=${fidB}`) === "CERTIFICADO", "respuesta fiscal incierta: la factura sigue Emitida y el documento CERTIFICADO (pendiente de confirmación, sin anular)");
await fa.screenshot({ path: `${OUT}/12-anulacion-certificada-incierta.png`, fullPage: true });
await fa.getByTestId("anulacion-fiscal-solicitar").click();
await new Promise((x) => setTimeout(x, 2500));
marca("F19", sql(`SELECT COUNT(*) FROM fel_intentos WHERE tipo='ANULAR'`) === intentosTrasPrimera && sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fidB}`) === "Emitida", "reintentar la solicitud incierta no reenvía la anulación ni la completa");
await fa.close();

// 8) MIL-ACEL-20 P2-B (tramo final): certificación simulada → emisión → cartera abierta (CxC informativa). El vencimiento NO existe en el modelo: se muestra «No disponible», no se inventa.
const cxc = await api(() => prep.request.get(`${BASE}/api/empresas/${slug}/facturacion/cuentas-por-cobrar?entidad=${entA}`));
const cxcTxt = await cxc.text();
marca("F20", cxc.status() === 200 && /A-0003/.test(cxcTxt) && /2480\.5/.test(cxcTxt), `la factura emitida y certificada (A-0003, 2480.50) aparece en la cartera abierta (${cxc.status()})`);
marca("F21", !/A-0002/.test(cxcTxt) && /No disponible/.test(cxcTxt), "la factura anulada (A-0002) NO aparece en la cartera y el vencimiento se muestra «No disponible» (no se inventa)");
marca("F22", sql(`SELECT CAST(monto_total AS CHAR) FROM fact_facturas WHERE id=${fidB}`) === "2480.50" && sql(`SELECT COUNT(*) FROM fact_pagos WHERE factura_id=${fidB}`) === "0", "importe persistido 2480.50 sin pagos: el saldo informativo es el total");
const cxcAjena = await api(() => lector.request.get(`${BASE}/api/empresas/${slug}/facturacion/cuentas-por-cobrar?entidad=999999`));
marca("F23", cxcAjena.status() >= 400 || !/A-0003/.test(await cxcAjena.text()), "una entidad ajena/inexistente no devuelve documentos de la cartera");
const fcx = await prep.newPage();
await fcx.goto(`${BASE}/e/${slug}/facturacion/cuentas-por-cobrar`, { waitUntil: "networkidle" }).catch(() => {});
await new Promise((x) => setTimeout(x, 2500));
await fcx.screenshot({ path: `${OUT}/13-cartera-abierta-cxc.png`, fullPage: true });
await fcx.close();

// (El bloqueo por IVA sin definir se acredita en desde-reporte.db.test.ts y http-factura.test.ts: el tratamiento de IVA forma parte de la huella aprobada y no puede cambiarse después de aprobar.)

for (const c of [prep, lector]) await c.close();
await browser.close();
const fallas = resultados.filter((r) => !r.ok);
writeFileSync(`${OUT}/resultados.json`, JSON.stringify({ total: resultados.length, fallas: fallas.length, resultados }, null, 2));
console.log(`\nF7: ${resultados.length - fallas.length}/${resultados.length} verificaciones correctas`);
process.exit(fallas.length ? 1 : 0);
