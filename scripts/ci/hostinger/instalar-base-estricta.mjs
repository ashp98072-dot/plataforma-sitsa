// MIL-ACEL-HOSTINGER-02 (P0-D) — Instala el esquema consolidado en una base desechable con el instalador existente, ESTRICTO: sin `--force`, sin `|| true`;
// cualquier error SQL o verificación fallida termina con código ≠ 0. Imprime el nombre de la base. Solo CI (mariadb en 127.0.0.1, root sin contraseña).
import crypto from 'node:crypto';
import { instalarConsolidado } from '../integracion/instalador-consolidado.mjs';
import { verificarInforme } from '../../hostinger/homologacion-servidor.mjs';
const [puerto, usuario, clave] = [Number(process.argv[2] || 3306), process.argv[3] || 'hst_ci', process.argv[4] || 'ci-desechable'];
if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Solo en GitHub Actions');
const db = `cons_${crypto.randomBytes(8).toString('hex')}`;
const informe = await instalarConsolidado({ conf: { host: '127.0.0.1', port: puerto }, db, crearBase: true, conservar: true, verificar: true, repetir: false, exigir1189: true });
const problemas = verificarInforme(informe);
if (problemas.length) { console.error('Instalación con fallas:\n  - ' + problemas.join('\n  - ')); process.exit(1); }
const mysql = (await import('mysql2/promise')).default, c = await mysql.createConnection({ host: '127.0.0.1', port: puerto, user: 'root', password: '' });
await c.query(`CREATE USER IF NOT EXISTS ?@'%' IDENTIFIED BY ?`, [usuario, clave]);
await c.query(`GRANT ALL ON \`${db}\`.* TO ?@'%'`, [usuario]); await c.end();
console.log(db);
