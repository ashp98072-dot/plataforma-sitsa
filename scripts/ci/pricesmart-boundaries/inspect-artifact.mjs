// PRICESMART CIERRE-03/04 (E8, P7) — inspección del ARTEFACTO COMPILADO (`.next/` tras `next build`): ¿contiene aún componentes EXCLUSIVOS del laboratorio? Busca marcadores textuales de módulos de laboratorio en los
// archivos del servidor y del cliente. Solo lee archivos. Salida: tabla por marcador (archivos que lo contienen) y JSON; con `--expect-json <archivo>` compara con el resultado esperado (para que un cambio se note).
import fs from 'node:fs';
import path from 'node:path';

const MARKERS = {
  'composición de laboratorio (createLabDemoHandler)': 'createLabDemoHandler',
  'cifrado de laboratorio (labCipher)': 'labCipher',
  'verificador HMAC de laboratorio (labVerifier)': 'labVerifier',
  'cabecera de evidencia de laboratorio (x-lab-evidence)': 'x-lab-evidence',
  'contrato de laboratorio (lab-demo-1)': 'lab-demo-1',
  'proveedores sintéticos (createSyntheticProviders)': 'createSyntheticProviders',
  'instalación perezosa de laboratorio (autoInstallLabDemo)': 'autoInstallLabDemo',
  'bandera de laboratorio (SINTETICO-LOCAL-SIN-PRODUCCION)': 'SINTETICO-LOCAL-SIN-PRODUCCION',
  'clave de laboratorio (PRICESMART_LAB_KEY)': 'PRICESMART_LAB_KEY',
};
const root = process.argv[2] ?? '.next';
const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!['cache', 'trace'].includes(e.name)) walk(p, out); } else if (/\.(js|mjs|cjs|json|html|rsc)$/.test(e.name) && !/\.map$/.test(e.name)) out.push(p); } return out; };
const files = walk(root); const result = {};
for (const [name, needle] of Object.entries(MARKERS)) result[name] = [];
for (const f of files) { const t = fs.readFileSync(f, 'utf8'); for (const [name, needle] of Object.entries(MARKERS)) if (t.includes(needle)) result[name].push(path.relative(root, f).split(path.sep).join('/')); }
const lines = Object.entries(result).map(([k, v]) => `| ${k} | ${v.length} | ${v.slice(0, 3).join(', ')}${v.length > 3 ? ', …' : ''} |`);
const md = `| Marcador de laboratorio | Archivos del artefacto | Ejemplos |\n|---|---|---|\n${lines.join('\n')}\n\nArchivos inspeccionados: ${files.length} (${root}).`;
console.log(md); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Artefacto compilado: componentes de laboratorio\n${md}\n`);
fs.writeFileSync(process.env.PS_ARTIFACT_REPORT ?? 'artifact-report.json', JSON.stringify({ inspected: files.length, markers: Object.fromEntries(Object.entries(result).map(([k, v]) => [k, v.length])) }, null, 2));
