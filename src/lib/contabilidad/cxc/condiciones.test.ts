import { beforeEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({query:vi.fn(),execute:vi.fn(),auth:vi.fn(),lab:vi.fn(),scope:vi.fn(),beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>({getConnection:async()=>m})}));
vi.mock('../motor',()=>({esLaboratorioTx:m.lab}));
vi.mock('../ambito',()=>({AccesoContable:class extends Error { constructor(s:string,public status=403){super(s);} },bloquearAmbito:m.scope}));
vi.mock('../autorizacion-fiscal-b1',()=>({autorizarFiscalB1Tx:m.auth}));
import { acreditarVencimiento, acreditarVencimientoEnEmisionTx, guardarCondicion } from './condiciones';
const a={entidadId:5,usuarioId:9,admin:false};
const k='clave-sintetica-0001';
it('tipifica la incompatibilidad de fecha o cliente conservando el estado 409',async()=>{
 m.lab.mockResolvedValue(true);m.auth.mockResolvedValue({permitido:true});
 m.query.mockResolvedValue([[{id:4,cliente_id:8,fecha:'2026-01-01',estado_admin:'Emitida'}]]);
 await expect(acreditarVencimientoEnEmisionTx(m as never,{empresaId:1,entidadId:5,usuarioId:9},{facturaId:4,clienteId:4,fechaEmision:'2026-01-01'})).rejects.toMatchObject({codigo:'FACTURA_DATOS_INCONSISTENTES',status:409});
});
beforeEach(()=>{vi.resetAllMocks();m.lab.mockResolvedValue(true);m.auth.mockResolvedValue({permitido:true});m.query.mockImplementation(async(sql:string)=>sql.includes('SELECT huella')||sql.includes('SELECT id FROM cxc_vencimiento_lab')?[[]]:[[{id:4,fecha:'2026-01-01'}]]);m.execute.mockResolvedValue([{}]);});
it('registra crédito explícito con fuente y ámbito',async()=>{
 await guardarCondicion(1,a,{clienteId:4,tipo:'CREDITO',dias:30,procedencia:'Contrato firmado',clave:k});
 expect(m.execute).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO cxc_condicion_lab'),expect.arrayContaining([1,5,4,'CREDITO',30,'Contrato firmado',9,k]));
});
it('no admite plazo supuesto ni fechas imposibles',async()=>{
 await expect(guardarCondicion(1,a,{clienteId:4,tipo:'CREDITO',procedencia:'Contrato',clave:k})).rejects.toThrow();
 await expect(acreditarVencimiento(1,a,{facturaId:4,fechaVencimiento:'2026-02-29',procedencia:'Contrato',clave:k})).rejects.toThrow();
 expect(m.execute).not.toHaveBeenCalled();
});
it('deniega revocación fiscal y base no marcada como laboratorio',async()=>{
 m.auth.mockResolvedValueOnce({permitido:false});
 await expect(guardarCondicion(1,a,{clienteId:4,tipo:'CONTADO',procedencia:'Contrato',clave:k})).rejects.toThrow();
 m.lab.mockResolvedValueOnce(false);
 await expect(guardarCondicion(1,a,{clienteId:4,tipo:'CONTADO',procedencia:'Contrato',clave:k})).rejects.toThrow();
 expect(m.execute).not.toHaveBeenCalled();
});
it('no acredita vencimiento anterior a la emisión',async()=>{
 await expect(acreditarVencimiento(1,a,{facturaId:4,fechaVencimiento:'2025-12-31',procedencia:'Contrato',clave:k})).rejects.toThrow();
 expect(m.execute).not.toHaveBeenCalled();
});
it('reutiliza la misma clave y rechaza contenido distinto',async()=>{
 const solicitud={clienteId:4,tipo:'CREDITO',dias:30,procedencia:'Contrato firmado',clave:k};
 await guardarCondicion(1,a,solicitud);
 const h=m.execute.mock.calls[0][1][8];
 m.execute.mockClear();
 m.query.mockImplementation(async(sql:string)=>sql.includes('SELECT huella')?[[{huella:h}]]:[[{id:4,fecha:'2026-01-01'}]]);
 await expect(guardarCondicion(1,a,solicitud)).resolves.toEqual({ok:true,repetido:true});
 await expect(guardarCondicion(1,a,{...solicitud,dias:60})).rejects.toMatchObject({status:409});
 expect(m.execute).not.toHaveBeenCalled();
});
