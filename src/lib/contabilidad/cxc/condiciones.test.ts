import { beforeEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({query:vi.fn(),execute:vi.fn(),auth:vi.fn(),lab:vi.fn(),scope:vi.fn()}));
vi.mock('../estados/estados',()=>({conTx:async (fn:(c:unknown)=>unknown)=>fn(m)}));
vi.mock('../motor',()=>({esLaboratorioTx:m.lab}));
vi.mock('../ambito',()=>({AccesoContable:class extends Error { constructor(s:string,public status=403){super(s);} },bloquearAmbito:m.scope}));
vi.mock('../autorizacion-fiscal-b1',()=>({autorizarFiscalB1Tx:m.auth}));
import { acreditarVencimiento, guardarCondicion } from './condiciones';
const a={entidadId:5,usuarioId:9,admin:false};
beforeEach(()=>{vi.resetAllMocks();m.lab.mockResolvedValue(true);m.auth.mockResolvedValue({permitido:true});m.query.mockResolvedValue([[{id:4,fecha:'2026-01-01'}]]);m.execute.mockResolvedValue([{}]);});
it('registra crédito explícito con fuente y ámbito',async()=>{
 await guardarCondicion(1,a,{clienteId:4,tipo:'CREDITO',dias:30,procedencia:'Contrato firmado'});
 expect(m.execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cxc_condicion_lab'),[1,5,4,'CREDITO',30,'Contrato firmado',9]);
});
it('no admite plazo supuesto ni fechas imposibles',async()=>{
 await expect(guardarCondicion(1,a,{clienteId:4,tipo:'CREDITO',procedencia:'Contrato'})).rejects.toThrow();
 await expect(acreditarVencimiento(1,a,{facturaId:4,fechaVencimiento:'2026-02-29',procedencia:'Contrato'})).rejects.toThrow();
 expect(m.execute).not.toHaveBeenCalled();
});
it('deniega revocación fiscal y base no marcada como laboratorio',async()=>{
 m.auth.mockResolvedValueOnce({permitido:false});
 await expect(guardarCondicion(1,a,{clienteId:4,tipo:'CONTADO',procedencia:'Contrato'})).rejects.toThrow();
 m.lab.mockResolvedValueOnce(false);
 await expect(guardarCondicion(1,a,{clienteId:4,tipo:'CONTADO',procedencia:'Contrato'})).rejects.toThrow();
 expect(m.execute).not.toHaveBeenCalled();
});
it('no acredita vencimiento anterior a la emisión',async()=>{
 await expect(acreditarVencimiento(1,a,{facturaId:4,fechaVencimiento:'2025-12-31',procedencia:'Contrato'})).rejects.toThrow();
 expect(m.execute).not.toHaveBeenCalled();
});
