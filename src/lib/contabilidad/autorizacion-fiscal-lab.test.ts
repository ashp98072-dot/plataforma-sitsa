import {beforeEach,describe,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({query:vi.fn(),execute:vi.fn(),beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn(),audit:vi.fn(),bloquear:vi.fn(),exigir:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>({getConnection:async()=>m})}));
vi.mock('@/lib/auditoria',()=>({registrarAuditoriaTx:m.audit}));
vi.mock('./reportes/estados-lab',()=>({exigirLab:m.exigir}));
vi.mock('./ambito',()=>({bloquearAmbito:m.bloquear,AccesoContable:class extends Error {constructor(message:string,public status=403){super(message);}}}));
import {asignarFiscalLab,autorizacionFiscalLabTx} from './autorizacion-fiscal-lab';
const ambito={entidadId:5,usuarioId:93,admin:true};
beforeEach(()=>{vi.clearAllMocks();m.query.mockReset();m.audit.mockReset();});
describe('autoridad fiscal sintética',()=>{
  it('deniega por defecto incluso a Admin sin autoridad explícita',async()=>{
    m.query.mockResolvedValueOnce([[]]);
    await expect(asignarFiscalLab(1,ambito,'admin',94,true,'Prueba sintética')).rejects.toThrow('Sin autoridad');
    expect(m.execute).not.toHaveBeenCalled();expect(m.rollback).toHaveBeenCalledOnce();
  });
  it('asigna y audita en la misma transacción',async()=>{
    m.query.mockResolvedValueOnce([[{usuario_id:93}]]).mockResolvedValueOnce([[{id:94}]]).mockResolvedValueOnce([[]]);
    await asignarFiscalLab(1,ambito,'conta_qa',94,true,'Prueba sintética');
    expect(m.execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cont_fiscal_autorizacion_lab'),[1,5,94,1,93]);
    expect(m.audit).toHaveBeenCalledWith(m,expect.objectContaining({accion:'fiscal_lab'}));expect(m.commit).toHaveBeenCalledOnce();
  });
  it('revierte cuando falla la auditoría',async()=>{
    m.query.mockResolvedValueOnce([[{usuario_id:93}]]).mockResolvedValueOnce([[{id:94}]]).mockResolvedValueOnce([[{vigente:1}]]);m.audit.mockRejectedValueOnce(Error('auditoría'));
    await expect(asignarFiscalLab(1,ambito,'conta_qa',94,false,'Revocación sintética')).rejects.toThrow('auditoría');expect(m.rollback).toHaveBeenCalledOnce();expect(m.commit).not.toHaveBeenCalled();
  });
  it('la consulta transaccional deniega la ausencia y bloquea la fila',async()=>{
    m.query.mockResolvedValueOnce([[]]);
    await expect(autorizacionFiscalLabTx(m as never,1,5,94)).resolves.toBe(false);
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'),[1,5,94]);
  });
  it('valida el ámbito y exige usuario activo, pertenencia y entidad activa sin excepción de administrador',async()=>{
    await expect(autorizacionFiscalLabTx(m as never,1,5,0)).resolves.toBe(false);
    expect(m.query).not.toHaveBeenCalled();
    m.query.mockResolvedValueOnce([[{vigente:1}]]);
    await expect(autorizacionFiscalLabTx(m as never,1,5,94)).resolves.toBe(true);
    expect(m.query).toHaveBeenCalledWith(expect.stringMatching(/u\.activo=1[\s\S]*usuario_empresa[\s\S]*e\.activa=1[\s\S]*FOR UPDATE/),[1,5,94]);
  });
});
