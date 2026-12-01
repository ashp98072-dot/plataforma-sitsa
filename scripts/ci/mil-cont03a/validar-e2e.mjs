import assert from 'node:assert/strict';
import fs from 'node:fs';

const dir = 'artifacts/mil-cont03a-e2e';
const report = JSON.parse(fs.readFileSync(`${dir}/resultado.json`, 'utf8'));
const required = [
  'navegacion y bloqueo desde interfaz',
  'cambio de entidad reinicia confirmacion',
  'GET /api/empresas/qa/contabilidad/cxp/origen-compra 503',
  'GET /api/empresas/qa/contabilidad/cxp/origen-compra/3/7 503',
  'POST /api/empresas/qa/contabilidad/cxp/origen-compra/3/7/preview 503',
  'permisos insuficientes 403',
  'permiso de compras insuficiente 403',
  'aislamiento de empresa 403',
  'tablas sinteticas sin escrituras',
];
assert.equal(report.ok, true);
assert.equal(report.tests.length, required.length);
for (const name of required) {
  const matches = report.tests.filter(test => test.name === name);
  assert.equal(matches.length, 1, name);
  assert.equal(matches[0].status, 'passed', name);
}
for (const name of ['bloqueo-entidad-a.png', 'bloqueo-entidad-b.png']) {
  assert.equal(report.screenshots.filter(item => item === name).length, 1, name);
  assert.ok(fs.statSync(`${dir}/${name}`).size > 0, name);
}
assert.equal(report.snapshot.before, report.snapshot.after);
console.log('Evidencia E2E completa y sin omisiones.');
