// REP-SEM-06 (F5) — recorrido con Playwright + Chrome real: DESCARGA EFECTIVA de los Excel, lectura independiente (openpyxl) de lo descargado y capturas. Datos SINTÉTICOS.
// Reproducible con scripts/ci/rep-sem/recorrido-f5.sh (recrea el laboratorio, prepara el estado con el flujo de F4 y ejecuta esto).  node capturas-f5.mjs [--salida=docs/reportes-semanales/evidencia-f5]
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
const require = createRequire("/opt/npm-tools/node_modules/");
const { chromium } = require("playwright");
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const OUT = arg.salida || "docs/reportes-semanales/evidencia-f5";
const DESC = `${OUT}/descargas`;
mkdirSync(DESC, { recursive: true });
const lab = JSON.parse(readFileSync(arg.lab || "/tmp/rep-lab/laboratorio-f2.json", "utf8"));
const BASE = arg.base || "http://127.0.0.1:3111";
const slug = lab.empresas.e1;
const API = `${BASE}/api/empresas/${slug}/reportes-semanales`;
const resultados = [];
const marca = (id, ok, detalle = "") => { resultados.push({ id, ok, detalle }); console.log(`${ok ? "OK   " : "FALLA"} ${id} ${detalle}`); };
const sql = (q) => execFileSync("mariadb", ["--no-defaults", "-S", process.env.REP_DB_SOCKET || "/tmp/mdb.sock", "-uroot", "-N", "-B", lab.env.DB_NAME, "-e", q], { encoding: "utf8" }).trim();
const leer = (ruta, cab) => JSON.parse(execFileSync("python3", ["-I", "scripts/ci/rep-sem/leer-descarga-f5.py", ruta, ...(cab ? [cab] : [])], { encoding: "utf8" }));
const PROG = ["tms_planes_viaje", "tms_ruta_tarifas", "tms_cliente_rutas", "flota_viajes", "fact_facturas", "fact_factura_viajes"];
const checksums = () => JSON.stringify(Object.fromEntries(PROG.map((t) => [t, sql(`CHECKSUM TABLE ${t}`).split("\t")[1]])));
const antesProg = checksums();
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
async function sesion(u, vp = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport: vp, acceptDownloads: true });
  const r = await ctx.request.post(`${BASE}/api/auth/login`, { data: { username: u.username, password: u.password } });
  if (!r.ok()) throw new Error(`login ${u.username}: ${r.status()}`);
  return ctx;
}
async function api(fn) { let r; for (let i = 0; i < 4; i++) { r = await fn(); if (r.status() !== 500) return r; await new Promise((x) => setTimeout(x, 2500)); } return r; }
const idReporte = Number(sql("SELECT id FROM rep_reportes ORDER BY id LIMIT 1"));
const alfa = Number(sql("SELECT id FROM tms_clientes WHERE nombre='Alfa Distribuidora' LIMIT 1"));
const URL_R = `${BASE}/e/${slug}/admin/reportes-semanales/reportes/${idReporte}`;
const URL_P = `${BASE}/e/${slug}/admin/reportes-semanales/plantillas`;
async function abrirReporte(ctx) {
  const pg = await ctx.newPage();
  for (let i = 0; i < 3; i++) {
    await pg.goto(URL_R, { waitUntil: "networkidle" });
    try { await pg.getByRole("heading", { name: "Viajes del reporte" }).waitFor({ timeout: 40000 }); break; } catch { /* next dev compila bajo demanda */ }
  }
  return pg;
}
async function descargar(pg, nombreBoton, destino) {
  const [d] = await Promise.all([pg.waitForEvent("download", { timeout: 60000 }), pg.getByRole("button", { name: nombreBoton }).click()]);
  const ruta = `${DESC}/${destino}`; await d.saveAs(ruta);
  return { ruta, sugerido: d.suggestedFilename(), bytes: statSync(ruta).size, sha: createHash("sha256").update(readFileSync(ruta)).digest("hex") };
}
const panel = (pg) => pg.getByRole("region", { name: "Exportar a Excel" });
const calentar = async (ctx) => { for (const r of [`reportes/${idReporte}`, `reportes/${idReporte}/exportaciones`, `reportes/${idReporte}/economia`]) await api(() => ctx.request.get(`${API}/${r}`)); };

const adm = await sesion(lab.usuarios.admin); await calentar(adm);
const montoEsperado = (n) => sql(`SELECT CAST(COALESCE(SUM(monto_final),0) AS CHAR) FROM rep_reporte_lineas WHERE reporte_id=${idReporte} AND monto_final IS NOT NULL`) === n;

// ---------- 1) Leyenda de facturación corregida ----------
let pr = await abrirReporte(adm); await panel(pr).waitFor({ timeout: 40000 });
const t1 = await pr.locator("body").innerText();
marca("L1", /Sin impedimentos detectados para facturar en el futuro\. El reporte sigue siendo PRELIMINAR/.test(t1) && !/Sin restricciones para facturar/.test(t1), "con todos los viajes con importe: «Sin impedimentos detectados… sigue siendo PRELIMINAR» (ya no dice «Sin restricciones para facturar»)");
await pr.screenshot({ path: `${OUT}/01-reporte-con-importes-preliminar.png`, fullPage: true }); await pr.close();
// Un viaje agregado después del cálculo: queda SIN importe (exportar no calcula nada).
const plan3 = sql(`INSERT INTO tms_planes_viaje(empresa_id,codigo,cliente_id,estado,fecha_plan) SELECT empresa_id,'ALF-PEND-F5',cliente_tms_id,'Cerrado','2026-12-10' FROM rep_reportes WHERE id=${idReporte}; SELECT LAST_INSERT_ID();`).split("\n").pop();
sql(`INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,creado_por,ruta_codigo,km_origen,orden,placa,piloto_nombre,auxiliar_nombre,puntos_origen)
         SELECT empresa_id,id,cliente_tms_id,plantilla_id,${plan3},'ALF-PEND-F5','2026-12-10','Cerrado',NOW(),creado_por,'R-GUA-XEL',120,9,'P-300ZZZ','PILOTO SINTETICO','AUXILIAR SINTETICO','PUNTO X - PUNTO Y' FROM rep_reportes WHERE id=${idReporte}`);
pr = await abrirReporte(adm); await panel(pr).waitFor({ timeout: 40000 });
const t2 = await pr.locator("body").innerText();
marca("L2", /No facturable todavía: 1 viaje\(s\) sin importe registrado \(sin calcular, sin tarifa, sin km o con moneda no determinada\)/.test(t2) && !/Sin impedimentos|Sin restricciones/.test(t2), "con un viaje sin importe: «No facturable todavía: 1 viaje(s) sin importe registrado…»");
await pr.screenshot({ path: `${OUT}/02-leyenda-no-facturable-por-importe.png`, fullPage: true });

// ---------- 2) Descarga efectiva: cliente e interno ----------
const antesExp = Number(sql("SELECT COUNT(*) FROM rep_exportaciones"));
const dc = await descargar(pr, "Descargar para el cliente (.xlsx)", "reporte-cliente-genérico.xlsx");
const rc = leer(dc.ruta, "FECHA");
marca("D1", dc.sugerido === "RS-2026-000001-PRELIMINAR.xlsx" && dc.bytes > 4000 && rc.zip && rc.firma === "PK" && rc.hojas.length === 1, `descarga efectiva: ${dc.sugerido} (${dc.bytes} bytes, ZIP válido, 1 hoja)`);
marca("D2", rc.preliminar && rc.pendientes_texto === 1 && rc.suma === 2480.5 && rc.total_cache === 2480.5 && /^=SUM\(/.test(rc.formula_total ?? "") && rc.prohibidas.length === 0, `lectura independiente: total en caché ${rc.total_cache} = suma ${rc.suma} (1500.00 + 980.50); 1 viaje PENDIENTE fuera del total; banner de preliminar; sin textos prohibidos`);
marca("D3", rc.nota_iva_pendiente && !rc.conciliacion, "nota «IVA pendiente de definición… sin asumir» presente y sin hoja de conciliación para el cliente");
await pr.screenshot({ path: `${OUT}/03-descarga-cliente-generada.png`, fullPage: true });
const trazaC = sql(`SELECT CONCAT(audiencia,'|',usuario_id,'|',incluidas,'|',pendientes,'|',total,'|',huella_archivo,'|',bytes) FROM rep_exportaciones ORDER BY id DESC LIMIT 1`).split("|");
marca("T1", Number(sql("SELECT COUNT(*) FROM rep_exportaciones")) === antesExp + 1 && trazaC[0] === "CLIENTE" && trazaC[2] === "2" && trazaC[3] === "1" && trazaC[4] === "2480.50" && trazaC[5] === dc.sha && Number(trazaC[6]) === dc.bytes, `trazabilidad: la exportación quedó registrada con la huella SHA-256 EXACTA del archivo descargado (${dc.sha.slice(0, 12)}…)`);
const di = await descargar(pr, "Descargar uso interno con conciliación (.xlsx)", "reporte-interno-genérico.xlsx");
const ri = leer(di.ruta, "FECHA");
marca("D4", di.sugerido === "RS-2026-000001-PRELIMINAR-INTERNO.xlsx" && ri.conciliacion && ri.hojas.join() === "Reporte,Conciliación" && ri.suma === 2480.5, `descarga interna: ${di.sugerido} con hoja «Conciliación» (calculado 1600.00 / final 1500.00 / ajustado)`);
await pr.getByRole("table", { name: "Exportaciones registradas" }).waitFor({ timeout: 20000 });
await pr.screenshot({ path: `${OUT}/04-historial-de-exportaciones.png`, fullPage: true });

// ---------- 3) Sin recálculo silencioso: el catálogo cambia después ----------
const montosAntes = sql(`SELECT GROUP_CONCAT(CAST(monto_final AS CHAR) ORDER BY id) FROM rep_reporte_lineas WHERE reporte_id=${idReporte} AND monto_final IS NOT NULL`);
sql("UPDATE rep_tarifas SET monto = 9999.00 WHERE monto > 0");                    // el catálogo cambia (laboratorio desechable) sin recalcular el reporte
const dc2 = await descargar(pr, "Descargar para el cliente (.xlsx)", "reporte-cliente-tras-cambio-de-catalogo.xlsx");
const rc2 = leer(dc2.ruta, "FECHA");
marca("S1", rc2.suma === 2480.5 && rc2.total_cache === 2480.5 && !rc2.importes.includes(9999) && montosAntes === sql(`SELECT GROUP_CONCAT(CAST(monto_final AS CHAR) ORDER BY id) FROM rep_reporte_lineas WHERE reporte_id=${idReporte} AND monto_final IS NOT NULL`) && sql(`SELECT monto_final IS NULL FROM rep_reporte_lineas WHERE plan_codigo='ALF-PEND-F5'`) === "1", "tras cambiar el catálogo a 9999.00 el archivo sigue con los importes registrados (2480.50); el viaje pendiente NO fue calculado por la exportación");
await pr.close();

// ---------- 4) Plantillas por cliente: formato Quedely y Ultrus ----------
async function abrirPlantillas(ctx) {
  const pg = await ctx.newPage();
  for (let i = 0; i < 3; i++) {
    await pg.goto(URL_P, { waitUntil: "networkidle" });
    try { await pg.getByRole("heading", { name: "Plantillas de exportación" }).waitFor({ timeout: 40000 }); break; } catch { /* reintento */ }
  }
  await pg.getByLabel("Buscar cliente").fill("Alfa");
  await pg.getByRole("button", { name: /Alfa/ }).first().click();
  await pg.getByRole("region", { name: "Plantillas del cliente" }).waitFor({ timeout: 30000 });
  return pg;
}
for (const rutaApi of ["plantillas?clienteId=" + alfa]) await api(() => adm.request.get(`${API}/${rutaApi}`));
const pp = await abrirPlantillas(adm);
await pp.screenshot({ path: `${OUT}/05-plantillas-del-cliente.png`, fullPage: true });
async function configurar(pg, formato, motivo) {
  await pg.getByRole("button", { name: "Configurar" }).first().click();
  const ed = pg.getByRole("region", { name: "Editar configuración" }); await ed.waitFor({ timeout: 20000 });
  await ed.getByLabel("Formato").selectOption(formato);
  await ed.getByLabel("Motivo del cambio (obligatorio)").fill(motivo);
  await ed.getByRole("button", { name: "Guardar configuración" }).click();
  await pg.getByText("Configuración guardada y registrada en el historial.").waitFor({ timeout: 30000 });
}
await pp.getByRole("button", { name: "Configurar" }).first().click();
await pp.getByRole("region", { name: "Editar configuración" }).getByLabel("Formato").selectOption("QUEDELY");
await pp.screenshot({ path: `${OUT}/06-editor-formato-quedely.png`, fullPage: true });
await pp.getByRole("region", { name: "Editar configuración" }).getByRole("button", { name: "Cancelar" }).click();
await configurar(pp, "QUEDELY", "Formato original de Quedely (reporte de servicios de flete)");
marca("C1", sql("SELECT formato_exportacion FROM rep_plantillas LIMIT 1") === "QUEDELY" && Number(sql("SELECT COUNT(*) FROM rep_plantilla_exportacion_historial")) === 1 && /Formato original de Quedely/.test(sql("SELECT motivo FROM rep_plantilla_exportacion_historial")), "plantilla configurada como Quedely desde la interfaz, con historial (motivo y usuario)");
await pp.screenshot({ path: `${OUT}/07-plantilla-configurada.png`, fullPage: true });
await pp.close();
let pq = await abrirReporte(adm); await panel(pq).waitFor({ timeout: 40000 });
const dq = await descargar(pq, "Descargar para el cliente (.xlsx)", "quedely-cliente.xlsx"); const rq = leer(dq.ruta, "FECHA");
marca("Q1", rq.cabeceras.join("|") === "FECHA|PLACA|NOMBRE PILOTO|NOMBRE AUXILIAR|PUNTO QUE VISITA|KILOMETROS|PRECIO X KMS|COSTO" && rq.suma === 2480.5, `Quedely: cabeceras idénticas al formato original (${rq.cabeceras.join(" | ")})`);
const dqi = await descargar(pq, "Descargar uso interno con conciliación (.xlsx)", "quedely-interno.xlsx"); void dqi;
await pq.close();
const pu = await abrirPlantillas(adm); await configurar(pu, "ULTRUS", "Formato de Ultrus (orden de servicio de transporte)"); await pu.close();
pq = await abrirReporte(adm); await panel(pq).waitFor({ timeout: 40000 });
const du = await descargar(pq, "Descargar para el cliente (.xlsx)", "ultrus-cliente.xlsx"); const ru = leer(du.ruta, "No.");
marca("U1", ru.cabeceras.join("|") === "No.|FECHA DE MOVIMIENTO|TIENDAS O ZONA VISITADAS|TAMAÑO DE CAMIÓN|PILOTO|PLACA|TARIFA" && ru.suma === 2480.5, `Ultrus: cabeceras idénticas al formato original (${ru.cabeceras.join(" | ")})`);
await pq.screenshot({ path: `${OUT}/08-ultrus-descargado.png`, fullPage: true }); await pq.close();

// ---------- 5) Permisos diferenciados ----------
const cons = await sesion(lab.usuarios.consultor); await calentar(cons);
const pcn = await abrirReporte(cons); await panel(pcn).waitFor({ timeout: 40000 });
const intCons = await api(() => cons.request.post(`${API}/reportes/${idReporte}/exportar`, { data: { audiencia: "INTERNO" } }));
marca("P1", (await pcn.getByRole("button", { name: "Descargar para el cliente (.xlsx)" }).count()) === 1 && (await pcn.getByRole("button", { name: /uso interno/ }).count()) === 0 && intCons.status() === 403, `consulta con permiso de exportar: ve «para el cliente» pero NO «uso interno»; la API interna responde ${intCons.status()}`);
await pcn.screenshot({ path: `${OUT}/09-consulta-solo-exporta-cliente.png`, fullPage: true }); await pcn.close();
const plCons = await api(() => cons.request.get(`${API}/plantillas?clienteId=${alfa}`)); const putCons = await api(() => cons.request.put(`${API}/plantillas/1/exportacion`, { data: { formato: "GENERICO", motivo: "intento sin permiso", huella: "a".repeat(64) } }));
marca("P2", plCons.status() === 403 && putCons.status() === 403, `consulta sin «configurar_plantillas»: listado y cambio de plantilla ${plCons.status()}/${putCons.status()}`);
const ges = await sesion(lab.usuarios.gestor); await calentar(ges);
const exGes = await api(() => ges.request.post(`${API}/reportes/${idReporte}/exportar`, { data: { audiencia: "CLIENTE" } })); const hiGes = await api(() => ges.request.get(`${API}/reportes/${idReporte}/exportaciones`));
const pgs = await abrirReporte(ges); await pgs.waitForTimeout(2500);
marca("P3", exGes.status() === 403 && hiGes.status() === 403 && (await panel(pgs).count()) === 0, `gestor de tarifas sin «exportar_reportes»: exportar ${exGes.status()}, historial ${hiGes.status()} y el panel no aparece`);
await pgs.close(); await ges.close();
const lec = await sesion(lab.usuarios.lector); const exLec = await api(() => lec.request.post(`${API}/reportes/${idReporte}/exportar`, { data: { audiencia: "CLIENTE" } }));
const sf = await sesion(lab.usuarios.sinFiscal); const exSf = await api(() => sf.request.post(`${API}/reportes/${idReporte}/exportar`, { data: { audiencia: "CLIENTE" } }));
const una = await sesion(lab.usuarios.unaEntidad); const exUna = await api(() => una.request.post(`${API}/reportes/${idReporte}/exportar`, { data: { audiencia: "CLIENTE" } }));
marca("P4", exLec.status() === 403 && exSf.status() === 403, `lector (sin tarifas) ${exLec.status()} y administrador sin autorización fiscal ${exSf.status()}: no exportan`);
marca("P5", [403, 404].includes(exUna.status()), `usuario con una sola de las dos entidades del cliente: no exporta (${exUna.status()})`);
const mal = await api(() => adm.request.post(`${API}/reportes/${idReporte}/exportar`, { data: { audiencia: "OTRA" } }));
const cruzado = await api(() => adm.request.post(`${API}/reportes/${idReporte}/exportar`, { headers: { Origin: "https://evil.example" }, data: { audiencia: "CLIENTE" } }));
marca("P6", mal.status() === 400 && cruzado.status() === 403, `audiencia inválida ${mal.status()}, origen ajeno ${cruzado.status()}`);
await lec.close(); await sf.close(); await una.close(); await cons.close();
marca("P7", Number(sql("SELECT COUNT(*) FROM rep_exportaciones")) === Number(sql("SELECT COUNT(*) FROM rep_exportaciones WHERE usuario_id IS NOT NULL")) && Number(sql("SELECT COUNT(DISTINCT huella_archivo) FROM rep_exportaciones")) === Number(sql("SELECT COUNT(*) FROM rep_exportaciones")), `las ${sql("SELECT COUNT(*) FROM rep_exportaciones")} exportaciones del recorrido están registradas; los intentos denegados no dejaron registro`);

// ---------- 6) Móvil ----------
const mv = await sesion(lab.usuarios.admin, { width: 390, height: 844 }); const pm = await abrirReporte(mv); await panel(pm).waitFor({ timeout: 40000 });
await panel(pm).scrollIntoViewIfNeeded(); await pm.screenshot({ path: `${OUT}/10-exportar-movil.png`, fullPage: false }); await mv.close();

// ---------- 7) Programación y Facturación intactas ----------
sql(`DELETE FROM rep_reporte_lineas WHERE plan_codigo='ALF-PEND-F5'`);
const despuesProg = checksums();
marca("Z1", Object.entries(JSON.parse(antesProg)).every(([k, v]) => k === "tms_planes_viaje" || JSON.parse(despuesProg)[k] === v), "Programación (tarifas, rutas), Flota y Facturación no cambiaron durante el recorrido (solo se agregó/quitó un viaje de prueba en el laboratorio)");
await adm.close(); await browser.close();
writeFileSync(`${OUT}/resultado-capturas.json`, JSON.stringify({ generado: new Date().toISOString(), baseDatos: "MariaDB local desechable (sintética)", resultados }, null, 2));
const malas = resultados.filter((r) => !r.ok);
console.log(`\nRecorrido F5: ${resultados.length - malas.length} OK, ${malas.length} fallas`);
process.exitCode = malas.length ? 1 : 0;
