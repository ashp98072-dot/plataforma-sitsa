import {randomInt,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import mysql, {type RowDataPacket} from 'mysql2/promise';
import {expect,it} from 'vitest';
import {getPool} from '@/lib/db';
import {listarAnticiposLab,registrarAnticipoLab} from '@/lib/facturacion/anticipos-lab';

it('registra una sola vez, verifica aislamiento y conserva trazabilidad en MariaDB sintética',async()=>{
 if(process.env.MIL06_PRUEBA_ANTICIPOS!=='si'||process.platform!=='win32')throw Error('Esta prueba exige laboratorio sintético explícito.');
 const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
 const password=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,'utf8'))?.[1];if(!password)throw Error('Credencial sintética no disponible.');
 const root=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
 try{
 const [[s]]=await root.query<RowDataPacket[]>('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port port,VERSION() version');
 if(s.db!=='mil06_sintetico'||String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase()!==`${raiz}/datos-sinteticos`.toLowerCase()||s.binding!=='127.0.0.1'||Number(s.port)!==3407||!String(s.version).startsWith('11.8.9-MariaDB'))throw Error('Servidor ajeno al laboratorio.');
 const id=randomInt(100000000,999999999),actor={empresaId:1,usuarioId:id,usuario:`prueba_anticipo_${id}`},clave=randomUUID();
 await root.beginTransaction();
 try{
  await root.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas) VALUES(?,?,?,'Contabilidad',1,0)",[id,actor.usuario,'Prueba sintética anticipos']);
  await root.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id]);
  await root.execute("INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,'cxc_cobros',1,0,1,0)",[id]);
  await root.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[id,id]);
  await root.commit();
 }catch(e){await root.rollback();throw e;}
 const entrada={clienteId:1,fecha:'2026-01-02',monto:'12.34',moneda:'GTQ',referencia:`Prueba sintética ${clave}`,clave};
 const [a,b]=await Promise.all([registrarAnticipoLab(actor,5,entrada),registrarAnticipoLab(actor,5,entrada)]);
 expect(a.id).toBe(b.id);expect([a.repetido,b.repetido].sort()).toEqual([false,true]);
 await expect(registrarAnticipoLab(actor,5,{...entrada,monto:'12.35'})).rejects.toThrow('Clave ya usada');
 await expect(registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID()})).rejects.toMatchObject({code:'ER_DUP_ENTRY'});
 await expect(registrarAnticipoLab(actor,5,{...entrada,clienteId:2147483647,clave:randomUUID()})).rejects.toThrow('Cliente no disponible');
 const filas=await listarAnticiposLab(actor,5);expect(filas.find(x=>x.id===a.id)).toMatchObject({clienteId:1,monto:'12.34',disponible:'12.34',moneda:'GTQ'});
 await expect(listarAnticiposLab({...actor,empresaId:2},5)).rejects.toThrow('Entidad no disponible');
 const [audit]=await getPool().query('SELECT id FROM auditoria WHERE empresa_id=1 AND accion=? AND detalle LIKE ?',['cxc_anticipo_lab',`%anticipo #${a.id};%`]);
 expect(audit).toHaveLength(1);
 await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 await expect(registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID(),referencia:randomUUID()})).rejects.toThrow('Sin autorización fiscal');
 await expect(listarAnticiposLab(actor,5)).rejects.toThrow('Sin autorización fiscal');
 await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 await root.execute("UPDATE usuario_modulo SET puede_editar=0 WHERE usuario_id=? AND empresa_id IS NULL AND modulo='cxc_cobros'",[id]);
 await expect(registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID(),referencia:randomUUID()})).rejects.toThrow('Permiso de CxC no vigente');
 await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 await expect(root.execute("INSERT INTO fact_anticipo_lab(empresa_id,entidad_id,cliente_id,fecha,monto,referencia,clave,huella,creado_por,moneda) VALUES(1,5,2147483647,'2026-01-02',1,?,?,?,?, 'GTQ')",[randomUUID(),randomUUID(),'a'.repeat(64),id])).rejects.toMatchObject({code:'ER_NO_REFERENCED_ROW_2'});
 await expect(root.execute("INSERT INTO fact_anticipo_aplicacion_lab(empresa_id,entidad_id,cliente_id,anticipo_id,factura_id,fecha,monto,moneda,clave,huella,creado_por) VALUES(1,5,2147483647,?,1,'2026-01-02',1,'GTQ',?,?,?)",[a.id,randomUUID(),'a'.repeat(64),id])).rejects.toMatchObject({code:'ER_NO_REFERENCED_ROW_2'});
 }finally{await root.end();}
});
