import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
if (process.platform !== "win32" || process.env.MIL06_LAB_LOCAL !== "si") throw Error("Solo laboratorio local.");
const raiz = "D:/Desarrollo/Novalvion/Milenium-Laboratorio";
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, "utf8"))?.[1];
assert(password);
const c = await mysql.createConnection({ host: "127.0.0.1", port: 3407, user: "root", password, database: "mil06_sintetico" });
try {
  const [[s]] = await c.query("SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port");
  assert.equal(s.db,"mil06_sintetico"); assert.match(s.version,/^11\.8\.9-MariaDB/);
  assert.equal(String(s.dir).replaceAll("\\","/").replace(/\/$/,"").toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());
  assert.equal(s.binding,"127.0.0.1"); assert.equal(Number(s.port),3407);
  const [rows] = await c.query("SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('flota_vehiculos','flota_servicios','flota_viajes') ORDER BY TABLE_NAME,ORDINAL_POSITION");
  console.log(JSON.stringify(rows));
} finally { await c.end(); }
