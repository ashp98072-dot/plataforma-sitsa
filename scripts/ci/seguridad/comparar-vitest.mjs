// NOVALVION SEG-03 — Comparación EXACTA de resultados de vitest entre la versión base y el parche (fallos, omitidas y desaparecidas).
// Uso: node comparar-vitest.mjs base.json parche.json <raiz-base> <raiz-parche>
// Sale con 1 si el parche tiene algún fallo u omisión que la base no tenga, o si alguna prueba de la base desaparece / cambia de estado.
import fs from "node:fs";
const [, , jb, jp, rb, rp] = process.argv;
const cargar = (archivo, raiz) => {
  const j = JSON.parse(fs.readFileSync(archivo, "utf8")); const mapa = new Map();
  for (const t of j.testResults) {
    const f = t.name.startsWith(raiz) ? t.name.slice(raiz.length).replace(/^\/+/, "") : t.name;
    if (!t.assertionResults.length) mapa.set(`SUITE ${f}`, t.status === "passed" ? "passed" : t.status);   // suites que no cargan o sin pruebas
    for (const a of t.assertionResults) { const k = `${f} > ${a.fullName}`; mapa.set(mapa.has(k) ? `${k} #${[...mapa.keys()].filter((x) => x.startsWith(k)).length}` : k, a.status); }
  }
  return { j, mapa };
};
const B = cargar(jb, rb), P = cargar(jp, rp);
const cuenta = (m) => { const c = {}; for (const v of m.values()) c[v] = (c[v] ?? 0) + 1; return c; };
console.log("BASE   ", JSON.stringify(cuenta(B.mapa)), "total", B.mapa.size);
console.log("PARCHE ", JSON.stringify(cuenta(P.mapa)), "total", P.mapa.size);
const problemas = [];
for (const [k, st] of P.mapa) { const sb = B.mapa.get(k); if (sb === undefined) problemas.push(`NUEVA en parche (${st}): ${k}`); else if (sb !== st) problemas.push(`CAMBIO ${sb} -> ${st}: ${k}`); }
for (const [k, sb] of B.mapa) if (!P.mapa.has(k)) problemas.push(`DESAPARECE (era ${sb}): ${k}`);
const fallosComunes = [...B.mapa].filter(([k, s]) => s === "failed" && P.mapa.get(k) === "failed").length;
const omitidasComunes = [...B.mapa].filter(([k, s]) => ["skipped", "pending", "todo"].includes(s) && P.mapa.get(k) === s).length;
console.log(`COMPARACION fallos_comunes=${fallosComunes} omitidas_comunes=${omitidasComunes} diferencias=${problemas.length}`);
for (const p of problemas.slice(0, 50)) console.log("  " + p);
process.exit(problemas.length ? 1 : 0);
