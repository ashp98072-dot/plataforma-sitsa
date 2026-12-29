// MIL-CONSOL-17 P0-A — RECORRIDO ÚNICO integrado en UNA base desechable con el perfil `rep-sem-integrado-ci` y los escritores REALES:
// reporte aprobado → factura (UI, idempotente) → certificación simulada (servicio real + MOCK) → condición de crédito → emisión (UI, con partida y vencimiento) → cobro → conciliación → Mayor →
// desconciliación → reversión del cobro → anulación fiscal simulada (UI) con reversión contable → refacturación autorizada → vínculos históricos. Datos SINTÉTICOS.
// Se ejecuta con recorrido-f8.sh:  node capturas-f8.mjs [--salida=artifacts/evidencia-f8]
import { createRequire } from "node:module";
import { conexionCli } from "./lib/cli.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const require = createRequire(process.env.PW_NODE_MODULES || "/opt/npm-tools/node_modules/");
const { chromium } = require("playwright");
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const OUT = arg.salida || "artifacts/evidencia-f8"; mkdirSync(OUT, { recursive: true });
const lab = JSON.parse(readFileSync(arg.lab || "/tmp/rep-lab/laboratorio-f2.json", "utf8"));
const ins = JSON.parse(readFileSync("/tmp/rep-lab/integrado-insumos.json", "utf8"));
const BASE = arg.base || "http://127.0.0.1:3111", slug = lab.empresas.e1, slug2 = lab.empresas.e2;
const resultados = [];
const marca = (id, ok, detalle = "") => { resultados.push({ id, ok, detalle }); console.log(`${ok ? "OK   " : "FALLA"} ${id} ${detalle}`); if (!ok) throw new Error(`${id}: ${detalle}`); };
const mdb = (q) => execFileSync("mariadb", [...conexionCli(), "-uroot", ...(process.env.REP_DB_PASSWORD ? [`-p${process.env.REP_DB_PASSWORD}`] : []), "-N", "-B", lab.env.DB_NAME, "-e", q], { encoding: "utf8" }).trim();
const sql = (q) => mdb(q);
const num = (q) => Number(sql(q) || 0);
const hasta = async (fn, ms = 40000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((x) => setTimeout(x, 500)); } return false; };
async function api(fn) { let r; for (let i = 0; i < 4; i++) { r = await fn(); if (r.status() !== 500) return r; await new Promise((x) => setTimeout(x, 2500)); } return r; }
const A = ins.entidadA, B = ins.entidadB, E1 = ins.empresaId;
const saldo = (codigo) => num(`SELECT COALESCE(SUM(d.debe-d.haber),0) FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id AND c.empresa_id=d.empresa_id AND c.entidad_id=d.entidad_id WHERE d.empresa_id=${E1} AND d.entidad_id=${A} AND c.codigo='${codigo}'`);
const cuentaId = (codigo) => num(`SELECT id FROM cont_cuentas WHERE empresa_id=${E1} AND entidad_id=${A} AND codigo='${codigo}'`);
const reporteId = num("SELECT id FROM rep_reportes ORDER BY id LIMIT 1");
marca("I0", sql(`SELECT estado FROM rep_reportes WHERE id=${reporteId}`) === "APROBADO", "precondición: reporte semanal APROBADO por el recorrido F3–F6 (revisión y aprobación independientes en el navegador)");
marca("I0b", sql("SELECT COUNT(*) FROM rep_aprobaciones WHERE accion='APROBAR'") !== "0" || num("SELECT COUNT(*) FROM rep_aprobaciones") > 0, "la aprobación quedó registrada en el historial inmutable");

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
async function sesion(u) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const r = await ctx.request.post(`${BASE}/api/auth/login`, { data: { username: u.username, password: u.password } });
  if (!r.ok()) throw new Error(`login ${u.username}: ${r.status()}`);
  return ctx;
}
const adm = await sesion(lab.usuarios.admin), sinFiscal = await sesion(lab.usuarios.sinFiscal), lector = await sesion(lab.usuarios.lector);
const URL_R = `${BASE}/e/${slug}/admin/reportes-semanales/reportes/${reporteId}`;
const RC = `${BASE}/api/empresas/${slug}/contabilidad`, FC = `${BASE}/api/empresas/${slug}/facturacion`;
const post = (ctx, url, data) => api(() => ctx.request.post(url, { data, headers: { "content-type": "application/json" }, failOnStatusCode: false }));
const get = (ctx, url) => api(() => ctx.request.get(url, { failOnStatusCode: false }));
const nFact = () => num("SELECT COUNT(*) FROM fact_facturas WHERE estado_admin<>'Anulada' AND id IN (SELECT factura_id FROM rep_linea_facturas WHERE vigente=1)");
async function abrir(ctx) {
  const pg = await ctx.newPage();
  for (let i = 0; i < 3; i++) { await pg.goto(URL_R, { waitUntil: "networkidle" }); try { await pg.getByTestId("factura-panel").waitFor({ timeout: 40000 }); break; } catch { /* next dev compila bajo demanda */ } }
  return pg;
}
// Línea base contable ANTES de facturar
const base = { cxc: saldo("1201"), banco: saldo("1101"), ventas: saldo("4101"), asientos: num(`SELECT COUNT(*) FROM cont_asientos WHERE empresa_id=${E1}`), ingresos: num("SELECT COUNT(*) FROM tes_ingresos_lab") };

// ── 1) Factura desde el reporte (UI) con B1 real y aislamiento
let pg = await abrir(lector);
marca("I1", (await pg.getByTestId("factura-generar").count()) === 0, "un usuario de solo lectura no ve el botón de generar");
await pg.close();
const sinB1 = await post(sinFiscal, `${BASE}/api/empresas/${slug}/reportes-semanales/reportes/${reporteId}/factura`, {});
marca("I2", [401, 403, 404].includes(sinB1.status()) && nFact() === 0, `usuario sin B1/permiso: ${sinB1.status()} y sin facturas`);
const cruz = await post(adm, `${BASE}/api/empresas/${slug2}/reportes-semanales/reportes/${reporteId}/factura`, {});
marca("I3", cruz.status() >= 400 && nFact() === 0, `otra empresa (${slug2}) no genera facturas del reporte (${cruz.status()})`);
pg = await abrir(adm);
await pg.getByTestId("factura-generar").click();
marca("I4", await hasta(async () => nFact() === 1), "UI: «Generar borrador de factura» crea UNA factura");
await pg.getByTestId("factura-tabla").waitFor({ timeout: 30000 }); await pg.screenshot({ path: `${OUT}/01-factura-generada.png`, fullPage: true }); await pg.close();
const fid = num("SELECT MIN(factura_id) FROM rep_linea_facturas WHERE vigente=1");
const rs = await Promise.all([1, 2, 3, 4].map(() => post(adm, `${BASE}/api/empresas/${slug}/reportes-semanales/reportes/${reporteId}/factura`, {})));
const cs = await Promise.all(rs.map((r) => r.json()));
marca("I5", rs.every((r) => r.status() === 200) && cs.every((c) => String(c.facturaId) === String(fid)) && nFact() === 1, "4 reintentos simultáneos: la MISMA factura (idempotente)");
const total = sql(`SELECT CAST(monto_total AS CHAR) FROM fact_facturas WHERE id=${fid}`), clienteId = num(`SELECT cliente_id FROM fact_facturas WHERE id=${fid}`);
marca("I6", sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid}`) === "Borrador" && num(`SELECT COUNT(*) FROM rep_linea_facturas WHERE factura_id=${fid} AND vigente=1`) === num(`SELECT COUNT(*) FROM rep_reporte_lineas WHERE reporte_id=${reporteId} AND vigente=1`), `borrador ${total} con un vínculo vigente por línea del reporte`);
marca("I6b", num(`SELECT COUNT(*) FROM cont_asientos WHERE empresa_id=${E1}`) === base.asientos, "el borrador no genera partidas");

// ── 2) Certificación simulada (servicio real + proveedor MOCK, sin red). Datos fiscales sintéticos del receptor y fecha de emisión del documento (en la UI se captura al emitir).
sql(`UPDATE clientes SET nit='NIT-PRUEBA-CLI', razon_social='Cliente Prueba, S.A.', direccion='Zona 1' WHERE id=${clienteId}`);
sql(`UPDATE fact_facturas SET fecha_emision='2026-12-14' WHERE id=${fid} AND estado_admin='Borrador'`);
const cert = spawnSync("npx", ["vitest", "run", "src/lib/contabilidad/consolidacion/fel-rep-sem-integrado.db.test.ts", "--no-file-parallelism"], { env: { ...process.env, REP_INT_FEL: arg.lab || "/tmp/rep-lab/laboratorio-f2.json", REP_INT_FACTURA: String(fid) }, encoding: "utf8" });
marca("I7", cert.status === 0 && num(`SELECT COUNT(*) FROM fel_documentos WHERE factura_id=${fid} AND estado='CERTIFICADO' AND proveedor='MOCK'`) === 1, `certificación simulada con el servicio real (MOCK): ${cert.status === 0 ? "CERTIFICADO" : (cert.stdout + cert.stderr).slice(-600)}`);

// ── 3) Vencimiento: condición de crédito a 30 días y emisión desde la pantalla (con partida)
const cond = await post(adm, `${RC}/cxc/condiciones-lab?entidad=${A}`, { accion: "condicion", clienteId, tipo: "CREDITO", dias: 30, procedencia: "Condición del recorrido integrado", clave: "int-cond-credito-0001" });
marca("I8", cond.status() === 201, `condición CREDITO a 30 días acreditada (${cond.status()})`);
// Política de crédito: la solicita el administrador y la aprueba OTRA persona (independencia); sin política aprobada la emisión se rechaza
const sinPol = await post(adm, `${FC}/facturas/${fid}/emitir`, { numeroFactura: "A-0001", fechaEmision: "2026-12-14" });
marca("I8b", sinPol.status() === 409 && sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid}`) === "Borrador", `sin política de crédito aprobada la emisión se rechaza sin efectos (${sinPol.status()})`);
const pol = await post(adm, `${RC}/cxc/limites-lab?entidad=${A}`, { operacion: "crear", clienteId, moneda: "GTQ", limite: "1000000.00", accion: "BLOQUEAR" }); const polJ = await pol.json().catch(() => ({}));
const pid = polJ.politica?.id ?? polJ.id;
marca("I8c", pol.status() === 201 && (await post(adm, `${RC}/cxc/limites-lab?entidad=${A}`, { operacion: "solicitar", id: pid })).status() === 200, `política de crédito creada y solicitada (${pol.status()})`);
const propia = await post(adm, `${RC}/cxc/limites-lab?entidad=${A}`, { operacion: "aprobar", id: pid });
const aprobadorCtx = await sesion(lab.usuarios.aprobador);
const ajena = await post(aprobadorCtx, `${RC}/cxc/limites-lab?entidad=${A}`, { operacion: "aprobar", id: pid });
marca("I8d", propia.status() === 403 && ajena.status() === 200, `el solicitante no aprueba su política (${propia.status()}); la aprueba otra persona (${ajena.status()})`);
const fz = await adm.newPage();
async function filaEstado(estado) {
  for (let i = 0; i < 3; i++) { await fz.goto(`${BASE}/e/${slug}/facturacion`, { waitUntil: "networkidle" }); if (await fz.locator("tbody tr", { hasText: estado }).first().isVisible().catch(() => false)) break; await new Promise((x) => setTimeout(x, 3000)); }
  await fz.locator("tbody tr", { hasText: estado }).first().getByRole("button", { name: "Ver detalle" }).click();
}
await filaEstado("Borrador");
await fz.getByRole("button", { name: "Emitir factura" }).click();
await fz.getByPlaceholder("Requerido").fill("A-0001");
await fz.locator('input[type="date"]').last().fill("2026-12-14");
await fz.getByRole("button", { name: "Confirmar emisión" }).click();
marca("I9", await hasta(async () => sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid}`) === "Emitida"), "UI: Borrador → Emitida con número y fecha (factura certificada)");
await fz.screenshot({ path: `${OUT}/02-emitida.png`, fullPage: true });
marca("I10", sql(`SELECT DATE_FORMAT(fecha_vencimiento,'%Y-%m-%d') FROM cxc_emision_vencimiento_lab WHERE factura_id=${fid}`) === "2027-01-13", "vencimiento acreditado en la emisión: 2026-12-14 + 30 días = 2027-01-13");
const t = Number(total);
marca("I11", Math.abs(saldo("1201") - base.cxc - t) < 0.005 && num(`SELECT COUNT(*) FROM tes_ingresos_lab`) === base.ingresos, `la emisión contabiliza la venta: Clientes +${t.toFixed(2)} sin ingresar dinero`);
const asientosEmision = num(`SELECT COUNT(*) FROM cont_eventos WHERE factura_id=${fid}`);
marca("I11b", asientosEmision >= 1, `evento contable ligado a la factura (${asientosEmision})`);

// ── 4) Cobro, conciliación, Mayor
const cobroCuerpo = { clienteId, fechaCobro: "2026-12-15", referencia: "DEP-INT-1", claveIdempotencia: "int-cobro-0000000001", cuentaBancariaId: ins.bancoId, aplicaciones: [{ facturaId: fid, monto: total }] };
const c1 = await post(adm, `${RC}/cxc/cobros-aplicados?entidad=${A}`, cobroCuerpo); const cobro = await c1.json().catch(() => ({}));
marca("I12", c1.status() === 201 && Math.abs(saldo("1201") - base.cxc) < 0.005 && Math.abs(saldo("1101") - base.banco - t) < 0.005, `cobro REAL de ${total}: Clientes vuelve al inicial y Banco +${total} (${c1.status()})`);
const c2 = await post(adm, `${RC}/cxc/cobros-aplicados?entidad=${A}`, cobroCuerpo);
marca("I13", [200, 201].includes(c2.status()) && num(`SELECT COUNT(*) FROM fact_cobros WHERE entidad_id=${A} AND estado<>'ANULADO'`) === 1 && num("SELECT COUNT(*) FROM tes_ingresos_lab WHERE estado='REGISTRADO'") === base.ingresos + 1, "repetir el cobro con la misma clave no duplica cobro ni ingreso");
const sobre = await post(adm, `${RC}/cxc/cobros-aplicados?entidad=${A}`, { ...cobroCuerpo, claveIdempotencia: "int-cobro-sobreaplic-1", aplicaciones: [{ facturaId: fid, monto: "0.01" }] });
marca("I14", sobre.status() >= 400 && num(`SELECT COUNT(*) FROM fact_cobros WHERE entidad_id=${A} AND estado<>'ANULADO'`) === 1, `sobreaplicación rechazada sin efectos (${sobre.status()})`);
const sinPerm = await post(lector, `${RC}/cxc/cobros-aplicados?entidad=${A}`, { ...cobroCuerpo, claveIdempotencia: "int-cobro-lector-0001" });
const otraEnt = await post(adm, `${RC}/cxc/cobros-aplicados?entidad=${B}`, { ...cobroCuerpo, claveIdempotencia: "int-cobro-entidadb-01" });
marca("I15", sinPerm.status() >= 400 && otraEnt.status() >= 400 && num(`SELECT COUNT(*) FROM fact_cobros WHERE estado<>'ANULADO'`) === 1, `cobro rechazado sin permiso (${sinPerm.status()}) y sobre una entidad ajena sin la factura (${otraEnt.status()})`);
const ext = await post(adm, `${RC}/tesoreria/importacion-extractos/importar?entidad=${A}`, { cuentaBancariaId: ins.bancoId, nombreArchivo: "integrado.csv", contenidoTexto: `fecha,descripcion,referencia,monto\n2026-12-15,Deposito cliente,DEP-INT-1,${total}\n`, saldoInicial: "0.00", saldoFinal: total, mapeo: { tipo: "CSV", delimitador: ",", tieneEncabezado: true, formatoFecha: "AAAA-MM-DD", separadorDecimal: ".", columnas: { fecha: "fecha", descripcion: "descripcion", referencia: "referencia", monto: "monto" } } });
const extJ = await ext.json().catch(() => ({}));
marca("I16", ext.status() === 201 && extJ.extracto?.lineas === 1, `extracto sintético importado (${ext.status()})`);
const co = await post(adm, `${RC}/tesoreria/extractos/${extJ.extracto.id}/conciliar-ingresos?entidad=${A}`, {}); const coJ = await co.json().catch(() => ({}));
marca("I17", co.status() === 200 && coJ.resultado?.conciliadas === 1, `conciliación automática: 1 ingreso conciliado (${co.status()})`);
const mayor = await get(adm, `${RC}/reportes/mayor?entidad=${A}&cuentaId=${cuentaId("1201")}&desde=2026-12-01&hasta=2026-12-31`); const mayorTxt = await mayor.text();
marca("I18", mayor.status() === 200 && mayorTxt.includes(String(Number(total))), `Mayor de Clientes (1201) muestra el cargo y el abono de ${total} (${mayor.status()})`);
const banco = await get(adm, `${RC}/reportes/mayor?entidad=${A}&cuentaId=${cuentaId("1101")}&desde=2026-12-01&hasta=2026-12-31`);
marca("I18b", banco.status() === 200 && (await banco.text()).includes(String(Number(total))), "Mayor de Bancos (1101) muestra el ingreso conciliado");
const mayorAjeno = await get(adm, `${BASE}/api/empresas/${slug2}/contabilidad/reportes/mayor?entidad=${A}&cuentaId=${cuentaId("1201")}&desde=2026-12-01&hasta=2026-12-31`);
marca("I19", mayorAjeno.status() >= 400 || !(await mayorAjeno.text()).includes(String(Number(total))), `el Mayor no se filtra a otra empresa (${mayorAjeno.status()})`);

// ── 5) Rechazo con cobro vigente; desconciliación; reversión del cobro
const intento = await post(adm, `${FC}/facturas/${fid}/anular`, { motivo: "Intento con cobro y conciliación vigentes" });
marca("I20", intento.status() >= 400 && sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid}`) === "Emitida", `anular con cobro/conciliación vigentes se rechaza (${intento.status()})`);
const intCobro = await post(adm, `${RC}/cxc/cobros-aplicados/${cobro.cobro?.id ?? cobro.id}/anular?entidad=${A}`, { motivo: "Intento con conciliación vigente" });
marca("I21", intCobro.status() >= 400 && num(`SELECT COUNT(*) FROM fact_cobros WHERE estado='ANULADO'`) === 0, `anular el cobro con la conciliación vigente se rechaza (${intCobro.status()})`);
const hist = await (await get(adm, `${RC}/tesoreria/conciliaciones-ingreso?entidad=${A}`)).json();
const concId = hist.conciliaciones?.[0]?.id;
const bancoAntes = saldo("1101");
const des = await post(adm, `${RC}/tesoreria/conciliaciones-ingreso/${concId}/deshacer?entidad=${A}`, { motivo: "Desconciliación sintética del recorrido integrado" });
marca("I22", des.status() === 200 && num(`SELECT COUNT(*) FROM tes_ingresos_lab WHERE estado='REGISTRADO'`) === base.ingresos + 1 && Math.abs(saldo("1101") - bancoAntes) < 0.005, `desconciliación autorizada: el ingreso sigue registrado y el Mayor no cambia (${des.status()})`);
const anC = await post(adm, `${RC}/cxc/cobros-aplicados/${cobro.cobro?.id ?? cobro.id}/anular?entidad=${A}`, { motivo: "Reversión sintética del cobro del recorrido integrado" });
marca("I23", anC.status() === 200 && Math.abs(saldo("1201") - base.cxc - t) < 0.005 && Math.abs(saldo("1101") - base.banco) < 0.005 && num(`SELECT COUNT(*) FROM fact_cobros WHERE estado='ANULADO'`) === 1, `reversión del cobro: cartera restituida (+${total}), Banco vuelve al inicial y el cobro anulado se conserva (${anC.status()})`);

// ── 6) Anulación fiscal simulada (UI) con reversión contable
await filaEstado("Emitida");
await fz.getByRole("button", { name: "Anular factura" }).first().click();
await fz.getByLabel(/Motivo de la anula/).fill("Anulación del recorrido integrado");
await fz.getByRole("button", { name: "Confirmar anulación" }).click();
await fz.getByTestId("anulacion-fiscal-solicitar").waitFor({ timeout: 30000 });
marca("I24", sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid}`) === "Emitida", "UI: la anulación interna de una factura CERTIFICADA se rechaza y ofrece la anulación fiscal");
await fz.getByTestId("anulacion-fiscal-solicitar").click();
marca("I25", await hasta(async () => sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid}`) === "Anulada") && num("SELECT COUNT(*) FROM fel_intentos WHERE tipo='ANULAR'") === 1, "anulación fiscal SIMULADA confirmada (una sola solicitud) → factura Anulada");
await fz.screenshot({ path: `${OUT}/03-anulada.png`, fullPage: true }); await fz.close();
marca("I26", Math.abs(saldo("1201") - base.cxc) < 0.005 && Math.abs(saldo("4101") - base.ventas) < 0.005 && num(`SELECT COUNT(*) FROM cont_asientos WHERE empresa_id=${E1}`) > base.asientos, "reversión contable: Clientes y Ventas vuelven al inicial con contra-asientos (los originales se conservan)");
marca("I27", num(`SELECT COUNT(*) FROM rep_linea_facturas WHERE factura_id=${fid} AND vigente=1`) === 0 && num(`SELECT COUNT(*) FROM rep_linea_facturas WHERE factura_id=${fid}`) > 0, "el vínculo vigente se libera y las filas históricas se conservan");

// ── 7) Refacturación autorizada y vínculos históricos
pg = await abrir(adm);
await pg.getByTestId("factura-generar").waitFor({ timeout: 30000 });
await pg.getByTestId("factura-generar").click();
marca("I28", await hasta(async () => nFact() === 1 && num("SELECT COUNT(DISTINCT factura_id) FROM rep_linea_facturas") === 2), "UI: tras anular se refactura: nueva factura vigente y vínculo histórico conservado");
await pg.getByTestId("factura-tabla").waitFor({ timeout: 30000 }); await pg.screenshot({ path: `${OUT}/04-refacturacion.png`, fullPage: true }); await pg.close();
const fid2 = num("SELECT MAX(factura_id) FROM rep_linea_facturas WHERE vigente=1");
marca("I29", fid2 !== fid && sql(`SELECT estado_admin FROM fact_facturas WHERE id=${fid2}`) === "Borrador" && num(`SELECT COUNT(*) FROM cont_eventos WHERE factura_id=${fid2}`) === 0, "la nueva factura es otro borrador, sin partidas ni cobros heredados");
marca("I30", num("SELECT COUNT(*) FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id AND a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id WHERE a.estado='Registrado' GROUP BY a.id HAVING SUM(d.debe)<>SUM(d.haber) LIMIT 1") === 0, "todas las partidas del recorrido cuadran (Debe = Haber)");
// ── 8) CIERRE-10 P1-A: conciliación FINAL con los lectores canónicos vigentes (solo lectura): tras facturar, cobrar, desconciliar, revertir, anular fiscalmente y refacturar,
//    la cartera contra el Mayor de Clientes no deja residuo no explicado y el libro de bancos contra el Mayor tampoco; ninguna de las lecturas escribe asientos.
const asientosAntesConc = num(`SELECT COUNT(*) FROM cont_asientos WHERE empresa_id=${E1}`);
const cm = await get(adm, `${RC}/reportes-lab/cartera-mayor?entidad=${A}`); const cmJ = await cm.json().catch(() => ({}));
marca("I31", cm.status() === 200 && cmJ.reporte?.residuoNoExplicado === "0.00" && ["CONCILIADO", "DIFERENCIA_POR_NOTAS_SIN_ASIENTO", "DIFERENCIA_EXPLICADA"].includes(cmJ.reporte?.estado), `cartera contra Mayor de Clientes sin residuo no explicado (estado ${cmJ.reporte?.estado})`);
const bm = await get(adm, `${RC}/reportes-lab/bancos-mayor?entidad=${A}&desde=2026-01-01&hasta=2026-12-31`); const bmJ = await bm.json().catch(() => ({}));
marca("I32", bm.status() === 200 && bmJ.reporte?.residuoNoExplicado === "0.00", `libro de bancos contra Mayor de Bancos sin residuo no explicado (estado ${bmJ.reporte?.estado})`);
const cmAjena = await get(adm, `${BASE}/api/empresas/${slug2}/contabilidad/reportes-lab/cartera-mayor?entidad=${A}`);
marca("I33", cmAjena.status() >= 400 || !(await cmAjena.text()).includes(String(Number(total))), `la conciliación no se filtra a otra empresa (${cmAjena.status()})`);
marca("I34", num(`SELECT COUNT(*) FROM cont_asientos WHERE empresa_id=${E1}`) === asientosAntesConc, "las conciliaciones finales son de solo lectura: no escriben asientos");
// ── 9) NOVALVION 2027: controles de consistencia y trazabilidad del servicio tras todo el ciclo (solo lectura)
pg = await abrir(adm);
await pg.getByTestId("rep-consistencia").waitFor({ timeout: 40000 });
marca("I35", await pg.getByTestId("rep-consistencia-ok").isVisible({ timeout: 30000 }).catch(() => false), "UI: el panel de consistencia no encuentra diferencias tras facturar, cobrar, revertir y refacturar");
await pg.screenshot({ path: `${OUT}/05-consistencia.png`, fullPage: true }); await pg.close();
const planTraza = num(`SELECT plan_id FROM rep_reporte_lineas WHERE reporte_id=${reporteId} AND vigente=1 ORDER BY id LIMIT 1`);
const tz = await get(adm, `${BASE}/api/empresas/${slug}/reportes-semanales/viajes/${planTraza}/trazabilidad`); const tzJ = await tz.json().catch(() => ({}));
const etapas = (tzJ.pasos ?? []).map((x) => x.etapa);
marca("I36", tz.status() === 200 && ["VIAJE", "LINEA_REPORTE", "FACTURA"].every((e) => etapas.includes(e)) && tzJ.facturasVigentes === 1 && tzJ.reportesVigentes === 1, `trazabilidad viaje→línea→factura (${etapas.join(">")})`);
const tzAjena = await get(adm, `${BASE}/api/empresas/${slug2}/reportes-semanales/viajes/${planTraza}/trazabilidad`);
marca("I37", tzAjena.status() >= 400, `la trazabilidad no se filtra a otra empresa (${tzAjena.status()})`);
const csv = await get(adm, `${BASE}/api/empresas/${slug}/reportes-semanales/consistencia?reporteId=${reporteId}`); const csJ = await csv.json().catch(() => ({}));
marca("I38", csv.status() === 200 && Array.isArray(csJ.hallazgos) && csJ.hallazgos.filter((h) => h.severidad === "ERROR").length === 0 && csJ.revisados >= 1, `controles de consistencia vía API sin errores (${(csJ.hallazgos ?? []).length} hallazgos)`);
// ── 10) NOVALVION 2027 Bloque 02: seguimiento por cliente y excepciones (solo lectura): pantalla, exportación y aislamiento
const cliSeg = num(`SELECT cliente_tms_id FROM rep_reportes WHERE id=${reporteId}`);
const fSeg = sql(`SELECT DATE_FORMAT(MIN(periodo_desde),'%Y-%m-%d') FROM rep_reportes WHERE id=${reporteId}`).trim(), hSeg = sql(`SELECT DATE_FORMAT(MAX(periodo_hasta),'%Y-%m-%d') FROM rep_reportes WHERE id=${reporteId}`).trim();
const qSeg = `desde=${fSeg}&hasta=${hSeg}&clienteId=${cliSeg}`;
const sg = await get(adm, `${BASE}/api/empresas/${slug}/reportes-semanales/seguimiento?${qSeg}`); const sgJ = await sg.json().catch(() => ({}));
const filaSg = (sgJ.filas ?? []).find((x) => x.clienteId === cliSeg);
marca("I39", sg.status() === 200 && !!filaSg && filaSg.viajes.planificados >= 1 && filaSg.reportes.aprobados >= 1 && Object.keys(filaSg.porMoneda).length >= 1, `seguimiento por cliente: viajes ${filaSg?.viajes?.planificados}, reportes aprobados ${filaSg?.reportes?.aprobados}, monedas ${Object.keys(filaSg?.porMoneda ?? {}).join(",")}`);
const sgAjeno = await get(adm, `${BASE}/api/empresas/${slug2}/reportes-semanales/seguimiento?${qSeg}`);
marca("I40", sgAjeno.status() >= 400 || (((await sgAjeno.json().catch(() => ({}))).filas ?? []).length === 0), `el seguimiento no se filtra a otra empresa (${sgAjeno.status()})`);
const sgCsv = await get(adm, `${BASE}/api/empresas/${slug}/reportes-semanales/seguimiento?${qSeg}&formato=csv`); const sgCsvT = await sgCsv.text();
marca("I41", sgCsv.status() === 200 && (sgCsv.headers()["content-type"] ?? "").includes("text/csv") && sgCsvT.split(/\r?\n/).filter(Boolean).length >= 2, "exportación CSV del seguimiento con encabezado y filas");
const sgLector = await get(lector, `${BASE}/api/empresas/${slug}/reportes-semanales/seguimiento?${qSeg}&formato=csv`);
marca("I42", sgLector.status() >= 400, `la exportación exige permiso de exportar (lector: ${sgLector.status()})`);
const ex = await get(adm, `${BASE}/api/empresas/${slug}/reportes-semanales/seguimiento?${qSeg}&vista=excepciones`); const exJ = await ex.json().catch(() => ({}));
marca("I43", ex.status() === 200 && Array.isArray(exJ.servicios) && exJ.servicios.every((x) => ["SIN_REPORTAR", "EN_REVISION", "APROBADO_SIN_FACTURAR", "SIN_CLASIFICACION_FISCAL"].includes(x.etapa)), `excepciones operativas solo con etapas de excepción (${(exJ.servicios ?? []).length})`);
const ccA = await get(adm, `${BASE}/api/empresas/${slug}/reportes-semanales/seguimiento?${qSeg}&vista=control`); const ccJ = await ccA.json().catch(() => ({}));
marca("I47", ccA.status() === 200 && Array.isArray(ccJ.indicadores) && ccJ.indicadores.length === 8 && ccJ.indicadores.every((x) => x.enlace && x.enlace.ruta), `Centro de control (API): ocho indicadores con enlace (incluye viajes sin clasificación fiscal) (${(ccJ.indicadores ?? []).length})`);
const ccL = await get(lector, `${BASE}/api/empresas/${slug}/reportes-semanales/seguimiento?${qSeg}&vista=control`); const ccLJ = await ccL.json().catch(() => ({}));
marca("I48", ccL.status() >= 400 || (ccLJ.montos === "NINGUNO" && (ccLJ.indicadores ?? []).every((x) => !x.importes || Object.keys(x.importes).length === 0)), `Centro de control: sin ver_tarifas no se revela ningún importe (lector: ${ccL.status()}, montos ${ccLJ.montos})`);
const ccAj = await get(adm, `${BASE}/api/empresas/${slug2}/reportes-semanales/seguimiento?${qSeg}&vista=control`); const ccAjJ = await ccAj.json().catch(() => ({}));
marca("I49", ccAj.status() >= 400 || (ccAjJ.indicadores ?? []).every((x) => x.cantidad === 0), `el Centro de control no se filtra a otra empresa (${ccAj.status()})`);
pg = await adm.newPage();
await pg.goto(`${BASE}/e/${slug}/admin/reportes-semanales/seguimiento`, { waitUntil: "domcontentloaded", timeout: 60000 });
await pg.getByTestId("seg-desde").fill(fSeg); await pg.getByTestId("seg-hasta").fill(hSeg);
await pg.getByRole("button", { name: "Consultar" }).click();
marca("I46", await pg.getByTestId("ctl-centro").waitFor({ timeout: 40000 }).then(() => true).catch(() => false) && await pg.getByTestId("ctl-INCONSISTENCIAS").isVisible().catch(() => false) && await pg.getByTestId("ctl-ir-CARTERA_PENDIENTE").isVisible().catch(() => false), "UI: el Centro de control (vista inicial) muestra los siete indicadores con enlace al documento responsable");
await pg.getByTestId("seg-vista-clientes").click();
marca("I44", await pg.getByTestId("seg-tabla").waitFor({ timeout: 40000 }).then(() => true).catch(() => false) && await pg.getByTestId("seg-exportar").isVisible().catch(() => false), "UI: la pantalla de seguimiento muestra la tabla por cliente y el enlace de exportación");
await pg.getByTestId("seg-vista-excepciones").click();
marca("I45", await pg.getByTestId("seg-total").filter({ hasText: /servicios?$/ }).waitFor({ timeout: 40000 }).then(() => true).catch(() => false), "UI: la vista de excepciones operativas carga sin errores");
await pg.screenshot({ path: `${OUT}/06-seguimiento.png`, fullPage: true }); await pg.close();

// ── B06 · Operaciones (Bloques 04/05): viajes SIN clasificación fiscal en Seguimiento / Centro de control / CSV, con permisos sintéticos del laboratorio, negativos por perfil y aislamiento ──
{
  const planBase = num(`SELECT plan_id FROM rep_reporte_lineas WHERE reporte_id=${reporteId} ORDER BY id LIMIT 1`);
  const clienteB = num(`SELECT cliente_id FROM tms_planes_viaje WHERE id=${planBase}`);
  sql(`INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (${E1},${clienteB},${A},1) ON DUPLICATE KEY UPDATE vigente=1`);
  const clonar = (codigo, estado) => num(`CREATE TEMPORARY TABLE tmp_b06 AS SELECT * FROM tms_planes_viaje WHERE id=${planBase}; UPDATE tmp_b06 SET id=0, codigo='${codigo}', entidad_fiscal_id=NULL, estado='${estado}'; INSERT INTO tms_planes_viaje SELECT * FROM tmp_b06; SELECT LAST_INSERT_ID(); DROP TEMPORARY TABLE tmp_b06;`);
  const pSin = clonar("B06-SINCLS-1", "Programado"), pCan = clonar("B06-SINCLS-CAN", "Cancelado");
  marca("I50", pSin > 0 && pCan > 0 && sql(`SELECT COUNT(*) FROM tms_planes_viaje WHERE id IN (${pSin},${pCan}) AND entidad_fiscal_id IS NULL`) === "2", "B06: dos viajes sin entidad fiscal (uno programado, uno cancelado) sembrados con los datos del laboratorio");
  const SEG = `${BASE}/api/empresas/${slug}/reportes-semanales/seguimiento`, Q = `desde=${fSeg}&hasta=${hSeg}&clienteId=${clienteB}`;
  const ex = await get(adm, `${SEG}?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&${Q}`); const exj = await ex.json().catch(() => ({}));
  const fila = (exj.servicios ?? []).find((x) => x.planId === pSin);
  marca("I51", ex.status() === 200 && !!fila && fila.etapa === "SIN_CLASIFICACION_FISCAL" && (exj.servicios ?? []).every((x) => x.planId !== pCan), "B06: el viaje sin entidad fiscal aparece en excepciones y el cancelado NO");
  marca("I52", fila && fila.importe == null && fila.facturaId == null && fila.reporteId == null && fila.facturaNumero == null, "B06: la fila no revela importes, factura ni reporte");
  const cc = await get(adm, `${SEG}?vista=control&${Q}`); const ccj = await cc.json().catch(() => ({}));
  const ind = (ccj.indicadores ?? []).find((x) => x.clave === "VIAJES_SIN_CLASIFICACION_FISCAL");
  marca("I53", cc.status() === 200 && ind && ind.cantidad >= 1 && ind.enlace?.params?.etapa === "SIN_CLASIFICACION_FISCAL", "B06: el Centro de control cuenta el viaje y enlaza a la bandeja");
  const csv = await get(adm, `${SEG}?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&formato=csv&${Q}`); const csvT = await csv.text();
  marca("I54", csv.status() === 200 && csvT.includes("B06-SINCLS-1") && !csvT.includes("B06-SINCLS-CAN"), "B06: el CSV de la bandeja coincide con la API");
  const exl = await get(lector, `${SEG}?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&${Q}`); const exlj = await exl.json().catch(() => ({}));
  marca("I55", exl.status() === 200 ? (exlj.servicios ?? []).every((x) => x.importe == null) : [401, 403].includes(exl.status()), `B06: el perfil de solo lectura no ve importes (${exl.status()})`);
  const exs = await get(sinFiscal, `${SEG}?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&${Q}`);
  marca("I56", [401, 403].includes(exs.status()), `B06: sin autorización fiscal no hay acceso (${exs.status()})`);
  const exa = await get(adm, `${BASE}/api/empresas/${slug2}/reportes-semanales/seguimiento?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&${Q}`); const exaj = await exa.json().catch(() => ({}));
  marca("I57", exa.status() >= 400 || (exaj.servicios ?? []).length === 0, `B06: otra empresa no ve estos viajes (${exa.status()})`);
  // Regla de visibilidad: sin vínculo vigente cliente↔entidad el viaje NO se revela a nadie; al restablecer el vínculo reaparece.
  sql(`UPDATE tms_cliente_entidad_fiscal SET vigente=0 WHERE empresa_id=${E1} AND cliente_id=${clienteB}`);
  const exd = await (await get(adm, `${SEG}?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&${Q}`)).json().catch(() => ({}));
  const oculto = (exd.servicios ?? []).every((x) => x.planId !== pSin);
  sql(`UPDATE tms_cliente_entidad_fiscal SET vigente=1 WHERE empresa_id=${E1} AND cliente_id=${clienteB}`);
  const exr = await (await get(adm, `${SEG}?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&${Q}`)).json().catch(() => ({}));
  marca("I58", oculto && (exr.servicios ?? []).some((x) => x.planId === pSin), "B06: sin vínculo vigente cliente↔entidad el viaje no se revela; con el vínculo reaparece");
  marca("I59", sql(`SELECT entidad_fiscal_id IS NULL FROM tms_planes_viaje WHERE id=${pSin}`) === "1", "B06: la plataforma NO asignó entidad fiscal por su cuenta");
  // Pantalla
  const pgb = await adm.newPage();
  await pgb.goto(`${BASE}/e/${slug}/admin/reportes-semanales/seguimiento?vista=excepciones&etapa=SIN_CLASIFICACION_FISCAL&${Q}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  marca("I60", await pgb.getByTestId(`seg-servicio-${pSin}`).waitFor({ timeout: 60000 }).then(() => true).catch(() => false) && (await pgb.getByTestId(`seg-servicio-${pSin}`).innerText()).includes("Pendiente de clasificación fiscal"), "B06 UI: la bandeja muestra el viaje como «Pendiente de clasificación fiscal»");
  await pgb.screenshot({ path: `${OUT}/07-sin-clasificacion.png`, fullPage: true }); await pgb.close();
}
for (const c of [adm, sinFiscal, lector]) await c.close();
await browser.close();
writeFileSync(`${OUT}/resultados.json`, JSON.stringify({ total: resultados.length, fallas: 0, resultados }, null, 2));
console.log(`\nF8: ${resultados.length}/${resultados.length} verificaciones correctas`);
