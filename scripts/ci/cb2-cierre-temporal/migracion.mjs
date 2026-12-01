import fs from 'node:fs';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { createHash } from 'node:crypto';

if (process.env.CB2_TEMPORAL !== '1') throw Error('Solo CI aislado');
const c = await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password:'cb2-local-ci-only',multipleStatements:true});
const evidence = {};
const file = name => fs.readFileSync(`sql/${name}`, 'utf8');
const q = async sql => (await c.query(sql))[0];
const migration = file('migrate-2026-11-cb2-equivalencias-placas.sql');
try {
  const version = await q('SELECT VERSION() AS version');
  assert.match(version[0].version, /^11\.8\.9-MariaDB/);
  await q('CREATE DATABASE cb2_premerge_sintetico CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');
  await q('USE cb2_premerge_sintetico');
  await q(fs.readFileSync('scripts/ci/combustibles-pr2-lab/base.sql', 'utf8'));
  const before = await q('SELECT * FROM empresas ORDER BY id; SELECT * FROM usuarios ORDER BY id; SELECT * FROM compras_proveedores ORDER BY id; SELECT * FROM flota_vehiculos ORDER BY id');
  const pre = await q(file('preflight-2026-11-cb2-equivalencias-placas.sql'));
  assert.equal(pre[0][0].esquema_actual, 'cb2_premerge_sintetico');
  assert.equal(pre[1].length, 4);
  assert(pre[1].every(r => r.ENGINE === 'InnoDB'));
  assert.equal(pre[2].length, 5);
  assert(pre[2].every(r => /^int(?:\(\d+\))?$/i.test(r.COLUMN_TYPE)));
  assert(pre[5].some(r => r.TABLE_NAME === 'compras_proveedores' && Number(r.NON_UNIQUE) === 0 && r.columnas === 'empresa_id,id'));
  assert.equal(pre[6].length, 0);
  evidence.version = version; evidence.preflight = pre; evidence.migrationSha256 = createHash('sha256').update(migration).digest('hex');
  await q(migration);
  const post = await q(file('postcheck-2026-11-cb2-equivalencias-placas.sql'));
  const ddl = await q('SHOW CREATE TABLE flota_cb2_placas_equivalencias');
  assert.equal(post[0][0].ENGINE, 'InnoDB');
  assert.equal(post[1].length, 11);
  assert(post[2].some(r => r.INDEX_NAME === 'PRIMARY' && Number(r.NON_UNIQUE) === 0 && r.columnas === 'empresa_id,proveedor_id,placa_hash'));
  assert.equal(post[4].length, 6);
  assert.equal(post[5].length, 1);
  assert.equal(Number(post[6][0].equivalencias), 0);
  evidence.postcheck = post; evidence.showCreateTable = ddl;
  const after = await q('SELECT * FROM empresas ORDER BY id; SELECT * FROM usuarios ORDER BY id; SELECT * FROM compras_proveedores ORDER BY id; SELECT * FROM flota_vehiculos ORDER BY id');
  assert.deepEqual(after, before);
  const insert = 'INSERT INTO flota_cb2_placas_equivalencias (empresa_id,proveedor_id,placa_hash,placa_normalizada,placa_original,vehiculo_id,motivo,creado_por,creado_en,revocado_por,revocado_en) VALUES (?,?,?,?,?,?,?,?,?,?,?)';
  const valid = [1,1,'a'.repeat(64),'125CCN','125 CCN',1,'sintetico',1,'2026-01-01 00:00:00',null,null];
  await c.execute(insert, valid);
  const rejected = async (name, values, codes) => {
    let error;
    try { await c.execute(insert, values); } catch (e) { error = e; }
    assert(error, `${name}: insercion aceptada indebidamente`);
    const checkMariaDB = codes.includes('ER_CONSTRAINT_FAILED') && error.errno === 4025 && String(error.message).includes('ck_cb2placa_revocacion');
    assert(codes.includes(error.code) || checkMariaDB, `${name}: ${error.code} ${error.errno} ${error.message}`);
    return {name,code:error.code,errno:error.errno,message:error.message};
  };
  const change = (i,v) => { const a=[...valid]; a[2] = String(i).padStart(64,'0'); a[i===0?0:i]=v; return a; };
  const cases = [];
  cases.push(await rejected('clave primaria duplicada', valid, ['ER_DUP_ENTRY']));
  for (const [name,idx,val] of [['empresa',0,999],['proveedor cruzado',1,3],['vehiculo',5,999],['creador',7,999],['revocador',9,999]]) {
    const values=change(idx,val); if(idx===9) values[10]='2026-01-01 00:00:00';
    cases.push(await rejected(name,values,['ER_NO_REFERENCED_ROW_2']));
  }
  const bad1=[...valid]; bad1[2]='b'.repeat(64); bad1[9]=1;
  const bad2=[...valid]; bad2[2]='c'.repeat(64); bad2[10]='2026-01-01 00:00:00';
  cases.push(await rejected('CHECK revocador sin fecha',bad1,['ER_CONSTRAINT_FAILED']));
  cases.push(await rejected('CHECK fecha sin revocador',bad2,['ER_CONSTRAINT_FAILED']));
  const revoked=[...valid]; revoked[2]='d'.repeat(64); revoked[9]=1; revoked[10]='2026-01-01 00:00:00'; await c.execute(insert, revoked);
  evidence.restricciones = cases; evidence.datosAnterioresIntactos = true;
  fs.writeFileSync('migracion-evidencia.json', JSON.stringify(evidence,null,2));
} finally { await c.end(); }
