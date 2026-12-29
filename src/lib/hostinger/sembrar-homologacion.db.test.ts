// NOVALVION — Cargador sintético de homologación contra MariaDB REAL (instancia nueva y aislada, esquema consolidado completo, base «sellada» simulada con la misma marca).
// Solo con HOM_CARGA_E2E=SI y HOM_CARGA_PUERTO=<puerto de una instancia VACÍA>. Nunca toca una base existente: exige que `hom_sintetico` no exista.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Pool, RowDataPacket } from "mysql2/promise";

const estado = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => estado.pool, query: async (s: string, p: never[] = []) => (await estado.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await estado.pool!.execute(s, p))[0] }));
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";
import { instalarConsolidado } from "../../../scripts/ci/integracion/instalador-consolidado.mjs";
import { huellaEsquema } from "../../../scripts/hostinger/huella-esquema.mjs";
import { esperarLatido, clasificarLatido, codigoSalida, sembrar, cfgDeEntorno, leerLatido, evaluarIdentidad, Bloqueo } from "../../../scripts/hostinger/sembrar-homologacion.mjs";
import { verifyPassword } from "@/lib/password";
import { complementar, planificar, ENTIDADES_DEFECTO } from "../../../scripts/hostinger/sembrar-complemento-financiero.mjs";
import { registrarAsiento } from "@/lib/contabilidad/asientos";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { type Desembolso, crearDesembolso, solicitarDesembolso, autorizarDesembolso, emitirTransferencia, anularDesembolso } from "@/lib/tesoreria/desembolsos";
import { importarExtracto, listarLineas, conciliarManual, deshacerConciliacion } from "@/lib/tesoreria/conciliacion";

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

  // ───────────────────────── UAT-04: carga COMPLEMENTARIA financiera sobre la base ya poblada y sellada ─────────────────────────
  describe("complemento financiero sintético (UAT-04)", () => {
    const TA = { empresaId: 1, entidadId: 10 }, T91 = { id: 91 }, T92 = { id: 92 };
    const cnt = async (t: string, w = "1=1") => Number(((await root.query(`SELECT COUNT(*) n FROM hom_sintetico.${t} WHERE ${w}`))[0] as RowDataPacket[])[0].n);
    const foto = async () => ({ ev: await cnt("cont_eventos"), as: await cnt("cont_asientos"), det: await cnt("cont_asiento_detalle"), des: JSON.stringify((await root.query("SELECT id,estado,version FROM hom_sintetico.tes_desembolsos ORDER BY id"))[0]), te: await cnt("tes_eventos"), mov: await cnt("tes_movimientos_bancarios_lab").catch(() => -1) });
    let desembolsoId = 0, versionAut = 0;
    const cuentaId = async (cod: string) => Number(((await root.query("SELECT id FROM hom_sintetico.cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo=?", [cod]))[0] as RowDataPacket[])[0].id);

    it("estado previo que debe CONSERVARSE (como el de Walter): GTQ en Entidad A, política de Tesorería, dos asientos y un desembolso AUTORIZADO tipo OTRO (sin CxP) cuya emisión se rechaza, sin dejar rastro", async () => {
      estado.pool = mysql.createPool({ host: "127.0.0.1", port: PUERTO, user: "root", password: "", database: "hom_sintetico", connectionLimit: 5 });
      await root.query("INSERT INTO hom_sintetico.cont_monedas (empresa_id, entidad_id, codigo, nombre, decimales, activa, creado_por) VALUES (1,10,'GTQ','Quetzal',2,1,7090)");
      await root.query("INSERT INTO hom_sintetico.cont_moneda_config (empresa_id, entidad_id, moneda_funcional, moneda_operativa, actualizado_por) VALUES (1,10,'GTQ','GTQ',7090)");
      const amb = { entidadId: 10, usuarioId: 91, admin: false };
      const a1 = await cuentaId("1101"), a2 = await cuentaId("5101");
      await registrarAsiento(1, "u91", { numero: "UAT04-001", fecha: "2026-12-10", lineas: [{ cuentaId: a2, debe: 50, haber: 0 }, { cuentaId: a1, debe: 0, haber: 50 }] }, amb);
      await registrarAsiento(1, "u91", { numero: "REV-UAT04-001", fecha: "2026-12-10", lineas: [{ cuentaId: a1, debe: 50, haber: 0 }, { cuentaId: a2, debe: 0, haber: 50 }] }, amb);
      const banco = Number(((await root.query("SELECT id FROM hom_sintetico.cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10"))[0] as RowDataPacket[])[0].id);
      await guardarPolitica(TA, T91, { voucherPrefijo: "UAT04", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
      let dd: Desembolso = await crearDesembolso(TA, T91, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "100.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "OTRO", beneficiarioRef: null, beneficiarioNombre: "Beneficiario sintético UAT04", concepto: "UAT-04", claveIdempotencia: "uat04-0000001" });
      dd = await solicitarDesembolso(TA, T91, dd.id, { version: dd.version }); dd = await autorizarDesembolso(TA, T92, dd.id, { version: dd.version });
      desembolsoId = dd.id; versionAut = dd.version; expect(dd.estado).toBe("AUTORIZADO");
      const antes = await foto();
      await expect(emitirTransferencia(TA, T91, desembolsoId, { version: versionAut, referenciaPago: "TRF-UAT04" })).rejects.toThrow(/clasificación contable|regla|CONTAB/i);
      expect(await foto()).toEqual(antes);                                  // emisión rechazada: sin eventos, asientos, movimientos ni cambios parciales
      expect(await cnt("cont_asientos")).toBe(2);
    });

    it("ENSAYO: planifica y deshace; no cambia nada", async () => {
      const f0 = await foto(), reglas0 = await cnt("cont_reglas"), roles0 = await cnt("cont_cuentas_rol");
      const r = await complementar(cfg(), { ensayo: true, log });
      expect(r.ensayo).toBe(true); expect(r.nuevos).toBeGreaterThan(0);
      expect(await cnt("cont_reglas")).toBe(reglas0); expect(await cnt("cont_cuentas_rol")).toBe(roles0); expect(await foto()).toEqual(f0);
    });

    it("CONFLICTO: un rol ya configurado con OTRA cuenta bloquea todo, sin escribir en ninguna entidad", async () => {
      await root.query("INSERT INTO hom_sintetico.cont_cuentas_rol (empresa_id, entidad_id, rol, cuenta_id) SELECT 1, 11, 'PROVEEDORES', id FROM hom_sintetico.cont_cuentas WHERE empresa_id=1 AND entidad_id=11 AND codigo='1101'");
      const r0 = await cnt("cont_reglas"), ro0 = await cnt("cont_cuentas_rol");
      await expect(complementar(cfg(), { log })).rejects.toThrow(/CONFLICTO[\s\S]*PROVEEDORES/);
      expect(await cnt("cont_reglas")).toBe(r0); expect(await cnt("cont_cuentas_rol")).toBe(ro0); expect(await cnt("cont_moneda_config", "entidad_id=11")).toBe(0);
      await root.query("DELETE FROM hom_sintetico.cont_cuentas_rol WHERE entidad_id=11 AND rol='PROVEEDORES'");     // solo el laboratorio de prueba lo retira (root)
    });

    it("carga real: configura y CONSERVA lo previo; el latido posterior es válido; esquema, marca y privilegios intactos; segunda ejecución sin cambios", async () => {
      const antes = await huella(); const marca = JSON.stringify((await root.query("SELECT * FROM hom_control.hom_perfil_origen"))[0]);
      const [priv0] = (await root.query("SHOW GRANTS FOR 'hom_app'@'127.0.0.1'")) as unknown as [Record<string, string>[]];
      const usr0 = JSON.stringify((await root.query("SELECT id,username,password_hash,salt FROM hom_sintetico.usuarios ORDER BY id"))[0]);
      const prev = { asientos: JSON.stringify((await root.query("SELECT numero,estado FROM hom_sintetico.cont_asientos ORDER BY id"))[0]), des: JSON.stringify((await root.query("SELECT id,estado,version FROM hom_sintetico.tes_desembolsos"))[0]), cfgA: JSON.stringify((await root.query("SELECT * FROM hom_sintetico.cont_moneda_config WHERE entidad_id=10"))[0]), pol: JSON.stringify((await root.query("SELECT * FROM hom_sintetico.tes_politica_entidad"))[0]) };
      const latidoRuta = path.join(dirSecretos, "latido.json"), firmar = (ts: number) => { const cad = `v1|${"a".repeat(64)}|h|${ts}|1`; const k = crypto.createPrivateKey({ key: Buffer.from(claves.privada, "base64"), format: "der", type: "pkcs8" }); fs.writeFileSync(latidoRuta, JSON.stringify({ v: 1, artefacto_sha256: "a".repeat(64), huella: "h", ts, ok: true, firma: crypto.sign(null, Buffer.from(cad), k).toString("base64") })); };
      firmar(Math.floor(Date.now() / 1000) - 60);
      const lanzar = setTimeout(() => firmar(Math.floor(Date.now() / 1000) + 2), 1500);
      const r = await complementar({ ...cfg(), latido: latidoRuta, pasoLatidoMs: 500 } as never, { log }); clearTimeout(lanzar);
      expect(r.cargaConfirmada).toBe(true); expect(r.verificacion.estado).toBe("CONFIRMADA"); expect(codigoSalida(r.verificacion.estado)).toBe(0);
      expect(await cnt("cont_cuentas_rol", "rol IN ('PROVEEDORES','BANCOS','TRANSITO_BANCARIO')")).toBe(9); expect(await cnt("cont_reglas", "estado='SINTETICA'")).toBe(6);
      expect(await cnt("cont_moneda_config")).toBe(3); expect(await cnt("cont_monedas")).toBe(3);
      // lo previo (configuración manual, asientos, desembolso, política) quedó EXACTAMENTE igual
      expect(JSON.stringify((await root.query("SELECT numero,estado FROM hom_sintetico.cont_asientos ORDER BY id"))[0])).toBe(prev.asientos);
      expect(JSON.stringify((await root.query("SELECT id,estado,version FROM hom_sintetico.tes_desembolsos"))[0])).toBe(prev.des);
      expect(JSON.stringify((await root.query("SELECT * FROM hom_sintetico.cont_moneda_config WHERE entidad_id=10"))[0])).toBe(prev.cfgA);
      expect(JSON.stringify((await root.query("SELECT * FROM hom_sintetico.tes_politica_entidad"))[0])).toBe(prev.pol);
      expect(JSON.stringify((await root.query("SELECT id,username,password_hash,salt FROM hom_sintetico.usuarios ORDER BY id"))[0])).toBe(usr0);
      expect(await huella()).toEqual(antes); expect(JSON.stringify((await root.query("SELECT * FROM hom_control.hom_perfil_origen"))[0])).toBe(marca);
      const [priv1] = (await root.query("SHOW GRANTS FOR 'hom_app'@'127.0.0.1'")) as unknown as [Record<string, string>[]]; expect(priv1).toEqual(priv0);
      // idempotencia: sin cambios, sin esperar latido
      const r2 = await complementar(cfg(), { log }); expect(r2.nuevos).toBe(0); expect(r2.verificacion.estado).toBe("NO_APLICA");
      expect(await cnt("cont_reglas", "estado='SINTETICA'")).toBe(6);
    }, 60000);

    // Integridad de Mayor y auxiliares: descuadres, totales, saldos por cuenta y auxiliares de Tesorería.
    const integ = async () => ({
      descuadrados: Number(((await root.query("SELECT COUNT(*) n FROM (SELECT asiento_id FROM hom_sintetico.cont_asiento_detalle GROUP BY asiento_id HAVING ROUND(SUM(debe)-SUM(haber),2)<>0) x"))[0] as RowDataPacket[])[0].n),
      totales: JSON.stringify((await root.query("SELECT ROUND(SUM(debe),2) d, ROUND(SUM(haber),2) h FROM hom_sintetico.cont_asiento_detalle"))[0]),
      mayor: ((await root.query("SELECT c.codigo, ROUND(SUM(d.debe),2) debe, ROUND(SUM(d.haber),2) haber FROM hom_sintetico.cont_asiento_detalle d JOIN hom_sintetico.cont_cuentas c ON c.id=d.cuenta_id GROUP BY c.codigo ORDER BY c.codigo"))[0] as RowDataPacket[]).map((x) => [x.codigo, Number(x.debe), Number(x.haber)]) as [string, number, number][],
      aux: JSON.stringify((await root.query("SELECT estado, COUNT(*) n FROM hom_sintetico.tes_desembolsos GROUP BY estado ORDER BY estado"))[0]),
    });
    const saldoCta = (m: [string, number, number][], c: string) => { const x = m.find((r) => r[0] === c); return x ? [x[1], x[2]] : [0, 0]; };
    const filaOtro = async () => JSON.stringify((await root.query("SELECT * FROM hom_sintetico.tes_desembolsos WHERE id=?", [desembolsoId]))[0]);

    it("B06: el desembolso REAL de Walter (OTRO, sin CxP) NO se contabiliza contra Proveedores ni siquiera con las reglas cargadas: se rechaza sin dejar rastro y se conserva intacto", async () => {
      const i0 = await integ(), f0 = await foto(), fila0 = await filaOtro();
      await expect(emitirTransferencia(TA, T91, desembolsoId, { version: versionAut, referenciaPago: "TRF-UAT04" })).rejects.toMatchObject({ codigo: "DESEMBOLSO_SIN_CLASIFICACION_CONTABLE" });
      expect(await foto()).toEqual(f0); expect(await integ()).toEqual(i0); expect(await filaOtro()).toBe(fila0);
      expect(await cnt("cont_eventos", "tipo_evento='TES_DESEMBOLSO_EMITIDO'")).toBe(0);
      expect(fila0).toContain("UAT04"); expect(fila0).toContain("AUTORIZADO");
    });

    it("B06: un desembolso a PROVEEDOR identificado sí se contabiliza (Dr 2101 / Cr 1105) y Mayor/auxiliares se mantienen íntegros en emisión, conciliación, deshacer conciliación y anulación", async () => {
      const i0 = await integ(), fila0 = await filaOtro();
      const banco = Number(((await root.query("SELECT id FROM hom_sintetico.cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10"))[0] as RowDataPacket[])[0].id);
      let dp: Desembolso = await crearDesembolso(TA, T91, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "40.00", fechaDocumento: "2026-12-11", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "B06 proveedor", claveIdempotencia: "b06-proveedor-1" });
      dp = await solicitarDesembolso(TA, T91, dp.id, { version: dp.version }); dp = await autorizarDesembolso(TA, T92, dp.id, { version: dp.version });
      const e = await emitirTransferencia(TA, T91, dp.id, { version: dp.version, referenciaPago: "TRF-B06" });
      expect(e.estado).not.toBe("AUTORIZADO");
      const det = (await root.query("SELECT c.codigo, d.debe, d.haber FROM hom_sintetico.cont_asiento_detalle d JOIN hom_sintetico.cont_cuentas c ON c.id=d.cuenta_id JOIN hom_sintetico.cont_eventos ev ON ev.asiento_id=d.asiento_id WHERE ev.tipo_evento='TES_DESEMBOLSO_EMITIDO' AND ev.origen_id=? ORDER BY d.id", [dp.id]))[0] as RowDataPacket[];
      expect(det.map((x) => [x.codigo, Number(x.debe), Number(x.haber)])).toEqual([["2101", 40, 0], ["1105", 0, 40]]);
      const i1 = await integ(); expect(i1.descuadrados).toBe(0);
      expect(saldoCta(i1.mayor, "2101")[0] - saldoCta(i0.mayor, "2101")[0]).toBe(40); expect(saldoCta(i1.mayor, "1105")[1] - saldoCta(i0.mayor, "1105")[1]).toBe(40);
      // conciliación: liquida (Dr 1105 / Cr 1101)
      const ex = await importarExtracto(TA, T91, { cuentaBancariaId: banco, saldoInicial: "1000.00", saldoFinal: "960.00", csv: "fecha,descripcion,referencia,monto\n2026-12-12,Transferencia TRF-B06,TRF-B06,-40.00" });
      const [l] = await listarLineas(TA, ex.id);
      const { conciliacionId } = await conciliarManual(TA, T91, { lineaId: l.id, desembolsoId: dp.id });
      const i2 = await integ(); expect(i2.descuadrados).toBe(0);
      expect(saldoCta(i2.mayor, "1105")[0] - saldoCta(i0.mayor, "1105")[0]).toBe(40); expect(saldoCta(i2.mayor, "1101")[1] - saldoCta(i0.mayor, "1101")[1]).toBe(40);
      // deshacer la conciliación: contra-asiento; la emisión sigue en pie
      await deshacerConciliacion(TA, T91, conciliacionId, { motivo: "B06 línea mal cruzada" });
      const i3 = await integ(); expect(i3.descuadrados).toBe(0); expect(await cnt("cont_eventos", `tipo_evento='TES_DESEMBOLSO_EMITIDO' AND origen_id=${dp.id}`)).toBe(1);
      // anulación del emitido (reverso): Proveedores y tránsito vuelven a su saldo neto previo
      const act = (await root.query("SELECT version FROM hom_sintetico.tes_desembolsos WHERE id=?", [dp.id]))[0] as RowDataPacket[];
      await anularDesembolso(TA, T91, dp.id, { version: Number(act[0].version), motivo: "B06 anulación", fechaReverso: "2026-12-12" });
      const i4 = await integ(); expect(i4.descuadrados).toBe(0);
      const neto = (m: [string, number, number][], c: string) => Math.round((saldoCta(m, c)[0] - saldoCta(m, c)[1]) * 100) / 100;
      for (const cta of ["2101", "1105", "1101"]) expect(neto(i4.mayor, cta)).toBe(neto(i0.mayor, cta));
      // el desembolso de Walter jamás se tocó
      expect(await filaOtro()).toBe(fila0);
      await estado.pool?.end();
    });

    it("una regla vigente con OTRA definición también bloquea (nunca se versiona sobre ella) y no escribe nada", async () => {
      const [[v]] = (await root.query("SELECT MAX(version) v FROM hom_sintetico.cont_reglas WHERE entidad_id=20 AND tipo_evento='TES_DESEMBOLSO_EMITIDO'")) as unknown as [[{ v: number }]];
      await root.query("INSERT INTO hom_sintetico.cont_reglas (empresa_id, entidad_id, tipo_evento, version, estado, moneda, creado_por) VALUES (2,20,'TES_DESEMBOLSO_EMITIDO',?,'SINTETICA','GTQ',7090)", [Number(v.v) + 1]);
      const id = Number(((await root.query("SELECT id FROM hom_sintetico.cont_reglas WHERE entidad_id=20 AND tipo_evento='TES_DESEMBOLSO_EMITIDO' ORDER BY version DESC LIMIT 1"))[0] as RowDataPacket[])[0].id);
      await root.query("INSERT INTO hom_sintetico.cont_regla_lineas (empresa_id, entidad_id, regla_id, orden, rol, lado, concepto) VALUES (2,20,?,1,'BANCOS','DEBE','MONTO'),(2,20,?,2,'PROVEEDORES','HABER','MONTO')", [id, id]);
      const r0 = await cnt("cont_reglas");
      await expect(complementar(cfg(), { log })).rejects.toThrow(/CONFLICTO[\s\S]*TES_DESEMBOLSO_EMITIDO/);
      expect(await cnt("cont_reglas")).toBe(r0);
      // acotado a otras entidades, el complemento sigue funcionando (la entidad en conflicto no se toca)
      const ok = await complementar(cfg(), { entidades: ENTIDADES_DEFECTO.filter(([, e]) => e !== 20), log }); expect(ok.nuevos).toBe(0);
    });
  });
});
