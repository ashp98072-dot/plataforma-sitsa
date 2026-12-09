// PRICESMART HX-03 — verificación de la colección EXCLUSIVA de PriceSmart con un ejecutor OFICIAL (Newman, el ejecutor de línea de comandos de Postman), distinta del ejecutor mínimo
// de `homologacion-externa.e2e.ts` (HX.1), que reproduce `pm.*` a mano. Aquí los scripts de la colección corren en el sandbox de Postman real.
//
// La colección entregada a PriceSmart NO trae autenticación (D02 pendiente). Para ejecutarla contra el LABORATORIO se genera una COPIA TEMPORAL con la firma de laboratorio (HMAC de prueba,
// jamás para exposición externa) añadida al final del prerequest de cada request; la colección del repositorio no se modifica y la firma de laboratorio nunca se publica.
//
//   node scripts/ci/pricesmart-demo/newman-lab.mjs --env <postman-environment.json del laboratorio (demo.mjs up)> [--newman <ruta a newman>] [--out <directorio>]
// Newman NO es dependencia del proyecto: instálelo aparte (`npm install --prefix <dir> newman@6.2.3`) y pase `--newman`. Sin `--newman` se usa `npx --yes newman@6.2.3`.
import cp from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NEWMAN_VERSION = '6.2.3';
const here = path.dirname(fileURLToPath(import.meta.url));
export const COLLECTION = path.resolve(here, '../../../docs/integraciones/pricesmart/homologacion-externa/postman_collection.pricesmart.json');

/** Bloque de firma de LABORATORIO (misma construcción que `e2e-support.ts` y la colección interna api12), deducido de la propia petición. */
export const LAB_SIGNING = [
  '// --- LABORATORIO: firma de prueba (HMAC con la clave del run). NO es el mecanismo M2M definitivo (D02 pendiente). Solo existe en la copia temporal. ---',
  "const segs = pm.variables.replaceIn(pm.request.url.getPath()).split('/').filter(Boolean).slice(5);   // variables resueltas (el id viaja en la ruta como {{...}}); tras api/integrations/pricesmart/v1/orders",
  "const raw = pm.request.body && pm.request.body.raw ? pm.variables.replaceIn(pm.request.body.raw) : '';",
  "if (pm.request.body && pm.request.body.raw) { pm.request.body.raw = raw; }",
  "const method = pm.request.method;",
  "const extId = (method === 'POST' && segs.length === 0) ? JSON.parse(raw).orderId : segs[0];",
  "const op = segs[1] === 'cancellation-requests' ? 'orders:cancel' : (method === 'POST' ? 'orders:create' : 'orders:read');",
  "const ns = JSON.stringify(['api03', 'sandbox', Number(pm.environment.get('tenantA')), 1, pm.environment.get('integrationId')]);",
  "const digest = CryptoJS.SHA256(JSON.stringify(['api03-request-v1', op, ns, pm.environment.get('club'), extId, CryptoJS.SHA256(raw).toString()])).toString();",
  "const now = Date.now();",
  "const proof = { id: 'nm' + Math.random().toString(36).slice(2) + now, issuedAtMs: now, expiresAtMs: now + 60000, bindingDigest: digest };",
  "const b64 = CryptoJS.enc.Base64.stringify(CryptoJS.enc.Utf8.parse(JSON.stringify({ k: 'a', proof: proof }))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');",
  "const sig = CryptoJS.HmacSHA256('api12-lab:' + b64, pm.environment.get('labKey')).toString();",
  "pm.request.headers.upsert({ key: 'x-lab-evidence', value: b64 + '.' + sig });",
];

const leaves = (items) => items.flatMap((i) => (i.item ? leaves(i.item) : [i]));
/** Copia de la colección con la firma de laboratorio al final del prerequest de cada request (crea el evento si falta). */
export function buildLabCollection(col = JSON.parse(fs.readFileSync(COLLECTION, 'utf8'))) {
  const copy = JSON.parse(JSON.stringify(col));
  for (const leaf of leaves(copy.item)) {
    leaf.event ??= []; let pre = leaf.event.find((e) => e.listen === 'prerequest');
    if (!pre) { pre = { listen: 'prerequest', script: { type: 'text/javascript', exec: [] } }; leaf.event.unshift(pre); }
    pre.script.exec.push(...LAB_SIGNING);
  }
  copy.info = { ...copy.info, name: `${copy.info.name} [COPIA TEMPORAL DE LABORATORIO con firma de prueba]` };
  return copy;
}

/** Entorno de Newman para el laboratorio: el del laboratorio (`baseUrl`, `labKey`, `club`, `tenantA`, `integrationId`) más `clubId` = `club`. */
export function buildLabEnvironment(labEnv) {
  const e = labEnv; const values = e.values.filter((v) => v.key !== 'clubId');
  const club = values.find((v) => v.key === 'club')?.value ?? '';
  return { ...e, name: 'PriceSmart homologación — laboratorio (temporal)', values: [...values, { key: 'clubId', value: club }, { key: 'authHeaderName', value: '' }, { key: 'authHeaderValue', value: '' }] };
}

/** Ejecuta Newman y devuelve el informe JSON y un resumen. No lanza si hay aserciones fallidas: las informa. */
/** @param {{ envFile?: string, labEnv?: { name?: string, values: { key: string, value: string }[] }, newmanBin?: string, outDir: string }} o */
export function runNewman({ envFile, labEnv, newmanBin, outDir }) {
  fs.mkdirSync(outDir, { recursive: true });
  const colFile = path.join(outDir, 'coleccion-laboratorio.json'); const envOut = path.join(outDir, 'entorno-laboratorio.json'); const report = path.join(outDir, 'newman-informe.json');
  fs.writeFileSync(colFile, JSON.stringify(buildLabCollection())); fs.writeFileSync(envOut, JSON.stringify(buildLabEnvironment(labEnv ?? JSON.parse(fs.readFileSync(envFile, 'utf8')))));
  const args = ['run', colFile, '-e', envOut, '--reporters', 'cli,json', '--reporter-json-export', report, '--color', 'off', '--timeout-request', '60000'];
  const r = newmanBin ? cp.spawnSync(newmanBin, args, { encoding: 'utf8', timeout: 300000, shell: process.platform === 'win32' })
    : cp.spawnSync('npx', ['--yes', `newman@${NEWMAN_VERSION}`, ...args], { encoding: 'utf8', timeout: 600000, shell: process.platform === 'win32' });
  const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  let summary = null;
  try { const j = JSON.parse(fs.readFileSync(report, 'utf8')); const s = j.run.stats; summary = { requests: s.requests, assertions: s.assertions, scripts: s.prerequestScripts, testScripts: s.testScripts, failures: j.run.failures.map((f) => ({ at: f.source?.name ?? '', error: f.error?.message ?? String(f.error) })) }; } catch { /* sin informe */ }
  return { status: r.status, output: out, summary, report };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const envFile = arg('--env'); if (!envFile) { console.error('Falta --env <postman-environment.json del laboratorio>'); process.exit(2); }
  const res = runNewman({ envFile, newmanBin: arg('--newman'), outDir: path.resolve(arg('--out') ?? path.join(path.dirname(envFile), 'newman')) });
  console.log(res.output.split('\n').slice(-60).join('\n')); console.log(JSON.stringify(res.summary, null, 2));
  process.exit(res.status === 0 && res.summary && res.summary.assertions.failed === 0 && res.summary.failures.length === 0 ? 0 : 1);
}
