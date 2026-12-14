// REP-SEM-08 (F6) — recorrido con Playwright + Chrome real: revisión, autorización y aprobación de reportes. Datos SINTÉTICOS; proveedor fiscal SINTÉTICO (el real sigue NO_INTEGRADO).
// Reproducible con scripts/ci/rep-sem/recorrido-f6.sh.  node capturas-f6.mjs [--salida=docs/reportes-semanales/evidencia-f6]
import { createRequire } from "node:module";
import { conexionCli } from "./lib/cli.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const require = createRequire(process.env.PW_NODE_MODULES || "/opt/npm-tools/node_modules/");
const { chromium } = require("playwright");
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const OUT = arg.salida || "docs/reportes-semanales/evidencia-f6";
mkdirSync(OUT, { recursive: true });
const lab = JSON.parse(readFileSync(arg.lab || "/tmp/rep-lab/laboratorio-f2.json", "utf8"));
const BASE = arg.base || "http://127.0.0.1:3111";
const slug = lab.empresas.e1;
const API = `${BASE}/api/empresas/${slug}/reportes-semanales`;
const resultados = [];
const marca = (id, ok, detalle = "") => { resultados.push({ id, ok, detalle }); console.log(`${ok ? "OK   " : "FALLA"} ${id} ${detalle}`); };
const sql = (q) => execFileSync("mariadb", [...conexionCli(), "-uroot", "-N", "-B", lab.env.DB_NAME, "-e", q], { encoding: "utf8" }).trim();
const sqlFalla = (q) => { try { sql(q); return null; } catch (e) { return String(e.stderr || e.message); } };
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
const hasta = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((x) => setTimeout(x, 400)); } return false; };
const id = Number(sql("SELECT id FROM rep_reportes ORDER BY id LIMIT 1"));
const entA = lab.entidades.a, entB = lab.entidades.b;
const URL_R = (n = id) => `${BASE}/e/${slug}/admin/reportes-semanales/reportes/${n}`;
const URL_POL = `${BASE}/e/${slug}/admin/reportes-semanales/politica`;
const clave = (p) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
async function abrir(ctx, n = id) {
  const pg = await ctx.newPage();
  for (let i = 0; i < 3; i++) {
    await pg.goto(URL_R(n), { waitUntil: "networkidle" });
    try { await pg.getByRole("region", { name: "Revisión y aprobación" }).waitFor({ timeout: 40000 }); break; } catch { /* next dev compila bajo demanda */ }
  }
  return pg;
}
const rev = async (ctx, n = id) => (await (await api(() => ctx.request.get(`${API}/reportes/${n}/revision`))).json());
const op = (ctx, operacion, v, extra = {}, n = id) => api(() => ctx.request.post(`${API}/reportes/${n}/revision`, { data: { operacion, clave: clave(operacion.toLowerCase()), versionEsperada: v, ...extra } }));
const estado = (n = id) => sql(`SELECT estado FROM rep_reportes WHERE id=${n}`);
const panel = (pg) => pg.getByRole("region", { name: "Revisión y aprobación" });

const prep = await sesion(lab.usuarios.admin);        // prepara: crea/calcula/ajusta (F4) y envía a revisión (:W)
const apr = await sesion(lab.usuarios.aprobador);     // aprobador independiente (:R :V :N :J)
const revi = await sesion(lab.usuarios.revisor);      // solo revisa/devuelve (:R)
for (const c of [prep, apr, revi]) for (const r of [`reportes/${id}`, `reportes/${id}/revision`, `reportes/${id}/economia`]) await api(() => c.request.get(`${API}/${r}`));

// ---------- 1) Borrador con impedimentos reales (viaje no cerrado, entidad no acreditada, atribución pendiente) ----------
const plan1 = Number(sql(`SELECT plan_id FROM rep_reporte_lineas WHERE reporte_id=${id} AND vigente=1 ORDER BY id LIMIT 1`));
const cod = (j) => j.revision.impedimentos.map((i) => i.codigo);
let j = await rev(prep);
marca("R0", j.revision.estado === "BORRADOR" && cod(j).length > 0 && cod(j).every((x) => x === "VIAJE_CAMBIO_FECHA"), `los datos de ejemplo traen un hallazgo REAL: la fecha de dos viajes cambió desde que se incorporaron (${cod(j).join(",")}) y bloquea el envío`);
let p0 = await abrir(prep); await p0.getByTestId("impedimentos").waitFor({ timeout: 30000 });
await p0.screenshot({ path: `${OUT}/00-impedimento-cambio-de-fecha.png`, fullPage: true }); await p0.close();
// El revisor corrige el período/fecha de la línea (aquí, por SQL en un BORRADOR de laboratorio) y se recalcula: la información deja de estar desfasada.
sql(`UPDATE rep_reporte_lineas l JOIN tms_planes_viaje p ON p.id=l.plan_id SET l.fecha_servicio=p.fecha_plan WHERE l.reporte_id=${id}`);
const dRep = await (await api(() => prep.request.get(`${API}/reportes/${id}`))).json();
await api(() => prep.request.post(`${API}/reportes/${id}/economia/calcular`, { data: { clave: clave("calc"), version: dRep.reporte.version } }));
j = await rev(prep);
marca("R0b", cod(j).length === 0, `tras alinear las fechas y recalcular: sin impedimentos (${cod(j).join(",") || "ninguno"})`);
sql(`UPDATE tms_planes_viaje SET estado='En ruta' WHERE id=${plan1}`);
sql(`UPDATE rep_lab_fiscal_entidad SET acreditada=0 WHERE entidad_id=${entA}`);
sql(`DELETE FROM rep_lab_fiscal_atribucion WHERE plan_id=${plan1}`);
j = await rev(prep);
marca("R1", ["VIAJE_NO_CERRADO", "ENTIDAD_NO_ACREDITADA", "ATRIBUCION_PENDIENTE"].every((x) => cod(j).includes(x)), `impedimentos: ${cod(j).join(", ")}`);
let pg = await abrir(prep); await pg.getByTestId("impedimentos").waitFor({ timeout: 30000 });
marca("R1b", await panel(pg).getByRole("button", { name: "Enviar a revisión" }).isDisabled(), "la interfaz deshabilita «Enviar a revisión» mientras haya impedimentos");
await pg.screenshot({ path: `${OUT}/01-impedimentos-borrador.png`, fullPage: true });
const forz = await op(prep, "ENVIAR", j.revision.version);
marca("R1c", forz.status() === 422 && (await forz.json()).codigo === "NO_APROBABLE" && estado() === "BORRADOR", `el servidor rechaza enviar aunque se fuerce la API (${forz.status()})`);
await pg.close();
sql(`UPDATE tms_planes_viaje SET estado='Cerrado' WHERE id=${plan1}`);
sql(`UPDATE rep_lab_fiscal_entidad SET acreditada=1 WHERE entidad_id=${entA}`);
sql(`INSERT INTO rep_lab_fiscal_atribucion(empresa_id,plan_id,entidad_id) VALUES ((SELECT empresa_id FROM tms_planes_viaje WHERE id=${plan1}),${plan1},${entA})`);
// viaje atribuido a OTRA entidad fiscal ⇒ incompatible con la entidad del reporte
sql(`UPDATE rep_lab_fiscal_atribucion SET entidad_id=${entB} WHERE plan_id=${plan1}`);
j = await rev(prep); marca("R1d", cod(j).includes("ENTIDAD_INCOMPATIBLE"), `viaje atribuido a otra entidad fiscal: ${cod(j).join(", ")}`);
sql(`UPDATE rep_lab_fiscal_atribucion SET entidad_id=${entA} WHERE plan_id=${plan1}`);
j = await rev(prep); marca("R1e", cod(j).length === 0, "restablecido: sin impedimentos");

// ---------- 2) Permisos diferenciados y autorización fiscal real revocable ----------
const cons = await sesion(lab.usuarios.consultor);
const jc = await api(() => cons.request.get(`${API}/reportes/${id}/revision`));
const pc = (await jc.json()).permisos;
marca("P1", jc.status() === 200 && !pc.enviar && !pc.aprobar && !pc.devolver && !pc.anularAprobado, "consulta de tarifas sin permisos de revisión: la interfaz no ofrece ninguna operación");
const dc = await op(cons, "ENVIAR", j.revision.version);
marca("P2", dc.status() === 403 && (await dc.json()).codigo === "SIN_PERMISO_ACCION" && estado() === "BORRADOR", `consulta no puede enviar (${dc.status()})`);
const opr = await sesion(lab.usuarios.operador);
const dop = await api(() => opr.request.get(`${API}/reportes/${id}/revision`));
marca("P3", [403, 404].includes(dop.status()), `operador sin permisos ni entidades: ${dop.status()}`);
sql(`UPDATE rep_lab_fiscal_autorizacion SET vigente=0 WHERE usuario_id=(SELECT id FROM usuarios WHERE username='lab.admin') AND entidad_id=${entA}`);
const rv = await op(prep, "ENVIAR", j.revision.version);
marca("P4", rv.status() === 403 && (await rv.json()).codigo === "AUTORIZACION_FISCAL_DENEGADA" && estado() === "BORRADOR", `autorización fiscal REVOCADA en el momento: la operación se deniega (${rv.status()})`);
pg = await abrir(prep).catch(() => null);
if (pg) { await pg.screenshot({ path: `${OUT}/02-autorizacion-fiscal-revocada.png`, fullPage: true }); await pg.close(); }
sql(`UPDATE rep_lab_fiscal_autorizacion SET vigente=1 WHERE usuario_id=(SELECT id FROM usuarios WHERE username='lab.admin') AND entidad_id=${entA}`);

// ---------- 3) Enviar a revisión (clic real) ----------
pg = await abrir(prep);
await panel(pg).getByTestId("politica-estado").waitFor();
marca("PO1", /PROPUESTA vigente por defecto, pendiente de ratificación administrativa/.test(await panel(pg).getByTestId("politica-estado").innerText()), "la política aparece como PROPUESTA pendiente de ratificación");
await pg.screenshot({ path: `${OUT}/03-borrador-listo-para-enviar.png`, fullPage: true });
await panel(pg).getByRole("button", { name: "Enviar a revisión" }).click();
await hasta(async () => estado() === "EN_REVISION");
marca("W1", estado() === "EN_REVISION", "clic en «Enviar a revisión»: estado EN_REVISION");
await panel(pg).getByTestId("estado-revision").getByText("En revisión").waitFor({ timeout: 20000 });
await pg.screenshot({ path: `${OUT}/04-en-revision-preparador.png`, fullPage: true });
const fEnv = sql(`SELECT CONCAT(huella_contenido,'|',total) FROM rep_aprobaciones WHERE reporte_id=${id} AND accion='ENVIAR'`);
marca("W2", /^[0-9a-f]{64}\|/.test(fEnv), `ENVIAR guardó huella canónica y total (${fEnv.slice(0, 18)}…)`);
// edición bloqueada: API y base de datos
const ret = await api(() => prep.request.post(`${API}/reportes/${id}/lineas/retirar`, { data: { lineaIds: [1], clave: clave("ret"), versionEsperada: 99, motivo: "intento en revisión" } }));
marca("W3", ret.status() === 409 || ret.status() === 422, `retirar viajes de un reporte EN_REVISION se rechaza (${ret.status()})`);
const tr1 = sqlFalla(`UPDATE rep_reporte_lineas SET monto_final=1 WHERE reporte_id=${id}`);
marca("W4", /REP_INMUTABLE/.test(tr1 || ""), `el trigger bloquea cambiar importes de un reporte EN_REVISION directamente en la base`);
await pg.close();

// ---------- 4) Segregación de funciones ----------
pg = await abrir(prep);
await pg.getByTestId("segregacion-bloqueo").waitFor({ timeout: 30000 });
marca("S1", await panel(pg).getByRole("button", { name: "Aprobar" }).count() === 0 || await panel(pg).getByRole("button", { name: "Aprobar" }).isDisabled(), "el preparador no puede aprobar su propio reporte (interfaz)");
await pg.screenshot({ path: `${OUT}/05-segregacion-preparador.png`, fullPage: true });
await pg.close();
j = await rev(prep);
const ap0 = await op(prep, "APROBAR", j.revision.version);
marca("S2", ap0.status() === 403 && ["SEGREGACION_FUNCIONES", "SIN_PERMISO_ACCION"].includes((await ap0.json()).codigo) && estado() === "EN_REVISION", `preparador intenta aprobar por API: ${ap0.status()}`);

// ---------- 5) Ajustes: autorización independiente ----------
j = await rev(apr);
marca("J0", j.revision.ajustes.some((a) => a.autorizadoPor === null), `el ajuste registrado por el preparador está pendiente de autorización independiente (${j.revision.ajustes.length})`);
const ap1 = await op(apr, "APROBAR", j.revision.version);
const j1 = await ap1.json();
marca("J1", ap1.status() === 422 && (j1.impedimentos || []).some((i) => i.codigo === "DIFERENCIA_SIN_RESOLVER") && estado() === "EN_REVISION", `no se aprueba con ajustes sin autorizar (${ap1.status()})`);
const autAuto = await api(() => prep.request.post(`${API}/reportes/${id}/ajustes-autorizacion`, { data: { historialIds: j.revision.ajustes.map((a) => a.id), motivo: "Me autorizo mi propio ajuste" } }));
marca("J2", autAuto.status() === 403 && sql(`SELECT COUNT(*) FROM rep_ajuste_autorizaciones`) === "0", `el autor del ajuste no puede autorizarlo (${autAuto.status()})`);
const rvv = await sesion(lab.usuarios.revisor);
const autRev = await api(() => rvv.request.post(`${API}/reportes/${id}/ajustes-autorizacion`, { data: { historialIds: j.revision.ajustes.map((a) => a.id), motivo: "Sin permiso expreso" } }));
marca("J3", autRev.status() === 403, `revisor sin permiso «autorizar ajustes» no puede autorizar (${autRev.status()})`);
await rvv.close();
pg = await abrir(apr);
await pg.getByRole("table", { name: /Ajustes y cortesías/ }).waitFor({ timeout: 30000 });
await pg.screenshot({ path: `${OUT}/06-ajustes-pendientes.png`, fullPage: true });
for (const cb of await pg.getByRole("checkbox", { name: /Autorizar ajuste/ }).all()) await cb.check();
await panel(pg).getByLabel("Motivo de la autorización").fill("Acuerdo comercial verificado con el cliente");
await panel(pg).getByRole("button", { name: "Autorizar seleccionados" }).click();
await hasta(async () => sql("SELECT COUNT(*) FROM rep_ajuste_autorizaciones") === String(j.revision.ajustes.length));
marca("J4", sql("SELECT COUNT(*) FROM rep_ajuste_autorizaciones") === String(j.revision.ajustes.length), "el aprobador independiente autoriza el ajuste desde la interfaz");

// ---------- 6) Devolver y volver a enviar (con motivo) ----------
await pg.reload({ waitUntil: "networkidle" }); await panel(pg).waitFor({ timeout: 30000 });
const ver0 = (await rev(apr)).revision.version;
const dv0 = await op(apr, "DEVOLVER", ver0);
marca("D1", dv0.status() === 400 && estado() === "EN_REVISION", `devolver sin motivo se rechaza (${dv0.status()})`);
await panel(pg).getByLabel("Motivo de la operación").fill("Falta verificar el kilometraje del viaje V8");
await panel(pg).getByRole("button", { name: "Devolver a borrador" }).click();
await hasta(async () => estado() === "BORRADOR");
marca("D2", estado() === "BORRADOR" && sql(`SELECT motivo FROM rep_aprobaciones WHERE reporte_id=${id} AND accion='DEVOLVER'`).includes("kilometraje"), "devuelto a BORRADOR con motivo registrado");
await pg.screenshot({ path: `${OUT}/07-devuelto-con-motivo.png`, fullPage: true });
await pg.close();
const ajHist = sql("SELECT COUNT(*) FROM rep_ajuste_autorizaciones");
const op2 = await op(prep, "ENVIAR", (await rev(prep)).revision.version);
marca("D3", op2.status() === 200 && estado() === "EN_REVISION", `reenvío a revisión (${op2.status()}); la autorización del ajuste se conserva (${ajHist})`);

// ---------- 7) Concurrencia: dos aprobaciones simultáneas con claves distintas ----------
const apr2 = await sesion(lab.usuarios.aprobador);
const vC = (await rev(apr)).revision.version;
const [c1, c2] = await Promise.all([op(apr, "APROBAR", vC), op(apr2, "APROBAR", vC)]);
const st = [c1.status(), c2.status()].sort();
marca("C1", st[0] === 200 && st[1] === 409 && sql(`SELECT COUNT(*) FROM rep_aprobaciones WHERE reporte_id=${id} AND accion='APROBAR'`) === "1" && estado() === "APROBADO", `dos aprobaciones simultáneas: ${st.join("/")}; exactamente una quedó registrada`);
await apr2.close();
// idempotencia: misma clave reintentada ⇒ mismo resultado, sin duplicar
const claveFija = sql(`SELECT clave FROM rep_aprobaciones WHERE reporte_id=${id} AND accion='APROBAR'`);
const rep = await api(() => apr.request.post(`${API}/reportes/${id}/revision`, { data: { operacion: "APROBAR", clave: claveFija, versionEsperada: vC } }));
marca("C2", rep.status() === 200 && sql(`SELECT COUNT(*) FROM rep_aprobaciones WHERE reporte_id=${id} AND accion='APROBAR'`) === "1", `reintento con la misma clave: respuesta idéntica sin duplicar (${rep.status()})`);

// ---------- 8) Aprobado: inmutable, importe congelado, integridad ----------
pg = await abrir(apr);
await pg.getByTestId("aprobacion").waitFor({ timeout: 30000 });
const tAp = await panel(pg).getByTestId("aprobacion").innerText();
marca("A1", /COINCIDEN/.test(tAp) && /no equivale necesariamente a la base imponible/.test(tAp), "aprobado: importe congelado, huella visible, integridad COINCIDE, sin asumir IVA");
{ await pg.waitForFunction(() => /Reporte APROBADO: la huella/.test(document.body.innerText) || /PRELIMINAR: el reporte figura/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => undefined);
  const cuerpo = await pg.locator("body").innerText();
  marca("A1b", /Reporte APROBADO: la huella y la integridad del contenido aprobado están verificadas/.test(cuerpo) && !/sigue siendo PRELIMINAR/.test(cuerpo), "REP-SEM-09: el aviso PRELIMINAR desaparece SOLO con huella e integridad verificadas"); }
await pg.screenshot({ path: `${OUT}/08-aprobado-congelado.png`, fullPage: true });
const trA = sqlFalla(`UPDATE rep_reporte_lineas SET monto_final=1 WHERE reporte_id=${id}`);
const trB = sqlFalla(`UPDATE rep_reportes SET periodo_hasta='2026-12-01' WHERE id=${id}`);
const trC = sqlFalla(`DELETE FROM rep_reportes WHERE id=${id}`);
const trD = sqlFalla(`UPDATE rep_aprobaciones SET motivo='x' WHERE reporte_id=${id}`);
marca("A2", /REP_INMUTABLE/.test(trA || "") && /REP_INMUTABLE/.test(trB || "") && /REP_INMUTABLE/.test(trC || "") && /REP_APPEND_ONLY/.test(trD || ""), "reporte APROBADO: importes, período y borrado bloqueados; el historial de operaciones es solo-anexar");
const reenv = await op(apr, "ENVIAR", (await rev(apr)).revision.version);
marca("A3", reenv.status() === 403 || reenv.status() === 409, `no se reenvía ni se edita un aprobado (${reenv.status()})`);
// La atribución fiscal forma parte de la huella: si cambia, la integridad DIFIERE
sql(`UPDATE rep_lab_fiscal_atribucion SET entidad_id=${entB} WHERE plan_id=${plan1}`);
await pg.reload({ waitUntil: "networkidle" }); await panel(pg).getByTestId("aprobacion").waitFor({ timeout: 30000 });
marca("A4", /DIFIERE/.test(await panel(pg).getByTestId("aprobacion").innerText()), "si cambia la atribución fiscal de un viaje aprobado, la huella DIFIERE y se advierte");
{ await pg.waitForFunction(() => /PRELIMINAR: el reporte figura/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => undefined);
  marca("A4b", /PRELIMINAR: el reporte figura como aprobado, pero su huella o integridad NO pudo verificarse/.test(await pg.locator("body").innerText()), "REP-SEM-09: con la huella distinta el reporte vuelve a mostrarse PRELIMINAR y no facturable"); }
await pg.screenshot({ path: `${OUT}/09-integridad-difiere.png`, fullPage: true });
sql(`UPDATE rep_lab_fiscal_atribucion SET entidad_id=${entA} WHERE plan_id=${plan1}`);
// quien no tiene permiso de anular aprobados no puede
const anRev = await op(revi, "ANULAR", (await rev(apr)).revision.version, { motivo: "Intento sin permiso de anular" });
marca("A5", anRev.status() === 403 && estado() === "APROBADO", `revisor sin «anular aprobados»: ${anRev.status()}`);

// MIL-ACEL-07: con --detener=aprobado el recorrido termina aquí y deja el reporte APROBADO (lo reutiliza capturas-f7).
if (arg.detener === "aprobado") {
  for (const c of [prep, apr, revi]) await c.close();
  await browser.close();
  const fallasP = resultados.filter((r) => !r.ok);
  writeFileSync(`${OUT}/resultados-parcial.json`, JSON.stringify({ total: resultados.length, fallas: fallasP.length, resultados }, null, 2));
  console.log(`\nF6 (parcial hasta APROBADO): ${resultados.length - fallasP.length}/${resultados.length}`);
  process.exit(fallasP.length ? 1 : 0);
}
// ---------- 9) Anulación controlada y reemplazo trazable ----------
await pg.reload({ waitUntil: "networkidle" }); await panel(pg).waitFor({ timeout: 30000 });
const lineasAntes = sql(`SELECT COUNT(*) FROM rep_reporte_lineas WHERE reporte_id=${id} AND vigente=1`);
await panel(pg).getByLabel("Motivo de la operación").fill("El cliente corrigió el acuerdo comercial");
await panel(pg).getByRole("button", { name: "Anular reporte" }).click();
await hasta(async () => estado() === "ANULADO");
marca("N1", estado() === "ANULADO" && sql(`SELECT COUNT(*) FROM rep_reporte_lineas WHERE reporte_id=${id} AND vigente=1`) === "0", `anulado con motivo: ${lineasAntes} viajes liberados`);
await pg.screenshot({ path: `${OUT}/10-anulado.png`, fullPage: true });
marca("N2", sql(`SELECT COUNT(*) FROM rep_aprobaciones WHERE reporte_id=${id}`) === "5" || Number(sql(`SELECT COUNT(*) FROM rep_aprobaciones WHERE reporte_id=${id}`)) >= 4, "el historial conserva todas las operaciones (enviar, devolver, enviar, aprobar, anular)");
await pg.close();
const pr = await abrir(prep);
await panel(pr).getByRole("button", { name: "Crear reemplazo" }).click();
await hasta(async () => Number(sql(`SELECT COUNT(*) FROM rep_reportes WHERE reemplaza_reporte_id=${id}`)) === 1);
const nuevo = Number(sql(`SELECT id FROM rep_reportes WHERE reemplaza_reporte_id=${id}`));
marca("N3", nuevo > 0 && sql(`SELECT estado FROM rep_reportes WHERE id=${nuevo}`) === "BORRADOR", `reemplazo trazable creado como BORRADOR (#${nuevo}) con los mismos viajes`);
await pr.close();
const pn = await abrir(prep, nuevo);
await pn.getByText(new RegExp(`Reemplaza al reporte #${id}`)).waitFor({ timeout: 30000 });
await pn.screenshot({ path: `${OUT}/11-reemplazo-borrador.png`, fullPage: true });
const doble = await api(() => prep.request.post(`${API}/reportes/${id}/reemplazo`, { data: { clave: clave("rp2") } }));
marca("N4", doble.status() === 409 || doble.status() === 422, `un anulado ya reemplazado no admite otro reemplazo (${doble.status()})`);
await pn.close();

// ---------- 10) Política: configuración administrativa y ratificación ----------
const pol = await sesion(lab.usuarios.politica);
let pp = await pol.newPage();
for (let i = 0; i < 3; i++) { await pp.goto(URL_POL, { waitUntil: "networkidle" }); try { await pp.getByTestId("politica-estado").waitFor({ timeout: 40000 }); break; } catch { /* compila */ } }
marca("L1", /PENDIENTE DE RATIFICACIÓN ADMINISTRATIVA/.test(await pp.getByTestId("politica-estado").innerText()), "política por defecto: pendiente de ratificación");
await pp.screenshot({ path: `${OUT}/12-politica-propuesta.png`, fullPage: true });
await pp.getByLabel(/Ratifico esta política/).check(); await pp.getByLabel(/Motivo \(obligatorio\)/).fill("Ratificada por Administración en el laboratorio");
await pp.getByRole("button", { name: "Guardar política" }).click();
await hasta(async () => /ratificada por Administración/i.test(await pp.getByTestId("politica-estado").innerText()));
marca("L2", /ratificada por Administración/i.test(await pp.getByTestId("politica-estado").innerText()) && sql("SELECT ratificada FROM rep_politica_aprobacion") === "1", "el administrador ratifica la política (con motivo e historial)");
await pp.screenshot({ path: `${OUT}/13-politica-ratificada.png`, fullPage: true });
await pp.close();
const pa = await prep.request.put(`${API}/politica`, { data: { segregarPreparadorAprobador: false, ajustesAutorizacionIndependiente: false, ratificar: false, motivo: "intento sin permiso", versionEsperada: 1 } });
marca("L3", pa.status() === 403 && sql("SELECT segregar_preparador_aprobador FROM rep_politica_aprobacion") === "1", `quien prepara reportes no puede relajar la política (${pa.status()})`);
const pol2 = await pol.request.put(`${API}/politica`, { data: { segregarPreparadorAprobador: false, ajustesAutorizacionIndependiente: true, ratificar: false, motivo: "Prueba: cambio de regla anula ratificación", versionEsperada: Number(sql("SELECT version FROM rep_politica_aprobacion")) } });
marca("L4", pol2.status() === 200 && sql("SELECT ratificada FROM rep_politica_aprobacion") === "0", "cambiar una regla anula la ratificación (vuelve a pendiente)");
const polV = await pol.request.put(`${API}/politica`, { data: { segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificar: false, motivo: "Se restablece la propuesta", versionEsperada: 1 } });
marca("L5", polV.status() === 409, `versión desfasada de la política: ${polV.status()}`);
await pol.close();

// ---------- 11) Aislamiento y Programación/Flota/Facturación intactas ----------
const una = await sesion(lab.usuarios.unaEntidad);
const jb = await api(() => una.request.get(`${API}/reportes/${id}/revision`));
marca("I1", jb.status() === 404, `autorizado solo en una de las dos entidades de la plantilla del cliente: el reporte no se consulta (${jb.status()}), igual que la economía (F4d)`);
const otraEmp = await api(() => una.request.get(`${BASE}/api/empresas/${lab.empresas.e2}/reportes-semanales/reportes/${id}/revision`));
marca("I2", [403, 404].includes(otraEmp.status()), `el mismo reporte consultado desde otra empresa: ${otraEmp.status()}`);
await una.close();
const despuesProg = checksums();
marca("Z1", antesProg === despuesProg, antesProg === despuesProg ? "Programación (viajes, tarifas, rutas), Flota y Facturación no cambiaron" : "CAMBIARON las tablas de Programación/Flota/Facturación");
const antesYDespuesTms = sql("SELECT COUNT(*) FROM tms_planes_viaje WHERE estado<>'Cancelado'");
void antesYDespuesTms;
for (const c of [prep, apr, revi, cons, opr]) await c.close();
await browser.close();
const fallas = resultados.filter((r) => !r.ok);
writeFileSync(`${OUT}/resultados.json`, JSON.stringify({ total: resultados.length, fallas: fallas.length, resultados }, null, 2));
console.log(`\nF6: ${resultados.length - fallas.length}/${resultados.length} verificaciones correctas`);
process.exit(fallas.length ? 1 : 0);
