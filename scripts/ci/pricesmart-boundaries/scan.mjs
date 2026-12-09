// PRICESMART CIERRE-03 (E0/F-C03-04) — inventario AUTOMATIZADO de dependencias operativo ↔ laboratorio con el ANALIZADOR AST de TypeScript (no expresiones regulares). Solo lee archivos (sin red ni base).
// Cubre: importaciones (también multilínea y `import x = require()`), reexportaciones (`export … from`, `export * from`), importaciones dinámicas con literal, `require` con literal, tipos `import('x').T`,
// importaciones dinámicas NO literales (no analizables → R8) y dependencias INDIRECTAS (alcanzabilidad desde cualquier archivo de `src/` fuera de PriceSmart, y desde los archivos operativos).
// Uso: `node scripts/ci/pricesmart-boundaries/scan.mjs [--out informe.json]` (E0, solo informe). La guarda bloqueante (E1) es `src/lib/integrations/pricesmart/boundaries.test.ts`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const PS = 'src/lib/integrations/pricesmart';
const LAB_FLAG = /SINTETICO-LOCAL-SIN-PRODUCCION|PRICESMART_LAB_/;
// Archivos de `lab-demo/` que en realidad son OPERATIVOS (D4/D5): no cuentan como «laboratorio»; su nombre/ubicación es deuda de E3/E4.
export const OPERATIONAL_IN_LAB = [];   // CIERRE-03 E3/E4: los archivos operativos ya no viven en lab-demo/ (tms-link/, operacion/, kpi/)
// R2 (excepción documentada): ÚNICO punto de entrada de laboratorio desde código operativo; R7: único archivo operativo que define la bandera (predicado puro de modo).
const R2_ALLOWED = new Set([`${PS}/lab-registration.ts>${PS}/lab-demo/lab-entry.ts`]);
const R7_ALLOWED = new Set([`${PS}/lab-gate.ts`]);
const norm = (p) => p.split(path.sep).join('/');
const isTest = (f) => /\.test\.tsx?$/.test(f) || f.includes('/__tests__/');
export const isLab = (f) => f.startsWith(`${PS}/lab-demo/`) && !OPERATIONAL_IN_LAB.includes(f);
const inPs = (f) => f.startsWith(`${PS}/`);

function walk(root, dir, out = []) {
  const abs = path.join(root, dir); if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = norm(path.join(dir, e.name));
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(root, rel, out); } else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(rel);
  }
  return out;
}
function resolve(root, from, spec) {
  let target;
  if (spec.startsWith('@/')) target = `src/${spec.slice(2)}`; else if (spec.startsWith('.')) target = norm(path.join(path.dirname(from), spec)); else return null;
  for (const c of [`${target}.ts`, `${target}.tsx`, `${target}/index.ts`, `${target}/index.tsx`, target]) { const a = path.join(root, c); if (fs.existsSync(a) && fs.statSync(a).isFile()) return c; }
  return null;
}
const literal = (n) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined);

/** Extrae TODAS las dependencias de un archivo con el AST: { spec, typeOnly, kind } y las dinámicas no analizables. */
export function parseDependencies(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const deps = []; const opaque = [];
  const visit = (n) => {
    if (ts.isImportDeclaration(n)) {
      const c = n.importClause; const named = c?.namedBindings;
      const typeOnly = !c ? false : c.isTypeOnly || (!c.name && named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly));
      deps.push({ spec: n.moduleSpecifier.text, typeOnly: Boolean(typeOnly), kind: 'import' });
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier) {
      const ec = n.exportClause; const typeOnly = n.isTypeOnly || (ec && ts.isNamedExports(ec) && ec.elements.length > 0 && ec.elements.every((e) => e.isTypeOnly));
      deps.push({ spec: n.moduleSpecifier.text, typeOnly: Boolean(typeOnly), kind: 'reexport' });
    } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
      const s = literal(n.moduleReference.expression); if (s !== undefined) deps.push({ spec: s, typeOnly: n.isTypeOnly, kind: 'require' });
    } else if (ts.isCallExpression(n)) {
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword) { const s = literal(n.arguments[0]); if (s !== undefined) deps.push({ spec: s, typeOnly: false, kind: 'dynamic' }); else opaque.push(sf.getLineAndCharacterOfPosition(n.getStart()).line + 1); }
      else if (ts.isIdentifier(n.expression) && n.expression.text === 'require') { const s = literal(n.arguments[0]); if (s !== undefined) deps.push({ spec: s, typeOnly: false, kind: 'require' }); else opaque.push(sf.getLineAndCharacterOfPosition(n.getStart()).line + 1); }
    } else if (ts.isImportTypeNode(n)) {
      const a = n.argument; const s = ts.isLiteralTypeNode(a) ? literal(a.literal) : undefined; if (s !== undefined) deps.push({ spec: s, typeOnly: true, kind: 'import-type' });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { deps, opaque };
}

/** Devuelve { files, edges, violations } (solo código de producción: sin pruebas). */
export function scanBoundaries(root = process.cwd()) {
  const all = [...walk(root, 'src')].filter((f) => !isTest(f));
  const files = all.filter((f) => inPs(f) || f === 'src/instrumentation.ts' || /pricesmart/i.test(f));   // alcance de las reglas directas
  const graph = new Map(); const edges = []; const violations = []; const add = (v) => violations.push(v);
  for (const f of all) {
    const src = fs.readFileSync(path.join(root, f), 'utf8'); const { deps, opaque } = parseDependencies(f, src); const out = new Set(); graph.set(f, out);
    const direct = files.includes(f);
    for (const d of deps) {
      if (/(^|\/)scripts\//.test(d.spec) && direct) add({ rule: 'R6', from: f, to: d.spec });
      const to = resolve(root, f, d.spec); if (!to) continue;
      if (direct) edges.push({ from: f, to, typeOnly: d.typeOnly, kind: d.kind });
      if (!d.typeOnly) out.add(to);
      if (direct && !d.typeOnly && isLab(to) && !isLab(f) && !R2_ALLOWED.has(`${f}>${to}`)) add({ rule: f.startsWith('src/app/') ? 'R5' : 'R1', from: f, to, kind: d.kind, typeOnly: d.typeOnly });
    }
    if (direct && !isLab(f)) for (const line of opaque) add({ rule: 'R8', from: f, to: `importación dinámica no literal (línea ${line})` });
    if (direct && !isLab(f) && !R7_ALLOWED.has(f) && LAB_FLAG.test(src)) add({ rule: 'R7', from: f, to: 'bandera de laboratorio' });
  }
  // Se cubren los archivos de `src/` FUERA del alcance directo (una importación directa a `lab-demo/` desde ellos es R1/R5, no pasa por R1i) y los archivos operativos de PriceSmart entre sí (R1i).
  // Desde cada archivo NO laboratorio se recorre el grafo de VALORES (importaciones, reexportaciones, dinámicas y require con literal) y se registra cada archivo de laboratorio alcanzado por un camino
  // cuyos pasos previos no sean de laboratorio (no se entra en el laboratorio: ya se cruzó la frontera).
  const directSet = new Set(files);
  for (const entry of all) {
    if (isLab(entry)) continue;
    const seen = new Set([entry]); const queue = [[entry]]; const crossings = new Map();
    while (queue.length) {
      const p = queue.shift(); const cur = p[p.length - 1];
      for (const nx of graph.get(cur) ?? []) {
        if (seen.has(nx)) continue; seen.add(nx);
        if (isLab(nx)) { if (!crossings.has(nx)) crossings.set(nx, [...p, nx]); continue; }
        queue.push([...p, nx]);
      }
    }
    for (const [lab, p] of crossings) {
      if (p.some((x, i) => R2_ALLOWED.has(`${x}>${p[i + 1]}`))) continue;   // camino que pasa por el punto de entrada autorizado (R2)
      if (p.length === 2) { if (!directSet.has(entry)) add({ rule: entry.startsWith('src/app/') ? 'R5' : 'R1', from: entry, to: lab, kind: 'fuera-del-alcance-directo' }); }   // los directos del alcance ya se registraron arriba
      else add({ rule: 'R1i', from: entry, to: lab, via: p.slice(1, -1).join(' -> ') });
    }
  }
  // Ciclos de importación de VALOR (Tarjan) dentro del alcance de PriceSmart: `import type` se borra al compilar y no cuenta.
  const scope = new Set(files); let index = 0; const idx = new Map(); const low = new Map(); const stack = []; const on = new Set(); const cycles = [];
  const visit = (v) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    for (const w of graph.get(v) ?? []) { if (!scope.has(w)) continue; if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w))); }
    if (low.get(v) === idx.get(v)) { const comp = []; let w; do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v); if (comp.length > 1) cycles.push(comp.sort()); }
  };
  for (const f of files) if (!idx.has(f)) visit(f);
  for (const c of cycles) add({ rule: 'R3', from: c.join(' <-> '), to: 'ciclo de importaciones' });
  const key = (v) => `${v.rule}|${v.from}|${v.to}`;
  return { files: files.length, srcFiles: all.length, edges: edges.length, operationalInLab: OPERATIONAL_IN_LAB, violations: violations.sort((a, b) => key(a).localeCompare(key(b))) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = scanBoundaries(); const i = process.argv.indexOf('--out');
  if (i > 0) fs.writeFileSync(process.argv[i + 1], JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ files: report.files, srcFiles: report.srcFiles, edges: report.edges, violations: report.violations.length }));
  for (const v of report.violations) console.log(`${v.rule}  ${v.from}  ->  ${v.to}${v.via ? `   (vía ${v.via})` : ''}`);
}
