// Lee y VALIDA el plan de la corrida (capacidad.plan.json) y lo exporta como variables de entorno del job (GITHUB_ENV). Un cambio en el plan, confirmado en la rama de pruebas, dispara la corrida (sin fusionar nada).
import fs from "node:fs";
const PERMITIDOS = new Set(["capacidad", "rb7-causa", "carrera-cancelacion", "recorridos-operativos"]);
export function validarPlan(plan) {
  const e = [];
  const lista = (v, max, tope) => typeof v === "string" && new RegExp(`^[0-9]+(,[0-9]+){0,${max - 1}}$`).test(v) && v.split(",").every((x) => Number(x) > 0 && Number(x) <= tope);
  if (!Array.isArray(plan.files) || !plan.files.length || !plan.files.every((f) => PERMITIDOS.has(f))) e.push(`files debe ser una lista no vacía de: ${[...PERMITIDOS].join(", ")}`);
  if (!lista(plan.escenarios, 8, 20000)) e.push("escenarios inválido (lista de enteros ≤ 20000)");
  if (!lista(plan.escalones, 10, 200)) e.push("escalones inválido (lista de enteros ≤ 200)");
  for (const [k, max] of [["segundos", 1800], ["calentamiento", 300], ["enfriamiento", 600]]) if (!Number.isInteger(plan[k]) || plan[k] < 1 || plan[k] > max) e.push(`${k} inválido (1..${max})`);
  if (!Number.isInteger(plan.repeticiones) || plan.repeticiones < 1 || plan.repeticiones > 3) e.push("repeticiones debe ser 1 a 3");
  if (plan.workerMs !== undefined && (!Number.isInteger(plan.workerMs) || (plan.workerMs !== 0 && (plan.workerMs < 1000 || plan.workerMs > 60000)))) e.push("workerMs debe ser 0 o un entero 1000..60000");
  if (plan.rafaga !== undefined && (!Number.isInteger(plan.rafaga) || plan.rafaga < 1 || plan.rafaga > 300)) e.push("rafaga debe ser un entero 1..300");
  return e;
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const plan = JSON.parse(fs.readFileSync(process.argv[2] ?? "scripts/ci/pricesmart-demo/capacidad.plan.json", "utf8"));
  const errores = validarPlan(plan); if (errores.length) { for (const x of errores) console.error(`::error::plan: ${x}`); process.exit(1); }
  const salida = process.env.GITHUB_ENV; if (!salida) { console.log(JSON.stringify(plan)); process.exit(0); }
  const l = [`PS_E2E_FILES=${plan.files.map((f) => `scripts/ci/pricesmart-demo/${f}.e2e.ts`).join(",")}`, `PS_PLAN_CAPACIDAD=${plan.files.includes("capacidad") ? "si" : "no"}`, `PS_CAP_ESCENARIOS=${plan.escenarios}`, `PS_CAP_ESCALONES=${plan.escalones}`,
    `PS_CAP_SEG=${plan.segundos}`, `PS_CAP_CALENT=${plan.calentamiento}`, `PS_CAP_ENFRIA=${plan.enfriamiento}`, `PS_CAP_REPS=${plan.repeticiones}`, `PS_CAP_RAFAGA=${plan.rafaga ?? 0}`, `PS_CAP_WORKER_MS=${plan.workerMs ?? 1000}`, "PS_CAP_RATE=600000", ...(plan.files.includes("capacidad") ? ["PS_E2E_TIMEOUT_MIN=140"] : [])];
  fs.appendFileSync(salida, l.join("\n") + "\n"); console.log("plan:", JSON.stringify(plan));
}
