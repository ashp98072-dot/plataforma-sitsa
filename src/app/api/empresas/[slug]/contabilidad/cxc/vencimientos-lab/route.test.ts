import { beforeEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({guard:vi.fn(),auth:vi.fn(),lab:vi.fn(),list:vi.fn(),query:vi.fn()}));
vi.mock('@/lib/tenant',()=>({requireTenantCxc:m.guard}));
vi.mock('@/lib/contabilidad/ambito',()=>({ambitoDesdeRequest:()=>({entidadId:5}),errorAmbito:()=>null}));
vi.mock('@/lib/contabilidad/autorizacion-fiscal-b1',()=>({AccesoFiscalB1:class extends Error{},conAccionFiscalB1:m.auth}));
vi.mock('@/lib/contabilidad/motor',()=>({esLaboratorioTx:m.lab}));
vi.mock('@/lib/facturacion/antiguedad-cxc',()=>({listarAntiguedadParaExportar:m.list}));
import { GET } from './route';
const ctx={params:Promise.resolve({slug:'qa'})};
beforeEach(()=>{vi.resetAllMocks();m.guard.mockResolvedValue({empresa:{id:1},session:{id:9}});m.auth.mockImplementation(async(_s,fn)=>fn([5],{query:m.query}));m.lab.mockResolvedValue(true);m.list.mockResolvedValue({ok:true,fechaCorte:'2026-01-10',filas:[{facturaId:1},{facturaId:2},{facturaId:3}]});m.query.mockResolvedValue([[{factura_id:1,fecha:'2026-01-01'},{factura_id:2,fecha:'2026-01-10'}]]);});
it('clasifica vencida, vigente y sin fecha sin inferir vencimientos',async()=>{
 const r=await GET(new Request('http://localhost/x?entidad=5'),ctx),d=await r.json();
 expect(r.status).toBe(200);expect(d.filas.map((f:{situacion:string;diasVencidos:number|null})=>[f.situacion,f.diasVencidos])).toEqual([['VENCIDA',9],['VIGENTE',0],['SIN_VENCIMIENTO',null]]);
 expect(m.list).toHaveBeenCalledWith(1,expect.objectContaining({entidad:5,entidadesPermitidas:[5]}));
});
it('no consulta la cartera fuera del laboratorio',async()=>{
 m.lab.mockResolvedValue(false);
 expect((await GET(new Request('http://localhost/x?entidad=5'),ctx)).status).toBe(404);expect(m.list).not.toHaveBeenCalled();
});
