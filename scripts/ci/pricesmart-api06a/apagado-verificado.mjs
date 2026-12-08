// PRICESMART PS-H13 — apagado del laboratorio con identidad de proceso verificada (más allá del PID). Las dependencias (consulta de procesos, taskkill, espera) son INYECTABLES para probarlo sin Windows.
// Reglas: (1) nunca se detiene un proceso que no se demuestre del laboratorio; (2) un PID reutilizado por otro proceso NO se toca y NO cuenta como «el servidor sigue vivo»; (3) sin huella registrada (ejecuciones
// anteriores) se conserva la conducta cautelosa: ausente solo si el sistema lo confirma, vivo en cualquier otro caso; (4) «reutilizado» exige además que ningún proceso mencione ya el directorio de ejecución.
import cp from 'node:child_process';
import { huellaDe, pareceAppDelLaboratorio, verificarIdentidad } from './identidad-proceso.mjs';
import { descendantsOf, inspectPort, inspectProcess, processesReferencing } from './procinfo.mjs';

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Registra la huella (PID + hora de creación + ejecutable) de un proceso recién lanzado; `null` si no se pudo leer (no se inventa). */
export async function registrarHuella(pid, deps = {}) {
  const inspect = deps.inspect ?? inspectProcess; const wait = deps.wait ?? dormir;
  for (let i = 0; i < (deps.intentos ?? 20); i++) { const s = inspect(pid); if (s.state === 'present') return huellaDe(s.info); await wait(deps.esperaMs ?? 250); }
  return null;
}

/** Detiene la app SOLO si el PID sigue siendo el de la app del laboratorio. */
export function detenerApp(state, deps = {}) {
  const inspect = deps.inspect ?? inspectProcess; const taskkill = deps.taskkill ?? ((pid) => cp.spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }));
  const pid = state.app?.pid; if (!pid) return { accion: 'sin app', detenida: false };
  const s = inspect(pid);
  if (s.state === 'absent') return { accion: 'ya ausente', detenida: false };
  if (s.state !== 'present') return { accion: `no verificable (${s.reason ?? s.state}); NO se detiene`, detenida: false };
  const id = verificarIdentidad(s.info, state.ident?.app);
  if (id.estado === 'reused') return { accion: 'el PID fue reutilizado por otro proceso; NO se toca (la app original ya no existe)', detenida: false, pidReutilizado: true, ejecutableActual: id.ejecutableActual };
  const propia = id.estado === 'same' || (id.estado === 'unproven' && pareceAppDelLaboratorio(s.info, state.app.port));
  if (!propia) return { accion: 'el PID no se demostró de la app del laboratorio; NO se detiene', detenida: false };
  taskkill(pid); return { accion: id.estado === 'same' ? 'detenida (identidad verificada)' : 'detenida (identidad verificada por línea de comandos; sin huella registrada)', detenida: true };
}

/**
 * H29 — ¿se ACREDITÓ que la app anterior ya no existe? `restart-app` solo puede arrancar otro servidor si la respuesta es `ok: true`. Falla CERRADO: cualquier duda (proceso no verificable, PID no demostrado
 * como de la app, consulta de puertos o de descendientes que no se pudo completar, puerto aún ocupado, proceso aún vivo tras la espera) devuelve `ok: false` y NO se arranca nada.
 * `previa` es el resultado de `detenerApp(state)`. Una app que ya no existía solo se acepta si su puerto registrado está libre (un hijo huérfano de `next dev` puede seguir escuchando y con el pool abierto).
 * @returns {Promise<{ ok: boolean, motivo?: string, evidencia?: string }>}
 */
export async function acreditarDetencionApp(state, previa, deps = {}) {
  const inspect = deps.inspect ?? inspectProcess; const port = deps.port ?? ((p) => inspectPort(p, undefined, { ignoreTimeWait: true }));
  const descendants = deps.descendants ?? descendantsOf; const wait = deps.wait ?? dormir; const intentos = deps.intentos ?? 20; const esperaMs = deps.esperaMs ?? 500;
  const pid = state.app?.pid; const puerto = state.app?.port; const no = (motivo) => ({ ok: false, motivo });
  const puertoLibre = () => {
    if (!Number.isInteger(puerto)) return { ok: true, nota: 'sin puerto registrado' };
    const r = port(puerto);
    return r.state === 'free' ? { ok: true } : { ok: false, motivo: r.state === 'busy' ? `el puerto ${puerto} de la app anterior sigue ocupado (¿proceso huérfano?)` : `no se pudo comprobar el puerto ${puerto} (${r.reason ?? r.state})` };
  };
  if (previa.accion === 'sin app') { const l = puertoLibre(); return l.ok ? { ok: true, evidencia: 'el estado no registra app anterior' } : no(l.motivo); }
  if (previa.accion === 'ya ausente' || previa.pidReutilizado === true) {
    const l = puertoLibre(); return l.ok ? { ok: true, evidencia: previa.accion === 'ya ausente' ? 'PID ausente y puerto libre' : 'el PID fue reutilizado por otro proceso (la app original ya no existe) y el puerto está libre' } : no(l.motivo);
  }
  if (previa.detenida !== true) return no(`la app anterior NO se detuvo: ${previa.accion}`);
  // Se pidió detenerla: esperar a que el sistema lo confirme (proceso, descendientes y puerto), con cota.
  let ultimo = 'sin comprobar';
  for (let i = 0; i < intentos; i++) {
    const s = inspect(pid);
    if (s.state === 'present') { const id = verificarIdentidad(s.info, state.ident?.app); if (id.estado !== 'reused') { ultimo = `el proceso ${pid} sigue vivo`; await wait(esperaMs); continue; } }
    else if (s.state !== 'absent') { ultimo = `no se pudo verificar el proceso ${pid} (${s.reason ?? s.state})`; await wait(esperaMs); continue; }
    const d = descendants(pid);
    if (d.state === 'present') { ultimo = `quedan procesos descendientes de ${pid}: ${d.procs.map((x) => x.pid).join(', ')}`; await wait(esperaMs); continue; }
    if (d.state !== 'none') { ultimo = `no se pudo comprobar los descendientes (${d.reason ?? d.state})`; await wait(esperaMs); continue; }
    const l = puertoLibre(); if (!l.ok) { ultimo = l.motivo; await wait(esperaMs); continue; }
    return { ok: true, evidencia: 'proceso ausente, sin descendientes y puerto libre' };
  }
  return no(`no se acreditó la detención de la app anterior: ${ultimo}`);
}

/** Estado del servidor MariaDB del laboratorio: `absent` | `present` | `unknown`. Un PID reutilizado cuenta como `absent` SOLO con huella registrada que lo demuestre y sin procesos que mencionen el directorio de ejecución. */
export function estadoServidor(state, deps = {}) {
  const inspect = deps.inspect ?? inspectProcess; const referencing = deps.referencing ?? processesReferencing;
  const s = inspect(state.m.pid);
  if (s.state === 'absent') return { estado: 'absent' };
  if (s.state !== 'present') return { estado: 'unknown', motivo: s.reason ?? s.state };
  const id = verificarIdentidad(s.info, state.ident?.db);
  if (id.estado !== 'reused') return { estado: 'present', identidad: id.estado };
  const r = referencing(state.m.runDir);
  if (r.state !== 'none') return { estado: r.state === 'present' ? 'present' : 'unknown', motivo: r.state === 'present' ? 'otro proceso aún menciona el directorio de ejecución' : (r.reason ?? 'no se pudo comprobar'), identidad: 'reused' };
  return { estado: 'absent', pidReutilizado: true, ejecutableActual: id.ejecutableActual };
}
