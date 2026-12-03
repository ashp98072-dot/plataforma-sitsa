// PRICESMART CIERRE-03 (E0) — inventario AUTOMATIZADO de dependencias operativo ↔ laboratorio. Solo lee archivos (sin red, sin base, sin dependencias).
// Uso: `node scripts/ci/pricesmart-boundaries/scan.mjs [--out informe.json]` imprime el informe (E0, solo informe). La guarda bloqueante (E1) es
// `src/lib/integrations/pricesmart/boundaries.test.ts`, que usa `scanBoundaries()` y compara contra la deuda enumerada.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PS = 'src/lib/integrations/pricesmart';
const LAB_FLAG = /SINTETICO-LOCAL-SIN-PRODUCCION|PRICESMART_LAB_/;
// Archivos de `lab-demo/` que en realidad son OPERATIVOS (D4/D5 del documento de desacoplamiento): no cuentan como «laboratorio» para R1/R5; su nombre/ubicación es deuda de E3/E4.
export const OPERATIONAL_IN_LAB = [
  `${PS}/lab-demo/tms-link.ts`, `${PS}/lab-demo/link-retry.ts`, `${PS}/lab-demo/outbox-link-handler.ts`,
  `${PS}/lab-demo/ops-view.ts`, `${PS}/lab-demo/cancellation-resolution.ts`, `${PS}/lab-demo/kpi-entry.ts`,
];
const norm = (p) => p.split(path.sep).join('/');
const isTest = (f) => /\.test\.tsx?$/.test(f) || f.includes('/__tests__/');
export const isLab = (f) => f.startsWith(`${PS}/lab-demo/`) && !OPERATIONAL_IN_LAB.includes(f);

function walk(root, dir, out = []) {
  const abs = path.join(root, dir); if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = norm(path.join(dir, e.name));
    if (e.isDirectory()) walk(root, rel, out); else if (/\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^'"\n;]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
function resolve(root, from, spec) {
  let target;
  if (spec.startsWith('@/')) target = `src/${spec.slice(2)}`; else if (spec.startsWith('.')) target = norm(path.join(path.dirname(from), spec)); else return null;
  for (const c of [`${target}.ts`, `${target}.tsx`, `${target}/index.ts`, target]) { const a = path.join(root, c); if (fs.existsSync(a) && fs.statSync(a).isFile()) return c; }
  return null;
}

/** Devuelve { files, edges, violations } (solo código de producción: sin pruebas). */
export function scanBoundaries(root = process.cwd()) {
  const files = [...walk(root, PS), ...walk(root, 'src/app/api').filter((f) => /pricesmart/i.test(f)), ...(fs.existsSync(path.join(root, 'src/instrumentation.ts')) ? ['src/instrumentation.ts'] : [])].filter((f) => !isTest(f));
  const edges = []; const violations = []; const valueGraph = new Map(files.map((f) => [f, new Set()]));
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8'); IMPORT.lastIndex = 0; let m;
    while ((m = IMPORT.exec(src))) {
      const typeOnly = Boolean(m[1]); const dynamic = m[3] !== undefined; const spec = m[2] ?? m[3];
      if (/(^|\/)scripts\//.test(spec) && !isTest(f)) violations.push({ rule: 'R6', from: f, to: spec });
      const to = resolve(root, f, spec); if (!to) continue;
      edges.push({ from: f, to, typeOnly, dynamic });
      if (!typeOnly && valueGraph.has(to)) valueGraph.get(f).add(to);
      if (isLab(to) && !isLab(f)) violations.push({ rule: f.startsWith('src/app/') ? 'R5' : 'R1', from: f, to, dynamic, typeOnly });
    }
    if (!isLab(f) && LAB_FLAG.test(src)) violations.push({ rule: 'R7', from: f, to: 'bandera de laboratorio' });
  }
  // Ciclos de importación de VALOR (Tarjan): `import type` se borra al compilar y no cuenta.
  let index = 0; const idx = new Map(); const low = new Map(); const stack = []; const on = new Set(); const cycles = [];
  const visit = (v) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    for (const w of valueGraph.get(v) ?? []) { if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w))); }
    if (low.get(v) === idx.get(v)) { const comp = []; let w; do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v); if (comp.length > 1) cycles.push(comp.sort()); }
  };
  for (const f of files) if (!idx.has(f)) visit(f);
  for (const c of cycles) violations.push({ rule: 'R3', from: c.join(' <-> '), to: 'ciclo de importaciones' });
  const key = (v) => `${v.rule}|${v.from}|${v.to}`;
  return { files: files.length, edges: edges.length, operationalInLab: OPERATIONAL_IN_LAB, violations: violations.sort((a, b) => key(a).localeCompare(key(b))) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = scanBoundaries(); const i = process.argv.indexOf('--out');
  if (i > 0) fs.writeFileSync(process.argv[i + 1], JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ files: report.files, edges: report.edges, violations: report.violations.length }));
  for (const v of report.violations) console.log(`${v.rule}  ${v.from}  ->  ${v.to}`);
}
