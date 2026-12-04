import {randomUUID} from 'node:crypto';
import {expect,it} from 'vitest';
import {getPool} from '@/lib/db';
import {listarAnticiposLab,registrarAnticipoLab} from '@/lib/facturacion/anticipos-lab';

it('registra una sola vez, verifica aislamiento y conserva trazabilidad en MariaDB sintética',async()=>{
 if(process.env.MIL06_PRUEBA_ANTICIPOS!=='si')throw Error('Esta prueba exige laboratorio sintético explícito.');
 const actor={empresaId:1,usuarioId:93,usuario:'conta_qa'},clave=randomUUID();
 const entrada={clienteId:1,fecha:'2026-01-02',monto:'12.34',referencia:`Prueba sintética ${clave}`,clave};
 const [a,b]=await Promise.all([registrarAnticipoLab(actor,5,entrada),registrarAnticipoLab(actor,5,entrada)]);
 expect(a.id).toBe(b.id);expect([a.repetido,b.repetido].sort()).toEqual([false,true]);
 await expect(registrarAnticipoLab(actor,5,{...entrada,monto:'12.35'})).rejects.toThrow('Clave ya usada');
 await expect(registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID()})).rejects.toMatchObject({code:'ER_DUP_ENTRY'});
 await expect(registrarAnticipoLab(actor,5,{...entrada,clienteId:2147483647,clave:randomUUID()})).rejects.toThrow('Cliente no disponible');
 const filas=await listarAnticiposLab(1,5);expect(filas.find(x=>x.id===a.id)).toMatchObject({clienteId:1,monto:'12.34',disponible:'12.34'});
 await expect(listarAnticiposLab(2,5)).rejects.toThrow('Entidad no disponible');
 const [audit]=await getPool().query('SELECT id FROM auditoria WHERE empresa_id=1 AND accion=? AND detalle LIKE ?',['cxc_anticipo_lab',`%anticipo #${a.id};%`]);
 expect(audit).toHaveLength(1);
});
