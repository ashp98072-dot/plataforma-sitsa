// Compara el JSON de vitest con la lista de fallas CONOCIDAS (ci/integracion/fallas-conocidas.tsv).
// Falla (exit 1) si hay una falla NUEVA. Informa las corregidas para retirarlas de la lista.
// No oculta nada: las fallas conocidas se imprimen con su origen (main | codex | integracion).
import fs from 'node:fs';
const [json, base] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(json, 'utf8'));
const clave = (f, n) => `${f}\t${n}`;
const norm = (p) => p.split(/novalvion-[a-z]+\/|plataforma-sitsa\//).pop();
const conocidas = new Map();
for (const l of fs.readFileSync(base, 'utf8').split('\n')) {
  if (!l.trim() || l.startsWith('#')) continue;
  const [origen, f, n] = l.split('\t');
  conocidas.set(clave(f, n), origen);
}
const fallas = [];
const vistas = new Set();
for (const r of d.testResults) {
  const f = norm(r.name);
  if (r.status === 'failed' && !r.assertionResults.length) fallas.push([f, '(suite no cargó) ' + (r.message || '').slice(0, 120)]);
  for (const a of r.assertionResults) {
    vistas.add(clave(f, a.fullName));
    if (a.status === 'failed') fallas.push([f, a.fullName]);
  }
}
const nuevas = fallas.filter(([f, n]) => !conocidas.has(clave(f, n)));
const porOrigen = {};
for (const [f, n] of fallas) { const o = conocidas.get(clave(f, n)); if (o) porOrigen[o] = (porOrigen[o] || 0) + 1; }
const corregidas = [...conocidas.keys()].filter((k) => vistas.has(k) && !fallas.some(([f, n]) => clave(f, n) === k));
console.log(`Pruebas: ${d.numTotalTests} · pasan ${d.numPassedTests} · fallan ${d.numFailedTests} · omitidas ${d.numPendingTests}`);
console.log(`Fallas conocidas por origen: ${JSON.stringify(porOrigen)} · corregidas desde la lista: ${corregidas.length}`);
if (corregidas.length) console.log('Retirar de fallas-conocidas.tsv:\n' + corregidas.map((k) => '  ' + k.replace('\t', ' :: ')).join('\n'));
if (nuevas.length) {
  console.error(`\nFALLAS NUEVAS (${nuevas.length}):\n` + nuevas.map(([f, n]) => `  ${f} :: ${n}`).join('\n'));
  process.exit(1);
}
console.log('Sin fallas nuevas.');
