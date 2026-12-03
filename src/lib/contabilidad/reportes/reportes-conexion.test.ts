import { beforeEach, describe, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({query:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>({getConnection:async()=>m})}));
vi.mock('./periodo',()=>({resolverPeriodoReporte:async(_c:unknown,_e:unknown,_l:unknown,f:unknown)=>({filtros:f,periodoSeleccionado:null})}));
import { enSolicitudDeLectura } from './reportes';

describe('conexiones de reportes',()=>{
  beforeEach(()=>{vi.resetAllMocks();m.query.mockResolvedValue([[]]);m.commit.mockResolvedValue(undefined);m.rollback.mockResolvedValue(undefined);});
  const ejecutar=(fn=async()=>({ok:true}))=>enSolicitudDeLectura(fn,1,2,{});
  it('libera tras commit confirmado',async()=>{await ejecutar();expect(m.commit).toHaveBeenCalledOnce();expect(m.release).toHaveBeenCalledOnce();expect(m.destroy).not.toHaveBeenCalled();});
  it.each([1,2])('descarta cuando falla la preparación o inicio %s',async(n)=>{m.query.mockImplementationOnce(n===1?()=>Promise.reject(Error('inicio')):()=>Promise.resolve([[]]));if(n===2)m.query.mockRejectedValueOnce(Error('inicio'));await expect(ejecutar()).rejects.toThrow('inicio');expect(m.destroy).toHaveBeenCalledOnce();expect(m.release).not.toHaveBeenCalled();});
  it('consulta fallida con rollback confirmado permite liberar',async()=>{await expect(ejecutar(async()=>{throw Error('consulta');})).rejects.toThrow('consulta');expect(m.rollback).toHaveBeenCalledOnce();expect(m.release).toHaveBeenCalledOnce();expect(m.destroy).not.toHaveBeenCalled();});
  it('descarta si falla el rollback y conserva el error de consulta',async()=>{m.rollback.mockRejectedValue(Error('rollback'));await expect(ejecutar(async()=>{throw Error('consulta');})).rejects.toThrow('consulta');expect(m.destroy).toHaveBeenCalledOnce();expect(m.release).not.toHaveBeenCalled();});
  it('descarta si falla commit, sin asumir que rollback despeja su estado',async()=>{m.commit.mockRejectedValue(Error('commit'));await expect(ejecutar()).rejects.toThrow('commit');expect(m.destroy).toHaveBeenCalledOnce();expect(m.release).not.toHaveBeenCalled();expect(m.rollback).not.toHaveBeenCalled();});
});
