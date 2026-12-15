// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CxpAnticiposLab } from './cxp-anticipos-lab';

it('permite solicitar la reversión de una devolución y conserva su trazabilidad',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 const fila={id:9,proveedorId:11,proveedor:'Proveedor sintético',fecha:'2026-12-01',monto:'100.00',disponible:'70.00',devuelto:'30.00',moneda:'USD',referencia:'A',movimientos:[],devoluciones:[{id:4,fecha:'2026-12-02',monto:'30.00',moneda:'USD',referencia:'DEV',reversadoEn:null,motivo:null}]};
 const peticiones=vi.fn(async(_url:string,init?:RequestInit)=>Response.json(init?.method==='PATCH'?{id:4,repetido:false}:{anticipos:[fila]}));
 vi.stubGlobal('fetch',peticiones);
 const contenedor=document.createElement('div');document.body.append(contenedor);const root=createRoot(contenedor);
 try {
  await act(async()=>{root.render(createElement(CxpAnticiposLab,{slug:'lab',entidadId:'5',usuarioId:3,puedeEditar:true,puedeReversar:true}));});
  await act(async()=>{});
  expect(contenedor.textContent).toContain('Devolución #4');
  const motivo=[...contenedor.querySelectorAll('label')].find(l=>l.textContent?.includes('Motivo de reversión'))?.querySelector('input');
  expect(motivo).toBeDefined();
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(motivo,'Corrección sintética');motivo!.dispatchEvent(new Event('input',{bubbles:true}));});
  const boton=[...contenedor.querySelectorAll('button')].find(b=>b.textContent==='Reversar devolución');
  expect(boton).toBeDefined();
  await act(async()=>{boton!.click();});
  const envio=peticiones.mock.calls.find(([,init])=>init?.method==='PATCH');
  expect(envio).toBeDefined();expect(JSON.parse(String(envio![1]?.body))).toMatchObject({accion:'devolucion',id:4,motivo:'Corrección sintética'});
 } finally {await act(async()=>root.unmount());contenedor.remove();vi.unstubAllGlobals();sessionStorage.clear();}
});
