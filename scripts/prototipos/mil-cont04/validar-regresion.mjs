import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const r = JSON.parse(readFileSync('artifacts/mil-cont04/regresion.json', 'utf8'));
assert.equal(r.success, true); assert.equal(r.numFailedTests, 0); assert.equal(r.numPendingTests, 0);
for (const name of ['recepcion-nucleo-laboratorio.test.ts', 'recepcion-nucleo-laboratorio.db.test.ts', 'recepcion-preparada.test.ts', 'requerimientos.test.ts', 'requerimiento-estado.test.ts', 'requerimiento-api.test.ts', 'origen-compra.test.ts', 'cxp-http.test.ts']) {
  const suites = r.testResults.filter(s => s.name.replaceAll('\\', '/').endsWith(`/${name}`));
  assert.equal(suites.length, 1, name); assert.equal(suites[0].status, 'passed', name);
  assert.ok(suites[0].assertionResults.length > 0 && suites[0].assertionResults.every(t => t.status === 'passed'), name);
}
