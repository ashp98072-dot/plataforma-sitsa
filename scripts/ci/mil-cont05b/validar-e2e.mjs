import assert from 'node:assert/strict';
import fs from 'node:fs';
const dir='artifacts/mil-cont05b-navegador',r=JSON.parse(fs.readFileSync(`${dir}/resultado.json`,'utf8'));
const required=['diario y partida doble','mayor saldos calculados','balance y coherencia','exportacion excel','sin permiso','entidad ajena'];
assert.equal(r.ok,true);assert.equal(r.tests.length,required.length);
for(const name of required){const tests=r.tests.filter(t=>t.name===name);assert.equal(tests.length,1,name);assert.equal(tests[0].status,'passed',name);}
for(const name of ['diario.png','mayor.png','balance.png'])assert.ok(fs.statSync(`${dir}/${name}`).size>0,name);
