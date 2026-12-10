// REP-SEM-05 (F3) — recorrido visual con Playwright + Chrome real contra el laboratorio (datos SINTÉTICOS). Reproducible:
//   1) REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock node scripts/ci/rep-sem/laboratorio-f2.mjs --accion=crear --salida=/tmp/rep-lab
//   2) con las variables de /tmp/rep-lab/laboratorio-f2.json (env): npx next dev -p 3111 -H 127.0.0.1
//   3) node scripts/ci/rep-sem/capturas-f3.mjs [--salida=docs/reportes-semanales/evidencia-f3]
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const require = createRequire("/opt/npm-tools/node_modules/");
const { chromium } = require("playwright");
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const OUT = arg.salida || "docs/reportes-semanales/evidencia-f3";
mkdirSync(OUT, { recursive: true });
const lab = JSON.parse(readFileSync(arg.lab || "/tmp/rep-lab/laboratorio-f2.json", "utf8"));
const BASE = arg.base || "http://127.0.0.1:3111";
const slug = lab.empresas.e1;
const API = `${BASE}/api/empresas/${slug}/reportes-semanales`;
const resultados = [];
const marca = (id, ok, detalle = "") => { resultados.push({ id, ok, detalle }); console.log(`${ok ? "OK   " : "FALLA"} ${id} ${detalle}`); };
const sql = (q) => execFileSync("mariadb", ["--no-defaults", "-S", process.env.REP_DB_SOCKET || "/tmp/mdb.sock", "-uroot", "-N", "-B", lab.env.DB_NAME, "-e", q], { encoding: "utf8" }).trim();
const TABLAS = ["tms_planes_viaje", "tms_plan_paradas", "tms_plan_auxiliares", "flota_viajes", "fact_facturas", "fact_factura_viajes", "tms_clientes", "tms_unidades", "tms_personal"];
const checksums = () => JSON.stringify(Object.fromEntries(TABLAS.map((t) => [t, sql(`CHECKSUM TABLE ${t}`).split("\t")[1]])));

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
async function sesion(u, vp = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport: vp });
  const r = await ctx.request.post(`${BASE}/api/auth/login`, { data: { username: u.username, password: u.password } });
  if (!r.ok()) throw new Error(`login ${u.username}: ${r.status()}`);
  return ctx;
}
// Espera (hasta 15 s) a que la condición asíncrona se cumpla: el aviso de éxito aparece antes de que termine la recarga del detalle.
async function hasta(fn, ms = 15000) { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return v; }
// `next dev` recompila rutas bajo demanda y a veces devuelve un 500 transitorio de manifiesto: se reintenta (solo ante 500) y las rutas se calientan al inicio.
// Abre el detalle y espera su encabezado; si `next dev` aún compila y la carga falla, recarga (hasta 3 veces) y deja el motivo en el registro.
async function abrirDetalle(pg, url) {
  for (let i = 1; i <= 3; i++) {
    await pg.goto(url, { waitUntil: "networkidle" });
    try { await pg.getByRole("heading", { name: "Viajes del reporte" }).waitFor({ timeout: 30000 }); return; }
    catch { console.log(`  (reintento ${i}: ${(await pg.locator("main, body").first().innerText()).replace(/\s+/g, " ").slice(-160)})`); }
  }
  await pg.getByRole("heading", { name: "Viajes del reporte" }).waitFor({ timeout: 30000 });
}
async function api(fn) { let r; for (let i = 0; i < 4; i++) { r = await fn(); if (r.status() !== 500) return r; await new Promise((x) => setTimeout(x, 2500)); } return r; }
const antes = checksums();

// ---------- 1) Consulta, selección y creación del borrador ----------
const ctx = await sesion(lab.usuarios.admin);
// calentar rutas (no escribe nada: GET y un POST inválido que se rechaza antes de tocar la base)
for (const r of ["reportes", "contexto?clienteId=1", "reportes/1", "reportes/1/historial"]) await api(() => ctx.request.get(`${API}/${r}`));
for (const r of ["reportes", "reportes/1/lineas", "reportes/1/lineas/retirar"]) await api(() => ctx.request.post(`${API}/${r}`, { data: {} }));
await api(() => ctx.request.patch(`${API}/reportes/1`, { data: {} }));
const page = await ctx.newPage();
await page.goto(`${BASE}/e/${slug}/admin/reportes-semanales`, { waitUntil: "networkidle" });
await page.locator("#rs-cliente").click(); await page.locator("#rs-cliente").fill("Alfa");
await page.getByRole("option", { name: /Alfa/ }).first().click();
await page.getByLabel("Fecha inicial").fill("2026-12-07"); await page.getByLabel("Fecha final").fill("2026-12-13");
await page.getByLabel("Filas por página").selectOption("100");
await page.getByRole("button", { name: "Consultar viajes" }).click(); await page.locator("table").waitFor({ timeout: 30000 });
await page.screenshot({ path: `${OUT}/01-consulta-con-casos.png` });
const textoTabla = await page.locator("table").innerText();
marca("C1", /Vínculo inconsistente/.test(textoTabla) && /Km repetidos|varios registros|múltiples|Múltiples|MULTIPLE/i.test(textoTabla + (await page.locator("body").innerText())), "la consulta muestra el vínculo inconsistente y el km múltiple");
marca("C2", /\d{2}\/\d{2}\/\d{4}/.test(textoTabla) && !/\b2026-12-0\d\b/.test(textoTabla), "fechas visibles en DD/MM/AAAA");
// el viaje con vínculo inconsistente no es seleccionable
const filaVinculo = page.locator("tr", { hasText: "ALF-VINCULO" });
marca("C3", await filaVinculo.locator("input[type=checkbox]").isDisabled(), "ALF-VINCULO (factura de otra empresa) no es seleccionable");
// selección: 3 viajes cerrados libres + 1 sin cerrar
const habilitados = page.locator("tbody input[type=checkbox]:not([disabled])");
const total = await habilitados.count();
const objetivo = [];
for (let i = 0; i < total && objetivo.length < 4; i++) {
  const fila = habilitados.nth(i).locator("xpath=ancestor::tr");
  const t = await fila.innerText();
  const sinCerrar = /no facturable/.test(t);
  if (sinCerrar && objetivo.some((x) => x.sinCerrar)) continue;
  objetivo.push({ i, sinCerrar, codigo: (await fila.locator("td").nth(1).innerText()).split("\n")[0].trim() });
}
for (const o of objetivo) await habilitados.nth(o.i).check();
marca("C4", objetivo.length === 4 && objetivo.some((o) => o.sinCerrar), `seleccionados ${objetivo.map((o) => o.codigo).join(", ")} (uno sin cerrar)`);
await page.screenshot({ path: `${OUT}/02-seleccion-barra-inferior.png` });
// la barra flotante no tapa la última fila ni la paginación
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
const caja = await page.locator("aside[aria-label='Selección preliminar de viajes']").boundingBox();
const pie = await page.getByText(/Página 1 de/).boundingBox();
marca("C5", !!caja && !!pie && (pie.y + pie.height <= caja.y || pie.y >= caja.y + caja.height), "la barra flotante no oculta la paginación");
await page.screenshot({ path: `${OUT}/03-barra-no-oculta-contenido.png` });
await page.getByRole("button", { name: "Crear borrador con la selección" }).click();
await page.getByRole("dialog").waitFor();
await page.getByLabel("Entidad fiscal").selectOption({ index: 1 });
await page.screenshot({ path: `${OUT}/04-dialogo-crear-borrador.png` });
const entidades = await page.getByLabel("Entidad fiscal").locator("option").allInnerTexts();
marca("A1", entidades.some((e) => /LAB|Laboratorio/.test(e)) && !entidades.some((e) => /sin autorización/.test(e)), `entidades ofrecidas: ${entidades.join(" | ")} (la no autorizada no aparece)`);
await page.getByRole("button", { name: "Crear borrador", exact: true }).click();
await page.waitForURL(/reportes\/\d+$/, { timeout: 30000 });
await page.getByRole("heading", { name: "Viajes del reporte" }).waitFor({ timeout: 90000 });
const urlDetalle = page.url();
const numero = (await page.locator("h1:has-text('RS-')").innerText()).match(/RS-\d{4}-\d{6}/)?.[0];
marca("D1", !!numero, `borrador creado: ${numero} (${urlDetalle.split("/").slice(-1)[0]})`);
await page.screenshot({ path: `${OUT}/05-detalle-borrador-creado.png`, fullPage: true });
const cuerpo = await page.locator("body").innerText();
marca("D2", /Sin tarifar/.test(cuerpo) && /No facturable todavía/.test(cuerpo), "montos «sin tarifar» y aviso de no facturable por el viaje sin cerrar");

// ---------- 2) Recuperar desde la lista ----------
const lista = await ctx.newPage();
await lista.goto(`${BASE}/e/${slug}/admin/reportes-semanales/reportes`, { waitUntil: "networkidle" });
await lista.getByText(numero).waitFor({ timeout: 20000 });
await lista.screenshot({ path: `${OUT}/06-lista-reportes-guardados.png` });
await lista.getByLabel("Estado").selectOption("BORRADOR"); await lista.getByRole("button", { name: "Filtrar" }).click();
await lista.getByText(numero).waitFor();
await lista.screenshot({ path: `${OUT}/07-lista-filtrada-por-estado.png` });
await lista.locator("tr", { hasText: numero }).getByRole("link", { name: "Abrir" }).click();
await lista.waitForURL(/reportes\/\d+$/); await lista.getByRole("heading", { name: "Viajes del reporte" }).waitFor({ timeout: 90000 });
marca("R1", (await lista.locator("h1:has-text('RS-')").innerText()).includes(numero), "el borrador se recupera desde la lista con los mismos viajes");
const lineasAntes = await lista.locator("section[aria-label='Líneas del reporte'] tbody tr").count();
marca("R2", lineasAntes === 4, `${lineasAntes} líneas recuperadas`);

// ---------- 3) Editar: retirar, incorporar, período ----------
await lista.getByLabel(/Marcar .* para retirar/).first().check();
await lista.getByLabel(/Motivo del retiro/).fill("Viaje corresponde a otra semana");
await lista.getByRole("button", { name: /Retirar/ }).click();
await lista.getByText("Viajes retirados del borrador.").waitFor({ timeout: 20000 });
marca("E1", await hasta(async () => (await lista.locator("section[aria-label='Líneas del reporte'] tbody tr").count()) === 3), "retiro con motivo: quedan 3 líneas vigentes");
await lista.screenshot({ path: `${OUT}/08-retiro-con-motivo.png`, fullPage: true });
await lista.getByRole("button", { name: "Buscar viajes disponibles" }).click();
await lista.getByLabel(/^Agregar /).first().waitFor({ timeout: 20000 });
await lista.getByLabel(/^Agregar /).first().check(); await lista.getByLabel(/^Agregar /).nth(1).check();
await lista.screenshot({ path: `${OUT}/09-incorporar-viajes.png`, fullPage: true });
// `next dev` puede devolver un 500 transitorio de compilación en la primera llamada a la ruta (SyntaxError de manifiesto, ajeno a la aplicación): se reintenta el clic.
for (let i = 1; i <= 3; i++) {
  await lista.getByRole("button", { name: /Incorporar/ }).click();
  try { await lista.getByText("Viajes incorporados al borrador.").waitFor({ timeout: 15000 }); break; }
  catch { if (i === 3) throw new Error("la incorporación no se confirmó tras 3 intentos"); console.log(`  (reintento ${i} de la incorporación)`); }
}
marca("E2", await hasta(async () => (await lista.locator("section[aria-label='Líneas del reporte'] tbody tr").count()) === 5), "incorporación: 5 líneas vigentes");
await lista.getByLabel("Hasta").fill("2026-12-14"); await lista.getByLabel(/Motivo \(obligatorio\)/).fill("Ampliar un día para cierre semanal");
await lista.getByRole("button", { name: "Guardar período" }).click();
await lista.getByText("Período actualizado.").waitFor({ timeout: 20000 });
marca("E3", await hasta(async () => (await lista.locator("h1:has-text('RS-')").locator("xpath=following-sibling::p").first().innerText()).includes("14/12/2026")), "período editado y mostrado DD/MM/AAAA");
await lista.screenshot({ path: `${OUT}/10-detalle-editado-con-historial.png`, fullPage: true });
const historial = await lista.locator("section[aria-label='Historial'] li").allInnerTexts();
marca("H1", historial.length === 4 && /Creación/.test(historial[0]) && /retirados/.test(historial[1]) && /incorporados/.test(historial[2]) && /Período/.test(historial[3]) && historial.every((h) => /usuario #\d+/.test(h)), "historial con acción, versión, fecha, usuario y motivo");

// ---------- 4) Prevención de duplicados ----------
const idReporte = urlDetalle.split("/").slice(-1)[0];
const planIdsLineas = sql(`SELECT GROUP_CONCAT(plan_id) FROM rep_reporte_lineas WHERE reporte_id=${idReporte} AND vigente=1`).split(",").map(Number);
const dup = await api(() => ctx.request.post(`${API}/reportes`, { data: { clienteId: Number(sql("SELECT id FROM tms_clientes WHERE nombre='Alfa Distribuidora'")), entidadId: lab.entidades.a, periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", planIds: [planIdsLineas[0]], clave: `dup-${Date.now()}-abcd` } }));
const dupJ = await dup.json();
marca("P1", dup.status() === 422 && dupJ.rechazos?.[0]?.codigo === "YA_EN_REPORTE", `intento de duplicar un viaje: ${dup.status()} ${dupJ.rechazos?.[0]?.codigo}`);
const pagina3 = await ctx.newPage();
await pagina3.goto(`${BASE}/e/${slug}/admin/reportes-semanales`, { waitUntil: "networkidle" });
await pagina3.locator("#rs-cliente").click(); await pagina3.locator("#rs-cliente").fill("Alfa"); await pagina3.getByRole("option", { name: /Alfa/ }).first().click();
await pagina3.getByLabel("Fecha inicial").fill("2026-12-07"); await pagina3.getByLabel("Fecha final").fill("2026-12-13"); await pagina3.getByLabel("Filas por página").selectOption("100");
await pagina3.getByRole("button", { name: "Consultar viajes" }).click(); await pagina3.locator("table").waitFor();
const t3 = await pagina3.locator("tr", { hasText: objetivo.find((o) => !o.sinCerrar).codigo }).first().innerText();
marca("P2", /En reporte/.test(t3), "en la consulta el viaje ya aparece «En reporte» con su número");
await pagina3.screenshot({ path: `${OUT}/11-viaje-ya-en-reporte.png` });
await pagina3.close();

// ---------- 5) Concurrencia: dos pestañas con la misma versión ----------
const a = await ctx.newPage(); const b = await ctx.newPage();
await abrirDetalle(a, urlDetalle); await abrirDetalle(b, urlDetalle);
await a.getByLabel("Hasta").fill("2026-12-15"); await a.getByLabel(/Motivo \(obligatorio\)/).fill("Cambio desde la pestaña A");
await a.getByRole("button", { name: "Guardar período" }).click(); await a.getByText("Período actualizado.").waitFor();
await b.getByLabel("Hasta").fill("2026-12-16"); await b.getByLabel(/Motivo \(obligatorio\)/).fill("Cambio desde la pestaña B");
await b.getByRole("button", { name: "Guardar período" }).click();
await b.getByText(/cambió desde que lo abriste/).waitFor({ timeout: 20000 });
marca("K1", true, "la segunda pestaña recibe el conflicto de versión y se recarga");
await b.screenshot({ path: `${OUT}/12-conflicto-de-version.png`, fullPage: true });
marca("K2", await hasta(async () => (await b.locator("h1:has-text('RS-')").locator("xpath=following-sibling::p").first().innerText()).includes("15/12/2026")), "tras el conflicto se muestra el estado real (período de la pestaña A)");
await a.close(); await b.close();

// ---------- 6) Autorización y aislamiento ----------
const c403 = await api(() => ctx.request.post(`${API}/reportes`, { data: { clienteId: Number(sql("SELECT id FROM tms_clientes WHERE nombre='Alfa Distribuidora'")), entidadId: lab.entidades.c, periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", planIds: [1], clave: `ent-${Date.now()}-abcd` } }));
marca("S1", c403.status() === 403 || c403.status() === 422, `crear en una entidad NO autorizada → ${c403.status()} ${(await c403.json()).codigo}`);
const cross = await api(() => ctx.request.post(`${API}/reportes`, { headers: { Origin: "https://sitio-malicioso.example" }, data: { clienteId: 1, entidadId: lab.entidades.a, periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", planIds: [1], clave: `org-${Date.now()}-abcd` } }));
marca("S2", cross.status() === 403, `POST con Origin ajeno → ${cross.status()}`);
const sf = await sesion(lab.usuarios.sinFiscal); const pf = await sf.newPage();
await pf.goto(`${BASE}/e/${slug}/admin/reportes-semanales/reportes`, { waitUntil: "networkidle" });
await pf.getByText(/Acceso no habilitado/).waitFor({ timeout: 20000 });
await pf.screenshot({ path: `${OUT}/13-sin-autorizacion-fiscal-lista.png` });
const apiSf = await api(() => sf.request.get(`${API}/reportes/${idReporte}`));
marca("S3", apiSf.status() === 403, `admin sin autorización fiscal → detalle ${apiSf.status()}`);
const op = await sesion(lab.usuarios.operador);
const apiOp = await api(() => op.request.get(`${API}/reportes`));
marca("S4", apiOp.status() === 403, `operador sin permiso → lista ${apiOp.status()}`);
const inex = await api(() => ctx.request.get(`${API}/reportes/99999`));
marca("S5", inex.status() === 404, `reporte inexistente → ${inex.status()}`);
await sf.close(); await op.close();

// ---------- 6b) Solo lectura: ver_reportes ≠ gestionar_borradores (auditoría hallazgo 2) ----------
const lec = await sesion(lab.usuarios.lector); const pl = await lec.newPage();
await pl.goto(`${BASE}/e/${slug}/admin/reportes-semanales`, { waitUntil: "networkidle" });
await pl.locator("#rs-cliente").click(); await pl.locator("#rs-cliente").fill("Alfa");
await pl.getByRole("option", { name: /Alfa/ }).first().click();
await pl.getByLabel("Fecha inicial").fill("2026-12-07"); await pl.getByLabel("Fecha final").fill("2026-12-13");
await pl.getByRole("button", { name: "Consultar viajes" }).click(); await pl.locator("table").waitFor({ timeout: 30000 });
const casillasLector = await pl.locator("tbody input[type=checkbox]").count();
const botonCrearLector = await pl.getByRole("button", { name: /Crear borrador/ }).count();
marca("L1", casillasLector === 0 && botonCrearLector === 0, `lector: consulta viajes sin casillas de selección (${casillasLector}) ni «Crear borrador» (${botonCrearLector})`);
await pl.screenshot({ path: `${OUT}/15-lector-consulta-sin-acciones.png` });
await pl.goto(`${BASE}/e/${slug}/admin/reportes-semanales/reportes`, { waitUntil: "networkidle" });
const listaLector = await hasta(async () => (await pl.locator("body").innerText()).includes(numero));
marca("L2", !!listaLector, "lector: ve la lista de reportes guardados");
await pl.screenshot({ path: `${OUT}/16-lector-lista-reportes.png` });
await abrirDetalle(pl, urlDetalle);
const accionesLector = {
  retirar: await pl.locator("input[type=checkbox]").count(),
  botonRetirar: await pl.getByRole("button", { name: /Retirar/ }).count(),
  incorporar: await pl.getByRole("heading", { name: "Incorporar viajes" }).count(),
  periodo: await pl.getByRole("heading", { name: "Período del reporte" }).count(),
};
marca("L3", Object.values(accionesLector).every((n) => n === 0), `lector: detalle sin retirar/incorporar/período (${JSON.stringify(accionesLector)})`);
await pl.screenshot({ path: `${OUT}/17-lector-detalle-solo-consulta.png`, fullPage: true });
const idL = Number(sql(`SELECT id FROM rep_reportes ORDER BY id LIMIT 1`));
const antesL = sql("SELECT COUNT(*), COALESCE(SUM(version_fila),0) FROM rep_reportes") + "|" + sql("SELECT COUNT(*) FROM rep_reporte_lineas") + "|" + sql("SELECT COUNT(*) FROM rep_reporte_historial");
const escr = [
  await api(() => lec.request.post(`${API}/reportes`, { data: { clienteId: 1, entidadId: lab.entidades.a, periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", planIds: [1], clave: `lec-${Date.now()}-abcd` } })),
  await api(() => lec.request.post(`${API}/reportes/${idL}/lineas`, { data: { planIds: [1], clave: `lec-${Date.now()}-inc1`, versionEsperada: 1 } })),
  await api(() => lec.request.post(`${API}/reportes/${idL}/lineas/retirar`, { data: { lineaIds: [1], motivo: "intento de lector", clave: `lec-${Date.now()}-ret1`, versionEsperada: 1 } })),
  await api(() => lec.request.patch(`${API}/reportes/${idL}`, { data: { periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", motivo: "intento de lector", clave: `lec-${Date.now()}-per1`, versionEsperada: 1 } })),
  await api(() => lec.request.get(`${API}/contexto?clienteId=1`)),
];
const codigosL = []; for (const r of escr) codigosL.push(`${r.status()} ${(await r.json().catch(() => ({}))).codigo}`);
const despuesL = sql("SELECT COUNT(*), COALESCE(SUM(version_fila),0) FROM rep_reportes") + "|" + sql("SELECT COUNT(*) FROM rep_reporte_lineas") + "|" + sql("SELECT COUNT(*) FROM rep_reporte_historial");
marca("L4", codigosL.every((c) => c === "403 SOLO_LECTURA") && antesL === despuesL, `lector: crear/incorporar/retirar/editar/contexto → ${codigosL.join(" · ")}; sin cambios en la base`);
const lecLista = await api(() => lec.request.get(`${API}/reportes`)); const lecJson = await lecLista.json();
marca("L5", lecLista.status() === 200 && lecJson.permisos?.gestionar === false, `lector: la lista responde 200 con permisos.gestionar=${lecJson.permisos?.gestionar}`);
await lec.close();

// ---------- 7) Móvil ----------
const m = await sesion(lab.usuarios.admin, { width: 390, height: 844 }); const pm = await m.newPage();
await abrirDetalle(pm, urlDetalle);
await pm.screenshot({ path: `${OUT}/14-detalle-movil.png`, fullPage: false });
await m.close();

// ---------- 8) Cero escrituras en tablas originales ----------
const despues = checksums();
marca("Z1", antes === despues, antes === despues ? "las tablas de Programación, Flota y Facturación no cambiaron durante todo el recorrido" : `CAMBIARON: ${antes} vs ${despues}`);
await ctx.close(); await browser.close();
writeFileSync(`${OUT}/resultado-capturas.json`, JSON.stringify({ generado: new Date().toISOString(), baseDatos: "MariaDB local desechable (sintética)", resultados }, null, 2));
const malas = resultados.filter((r) => !r.ok);
console.log(`\nRecorrido F3: ${resultados.length - malas.length} OK, ${malas.length} fallas`);
process.exitCode = malas.length ? 1 : 0;
