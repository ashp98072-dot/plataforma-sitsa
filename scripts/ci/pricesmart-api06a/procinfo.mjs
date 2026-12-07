// PRICESMART-API-06A (AUD-01/AUD-02) — consultas de procesos/puertos de solo lectura con estado EXPLÍCITO y terminación verificada.
// Principio: toda consulta devuelve 'absent' | 'present' | 'unknown' (o 'free' | 'busy' | 'unknown'). Un fallo, una salida incompleta o ilegible es SIEMPRE 'unknown',
// nunca "ausente". Quien decide borrar o terminar algo debe exigir un estado demostrado. `runPs` es inyectable para poder probar los fallos sin PowerShell real.
import cp from 'node:child_process';

export function defaultRunPs(script, timeout = 20000) {
  const r = cp.spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout });
  return { status: r.status, signal: r.signal, error: r.error, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
// Cualquier excepción de PowerShell/CIM termina con código 3 y mensaje en stderr; nunca se confunde con "no hay resultados".
const wrap = (body) => `$ErrorActionPreference='Stop'; try { ${body} } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 3 }`;

function parseRun(r) {
  if (!r) return { ok: false, reason: 'sin resultado de la consulta' };
  if (r.error) return { ok: false, reason: `error al lanzar PowerShell: ${r.error.code ?? r.error.message}` };
  if (r.signal) return { ok: false, reason: `consulta interrumpida por ${r.signal}` };
  if (r.status !== 0) return { ok: false, reason: `consulta fallida (código ${r.status})` };
  try { return { ok: true, value: JSON.parse(String(r.stdout).trim()) }; } catch { return { ok: false, reason: 'salida de la consulta no es JSON' }; }
}
const asArray = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const validPid = (pid) => Number.isInteger(pid) && pid > 0 && pid < 2 ** 31;

/** Proceso por PID: absent (consulta correcta y no existe) / present (con ejecutable y línea de comandos completos) / unknown. */
export function classifyProcess(r, pid) {
  const p = parseRun(r); if (!p.ok) return { state: 'unknown', reason: p.reason };
  const v = p.value;
  if (v && v.found === false) return { state: 'absent' };
  // PS-H13: `created` (hora de creación UTC del proceso) es información ADICIONAL al PID para distinguir un PID reutilizado; si la consulta no la trae queda sin definir (no se inventa).
  if (v && v.found === true && Number(v.pid) === pid && typeof v.exe === 'string' && v.exe && typeof v.cmd === 'string' && v.cmd) return { state: 'present', info: { pid, exe: v.exe, cmd: v.cmd, ...(typeof v.created === 'string' && v.created ? { created: v.created } : {}) } };
  return { state: 'unknown', reason: 'registro de proceso incompleto o inesperado (¿acceso denegado?)' };
}
export function inspectProcess(pid, runPs = defaultRunPs) {
  if (!validPid(pid)) return { state: 'unknown', reason: 'PID inválido' };
  const body = `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($null -eq $p) { '{"found":false}' } else { [pscustomobject]@{found=$true;pid=[int]$p.ProcessId;exe=$p.ExecutablePath;cmd=$p.CommandLine;created=$(if ($p.CreationDate) { $p.CreationDate.ToUniversalTime().ToString('o') } else { $null })} | ConvertTo-Json -Compress }`;
  return classifyProcess(runPs(wrap(body)), pid);
}

/** Sockets en escucha de un PID. La lista global debe ser no vacía (una lista vacía indica una consulta rota, no "sin sockets"). */
export function classifyListeners(r) {
  const p = parseRun(r); if (!p.ok) return { state: 'unknown', reason: p.reason };
  const v = p.value;
  if (!v || v.ok !== true || !Number.isInteger(v.total) || v.total <= 0) return { state: 'unknown', reason: 'lista global de sockets vacía o inválida' };
  const list = asArray(v.listeners);
  if (list.some((l) => typeof l.address !== 'string' || !Number.isInteger(l.port))) return { state: 'unknown', reason: 'socket incompleto' };
  return { state: 'known', listeners: list.map((l) => ({ address: l.address, port: l.port })) };
}
export function listenersOfPid(pid, runPs = defaultRunPs) {
  if (!validPid(pid)) return { state: 'unknown', reason: 'PID inválido' };
  const body = `$all = @(Get-NetTCPConnection -State Listen); $mine = @($all | Where-Object { $_.OwningProcess -eq ${pid} } | ForEach-Object { [pscustomobject]@{address=[string]$_.LocalAddress;port=[int]$_.LocalPort} }); [pscustomobject]@{ok=$true;total=$all.Count;listeners=$mine} | ConvertTo-Json -Compress -Depth 4`;
  const r = classifyListeners(runPs(wrap(body)));
  return r.state === 'known' ? { state: 'known', listeners: r.listeners.map((l) => ({ pid, ...l })) } : r;
}

/** Recuento verificado (la lista global debe ser no vacía): known{count} / unknown. */
export function classifyCount(r) {
  const p = parseRun(r); if (!p.ok) return { state: 'unknown', reason: p.reason };
  const v = p.value;
  if (!v || v.ok !== true || !Number.isInteger(v.total) || v.total <= 0 || !Number.isInteger(v.count) || v.count < 0) return { state: 'unknown', reason: 'consulta incompleta' };
  return { state: 'known', count: v.count };
}
/**
 * Puerto: free / busy / unknown. `count` = conexiones del puerto que NO están en TimeWait; `timeWait` = las que sí (sin propietario: restos de conexiones ya cerradas).
 * Modo estricto (por defecto, selección de puerto): cualquier socket lo ocupa. Con `ignoreTimeWait` (prueba de cierre): los TimeWait no cuentan,
 * porque tras un apagado correcto quedan sockets TimeWait sin proceso y sin escucha (ejecución 2). Una consulta incompleta (sin `timeWait` entero) es 'unknown'.
 */
export function classifyPort(r, opts = {}) {
  const p = parseRun(r); if (!p.ok) return { state: 'unknown', reason: p.reason };
  const v = p.value;
  if (!v || v.ok !== true || !Number.isInteger(v.total) || v.total <= 0 || !Number.isInteger(v.count) || v.count < 0 || !Number.isInteger(v.timeWait) || v.timeWait < 0) return { state: 'unknown', reason: 'consulta de puerto incompleta' };
  const busy = v.count > 0 || (opts.ignoreTimeWait !== true && v.timeWait > 0);
  return { state: busy ? 'busy' : 'free', count: v.count, timeWait: v.timeWait };
}
export function inspectPort(port, runPs = defaultRunPs, opts = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { state: 'unknown', reason: 'puerto inválido' };
  const body = `$all = @(Get-NetTCPConnection); $mine = @($all | Where-Object { $_.LocalPort -eq ${port} }); [pscustomobject]@{ok=$true;total=$all.Count;count=@($mine | Where-Object { $_.State -ne 'TimeWait' }).Count;timeWait=@($mine | Where-Object { $_.State -eq 'TimeWait' }).Count} | ConvertTo-Json -Compress`;
  return classifyPort(runPs(wrap(body)), opts);
}

/** Descendientes (vivos) de un PID raíz. none / present / unknown. */
export function classifyDescendants(r) {
  const p = parseRun(r); if (!p.ok) return { state: 'unknown', reason: p.reason };
  const v = p.value;
  if (!v || v.ok !== true || !Number.isInteger(v.total) || v.total < 5) return { state: 'unknown', reason: 'lista global de procesos incompleta' };
  const procs = asArray(v.procs);
  if (procs.some((x) => !Number.isInteger(x.pid))) return { state: 'unknown', reason: 'proceso descendiente incompleto' };
  return procs.length === 0 ? { state: 'none' } : { state: 'present', procs: procs.map((x) => ({ pid: x.pid, exe: x.exe ?? '', cmd: x.cmd ?? '' })) };
}
export function descendantsOf(rootPid, runPs = defaultRunPs) {
  if (!validPid(rootPid)) return { state: 'unknown', reason: 'PID inválido' };
  const body = `$all = @(Get-CimInstance Win32_Process); $ids = @{}; $ids[${rootPid}] = $true; $out = @(); $grew = $true; while ($grew) { $grew = $false; foreach ($q in $all) { if ([int]$q.ProcessId -eq $PID) { continue }; if ($ids.ContainsKey([int]$q.ParentProcessId) -and -not $ids.ContainsKey([int]$q.ProcessId)) { $ids[[int]$q.ProcessId] = $true; $out += [pscustomobject]@{pid=[int]$q.ProcessId;exe=$q.ExecutablePath;cmd=$q.CommandLine}; $grew = $true } } }; [pscustomobject]@{ok=$true;total=$all.Count;procs=$out} | ConvertTo-Json -Compress -Depth 4`;
  return classifyDescendants(runPs(wrap(body)));
}
/** PS-H13: procesos vivos cuya línea de comandos menciona un directorio de ejecución (único y aleatorio por ejecución). none / present / unknown (misma validación de lista global que los descendientes). */
export function processesReferencing(dir, runPs = defaultRunPs) {
  if (typeof dir !== 'string' || !/^[A-Za-z]:\\[^'"`$\r\n]{8,240}$/.test(dir)) return { state: 'unknown', reason: 'directorio inválido' };
  const lit = dir.replace(/'/g, "''");
  const body = `$all = @(Get-CimInstance Win32_Process); $mine = @($all | Where-Object { [int]$_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.IndexOf('${lit}', [StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { [pscustomobject]@{pid=[int]$_.ProcessId;exe=$_.ExecutablePath;cmd=$_.CommandLine} }); [pscustomobject]@{ok=$true;total=$all.Count;procs=$mine} | ConvertTo-Json -Compress -Depth 4`;
  return classifyDescendants(runPs(wrap(body)));
}
/** Cuenta de procesos por nombre (preflight). */
export function countProcessesNamed(name, runPs = defaultRunPs) {
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) return { state: 'unknown', reason: 'nombre inválido' };
  const body = `$all = @(Get-Process); [pscustomobject]@{ok=$true;total=$all.Count;count=@($all | Where-Object { $_.ProcessName -eq '${name}' }).Count} | ConvertTo-Json -Compress`;
  return classifyCount(runPs(wrap(body)));
}

/** Terminación VERIFICADA: solo se termina un proceso cuya identidad se demuestra y que pertenece al laboratorio. Nunca por nombre. */
export async function terminateVerified(child, belongs, label, deps = {}) {
  const inspect = deps.inspect ?? inspectProcess; const wait = deps.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const exited = () => (child.exitCode !== null && child.exitCode !== undefined) || Boolean(child.signalCode);
  if (exited()) return { done: true, how: 'ya había terminado' };
  const s = inspect(child.pid);
  if (s.state === 'absent') return { done: true, how: 'ausente según el sistema' };
  if (s.state !== 'present') return { done: false, reason: `${label}: estado del proceso no verificable (${s.reason ?? s.state}); NO se termina` };
  if (!belongs(s.info)) return { done: false, reason: `${label}: el proceso ${child.pid} no pertenece al laboratorio; NO se termina` };
  child.kill();
  for (let i = 0; i < 40 && !exited(); i++) await wait(250);
  if (!exited()) { child.kill('SIGKILL'); for (let i = 0; i < 20 && !exited(); i++) await wait(250); }
  return exited() ? { done: true, how: 'terminado tras verificar identidad' } : { done: false, reason: `${label}: el proceso no terminó` };
}

/** Terminación VERIFICADA de un proceso sin manejador (descendiente huérfano): se re-inspecciona, debe pertenecer al laboratorio y solo entonces se termina por PID. */
export async function terminateStray(proc, belongs, deps = {}) {
  const inspect = deps.inspect ?? inspectProcess; const kill = deps.kill ?? ((pid) => process.kill(pid)); const wait = deps.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const s = inspect(proc.pid);
  if (s.state === 'absent') return { done: true };
  if (s.state !== 'present') return { done: false, reason: `proceso ${proc.pid}: estado no verificable (${s.reason ?? s.state}); NO se termina` };
  if (!belongs(s.info)) return { done: false, reason: `proceso ${proc.pid}: no pertenece al laboratorio; NO se termina` };
  kill(proc.pid);
  for (let i = 0; i < 20; i++) {
    await wait(250);
    const t = inspect(proc.pid);
    if (t.state === 'absent') return { done: true };
    if (t.state === 'unknown') return { done: false, reason: `proceso ${proc.pid}: no se pudo comprobar su terminación` };
  }
  return { done: false, reason: `proceso ${proc.pid}: no terminó` };
}

/**
 * AUD-05 — INTERRUPCIÓN FORZADA para simular la caída de B7. NO es el apagado normal ni la terminación de limpieza (`terminateVerified`).
 * En Windows `child.kill()` NUNCA es un cierre ordenado: Node invoca TerminateProcess para SIGTERM/SIGKILL/SIGINT (el proceso no puede interceptarlo; se midió
 * signalCode = la señal pedida, exitCode = null). El único cierre ordenado es el SQL `SHUTDOWN`. Aquí se usa 'SIGKILL' de forma explícita y se registra la naturaleza de la caída.
 * Se rechaza si falta alguna precondición, si el proceso ya terminó, o si no se REVALIDA (identidad, ejecutable, datadir, puerto, pipe, sockets) justo antes. Solo actúa sobre el hijo propio.
 */
export async function forceCrashVerified(child, ctx, deps = {}) {
  const inspect = deps.inspect ?? inspectProcess; const wait = deps.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms))); const now = deps.now ?? Date.now;
  const exited = () => (child.exitCode !== null && child.exitCode !== undefined) || Boolean(child.signalCode);
  const reject = (reason) => ({ done: false, forced: false, method: null, reason });
  const pre = ctx.preconditions ?? {};
  if (pre.phase !== 'crash-prepare') return reject('fase incorrecta: la caída forzada solo se permite en crash-prepare');
  if (pre.ready !== true) return reject('falta la señal de la preparación (crash-ready); no se simula la caída');
  if (pre.gateConfirmed !== true) return reject('la identidad del laboratorio no está confirmada');
  if (exited()) return reject('el proceso ya había terminado; no hay caída que simular');
  const before = inspect(child.pid);
  if (before.state !== 'present') return reject(`estado previo del proceso no verificable (${before.reason ?? before.state})`);
  if (!ctx.belongs(before.info)) return reject(`${ctx.label}: el proceso ${child.pid} no pertenece al laboratorio`);
  let rev; try { rev = await ctx.revalidate(); } catch (e) { rev = { ok: false, reasons: [e.message] }; }
  if (!rev || rev.ok !== true) return reject(`revalidación previa fallida: ${(rev?.reasons ?? ['sin resultado']).join('; ')}`);
  const started = now();
  const sent = child.kill('SIGKILL');
  if (sent !== true) return { done: false, forced: false, method: 'child.kill(SIGKILL)', reason: 'kill() no pudo enviar la interrupción', pre: before.info };
  for (let i = 0; i < 80 && !exited(); i++) await wait(250);
  const after = exited() ? inspect(child.pid) : { state: 'present' };
  const evidence = { method: 'child.kill(SIGKILL) → TerminateProcess en Windows (sin cierre ordenado)', pre: before.info, signal: child.signalCode ?? null, exitCode: child.exitCode ?? null, postState: after.state, elapsedMs: now() - started };
  if (!exited() || after.state !== 'absent') return { done: false, forced: true, ...evidence, reason: after.state === 'unknown' ? 'terminación no verificable (estado desconocido)' : 'el proceso no terminó tras la interrupción forzada' };
  return { done: true, forced: true, ...evidence };
}
