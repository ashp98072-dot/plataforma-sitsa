// MIL-ACEL-HOSTINGER-03B — Lanzador (CI / pruebas) del SERVICIO VERIFICADOR independiente. Lo arranca el orquestador, NO el proceso web: el servicio recibe sus credenciales
// SOLO desde `hom-verificador.env` (archivo propio, 0600) y un entorno mínimo; el web recibe únicamente la clave pública y la ruta del latido.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, openSync, writeFileSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const leerEnvArchivo = (ruta) => Object.fromEntries(readFileSync(ruta, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

/** Arranca el verificador y espera un latido OK. Devuelve { dir, ruta, pid, detener() }. `registro` (opcional) = archivo donde guardar su pid para detenerlo después. */
export async function arrancarVerificador({ secretos, artefacto, intervalo = 120, dir, registro, log } = {}) {
  if (!secretos || !artefacto) throw new Error('arrancarVerificador exige secretos y artefacto');
  const latidoDir = dir ?? mkdtempSync(path.join(os.tmpdir(), 'hom-latido-'));
  const salida = openSync(log ?? path.join(latidoDir, 'verificador.log'), 'a');
  const hijo = spawn(process.execPath, [path.join(RAIZ, 'scripts/hostinger/verificador-hom.mjs'), `--env=${path.join(secretos, 'hom-verificador.env')}`, `--latido=${latidoDir}`, `--artefacto=${artefacto}`, `--intervalo=${intervalo}`],
    { env: { PATH: process.env.PATH, HOME: process.env.HOME }, stdio: ['ignore', salida, salida], detached: true });
  hijo.unref();
  if (registro) writeFileSync(registro, String(hijo.pid));
  const ruta = path.join(latidoDir, 'latido.json');
  for (let i = 0; i < 90; i++) {
    if (hijo.exitCode !== null) throw new Error(`el verificador terminó (${hijo.exitCode}): ${readFileSync(path.join(latidoDir, 'verificador.log'), 'utf8').slice(-600)}`);
    if (existsSync(ruta)) { try { if (JSON.parse(readFileSync(ruta, 'utf8')).ok === true) break; throw new Error(`el verificador publicó un latido NO ok: ${readFileSync(path.join(latidoDir, 'verificador.log'), 'utf8').slice(-600)}`); } catch (e) { if (/NO ok/.test(e.message)) throw e; } }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (!existsSync(ruta)) throw new Error('el verificador no publicó latido a tiempo');
  const detener = () => { try { process.kill(-hijo.pid, 'SIGTERM'); } catch { /* ya terminó */ } if (registro && existsSync(registro)) unlinkSync(registro); };
  return { dir: latidoDir, ruta, pid: hijo.pid, detener };
}
export function detenerPorRegistro(registro) {
  if (existsSync(registro)) { try { process.kill(-Number(readFileSync(registro, 'utf8')), 'SIGTERM'); } catch { /* ya terminó */ } unlinkSync(registro); }
}
