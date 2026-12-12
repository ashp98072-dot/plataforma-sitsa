import fs from 'node:fs';
import assert from 'node:assert/strict';
for (const [file, minimum, names] of [
  ['h02.json',4,['mil-cxp08-concurrencia.db.test.ts']],
  ['pagos.json',30,['cxp-m3b1.db.test.ts','antiguedad.db.test.ts','estado-cuenta.db.test.ts']],
]) {
  const r=JSON.parse(fs.readFileSync(`artifacts/mil-cont05a/${file}`,'utf8'));
  assert.equal(r.success,true,file);assert.equal(r.numFailedTests,0,file);assert.equal(r.numPendingTests,0,file);assert.ok(r.numPassedTests>=minimum,file);
  for(const name of names){const s=r.testResults.filter(x=>x.name.replaceAll('\\','/').endsWith(`/${name}`));assert.equal(s.length,1,name);assert.equal(s[0].status,'passed',name);assert.ok(s[0].assertionResults.length>0&&s[0].assertionResults.every(x=>x.status==='passed'),name);}
}
