import assert from 'node:assert/strict';
import fs from 'node:fs';
for (const [file,minimum,suites] of [
  ['unitarias.json',28,['reportes.test.ts','reportes-periodos.test.ts','reportes-conexion.test.ts','estados-provisionales.test.ts','autorizacion-entidad-preparada.test.ts','asientos.test.ts','captura.test.ts','importacion-lab.test.ts']],
  ['mariadb.json',10,['reportes.db.test.ts']],
]) {
  const r=JSON.parse(fs.readFileSync(`artifacts/mil-cont05b/${file}`,'utf8'));
  assert.equal(r.success,true,file); assert.equal(r.numFailedTests,0,file); assert.equal(r.numPendingTests,0,file); assert.ok(r.numPassedTests>=minimum,file);
  for(const name of suites){const found=r.testResults.filter(x=>x.name.replaceAll('\\','/').endsWith('/'+name));assert.equal(found.length,1,name);assert.equal(found[0].status,'passed',name);assert.ok(found[0].assertionResults.length>0&&found[0].assertionResults.every(x=>x.status==='passed'),name);}
}
