import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({guard:vi.fn(),autorizar:vi.fn(),revocar:vi.fn()}));
vi.mock('@/lib/tenant',()=>({requireTenantCxp:m.guard}));
vi.mock('@/lib/contabilidad/ambito',()=>({ambitoDesdeRequest:()=>({entidadId:5}),errorAmbito:()=>null,AccesoContable:class extends Error{}}));
vi.mock('@/lib/contabilidad/cxc/compensaciones-integradas-lab',()=>({autorizarCompensacionCxcLab:m.autorizar,revocarAutorizacionCompensacionCxcLab:m.revocar}));
import {POST,DELETE} from './route';
const ctx={params:Promise.resolve({slug:'qa'})};
const aplicar={operacion:'APLICAR',proveedorId:4,clienteId:5,fecha:'2026-12-10',aplicacionesCxp:[{facturaId:8,monto:'400.00'}],aplicacionesCxc:[{facturaId:9,monto:'400.00'}]};
const req=(method:string,datos:unknown)=>new Request('http://localhost/x?entidad=5',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(datos)});
beforeEach(()=>{vi.resetAllMocks();m.guard.mockResolvedValue({empresa:{id:1},session:{id:7,username:'u7'}});m.autorizar.mockResolvedValue({id:3,repetido:false});m.revocar.mockResolvedValue({id:3,estado:'REVOCADA'});});
it('autoriza con la sesion autenticada y el permiso de edicion de CxP; el cuerpo no puede nombrar al autorizador',async()=>{
 expect((await POST(req('POST',aplicar),ctx)).status).toBe(201);
 expect(m.guard).toHaveBeenCalledWith('qa','cxp_pagos','editar');
 expect(m.autorizar).toHaveBeenCalledWith({empresaId:1,usuarioId:7,usuario:'u7'},5,aplicar);
 expect((await POST(req('POST',{...aplicar,autorizadoPor:9}),ctx)).status).toBe(400);
 expect((await POST(req('POST',{...aplicar,empresaId:2}),ctx)).status).toBe(400);
 expect(m.autorizar).toHaveBeenCalledTimes(1);
});
it('autoriza reversiones y respeta la denegacion de permiso',async()=>{
 const rev={operacion:'REVERTIR',compensacionId:12,fecha:'2026-12-11',motivo:'Reversion de prueba'};
 expect((await POST(req('POST',rev),ctx)).status).toBe(201);expect(m.autorizar).toHaveBeenCalledWith({empresaId:1,usuarioId:7,usuario:'u7'},5,rev);
 m.guard.mockResolvedValue({error:new Response(null,{status:403})});
 expect((await POST(req('POST',rev),ctx)).status).toBe(403);expect(m.autorizar).toHaveBeenCalledTimes(1);
});
it('revoca solo con la sesion autenticada',async()=>{
 expect((await DELETE(req('DELETE',{id:3}),ctx)).status).toBe(200);
 expect(m.revocar).toHaveBeenCalledWith({empresaId:1,usuarioId:7,usuario:'u7'},5,3);
 expect((await DELETE(req('DELETE',{id:3,usuarioId:1}),ctx)).status).toBe(400);
});
