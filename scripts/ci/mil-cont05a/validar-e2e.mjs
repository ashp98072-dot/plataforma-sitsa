import assert from 'node:assert/strict';
import fs from 'node:fs';
const dir='artifacts/mil-cont05a-e2e';
const r=JSON.parse(fs.readFileSync(`${dir}/resultado.json`,'utf8'));
assert.equal(r.ok,true);
const required=['factura manual registrada en UI','pago parcial registrado en UI','reverso de pago en UI','pago total luego del reverso','sin permiso no registra pago','aislamiento empresa','sin movimientos bancarios ni asientos en tablas sinteticas'];
assert.equal(r.tests.length,required.length);
for(const name of required){const matches=r.tests.filter(x=>x.name===name);assert.equal(matches.length,1,name);assert.equal(matches[0].status,'passed',name);}
for(const name of ['factura.png','pago-parcial.png','pago-total.png'])assert.ok(fs.statSync(`${dir}/${name}`).size>0,name);
