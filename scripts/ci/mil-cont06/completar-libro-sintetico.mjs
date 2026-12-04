import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

const lab = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio local explícito.');
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${lab}/cliente-sintetico.ini`, 'utf8').replaceAll('\r',''))?.[1];
if (!password) throw Error('Credencial sintética inválida.');
const c = await mysql.createConnection({host:'127.0.0.1', port:3407, user:'root', password, database:'mil06_sintetico'});
try {
  const [[s]] = await c.query('SELECT VERSION() version, @@datadir datadir, @@bind_address binding, @@port port, DATABASE() db');
  if (!String(s.version).startsWith('11.8.9-MariaDB') || String(s.datadir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase() !== `${lab}/datos-sinteticos`.toLowerCase() || s.binding !== '127.0.0.1' || Number(s.port) !== 3407 || s.db !== 'mil06_sintetico') throw Error('Servidor ajeno al laboratorio.');
  const [cols] = await c.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_cxp'");
  const existentes = new Set(cols.map(x => x.COLUMN_NAME));
  if (!existentes.has('id') || !existentes.has('empresa_id') || !existentes.has('proveedor')) throw Error('Esquema sintético inesperado.');
  for (const [name, type] of [['entidad_id','INT NULL'],['documento','VARCHAR(80) NULL'],['fecha','DATE NULL'],['vencimiento','DATE NULL'],['estado','VARCHAR(40) NULL']]) {
    if (!existentes.has(name)) await c.query(`ALTER TABLE cont_cxp ADD COLUMN \`${name}\` ${type}`);
  }
  const [result] = await c.execute("UPDATE usuario_modulo SET puede_crear=1, puede_editar=1 WHERE usuario_id=93 AND empresa_id IS NULL AND modulo='contabilidad'");
  if (result.affectedRows !== 1) throw Error('Permiso de demostración no identificado de forma única.');
  console.log('Libro sintético: columnas de consulta y permiso de captura preparados.');
} finally { await c.end(); }
