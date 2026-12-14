// Solo servidor MariaDB aislado del arnés; datos y credenciales sintéticas.
import { createRequire } from "node:module";
import { randomBytes, scryptSync } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import net from "node:net";
import mysql from "mysql2/promise";
import { crearEntorno, eliminarEntorno, instalarModelo, instalarTarifas, instalarEconomia, instalarExportaciones, cargarArchivo, configuracion, fixtures } from "../rep-sem/lib/entorno.mjs";

if (process.env.REP_ARNES_DESTRUCTIVO !== "SI" || !process.env.MIL_FISCAL_PLAYWRIGHT_DIR || !process.env.MIL_FISCAL_CHROME || !process.env.MIL_FISCAL_NEXT_LOG) throw Error("LABORATORIO_EXPLICITO_REQUERIDO");
const { chromium } = createRequire(`${process.env.MIL_FISCAL_PLAYWRIGHT_DIR}/package.json`)("playwright");
const out = "artifacts/fiscal-fact/playwright"; mkdirSync(out, { recursive: true });
writeFileSync(`${out}/resultado.json`, JSON.stringify({ ok: false, estado: "ejecución iniciada" }, null, 2));
const port = 3128, base = `http://127.0.0.1:${port}`;
await new Promise((resolve, reject) => { const s = net.createServer(); s.once("error", reject); s.listen(port, "127.0.0.1", () => s.close(resolve)); });
const amb = await crearEntorno({ modo: "real", salida: out });
let pool, app, browser;
try {
  instalarModelo(amb.db); instalarTarifas(amb.db); instalarEconomia(amb.db); instalarExportaciones(amb.db);
  for (const nombre of ["fiscal-fuente-preparada", "fiscal-permisos-b1", "fiscal-version-asignacion", "fiscal-estado-reportes", "tms-atribucion-fiscal"]) cargarArchivo(amb.db, `sql/migrate-2026-12-${nombre}.sql`);
  const cfg = configuracion();
  pool = mysql.createPool({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: amb.db, connectionLimit: 10 });
  const fx = fixtures(pool, "real");
  const empresa = await fx.empresa(), entidad = await fx.entidad(empresa), clienteTms = await fx.clienteTms(empresa), cliente = await fx.clienteComercial(empresa, clienteTms);
  const password = `Lab-${randomBytes(12).toString("hex")}`, salt = randomBytes(32).toString("hex"), hash = scryptSync(password, salt, 64).toString("hex");
  const [u] = await pool.execute("INSERT INTO usuarios(username,password_hash,salt,nombre,rol_global,activo,acceso_todas_empresas) VALUES ('fiscal.lab',?,?,'Fiscal Lab','Admin',1,1)", [hash, salt]);
  const usuario = u.insertId;
  await pool.query("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES (?,?)", [usuario, empresa]);
  await pool.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (?,?,?,1,?,1,1,1)", [empresa, entidad, usuario, usuario]);
  await pool.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (?,'HABILITADO',1,?)", [empresa, usuario]);
  await pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (?,?,?,1)", [empresa, clienteTms, entidad]);
  const plan = await fx.plan(empresa, clienteTms, "Cerrado");
  await pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=?,tarifa_comercial=100,tarifa_moneda_historico='GTQ',ruta_codigo_historico='RUTA-LAB' WHERE id=?", [entidad, plan]);
  const [[empresaRow]] = await pool.query("SELECT slug FROM empresas WHERE id=?", [empresa]);
  const [[viajeRow]] = await pool.query("SELECT codigo FROM tms_planes_viaje WHERE id=?", [plan]);
  const env = { ...process.env, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1", DB_HOST: cfg.host, DB_PORT: String(cfg.port), DB_USER: cfg.user, DB_PASSWORD: cfg.password, DB_NAME: amb.db, AUTH_SECRET: randomBytes(32).toString("hex") };
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: process.cwd(), env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  app.stdout.on("data", data => appendFileSync(process.env.MIL_FISCAL_NEXT_LOG, data)); app.stderr.on("data", data => appendFileSync(process.env.MIL_FISCAL_NEXT_LOG, data));
  let disponible = false;
  for (let i = 0; i < 120; i++) {
    if (app.exitCode !== null) throw Error("Aplicación terminó antes de iniciar");
    try { const r = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "x", password: "x" }) }); if (r.status === 401) { disponible = true; break; } } catch { /* iniciar */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  if (!disponible) throw Error("Aplicación no inició");
  browser = await chromium.launch({ executablePath: process.env.MIL_FISCAL_CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const login = await ctx.request.post(`${base}/api/auth/login`, { data: { username: "fiscal.lab", password } });
  if (!login.ok()) throw Error(`Login sintético falló: ${login.status()}`);
  const page = await ctx.newPage();
  await page.goto(`${base}/e/${empresaRow.slug}/facturacion?vista=viajes-pendientes`, { waitUntil: "domcontentloaded" });
  const fila = page.locator("tr", { hasText: viajeRow.codigo });
  await fila.waitFor({ timeout: 90000 });
  await page.screenshot({ path: `${out}/01-viajes.png`, fullPage: true });
  await fila.locator("input[type=checkbox]").check();
  await page.getByRole("button", { name: /Crear factura con seleccionados/ }).click();
  await page.getByText("Preparar líneas de factura").waitFor({ timeout: 60000 });
  await page.screenshot({ path: `${out}/02-borrador.png`, fullPage: true });
  const previsualizar = page.getByRole("button", { name: "Previsualizar" });
  if (await previsualizar.count()) { await previsualizar.click(); await page.getByRole("button", { name: "Guardar borrador" }).waitFor({ state: "visible" }); }
  const respuesta = page.waitForResponse(r => r.url().endsWith("/facturacion/facturas") && r.request().method() === "POST", { timeout: 60000 });
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  const res = await respuesta, body = await res.json();
  if (res.status() !== 201) throw Error(`Creación UI ${res.status()}: ${JSON.stringify(body)}`);
  const [[persistido]] = await pool.query("SELECT COUNT(*) n FROM fact_factura_viajes WHERE factura_id=? AND plan_id=?", [body.id, plan]);
  if (Number(persistido.n) !== 1) throw Error("No se persistió el vínculo");
  await page.screenshot({ path: `${out}/03-creado.png`, fullPage: true });
  await page.getByRole("button", { name: "Editar borrador" }).click({ timeout: 90000 });
  await page.getByLabel("Observaciones").fill("Edición sintética verificada");
  const cambio = page.waitForResponse(r => r.url().endsWith(`/facturacion/facturas/${body.id}`) && r.request().method() === "PATCH", { timeout: 60000 });
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  const editado = await cambio;
  if (!editado.ok()) throw Error(`Edición UI ${editado.status()}: ${await editado.text()}`);
  const [[releida]] = await pool.query("SELECT observaciones FROM fact_facturas WHERE id=? AND empresa_id=?", [body.id, empresa]);
  if (releida.observaciones !== "Edición sintética verificada") throw Error("No se persistió la edición");
  await page.getByText("Observaciones: Edición sintética verificada").waitFor({ timeout: 60000 });
  await page.screenshot({ path: `${out}/04-editado.png`, fullPage: true });
  writeFileSync(`${out}/resultado.json`, JSON.stringify({ ok: true, pasos: ["login", "selección", "vista previa", "creación", "edición", "persistencia"] }, null, 2));
  console.log("Playwright: borrador creado y editado; persistencia verificada en MariaDB.");
} finally {
  await browser?.close();
  if (app && app.exitCode === null) { app.kill(); await Promise.race([new Promise(r => app.once("exit", r)), new Promise(r => setTimeout(r, 10000))]); }
  await pool?.end();
  await eliminarEntorno(amb);
}
