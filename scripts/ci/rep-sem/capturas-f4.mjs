// REP-SEM-06 (F4d) — recorrido visual con Playwright + Chrome real contra el laboratorio (datos SINTÉTICOS). Reproducible:
//   1) REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock node scripts/ci/rep-sem/laboratorio-f2.mjs --accion=crear --salida=/tmp/rep-lab
//   2) con las variables del laboratorio: npx next dev --webpack -p 3111 -H 127.0.0.1
//   3) node scripts/ci/rep-sem/capturas-f4.mjs [--salida=docs/reportes-semanales/evidencia-f4]
import { createRequire } from "node:module";
import { conexionCli } from "./lib/cli.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const require = createRequire(process.env.PW_NODE_MODULES || "/opt/npm-tools/node_modules/");
const { chromium } = require("playwright");
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const OUT = arg.salida || "docs/reportes-semanales/evidencia-f4";
mkdirSync(OUT, { recursive: true });
const lab = JSON.parse(readFileSync(arg.lab || "/tmp/rep-lab/laboratorio-f2.json", "utf8"));
const BASE = arg.base || "http://127.0.0.1:3111";
const slug = lab.empresas.e1;
const API = `${BASE}/api/empresas/${slug}/reportes-semanales`;
const resultados = [];
const marca = (id, ok, detalle = "") => { resultados.push({ id, ok, detalle }); console.log(`${ok ? "OK   " : "FALLA"} ${id} ${detalle}`); };
const sql = (q) => execFileSync("mariadb", [...conexionCli(), "-uroot", "-N", "-B", lab.env.DB_NAME, "-e", q], { encoding: "utf8" }).trim();
const PROG = ["tms_planes_viaje", "tms_ruta_tarifas", "tms_cliente_rutas", "flota_viajes", "fact_facturas", "fact_factura_viajes"];
const checksums = () => JSON.stringify(Object.fromEntries(PROG.map((t) => [t, sql(`CHECKSUM TABLE ${t}`).split("\t")[1]])));
const antesProg = checksums();
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
async function sesion(u, vp = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport: vp });
  const r = await ctx.request.post(`${BASE}/api/auth/login`, { data: { username: u.username, password: u.password } });
  if (!r.ok()) throw new Error(`login ${u.username}: ${r.status()}`);
  return ctx;
}
async function api(fn) { let r; for (let i = 0; i < 4; i++) { r = await fn(); if (r.status() !== 500) return r; await new Promise((x) => setTimeout(x, 2500)); } return r; }
async function hasta(fn, ms = 20000) { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return v; }
const idReporte = Number(sql("SELECT id FROM rep_reportes ORDER BY id LIMIT 1"));
const alfa = Number(sql("SELECT id FROM tms_clientes WHERE nombre='Alfa Distribuidora' LIMIT 1"));
const URL_T = `${BASE}/e/${slug}/admin/reportes-semanales/tarifas`;
const URL_R = `${BASE}/e/${slug}/admin/reportes-semanales/reportes/${idReporte}`;

async function abrirTarifas(ctx, cliente = "Alfa") {
  const pg = await ctx.newPage();
  for (let i = 0; i < 3; i++) {
    await pg.goto(URL_T, { waitUntil: "networkidle" });
    try { await pg.getByRole("heading", { name: "Tarifas de reportes semanales" }).waitFor({ timeout: 40000 }); break; } catch { /* next dev compila bajo demanda */ }
  }
  await pg.locator("#tf-cliente").fill(cliente);
  await pg.getByRole("option", { name: /Alfa/ }).first().click();
  return pg;
}
async function abrirReporte(ctx) {
  const pg = await ctx.newPage();
  for (let i = 0; i < 3; i++) {
    await pg.goto(URL_R, { waitUntil: "networkidle" });
    try { await pg.getByRole("heading", { name: "Viajes del reporte" }).waitFor({ timeout: 40000 }); break; } catch { /* reintento */ }
  }
  return pg;
}
const calentar = async (ctx) => { for (const r of ["tarifas?clienteId=1", "tarifas/rutas?clienteId=1", "tarifas/adopcion/previa?clienteId=1", `reportes/${idReporte}/economia`]) await api(() => ctx.request.get(`${API}/${r}`)); };

// ---------- 1) Consulta (T1): ve, no gestiona ni adopta ----------
const cons = await sesion(lab.usuarios.consultor); await calentar(cons);
const pc = await abrirTarifas(cons);
await pc.getByText("Permisos en este cliente").waitFor({ timeout: 30000 });
const tCons = await pc.locator("body").innerText();
marca("T1", /consulta · sin gestión · sin adopción/.test(tCons) && (await pc.getByRole("region", { name: "Nueva tarifa" }).count()) === 0 && (await pc.getByRole("region", { name: "Adopción desde Programación" }).count()) === 0, "consulta: ve el catálogo, sin formulario de alta ni adopción");
await pc.screenshot({ path: `${OUT}/01-consulta-solo-lectura.png`, fullPage: true });
const prevCons = await api(() => cons.request.get(`${API}/tarifas/adopcion/previa?clienteId=${alfa}`));
const altaCons = await api(() => cons.request.post(`${API}/tarifas`, { data: { clienteId: alfa, rutaId: 0, tamano: "", modo: "FIJA", monto: "1", moneda: "GTQ", vigenteDesde: "2026-01-01", motivo: "intento de consulta", clave: `cons-${Date.now()}-abcd` } }));
marca("T2", prevCons.status() === 403 && altaCons.status() === 403, `consulta: la vista previa de adopción y el alta responden ${prevCons.status()}/${altaCons.status()} (403)`);

// ---------- 2) Gestión (T2): alta sí, adopción no ----------
const ges = await sesion(lab.usuarios.gestor); await calentar(ges);
const pg2 = await abrirTarifas(ges);
await pg2.getByText("Permisos en este cliente").waitFor({ timeout: 30000 });
marca("T3", (await pg2.getByRole("region", { name: "Nueva tarifa" }).count()) === 1 && (await pg2.getByRole("region", { name: "Adopción desde Programación" }).count()) === 0, "gestión: puede registrar tarifas pero NO adoptar desde Programación");
await pg2.screenshot({ path: `${OUT}/02-gestion-sin-adopcion.png`, fullPage: true });
await pg2.close();

// ---------- 3) Cliente con dos entidades, usuario autorizado para una ----------
const una = await sesion(lab.usuarios.unaEntidad);
const pu = await abrirTarifas(una);
await pu.getByRole("alert").waitFor({ timeout: 30000 });
const rUna = [await api(() => una.request.get(`${API}/tarifas?clienteId=${alfa}`)), await api(() => una.request.get(`${API}/reportes/${idReporte}/economia`)), await api(() => una.request.post(`${API}/tarifas`, { data: { clienteId: alfa, rutaId: 0, tamano: "", modo: "FIJA", monto: "1", moneda: "GTQ", vigenteDesde: "2026-01-01", motivo: "intento una entidad", clave: `una-${Date.now()}-abcd` } }))];
marca("E1", /sin autorización fiscal sobre todas sus entidades/.test(await pu.locator("body").innerText()) && rUna.every((r) => r.status() === 404), `una de dos entidades: la interfaz niega el catálogo y la API responde ${rUna.map((r) => r.status()).join("/")} (404, sin conceder acceso económico por omisión)`);
await pu.screenshot({ path: `${OUT}/03-una-entidad-sin-acceso-al-catalogo.png` });
await una.close();

// ---------- 4) Administración completa: adopción, alta, reemplazo, historial ----------
const adm = await sesion(lab.usuarios.admin); await calentar(adm);
const pa = await abrirTarifas(adm);
await pa.getByRole("button", { name: "Ver vista previa" }).click();
await pa.getByRole("region", { name: "Adopción desde Programación" }).getByText("R-GUA-XEL").waitFor({ timeout: 30000 });
await pa.screenshot({ path: `${OUT}/04-adopcion-vista-previa.png`, fullPage: true });
const progAntes = sql("SELECT COUNT(*) FROM tms_ruta_tarifas");
marca("A1", Number(sql("SELECT COUNT(*) FROM rep_tarifas")) === 0, "la vista previa no escribió nada en rep_tarifas");
await pa.getByLabel("Adoptar R-GUA-XEL").check(); await pa.getByLabel("Adoptar R-GUA-ESC").check();
await pa.getByLabel("Motivo de la adopción (obligatorio)").fill("Adopción inicial del catálogo vigente");
await pa.getByRole("button", { name: /Adoptar 2 seleccionadas/ }).click();
await pa.getByText("2 tarifa(s) adoptada(s) desde Programación.").waitFor({ timeout: 30000 });
await pa.screenshot({ path: `${OUT}/05-adopcion-realizada.png`, fullPage: true });
marca("A2", Number(sql("SELECT COUNT(*) FROM rep_tarifas")) === 2 && sql("SELECT moneda FROM rep_tarifas ORDER BY id").split("\n").every((m) => m === "GTQ") && progAntes === sql("SELECT COUNT(*) FROM tms_ruta_tarifas"), "adopción explícita: 2 tarifas en el catálogo interno (la «Q» de Programación se guarda como GTQ) y Programación intacta");
// alta POR_KM
const alta = pa.getByRole("region", { name: "Nueva tarifa" });
await alta.locator("select").nth(0).selectOption({ label: "R-GUA-PET — Guatemala – Petén" });
await alta.locator("select").nth(1).selectOption("POR_KM"); await alta.getByLabel("Monto en GTQ (mayor que cero)").fill("9.37");
await alta.getByLabel("Rige desde").fill("2026-01-01"); await alta.getByLabel("Motivo (obligatorio)").fill("Tarifa por kilómetro acordada");
await alta.getByRole("button", { name: "Registrar tarifa" }).click();
await pa.getByText("Tarifa registrada.").waitFor({ timeout: 30000 });
marca("A3", Number(sql("SELECT COUNT(*) FROM rep_tarifas WHERE modo='POR_KM'")) === 1, "alta de una tarifa por kilómetro desde la interfaz");
// rechazo: monto en cero
await alta.getByLabel("Monto en GTQ (mayor que cero)").fill("0"); await alta.getByLabel("Rige desde").fill("2026-02-01"); await alta.getByLabel("Motivo (obligatorio)").fill("Intento con monto cero");
await alta.getByRole("button", { name: "Registrar tarifa" }).click();
await pa.locator("div[role=alert]").first().waitFor({ timeout: 30000 });
marca("A4", Number(sql("SELECT COUNT(*) FROM rep_tarifas")) === 3, `monto cero rechazado: «${(await pa.locator("div[role=alert]").first().innerText()).slice(0, 90)}»`);
await pa.screenshot({ path: `${OUT}/06-alta-y-rechazo-monto-cero.png`, fullPage: true });
// historial
await pa.locator("tr", { hasText: "R-GUA-XEL" }).getByRole("button", { name: "Historial" }).click();
await pa.getByRole("list", { name: "Historial de la tarifa" }).waitFor({ timeout: 20000 });
await pa.screenshot({ path: `${OUT}/07-historial-tarifa.png`, fullPage: true });
await pa.close();

// ---------- 5) Economía del reporte ----------
const pr = await abrirReporte(adm);
await pr.getByRole("region", { name: "Economía del reporte" }).waitFor({ timeout: 40000 });
await pr.screenshot({ path: `${OUT}/08-economia-sin-calcular.png`, fullPage: true });
await pr.getByRole("button", { name: /Calcular \/ recalcular/ }).click();
await pr.getByText(/Cálculo guardado/).waitFor({ timeout: 30000 });
const eco1 = await pr.getByRole("region", { name: "Economía del reporte" }).innerText();
marca("K1", /1425\.00/.test(eco1) && /Moneda no determinada/.test(eco1), "cálculo: R-GUA-XEL = 1425.00; la línea con moneda ausente queda «Moneda no determinada» (no se asume GTQ)");
await pr.screenshot({ path: `${OUT}/09-calculo-moneda-no-determinada.png`, fullPage: true });
// confirmar moneda de la 2.ª línea (acción explícita y auditada)
const filaEsc = () => pr.getByRole("region", { name: "Economía del reporte" }).locator("tr").filter({ hasText: /Moneda no determinada|980\.50/ }).first();
await filaEsc().getByRole("button", { name: "Ajustar…" }).click();
await pr.getByLabel(/Corrección para/).selectOption("CONFIRMAR_MONEDA"); await pr.getByLabel("Motivo (obligatorio)").last().fill("Confirmado con Programación: GTQ");
await pr.getByRole("button", { name: "Registrar" }).click(); await pr.getByText(/Corrección registrada/).waitFor({ timeout: 30000 });
await pr.getByRole("button", { name: /Calcular \/ recalcular/ }).click(); await pr.getByText(/Cálculo guardado/).waitFor({ timeout: 30000 });
await hasta(async () => /980\.50/.test(await pr.getByRole("region", { name: "Economía del reporte" }).innerText()));
marca("K2", /980\.50/.test(await pr.getByRole("region", { name: "Economía del reporte" }).innerText()), "tras confirmar la moneda (auditado) y recalcular, la línea toma 980.50");
const filaXelV8 = () => pr.getByRole("region", { name: "Economía del reporte" }).locator("tr").filter({ hasText: "V8" }).first();
// ajuste manual de XEL
const filaXel = () => pr.getByRole("region", { name: "Economía del reporte" }).locator("tr").filter({ hasText: "1425.00" }).first();
await filaXel().getByRole("button", { name: "Ajustar…" }).click();
await pr.getByLabel("Nuevo monto (mayor que cero)").fill("1500.00"); await pr.getByLabel("Motivo (obligatorio)").last().fill("Acuerdo comercial con el cliente");
await pr.getByRole("button", { name: "Registrar" }).click(); await pr.getByText(/Corrección registrada/).waitFor({ timeout: 30000 });
await hasta(async () => /ajustado/.test(await pr.getByRole("region", { name: "Economía del reporte" }).innerText()));
const eco2 = await pr.getByRole("region", { name: "Economía del reporte" }).innerText();
marca("K3", /ajustado/.test(eco2) && /1500\.00/.test(eco2), "ajuste manual visible: calculado 1425.00, final 1500.00, etiqueta «ajustado»");
await pr.screenshot({ path: `${OUT}/10-ajuste-manual.png`, fullPage: true });
// Garantía: una tarifa ya usada por un reporte no puede reescribirse hacia atrás (se protege el histórico).
const idXel = sql("SELECT id FROM rep_tarifas WHERE ruta_id=(SELECT id FROM tms_cliente_rutas WHERE codigo='R-GUA-XEL') LIMIT 1");
const atras = await api(() => adm.request.post(`${API}/tarifas/${idXel}/reemplazar`, { data: { monto: "1600.00", vigenteDesde: "2026-12-01", motivo: "Intento de reescribir el pasado", clave: `rep-${Date.now()}-atras` } }));
marca("K4", atras.status() === 422 && /hasta 2026-12-08/.test(JSON.stringify(await atras.json())), `histórico protegido: no se puede reemplazar una tarifa ya usada hacia atrás (${atras.status()})`);
// Se corrige el tamaño del vehículo de la línea (con historial) y se registra una tarifa más específica: la información queda DESFASADA.
const tn = await api(() => adm.request.post(`${API}/tarifas`, { data: { clienteId: alfa, rutaId: Number(sql("SELECT id FROM tms_cliente_rutas WHERE codigo='R-GUA-XEL'")), tamano: "10T", modo: "FIJA", monto: "1600.00", moneda: "GTQ", vigenteDesde: "2026-01-01", motivo: "Tarifa específica para camión de 10T", clave: `t10-${Date.now()}-abcd` } }));
marca("K4b", tn.status() === 201, `catálogo: tarifa específica XEL/10T = 1600.00 (${tn.status()})`);
await filaXelV8().getByRole("button", { name: "Ajustar…" }).click();
await pr.getByLabel(/Corrección para/).selectOption("CORREGIR_TAMANO"); await pr.getByLabel("Tamaño (vacío = usar el sugerido)").fill("10T"); await pr.getByLabel("Motivo (obligatorio)").last().fill("El vehículo real era un camión de 10T");
await pr.getByRole("button", { name: "Registrar" }).click(); await pr.getByText(/Corrección registrada/).waitFor({ timeout: 30000 });
await hasta(async () => /Desfasada/.test(await pr.getByRole("region", { name: "Economía del reporte" }).innerText()));
const eco3 = await pr.getByRole("region", { name: "Economía del reporte" }).innerText();
marca("K5", /Desfasada: cambiaron los datos del viaje \(hoy daría 1600\.00\)/.test(eco3), "detección de información desfasada: «cambiaron los datos del viaje (hoy daría 1600.00)»");
await pr.screenshot({ path: `${OUT}/11-desfase-detectado.png`, fullPage: true });
await pr.getByRole("button", { name: /Calcular \/ recalcular/ }).click(); await pr.getByText(/Cálculo guardado/).waitFor({ timeout: 30000 });
await hasta(async () => !/Desfasada/.test(await pr.getByRole("region", { name: "Economía del reporte" }).innerText()));
const fx = sql("SELECT CONCAT(monto_calculado,'|',monto_final,'|',ajustada) FROM rep_reporte_lineas WHERE plan_codigo='V8' AND reporte_id=" + idReporte);
marca("K6", fx === "1600.00|1500.00|1", `recalcular NO pisa el ajuste: calculado 1600.00, final 1500.00 (${fx})`);
await filaXelV8().getByRole("button", { name: "Historial" }).click();
await pr.getByRole("list", { name: "Historial económico de la línea" }).waitFor({ timeout: 20000 });
marca("K7", /Original 1425\.00 → nuevo 1500\.00/.test(await pr.getByRole("list", { name: "Historial económico de la línea" }).innerText()), "historial: valor original y ajustado, con motivo y usuario");
await pr.screenshot({ path: `${OUT}/12-recalculo-conserva-ajuste-e-historial.png`, fullPage: true });
marca("K8", sql("SELECT COALESCE(SUM(precio_incluye_iva IS NOT NULL),0) FROM rep_reporte_lineas") === "0" && /No se asume IVA/.test(await pr.locator("body").innerText()), "IVA no asumido: precio_incluye_iva sigue NULL y la pantalla lo declara");
await pr.close();

// ---------- 6) Permisos diferenciados sobre el reporte ----------
const verReporte = async (u, etiqueta) => { const c = await sesion(u); await api(() => c.request.get(`${API}/reportes/${idReporte}`)); const p = await abrirReporte(c); await p.waitForTimeout(2500); const t = await p.locator("body").innerText(); return { c, p, t, etiqueta }; };
const rc = await verReporte(lab.usuarios.consultor, "consulta");
const dc = await api(() => rc.c.request.get(`${API}/reportes/${idReporte}`)); const jc = await dc.json();
marca("P1", /Total final/i.test(rc.t) || /total final/.test(rc.t), "consulta de tarifas: ve la economía") ;
marca("P2", (await rc.p.getByRole("button", { name: /Calcular \/ recalcular/ }).count()) === 0 && (await rc.p.getByRole("button", { name: "Ajustar…" }).count()) === 0, "consulta: sin botones de calcular ni de ajustar");
marca("P3", jc.reporte.lineas.some((l) => l.monto !== null), "consulta (ver_tarifas): el detalle sí trae montos");
await rc.p.screenshot({ path: `${OUT}/13-consulta-economia-sin-acciones.png`, fullPage: true }); await rc.c.close();
const rg = await verReporte(lab.usuarios.gestor, "gestor");
marca("P4", (await rg.p.getByRole("button", { name: /Calcular \/ recalcular/ }).count()) === 1 && (await rg.p.getByRole("button", { name: "Ajustar…" }).count()) === 0, "gestor de tarifas (sin ajustes): puede calcular, no ajustar");
const ajG = await api(() => rg.c.request.post(`${API}/reportes/${idReporte}/economia/lineas/1`, { data: { tipo: "CORTESIA", motivo: "intento sin permiso", clave: `g-${Date.now()}-abcd`, version: 1 } }));
marca("P5", ajG.status() === 403, `gestor sin «ajustar_montos»: la API rechaza el ajuste (${ajG.status()})`); await rg.c.close();
const rl = await verReporte(lab.usuarios.lector, "lector");
const dl = await api(() => rl.c.request.get(`${API}/reportes/${idReporte}`)); const jl = await dl.json();
const ecoL = await api(() => rl.c.request.get(`${API}/reportes/${idReporte}/economia`));
marca("P6", dl.status() === 200 && jl.reporte.lineas.every((l) => l.monto === null) && ecoL.status() === 403 && !/\b1[56]00\.00\b|980\.50/.test(rl.t) && /requieren el permiso de consulta de tarifas/.test(rl.t), `lector sin tarifas: detalle sin montos (${dl.status()}), economía ${ecoL.status()}, ningún monto en pantalla`);
await rl.p.screenshot({ path: `${OUT}/14-lector-sin-montos.png`, fullPage: true }); await rl.c.close();
// proveedores sin integración: producción deniega
const ses = await sesion(lab.usuarios.sinFiscal); const sf = await api(() => ses.request.get(`${API}/tarifas?clienteId=${alfa}`));
marca("P7", sf.status() === 403, `administrador SIN autorización fiscal: catálogo denegado (${sf.status()})`); await ses.close();

// ---------- 7) Móvil ----------
const mv = await sesion(lab.usuarios.admin, { width: 390, height: 844 }); const pm = await abrirReporte(mv); await pm.getByRole("region", { name: "Economía del reporte" }).waitFor({ timeout: 40000 });
await pm.screenshot({ path: `${OUT}/15-economia-movil.png`, fullPage: false }); await mv.close();

// ---------- 8) Programación y Facturación intactas ----------
const despuesProg = checksums();
marca("Z1", antesProg === despuesProg, antesProg === despuesProg ? "Programación (viajes, tarifas, rutas), Flota y Facturación no cambiaron durante todo el recorrido" : `CAMBIARON: ${antesProg} vs ${despuesProg}`);
await cons.close(); await adm.close(); await browser.close();
writeFileSync(`${OUT}/resultado-capturas.json`, JSON.stringify({ generado: new Date().toISOString(), baseDatos: "MariaDB local desechable (sintética)", resultados }, null, 2));
const malas = resultados.filter((r) => !r.ok);
console.log(`\nRecorrido F4: ${resultados.length - malas.length} OK, ${malas.length} fallas`);
process.exitCode = malas.length ? 1 : 0;
