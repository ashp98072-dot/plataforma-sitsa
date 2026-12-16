// MIL-CONSOL-01 C — Arnés consolidado (CLI): instala los esquemas de AMBAS líneas en una base DESECHABLE con claves foráneas activas y reporta la verificación.
// Uso local:  ARN_DB_SOCKET=/tmp/mdb.sock node scripts/ci/integracion/arnes-consolidado.mjs [--salida=<json>]      CI: ARN_DB_PORT=3415 ARN_EXIGIR_11_8_9=SI
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import crypto from 'node:crypto';
import { instalarConsolidado } from './instalador-consolidado.mjs';

const arg = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => a.slice(2).split('=')));
const socketPath = process.env.ARN_DB_SOCKET, port = Number(process.env.ARN_DB_PORT || 0);
if (!socketPath && !port) throw Error('Defina ARN_DB_SOCKET o ARN_DB_PORT (base DESECHABLE).');
const conf = socketPath ? { socketPath } : { host: '127.0.0.1', port };
const informe = await instalarConsolidado({ conf, db: `arn_${crypto.randomBytes(8).toString('hex')}`, exigir1189: process.env.ARN_EXIGIR_11_8_9 === 'SI' });
const salida = arg.salida || 'artifacts/arnes-consolidado/informe.json';
mkdirSync(dirname(salida), { recursive: true }); writeFileSync(salida, JSON.stringify(informe, null, 2));
console.log(JSON.stringify(informe.resumen), 'versión:', informe.version);
for (const a of informe.archivos.filter(a => a.estado !== 'OK')) console.log(a.estado, a.archivo, a.error ?? '');
for (const p of informe.faseOficial.pendientes) console.log('OFICIAL', p.unidad, p.error);
for (const d of informe.defectosSchemaOficial) console.log('DEFECTO PREEXISTENTE:', d);
if (informe.residuoSchema !== 'OK') console.log('RESIDUO schema.sql:', informe.residuoSchema);
if ((informe.verificacion.fkDeclaradasAusentes ?? []).length) console.log('FK declaradas ausentes:', informe.verificacion.fkDeclaradasAusentes.join(', '));
if ((informe.verificacion.indicesDuplicados ?? []).length) console.log('Índices duplicados:', informe.verificacion.indicesDuplicados.join(' ; '));
if ((informe.verificacion.tablasConFilas ?? []).length) console.log('Tablas con filas:', JSON.stringify(informe.verificacion.tablasConFilas));
for (const r of informe.repeticion.filter(r => r.resultado !== 'IDEMPOTENTE')) console.log('NO REPETIBLE', r.archivo, r.error);
process.exitCode = informe.resumen.falla || informe.resumen.ausentes || informe.resumen.fkAusentes || !informe.resumen.repeticionEstable ? 1 : 0;
