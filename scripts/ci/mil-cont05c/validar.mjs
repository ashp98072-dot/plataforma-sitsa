import fs from 'node:fs';import assert from 'node:assert/strict';
for(const [file,min,suites] of [['unitarias.json',17,['conciliacion-sintetica.test.ts','conciliacion-lab.test.ts','bancos.test.ts','bancos-mayor.test.ts','bancos-mayor-http.test.ts']],['mariadb.json',10,['bancos.db.test.ts','bancos-mayor.db.test.ts','conciliacion-sintetica.db.test.ts']]]){
 const r=JSON.parse(fs.readFileSync(`artifacts/mil-cont05c/${file}`,'utf8'));assert.equal(r.success,true,file);assert.equal(r.numFailedTests,0,file);assert.equal(r.numPendingTests,0,file);assert.ok(r.numPassedTests>=min,file);
 for(const s of suites){const a=r.testResults.filter(x=>x.name.replaceAll('\\','/').endsWith('/'+s));assert.equal(a.length,1,s);assert.equal(a[0].status,'passed');assert.ok(a[0].assertionResults.length>0&&a[0].assertionResults.every(x=>x.status==='passed'),s);}
}
