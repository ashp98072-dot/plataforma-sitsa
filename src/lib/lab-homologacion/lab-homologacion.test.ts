/* eslint-disable @typescript-eslint/no-explicit-any -- núcleo del laboratorio en JavaScript y resultados de mysql2 sin tipar */
// MIL-ACEL-HOMOLOGACION-02 — pruebas NEGATIVAS (y el camino feliz aislado) de las protecciones del laboratorio de Walter.
// Parte pura: siempre corre. Parte con base: solo con LABHOM_DB_PORT (MariaDB local DESECHABLE; nunca el 3407); crea sus propias bases y usuarios y los elimina.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import mysql from "mysql2/promise";
import * as NUCLEO from "../../../scripts/lab/homologacion/nucleo.mjs";

// El núcleo es JavaScript: se tipa como any para las pruebas.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { ESPERADO, Bloqueo, evaluarIdentidad, entornoLimpio, archivosEnvPeligrosos, hostsConcedibles, variablesNoSoportadasPresentes, esProcesoDelLaboratorio, sembrar, usuarios, detener, preflight, preparar, inicioProceso, TABLA_ORIGEN } = NUCLEO as any;
const raiz = process.cwd();
const ok = { version: "11.8.9-MariaDB", datadir: "D:\\Desarrollo\\Novalvion\\Milenium-Laboratorio\\datos-sinteticos\\", bind: "127.0.0.1", puerto: 3407 };

describe("identidad exacta del laboratorio (función pura)", () => {
  it("la identidad esperada es la autorizada y no es modificable", () => {
    expect(ESPERADO).toMatchObject({ host: "127.0.0.1", puerto: 3407, version: "11.8.9-MariaDB", db: "mil06_sintetico", usuarioApp: "mil06_app", datadir: "d:/desarrollo/novalvion/milenium-laboratorio/datos-sinteticos" });
    expect(Object.isFrozen(ESPERADO)).toBe(true);
    expect(evaluarIdentidad(ok).ok).toBe(true);
  });
  it.each([
    ["otra versión", { ...ok, version: "11.8.8-MariaDB" }], ["otra rama", { ...ok, version: "10.11.14-MariaDB" }], ["otro datadir", { ...ok, datadir: "C:\\xampp\\mysql\\data" }],
    ["dirección pública", { ...ok, bind: "0.0.0.0" }], ["otro puerto", { ...ok, puerto: 3306 }], ["datadir de producción", { ...ok, datadir: "/var/lib/mysql" }],
  ])("rechaza %s", (_n, info) => { const r = evaluarIdentidad(info); expect(r.ok).toBe(false); expect(r.fallas.length).toBeGreaterThan(0); });
});

describe("entorno y configuración", () => {
  it("el entorno de los procesos hijos es de lista blanca: no hereda sockets, credenciales, correo ni FEL", () => {
    const base = { PATH: "/bin", HOME: "/h", CONS_DB_SOCKET: "/tmp/otro.sock", CONS_DB_PORT: "3306", DB_HOST: "produccion", DB_PASSWORD: "secreto", DB_NAME: "real", SMTP_HOST: "smtp.real", SMTP_PASSWORD: "x", FEL_USUARIO: "real", FEL_CLAVE: "real", AUTH_SECRET: "real", NODE_OPTIONS: "--require evil", MIL_FISC_PASSWORD: "x", REP_DB_PORT: "3306" };
    const e = entornoLimpio({ DB_NAME: "mil06_sintetico" }, base);
    expect(e.PATH).toBe("/bin"); expect(e.DB_NAME).toBe("mil06_sintetico");
    for (const k of ["CONS_DB_SOCKET", "CONS_DB_PORT", "DB_HOST", "DB_PASSWORD", "SMTP_HOST", "SMTP_PASSWORD", "FEL_USUARIO", "FEL_CLAVE", "AUTH_SECRET", "NODE_OPTIONS", "MIL_FISC_PASSWORD", "REP_DB_PORT"]) expect(e).not.toHaveProperty(k);
  });
  it("las variables que antes redirigían el laboratorio ya no se soportan y se detectan", () => {
    expect(variablesNoSoportadasPresentes({ LAB_DB_NAME: "otra", LAB_DB_PORT: "3306", CONS_DB_SOCKET: "/tmp/x", LAB_PRUEBA_LOCAL: "SI", LAB_DB_ROOT_PASSWORD: "x", CONS_DB_NOMBRE: "mil_ci_sintetico" }).sort()).toEqual(["CONS_DB_NOMBRE", "CONS_DB_SOCKET", "LAB_DB_NAME", "LAB_DB_PORT", "LAB_DB_ROOT_PASSWORD", "LAB_PRUEBA_LOCAL"]);
    expect(variablesNoSoportadasPresentes({ PATH: "/bin" })).toEqual([]);
  });
  it("se rechazan los archivos .env (podrían traer credenciales o servicios reales)", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "labenv-")); fs.writeFileSync(path.join(d, ".env.example"), ""); expect(archivosEnvPeligrosos(d)).toEqual([]);
    fs.writeFileSync(path.join(d, ".env.local"), "X=1"); fs.writeFileSync(path.join(d, ".env"), "X=1"); expect(archivosEnvPeligrosos(d).sort()).toEqual([".env", ".env.local"]); fs.rmSync(d, { recursive: true });
  });
  it("nunca se concede a usuarios con host '%' ni a hosts remotos", () => { expect(hostsConcedibles(["%", "10.0.0.5", "192.168.1.%", "127.0.0.1", "localhost"])).toEqual(["127.0.0.1", "localhost"]); expect(hostsConcedibles(["%"])).toEqual([]); });
  it("la identidad de un proceso web exige next dev en 127.0.0.1 y el puerto del laboratorio", () => {
    expect(esProcesoDelLaboratorio("node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3171 --webpack", 3171)).toBe(true);
    for (const l of ["mariadbd --port=3407", "node node_modules/next/dist/bin/next dev --hostname 0.0.0.0 --port 3171", "node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3000", "sleep 30", ""]) expect(esProcesoDelLaboratorio(l, 3171)).toBe(false);
  });
});

describe("línea de comandos", () => {
  const cli = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, ["scripts/lab/homologacion/lab.mjs", ...args], { cwd: raiz, encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv });
  it("no admite opciones: --reiniciar ya no existe", () => { const r = cli(["sembrar", "--reiniciar"]); expect(r.status).toBe(2); });
  it("rechaza NODE_OPTIONS heredado", () => { expect(cli(["preflight"], { NODE_OPTIONS: "--max-old-space-size=1024" }).status).toBe(2); });
  it("las variables de redirección bloquean antes de cualquier escritura", () => {
    for (const v of ["LAB_DB_NAME", "LAB_DB_PORT", "CONS_DB_SOCKET", "LAB_PRUEBA_LOCAL"]) { const r = cli(["sembrar"], { [v]: "x" }); expect(r.status).toBe(1); expect(r.stdout).toMatch(/BLOQUEADO/); }
  });
  it("sin el servidor autorizado en 127.0.0.1:3407 bloquea y no escribe nada", () => { const r = cli(["sembrar"]); expect(r.status).toBe(1); expect(r.stdout).toMatch(/BLOQUEADO|No se pudo conectar/); });
  it("detener verifica el proceso: un PID ajeno (reutilizado) NO se detiene", async () => {
    const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "labpid-")); const ajeno = spawn("sleep", ["30"], { stdio: "ignore" });
    fs.writeFileSync(path.join(carpeta, "next.pid"), JSON.stringify({ pid: ajeno.pid, puerto: 3171, raiz, inicio: Date.now() }));
    expect(detener(carpeta, { log: () => null })).toBe(false); expect(() => process.kill(ajeno.pid!, 0)).not.toThrow(); ajeno.kill(); fs.rmSync(carpeta, { recursive: true });
  });
});

describe("HOMOLOGACION-02B — archivos .env, identidad del proceso web", () => {
  it("sembrar y preparar se niegan ANTES de cualquier operación si hay .env (el arnés no se invoca)", async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "labenv2-")); fs.writeFileSync(path.join(d, ".env.production.local"), "FEL_CLAVE=real");
    let llamado = false;
    await expect(sembrar({ ...ESPERADO }, d, d, { ejecutarArnes: async () => { llamado = true; } })).rejects.toThrow(/archivos de entorno \(\.env\.production\.local\)/);
    await expect(preparar({ ...ESPERADO }, d)).rejects.toThrow(/archivos de entorno/);
    expect(llamado).toBe(false); fs.rmSync(d, { recursive: true });
  });
  it("la comprobación estricta exige la ruta de Next de ESTA copia", () => {
    const l = "node /otra/copia/node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3171 --webpack";
    expect(esProcesoDelLaboratorio(l, 3171)).toBe(true);
    expect(esProcesoDelLaboratorio(l, 3171, "/esta/copia/node_modules/next/dist/bin/next")).toBe(false);
    expect(esProcesoDelLaboratorio(l, 3171, "/otra/copia/node_modules/next/dist/bin/next")).toBe(true);
  });
});

describe.skipIf(process.platform === "win32")("detener: rechaza procesos ajenos aunque sean «next dev» en el mismo puerto", () => {
  const vivos: ReturnType<typeof spawn>[] = []; const carpetas: string[] = [];
  const libre = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));
  const lanzar = async (escucha: boolean) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "labdecoy-")); carpetas.push(d); const ruta = path.join(d, "node_modules", "next", "dist", "bin", "next"); fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, "const i=process.argv.indexOf('--port');const p=Number(process.argv[i+1]);if(!process.argv.includes('--sin-escucha'))require('net').createServer().listen(p,'127.0.0.1');setInterval(()=>{},1000);");
    const puerto = await libre(); const h = spawn(process.execPath, [ruta, "dev", "--hostname", "127.0.0.1", "--port", String(puerto), ...(escucha ? [] : ["--sin-escucha"])], { stdio: "ignore" }); vivos.push(h);
    for (let i = 0; i < 30; i++) { await esperar(150); if (!escucha || spawnSync("sh", ["-c", `grep -q ":${puerto.toString(16).toUpperCase().padStart(4, "0")} " /proc/net/tcp`]).status === 0) break; }
    await esperar(200); return { d, puerto, pid: h.pid as number };
  };
  const registro = (campos: Record<string, unknown>) => { const c = fs.mkdtempSync(path.join(os.tmpdir(), "labpid2-")); carpetas.push(c); fs.writeFileSync(path.join(c, "next.pid"), JSON.stringify(campos)); return c; };
  const vivo = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  afterAll(() => { for (const h of vivos) { try { h.kill("SIGKILL"); } catch { /* */ } } for (const c of carpetas) fs.rmSync(c, { recursive: true, force: true }); });

  it("con ruta, PID, hora de inicio y puerto correctos SÍ lo detiene (control positivo)", async () => {
    const x = await lanzar(true); const c = registro({ pid: x.pid, puerto: x.puerto, raiz: x.d, inicio: Date.now(), inicioProceso: inicioProceso(x.pid) });
    expect(detener(c, { log: () => null })).toBe(true); await esperar(300); expect(vivo(x.pid)).toBe(false);
  });
  it("otra ruta de instalación: NO lo detiene", async () => {
    const x = await lanzar(true); const c = registro({ pid: x.pid, puerto: x.puerto, raiz: raiz, inicio: Date.now(), inicioProceso: inicioProceso(x.pid) });
    expect(detener(c, { log: () => null })).toBe(false); expect(vivo(x.pid)).toBe(true);
  });
  it("hora real de inicio distinta (PID reutilizado): NO lo detiene", async () => {
    const x = await lanzar(true); const c = registro({ pid: x.pid, puerto: x.puerto, raiz: x.d, inicio: Date.now(), inicioProceso: (inicioProceso(x.pid) ?? 0) - 3600000 });
    expect(detener(c, { log: () => null })).toBe(false); expect(vivo(x.pid)).toBe(true);
  });
  it("registro sin hora de inicio: NO lo detiene", async () => {
    const x = await lanzar(true); const c = registro({ pid: x.pid, puerto: x.puerto, raiz: x.d, inicio: Date.now() });
    expect(detener(c, { log: () => null })).toBe(false); expect(vivo(x.pid)).toBe(true);
  });
  it("puerto registrado distinto del real: NO lo detiene", async () => {
    const x = await lanzar(true); const c = registro({ pid: x.pid, puerto: x.puerto + 1, raiz: x.d, inicio: Date.now(), inicioProceso: inicioProceso(x.pid) });
    expect(detener(c, { log: () => null })).toBe(false); expect(vivo(x.pid)).toBe(true);
  });
  it("proceso que no escucha en el puerto registrado: NO lo detiene", async () => {
    const x = await lanzar(false); const c = registro({ pid: x.pid, puerto: x.puerto, raiz: x.d, inicio: Date.now(), inicioProceso: inicioProceso(x.pid) });
    expect(detener(c, { log: () => null })).toBe(false); expect(vivo(x.pid)).toBe(true);
  });
});

const PUERTO = Number(process.env.LABHOM_DB_PORT ?? 0);
describe.skipIf(!PUERTO)("operaciones contra un MariaDB LOCAL desechable (identidad de prueba; nunca el laboratorio real)", () => {
  let root: mysql.Connection; const sufijo = Math.random().toString(16).slice(2, 8); const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "labdb-"));
  let datadir = "";
  const cfgDe = (db: string, usuarioApp: string, extra: Record<string, unknown> = {}) => ({ ...ESPERADO, puerto: PUERTO, version: "10.11", datadir, db, usuarioApp, ...extra });
  const bases: string[] = [], usuariosDb: string[] = [];
  const sembrador = (opts: { alIniciar?: (c: mysql.Connection) => Promise<void> } = {}) => async ({ nombreArchivo }: { nombreArchivo: string }) => {
    const t = `mil04_lab_${(sufijo + "0".repeat(32)).slice(0, 32)}`; bases.push(t); await root.query(`DROP DATABASE IF EXISTS \`${t}\``); await root.query(`CREATE DATABASE \`${t}\``);
    const c = await mysql.createConnection({ host: "127.0.0.1", port: PUERTO, user: "root", database: t, multipleStatements: true });
    await c.query("CREATE TABLE usuarios (id INT PRIMARY KEY, username VARCHAR(80), password_hash VARCHAR(128), salt VARCHAR(64), nombre VARCHAR(100), rol_global VARCHAR(40) DEFAULT 'Contabilidad', acceso_todas_empresas TINYINT DEFAULT 0, activo TINYINT DEFAULT 1)");
    await c.query("CREATE TABLE usuario_modulo (id INT AUTO_INCREMENT PRIMARY KEY, usuario_id INT, empresa_id INT NULL, modulo VARCHAR(80), puede_ver TINYINT, puede_crear TINYINT, puede_editar TINYINT, puede_eliminar TINYINT)");
    await c.query("CREATE TABLE usuario_empresa (empresa_id INT, usuario_id INT, PRIMARY KEY (empresa_id, usuario_id))"); await c.query("CREATE TABLE empresas (id INT PRIMARY KEY, modulos_json TEXT)"); await c.query("INSERT INTO empresas VALUES (1,'[]'),(2,'[]')");
    await c.query("CREATE TABLE cont_asientos (id INT PRIMARY KEY)"); await c.query("INSERT INTO cont_asientos VALUES (1),(2)"); await c.query("CREATE TABLE cont_entidades (id INT, empresa_id INT, codigo VARCHAR(20), nombre VARCHAR(100))"); await c.query("INSERT INTO cont_entidades VALUES (10,1,'A','Entidad A')");
    await c.query("INSERT INTO usuarios (id,username,password_hash,salt,nombre) VALUES (91,'u91','x','x','Contador A'),(92,'u92','x','x','Autorizador A'),(93,'u93','x','x','Sin B1'),(94,'u94','x','x','Aprobador'),(98,'u98','x','x','Contador B')");
    await opts.alIniciar?.(c); await c.end(); fs.writeFileSync(nombreArchivo, t);
  };
  beforeAll(async () => { root = await mysql.createConnection({ host: "127.0.0.1", port: PUERTO, user: "root", multipleStatements: true }); datadir = String(((await root.query("SELECT @@datadir d") as any)[0][0].d)).replace(/\/+$/, "").toLowerCase(); });
  afterAll(async () => { for (const b of bases) await root.query(`DROP DATABASE IF EXISTS \`${b}\``); for (const u of usuariosDb) await root.query(`DROP USER IF EXISTS ${u}`); await root.end(); fs.rmSync(carpeta, { recursive: true, force: true }); });
  const nuevaBase = async (n: string, tablas = false) => { const db = `lab_hom_${n}_${sufijo}`; bases.push(db); await root.query(`CREATE DATABASE \`${db}\``); if (tablas) await root.query(`CREATE TABLE \`${db}\`.dato (id INT)`); return db; };
  const usuarioApp = async (n: string, host: string) => { const u = `lh_${n}_${sufijo}`; await root.query(`CREATE USER '${u}'@'${host}'`); usuariosDb.push(`'${u}'@'${host}'`); return u; };
  const sinEscritura = async (db: string, minimo = 0) => expect(Number((await root.query("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?", [db]) as any)[0][0].n)).toBe(minimo);

  it("identidad distinta de la exigida: no siembra, no invoca el arnés y no escribe", async () => {
    const db = await nuevaBase("ident"); let llamado = false;
    await expect(sembrar(cfgDe(db, "x", { version: "11.8.9-MariaDB" }), raiz, carpeta, { ejecutarArnes: async () => { llamado = true; } })).rejects.toThrow(/NO es el laboratorio sintético autorizado/);
    expect(llamado).toBe(false); await sinEscritura(db);
  });
  it("base alternativa inexistente: se rechaza (no se crea)", async () => {
    await expect(sembrar(cfgDe(`lab_hom_noexiste_${sufijo}`, "x"), raiz, carpeta, { ejecutarArnes: async () => { throw new Error("no debe llamarse"); } })).rejects.toThrow(/no existe/);
    expect((await root.query("SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?", [`lab_hom_noexiste_${sufijo}`]) as any)[0][0].n).toBe(0);
  });
  it("base poblada: NO se recrea ni se borra (se pide una instrucción específica)", async () => {
    const db = await nuevaBase("poblada", true);
    await expect(sembrar(cfgDe(db, "x"), raiz, carpeta, { ejecutarArnes: async () => { throw new Error("no debe llamarse"); } })).rejects.toThrow(/NO se recrea ni se borra/);
    await sinEscritura(db, 1);
  });
  it("si la base deja de estar vacía durante el arnés, la restauración se rechaza y no se borra nada", async () => {
    const db = await nuevaBase("carrera"); const u = await usuarioApp("carrera", "127.0.0.1");
    await expect(sembrar(cfgDe(db, u), raiz, carpeta, { ejecutarArnes: sembrador({ alIniciar: async () => { await root.query(`CREATE TABLE \`${db}\`.intruso (id INT)`); } }) })).rejects.toThrow(/dejó de estar vacía/);
    await sinEscritura(db, 1);
  });
  it("usuario de la aplicación con host '%': no se concede y la siembra queda sin concesión", async () => {
    const db = await nuevaBase("comodin"); const u = await usuarioApp("comodin", "%");
    await expect(sembrar(cfgDe(db, u), raiz, carpeta, { ejecutarArnes: sembrador() })).rejects.toThrow(/no existe para un host local/);
    const [g] = await root.query(`SHOW GRANTS FOR '${u}'@'%'`) as any; expect(JSON.stringify(g)).not.toContain(db);
  });
  it("camino feliz aislado: siembra, marca el origen y concede solo al host local; luego crea usuarios sin exponer la contraseña", async () => {
    const db = await nuevaBase("feliz"); const u = await usuarioApp("feliz", "127.0.0.1"); const logs: string[] = [];
    await sembrar(cfgDe(db, u), raiz, carpeta, { ejecutarArnes: sembrador(), log: (m: string) => logs.push(m) });
    expect(Number((await root.query(`SELECT COUNT(*) n FROM \`${db}\`.${TABLA_ORIGEN}`) as any)[0][0].n)).toBe(1);
    const [g] = await root.query(`SHOW GRANTS FOR '${u}'@'127.0.0.1'`) as any; expect(JSON.stringify(g).replaceAll("\\\\", "")).toContain(db); expect(JSON.stringify(g)).toContain("lab\\\\_hom\\\\_feliz"); expect(JSON.stringify(g)).not.toMatch(/ALL PRIVILEGES ON/);
    const r = await usuarios(cfgDe(db, u), carpeta, { password: "Clave-Sintetica-Prueba-1!", log: (m: string) => logs.push(m) });
    expect(JSON.stringify([r, logs])).not.toContain("Clave-Sintetica-Prueba-1!");
    expect(fs.readFileSync(path.join(carpeta, "usuarios.txt"), "utf8")).toContain("Clave-Sintetica-Prueba-1!");
    const [us] = await root.query(`SELECT id, password_hash h FROM \`${db}\`.usuarios WHERE id IN (91,7090) ORDER BY id`) as any; expect(us[0].h).toHaveLength(128); expect(us[1].id).toBe(7090);
    await expect(usuarios(cfgDe(db, u), carpeta)).rejects.toThrow(/ya fueron preparados/);
  });
  it("sin marca de origen no se crea ni se modifica ningún usuario", async () => {
    const db = await nuevaBase("sinmarca"); await root.query(`CREATE TABLE \`${db}\`.usuarios (id INT, username VARCHAR(80), password_hash VARCHAR(128), salt VARCHAR(64))`); await root.query(`INSERT INTO \`${db}\`.usuarios VALUES (91,'u91','x','x')`);
    await expect(usuarios(cfgDe(db, "x"), carpeta)).rejects.toThrow(/marca de origen/);
    expect((await root.query(`SELECT password_hash h FROM \`${db}\`.usuarios`) as any)[0][0].h).toBe("x");
  });
  it("un usuario preexistente sin procedencia acreditada impide el paso y no se modifica ninguno", async () => {
    const db = await nuevaBase("ajeno"); const u = await usuarioApp("ajeno", "127.0.0.1");
    await sembrar(cfgDe(db, u), raiz, carpeta, { ejecutarArnes: sembrador() });
    await root.query(`UPDATE \`${db}\`.usuarios SET password_hash='hash-real-de-alguien' WHERE id=94`);
    await expect(usuarios(cfgDe(db, u), carpeta)).rejects.toThrow(/procedencia sintética/);
    const [h] = await root.query(`SELECT id, password_hash h FROM \`${db}\`.usuarios ORDER BY id`) as any; expect(h.filter((x: any) => x.h !== "x").map((x: any) => x.id)).toEqual([94]);
  });
  it("preflight informa las fallas sin escribir", async () => {
    const r = await preflight(cfgDe(`lab_hom_pf_${sufijo}`, "no_existe", { version: "11.8.9-MariaDB" }), raiz, () => null); expect(r.fallas.length).toBeGreaterThan(0);
  });

  it("preparar: con identidad distinta no crea la base ni el usuario", async () => {
    const db = `lab_hom_prep_${sufijo}`; bases.push(db); const u = `lh_prep_${sufijo}`; usuariosDb.push(`'${u}'@'127.0.0.1'`);
    await expect(preparar(cfgDe(db, u, { version: "11.8.9-MariaDB" }), raiz, { log: () => null })).rejects.toThrow(/NO es el laboratorio sintético autorizado/);
    expect((await root.query("SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?", [db]) as any)[0][0].n).toBe(0);
    expect((await root.query("SELECT COUNT(*) n FROM mysql.global_priv WHERE User=?", [u]) as any)[0][0].n).toBe(0);
  });
  it("preparar: crea base y usuario ausentes, y NO toca los existentes (contraseña ni permisos)", async () => {
    const db = `lab_hom_prep2_${sufijo}`; bases.push(db); const u = `lh_prep2_${sufijo}`; usuariosDb.push(`'${u}'@'127.0.0.1'`);
    await preparar(cfgDe(db, u), raiz, { log: () => null });
    expect((await root.query("SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?", [db]) as any)[0][0].n).toBe(1);
    const [[a]] = await root.query("SELECT CAST(Priv AS CHAR) p FROM mysql.global_priv WHERE User=? AND Host='127.0.0.1'", [u]) as any;
    const uEx = await usuarioApp("prep3", "127.0.0.1"); await root.query(`ALTER USER '${uEx}'@'127.0.0.1' IDENTIFIED BY 'clave-existente'`);
    const [[antes]] = await root.query("SELECT CAST(Priv AS CHAR) p FROM mysql.global_priv WHERE User=?", [uEx]) as any;
    await preparar(cfgDe(db, uEx), raiz, { log: () => null }); const [[despues]] = await root.query("SELECT CAST(Priv AS CHAR) p FROM mysql.global_priv WHERE User=?", [uEx]) as any;
    expect(despues.p).toBe(antes.p); expect(a.p).toBeTruthy();
  });
  const concedeYSiembra = async (n: string, grants: string[], esperado: RegExp, host = "127.0.0.1") => {
    const db = await nuevaBase(n); const u = await usuarioApp(n, host); let llamado = false;
    for (const g of grants) await root.query(g.replaceAll("{db}", db).replaceAll("{u}", `'${u}'@'${host}'`));
    await expect(sembrar(cfgDe(db, u), raiz, carpeta, { ejecutarArnes: async () => { llamado = true; } })).rejects.toThrow(esperado);
    expect(llamado).toBe(false); await sinEscritura(db);
  };
  it("permisos existentes: ALL PRIVILEGES globales → bloquea antes de escribir", () => concedeYSiembra("gall", ["GRANT ALL PRIVILEGES ON *.* TO {u}"], /permisos GLOBALES/));
  it("permisos existentes: sobre otra base → bloquea", async () => { const otra = await nuevaBase("otra"); await concedeYSiembra("gotra", [`GRANT SELECT ON \`${otra}\`.* TO {u}`], /fuera del ámbito sintético/); });
  it("permisos existentes: comodín sin escapar (cubriría bases hermanas) → bloquea", () => concedeYSiembra("gpat", ["GRANT SELECT ON `{db}`.* TO {u}"], /fuera del ámbito sintético/));
  it("permisos existentes: privilegio no autorizado (FILE/PROCESS) o GRANT OPTION → bloquea", async () => {
    await concedeYSiembra("gfile", ["GRANT FILE ON *.* TO {u}"], /permisos GLOBALES/);
    await concedeYSiembra("gopt", ["GRANT SELECT ON `lab\\_hom\\_gopt\\_" + sufijo + "`.* TO {u} WITH GRANT OPTION"], /GRANT OPTION/);
  });
  it("permisos existentes: la misma cuenta con permisos desde host '%' → bloquea", async () => {
    const db = await nuevaBase("gpct"); const u = await usuarioApp("gpct", "127.0.0.1"); await root.query(`CREATE USER '${u}'@'%'`); usuariosDb.push(`'${u}'@'%'`); await root.query(`GRANT SELECT ON *.* TO '${u}'@'%'`);
    await expect(sembrar(cfgDe(db, u), raiz, carpeta, { ejecutarArnes: async () => { throw new Error("no debe llamarse"); } })).rejects.toThrow(/host no local|GLOBALES/); await sinEscritura(db);
  });
  it("conexión efectiva: tras sembrar la cuenta ve SOLO la base prevista (no una hermana por comodín) y se rechaza un permiso añadido después", async () => {
    const db = await nuevaBase("efec"); const hermana = db.replace("_", "X"); bases.push(hermana); await root.query(`CREATE DATABASE \`${hermana}\``); const u = await usuarioApp("efec", "127.0.0.1");
    await sembrar(cfgDe(db, u), raiz, carpeta, { ejecutarArnes: sembrador() });
    const a = await mysql.createConnection({ host: "127.0.0.1", port: PUERTO, user: u }); const [dbs] = await a.query("SHOW DATABASES") as any; await a.end();
    expect(dbs.map((d: any) => d.Database).filter((d: string) => d !== "information_schema")).toEqual([db]);
    await root.query(`GRANT SELECT ON \`${hermana}\`.* TO '${u}'@'127.0.0.1'`);
    await expect(usuarios(cfgDe(db, u), carpeta)).rejects.toThrow(/fuera del ámbito sintético/);
    expect((await root.query(`SELECT COUNT(*) n FROM \`${db}\`.usuarios WHERE password_hash<>'x'`) as any)[0][0].n).toBe(0);
  });
  it("Bloqueo es distinguible", () => { expect(new Bloqueo("x").bloqueo).toBe(true); });
});
