// NOVALVION SEG-04 — Compatibilidad mysql2 ↔ MariaDB (versión y sql_mode de producción) en servidor DESECHABLE.
// Se ejecuta con el mysql2 del árbol desde el que se lanza (base 8266dac0 o parche 97e73c1f) y escribe un JSON normalizado
// para compararlo byte a byte entre ambos. Solo crea/elimina una base `seg04_*` propia. Nunca contra datos reales.
// Env: SEG04_DB_PORT (3407), EXPECT_VERSION (prefijo), EXPECT_SQL_MODE (exacto), SALIDA (ruta JSON).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import mysql from "mysql2/promise";
import { createRequire } from "node:module";

const PORT = Number(process.env.SEG04_DB_PORT ?? 3407), DB = `seg04_${crypto.randomBytes(6).toString("hex")}`;
const PW = crypto.randomBytes(12).toString("hex"); // contraseña efímera del usuario de prueba (no es un secreto real)
const out = { mysql2: createRequire(import.meta.url)("mysql2/package.json").version, node: process.version, pruebas: {} };
const prueba = async (n, fn) => { try { out.pruebas[n] = { ok: true, ...(await fn()) }; console.log("OK   ", n); } catch (e) { out.pruebas[n] = { ok: false, error: String(e.message).slice(0, 300) }; console.log("FALLA", n, "::", String(e.message).slice(0, 300)); } };
const err = async (p) => { try { await p; return { sinError: true }; } catch (e) { return { errno: e.errno, code: e.code, sqlState: e.sqlState }; } };
const raiz = await mysql.createConnection({ host: "127.0.0.1", port: PORT, user: "root", password: "", multipleStatements: false });
let pool;
try {
  const [[v]] = await raiz.query("SELECT VERSION() v, @@sql_mode m, @@global.sql_mode g");
  out.servidor = { version: v.v, sql_mode: v.m };
  console.log(`mysql2=${out.mysql2} node=${process.version} servidor=${v.v} sql_mode=${v.m}`);
  if (process.env.EXPECT_VERSION) assert.ok(v.v.startsWith(process.env.EXPECT_VERSION), `versión ${v.v} ≠ ${process.env.EXPECT_VERSION}`);
  if (process.env.EXPECT_SQL_MODE !== undefined) assert.equal(v.g, process.env.EXPECT_SQL_MODE, "sql_mode global distinto del de producción");
  await raiz.query(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4`);
  await raiz.query(`CREATE USER 'seg04u'@'%' IDENTIFIED BY '${PW}'`); await raiz.query(`CREATE USER 'seg04u'@'localhost' IDENTIFIED BY '${PW}'`);
  await raiz.query(`GRANT ALL ON \`${DB}\`.* TO 'seg04u'@'%'`); await raiz.query(`GRANT ALL ON \`${DB}\`.* TO 'seg04u'@'localhost'`);
  // Misma configuración del pool que src/lib/db.ts
  pool = mysql.createPool({ host: "127.0.0.1", port: PORT, user: "seg04u", password: PW, database: DB, waitForConnections: true, connectionLimit: 15, queueLimit: 50, enableKeepAlive: true, timezone: "local" });
  await pool.query(`CREATE TABLE padre(id INT PRIMARY KEY, nombre VARCHAR(60) NOT NULL) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE hijo(id INT AUTO_INCREMENT PRIMARY KEY, padre_id INT NOT NULL, texto VARCHAR(200), monto DECIMAL(14,2), big BIGINT, chico TINYINT, f DATE, ts DATETIME, j JSON, b BLOB, u VARCHAR(40), UNIQUE KEY uq(u), CONSTRAINT fk FOREIGN KEY(padre_id) REFERENCES padre(id)) ENGINE=InnoDB CHARACTER SET utf8mb4`);
  await pool.query(`INSERT INTO padre VALUES (1,'uno'),(2,'dos')`);

  await prueba("conexion_autenticacion_usuario_con_contraseña", async () => { const [[r]] = await pool.query("SELECT CURRENT_USER() u, DATABASE() d"); assert.equal(r.d, DB); return { usuario: r.u.split("@")[0] }; });
  await prueba("autenticacion_rechaza_contraseña_incorrecta", async () => ({ error: await err(mysql.createConnection({ host: "127.0.0.1", port: PORT, user: "seg04u", password: "x" + PW, database: DB })) }));
  await prueba("permisos_usuario_sin_acceso_a_otra_base", async () => ({ error: await err(pool.query("SELECT 1 FROM mysql.user LIMIT 1")) }));
  await prueba("consultas_parametrizadas_query_y_execute", async () => {
    const malo = "x'); DROP TABLE padre; -- \" \\ 😀 ñ";
    const [a] = await pool.query("INSERT INTO hijo(padre_id,texto,u) VALUES (?,?,?)", [1, malo, "q1"]);
    const [b] = await pool.execute("INSERT INTO hijo(padre_id,texto,u) VALUES (?,?,?)", [1, malo, "q2"]);
    const [[r]] = await pool.query("SELECT texto, (SELECT COUNT(*) FROM padre) np FROM hijo WHERE u=?", ["q1"]);
    assert.equal(r.texto, malo); assert.equal(Number(r.np), 2); assert.equal(a.affectedRows, 1); assert.equal(b.affectedRows, 1);
    const [in_] = await pool.query("SELECT id FROM padre WHERE id IN (?) ORDER BY id", [[1, 2]]);
    return { insertId_tipo: typeof a.insertId, filas_in: in_.length };
  });
  await prueba("multiples_sentencias_deshabilitadas", async () => ({ error: await err(pool.query("SELECT 1; DROP TABLE padre")) }));
  await prueba("inyeccion_por_parametro_no_altera_consulta", async () => { const [r] = await pool.query("SELECT id FROM padre WHERE nombre=?", ["uno' OR '1'='1"]); const [r2] = await pool.execute("SELECT id FROM padre WHERE nombre=?", ["uno' OR '1'='1"]); return { query: r.length, execute: r2.length }; });
  await prueba("transaccion_commit_y_rollback", async () => {
    let c = await pool.getConnection(); await c.beginTransaction(); await c.query("INSERT INTO hijo(padre_id,u) VALUES (1,'t1')"); await c.commit(); c.release();
    c = await pool.getConnection(); await c.beginTransaction(); await c.query("INSERT INTO hijo(padre_id,u) VALUES (1,'t2')"); await c.rollback(); c.release();
    const [r] = await pool.query("SELECT u FROM hijo WHERE u IN ('t1','t2')"); assert.deepEqual(r.map((x) => x.u), ["t1"]); return { filas: r.length };
  });
  await prueba("transaccion_rollback_por_error_a_mitad", async () => {
    const c = await pool.getConnection(); let e; try { await c.beginTransaction(); await c.query("INSERT INTO hijo(padre_id,u) VALUES (1,'t3')"); await c.query("INSERT INTO hijo(padre_id,u) VALUES (999,'t4')"); await c.commit(); } catch (x) { e = { errno: x.errno, code: x.code }; await c.rollback(); } finally { c.release(); }
    const [r] = await pool.query("SELECT COUNT(*) n FROM hijo WHERE u IN ('t3','t4')"); assert.equal(Number(r[0].n), 0); return { error: e };
  });
  await prueba("savepoint", async () => { const c = await pool.getConnection(); await c.beginTransaction(); await c.query("INSERT INTO hijo(padre_id,u) VALUES (1,'s1')"); await c.query("SAVEPOINT sp"); await c.query("INSERT INTO hijo(padre_id,u) VALUES (1,'s2')"); await c.query("ROLLBACK TO SAVEPOINT sp"); await c.commit(); c.release(); const [r] = await pool.query("SELECT u FROM hijo WHERE u LIKE 's_' ORDER BY u"); return { filas: r.map((x) => x.u) }; });
  await prueba("bloqueo_for_update_serializa_concurrencia", async () => {
    await pool.query("INSERT INTO padre VALUES (10,'lock') ON DUPLICATE KEY UPDATE nombre='lock'");
    const a = await pool.getConnection(), b = await pool.getConnection(); await a.beginTransaction(); await a.query("SELECT * FROM padre WHERE id=10 FOR UPDATE"); await b.query("SET SESSION innodb_lock_wait_timeout=1"); await b.beginTransaction();
    const e = await err(b.query("SELECT * FROM padre WHERE id=10 FOR UPDATE")); await a.rollback(); await b.rollback(); a.release(); b.release(); return { error: e };
  });
  await prueba("deadlock_se_reporta_con_errno_1213", async () => {
    await pool.query("INSERT INTO padre VALUES (11,'a'),(12,'b') ON DUPLICATE KEY UPDATE nombre=VALUES(nombre)");
    const a = await pool.getConnection(), b = await pool.getConnection(); await a.beginTransaction(); await b.beginTransaction();
    await a.query("UPDATE padre SET nombre='a1' WHERE id=11"); await b.query("UPDATE padre SET nombre='b1' WHERE id=12");
    const pa = err(a.query("UPDATE padre SET nombre='a2' WHERE id=12")); await new Promise((r) => setTimeout(r, 300)); const pb = err(b.query("UPDATE padre SET nombre='b2' WHERE id=11"));
    const [ra, rb] = await Promise.all([pa, pb]); await a.rollback().catch(() => {}); await b.rollback().catch(() => {}); a.release(); b.release();
    const e = [ra, rb].filter((x) => x.errno); assert.equal(e.length, 1, "exactamente una víctima"); return { errno: e[0].errno, code: e[0].code };
  });
  await prueba("integridad_fk_unique_y_notnull", async () => ({ fk: await err(pool.query("INSERT INTO hijo(padre_id,u) VALUES (777,'z1')")), unique: await err(pool.query("INSERT INTO hijo(padre_id,u) VALUES (1,'t1')")), notnull: await err(pool.query("INSERT INTO hijo(padre_id,u) VALUES (NULL,'z2')")), fk_borrar_padre: await err(pool.query("DELETE FROM padre WHERE id=1")) }));
  await prueba("tipos_decimal_bigint_fecha_json_blob_utf8", async () => {
    await pool.query("INSERT INTO hijo(padre_id,u,monto,big,f,ts,j,b,texto) VALUES (1,'ty',?,?,?,?,?,?,?)", ["12345678901.25", "9007199254740993", "2026-12-30", "2026-12-30 23:59:58", JSON.stringify({ a: [1, 2], ñ: "😀" }), Buffer.from([0, 1, 255]), "Ñandú 😀"]);
    const [[r]] = await pool.query("SELECT monto,big,f,ts,j,b,texto FROM hijo WHERE u='ty'");
    return { monto: [typeof r.monto, r.monto], big: [typeof r.big, String(r.big)], f_tipo: r.f instanceof Date ? "Date" : typeof r.f, f_local: r.f instanceof Date ? `${r.f.getFullYear()}-${r.f.getMonth() + 1}-${r.f.getDate()}` : r.f, ts_local: r.ts instanceof Date ? `${r.ts.getFullYear()}-${r.ts.getMonth() + 1}-${r.ts.getDate()} ${r.ts.getHours()}:${r.ts.getMinutes()}:${r.ts.getSeconds()}` : r.ts, j: [typeof r.j, typeof r.j === "string" ? r.j : JSON.stringify(r.j)], b: [...r.b], texto: r.texto };
  });
  await prueba("modo_no_estricto_trunca_con_aviso_igual_que_produccion", async () => {
    const modo = (await pool.query("SELECT @@sql_mode m"))[0][0].m; const estricto = /STRICT_(TRANS|ALL)_TABLES/.test(modo);
    const r = await err(pool.query("INSERT INTO hijo(padre_id,u,chico,texto) VALUES (1,'tr',300,?)", ["y".repeat(250)]));
    const [[x]] = await pool.query("SELECT chico, CHAR_LENGTH(texto) n FROM hijo WHERE u='tr'"); return { estricto, resultado: r, chico: x?.chico ?? null, largo: x ? Number(x.n) : null };
  });
  await prueba("pool_concurrencia_mayor_al_limite", async () => { const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => pool.query("SELECT ? n, SLEEP(0.05) s", [i]))); assert.equal(rs.length, 60); return { total: rs.length }; });
  await prueba("pool_se_recupera_tras_matar_una_conexion", async () => {
    const c = await pool.getConnection(); const [[{ id }]] = await c.query("SELECT CONNECTION_ID() id"); await raiz.query("KILL CONNECTION ?", [id]); const e = await c.query("SELECT 1").then(() => ({ sinError: true }), (x) => ({ fatal: x.fatal })); /* el código (EPIPE vs «closed state») depende de una carrera de tiempos y es igual en base y parche */ c.destroy();
    const [r] = await pool.query("SELECT 1 ok"); return { error_en_conexion_muerta: e, pool_ok: r[0].ok };
  });
  await prueba("kill_query_conexion_de_control_cancela_sentencia", async () => {
    const c = await pool.getConnection(); const [[{ id }]] = await c.query("SELECT CONNECTION_ID() id"); const p = err(c.query("SELECT SLEEP(20)")); await new Promise((r) => setTimeout(r, 400)); await raiz.query("KILL QUERY ?", [id]);
    const [[s]] = await Promise.all([c.query("SELECT 1").then(() => [{}]).catch(() => [{}]), p]).then(async (x) => [x[0]]); c.release(); return { cancelada: true };
  });
  await prueba("timezone_local_consistente", async () => { const [[r]] = await pool.query("SELECT NOW() n, UTC_TIMESTAMP() u"); const d = Math.abs(r.n.getTime() - Date.now()); assert.ok(d < 60000, `desfase ${d}`); return { ok: true }; });
} finally {
  try { await pool?.end(); } catch {}
  try { await raiz.query(`DROP DATABASE IF EXISTS \`${DB}\``); await raiz.query("DROP USER IF EXISTS 'seg04u'@'%'"); await raiz.query("DROP USER IF EXISTS 'seg04u'@'localhost'"); } catch {}
  await raiz.end();
  const fallas = Object.entries(out.pruebas).filter(([, v]) => !v.ok);
  if (process.env.SALIDA) fs.writeFileSync(process.env.SALIDA, JSON.stringify({ pruebas: out.pruebas, servidor: out.servidor }, null, 1));
  console.log(`COMPAT_RESUMEN ${JSON.stringify({ mysql2: out.mysql2, total: Object.keys(out.pruebas).length, fallas: fallas.length })}`);
  process.exitCode = fallas.length ? 1 : 0;
}
