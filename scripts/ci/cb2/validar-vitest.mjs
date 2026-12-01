import fs from "node:fs";

const [archivo, minimoRaw] = process.argv.slice(2);
const minimo = Number(minimoRaw);
if (!archivo || !Number.isSafeInteger(minimo) || minimo <= 0) throw new Error("Uso: validar-vitest <reporte.json> <mínimo>");
const r = JSON.parse(fs.readFileSync(archivo, "utf8"));
if (r.success !== true || r.numFailedTests !== 0 || r.numPendingTests !== 0 || r.numTodoTests !== 0 || r.numTotalTests < minimo || r.numPassedTests !== r.numTotalTests) {
  throw new Error(`Vitest incompleto: total=${r.numTotalTests} aprobadas=${r.numPassedTests} pendientes=${r.numPendingTests} todo=${r.numTodoTests} fallidas=${r.numFailedTests}`);
}
console.log(`Vitest completo: ${r.numPassedTests} pruebas aprobadas; ninguna omitida.`);
