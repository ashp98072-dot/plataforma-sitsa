import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({query:vi.fn(),execute:vi.fn(),beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn(),audit:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>({getConnection:async()=>m})}));
vi.mock('@/lib/auditoria',()=>({registrarAuditoriaTx:m.audit}));
import {conciliarBancoLab} from './conciliacion-lab';
const ctx={empresa:1,ambito:{entidadId:5,usuarioId:93,admin:false},banco:2,usuario:'operador'};
const servidor={db:'mil06_sintetico',datadir:'D:\\Desarrollo\\Novalvion\\Milenium-Laboratorio\\datos-sinteticos\\',binding:'127.0.0.1',port:3407,version:'11.8.9-MariaDB'};
beforeEach(()=>{vi.clearAllMocks();m.query.mockReset();m.execute.mockReset();for(const [k,v] of Object.entries({MIL06_ESTADOS_LAB:'si',DB_USER:'mil06_app',DB_NAME:'mil06_sintetico',DB_HOST:'127.0.0.1',DB_PORT:'3407'}))vi.stubEnv(k,v);});
it('deniega fuera del laboratorio antes de cualquier consulta',async()=>{vi.stubEnv('MIL06_ESTADOS_LAB','');await expect(conciliarBancoLab(ctx,'X',10)).rejects.toThrow('Laboratorio no disponible');expect(m.query).not.toHaveBeenCalled();});
it('rechaza una línea ya conciliada en otra cuenta de la misma entidad',async()=>{
 m.query.mockResolvedValueOnce([[servidor]]).mockResolvedValueOnce([[{id:1}]]).mockResolvedValueOnce([[{id:5,activa:1}]]).mockResolvedValueOnce([[{id:2}]])
  .mockResolvedValueOnce([[{externo:'X',fecha:'2026-01-01',importe:'7.00',tipo:'DEPOSITO',referencia:'QA',reversa_de:null}]])
  .mockResolvedValueOnce([[{id:10,fecha:'2026-01-01',debe:'7.00',haber:'0.00',numero:'QA'}]])
  .mockResolvedValueOnce([[{id:123}]]);
 await expect(conciliarBancoLab(ctx,'X',10)).rejects.toMatchObject({status:409});
 expect(m.query).toHaveBeenLastCalledWith(expect.stringContaining('OR detalle_id=?'),[1,5,2,'X',10]);
 expect(m.execute).not.toHaveBeenCalled();expect(m.audit).not.toHaveBeenCalled();expect(m.rollback).toHaveBeenCalledOnce();
});
