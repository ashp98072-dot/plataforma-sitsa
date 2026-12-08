import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio sintético explícito.');
const raiz = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, 'utf8'))?.[1];
assert(password);
const c = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root', password, database: 'mil06_sintetico' });
try {
  const [[s]] = await c.query('SELECT DATABASE() db, VERSION() version, @@datadir dir, @@bind_address binding, @@port port, @@max_connections max_connections');
  assert.equal(s.db, 'mil06_sintetico'); assert.match(s.version, /^11\.8\.9-MariaDB/);
  assert.equal(String(s.dir).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase(), `${raiz}/datos-sinteticos`.toLowerCase());
  assert.equal(s.binding, '127.0.0.1'); assert.equal(Number(s.port), 3407);
  const [procesos] = await c.query("SELECT USER usuario, COMMAND comando, COUNT(*) cantidad FROM information_schema.PROCESSLIST GROUP BY USER, COMMAND ORDER BY USER, COMMAND");
  const [estado] = await c.query("SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Max_used_connections','Connection_errors_max_connections')");
  console.log(JSON.stringify({ fecha: new Date().toISOString(), version: s.version, maxConnections: s.max_connections, procesos, estado }, null, 2));
} finally { await c.end(); }
