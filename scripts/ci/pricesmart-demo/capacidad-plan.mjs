// Lee y VALIDA el plan de la corrida (capacidad.plan.json). API-18D: el plan puede traer una lista de `trabajos` (cada uno es UN job de CI acotado) y `repeticionesIndependientes` (cada trabajo se repite en jobs INDEPENDIENTES);
// así ninguna ejecución concentra todas las repeticiones ni supera el límite de CI. Sin `trabajos`, el propio plan es un único trabajo (formato anterior). Modos: «sostenido» (escalones, sin ráfagas), «rafagas», «reintentos».
// Uso: `--matriz` escribe `matriz=<json>` en GITHUB_OUTPUT; con PS_TRABAJO=<id> exporta las variables del trabajo a GITHUB_ENV.
import fs from "node:fs";
const PERMITIDOS = new Set(["capacidad", "concurrencia-orden", "programacion-concurrente", "rb7-causa", "carrera-cancelacion", "recorridos-operativos"]);
const MODOS = new Set(["sostenido", "rafagas", "reintentos"]);
const MAX_TRABAJOS = 12, MAX_JOBS = 24;
const lista = (v, max, tope) => typeof v === "string" && new RegExp(`^[0-9]+(,[0-9]+){0,${max - 1}}$`).test(v) && v.split(",").every((x) => Number(x) > 0 && Number(x) <= tope);

export function validarTrabajo(t, pref = "") {
  const e = [];
  if (t.files !== undefined && (!Array.isArray(t.files) || !t.files.length || !t.files.every((f) => PERMITIDOS.has(f)))) e.push(`${pref}files debe ser una lista no vacía de: ${[...PERMITIDOS].join(", ")}`);
  if (t.modo !== undefined && !MODOS.has(t.modo)) e.push(`${pref}modo debe ser ${[...MODOS].join(", ")}`);
  if (!lista(t.escenarios, 8, 20000)) e.push(`${pref}escenarios inválido (lista de enteros ≤ 20000)`);
  if (!lista(t.escalones, 10, 200)) e.push(`${pref}escalones inválido (lista de enteros ≤ 200)`);
  for (const [k, max] of [["segundos", 1800], ["calentamiento", 600], ["enfriamiento", 600]]) if (!Number.isInteger(t[k]) || t[k] < 1 || t[k] > max) e.push(`${pref}${k} inválido (1..${max})`);
  if (t.workerMs !== undefined && (!Number.isInteger(t.workerMs) || (t.workerMs !== 0 && (t.workerMs < 1000 || t.workerMs > 60000)))) e.push(`${pref}workerMs debe ser 0 o un entero 1000..60000`);
  if (t.rafaga !== undefined && (!Number.isInteger(t.rafaga) || t.rafaga < 1 || t.rafaga > 300)) e.push(`${pref}rafaga debe ser un entero 1..300`);
  if (t.rafagas !== undefined && !lista(t.rafagas, 10, 300)) e.push(`${pref}rafagas inválido (lista de enteros ≤ 300)`);
  if (t.asentar !== undefined && !lista(t.asentar, 6, 600)) e.push(`${pref}asentar inválido (lista de segundos ≤ 600)`);
  for (const [k, max] of [["rondas", 100], ["concurrencia", 40]]) if (t[k] !== undefined && (!Number.isInteger(t[k]) || t[k] < 1 || t[k] > max)) e.push(`${pref}${k} inválido (1..${max})`);
  if (t.timeoutMin !== undefined && (!Number.isInteger(t.timeoutMin) || t.timeoutMin < 10 || t.timeoutMin > 170)) e.push(`${pref}timeoutMin debe ser 10..170`);
  return e;
}
export function validarPlan(plan) {
  const e = [];
  if (!Array.isArray(plan.files) || !plan.files.length || !plan.files.every((f) => PERMITIDOS.has(f))) e.push(`files debe ser una lista no vacía de: ${[...PERMITIDOS].join(", ")}`);
  const reps = plan.repeticionesIndependientes ?? 1;
  if (!Number.isInteger(reps) || reps < 1 || reps > 3) e.push("repeticionesIndependientes debe ser 1 a 3");
  if (plan.trabajos === undefined) {
    e.push(...validarTrabajo(plan));
    if (!Number.isInteger(plan.repeticiones) || plan.repeticiones < 1 || plan.repeticiones > 3) e.push("repeticiones debe ser 1 a 3");
    return e;
  }
  if (!Array.isArray(plan.trabajos) || !plan.trabajos.length || plan.trabajos.length > MAX_TRABAJOS) e.push(`trabajos debe ser una lista de 1 a ${MAX_TRABAJOS}`);
  else {
    const ids = new Set();
    for (const t of plan.trabajos) { if (typeof t.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(t.id) || ids.has(t.id)) e.push(`trabajo con id inválido o repetido: ${t.id}`); ids.add(t.id); e.push(...validarTrabajo(t, `trabajo ${t.id}: `)); }
    if (plan.trabajos.length * reps > MAX_JOBS) e.push(`el plan genera ${plan.trabajos.length * reps} jobs (máximo ${MAX_JOBS})`);
  }
  return e;
}
export function expandirMatriz(plan) {
  if (plan.trabajos === undefined) return [{ id: "unico", trabajo: "unico", rep: 1, timeout: 170 }];
  const reps = plan.repeticionesIndependientes ?? 1; const out = [];
  for (const t of plan.trabajos) for (let rep = 1; rep <= reps; rep++) out.push({ id: `${t.id}-r${rep}`, trabajo: t.id, rep, timeout: t.timeoutMin ?? 170 });
  return out;
}
export function entornoDeTrabajo(plan, trabajoId) {
  const t = plan.trabajos === undefined ? plan : plan.trabajos.find((x) => x.id === trabajoId); if (!t) throw new Error(`trabajo desconocido: ${trabajoId}`);
  const modo = t.modo ?? "sostenido"; const files = t.files ?? plan.files;
  return [`PS_E2E_FILES=${files.map((f) => `scripts/ci/pricesmart-demo/${f}.e2e.ts`).join(",")}`, `PS_PLAN_CAPACIDAD=${files.includes("capacidad") ? "si" : "no"}`, `PS_CAP_MODO=${modo}`, `PS_CAP_ESCENARIOS=${t.escenarios}`, `PS_CAP_ESCALONES=${t.escalones}`,
    `PS_CAP_SEG=${t.segundos}`, `PS_CAP_CALENT=${t.calentamiento}`, `PS_CAP_ENFRIA=${t.enfriamiento}`, `PS_CAP_REPS=${t.repeticiones ?? 1}`, `PS_CAP_RAFAGAS=${t.rafagas ?? "25,50,65,80,100"}`, `PS_CAP_ASENTAR=${t.asentar ?? "60,120,180"}`, `PS_CAP_WORKER_MS=${t.workerMs ?? 1000}`, `PS_CO_RONDAS=${t.rondas ?? 10}`, `PS_CO_CONC=${t.concurrencia ?? 12}`, "PS_CAP_RATE=600000",
    ...(files.includes("capacidad") || files.includes("concurrencia-orden") || files.includes("programacion-concurrente") ? [`PS_E2E_TIMEOUT_MIN=${Math.max(10, (t.timeoutMin ?? 170) - 25)}`] : [])];
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const ruta = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "scripts/ci/pricesmart-demo/capacidad.plan.json";
  const plan = JSON.parse(fs.readFileSync(ruta, "utf8"));
  const errores = validarPlan(plan); if (errores.length) { for (const x of errores) console.error(`::error::plan: ${x}`); process.exit(1); }
  if (process.argv.includes("--matriz")) {
    const m = expandirMatriz(plan); const s = process.env.GITHUB_OUTPUT; const linea = `matriz=${JSON.stringify({ include: m })}`; if (s) fs.appendFileSync(s, linea + "\n"); else console.log(linea); console.log(`plan: ${m.length} job(s) independientes`); process.exit(0);
  }
  const l = entornoDeTrabajo(plan, process.env.PS_TRABAJO ?? "unico"); const salida = process.env.GITHUB_ENV; if (!salida) { console.log(l.join("\n")); process.exit(0); }
  fs.appendFileSync(salida, l.join("\n") + "\n"); console.log("trabajo:", process.env.PS_TRABAJO ?? "unico");
}
