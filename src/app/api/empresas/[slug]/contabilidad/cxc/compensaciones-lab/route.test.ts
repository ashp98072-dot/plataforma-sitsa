import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({guard:vi.fn(),aplicar:vi.fn(),reversar:vi.fn()}));
vi.mock('@/lib/tenant',()=>({requireTenantCxc:m.guard}));
vi.mock('@/lib/contabilidad/ambito',()=>({ambitoDesdeRequest:()=>({entidadId:5}),errorAmbito:()=>null,AccesoContable:class extends Error{}}));
vi.mock('@/lib/contabilidad/cxc/compensaciones-integradas-lab',()=>({aplicarCompensacionCxcLab:m.aplicar,reversarCompensacionCxcLab:m.reversar}));
import {POST,PATCH} from './route';
const ctx={params:Promise.resolve({slug:'qa'})};
const crear={proveedorId:4,clienteId:5,fecha:'2026-12-10',clave:'compensacion-qa-001',autorizacionId:7,aplicacionesCxp:[{facturaId:8,monto:'400.00'}],aplicacionesCxc:[{facturaId:9,monto:'400.00'}]};
const req=(method:string,datos:unknown)=>new Request('http://localhost/x?entidad=5',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(datos)});
beforeEach(()=>{vi.resetAllMocks();m.guard.mockResolvedValue({empresa:{id:1},session:{id:9,username:'u9'}});m.aplicar.mockResolvedValue({id:12,repetido:false});m.reversar.mockResolvedValue({id:12,repetido:false});});
it('exige el permiso de cobros y pasa el ambito de sesion al consumidor',async()=>{
 expect((await POST(req('POST',crear),ctx)).status).toBe(201);
 expect(m.guard).toHaveBeenCalledWith('qa','cxc_cobros','editar');
 expect(m.aplicar).toHaveBeenCalledWith({empresaId:1,usuarioId:9,usuario:'u9'},5,crear);
});
it('rechaza campos ajenos, como empresa o importes calculados',async()=>{
 expect((await POST(req('POST',{...crear,empresaId:2}),ctx)).status).toBe(400);
 expect(m.aplicar).not.toHaveBeenCalled();
});
it('exige permiso independiente para revertir',async()=>{
 const d={id:12,fecha:'2026-12-11',motivo:'Reversion de prueba',autorizacionId:7};
 expect((await PATCH(req('PATCH',d),ctx)).status).toBe(200);
 expect(m.guard).toHaveBeenCalledWith('qa','cxc_anular_cobro','editar');
 expect(m.reversar).toHaveBeenCalledWith({empresaId:1,usuarioId:9,usuario:'u9'},5,12,d.fecha,d.motivo,7);
});
it('respeta la denegacion del permiso sin invocar al consumidor',async()=>{
 m.guard.mockResolvedValue({error:new Response(null,{status:403})});
 expect((await POST(req('POST',crear),ctx)).status).toBe(403);expect(m.aplicar).not.toHaveBeenCalled();
});
