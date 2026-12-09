// PRICESMART CIERRE-03 — GUARDA DE RUTAS Y CONTRATOS: huella (sha256, saltos de línea normalizados) de lo que define el contrato visible de PriceSmart y de los métodos HTTP de cada ruta.
// El desacoplamiento (E2–E6) solo mueve/renombra código interno: NO debe tocar rutas M2M, SQL, OpenAPI, Postman, aprovisionamiento ni el material de infraestructura.
// Si un cambio de contrato es INTENCIONAL, se regenera el manifiesto (`node scripts/ci/pricesmart-boundaries/contract-guard.mjs --write`) y el cambio queda visible y revisable en el diff del manifiesto.
//   node scripts/ci/pricesmart-boundaries/contract-guard.mjs           → compara con el manifiesto (exit 1 si difiere)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MANIFEST = 'scripts/ci/pricesmart-boundaries/contract-manifest.json';
const norm = (p) => p.split(path.sep).join('/');
function walk(root, dir, out = []) {
  const abs = path.join(root, dir); if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) { const rel = norm(path.join(dir, e.name)); if (e.isDirectory()) walk(root, rel, out); else out.push(rel); }
  return out;
}
const sha = (root, f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n')).digest('hex');
const isRoute = (f) => /\/route\.ts$/.test(f) && /pricesmart/i.test(f);
const PROTECTED = [
  (f) => f.startsWith('src/app/api/integrations/pricesmart/') || f.startsWith('src/app/api/admin/pricesmart/'),   // rutas M2M y de diagnóstico
  (f) => /^docs\/integraciones\/pricesmart\/.*(openapi[^/]*\.json|postman[^/]*\.json|\.sql(\.in)?)$/.test(f),
  (f) => f.startsWith('infra/pricesmart-sandbox/'),
  (f) => f.startsWith('scripts/ci/pricesmart-homologation/'),
  (f) => /^scripts\/ci\/pricesmart-(api06a|api11)\/ddl\.mjs$/.test(f),
];
export function buildManifest(root = process.cwd()) {
  const all = [...walk(root, 'src/app/api'), ...walk(root, 'docs/integraciones/pricesmart'), ...walk(root, 'infra/pricesmart-sandbox'), ...walk(root, 'scripts/ci/pricesmart-homologation'), 'scripts/ci/pricesmart-api06a/ddl.mjs', 'scripts/ci/pricesmart-api11/ddl.mjs']
    .filter((f) => fs.existsSync(path.join(root, f))).filter((f, i, a) => a.indexOf(f) === i).sort();
  const files = {}; for (const f of all) if (PROTECTED.some((p) => p(f))) files[f] = sha(root, f);
  const routes = {};   // todas las rutas de PriceSmart (también las de empresas/*): métodos HTTP exportados
  for (const f of all.filter(isRoute)) routes[f] = [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/export\s+(?:async\s+function|const|function)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((m) => m[1]).sort();
  return { files, routes };
}
export function compareManifest(actual, expected) {
  const diffs = [];
  for (const sec of ['files', 'routes']) {
    const a = actual[sec]; const e = expected[sec];
    for (const k of new Set([...Object.keys(a), ...Object.keys(e)])) if (JSON.stringify(a[k]) !== JSON.stringify(e[k])) diffs.push(`${sec}: ${k} ${e[k] === undefined ? 'NUEVO' : a[k] === undefined ? 'ELIMINADO' : 'MODIFICADO'}`);
  }
  return diffs;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const actual = buildManifest();
  if (process.argv.includes('--write')) { fs.writeFileSync(MANIFEST, `${JSON.stringify(actual, null, 2)}\n`); console.log(`escrito ${MANIFEST}: ${Object.keys(actual.files).length} archivos, ${Object.keys(actual.routes).length} rutas`); }
  else { const diffs = compareManifest(actual, JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))); for (const d of diffs) console.log(d); process.exit(diffs.length ? 1 : 0); }
}
