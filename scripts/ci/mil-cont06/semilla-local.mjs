import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes, scryptSync } from 'node:crypto';
import mysql from 'mysql2/promise';

// Laboratorio local aislado: aborta antes de cualquier DDL si la ubicación del
// servidor no coincide con la ubicación explícitamente prevista. Sin DROP.
const lab = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si' || process.env.MIL06_DB_PORT !== '3407') throw Error('Solo laboratorio local explícito en Windows.');
const ini = readFileSync(join(lab, 'cliente-sintetico.ini'), 'utf8');
const match = /^password=([a-f0-9]{64})$/m.exec(ini.replaceAll('\r', ''));
if (!match) throw Error('Credencial sintética no disponible.');
const c = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root', password: match[1], multipleStatements: true });
function statements(text) {
  let delimiter = ';', buffer = ''; const all = [];
  for (const line of text.split(/\r?\n/)) {
    const d = line.trim().match(/^DELIMITER (.+)$/); if (d) { delimiter = d[1]; continue; }
    buffer += `${line}\n`;
    if (line.trimEnd().endsWith(delimiter)) { const s = buffer.slice(0, buffer.lastIndexOf(delimiter)).trim(); if (s.replace(/--[^\n]*/g, '').trim()) all.push(s); buffer = ''; }
  }
  return all;
}
try {
  const [[server]] = await c.query('SELECT VERSION() version, @@datadir datadir, @@bind_address bind_address, @@port port');
  const expected = resolve(lab, 'datos-sinteticos').replaceAll('\\', '/').toLowerCase().replace(/\/$/, '');
  const actual = String(server.datadir).replaceAll('\\', '/').toLowerCase().replace(/\/$/, '');
  if (!String(server.version).startsWith('11.8.9-MariaDB') || actual !== expected || server.bind_address !== '127.0.0.1' || Number(server.port) !== 3407) throw Error('Servidor ajeno al laboratorio: abortado.');
  const fixture = readFileSync('scripts/ci/mil-cont05d/navegador.mjs', 'utf8');
  const sql = fixture.match(/await c\.query\(`(\s*CREATE TABLE empresas\([\s\S]*?)`\);\s*await c\.query\(fs\.readFileSync\('sql\/migrate-2026-10-cxc-cobros-multifactura\.sql'/);
  if (!sql) throw Error('No coincide el arnés sintético auditado.');
  const [[existing]] = await c.query("SELECT COUNT(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='mil06_sintetico'");
  if (Number(existing.n)) {
    const [[objects]] = await c.query("SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='mil06_sintetico')+(SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='mil06_sintetico')+(SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA='mil06_sintetico') n");
    if (Number(objects.n)) throw Error('La base ya contiene objetos; no se modifica.');
  } else await c.query('CREATE DATABASE mil06_sintetico CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci');
  await c.query('USE mil06_sintetico');
  await c.query(sql[1]);
  await c.query(readFileSync('sql/migrate-2026-10-cxc-cobros-multifactura.sql', 'utf8'));
  for (const file of ['migrate-2026-11-cxp-m3a-base.sql', 'migrate-2026-11-cxp-m3b1-pagos.sql']) for (const statement of statements(readFileSync(`sql/${file}`, 'utf8'))) await c.query(statement);
  const password = randomBytes(18).toString('base64url'), salt = randomBytes(32).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  await c.query('ALTER TABLE usuarios ADD COLUMN password_hash VARCHAR(128), ADD COLUMN salt VARCHAR(64), ADD COLUMN email VARCHAR(255)');
  await c.execute('UPDATE usuarios SET password_hash=?, salt=? WHERE id=93', [hash, salt]);
  await c.query("INSERT INTO cxp_proveedor_fiscal(empresa_id,entidad_id,proveedor_id,regimen_fiscal,sujeto_isr,creado_por,actualizado_por) VALUES(1,5,3,'GENERAL',0,93,93)");
  writeFileSync(join(lab, 'acceso-demostracion.txt'), `Usuario sintético: conta_qa\nClave sintética: ${password}\n`, { flag: 'wx' });
  console.log('Base sintética preparada; credencial de demostración guardada en el directorio del laboratorio.');
} finally { await c.end(); }
