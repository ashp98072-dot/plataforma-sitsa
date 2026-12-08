import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import mysql from 'mysql2/promise';

if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio local explícito.');
const raiz = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, 'utf8'))?.[1];
if (!password) throw Error('Credencial sintética ausente.');
const options = { host: '127.0.0.1', port: 3407, user: 'root', password, database: 'mil06_sintetico' };
const a = await mysql.createConnection(options), b = await mysql.createConnection(options);
try {
  for (const c of [a, b]) {
    const [[s]] = await c.query('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port port,VERSION() version');
    assert.equal(s.db, 'mil06_sintetico');
    assert.equal(String(s.dir).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase(), `${raiz}/datos-sinteticos`.toLowerCase());
    assert.equal(s.binding, '127.0.0.1'); assert.equal(Number(s.port), 3407); assert.match(s.version, /^11\.8\.9-MariaDB/);
  }
  const [[lock]] = await a.query("SELECT GET_LOCK('mil06_tms_nucleo_instalacion',0) adquirido");
  assert.equal(Number(lock.adquirido), 1);
  const rival = spawnSync(process.execPath, ['scripts/ci/mil-cont06/instalar-base-tms-sintetica.mjs'], { env: process.env, encoding: 'utf8', timeout: 60000 });
  assert.notEqual(rival.status, 0); assert.match(rival.stderr, /Otra instalación/);
  // Cerrar el socket sin liberar explícitamente simula la pérdida del dueño del bloqueo.
  a.destroy();
  const [[recuperado]] = await b.query("SELECT GET_LOCK('mil06_tms_nucleo_instalacion',10) adquirido");
  assert.equal(Number(recuperado.adquirido), 1);
  await b.query("SELECT RELEASE_LOCK('mil06_tms_nucleo_instalacion')");
  const retry = spawnSync(process.execPath, ['scripts/ci/mil-cont06/instalar-base-tms-sintetica.mjs'], { env: process.env, encoding: 'utf8', timeout: 60000 });
  assert.equal(retry.status, 0, retry.stderr);
  console.log('Exclusión, desconexión y reintento idempotente verificados. No se simuló una interrupción durante DDL.');
} finally { a.destroy(); await b.end(); }
