import {beforeEach,describe,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({query:vi.fn(),beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>({getConnection:async()=>m}),query:vi.fn()}));
import { transaccionCobro } from './cobros';
describe('conexiones de cobros aplicados',()=>{
 beforeEach(()=>{vi.resetAllMocks();for(const fn of [m.query,m.beginTransaction,m.commit,m.rollback])fn.mockResolvedValue(undefined);});
 it('libera tras commit confirmado',async()=>{expect(await transaccionCobro(async()=>42)).toBe(42);expect(m.release).toHaveBeenCalledOnce();expect(m.destroy).not.toHaveBeenCalled();});
 it.each(['query','beginTransaction'] as const)('descarta ante fallo incierto de %s',async metodo=>{m[metodo].mockRejectedValue(Error('inicio'));await expect(transaccionCobro(async()=>42)).rejects.toThrow('inicio');expect(m.destroy).toHaveBeenCalledOnce();expect(m.release).not.toHaveBeenCalled();});
 it('revierte el fallo de operación antes de liberar',async()=>{await expect(transaccionCobro(async()=>{throw Error('operacion');})).rejects.toThrow('operacion');expect(m.rollback).toHaveBeenCalledOnce();expect(m.release).toHaveBeenCalledOnce();});
 it('descarta si falla rollback y conserva el error original',async()=>{m.rollback.mockRejectedValue(Error('rollback'));await expect(transaccionCobro(async()=>{throw Error('operacion');})).rejects.toThrow('operacion');expect(m.destroy).toHaveBeenCalledOnce();expect(m.release).not.toHaveBeenCalled();});
 it('descarta ante commit incierto sin devolver la conexión al pool',async()=>{m.commit.mockRejectedValue(Error('commit'));await expect(transaccionCobro(async()=>42)).rejects.toThrow('commit');expect(m.destroy).toHaveBeenCalledOnce();expect(m.release).not.toHaveBeenCalled();expect(m.rollback).not.toHaveBeenCalled();});
});
