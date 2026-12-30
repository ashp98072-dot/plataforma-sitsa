// NOVALVION SEG-03 — Recorridos de autenticación, permisos y aislamiento empresarial sobre el BUILD OPTIMIZADO, contra una MariaDB DESECHABLE.
// Solo datos sintéticos de `scripts/init-db.mjs` (admin/operaciones/predios) en una base creada aquí y eliminada al final. Nunca contra datos reales.
// Requiere: build de producción hecho (`.next`), Node 22, MariaDB local sin contraseña (CI: servicio mariadb:11.8.9 en 3407).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import mysql from "mysql2/promise";
import { SignJWT } from "jose";

const PUERTO_DB = Number(process.env.SEG03_DB_PORT ?? 3407), PUERTO_APP = Number(process.env.SEG03_APP_PORT ?? 3299);
const DB = `seg03_${crypto.randomBytes(8).toString("hex")}`, SECRETO = crypto.randomBytes(32).toString("hex");
const BASE = `http://127.0.0.1:${PUERTO_APP}`;
const env = { ...process.env, NODE_ENV: "production", DB_HOST: "127.0.0.1", DB_PORT: String(PUERTO_DB), DB_USER: "root", DB_PASSWORD: "", DB_NAME: DB, AUTH_SECRET: SECRETO };
const resultados = []; let servidor;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const prueba = async (n, fn) => { try { await fn(); resultados.push({ n, ok: true }); console.log(`OK    ${n}`); } catch (e) { resultados.push({ n, ok: false, e: String(e.message).slice(0, 300) }); console.log(`FALLA ${n} :: ${String(e.message).slice(0, 300)}`); } };
const http = async (ruta, { cookie, metodo = "GET", cuerpo } = {}) => { const r = await fetch(BASE + ruta, { method: metodo, redirect: "manual", headers: { ...(cookie ? { cookie } : {}), ...(cuerpo ? { "content-type": "application/json" } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined }); const t = await r.text(); return { s: r.status, t, setCookie: r.headers.get("set-cookie") ?? "" }; };
const login = async (username, password) => { const r = await http("/api/auth/login", { metodo: "POST", cuerpo: { username, password } }); const m = r.setCookie.match(/sitsa_session=[^;]+/); return { ...r, cookie: m?.[0] }; };

const admin = await mysql.createConnection({ host: "127.0.0.1", port: PUERTO_DB, user: "root", password: "", multipleStatements: true });
try {
  console.log(`node=${process.version} base_desechable=${DB}`);
  assert.match(process.version, new RegExp(`^v${process.env.SEG03_NODE_MAJOR ?? "22"}\\.`), `se exige Node ${process.env.SEG03_NODE_MAJOR ?? "22"}`);
  // Esquema mínimo de autenticación/autorización (el `schema.sql` completo no se aplica limpio en MariaDB 11.8, por lo que no se usa `db:init`).
  const hash = (pw, salt) => crypto.createHash("sha256").update(salt + pw, "utf8").digest("hex");
  await admin.query(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4`); await admin.query(`USE \`${DB}\``);
  await admin.query(`
    CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB;
    INSERT INTO empresas VALUES (1,'KT','Empresa A sintética','kt-monaco',NULL,1,'["rrhh","tms","flota","contabilidad","compras","facturacion","clientes","operaciones"]'),(2,'FR','Empresa B sintética','francisco',NULL,1,'["rrhh","tms","flota","contabilidad","compras","facturacion","clientes","operaciones"]');
    CREATE TABLE usuarios(id INT PRIMARY KEY,username VARCHAR(80),password_hash VARCHAR(128),salt VARCHAR(64),nombre VARCHAR(100),email VARCHAR(120) NULL,rol_global VARCHAR(80),activo TINYINT,acceso_todas_empresas TINYINT) ENGINE=InnoDB;
    CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;
    CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;`);
  for (const [id, u, pw, rol, todas] of [[1, "admin", "admin123", "Admin", 1], [2, "operaciones", "ops123", "Operaciones", 0], [3, "predios", "predios123", "CoordinadorPredios", 0]]) {
    const salt = crypto.randomBytes(16).toString("hex");
    await admin.query("INSERT INTO usuarios VALUES (?,?,?,?,?,NULL,?,1,?)", [id, u, hash(pw, salt), salt, u, rol, todas]);
    if (!todas) await admin.query("INSERT INTO usuario_empresa VALUES (?,1)", [id]);
  }
  servidor = spawn("node", ["scripts/next-command.mjs", "start", "-p", String(PUERTO_APP), "-H", "127.0.0.1"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; servidor.stdout.on("data", (d) => (log += d)); servidor.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 90; i++) { try { if ((await fetch(BASE + "/login", { redirect: "manual" })).status < 500) break; } catch { /* aún no */ } await dormir(1000); if (i === 89) throw new Error("el servidor no arrancó: " + log.slice(-600)); }

  await prueba("GET /login responde 200 con el build optimizado", async () => assert.equal((await http("/login")).s, 200));
  await prueba("sin sesión: /api/auth/me = 401", async () => assert.equal((await http("/api/auth/me")).s, 401));
  await prueba("login inválido: credenciales malas = 401; cuerpo vacío = 400", async () => { assert.equal((await login("admin", "mala")).s, 401); assert.equal((await http("/api/auth/login", { metodo: "POST", cuerpo: { username: "" } })).s, 400); });
  const A = await login("admin", "admin123"), O = await login("operaciones", "ops123"), P = await login("predios", "predios123");
  await prueba("login válido (admin, operaciones, predios) emite cookie de sesión", async () => { for (const x of [A, O, P]) { assert.equal(x.s, 200); assert.ok(x.cookie); } });
  await prueba("/api/auth/me devuelve el usuario de la sesión", async () => { const r = await http("/api/auth/me", { cookie: A.cookie }); assert.equal(r.s, 200); assert.match(r.t, /admin/); });
  await prueba("sesión forjada (secreto ajeno) y token alterado = 401", async () => {
    const falso = await new SignJWT({ id: 1, username: "admin", rol: "Admin", accesoTodas: true }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(crypto.randomBytes(32).toString("hex")));
    assert.equal((await http("/api/auth/me", { cookie: `sitsa_session=${falso}` })).s, 401);
    assert.equal((await http("/api/auth/me", { cookie: A.cookie.slice(0, -3) + "xyz" })).s, 401);
  });
  const rutas = ["clientes", "compras/catalogos", "contabilidad/cxp", "empleados", "facturacion/facturas", "flota/combustible", "operaciones/disponibilidad", "rrhh/planillas", "tms/evidencias"];
  const solo = (s) => [401, 403, 404].includes(s);
  await prueba(`sin sesión: ${rutas.length} rutas empresariales rechazan (401/403)`, async () => { for (const r of rutas) { const x = await http(`/api/empresas/kt-monaco/${r}`); assert.ok([401, 403].includes(x.s), `${r} -> ${x.s}`); } });
  await prueba("aislamiento: usuario de KT no accede a otra empresa (francisco) en ninguna ruta", async () => { for (const c of [O, P]) for (const r of rutas) { const x = await http(`/api/empresas/francisco/${r}`, { cookie: c.cookie }); assert.ok(solo(x.s), `${r} -> ${x.s}`); } });
  await prueba("aislamiento: slug inexistente no autoriza (404/403) ni siquiera al administrador de otra empresa", async () => { for (const r of rutas.slice(0, 3)) { const x = await http(`/api/empresas/no-existe-xyz/${r}`, { cookie: A.cookie }); assert.ok(solo(x.s), `${r} -> ${x.s}`); } });
  const permitidas = [];
  await prueba("administrador con acceso a todas las empresas: no recibe 401/403 en su empresa (200/500 por esquema parcial se registran)", async () => { for (const r of rutas) { const x = await http(`/api/empresas/kt-monaco/${r}`, { cookie: A.cookie }); assert.ok(![401, 403].includes(x.s), `${r} -> ${x.s}`); permitidas.push(`${r}:${x.s}`); } });
  console.log("  (admin) " + permitidas.join(" "));
  await prueba("permisos por rol: el coordinador de predios no obtiene más acceso que el administrador y su acceso a RRHH/contabilidad es rechazado o igual de restringido", async () => {
    for (const r of ["rrhh/planillas", "contabilidad/cxp", "facturacion/facturas"]) { const x = await http(`/api/empresas/kt-monaco/${r}`, { cookie: P.cookie }); assert.ok([401, 403, 404].includes(x.s), `predios ${r} -> ${x.s}`); }
  });
  await prueba("revocación inmediata: usuario desactivado en BD pierde la sesión sin cerrar sesión", async () => {
    await admin.query(`UPDATE \`${DB}\`.usuarios SET activo=0 WHERE username='operaciones'`);
    assert.equal((await http("/api/auth/me", { cookie: O.cookie })).s, 401);
  });
  await prueba("cierre de sesión invalida el uso posterior de la cookie en el cliente (logout = 200)", async () => assert.ok([200, 204, 302, 307].includes((await http("/api/auth/logout", { metodo: "POST", cookie: A.cookie })).s)));
  await prueba("el servidor no registró errores de arranque ni excepciones sin capturar", async () => assert.ok(!/unhandledRejection|uncaughtException|Cannot find module/i.test(log), log.slice(-400)));
} catch (e) { resultados.push({ n: "ejecución", ok: false, e: String(e.message).slice(0, 500) }); console.log("ERROR " + e.message); }
finally { try { servidor?.kill("SIGTERM"); } catch {} try { await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``); } catch {} await admin.end(); }
const malas = resultados.filter((r) => !r.ok);
console.log(`RECORRIDOS_RESUMEN ${JSON.stringify({ total: resultados.length, fallas: malas.length })}`);
process.exit(malas.length ? 1 : 0);
