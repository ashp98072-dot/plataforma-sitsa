import assert from 'node:assert/strict';
import fs from 'node:fs';

for (const [file, minimum, expected] of [
  ['unit.json', 10, ['origen-compra.test.ts', 'origen-compra-guardas.test.ts', 'cxp-http.test.ts']],
  ['mariadb.json', 33, ['cxp-m3a.db.test.ts']],
]) {
  const report = JSON.parse(fs.readFileSync(`artifacts/mil-cont02b/${file}`, 'utf8'));
  assert.equal(report.success, true, file);
  assert.equal(report.numFailedTests, 0, file);
  assert.equal(report.numPendingTests, 0, file);
  assert.ok(report.numPassedTests >= minimum, file);
  for (const name of expected) {
    const suites = report.testResults.filter(suite => suite.name.replaceAll('\\', '/').endsWith(`/${name}`));
    assert.equal(suites.length, 1, name);
    assert.equal(suites[0].status, 'passed', name);
    assert.ok(suites[0].assertionResults.length > 0, name);
    assert.ok(suites[0].assertionResults.every(test => test.status === 'passed'), name);
  }
}
