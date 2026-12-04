import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({query:vi.fn(),execute:vi.fn(),beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn(),registrar:vi.fn(),bloquear:vi.fn(),exigir:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>({getConnection:async()=>m})}));
vi.mock('./reportes/estados-lab',()=>({exigirLab:m.exigir}));
vi.mock('./ambito',()=>({bloquearAmbito:m.bloquear,AccesoContable:class extends Error {constructor(message:string,public status=403){super(message);}}}));
vi.mock('./asientos',async(importOriginal)=>{const real=await importOriginal<typeof import('./asientos')>();return {...real,registrarAsientoTx:m.registrar};});
import { registrarAsientoLab } from './asientos-lab';
import { asientoSchema } from './asientos';
const sesion='d2261234-35e0-4bde-8744-a18145fec513';
const op='f49a1d89-bd91-48a2-b42f-8c29c85493c4',ambito={entidadId:5,usuarioId:93,admin:false};
const datos={numero:'LAB-001',fecha:'2026-02-03',glosa:'Prueba',lineas:[{cuentaId:51,debe:7,haber:0},{cuentaId:52,debe:0,haber:7}]};
beforeEach(()=>{vi.clearAllMocks();m.query.mockReset();m.registrar.mockReset();});
describe('registro idempotente sintético',()=>{
  it('confirma partida y operación en una transacción',async()=>{
    m.query.mockResolvedValueOnce([[]]);m.registrar.mockResolvedValueOnce(8);
    await expect(registrarAsientoLab(1,'conta_qa',ambito,datos,op,sesion)).resolves.toEqual({id:8,repetida:false});
    expect(m.execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cont_asiento_operacion_lab'),expect.arrayContaining([1,5,op,93,8]));
    expect(m.commit).toHaveBeenCalledOnce();
  });
  it('recupera el resultado confirmado sin volver a registrar',async()=>{
    const huella=createHash('sha256').update(JSON.stringify(asientoSchema.parse(datos))).digest('hex');
    m.query.mockResolvedValueOnce([[{actor_id:93,sesion_id:sesion,huella,asiento_id:8}]]);
    await expect(registrarAsientoLab(1,'conta_qa',ambito,datos,op,sesion)).resolves.toEqual({id:8,repetida:true});
    expect(m.registrar).not.toHaveBeenCalled();
  });
  it('rechaza reutilización por otra persona o con contenido distinto',async()=>{
    m.query.mockResolvedValueOnce([[{actor_id:94,sesion_id:sesion,huella:'diferente',asiento_id:8}]]);
    await expect(registrarAsientoLab(1,'conta_qa',ambito,datos,op,sesion)).rejects.toThrow('otra solicitud');
    expect(m.rollback).toHaveBeenCalledOnce();expect(m.registrar).not.toHaveBeenCalled();
  });
  it('rechaza recuperación de otra sesión incluso para la misma persona',async()=>{
    const huella=createHash('sha256').update(JSON.stringify(asientoSchema.parse(datos))).digest('hex');
    m.query.mockResolvedValueOnce([[{actor_id:93,sesion_id:'12bc1234-35e0-4bde-8744-a18145fec513',huella,asiento_id:8}]]);
    await expect(registrarAsientoLab(1,'conta_qa',ambito,datos,op,sesion)).rejects.toThrow('sesión');
    expect(m.rollback).toHaveBeenCalledOnce();expect(m.registrar).not.toHaveBeenCalled();
  });
  it('descarta la conexión si la confirmación queda incierta',async()=>{
    m.query.mockResolvedValueOnce([[]]);m.registrar.mockResolvedValueOnce(8);m.commit.mockRejectedValueOnce(Error('conexión perdida'));
    await expect(registrarAsientoLab(1,'conta_qa',ambito,datos,op,sesion)).rejects.toThrow('conexión perdida');
    expect(m.destroy).toHaveBeenCalledOnce();expect(m.release).not.toHaveBeenCalled();
  });
});
