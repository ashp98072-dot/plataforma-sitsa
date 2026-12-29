// NOVALVION — Cargador sintético de homologación contra MariaDB REAL (instancia nueva y aislada, esquema consolidado completo, base «sellada» simulada con la misma marca).
// Solo con HOM_CARGA_E2E=SI y HOM_CARGA_PUERTO=<puerto de una instancia VACÍA>. Nunca toca una base existente: exige que `hom_sintetico` no exista.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";
import { instalarConsolidado } from "../../../scripts/ci/integracion/instalador-consolidado.mjs";
import { huellaEsquema } from "../../../scripts/hostinger/huella-esquema.mjs";
import { esperarLatido, clasificarLatido, codigoSalida, sembrar, cfgDeEntorno, leerLatido, evaluarIdentidad, Bloqueo } from "../../../scripts/hostinger/sembrar-homologacion.mjs";
import { verifyPassword } from "@/lib/password";

const activo = process.env.HOM_CARGA_E2E === "SI" && Boolean(process.env.HOM_CARGA_PUERTO);
const PUERTO = Number(process.env.HOM_CARGA_PUERTO);
const d = activo ? describe : describe.skip;

d("cargador de datos sintéticos de homologación (MariaDB real)", () => {
  let adminHash = "", adminSal = ""; let root: mysql.Connection, dirSecretos: string, token: string, claves: { publica: string; privada: string };
  const logs: string[] = [];
  const log = (m: string) => { logs.push(m); };
  const cfg = () => ({ ...cfgDeEntorno({ HOM_DB_PORT: String(PUERTO), HOM_SECRETOS: dirSecretos } as unknown as NodeJS.ProcessEnv), versionEsperada: "10.11" });
  const huella = async () => huellaEsquema(async (q: string, p?: unknown[]) => (await root.query(q, p ?? []))[0], "hom_sintetico");
  const cuentas = async () => Number((await root.query("SELECT COUNT(*) n FROM hom_sintetico.empresas"))[0] as never as number) ;

  beforeAll(async () => {
    root = await mysql.createConnection({ host: "127.0.0.1", port: PUERTO, user: "root", password: "", multipleStatements: true });
    const [[ex]] = (await root.query("SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('hom_sintetico','hom_control')")) as unknown as [[{ n: number }]];
    if (Number(ex.n) !== 0) throw new Error("la instancia de prueba debe estar vacía (no existe hom_sintetico/hom_control)");
    await root.query("CREATE DATABASE hom_sintetico CHARACTER SET utf8mb4; CREATE DATABASE hom_control CHARACTER SET utf8mb4");
    const clave = crypto.randomBytes(18).toString("base64url");
    await root.query("CREATE USER 'hom_app'@'127.0.0.1' IDENTIFIED BY ?", [clave]);
    process.env.HOM_INSTALADOR = "si"; process.env.HOM_ADMIN_USER = "root"; process.env.HOM_ADMIN_PASSWORD = "";
    await root.query("GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, INDEX, REFERENCES, TRIGGER, EXECUTE, CREATE ROUTINE, ALTER ROUTINE, LOCK TABLES, CREATE TEMPORARY TABLES ON `hom\\_sintetico`.* TO 'hom_app'@'127.0.0.1'");
    const inf = await instalarConsolidado({ conf: { host: "127.0.0.1", port: PUERTO }, db: "hom_sintetico", crearBase: false, conservar: true, verificar: false, repetir: false, exigir1189: false });
    expect((inf as unknown as { resumen: { falla: number } }).resumen.falla).toBe(0);
    // «Sellado» y «endurecido» como en el perfil real: marca sintética, hom_app solo SELECT en hom_control y sin DROP/TRIGGER/rutinas
    token = crypto.randomBytes(32).toString("hex");
    await root.query("CREATE TABLE hom_control.hom_perfil_origen (id TINYINT PRIMARY KEY, perfil VARCHAR(40) NOT NULL, token_sha256 CHAR(64) NOT NULL, artefacto_sha256 CHAR(64) NOT NULL, sintetico TINYINT NOT NULL, version_servidor VARCHAR(80) NOT NULL, puerto INT NOT NULL, datadir VARCHAR(255) NOT NULL, hostname VARCHAR(128) NOT NULL, huella_esquema CHAR(64) NOT NULL, tablas INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB");
    const h = await huella();
    await root.query("INSERT INTO hom_control.hom_perfil_origen (id, perfil, token_sha256, artefacto_sha256, sintetico, version_servidor, puerto, datadir, hostname, huella_esquema, tablas) VALUES (1,'homologacion-servidor',?,?,1,?,?,?,?,?,?)", [crypto.createHash("sha256").update(token).digest("hex"), "a".repeat(64), "10.11.14-MariaDB", PUERTO, "/tmp/mdb3/", "h", h.huella, h.tablas]);
    await root.query("GRANT SELECT ON `hom\\_control`.* TO 'hom_app'@'127.0.0.1'");
    await root.query("REVOKE DROP, TRIGGER, CREATE ROUTINE, ALTER ROUTINE ON `hom\\_sintetico`.* FROM 'hom_app'@'127.0.0.1'");
    // Como el procedimiento real: instalación → sellado → endurecimiento → «usuarios» (crea admin_hom id 7090 con contraseña propia) → ensayo → carga
    adminHash = crypto.randomBytes(64).toString("hex"); adminSal = crypto.randomBytes(32).toString("hex");
    await root.query("INSERT INTO hom_sintetico.usuarios (id, username, nombre, password_hash, salt, rol_global, acceso_todas_empresas) VALUES (7090,'admin_hom','Administrador de homologación (sintético)',?,?,'Admin',1)", [adminHash, adminSal]);
    claves = (() => { const k = crypto.generateKeyPairSync("ed25519"); return { publica: k.publicKey.export({ type: "spki", format: "der" }).toString("base64"), privada: k.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64") }; })();
    dirSecretos = fs.mkdtempSync(path.join(os.tmpdir(), "hom-sec-"));
    fs.writeFileSync(path.join(dirSecretos, "hom-secretos.env"), `DB_HOST=127.0.0.1\nDB_PORT=${PUERTO}\nDB_USER=hom_app\nDB_PASSWORD=${clave}\nDB_NAME=hom_sintetico\nHOM_VERIF_CLAVE_PUBLICA=${claves.publica}\nHOM_TOKEN=${token}\n`, { mode: 0o600 });
  }, 280000);
  afterAll(async () => { await root?.end(); if (dirSecretos) fs.rmSync(dirSecretos, { recursive: true, force: true }); });

  it("la base de partida está sellada y vacía de datos empresariales (empresas = 0)", async () => {
    expect(Number(((await root.query("SELECT COUNT(*) n FROM hom_sintetico.empresas"))[0] as { n: number }[])[0].n)).toBe(0); void cuentas;
  });

  it("validaciones negativas: servidor/puerto/versión/token/datos previos ⇒ BLOQUEO y no se escribe nada", async () => {
    const antes = await huella();
    await expect(sembrar({ ...cfg(), versionEsperada: "11.8.9-MariaDB" }, { log, esperarLatidoNuevo: false })).rejects.toThrow(/NO es el de homologación/);
    await expect(sembrar({ ...cfg(), puerto: PUERTO + 1 }, { log, esperarLatidoNuevo: false })).rejects.toThrow();            // conexión a otro puerto: ni siquiera conecta
    await expect(sembrar({ ...cfg(), datadir: "/otra/ruta" }, { log, esperarLatidoNuevo: false })).rejects.toThrow(/datadir/);
    const sec = path.join(dirSecretos, "hom-secretos.env"), orig = fs.readFileSync(sec, "utf8");
    fs.writeFileSync(sec, orig.replace(/HOM_TOKEN=.*/, `HOM_TOKEN=${"b".repeat(64)}`));
    await expect(sembrar(cfg(), { log, esperarLatidoNuevo: false })).rejects.toThrow(/token/);
    fs.writeFileSync(sec, orig.replace("DB_USER=hom_app", "DB_USER=root"));
    await expect(sembrar(cfg(), { log, esperarLatidoNuevo: false })).rejects.toThrow(/no corresponde al perfil/);
    fs.writeFileSync(sec, orig);
    // marca no sintética ⇒ bloqueo
    await root.query("UPDATE hom_control.hom_perfil_origen SET sintetico=0 WHERE id=1");
    await expect(sembrar(cfg(), { log, esperarLatidoNuevo: false })).rejects.toThrow(/sintética/);
    await root.query("UPDATE hom_control.hom_perfil_origen SET sintetico=1 WHERE id=1");
    expect(Number(((await root.query("SELECT COUNT(*) n FROM hom_sintetico.empresas"))[0] as { n: number }[])[0].n)).toBe(0);
    expect((await huella()).huella).toBe(antes.huella);
    expect(evaluarIdentidad({ version: "11.8.9-MariaDB", bind: "0.0.0.0", puerto: 3417, datadir: "x", db: "otra", usuario: "root@localhost", fk: 0 }, { ...cfg(), versionEsperada: "11.8.9-MariaDB", puerto: 3417 }).fallas.length).toBeGreaterThanOrEqual(4);
    expect(Bloqueo).toBeTruthy();
  });

  it("ensayo: ejecuta la carga completa y la DESHACE (sin datos, sin archivo de credenciales)", async () => {
    const r = await sembrar(cfg(), { ensayo: true, log, esperarLatidoNuevo: false });
    expect(r.ensayo).toBe(true); expect(r.resumen.empresas).toBe(2); expect(r.resumen.viajes).toBeGreaterThan(0);
    expect(Number(((await root.query("SELECT COUNT(*) n FROM hom_sintetico.empresas"))[0] as { n: number }[])[0].n)).toBe(0);
    expect(fs.existsSync(path.join(dirSecretos, "hom-usuarios-sinteticos.txt"))).toBe(false);
  }, 120000);

  it("carga real: datos QA/QB, contraseñas aleatorias que verifican con el algoritmo de la aplicación, esquema/marca/privilegios intactos, FK activas, latido válido", async () => {
    const antes = await huella();
    const [privAntes] = (await root.query("SHOW GRANTS FOR 'hom_app'@'127.0.0.1'")) as unknown as [Record<string, string>[]];
    const marcaAntes = JSON.stringify((await root.query("SELECT * FROM hom_control.hom_perfil_origen"))[0]);
    // Latido firmado «anterior» y posterior (el verificador real lo regenera cada 2 minutos; aquí se simula con la clave privada de prueba)
    const latidoRuta = path.join(dirSecretos, "latido.json");
    const firmar = (ts: number, ok: boolean) => { const cad = `v1|${"a".repeat(64)}|h|${ts}|${ok ? 1 : 0}`; const k = crypto.createPrivateKey({ key: Buffer.from(claves.privada, "base64"), format: "der", type: "pkcs8" }); fs.writeFileSync(latidoRuta, JSON.stringify({ v: 1, artefacto_sha256: "a".repeat(64), huella: "h", ts, ok, firma: crypto.sign(null, Buffer.from(cad), k).toString("base64") })); };
    firmar(Math.floor(Date.now() / 1000) - 60, true);
    expect(leerLatido(latidoRuta, claves.publica)).toMatchObject({ ok: true });
    const lanzar = setTimeout(() => firmar(Math.floor(Date.now() / 1000) + 2, true), 1500);
    const r = await sembrar({ ...cfg(), latido: latidoRuta }, { log, esperarLatidoNuevo: true });
    clearTimeout(lanzar);
    expect(r.latidoOk).toBe(true);
    expect(r.cargaConfirmada).toBe(true); expect(r.verificacion?.estado).toBe("CONFIRMADA");
    expect(r.resumen).toMatchObject({ empresas: 2, usuarios: 9, usuariosSinteticos: 8, entidades: 3, ejercicios: 3, periodos: 4 });
    expect(r.resumen.clientes).toBe(4); expect(r.resumen.cuentasBancarias).toBe(3); expect(r.resumen.viajes).toBe(12); expect(r.omitidos).toEqual([]);
    // Contraseñas: archivo 0600, ninguna aparece en la salida, todas verifican con la función REAL de la aplicación
    const archivo = path.join(dirSecretos, "hom-usuarios-sinteticos.txt"); const txt = fs.readFileSync(archivo, "utf8");
    if (process.platform !== "win32") expect(fs.statSync(archivo).mode & 0o777).toBe(0o600);
    const pares = txt.split("\n").filter((l) => l.includes(" / ") && !l.startsWith("#")).map((l) => l.split(" / "));
    expect(pares.map((p) => p[0]).sort()).toEqual(["admin_qa", "facturacion_qa", "operaciones_qa", "u91", "u92", "u93", "u94", "u98"]);
    for (const [u, k] of pares) {
      expect(k.length).toBeGreaterThanOrEqual(16); expect(logs.join("\n")).not.toContain(k);
      const [[fila]] = (await root.query("SELECT password_hash h, salt s FROM hom_sintetico.usuarios WHERE username=?", [u])) as unknown as [[{ h: string; s: string }]];
      expect(fila.h).not.toBe("x"); expect(verifyPassword(k, fila.s, fila.h), u).toBe(true); expect(verifyPassword(k + "x", fila.s, fila.h)).toBe(false);
    }
    expect(new Set(pares.map((p) => p[1])).size).toBe(pares.length);                                                // todas distintas
    // Esquema, marca y privilegios intactos
    const despues = await huella();
    expect(despues.huella).toBe(antes.huella); expect(despues.tablas).toBe(antes.tablas); expect(despues.triggers).toBe(antes.triggers);
    expect(JSON.stringify((await root.query("SELECT * FROM hom_control.hom_perfil_origen"))[0])).toBe(marcaAntes);
    const [privDespues] = (await root.query("SHOW GRANTS FOR 'hom_app'@'127.0.0.1'")) as unknown as [Record<string, string>[]];
    expect(JSON.stringify(privDespues)).toBe(JSON.stringify(privAntes));
    // Integridad referencial real (FK activas): ningún huérfano en las relaciones sembradas
    const huerfanos = async (sql: string) => Number(((await root.query(sql))[0] as { n: number }[])[0].n);
    expect(await huerfanos("SELECT COUNT(*) n FROM hom_sintetico.clientes c LEFT JOIN hom_sintetico.tms_clientes t ON t.id=c.tms_cliente_id WHERE t.id IS NULL")).toBe(0);
    expect(await huerfanos("SELECT COUNT(*) n FROM hom_sintetico.tms_planes_viaje p LEFT JOIN hom_sintetico.tms_clientes t ON t.id=p.cliente_id AND t.empresa_id=p.empresa_id WHERE t.id IS NULL")).toBe(0);
    expect(await huerfanos("SELECT COUNT(*) n FROM hom_sintetico.cont_cuentas_bancarias b LEFT JOIN hom_sintetico.cont_cuentas c ON c.id=b.cuenta_id AND c.entidad_id=b.entidad_id WHERE c.id IS NULL")).toBe(0);
    // Aislamiento entre empresas: nada de QA cuelga de QB y viceversa
    expect(await huerfanos("SELECT COUNT(*) n FROM hom_sintetico.clientes c JOIN hom_sintetico.tms_cliente_entidad_fiscal f ON f.cliente_id=c.tms_cliente_id JOIN hom_sintetico.cont_entidades e ON e.id=f.entidad_id WHERE e.empresa_id<>c.empresa_id")).toBe(0);
    // Sin ningún dato fuera de lo sintético: todo nombre de cliente/unidad/piloto lo declara
    expect(await huerfanos("SELECT COUNT(*) n FROM hom_sintetico.clientes WHERE nombre NOT LIKE '%(sintético)%'")).toBe(0);
  }, 120000);

  it("una segunda carga se BLOQUEA (la base ya tiene datos) y no cambia nada", async () => {
    await expect(sembrar(cfg(), { log, esperarLatidoNuevo: false })).rejects.toThrow(/ya tiene|ya existen/);
    expect(Number(((await root.query("SELECT COUNT(*) n FROM hom_sintetico.empresas"))[0] as { n: number }[])[0].n)).toBe(2);
  });

  it("admin_hom se conserva EXACTAMENTE (misma contraseña y sal) y es el único usuario no sintético", async () => {
    const [[a]] = (await root.query("SELECT password_hash h, salt s, rol_global r, activo FROM hom_sintetico.usuarios WHERE id=7090 AND username='admin_hom'")) as unknown as [[{ h: string; s: string; r: string; activo: number }]];
    expect(a.h).toBe(adminHash); expect(a.s).toBe(adminSal); expect(a.r).toBe("Admin");
    const [[t]] = (await root.query("SELECT COUNT(*) n FROM hom_sintetico.usuarios")) as unknown as [[{ n: number }]]; expect(Number(t.n)).toBe(9);
    expect(fs.readFileSync(path.join(dirSecretos, "hom-usuarios-sinteticos.txt"), "utf8")).not.toContain("admin_hom /");
  });

  it("cada viaje sintético usa una ruta que pertenece a SU cliente (sin cruces)", async () => {
    const [[x]] = (await root.query("SELECT COUNT(*) n FROM hom_sintetico.tms_planes_viaje p JOIN hom_sintetico.tms_cliente_rutas r ON r.id=p.ruta_id WHERE r.cliente_id <> p.cliente_id OR r.empresa_id <> p.empresa_id")) as unknown as [[{ n: number }]];
    expect(Number(x.n)).toBe(0);
    const [[y]] = (await root.query("SELECT COUNT(*) n FROM hom_sintetico.tms_planes_viaje WHERE ruta_id IS NOT NULL")) as unknown as [[{ n: number }]]; expect(Number(y.n)).toBe(12);
  });

  it("la verificación posterior nunca se da por buena en silencio: pendiente (sin latido nuevo), fallida (latido inválido) y salida distinta de 0", async () => {
    const ruta = path.join(dirSecretos, "latido-viejo.json");
    fs.writeFileSync(ruta, JSON.stringify({ v: 1, artefacto_sha256: "a".repeat(64), huella: "h", ts: 1000, ok: true, firma: "AA==" }));
    const l = await esperarLatido({ latido: ruta }, { HOM_VERIF_CLAVE_PUBLICA: claves.publica }, Math.floor(Date.now() / 1000), { log, limiteMs: 1200, paso: 300 });
    expect(l).toBeNull(); expect(clasificarLatido(l).estado).toBe("PENDIENTE");
    expect(clasificarLatido({ ts: 1, ok: false }).estado).toBe("FALLIDA"); expect(clasificarLatido({ ts: 1, ok: true }).estado).toBe("CONFIRMADA");
    expect([codigoSalida("CONFIRMADA"), codigoSalida("NO_APLICA"), codigoSalida("FALLIDA"), codigoSalida("PENDIENTE"), codigoSalida("NO_CONFIGURADA"), codigoSalida("OMITIDA")]).toEqual([0, 0, 3, 4, 4, 4]);
  });
});
