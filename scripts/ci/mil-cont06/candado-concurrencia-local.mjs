import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";

if (process.platform !== "win32" || process.env.MIL06_LAB_LOCAL !== "si") throw Error("Solo laboratorio local explícito.");
const raiz = "D:/Desarrollo/Novalvion/Milenium-Laboratorio";
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, "utf8"))?.[1];
assert(password);
const opts = { host: "127.0.0.1", port: 3407, user: "root", password, database: "mil06_sintetico" };
const a = await mysql.createConnection(opts);
const b = await mysql.createConnection(opts);
const key = "mil06_prueba_candado_07a3b20";
try {
  for (const conn of [a, b]) {
    const [[s]] = await conn.query("SELECT DATABASE() db, VERSION() version, @@datadir dir, @@bind_address binding, @@port port");
    assert.equal(s.db, "mil06_sintetico");
    assert.match(s.version, /^11\.8\.9-MariaDB/);
    assert.equal(String(s.dir).replaceAll("\\", "/").replace(/\/$/, "").toLowerCase(), `${raiz}/datos-sinteticos`.toLowerCase());
    assert.equal(s.binding, "127.0.0.1");
    assert.equal(Number(s.port), 3407);
  }
  const [[first]] = await a.query("SELECT GET_LOCK(?, 0) l", [key]);
  assert.equal(Number(first.l), 1);
  const [[blocked]] = await b.query("SELECT GET_LOCK(?, 0) l", [key]);
  assert.equal(Number(blocked.l), 0);
  const [[released]] = await a.query("SELECT RELEASE_LOCK(?) l", [key]);
  assert.equal(Number(released.l), 1);
  const [[second]] = await b.query("SELECT GET_LOCK(?, 0) l", [key]);
  assert.equal(Number(second.l), 1);
  const [[releasedSecond]] = await b.query("SELECT RELEASE_LOCK(?) l", [key]);
  assert.equal(Number(releasedSecond.l), 1);
  console.log(JSON.stringify({ version: "11.8.9", conexionesIndependientes: 2, adquisicion: first.l, contencion: blocked.l, liberacion: released.l, readquisicion: second.l }));
} finally {
  await a.end();
  await b.end();
}
