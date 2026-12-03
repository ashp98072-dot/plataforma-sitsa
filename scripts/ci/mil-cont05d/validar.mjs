import fs from 'node:fs';import assert from 'node:assert/strict';
for(const [file,min,suites] of [['unitarias.json',20,['cobros.test.ts','cobros-conexion.test.ts','cxc-http.test.ts','monto.test.ts','antiguedad-cxc-shared.test.ts','antiguedad-cxc-excel.test.ts']],['mariadb.json',20,['cobros.db.test.ts','cxc.db.test.ts','antiguedad-cxc.db.test.ts']]]){
 const r=JSON.parse(fs.readFileSync(`artifacts/mil-cont05d/${file}`,'utf8'));assert.equal(r.success,true,file);assert.equal(r.numFailedTests,0,file);assert.equal(r.numPendingTests,0,file);assert.ok(r.numPassedTests>=min,file);
 for(const name of suites){const s=r.testResults.filter(x=>x.name.replaceAll('\\','/').endsWith('/'+name));assert.equal(s.length,1,name);assert.equal(s[0].status,'passed',name);assert.ok(s[0].assertionResults.length>0&&s[0].assertionResults.every(x=>x.status==='passed'),name);}
}
