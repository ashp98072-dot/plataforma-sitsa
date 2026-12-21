import { beforeEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({apply:vi.fn(), reverse:vi.fn(), access:vi.fn(), plan:vi.fn(), query:vi.fn(), execute:vi.fn()}));
vi.mock('@/lib/contabilidad/cxp/compensaciones',()=>({aplicarCompensacionCxpTx:m.apply,reversarCompensacionCxpTx:m.reverse,normalizarNit:(v:unknown)=>String(v??'')}));
vi.mock('@/lib/contabilidad/reportes/modo-laboratorio',()=>({modoLaboratorioSintetico:()=>true}));
vi.mock('@/lib/facturacion/anticipos-lab',()=>({exigirAccesoTx:m.access}));
vi.mock('@/lib/contabilidad/cxc/cuotas-cobro-lab',()=>({existePlanCuotasTx:m.plan}));
vi.mock('@/lib/facturacion/cobros',()=>({ErrorCobro:class extends Error {constructor(message:string,public status:number,public codigo:string){super(message)}},transaccionCobro:(fn:(c:unknown)=>unknown)=>fn({query:m.query,execute:m.execute})}));
import { aplicarCompensacionCxcLab, reversarCompensacionCxcLab } from './compensaciones-integradas-lab';
const actor={empresaId:1,usuarioId:3,usuario:'actor'};
const entrada={proveedorId:4,clienteId:5,fecha:'2026-12-10',clave:'clave-compensacion-01',autorizacionId:7,aplicacionesCxp:[{facturaId:8,monto:'400.00'}],aplicacionesCxc:[{facturaId:9,monto:'400.00'}]};
beforeEach(()=>{process.env.MIL_CXC_COMPENSACIONES_LAB='si';m.plan.mockResolvedValue(false);});
it('no reescribe una operacion repetida y comprueba la evidencia CxC completa',async()=>{
 m.apply.mockImplementation(async(_c,_ctx,e)=>{const huella=e.referenciaCxc.slice(4);m.query.mockImplementation(async(sql:string)=>sql.includes('SELECT x.huella_cxc')?[[{huella_cxc:huella,monto:'400.00',moneda:'GTQ'}]]:[[{factura_id:9,monto:'400.00',moneda:'GTQ'}]]);return {id:12,eventoId:2,asientoId:3,monto:'400.00',repetido:true};});
 await expect(aplicarCompensacionCxcLab(actor,10,entrada)).resolves.toMatchObject({id:12,repetido:true});
 expect(m.execute).not.toHaveBeenCalled();expect(m.access).toHaveBeenCalled();
 m.apply.mockImplementationOnce(async(_c,_ctx,e)=>{const huella=e.referenciaCxc.slice(4);m.query.mockImplementation(async(sql:string)=>sql.includes('SELECT x.huella_cxc')?[[{huella_cxc:huella,monto:'400.00',moneda:'GTQ'}]]:[[{factura_id:10,monto:'400.00',moneda:'GTQ'}]]);return {id:12,eventoId:2,asientoId:3,monto:'400.00',repetido:true};});
 await expect(aplicarCompensacionCxcLab(actor,10,entrada)).rejects.toMatchObject({codigo:'EVIDENCIA_CXC_INVALIDA'});
});
it('rechaza totales distintos antes de invocar el escritor propietario',async()=>{
 await expect(aplicarCompensacionCxcLab(actor,10,{...entrada,aplicacionesCxc:[{facturaId:9,monto:'399.99'}]})).rejects.toMatchObject({codigo:'APLICACIONES_NO_CUADRAN'});
 expect(m.apply).not.toHaveBeenCalled();
});
it('el callback de reverso exige evidencia y bloquea los documentos antes del motor',async()=>{
 m.query.mockImplementation(async(sql:string)=>sql.includes('SELECT x.huella_cxc')?[[{huella_cxc:'x',monto:'400.00',moneda:'GTQ'}]]:sql.includes('cxc_compensacion_aplicacion_lab')?[[{factura_id:9,monto:'400.00',moneda:'GTQ'}]]:[[{id:9,estado_admin:'Emitida',moneda:'GTQ'}]]);
 m.reverse.mockImplementation(async(c,_ctx,d)=>{await d.bloquearCxc(c);expect(m.plan).toHaveBeenCalledWith(c,1,10,9);return {id:12,eventoReversoId:5,repetido:false};});
 m.execute.mockResolvedValueOnce([{affectedRows:1}]);
 await expect(reversarCompensacionCxcLab(actor,10,12,'2026-12-10','Motivo',7)).resolves.toMatchObject({repetido:false});
 expect(m.execute.mock.calls.some(([sql])=>String(sql).includes("estado='CONSUMIDA'"))).toBe(true);   // consume la autorizacion solo tras revertir
 expect(m.query.mock.calls.some(([sql])=>String(sql).includes('ORDER BY id FOR UPDATE'))).toBe(true);
});
it('la referencia propietaria cambia si cambia la distribucion CxC aunque el total sea igual',async()=>{
 m.apply.mockRejectedValue(new Error('detener despues de capturar'));
 const primera={...entrada,aplicacionesCxc:[{facturaId:9,monto:'100.00'},{facturaId:10,monto:'300.00'}]};
 const segunda={...entrada,aplicacionesCxc:[{facturaId:9,monto:'200.00'},{facturaId:10,monto:'200.00'}]};
 await expect(aplicarCompensacionCxcLab(actor,10,primera)).rejects.toThrow();
 await expect(aplicarCompensacionCxcLab(actor,10,segunda)).rejects.toThrow();
 expect(m.apply.mock.calls[0][2].referenciaCxc).not.toBe(m.apply.mock.calls[1][2].referenciaCxc);
});
it('el autorizador no viaja al contrato CxP: se resuelve desde la autorizacion persistida despues de los bloqueos',async()=>{
 m.apply.mockRejectedValue(new Error('detener despues de capturar'));
 await expect(aplicarCompensacionCxcLab(actor,10,entrada)).rejects.toThrow();
 const pasada=m.apply.mock.calls.at(-1)![2];
 expect(pasada.autorizadoPor).toBeUndefined();expect(typeof pasada.resolverAutorizador).toBe('function');
 const huella=pasada.referenciaCxc.slice(4);
 // Contenido que no coincide, revocada o consumida por otra clave: se rechaza sin devolver autorizador
 m.query.mockResolvedValueOnce([[{operacion:'APLICAR',huella:'otra',autorizado_por:9,estado:'VIGENTE',compensacion_id:null}]]);
 await expect(pasada.resolverAutorizador({query:m.query})).rejects.toMatchObject({codigo:'AUTORIZACION_NO_COINCIDE'});
 m.query.mockResolvedValueOnce([[{operacion:'APLICAR',huella,autorizado_por:9,estado:'REVOCADA',compensacion_id:null}]]);
 await expect(pasada.resolverAutorizador({query:m.query})).rejects.toMatchObject({codigo:'AUTORIZACION_REVOCADA'});
 m.query.mockResolvedValueOnce([[{operacion:'APLICAR',huella,autorizado_por:9,estado:'CONSUMIDA',compensacion_id:12}]]).mockResolvedValueOnce([[{clave:'otra-clave-distinta-01'}]]);
 await expect(pasada.resolverAutorizador({query:m.query})).rejects.toMatchObject({codigo:'AUTORIZACION_CONSUMIDA'});
 m.query.mockResolvedValueOnce([[{operacion:'REVERTIR',huella,autorizado_por:9,estado:'VIGENTE',compensacion_id:null}]]);
 await expect(pasada.resolverAutorizador({query:m.query})).rejects.toMatchObject({codigo:'AUTORIZACION_NO_COINCIDE'});
 m.query.mockResolvedValueOnce([[]]);
 await expect(pasada.resolverAutorizador({query:m.query})).rejects.toMatchObject({codigo:'AUTORIZACION_NO_ENCONTRADA'});
 m.query.mockResolvedValueOnce([[{operacion:'APLICAR',huella,autorizado_por:9,estado:'VIGENTE',compensacion_id:null}]]);
 await expect(pasada.resolverAutorizador({query:m.query})).resolves.toBe(9);
});
