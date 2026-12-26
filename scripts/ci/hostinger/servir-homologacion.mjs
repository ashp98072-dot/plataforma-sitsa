// MIL-ACEL-HOSTINGER-03 P0-B — Arranca el artefacto de homologación con `next start` (NODE_ENV=production) con una LISTA BLANCA de variables:
// la configuración de laboratorio REP-SEM (laboratorio-f2.json --perfil=homologacion) + los secretos del perfil (hom-secretos.env). Nada más del entorno de CI.
//   node servir-homologacion.mjs --dir=<paquete compilado> --puerto=3111 --lab=/tmp/rep-lab/laboratorio-f2.json --salida=/tmp/rep-lab
//   node servir-homologacion.mjs --detener --salida=/tmp/rep-lab
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, openSync, existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
const arg = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || 'si']; }));
const salida = arg.salida || '/tmp/rep-lab', pidArchivo = `${salida}/next.pid`;
if (arg.detener) {
  if (existsSync(pidArchivo)) { try { process.kill(-Number(readFileSync(pidArchivo, 'utf8')), 'SIGTERM'); } catch { /* ya terminó */ } unlinkSync(pidArchivo); }
  console.log('servidor detenido'); process.exit(0);
}
const PERMITIDAS = /^(NODE_ENV|NEXT_TELEMETRY_DISABLED|DB_HOST|DB_PORT|DB_USER|DB_PASSWORD|DB_NAME|AUTH_SECRET|REP_SEM_LABORATORIO|REP_SEM_LAB_AUTORIZADOS|FEL_ANULACION_SIMULADA|NOTAS_FISCALES_PUERTO|MIL_LAB_PERFIL|MIL06_ESTADOS_LAB|MIL07_[A-Z_]+|MIL_CXC_[A-Z_]+)$/;
const lab = JSON.parse(readFileSync(arg.lab, 'utf8')).env, sec = Object.fromEntries(readFileSync(`${process.env.HOM_SECRETOS}/hom-secretos.env`, 'utf8').split('\n').filter(Boolean).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_OPTIONS: '--max-old-space-size=3072' };
for (const [k, v] of Object.entries(lab)) if (PERMITIDAS.test(k)) env[k] = v;
Object.assign(env, { NODE_ENV: 'production', HOM_ARTEFACTO_ID: process.env.HOM_ARTEFACTO_ID, HOM_TOKEN: sec.HOM_TOKEN, HOM_VERIF_USER: sec.HOM_VERIF_USER, HOM_VERIF_PASSWORD: sec.HOM_VERIF_PASSWORD, DB_PASSWORD: sec.DB_PASSWORD, AUTH_SECRET: sec.AUTH_SECRET });
if (!env.HOM_ARTEFACTO_ID || !env.HOM_TOKEN) throw new Error('faltan HOM_ARTEFACTO_ID/HOM_TOKEN');
const dir = path.resolve(arg.dir), puerto = arg.puerto || '3111', fd = openSync(`${salida}/next.log`, 'a');
const hijo = spawn(process.execPath, [path.join(dir, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', puerto], { cwd: dir, env, stdio: ['ignore', fd, fd], detached: true });
hijo.unref(); writeFileSync(pidArchivo, String(hijo.pid));
for (let i = 0; i < 120; i++) {
  if (hijo.exitCode !== null) { console.error('Next terminó (fail-closed o error):\n' + readFileSync(`${salida}/next.log`, 'utf8').slice(-1500)); process.exit(1); }
  try { const r = await fetch(`http://127.0.0.1:${puerto}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"username":"x","password":"y"}' }); if (r.status === 401) { console.log(`servidor listo en ${puerto} (pid ${hijo.pid})`); process.exit(0); } } catch { /* aún no */ }
  await new Promise(r => setTimeout(r, 1000));
}
console.error('Next no respondió a tiempo'); process.exit(1);
