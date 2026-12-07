// PRICESMART PS-H13 — identidad de un proceso del laboratorio MÁS ALLÁ del PID. Módulo PURO (sin PowerShell, sin red, sin reloj): recibe lo que `inspectProcess` devolvió y lo que se registró al iniciar.
//
// Problema observado (Windows): el PID registrado originalmente para MariaDB (24020) fue reutilizado más tarde por `node_repl.exe` de Codex. Un PID solo identifica a un proceso MIENTRAS vive: al morir, el sistema puede
// entregarlo a otro. El apagado trataba «hay un proceso con ese PID» como «el servidor del laboratorio sigue vivo» (se bloqueó por precaución, lo cual era correcto) y, peor, la app se detenía con `taskkill /PID` sin
// comprobar quién era el dueño actual del PID.
//
// Regla: se registra, junto al PID, la HORA DE CREACIÓN del proceso (inmutable durante su vida) y el nombre del ejecutable. Después:
//   · misma hora de creación y mismo ejecutable        → `same`    (es el proceso del laboratorio)
//   · otra hora de creación u otro ejecutable          → `reused`  (el PID ahora es de OTRO proceso: el original ya no existe; NO se toca el actual)
//   · sin registro (ejecuciones anteriores) o sin dato → `unproven`(no se puede demostrar: se conserva la conducta cautelosa de antes; nunca se asume «reutilizado»)
// Nunca se debilita una guarda: `reused` solo se concluye con evidencia positiva de que la hora de creación DIFIERE de la registrada.
import path from 'node:path';

/** Hora UTC con milisegundos (`AAAA-MM-DDTHH:MM:SS.mmmZ`) a partir del ISO de PowerShell (hasta 7 decimales); `null` si no es un instante válido. */
export function normalizarCreacion(valor) {
  if (typeof valor !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,7}))?Z$/.exec(valor.trim()); if (!m) return null;
  const ms = (m[2] ?? '0').padEnd(3, '0').slice(0, 3); const iso = `${m[1]}.${ms}Z`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}
const nombreExe = (exe) => (typeof exe === 'string' && exe ? path.win32.basename(exe).toLowerCase() : null);

/** Huella a registrar al iniciar un proceso del laboratorio, o `null` si no hay datos suficientes (entonces NO se registra nada: no se inventa). */
export function huellaDe(info) {
  const created = normalizarCreacion(info?.created); const exe = nombreExe(info?.exe);
  return created && exe && Number.isInteger(info?.pid) ? { pid: info.pid, created, exe } : null;
}

/** Compara el proceso que hoy tiene el PID (`info`, de inspectProcess presente) con la huella registrada. */
export function verificarIdentidad(info, registrada) {
  const reg = registrada && normalizarCreacion(registrada.created) && nombreExe(registrada.exe) && Number.isInteger(registrada.pid) ? registrada : null;
  if (!reg) return { estado: 'unproven', motivo: 'sin huella registrada (ejecución anterior)' };
  if (!info || info.pid !== reg.pid) return { estado: 'unproven', motivo: 'el proceso consultado no corresponde al PID registrado' };
  const actual = normalizarCreacion(info.created); const exe = nombreExe(info.exe);
  if (!actual || !exe) return { estado: 'unproven', motivo: 'no se pudo leer la hora de creación o el ejecutable del proceso actual' };
  if (actual !== normalizarCreacion(reg.created)) return { estado: 'reused', motivo: 'la hora de creación difiere de la registrada', ejecutableActual: exe };
  if (exe !== nombreExe(reg.exe)) return { estado: 'reused', motivo: 'el ejecutable difiere del registrado', ejecutableActual: exe };
  return { estado: 'same' };
}

/** Respaldo SOLO para la app de ejecuciones SIN huella: node.exe ejecutando `next` con el puerto registrado. Nunca por nombre solo. */
export function pareceAppDelLaboratorio(info, puerto) {
  if (!info || nombreExe(info.exe) !== 'node.exe' || typeof info.cmd !== 'string' || !Number.isInteger(puerto)) return false;
  return /[\\/]next[\\/]dist[\\/]bin[\\/]next/i.test(info.cmd) && new RegExp(`--port\\s+${puerto}(\\s|$)`).test(info.cmd);
}
