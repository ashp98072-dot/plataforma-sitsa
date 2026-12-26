// MIL-ACEL-HOSTINGER-02 (P0-D) — Prueba NEGATIVA y POSITIVA con `next start` real y sesión de ADMINISTRADOR autenticada.
//   modo=productivo   : paquete PRODUCTIVO (artefacto null) con TODO el entorno de homologación puesto y la base sellada → las rutas de laboratorio DEBEN estar cerradas (no 200),
//                       sin banner y sin mensajes del perfil. Un entorno completo + admin NO abre el laboratorio.
//   modo=homologacion : artefacto de homologación con entorno y base correctos → perfil verificado, banner permanente y rutas de laboratorio con 200.
//   modo=hom-credencial-verif / hom-sin-latido / hom-latido-ajeno (HOSTINGER-03B): el web termina (78) si recibe credenciales de la verificadora, si el servicio verificador no publica latido o si el latido no está firmado por él.
//   modo=hom-fallo    : artefacto de homologación con HOM_TOKEN alterado → el proceso TERMINA (fail-closed) y no sirve nada.
// Uso: NEXT_DIR=… CONS_NAV_PORT=… DB_PASSWORD=… HOM_SECRETOS=… HOM_VERIF_CLAVE_PUBLICA=… HOM_TOKEN=… HOM_ARTEFACTO_ID=… node verificar-cierre-laboratorio.mjs <modo>
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { SignJWT } from 'jose';
import { arrancarVerificador, leerEnvArchivo } from './verificador-proceso.mjs';
import { generarClaves, firmarLatido } from '../../hostinger/verificador-hom.mjs';

const modo = process.argv[2], dir = path.resolve(process.env.NEXT_DIR ?? ''), PORT = process.env.CONS_NAV_PORT || '3191', BASE = `http://127.0.0.1:${PORT}`;
assert(['productivo', 'homologacion', 'hom-fallo', 'hom-credencial-verif', 'hom-sin-latido', 'hom-latido-ajeno'].includes(modo), 'modo inválido');
const secret = crypto.randomBytes(32).toString('hex');
const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NODE_OPTIONS: '--max-old-space-size=2048',
  DB_HOST: '127.0.0.1', DB_PORT: process.env.DB_PORT || '3418', DB_USER: 'hom_app', DB_PASSWORD: process.env.DB_PASSWORD, DB_NAME: 'hom_sintetico', AUTH_SECRET: secret,
  MIL_LAB_PERFIL: 'homologacion-servidor', MIL06_ESTADOS_LAB: 'si', FEL_ANULACION_SIMULADA: 'LABORATORIO', HOM_VERIF_CLAVE_PUBLICA: process.env.HOM_VERIF_CLAVE_PUBLICA, HOM_ARTEFACTO_ID: process.env.HOM_ARTEFACTO_ID, HOM_TOKEN: modo === 'hom-fallo' ? '0'.repeat(64) : process.env.HOM_TOKEN,
  MIL07_CXP_ANTICIPOS_LAB: 'si', MIL_CXC_COMPENSACIONES_LAB: 'si', MIL_CXC_CONTROL_CREDITO_LAB: 'si', MIL_CXC_CUOTAS_LAB: 'si', MIL_CXC_CHEQUES_LAB: 'si', MIL_CXC_NOTAS_CONTABLES_LAB: 'si', NOTAS_FISCALES_PUERTO: 'SIMULADO_LABORATORIO' };
// HOSTINGER-03B: el servicio verificador es un proceso APARTE con sus propias credenciales (hom-verificador.env); el web solo recibe la clave pública y la ruta del latido.
const termina = ['hom-fallo', 'hom-credencial-verif', 'hom-sin-latido', 'hom-latido-ajeno'].includes(modo);
let verificador = null, latidoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hom-latido-m-'));
if (modo === 'homologacion' || modo === 'hom-credencial-verif' || modo === 'hom-fallo') { verificador = await arrancarVerificador({ secretos: process.env.HOM_SECRETOS, artefacto: process.env.HOM_ARTEFACTO_ID, intervalo: 60 }); latidoDir = verificador.dir; }
if (modo === 'hom-latido-ajeno') { const otra = generarClaves(); fs.writeFileSync(path.join(latidoDir, 'latido.json'), JSON.stringify(firmarLatido({ artefacto_sha256: crypto.createHash('sha256').update(process.env.HOM_ARTEFACTO_ID).digest('hex'), huella: '0'.repeat(64), ts: Math.floor(Date.now() / 1000), ok: true, fallas: [] }, otra.privada))); }
env.HOM_LATIDO_RUTA = path.join(latidoDir, 'latido.json');
if (modo === 'hom-credencial-verif') Object.assign(env, { HOM_VERIF_USER: 'hom_verif', HOM_VERIF_PASSWORD: 'p'.repeat(24) });
let log = ''; const next = spawn(process.execPath, [path.join(dir, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', PORT], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
next.stdout.on('data', d => { log += d; }); next.stderr.on('data', d => { log += d; });
const salida = new Promise(r => next.once('exit', c => r(c)));
const resultados = [], ok = (n, c, x) => { resultados.push({ n, c: !!c }); console.log(`${c ? 'OK   ' : 'FALLA'} ${n}${c ? '' : ' · ' + JSON.stringify(x ?? '').slice(0, 400)}`); };
try {
  if (termina) {
    const c = await Promise.race([salida, new Promise(r => setTimeout(() => r('sigue'), 90000))]);
    ok(`${modo}: el proceso termina (fail-closed) con código 78`, c === 78, { c });
    const motivo = { 'hom-fallo': /PERFIL RECHAZADO \(fail-closed\).*token/, 'hom-credencial-verif': /PERFIL RECHAZADO \(fail-closed\).*no debe recibir credenciales de la cuenta verificadora/, 'hom-sin-latido': /PERFIL RECHAZADO \(fail-closed\).*latido del servicio verificador ausente/, 'hom-latido-ajeno': /PERFIL RECHAZADO \(fail-closed\).*firma del latido del servicio verificador no es válida/ }[modo];
    ok(`${modo}: el motivo queda registrado`, motivo.test(log), log.slice(-500));
    ok(`${modo}: no sirvió ninguna respuesta`, await fetch(`${BASE}/login`).then(() => false, () => true));
    ok(`${modo}: la contraseña de la verificadora no se imprimió en el registro`, !log.includes('p'.repeat(24)) );
  } else {
    let listo = false; for (let i = 0; i < 90 && !listo; i++) { if (next.exitCode !== null) break; try { await fetch(`${BASE}/login`); listo = true; } catch { await new Promise(r => setTimeout(r, 1000)); } }
    assert(listo, `Next no arrancó (código ${next.exitCode}): ${log.slice(-600)}`);
    const now = Math.floor(Date.now() / 1000);
    const firmar = (id, username, rol, accesoTodas) => new SignJWT({ id, username, sessionId: crypto.randomUUID(), rol, accesoTodas, empresaId: 1, empresaSlug: 'qa', empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3600).sign(new TextEncoder().encode(secret));
    const tokens = { admin: await firmar(7090, 'admin_hom', 'Admin', true), u91: await firmar(91, 'u91', 'Contabilidad', false) };   // administrador sintético y usuario con autorización fiscal (B1)
    const get = async (r, quien = 'admin') => { const x = await fetch(`${BASE}${r}`, { headers: { cookie: `sitsa_session=${tokens[quien]}` }, redirect: 'manual' }); const t = await x.text(); return { status: x.status, noEncontrada: /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND|This page could not be found/.test(t), texto: t.slice(0, 300) }; };   // una página con notFound() en streaming responde 200 con el cuerpo «no encontrada»
    const API = '/api/empresas/qa/contabilidad', rutas = [`${API}/reportes-lab/cartera-mayor?entidad=10`, `${API}/estados-lab?entidad=10`, `${API}/fiscal-lab?entidad=10`, `${API}/conciliacion-lab?entidad=10`, `${API}/importacion-lab?entidad=10`, '/api/empresas/qa/tms/reportes/viajes/finanzas', '/e/qa/contabilidad/estados-lab', '/e/qa/contabilidad/fiscal-lab', '/e/qa/contabilidad/conciliacion-lab', '/e/qa/contabilidad/importacion-lab'];
    const login = await (await fetch(`${BASE}/login`)).text();
    if (modo === 'productivo') {
      for (const quien of ['admin', 'u91']) for (const r of rutas) { const x = await get(r, quien); ok(`productivo + entorno de homologación completo + base sellada + ${quien} autenticado: ${r.split('?')[0]} cerrada`, (x.status !== 200 && x.status < 500 && x.status !== 503) || (x.status === 200 && r.startsWith('/e/') && x.noEncontrada), x); }
      const lab = await get(rutas[0], 'u91'); ok('productivo: la sesión de u91 es válida (un informe de solo lectura permitido SÍ responde 200) y la ruta de laboratorio responde por su guarda', lab.status === 404 || lab.status === 403, lab);
      const lectura = await get(`${API}/reportes-lab/anticipos-clientes?entidad=10`, 'u91'); ok('productivo: control positivo — un informe de solo lectura autorizado (módulo + B1) sí responde 200', lectura.status === 200, lectura);
      ok('productivo: sin banner de homologación', !/HOMOLOGACI[ÓO]N — datos sint/.test(login));
      ok('productivo: el servidor no registró ninguna activación del perfil', !/\[homologacion\]/.test(log), log.slice(-300));
    } else {
      // HOSTINGER-03B — indisponibilidad de las credenciales de la verificadora para el proceso web (entorno real del proceso, línea de comandos y entorno del servicio verificador).
      { const sv = leerEnvArchivo(path.join(process.env.HOM_SECRETOS, 'hom-verificador.env')), proc = (pid, f) => { try { return fs.readFileSync(`/proc/${pid}/${f}`, 'latin1'); } catch { return null; } };
        const envWeb = proc(next.pid, 'environ'), cmdWeb = proc(next.pid, 'cmdline'), envVer = proc(verificador.pid, 'environ'), cmdVer = proc(verificador.pid, 'cmdline');
        ok('homologación: el entorno REAL del proceso web existe y se pudo inspeccionar', envWeb !== null && envWeb.includes('HOM_ARTEFACTO_ID='), { envWeb: envWeb?.length });
        ok('homologación: el proceso web no tiene ninguna variable HOM_VERIF_* de credenciales', envWeb !== null && !/(^|\0)HOM_VERIF_(USER|PASSWORD|CLAVE_PRIVADA)=/.test(envWeb));
        ok('homologación: la contraseña de hom_verif no aparece en el entorno ni en la línea de comandos del proceso web', envWeb !== null && !envWeb.includes(sv.HOM_VERIF_PASSWORD) && !(cmdWeb ?? '').includes(sv.HOM_VERIF_PASSWORD));
        ok('homologación: la clave privada del latido no aparece en el proceso web', envWeb !== null && !envWeb.includes(sv.HOM_VERIF_CLAVE_PRIVADA) && !(cmdWeb ?? '').includes(sv.HOM_VERIF_CLAVE_PRIVADA));
        ok('homologación: el servicio verificador no recibe las credenciales de hom_app, el token ni el secreto de sesión', envVer !== null && !/(^|\0)(DB_PASSWORD|HOM_TOKEN|AUTH_SECRET)=/.test(envVer) && !(cmdVer ?? '').includes(sv.HOM_VERIF_PASSWORD));
      }
      ok('homologación: perfil verificado al arrancar', /perfil homologacion-servidor VERIFICADO/.test(log), log.slice(-400));
      ok('homologación: banner permanente en /login', /HOMOLOGACI(Ó|&Oacute;|&#211;)N/.test(login) || /banner-homologacion/.test(login));
      const x = await get(rutas[0], 'u91'); ok('homologación: ruta de laboratorio abierta (200) para el usuario con autorización fiscal', x.status === 200, x);
      // las páginas *-lab dependen de permisos de módulo que el recorrido de navegador (siguiente paso) prepara; ahí se acreditan abiertas en el artefacto.
      const y = await get(rutas[0], 'admin'); ok('homologación: el administrador sintético existe y la ruta no devuelve 5xx', y.status < 500, y);
    }
  }
} finally { if (next.exitCode === null) next.kill('SIGTERM'); verificador?.detener(); }
const fallas = resultados.filter(r => !r.c); console.log(`${resultados.length - fallas.length}/${resultados.length} comprobaciones`);
process.exit(fallas.length ? 1 : 0);
