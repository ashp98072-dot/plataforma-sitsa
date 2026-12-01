import fs from "node:fs";
import { pathToFileURL } from "node:url";

export function validar(r, minimo, obligatorias) {
  if (!Number.isSafeInteger(minimo) || minimo <= 0 || !Array.isArray(obligatorias) || obligatorias.length === 0) throw new Error("Configuración inválida");
  if (r.success !== true || r.numFailedTests !== 0 || r.numPendingTests !== 0 || r.numTodoTests !== 0 || r.numTotalTests < minimo || r.numPassedTests !== r.numTotalTests) throw new Error("Vitest incompleto o con fallos");
  if (!Array.isArray(r.testResults)) throw new Error("Faltan resultados por archivo");
  const encontrados = new Map();
  for (const f of r.testResults) {
    if (typeof f.name !== "string" || !Array.isArray(f.assertionResults)) throw new Error("Resultado de archivo inválido");
    const ruta = f.name.replaceAll("\\", "/");
    for (const t of f.assertionResults) {
      const key = JSON.stringify([ruta, t.fullName]);
      encontrados.set(key, [...(encontrados.get(key) ?? []), t.status]);
    }
  }
  const vistos = new Set();
  for (const prueba of obligatorias) {
    if (typeof prueba.file !== "string" || !prueba.file.startsWith("src/") || typeof prueba.name !== "string" || !prueba.name) throw new Error("Manifiesto inválido");
    const key = JSON.stringify([prueba.file, prueba.name]);
    if (vistos.has(key)) throw new Error(`Prueba duplicada en manifiesto: ${prueba.name}`);
    vistos.add(key);
    const matches = [...encontrados].filter(([k]) => { const [file, name] = JSON.parse(k); return (file === prueba.file || file.endsWith('/' + prueba.file)) && name === prueba.name; }).flatMap(([, statuses]) => statuses);
    if (matches.length !== 1 || matches[0] !== "passed") throw new Error(`Prueba obligatoria ausente, duplicada o no aprobada: ${prueba.file}: ${prueba.name}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [archivo, minimoRaw, grupo] = process.argv.slice(2);
  if (!archivo || !grupo) throw new Error("Uso: validar-vitest <reporte.json> <mínimo> <unit|db>");
  const manifiesto = JSON.parse(fs.readFileSync(new URL("./pruebas-obligatorias.json", import.meta.url), "utf8"));
  validar(JSON.parse(fs.readFileSync(archivo, "utf8")), Number(minimoRaw), manifiesto[grupo]);
  console.log(`Vitest completo: pruebas obligatorias de ${grupo} aprobadas.`);
}
