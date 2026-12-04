import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

const lab = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio local explícito.');
const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${lab}/cliente-sintetico.ini`, 'utf8').replaceAll('\r',''))?.[1];
if (!password) throw Error('Credencial sintética inválida.');
const c = await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico',multipleStatements:true});
try {
  const [[s]] = await c.query('SELECT VERSION() version, @@datadir datadir, @@bind_address binding, @@port port, DATABASE() db');
  if (!String(s.version).startsWith('11.8.9-MariaDB') || String(s.datadir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase() !== `${lab}/datos-sinteticos`.toLowerCase() || s.binding !== '127.0.0.1' || Number(s.port) !== 3407 || s.db !== 'mil06_sintetico') throw Error('Servidor ajeno al laboratorio.');
  const [tablas] = await c.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cont_ejercicios','cont_periodos','cont_control_libro','cont_periodos_operadores','cont_control_diagnosticos','cont_periodos_solicitudes','cont_periodos_historial','cont_periodos_cierres')");
  if (tablas.length !== 0 && tablas.length !== 8) throw Error('Migración contable incompleta; revisar antes de continuar.');
  if (tablas.length === 0) {
    await c.query('ALTER TABLE cont_asientos MODIFY id INT NOT NULL AUTO_INCREMENT, MODIFY creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP');
    await c.query('ALTER TABLE cont_asiento_detalle MODIFY id INT NOT NULL AUTO_INCREMENT');
    await c.query(readFileSync('sql/migrate-2026-08-contabilidad-entidad-integridad.sql','utf8'));
    await c.query(readFileSync('sql/migrate-2026-10-contabilidad-calendario-c3c1.sql','utf8').replaceAll('{{C3C1_SCHEMA}}','mil06_sintetico'));
    await c.query(readFileSync('sql/migrate-2026-10-contabilidad-periodos-c3c2.sql','utf8'));
  }
  console.log('Migraciones sintéticas de partidas y períodos disponibles.');
} finally { await c.end(); }
