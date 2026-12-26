// MIL-ACEL-HOSTINGER-02 (P0-D) — Prueba NEGATIVA y POSITIVA con `next start` real y sesión de ADMINISTRADOR autenticada.
//   modo=productivo   : paquete PRODUCTIVO (artefacto null) con TODO el entorno de homologación puesto y la base sellada → las rutas de laboratorio DEBEN estar cerradas (no 200),
//                       sin banner y sin mensajes del perfil. Un entorno completo + admin NO abre el laboratorio.
//   modo=homologacion : artefacto de homologación con entorno y base correctos → perfil verificado, banner permanente y rutas de laboratorio con 200.
//   modo=hom-fallo    : artefacto de homologación con HOM_TOKEN alterado → el proceso TERMINA (fail-closed) y no sirve nada.
// Uso: NEXT_DIR=… CONS_NAV_PORT=… DB_PASSWORD=… HOM_VERIF_PASSWORD=… HOM_TOKEN=… HOM_ARTEFACTO_ID=… node verificar-cierre-laboratorio.mjs <modo>
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { SignJWT } from 'jose';

const modo = process.argv[2], dir = path.resolve(process.env.NEXT_DIR ?? ''), PORT = process.env.CONS_NAV_PORT || '3191', BASE = `http://127.0.0.1:${PORT}`;
assert(['productivo', 'homologacion', 'hom-fallo'].includes(modo), 'modo inválido');
const secret = crypto.randomBytes(32).toString('hex');
const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NODE_OPTIONS: '--max-old-space-size=2048',
  DB_HOST: '127.0.0.1', DB_PORT: process.env.DB_PORT || '3418', DB_USER: 'hom_app', DB_PASSWORD: process.env.DB_PASSWORD, DB_NAME: 'hom_sintetico', AUTH_SECRET: secret,
  MIL_LAB_PERFIL: 'homologacion-servidor', MIL06_ESTADOS_LAB: 'si', FEL_ANULACION_SIMULADA: 'LABORATORIO', HOM_VERIF_USER: 'hom_verif', HOM_VERIF_PASSWORD: process.env.HOM_VERIF_PASSWORD, HOM_ARTEFACTO_ID: process.env.HOM_ARTEFACTO_ID, HOM_TOKEN: modo === 'hom-fallo' ? '0'.repeat(64) : process.env.HOM_TOKEN,
  MIL07_CXP_ANTICIPOS_LAB: 'si', MIL_CXC_COMPENSACIONES_LAB: 'si', MIL_CXC_CONTROL_CREDITO_LAB: 'si', MIL_CXC_CUOTAS_LAB: 'si', MIL_CXC_CHEQUES_LAB: 'si', MIL_CXC_NOTAS_CONTABLES_LAB: 'si', NOTAS_FISCALES_PUERTO: 'SIMULADO_LABORATORIO' };
let log = ''; const next = spawn(process.execPath, [path.join(dir, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', PORT], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
next.stdout.on('data', d => { log += d; }); next.stderr.on('data', d => { log += d; });
const salida = new Promise(r => next.once('exit', c => r(c)));
const resultados = [], ok = (n, c, x) => { resultados.push({ n, c: !!c }); console.log(`${c ? 'OK   ' : 'FALLA'} ${n}${c ? '' : ' · ' + JSON.stringify(x ?? '').slice(0, 400)}`); };
try {
  if (modo === 'hom-fallo') {
    const c = await Promise.race([salida, new Promise(r => setTimeout(() => r('sigue'), 90000))]);
    ok('hom-fallo: el proceso termina (fail-closed) con código 78', c === 78, { c });
    ok('hom-fallo: el motivo queda registrado', /PERFIL RECHAZADO \(fail-closed\).*token/.test(log), log.slice(-500));
    ok('hom-fallo: no sirvió ninguna respuesta', await fetch(`${BASE}/login`).then(() => false, () => true));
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
      ok('homologación: perfil verificado al arrancar', /perfil homologacion-servidor VERIFICADO/.test(log), log.slice(-400));
      ok('homologación: banner permanente en /login', /HOMOLOGACI(Ó|&Oacute;|&#211;)N/.test(login) || /banner-homologacion/.test(login));
      const x = await get(rutas[0], 'u91'); ok('homologación: ruta de laboratorio abierta (200) para el usuario con autorización fiscal', x.status === 200, x);
      // las páginas *-lab dependen de permisos de módulo que el recorrido de navegador (siguiente paso) prepara; ahí se acreditan abiertas en el artefacto.
      const y = await get(rutas[0], 'admin'); ok('homologación: el administrador sintético existe y la ruta no devuelve 5xx', y.status < 500, y);
    }
  }
} finally { if (next.exitCode === null) next.kill('SIGTERM'); }
const fallas = resultados.filter(r => !r.c); console.log(`${resultados.length - fallas.length}/${resultados.length} comprobaciones`);
process.exit(fallas.length ? 1 : 0);
