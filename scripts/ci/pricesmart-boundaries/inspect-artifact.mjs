// PRICESMART CIERRE-03/04 (E8, P7) — inspección del ARTEFACTO COMPILADO (`.next/` tras `next build`): ¿contiene aún componentes EXCLUSIVOS del laboratorio? Busca marcadores textuales de módulos de laboratorio en los
// archivos del servidor y del cliente. Solo lee archivos. Salida: tabla por marcador (archivos que lo contienen) y JSON.
// CIERRE-04 P7: con `--enforce` el proceso TERMINA con error si algún marcador EXCLUSIVAMENTE SINTÉTICO aparece en el artefacto (debe ser 0). Los marcadores OPERATIVOS que permanecen se declaran con su motivo: no son proveedores ni manejadores sintéticos.
import fs from 'node:fs';
import path from 'node:path';

const MARKERS = {
  'composición de laboratorio (createLabDemoHandler)': 'createLabDemoHandler',
  'cifrado de laboratorio (labCipher)': 'labCipher',
  'verificador HMAC de laboratorio (labVerifier)': 'labVerifier',
  'cabecera de evidencia de laboratorio (x-lab-evidence)': 'x-lab-evidence',
  'contrato de laboratorio (lab-demo-1)': 'lab-demo-1',
  // P7: la IMPLEMENTACIÓN (definición/exportación). La llamada `.createSyntheticProviders(clave)` de `homologation/providers.ts` es código operativo que invoca el gancho registrado; sin la implementación no hace nada.
  'proveedores sintéticos (createSyntheticProviders)': /(?<!\.)createSyntheticProviders/,
  'instalación perezosa de laboratorio (autoInstallLabDemo)': 'autoInstallLabDemo',
  'bandera de laboratorio (SINTETICO-LOCAL-SIN-PRODUCCION)': 'SINTETICO-LOCAL-SIN-PRODUCCION',
  'clave de laboratorio (PRICESMART_LAB_KEY)': 'PRICESMART_LAB_KEY',
};
const root = process.argv[2] ?? '.next';
const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!['cache', 'trace'].includes(e.name)) walk(p, out); } else if (/\.(js|mjs|cjs|json|html|rsc)$/.test(e.name) && !/\.map$/.test(e.name)) out.push(p); } return out; };
const files = walk(root); const result = {};
for (const [name, needle] of Object.entries(MARKERS)) result[name] = [];
for (const f of files) { const t = fs.readFileSync(f, 'utf8'); for (const [name, needle] of Object.entries(MARKERS)) if (typeof needle === 'string' ? t.includes(needle) : needle.test(t)) result[name].push(path.relative(root, f).split(path.sep).join('/')); }
const lines = Object.entries(result).map(([k, v]) => `| ${k} | ${v.length} | ${v.slice(0, 3).join(', ')}${v.length > 3 ? ', …' : ''} |`);
const md = `| Marcador de laboratorio | Archivos del artefacto | Ejemplos |\n|---|---|---|\n${lines.join('\n')}\n\nArchivos inspeccionados: ${files.length} (${root}).`;
console.log(md); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Artefacto compilado: componentes de laboratorio\n${md}\n`);
fs.writeFileSync(process.env.PS_ARTIFACT_REPORT ?? 'artifact-report.json', JSON.stringify({ inspected: files.length, markers: Object.fromEntries(Object.entries(result).map(([k, v]) => [k, v.length])) }, null, 2));

// P7 — clasificación. EXCLUIDOS: código que solo existe para el laboratorio; si aparece en el artefacto de producción, la exclusión falló.
const EXCLUDED = ['composición de laboratorio (createLabDemoHandler)', 'cifrado de laboratorio (labCipher)', 'verificador HMAC de laboratorio (labVerifier)', 'cabecera de evidencia de laboratorio (x-lab-evidence)', 'proveedores sintéticos (createSyntheticProviders)', 'instalación perezosa de laboratorio (autoInstallLabDemo)'];
// PERMITIDOS (operativos, documentados): el contrato `lab-demo-1` lo implementa hoy el enlace con el TMS hasta que exista el contrato D06; la bandera y el nombre de la clave los menciona `lab-gate.ts` / `providers.ts`, que
// solo RECHAZAN (compuertas puras) y que el diagnóstico administrativo reutiliza. Ninguno instala manejadores ni proveedores sintéticos.
const ALLOWED = ['contrato de laboratorio (lab-demo-1)', 'bandera de laboratorio (SINTETICO-LOCAL-SIN-PRODUCCION)', 'clave de laboratorio (PRICESMART_LAB_KEY)'];
const unknown = Object.keys(MARKERS).filter((k) => !EXCLUDED.includes(k) && !ALLOWED.includes(k));
const leaked = EXCLUDED.filter((k) => result[k].length > 0);
if (unknown.length) { console.error(`Marcadores sin clasificar: ${unknown.join('; ')}`); process.exit(2); }
if (process.argv.includes('--enforce')) {
  if (leaked.length) { console.error(`P7 FALLÓ: el artefacto contiene componentes exclusivamente sintéticos: ${leaked.map((k) => `${k} → ${result[k].slice(0, 3).join(', ')}`).join(' | ')}`); process.exit(1); }
  console.log(`P7 OK: ${EXCLUDED.length} marcadores exclusivamente sintéticos con 0 archivos en el artefacto; operativos permitidos: ${ALLOWED.map((k) => `${k} (${result[k].length})`).join('; ')}.`);
}
