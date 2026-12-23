// MIL-ACEL-CIERRE-01 P1-E: inventario de pruebas que SOLO se ejecutan (y fallan) con el historial git completo.
// Entrada: JSON de vitest corrido con fetch-depth 0. Salida: tabla markdown + TSV con archivo, prueba, área, ¿depende del historial?, ¿conocida?, mensaje.
// NO oculta ni corrige nada; no cambia el código de salida (informa). Una falla fuera de las conocidas queda marcada NUEVA.
import fs from 'node:fs';
const [json, conocidasTsv, salida = 'inventario-fetch-completo'] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(json, 'utf8'));
const norm = (p) => p.split(/novalvion-[a-z]+\/|plataforma-sitsa\/|\/consol\//).pop();
const conocidas = new Set(fs.existsSync(conocidasTsv ?? '') ? fs.readFileSync(conocidasTsv, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split('\t').slice(1, 3).join('\t')) : []);
const area = (f) => (/flota/i.test(f) ? 'Flota' : /programacion/i.test(f) ? 'Programación' : /compras/i.test(f) ? 'Compras' : /rrhh|planillas|vacaciones/i.test(f) ? 'RRHH' : /tms|viaje/i.test(f) ? 'TMS' : 'Otra');
const dependeHistorial = (f) => { try { return /aebfdc1e|cat-file|\["diff"|\["log"|git log|git diff/.test(fs.readFileSync(f, 'utf8')); } catch { return false; } };
const filas = [];
for (const r of d.testResults) {
  const f = norm(r.name);
  if (r.status === 'failed' && !r.assertionResults.length) filas.push({ f, n: '(suite no cargó)', msg: (r.message || '').split('\n')[0].slice(0, 160) });
  for (const a of r.assertionResults) if (a.status === 'failed') filas.push({ f, n: a.fullName, msg: (a.failureMessages?.[0] || '').split('\n')[0].slice(0, 160) });
}
const out = filas.map((x) => ({ ...x, area: area(x.f), historial: dependeHistorial(x.f), conocida: conocidas.has(`${x.f}\t${x.n}`) }));
const por = {}; for (const x of out) por[x.area] = (por[x.area] || 0) + 1;
let md = `# Inventario de pruebas con historial completo\n\nPruebas: ${d.numTotalTests} · pasan ${d.numPassedTests} · fallan ${d.numFailedTests} · omitidas ${d.numPendingTests}\n\nFallas por área: ${JSON.stringify(por)}\n\n| Archivo | Prueba | Área | Depende del historial | Conocida | Mensaje |\n|---|---|---|---|---|---|\n`;
for (const x of out) md += `| ${x.f} | ${x.n.replace(/\|/g, '/')} | ${x.area} | ${x.historial ? 'sí' : 'no'} | ${x.conocida ? 'sí' : 'NUEVA'} | ${x.msg.replace(/\|/g, '/')} |\n`;
fs.writeFileSync(`${salida}.md`, md);
fs.writeFileSync(`${salida}.tsv`, out.map((x) => [x.f, x.n, x.area, x.historial, x.conocida, x.msg].join('\t')).join('\n') + '\n');
console.log(md.split('\n').slice(0, 6).join('\n'));
console.log(`Detalle en ${salida}.md / ${salida}.tsv (${out.length} fallas; ${out.filter((x) => !x.conocida).length} no están en la lista de conocidas).`);
