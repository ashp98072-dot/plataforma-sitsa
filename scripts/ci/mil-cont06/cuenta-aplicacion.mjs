import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import mysql from 'mysql2/promise';

const lab = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
if (process.platform !== 'win32' || process.env.MIL06_LAB_LOCAL !== 'si') throw Error('Solo laboratorio local explícito.');
const rootIni = readFileSync(`${lab}/cliente-sintetico.ini`, 'utf8');
const rootPassword = /^password=([a-f0-9]{64})$/m.exec(rootIni.replaceAll('\r', ''))?.[1];
if (!rootPassword) throw Error('Credencial administrativa sintética inválida.');
const admin = await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password:rootPassword});
try {
  const [[server]] = await admin.query('SELECT VERSION() version, @@datadir datadir, @@bind_address binding, @@port port');
  const actual = String(server.datadir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase();
  if (!String(server.version).startsWith('11.8.9-MariaDB') || actual !== `${lab}/datos-sinteticos`.toLowerCase() || server.binding !== '127.0.0.1' || Number(server.port) !== 3407) throw Error('Servidor ajeno al laboratorio.');
  const path = `${lab}/aplicacion-sql.ini`;
  const [[account]] = await admin.query("SELECT COUNT(*) n FROM mysql.user WHERE User='mil06_app' AND Host='127.0.0.1'");
  if (!existsSync(path)) {
    if (Number(account.n)) throw Error('Cuenta existente sin credencial del laboratorio; no se modifica.');
    const password = randomBytes(32).toString('hex');
    await admin.query(`CREATE USER 'mil06_app'@'127.0.0.1' IDENTIFIED BY '${password}'`);
    try {
      await admin.query("GRANT SELECT, INSERT, UPDATE, DELETE ON mil06_sintetico.* TO 'mil06_app'@'127.0.0.1'");
      writeFileSync(path, `[client]\nuser=mil06_app\npassword=${password}\n`, {flag:'wx'});
    } catch (error) { await admin.query("DROP USER 'mil06_app'@'127.0.0.1'"); throw error; }
  } else if (!Number(account.n)) throw Error('Falta la cuenta SQL asociada a la credencial existente.');
  // Revalidar también en cada reutilización: una concesión adicional o un rol
  // convertiría la cuenta de aplicación en una autoridad más amplia.
  const [rows] = await admin.query("SHOW GRANTS FOR 'mil06_app'@'127.0.0.1'");
  const grants = rows.map(row => String(Object.values(row)[0]));
  const usage = /^GRANT USAGE ON \*\.\* TO `mil06_app`@`127\.0\.0\.1`(?: IDENTIFIED BY PASSWORD '\*[A-F0-9]+')?$/;
  const data = /^GRANT SELECT, INSERT, UPDATE, DELETE ON `mil06_sintetico`\.\* TO `mil06_app`@`127\.0\.0\.1`$/;
  if (grants.length !== 2 || grants.filter(g => usage.test(g)).length !== 1 || grants.filter(g => data.test(g)).length !== 1) {
    throw Error('La cuenta SQL tiene privilegios inesperados; arranque bloqueado.');
  }
  const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(path,'utf8').replaceAll('\r',''))?.[1];
  if (!password) throw Error('Credencial SQL de aplicación inválida.');
  const app = await mysql.createConnection({host:'127.0.0.1',port:3407,user:'mil06_app',password,database:'mil06_sintetico'});
  try { await app.query('SELECT 1'); } finally { await app.end(); }
  console.log('Cuenta SQL de aplicación disponible para mil06_sintetico.');
} finally { await admin.end(); }
