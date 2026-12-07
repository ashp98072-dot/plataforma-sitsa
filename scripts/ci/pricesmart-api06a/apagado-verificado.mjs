// PRICESMART PS-H13 — apagado del laboratorio con identidad de proceso verificada (más allá del PID). Las dependencias (consulta de procesos, taskkill, espera) son INYECTABLES para probarlo sin Windows.
// Reglas: (1) nunca se detiene un proceso que no se demuestre del laboratorio; (2) un PID reutilizado por otro proceso NO se toca y NO cuenta como «el servidor sigue vivo»; (3) sin huella registrada (ejecuciones
// anteriores) se conserva la conducta cautelosa: ausente solo si el sistema lo confirma, vivo en cualquier otro caso; (4) «reutilizado» exige además que ningún proceso mencione ya el directorio de ejecución.
import cp from 'node:child_process';
import { huellaDe, pareceAppDelLaboratorio, verificarIdentidad } from './identidad-proceso.mjs';
import { inspectProcess, processesReferencing } from './procinfo.mjs';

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
