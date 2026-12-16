import { beforeEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({guard:vi.fn(),auth:vi.fn(),lab:vi.fn(),estado:vi.fn(),excel:vi.fn()}));
vi.mock('@/lib/tenant',()=>({requireTenantCxc:m.guard}));
vi.mock('@/lib/contabilidad/ambito',()=>({ambitoDesdeRequest:()=>({entidadId:5}),errorAmbito:()=>null}));
vi.mock('@/lib/contabilidad/autorizacion-fiscal-b1',()=>({AccesoFiscalB1:class extends Error{},conAccionFiscalB1:m.auth}));
vi.mock('@/lib/contabilidad/motor',()=>({esLaboratorioTx:m.lab}));
vi.mock('@/lib/contabilidad/cxc/estado-cuenta-lab',()=>({estadoCuentaLab:m.estado}));
vi.mock('@/lib/contabilidad/cxc/estado-cuenta-excel',()=>({estadoCuentaAExcel:m.excel}));
import { GET } from './route';
const ctx={params:Promise.resolve({slug:'qa'})};
beforeEach(()=>{vi.resetAllMocks();m.guard.mockResolvedValue({empresa:{id:1},session:{id:9}});m.auth.mockImplementation(async(_s,fn)=>fn([5],{}));m.lab.mockResolvedValue(true);m.estado.mockResolvedValue({resultado:'estado'});m.excel.mockResolvedValue(Buffer.from('excel'));});
it('valida fechas y rechaza parámetros repetidos antes de consultar',async()=>{
 for(const filtro of ['desde=2026-02-30','desde=2026-03-01&hasta=2026-01-01','desde=2026-01-01&desde=2026-01-02','formato=xlsx&formato=xlsx']){
  expect((await GET(new Request(`http://localhost/x?entidad=5&clienteId=4&moneda=GTQ&${filtro}`),ctx)).status).toBe(400);
 }
 expect(m.estado).not.toHaveBeenCalled();
});
it('mantiene la autorización y filtros para el archivo Excel',async()=>{
 const r=await GET(new Request('http://localhost/x?entidad=5&clienteId=4&moneda=GTQ&desde=2026-01-01&formato=xlsx'),ctx);
 expect(r.status).toBe(200);expect(r.headers.get('content-type')).toContain('spreadsheetml');
 expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({empresaId:1,entidadId:5,usuarioId:9,accion:'consulta'}),expect.any(Function));
 expect(m.estado).toHaveBeenCalledWith(expect.anything(),1,5,4,'GTQ',{desde:'2026-01-01',hasta:undefined});
});
it('no consulta fuera del laboratorio',async()=>{
 m.lab.mockResolvedValue(false);
 expect((await GET(new Request('http://localhost/x?entidad=5&clienteId=4&moneda=GTQ'),ctx)).status).toBe(404);
 expect(m.estado).not.toHaveBeenCalled();
});
