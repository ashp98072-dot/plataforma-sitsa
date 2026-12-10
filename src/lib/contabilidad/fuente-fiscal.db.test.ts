import { readFileSync } from 'node:fs';
import mysql, { type RowDataPacket } from 'mysql2/promise';
import { expect, it } from 'vitest';
import { cambiarAsignacionFiscalTx, leerAsignacionFiscalTx } from './fuente-fiscal-preparada';

it.skipIf(process.env.MIL_FISC_CI !== 'si')('serializa revocación y rechaza una concesión antigua en MariaDB aislada', async () => {
  const port=Number(process.env.MIL_FISC_PORT);
  if (port !== 3407 || process.env.MIL_FISC_DB !== 'fiscal_ci') throw Error('Solo base aislada fiscal_ci en 3407');
  const opciones={host:'127.0.0.1',port,user:'root',password:process.env.MIL_FISC_PASSWORD ?? '',database:'fiscal_ci',multipleStatements:true};
  const pool=mysql.createPool({...opciones,connectionLimit:2});
  const a=await pool.getConnection(), b=await pool.getConnection();
  try {
    const [[info]]=await a.query<RowDataPacket[]>('SELECT VERSION() version,DATABASE() db');
    if (!String(info.version).startsWith('11.8.9-MariaDB') || info.db !== 'fiscal_ci') throw Error('Servidor de CI no coincide');
    await a.query(`CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB;
      CREATE TABLE usuarios(id INT PRIMARY KEY,activo TINYINT NOT NULL) ENGINE=InnoDB;
      CREATE TABLE usuario_empresa(usuario_id INT NOT NULL,empresa_id INT NOT NULL,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;
      CREATE TABLE cont_entidades(empresa_id INT NOT NULL,id INT NOT NULL,activa TINYINT NOT NULL,PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      INSERT INTO empresas VALUES(1),(2); INSERT INTO usuarios VALUES(10,1),(20,1);
      INSERT INTO usuario_empresa VALUES(10,1),(20,1); INSERT INTO cont_entidades VALUES(1,5,1),(2,5,1);`);
    for (const file of ['sql/migrate-2026-12-fiscal-fuente-preparada.sql','sql/migrate-2026-12-fiscal-version-asignacion.sql']) await a.query(readFileSync(file,'utf8'));
    await a.query('INSERT INTO cont_fiscal_autoridades VALUES(1,10,1)');
    const ambito={empresaId:1,entidadId:5,usuarioId:20};
    await a.beginTransaction();
    expect(await leerAsignacionFiscalTx(a,ambito)).toBe(false);
    expect(await cambiarAsignacionFiscalTx(a,1,5,10,20,true,'Prueba de concesión',0)).toBe(1);
    await a.commit();
    await a.beginTransaction(); await b.beginTransaction();
    expect(await cambiarAsignacionFiscalTx(a,1,5,10,20,false,'Prueba de revocación',1)).toBe(2);
    const espera=cambiarAsignacionFiscalTx(b,1,5,10,20,true,'Solicitud antigua',1).then(()=>null,(e:unknown)=>e);
    await a.commit();
    expect(await espera).toMatchObject({message:'Versión fiscal desactualizada.'});
    await b.rollback();
    await a.beginTransaction();
    expect(await leerAsignacionFiscalTx(a,ambito)).toBe(false);
    expect(await leerAsignacionFiscalTx(a,{...ambito,empresaId:2})).toBe(false);
    const [eventos]=await a.query<RowDataPacket[]>('SELECT vigente_nuevo FROM cont_fiscal_eventos ORDER BY id');
    expect(eventos.map(e=>Number(e.vigente_nuevo))).toEqual([1,0]);
    await a.rollback();
  } finally { a.release(); b.release(); await pool.end(); }
}, 30000);
