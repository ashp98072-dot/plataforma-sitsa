// Solo laboratorio propio, datos sintéticos y localhost; no carga .env.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import cp from 'node:child_process';
import net from 'node:net';
import mysql from 'mysql2/promise';

if (process.platform !== 'win32' || process.argv[2] !== '--run-isolated') throw Error('MODO_EXPLICITO_REQUERIDO');
const repo = process.cwd();
const basedir = path.resolve(repo, '../.lab-runtime/mariadb-11.8.9-winx64');
const bin = path.join(basedir, 'bin/mariadbd.exe');
const hash = crypto.createHash('sha256').update(fs.readFileSync(bin)).digest('hex');
if (hash !== 'de2c4350e36bcdff6a18b614a21701a8a827509f44f51274411bb52a2849f9e5') throw Error('MOTOR_NO_VERIFICADO');
const port = 3407;
await new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(port, '127.0.0.1', () => s.close(resolve)); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mil-cont02b-'));
const data = path.join(dir, 'data');
const env = { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: os.tmpdir(), TMP: os.tmpdir(), PATH: `${path.join(basedir, 'bin')};${process.env.SystemRoot}/System32` };
const ini = path.join(dir, 'init.ini');
fs.writeFileSync(ini, '[mysqld]\r\nskip-networking=ON\r\n', { flag: 'wx' });
const init = cp.spawnSync(path.join(basedir, 'bin/mariadb-install-db.exe'), [`--datadir=${data}`, '--skip-networking', `--config=${ini}`], { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
if (init.status !== 0) throw Error(`INICIALIZACION_FALLIDA: ${init.stderr}`);
const child = cp.spawn(bin, ['--no-defaults', `--basedir=${basedir}`, `--datadir=${data}`, `--pid-file=${path.join(dir, 'server.pid')}`, '--bind-address=127.0.0.1', `--port=${port}`, '--innodb-buffer-pool-size=64M', '--console'], { cwd: dir, env, windowsHide: true, stdio: 'ignore' });
let c, verified = false;
try {
  for (let i = 0; i < 60 && !c; i++) {
    if (child.exitCode !== null) throw Error('SERVIDOR_TERMINADO');
    try { c = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', password: '', connectTimeout: 500 }); }
    catch { await new Promise(r => setTimeout(r, 500)); }
  }
  if (!c) throw Error('TIEMPO_ESPERA');
  const [r] = await c.query('SELECT VERSION() AS version, @@datadir AS datadir');
  if (!String(r[0].version).includes('11.8.9') || path.resolve(r[0].datadir).toLowerCase() !== path.resolve(data).toLowerCase()) throw Error('IDENTIDAD_INCORRECTA');
  verified = true;
  const test = cp.spawnSync(process.execPath, [path.resolve(repo, 'node_modules/vitest/vitest.mjs'), 'run', 'src/lib/contabilidad/cxp/cxp-m3a.db.test.ts', '--no-file-parallelism', '--reporter=dot'], { cwd: repo, env: { ...env, LIQ_TEST_DB_PORT: String(port), NODE_ENV: 'test' }, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  process.stdout.write(test.stdout ?? ''); process.stderr.write(test.stderr ?? '');
  if (test.status !== 0) throw Error(`TESTS_FALLIDOS_${test.status}`);
  console.log(`Motor ${r[0].version}; SHA256 ${hash}; laboratorio propio ${dir}`);
} finally {
  if (c && verified) { try { await c.query('SHUTDOWN'); } catch { /* la conexión puede cerrarse al apagar */ } }
  c?.destroy();
  if (!verified && child.exitCode === null) child.kill();
  if (child.exitCode === null) await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 10000))]);
  if (child.exitCode === null) { child.kill(); throw Error('CIERRE_NO_CONFIRMADO'); }
  const root = path.resolve(os.tmpdir());
  if (path.dirname(path.resolve(dir)).toLowerCase() !== root.toLowerCase() || !path.basename(dir).startsWith('mil-cont02b-')) throw Error('RUTA_TEMPORAL_NO_SEGURA');
  fs.rmSync(dir, { recursive: true, force: false, maxRetries: 5, retryDelay: 200 });
  console.log('Servidor detenido y directorio temporal propio eliminado.');
}
