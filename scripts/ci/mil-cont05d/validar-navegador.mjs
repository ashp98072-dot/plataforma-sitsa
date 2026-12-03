import fs from 'node:fs';import assert from 'node:assert/strict';
const dir='artifacts/mil-cont05d-navegador',r=JSON.parse(fs.readFileSync(`${dir}/resultado.json`,'utf8'));
const required=['factura visible con permiso','cobro parcial no administrador','saldo coherente','empresa ajena denegada','permiso insuficiente','cobro aplicado parcial y total','saldos de aplicaciones','repeticion idempotente','sin duplicados y auditoria','confirmacion activa bloquea anulacion','anulacion y restauracion','saldos restaurados','anulacion auditada','escritura denegada sin permiso','cobros no generan partidas','diario y balance mismo esquema tras cobros','catalogo bancario y mayor misma partida'];assert.equal(r.ok,true);assert.equal(r.tests.length,required.length);
for(const name of required)assert.equal(r.tests.filter(x=>x===name).length,1,name);
for(const name of ['documentos.png','cobro-parcial.png','cobro-multiple.png','diario-tras-cobros.png'])assert.ok(fs.statSync(`${dir}/${name}`).size>0,name);
