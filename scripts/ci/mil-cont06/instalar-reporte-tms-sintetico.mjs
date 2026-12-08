import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio local explícito.');
const raiz = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const hash = value => createHash('sha256').update(value).digest('hex');
const sources = [
  ['sql/schema.sql', 'aee442755154833fa7a7598cbd8f166f2008f4664221c26f2d59d10d3aee52ae'],
  ['src/lib/flota/schema.ts', '596b99e25ce073a89946c68e23a649bf182e45a34ca407d76c3bb6d2ae6b0e5f'],
  ['sql/migrate-2026-09-tms-plan-pilotos-adicionales.sql', '7cca6ece16ed0b7447d3a2876d4b4dc765c108105aef681bfe41e017968a14f0'],
].map(([file, expected]) => {
  const value = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  if (hash(value) !== expected) throw Error(`Definición modificada: ${file}`);
  return value;
});
const defs = [
  ['flota_vehiculos', 0], ['flota_viajes', 0], ['flota_vehiculo_acceso', 1],
  ['tms_plan_auxiliares', 1], ['tms_plan_paradas', 1], ['tms_plan_pilotos_adicionales', 2],
].map(([name, index]) => {
  const expression = index === 1
    ? new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([\\s\\S]*?\\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)
    : new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([\\s\\S]*?\\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  const statement = sources[index].match(expression)?.[0];
  if (!statement) throw Error(`Definición oficial ausente: ${name}`);
  return { name, statement };
});
if (!sources[1].includes('"plan_id INT NULL"')) throw Error('Migración oficial de plan_id ausente.');
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, 'utf8'))?.[1];
if (!password) throw Error('Credencial sintética ausente.');
const c = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root', password, database: 'mil06_sintetico' });
try {
  const [[s]] = await c.query('SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port');
  if (s.db !== 'mil06_sintetico' || !String(s.version).startsWith('11.8.9-MariaDB') || String(s.dir).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase() !== `${raiz}/datos-sinteticos`.toLowerCase() || s.binding !== '127.0.0.1' || Number(s.port) !== 3407) throw Error('Servidor ajeno al laboratorio.');
  const [[lock]] = await c.query("SELECT GET_LOCK('mil06_tms_nucleo_instalacion',0) adquirido");
  if (Number(lock.adquirido) !== 1) throw Error('Otra instalación TMS está en curso.');
  const names = defs.map(d => d.name);
  const [existing] = await c.query('SELECT TABLE_NAME nombre FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)', [names]);
  const [registry] = await c.query("SELECT TABLE_NAME nombre FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='mil06_tms_reporte_instalado'");
  if (!registry.length && existing.length) throw Error('Tablas preexistentes no registradas; se requiere revisión.');
  if (!registry.length) await c.query('CREATE TABLE mil06_tms_reporte_instalado (tabla VARCHAR(64) NOT NULL PRIMARY KEY, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
  const [records] = await c.query('SELECT tabla,huella FROM mil06_tms_reporte_instalado');
  const previous = new Map(records.map(r => [r.tabla, r.huella]));
  const present = new Set(existing.map(r => r.nombre));
  if ([...previous.keys()].some(name => !names.includes(name))) throw Error('Registro inesperado.');
  const fingerprint = async name => { const [rows] = await c.query(`SHOW CREATE TABLE \`${name}\``); return hash(String(rows[0]['Create Table']).replace(/ AUTO_INCREMENT=\d+/g, '')); };
  for (const name of names) {
    if (present.has(name) !== previous.has(name)) throw Error(`Instalación interrumpida o tabla ajena: ${name}.`);
    if (present.has(name) && await fingerprint(name) !== previous.get(name)) throw Error(`Estructura modificada: ${name}.`);
  }
  for (const { name, statement } of defs) {
    if (present.has(name)) continue;
    await c.query(statement);
    if (name === 'flota_viajes') await c.query('ALTER TABLE flota_viajes ADD COLUMN plan_id INT NULL');
    await c.execute('INSERT INTO mil06_tms_reporte_instalado(tabla,huella) VALUES (?,?)', [name, await fingerprint(name)]);
    console.log(`Instalada: ${name}`);
  }
  console.log('Dependencias principales verificadas; faltan las migraciones y datos de detalle.');
} finally { await c.end(); }
