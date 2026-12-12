import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

// Este instalador solo prepara el núcleo; no representa el esquema completo del reporte.
if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio local explícito.');
const raiz = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const sources = [
  ['sql/schema.sql', 'aee442755154833fa7a7598cbd8f166f2008f4664221c26f2d59d10d3aee52ae'],
  ['sql/migrate-2026-08-fact-1-facturas-pagos.sql', 'bf6a0b0628e70d7c4e8a93febb2318e8cd577bc70c2e3757040d9940618cc4cc'],
  ['sql/migrate-2026-10-fact-2-borrador-snapshots-iva.sql', '3c458dbe0824959936be4ce278f9a78aba54e6cb87c5a3c5ccab308717e5f425'],
];
const sha = text => createHash('sha256').update(text).digest('hex');
const sql = sources.map(([file, expected]) => {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  if (sha(text) !== expected) throw Error(`Migración modificada: ${file}`);
  return text;
});
const names = ['tms_clientes', 'tms_lugares', 'tms_unidades', 'tms_personal', 'tms_planes_viaje', 'tms_evidencias', 'fact_factura_viajes'];
const ddl = names.map((name, i) => {
  const match = sql[i === names.length - 1 ? 1 : 0].match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([\\s\\S]*?\\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`));
  if (!match) throw Error(`Definición oficial ausente: ${name}`);
  return match[0];
});
const snapshots = sql[2].replace(/^\s*--.*$/gm, '').match(/ALTER TABLE fact_factura_viajes[\s\S]*?;/)?.[0];
if (!snapshots) throw Error('Migración oficial de snapshots ausente.');
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, 'utf8'))?.[1];
if (!password) throw Error('Credencial sintética ausente.');
const c = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root', password, database: 'mil06_sintetico' });
try {
  const [[s]] = await c.query('SELECT DATABASE() db, VERSION() version, @@datadir dir, @@bind_address binding, @@port port');
  if (s.db !== 'mil06_sintetico' || !String(s.version).startsWith('11.8.9-MariaDB') || String(s.dir).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase() !== `${raiz}/datos-sinteticos`.toLowerCase() || s.binding !== '127.0.0.1' || Number(s.port) !== 3407) throw Error('Servidor ajeno al laboratorio.');
  // La conexión mantiene el bloqueo durante todo el DDL, incluso entre commits implícitos.
  const [[lock]] = await c.query("SELECT GET_LOCK('mil06_tms_nucleo_instalacion', 0) adquirido");
  if (Number(lock.adquirido) !== 1) throw Error('Otra instalación del núcleo TMS está en curso.');
  const [existing] = await c.query('SELECT TABLE_NAME nombre FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)', [names]);
  const [registry] = await c.query("SELECT TABLE_NAME nombre FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='mil06_tms_nucleo_instalado'");
  if (!registry.length && existing.length) throw Error('Hay tablas preexistentes sin registro del instalador; se requiere revisión, no se modificó ninguna.');
  if (!registry.length) await c.query('CREATE TABLE mil06_tms_nucleo_instalado (tabla VARCHAR(64) NOT NULL PRIMARY KEY, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
  const [records] = await c.query('SELECT tabla,huella FROM mil06_tms_nucleo_instalado');
  const byName = new Map(records.map(r => [r.tabla, r.huella]));
  if ([...byName.keys()].some(n => !names.includes(n))) throw Error('Registro del instalador inesperado.');
  const present = new Set(existing.map(r => r.nombre));
  const fingerprint = async name => {
    const [rows] = await c.query(`SHOW CREATE TABLE \`${name}\``);
    return sha(String(rows[0]['Create Table']).replace(/ AUTO_INCREMENT=\d+/g, ''));
  };
  let recuperarRelacion = false;
  // Verificar todas las tablas existentes antes de escribir cualquiera.
  for (const name of names) {
    if (name === 'fact_factura_viajes' && present.has(name) && !byName.has(name) && process.env.MIL06_RECUPERAR_TMS_BASE === 'si') {
      const [[cantidad]] = await c.query('SELECT COUNT(*) n FROM fact_factura_viajes');
      if (Number(cantidad.n) !== 0 || await fingerprint(name) !== 'b210844b3ec92acad10abc55eadead4d9fbfb25d5c4a0baf76cba70872cfb8c5') throw Error('La tabla a recuperar no coincide con la creación vacía verificada.');
      recuperarRelacion = true;
      continue;
    }
    if (present.has(name) !== byName.has(name)) throw Error(`Instalación incompleta o tabla ajena: ${name}; no se modificó ninguna.`);
    if (present.has(name) && await fingerprint(name) !== byName.get(name)) throw Error(`Esquema modificado: ${name}; no se modificó ninguna.`);
  }
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (present.has(name) && !(name === 'fact_factura_viajes' && recuperarRelacion)) continue;
    if (!present.has(name)) await c.query(ddl[i]);
    if (name === 'fact_factura_viajes') await c.query(snapshots);
    await c.execute('INSERT INTO mil06_tms_nucleo_instalado (tabla,huella) VALUES (?,?)', [name, await fingerprint(name)]);
    console.log(`Instalada: ${name}`);
  }
  console.log('Núcleo TMS verificado; aún faltan dependencias del reporte y datos de prueba.');
} finally { await c.end(); }
