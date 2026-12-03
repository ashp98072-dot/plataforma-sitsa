import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';
import { registrarLab } from './persistencia-lab.mjs';
import { instalarSintetico, referenciaSintetica } from './instalador-sintetico.mjs';

const schema = `mil04_lab_${randomUUID().replaceAll('-', '')}`;
let admin, pool;
const ambito = { empresa: 1, requerimiento: 1, linea: 1, actor: 1, version: 1 };
const hecho = { tipo: 'BIEN_ACEPTADO', receptor: 'Usuario declarado', cantidad: '1.0', unidad: 'unidad' };
const clave = 'operacion_sintetica_01';
const registrar = async (a, k, h) => { const c = await pool.getConnection(); try { return await registrarLab(c, a, k, h); } finally { c.release(); } };
before(async () => {
  if (process.env.MIL04_LAB !== 'aislado-3407') throw Error('SOLO_LABORATORIO');
  admin = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root', password: '' });
  const [[v]] = await admin.query('SELECT VERSION() version'); assert.match(v.version, /11\.8\.9/);
  await admin.query(`CREATE DATABASE ${schema} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  process.env.MIL04_DB = schema;
  pool = mysql.createPool({ host: '127.0.0.1', port: 3407, user: 'root', password: '', database: schema, connectionLimit: 5 });
  for (const sql of [
    'CREATE TABLE usuarios (id INT PRIMARY KEY) ENGINE=InnoDB',
    'CREATE TABLE compras_requerimientos (id INT NOT NULL,empresa_id INT NOT NULL,estado VARCHAR(20) NOT NULL,version INT NOT NULL,PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB',
    'CREATE TABLE compras_requerimiento_lineas (id INT NOT NULL,empresa_id INT NOT NULL,requerimiento_id INT NOT NULL,PRIMARY KEY(empresa_id,requerimiento_id,id),FOREIGN KEY(empresa_id,requerimiento_id) REFERENCES compras_requerimientos(empresa_id,id)) ENGINE=InnoDB',
    'CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT) ENGINE=InnoDB',
    'INSERT INTO usuarios VALUES (1),(2)',
    "INSERT INTO compras_requerimientos VALUES (1,1,'Autorizada',1),(2,2,'Autorizada',1)",
    'INSERT INTO compras_requerimiento_lineas VALUES (1,1,1),(2,2,2)',
  ]) await pool.query(sql);
  const ddl = readFileSync('scripts/prototipos/mil-cont04/migracion-candidata-laboratorio.sql', 'utf8');
  for (const sql of ddl.split(';').map(s => s.trim()).filter(Boolean)) await pool.query(sql);
  await pool.query('ALTER TABLE mil04_eventos_lab AUTO_INCREMENT=9007199254740993');
});
after(async () => {
  await pool?.end();
  if (admin) { assert.match(schema, /^mil04_lab_[a-f0-9]{32}$/); await admin.query(`DROP DATABASE IF EXISTS ${schema}`); await admin.end(); }
});
test('concurrencia real e idempotencia: dos conexiones producen un evento y una auditoría', async () => {
  const result = await Promise.all([registrar(ambito, clave, hecho), registrar(ambito, clave, { ...hecho, cantidad: '1.0000' })]);
  assert.equal(result[0].id, result[1].id); assert.equal(result.filter(x => x.repetido).length, 1);
  assert.equal(result[0].id, '9007199254740993');
  const [[eventos]] = await pool.query('SELECT COUNT(*) n FROM mil04_eventos_lab');
  const [[aud]] = await pool.query('SELECT COUNT(*) n FROM auditoria');
  assert.equal(eventos.n, 1); assert.equal(aud.n, 1);
  await assert.rejects(registrar(ambito, clave, { ...hecho, cantidad: '2' }), /IDEMPOTENCIA_CONFLICTO/);
});
test('respuesta perdida y cambio posterior de versión devuelven el mismo BIGINT sin duplicar', async () => {
  await pool.query('UPDATE compras_requerimientos SET version=2 WHERE empresa_id=1 AND id=1');
  try {
    const retry = await registrar(ambito, clave, hecho);
    assert.deepEqual(retry, { id: '9007199254740993', repetido: true });
    await assert.rejects(registrar(ambito, 'version_cambio_001', hecho), /VERSION_DESACTUALIZADA/);
    await assert.rejects(registrar({ ...ambito, version: 2 }, clave, hecho), /IDEMPOTENCIA_CONFLICTO/);
    const [[n]] = await pool.query('SELECT COUNT(*) n FROM mil04_eventos_lab'); assert.equal(n.n, 1);
  } finally { await pool.query('UPDATE compras_requerimientos SET version=1 WHERE empresa_id=1 AND id=1'); }
});
test('clave foránea impide atribuir el evento a otro actor', async () => {
  await assert.rejects(pool.execute('INSERT INTO mil04_idempotencia_lab (empresa_id,requerimiento_id,linea_id,actor_id,clave,huella,evento_id) VALUES (?,?,?,?,?,?,?)', [1, 1, 1, 2, 'otro_actor_000001', Buffer.alloc(32), '9007199254740993']), /foreign key/i);
});
test('empresa ajena y versión posterior fallan sin escribir', async () => {
  await assert.rejects(registrar({ ...ambito, empresa: 2 }, 'otra_empresa_0001', hecho), /FUERA_DE_AMBITO/);
  await assert.rejects(registrar({ ...ambito, version: 2 }, 'otra_version_0001', hecho), /VERSION_DESACTUALIZADA/);
  const [[r]] = await pool.query('SELECT COUNT(*) n FROM mil04_eventos_lab'); assert.equal(r.n, 1);
});
test('fallo de auditoría revierte evento e idempotencia', async () => {
  await pool.query('RENAME TABLE auditoria TO auditoria_fuera');
  try { await assert.rejects(registrar(ambito, 'sin_auditoria_0001', hecho)); }
  finally { await pool.query('RENAME TABLE auditoria_fuera TO auditoria'); }
  const [[r]] = await pool.query('SELECT COUNT(*) n FROM mil04_eventos_lab');
  const [[i]] = await pool.query('SELECT COUNT(*) n FROM mil04_idempotencia_lab');
  assert.equal(r.n, 1); assert.equal(i.n, 1);
});
test('el motor rechaza editar o borrar el historial', async () => {
  await assert.rejects(pool.query("UPDATE mil04_eventos_lab SET tipo='BIEN_RECHAZADO'"), /HISTORIAL_INMUTABLE/);
  await assert.rejects(pool.query('DELETE FROM mil04_eventos_lab'), /HISTORIAL_INMUTABLE/);
});
test('las reservas idempotentes no pueden alterarse ni borrarse', async () => {
  await assert.rejects(pool.query('UPDATE mil04_idempotencia_lab SET huella=REPEAT(CHAR(0),32)'), /RESERVA_INMUTABLE/);
  await assert.rejects(pool.query('DELETE FROM mil04_idempotencia_lab'), /RESERVA_INMUTABLE/);
});
test('preflight y postcheck consultan únicamente el esquema sintético explícito', async () => {
  const c = await pool.getConnection();
  try {
    await c.query('SET @esquema = ?', [schema]);
    for (const nombre of ['preflight', 'postcheck']) {
      const texto = readFileSync(`sql/${nombre}-mil-cont04-recepcion-candidato.sql`, 'utf8');
      assert.doesNotMatch(texto, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i);
      const comandos = texto.split(';').map(s => s.trim()).filter(Boolean);
      const respuestas = [];
      for (const comando of comandos) respuestas.push((await c.query(comando))[0]);
      assert.equal(respuestas[0][0].esquema_solicitado, schema);
      assert.ok(respuestas.at(-1).length >= 4);
    }
  } finally { c.release(); }
});
test('instalación parcial se identifica y se completa sin sustituir datos', async () => {
  const ddlTexto = readFileSync('scripts/prototipos/mil-cont04/migracion-candidata-laboratorio.sql', 'utf8');
  const ddl = ddlTexto.split(';').map(s => s.trim()).filter(Boolean);
  const refConn = await pool.getConnection();
  let referencia;
  try { referencia = await referenciaSintetica(refConn); } finally { refConn.release(); }
  for (let corte = 1; corte < ddl.length; corte++) {
  const parcial = `mil04_lab_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE DATABASE ${parcial} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  const c = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root', password: '', database: parcial });
  try {
    await c.query('CREATE TABLE usuarios (id INT PRIMARY KEY) ENGINE=InnoDB');
    await c.query('CREATE TABLE compras_requerimiento_lineas (empresa_id INT, requerimiento_id INT, id INT, PRIMARY KEY(empresa_id,requerimiento_id,id)) ENGINE=InnoDB');
    await c.query('INSERT INTO usuarios VALUES (1)');
    await c.query('INSERT INTO compras_requerimiento_lineas VALUES (1,1,1)');
    for (const sql of ddl.slice(0, corte)) await c.query(sql);
    await c.query("INSERT INTO mil04_eventos_lab (empresa_id,requerimiento_id,linea_id,actor_id,version_requerimiento,tipo,contenido) VALUES (1,1,1,1,1,'BIEN_ACEPTADO','{}')");
    const [antes] = await c.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME IN ('mil04_eventos_lab','mil04_idempotencia_lab')", [parcial]);
    assert.equal(antes.length, corte === 1 ? 1 : 2);
    await assert.rejects(c.query(ddl[0])); // No ejecutar ciegamente de nuevo.
    assert.equal(await instalarSintetico(c, ddlTexto, referencia), 'COMPLETO');
    assert.equal(await instalarSintetico(c, ddlTexto, referencia), 'COMPLETO');
    const [[fila]] = await c.query('SELECT COUNT(*) n FROM mil04_eventos_lab'); assert.equal(fila.n, 1);
    await assert.rejects(c.query('DELETE FROM mil04_eventos_lab'), /HISTORIAL_INMUTABLE/);
    await c.execute('INSERT INTO mil04_idempotencia_lab VALUES (1,1,1,1,?,?,1)', ['clave_sintetica', Buffer.alloc(32)]);
    await assert.rejects(c.query("UPDATE mil04_idempotencia_lab SET clave='x'"), /RESERVA_INMUTABLE/);
  } finally { await c.end(); await admin.query(`DROP DATABASE ${parcial}`); }
  }
});
test('estructura existente incompatible detiene el DDL candidato', async () => {
  const parcial = `mil04_lab_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE DATABASE ${parcial} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  const c = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root', password: '', database: parcial });
  try {
    await c.query('CREATE TABLE mil04_eventos_lab (id VARCHAR(10) PRIMARY KEY) ENGINE=InnoDB');
    const ddl = readFileSync('scripts/prototipos/mil-cont04/migracion-candidata-laboratorio.sql', 'utf8').split(';').map(s => s.trim()).filter(Boolean);
    const refConn = await pool.getConnection();
    let referencia;
    try { referencia = await referenciaSintetica(refConn); } finally { refConn.release(); }
    await assert.rejects(instalarSintetico(c, ddl.join(';') + ';', referencia), /ESTRUCTURA_INCOMPATIBLE/);
    const [otras] = await c.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME='mil04_idempotencia_lab'", [parcial]);
    assert.equal(otras.length, 0);
    const [[col]] = await c.query("SELECT DATA_TYPE tipo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='mil04_eventos_lab' AND COLUMN_NAME='id'", [parcial]);
    assert.equal(col.tipo, 'varchar');
  } finally { await c.end(); await admin.query(`DROP DATABASE ${parcial}`); }
});
