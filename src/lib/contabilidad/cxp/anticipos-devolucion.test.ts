import { beforeEach, describe, expect, it, vi } from 'vitest';

const m=vi.hoisted(()=>({ query:vi.fn(),execute:vi.fn(),beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn(),audit:vi.fn(),exigir:vi.fn(),autorizar:vi.fn() }));
vi.mock('@/lib/db',()=>({getPool:()=>({getConnection:async()=>m})}));
vi.mock('@/lib/tesoreria/ingresos-devolucion',()=>({ORIGEN_DEVOLUCION_CXP:'CXP_DEVOLUCION_ANTICIPO',registrarIngresoDevolucionTx:async()=>({contabilizacion:{eventoId:1,asientoId:1}}),reversarIngresoDevolucionTx:async()=>({reverso:{eventoId:2,asientoId:2}})}));
vi.mock('@/lib/auditoria',()=>({registrarAuditoriaTx:m.audit}));
vi.mock('@/lib/contabilidad/reportes/estados-lab',()=>({exigirLab:m.exigir}));
vi.mock('@/lib/contabilidad/autorizacion-fiscal-b1',()=>({autorizarFiscalB1Tx:m.autorizar}));
import { devolverAnticipoCxpLab } from './anticipos-lab';

const actor={id:3,username:'usuario'};
const datos={anticipoId:9,cuentaBancariaId:1,fecha:'2026-12-12',monto:'25.00',referencia:'REC-1',clave:'clave-devolucion-01'};
beforeEach(()=>{
 vi.clearAllMocks();vi.stubEnv('MIL07_CXP_ANTICIPOS_LAB','si');m.autorizar.mockResolvedValue({permitido:true,entidadIds:[5]});
 m.query.mockImplementation(async(sql:string)=>{
  if(sql.includes('FROM empresas'))return [[{id:7}]];
  if(sql.includes('FROM cont_entidades'))return [[{id:5,activa:1}]];
  if(sql.includes('FROM usuarios'))return [[{id:3}]];
  if(sql.includes('FROM usuario_empresa'))return [[{usuario_id:3}]];
  if(sql.includes('FROM usuario_modulo'))return [[{puede_ver:1,puede_editar:1}]];
  if(sql.includes('SELECT id,huella FROM cxp_anticipo_devolucion_lab'))return [[]];
  if(sql.includes('FROM cxp_anticipo_lab'))return [[{monto:'100.00',moneda:'USD',fecha:'2026-12-01'}]];
  if(sql.includes('FROM cxp_anticipo_aplicacion_lab'))return [[{total:'50.00'}]];
  if(sql.includes('FROM cxp_anticipo_devolucion_lab'))return [[{total:'20.00'}]];
  return [[]];
 });
 m.execute.mockResolvedValue([{insertId:15}]);
});
describe('devolución sintética de anticipo CxP',()=>{
 it('registra en la moneda original, audita y confirma la misma transacción',async()=>{
  await expect(devolverAnticipoCxpLab(7,5,actor,datos)).resolves.toEqual({id:15,repetido:false});
  expect(m.execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cxp_anticipo_devolucion_lab'),expect.arrayContaining([7,5,9,'25.00','USD',3]));
  expect(m.audit).toHaveBeenCalledOnce();expect(m.commit).toHaveBeenCalledOnce();
 });
 it('impide devolver saldo ya aplicado o devuelto y revierte',async()=>{
  await expect(devolverAnticipoCxpLab(7,5,actor,{...datos,monto:'30.01'})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
  expect(m.execute).not.toHaveBeenCalled();expect(m.rollback).toHaveBeenCalledOnce();
 });
 it('deniega si la autorización fiscal fue revocada',async()=>{
  m.autorizar.mockResolvedValue({permitido:false,motivo:'SIN_AUTORIZACION_ENTIDAD'});
  await expect(devolverAnticipoCxpLab(7,5,actor,datos)).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});
  expect(m.execute).not.toHaveBeenCalled();expect(m.rollback).toHaveBeenCalledOnce();
 });
 it('revierte la devolución cuando falla la auditoría',async()=>{
  m.audit.mockRejectedValueOnce(new Error('auditoría'));
  await expect(devolverAnticipoCxpLab(7,5,actor,datos)).rejects.toThrow('auditoría');
  expect(m.rollback).toHaveBeenCalledOnce();expect(m.commit).not.toHaveBeenCalled();
 });
});
