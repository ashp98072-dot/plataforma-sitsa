// MariaDB propia y efímera: nunca conecta con servidores o datos existentes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import cp from "node:child_process";
import net from "node:net";
import mysql from "mysql2/promise";

if (process.platform !== "win32" || process.argv[2] !== "--run-isolated") throw Error("MODO_EXPLICITO_REQUERIDO");
const basedir = process.env.MIL_FISCAL_MARIADB_DIR;
if (!basedir) throw Error("MIL_FISCAL_MARIADB_DIR_REQUERIDO");
const bin = path.join(basedir, "bin/mariadbd.exe");
const hash = crypto.createHash("sha256").update(fs.readFileSync(bin)).digest("hex");
if (hash !== "de2c4350e36bcdff6a18b614a21701a8a827509f44f51274411bb52a2849f9e5") throw Error("MOTOR_NO_VERIFICADO");
const port = 3407;
await new Promise((resolve, reject) => { const s = net.createServer(); s.once("error", reject); s.listen(port, "127.0.0.1", () => s.close(resolve)); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mil-fact-fiscal-"));
const data = path.join(dir, "data"), ini = path.join(dir, "init.ini");
const env = { ...process.env, PATH: `${path.join(basedir, "bin")};${process.env.PATH}`, REP_DB_HOST: "127.0.0.1", REP_DB_PORT: String(port), REP_DB_USER: "root", REP_DB_PASSWORD: "", REP_ARNES_DESTRUCTIVO: "SI", REP_LAB_SIN_TLS: "SI", REP_MARIADB_CLI: path.join(basedir, "bin/mariadb.exe"), MIL_FISCAL_NEXT_LOG: path.join(dir, "next.log") };
fs.writeFileSync(ini, "[mysqld]\r\nskip-networking=ON\r\n", { flag: "wx" });
const init = cp.spawnSync(path.join(basedir, "bin/mariadb-install-db.exe"), [`--datadir=${data}`, "--skip-networking", `--config=${ini}`], { cwd: dir, env, encoding: "utf8", windowsHide: true, timeout: 120000 });
if (init.status !== 0) throw Error(`INICIALIZACION_FALLIDA: ${init.stderr}`);
const child = cp.spawn(bin, ["--no-defaults", `--basedir=${basedir}`, `--datadir=${data}`, `--pid-file=${path.join(dir, "server.pid")}`, "--bind-address=127.0.0.1", `--port=${port}`, "--innodb-buffer-pool-size=64M", "--console"], { cwd: dir, env, windowsHide: true, stdio: "ignore" });
let c, verified = false;
try {
  for (let i = 0; i < 60 && !c; i++) {
    if (child.exitCode !== null) throw Error("SERVIDOR_TERMINADO");
    try { c = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "", connectTimeout: 500 }); }
    catch { await new Promise(r => setTimeout(r, 500)); }
  }
  if (!c) throw Error("TIEMPO_ESPERA");
  const [r] = await c.query("SELECT VERSION() version, @@datadir datadir");
  if (!String(r[0].version).startsWith("11.8.9-") || path.resolve(r[0].datadir).toLowerCase() !== path.resolve(data).toLowerCase()) throw Error("IDENTIDAD_INCORRECTA");
  verified = true;
  const test = cp.spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "src/lib/facturacion/fiscal-cierre.db.test.ts", "--no-file-parallelism", "--reporter=dot"], { cwd: process.cwd(), env, encoding: "utf8", windowsHide: true, timeout: 300000 });
  process.stdout.write(test.stdout ?? ""); process.stderr.write(test.stderr ?? "");
  if (test.status !== 0) throw Error(`TESTS_FALLIDOS_${test.status}`);
  console.log(`Motor ${r[0].version}; SHA256 ${hash}`);
  const lectura = cp.spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "src/lib/facturacion/factura-autorizacion-fiscal.db.test.ts", "--no-file-parallelism", "--reporter=dot"], { cwd: process.cwd(), env: { ...env, LIQ_TEST_DB_PORT: String(port) }, encoding: "utf8", windowsHide: true, timeout: 300000 });
  process.stdout.write(lectura.stdout ?? ""); process.stderr.write(lectura.stderr ?? "");
  if (lectura.status !== 0) throw Error(`LECTURA_FISCAL_FALLIDA_${lectura.status}`);
  if (process.env.MIL_FISCAL_SUITE_HISTORICA === "SI") {
    const historica = cp.spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "src/lib/facturacion/integracion-mariadb.test.ts", "--no-file-parallelism", "--reporter=json", "--outputFile=artifacts/fiscal-fact/historica-mariadb.json"], { cwd: process.cwd(), env: { ...env, FACT_TEST_DB_PORT: String(port) }, encoding: "utf8", windowsHide: true, timeout: 300000 });
    process.stdout.write(historica.stdout ?? ""); process.stderr.write(historica.stderr ?? "");
    if (historica.status !== 0) throw Error(`HISTORICA_FALLIDA_${historica.status}`);
  }
  if (process.env.MIL_FISCAL_PLAYWRIGHT_DIR && process.env.MIL_FISCAL_CHROME) {
    const visual = cp.spawnSync(process.execPath, ["scripts/ci/mil-cont06/fact-fiscal-playwright.mjs"], { cwd: process.cwd(), env, encoding: "utf8", windowsHide: true, timeout: 360000 });
    process.stdout.write(visual.stdout ?? ""); process.stderr.write(visual.stderr ?? "");
    if (visual.status !== 0) throw Error(`RECORRIDO_FALLIDO_${visual.status}`);
  }
} finally {
  if (c && verified) { try { await c.query("SHUTDOWN"); } catch { /* cierre de conexión esperado */ } }
  c?.destroy();
  if (!verified && child.exitCode === null) child.kill();
  if (child.exitCode === null) await Promise.race([new Promise(resolve => child.once("exit", resolve)), new Promise(resolve => setTimeout(resolve, 10000))]);
  if (child.exitCode === null) { child.kill(); throw Error("CIERRE_NO_CONFIRMADO"); }
  if (path.dirname(path.resolve(dir)).toLowerCase() !== path.resolve(os.tmpdir()).toLowerCase() || !path.basename(dir).startsWith("mil-fact-fiscal-")) throw Error("RUTA_TEMPORAL_NO_SEGURA");
  fs.rmSync(dir, { recursive: true, force: false, maxRetries: 5, retryDelay: 200 });
}
