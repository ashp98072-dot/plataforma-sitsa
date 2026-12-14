'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

type Movimiento = { id:number; facturaId:number; fecha:string; monto:string; moneda:string; reversadoEn:string|null; motivo:string|null };
type Anticipo = { id:number; proveedorId:number; proveedor:string; fecha:string; monto:string; disponible:string; devuelto:string; moneda:string; referencia:string; movimientos:Movimiento[]; devoluciones:{id:number;fecha:string;monto:string;moneda:string;referencia:string;reversadoEn:string|null;motivo:string|null}[] };
type Solicitud = { method:'POST'|'PATCH'; body:Record<string,unknown> };
const campo='rounded border border-[var(--border)] bg-[var(--input)] p-2 text-sm';
const boton='rounded border border-[var(--border)] px-3 py-1 text-sm disabled:opacity-50';

export function CxpAnticiposLab({slug,entidadId,usuarioId,puedeEditar,puedeReversar}:{slug:string;entidadId:string;usuarioId:number;puedeEditar:boolean;puedeReversar:boolean}) {
 const url=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxp/anticipos-lab?entidad=${encodeURIComponent(entidadId)}`;
 const almacenamiento=`cxp-anticipo-lab:${slug}:${entidadId}:${usuarioId}`;
 const [filas,setFilas]=useState<Anticipo[]>([]),[error,setError]=useState(''),[mensaje,setMensaje]=useState(''),[busy,setBusy]=useState(false);
 const subscribe=useCallback((cb:()=>void)=>{window.addEventListener('cxp-pendiente',cb);return()=>window.removeEventListener('cxp-pendiente',cb);},[]);
 const snapshot=useCallback(()=>sessionStorage.getItem(almacenamiento),[almacenamiento]);
 const raw=useSyncExternalStore(subscribe,snapshot,()=>null);
 let pendiente:Solicitud|null=null;try{if(raw)pendiente=JSON.parse(raw) as Solicitud;}catch{/* datos no recuperables */}
 const [proveedor,setProveedor]=useState(''),[fecha,setFecha]=useState(''),[monto,setMonto]=useState(''),[moneda,setMoneda]=useState(''),[referencia,setReferencia]=useState('');
 const [anticipo,setAnticipo]=useState(''),[factura,setFactura]=useState(''),[importe,setImporte]=useState(''),[motivo,setMotivo]=useState('');
 const [cuentaBancaria,setCuentaBancaria]=useState('');
 const cargar=useCallback(async(signal?:AbortSignal)=>{const r=await fetch(url,{cache:'no-store',signal});const d=await r.json();if(!r.ok)throw Error(d.error||'No se pudieron consultar los anticipos.');setFilas(d.anticipos);},[url]);
 useEffect(()=>{const ac=new AbortController();fetch(url,{cache:'no-store',signal:ac.signal}).then(async r=>({ok:r.ok,data:await r.json()})).then(({ok,data})=>{if(ac.signal.aborted)return;if(!ok)throw Error(data.error||'No se pudieron consultar los anticipos.');setFilas(data.anticipos);}).catch(e=>{if(!ac.signal.aborted)setError(e.message);});return()=>ac.abort();},[url]);
 async function enviar(s:Solicitud) {
  setBusy(true);setError('');setMensaje('');
  try {
   sessionStorage.setItem(almacenamiento,JSON.stringify(s));window.dispatchEvent(new Event('cxp-pendiente'));
   const r=await fetch(url,{method:s.method,headers:{'Content-Type':'application/json'},body:JSON.stringify(s.body)});const d=await r.json();
   if(!r.ok){if(r.status>=400&&r.status<500){sessionStorage.removeItem(almacenamiento);window.dispatchEvent(new Event('cxp-pendiente'));}throw Error(d.error||'No se pudo completar.');}
   sessionStorage.removeItem(almacenamiento);window.dispatchEvent(new Event('cxp-pendiente'));setMensaje(d.repetido?'La operación ya estaba registrada.':'Operación registrada.');await cargar();
  }catch(e){setError(e instanceof Error?e.message:'No se pudo completar.');}finally{setBusy(false);}
 }
 const nueva=(body:Record<string,unknown>)=>enviar({method:'POST',body:{...body,clave:crypto.randomUUID()}});
 return <section className="space-y-4">
  <p>Laboratorio sintético: el anticipo registra la salida de efectivo; aplicarlo no genera otra salida ni póliza. La moneda de cada factura debe confirmarse explícitamente. Los reportes de cartera todavía no incorporan anticipos.</p>
  {error&&<p role="alert">{error}</p>}{mensaje&&<p role="status">{mensaje}</p>}
  {pendiente&&<div role="alert">Hay una operación con respuesta pendiente. <button className={boton} disabled={busy} onClick={()=>enviar(pendiente)}>Recuperar operación</button></div>}
  {puedeEditar&&<fieldset disabled={busy||!!pendiente} className="space-y-2"><legend>Registrar anticipo</legend>
   <label>Proveedor ID <input className={campo} value={proveedor} onChange={e=>setProveedor(e.target.value)} inputMode="numeric" /></label>{' '}
   <label>Fecha <input className={campo} type="date" value={fecha} onChange={e=>setFecha(e.target.value)} /></label>{' '}
   <label>Monto <input className={campo} value={monto} onChange={e=>setMonto(e.target.value)} inputMode="decimal" /></label>{' '}
   <label>Moneda <select className={campo} value={moneda} onChange={e=>setMoneda(e.target.value)}><option value="">Seleccionar</option><option>GTQ</option><option>USD</option></select></label>{' '}
   <label>Referencia <input className={campo} value={referencia} onChange={e=>setReferencia(e.target.value)} /></label>{' '}
   <button className={boton} type="button" onClick={()=>nueva({proveedorId:proveedor,fecha,monto,moneda,referencia})}>Registrar anticipo</button>
  </fieldset>}
  {puedeEditar&&<fieldset disabled={busy||!!pendiente} className="space-y-2"><legend>Registrar devolución del proveedor</legend>
   <label>Anticipo ID <input className={campo} value={anticipo} onChange={e=>setAnticipo(e.target.value)} inputMode="numeric" /></label>{' '}
   <label>Cuenta bancaria ID <input className={campo} value={cuentaBancaria} onChange={e=>setCuentaBancaria(e.target.value)} inputMode="numeric" /></label>{' '}
   <label>Fecha <input className={campo} type="date" value={fecha} onChange={e=>setFecha(e.target.value)} /></label>{' '}
   <label>Importe <input className={campo} value={importe} onChange={e=>setImporte(e.target.value)} inputMode="decimal" /></label>{' '}
   <label>Referencia <input className={campo} value={referencia} onChange={e=>setReferencia(e.target.value)} /></label>{' '}
   <button className={boton} type="button" onClick={()=>nueva({accion:'devolver',anticipoId:anticipo,cuentaBancariaId:cuentaBancaria,fecha,monto:importe,referencia})}>Registrar devolución</button>
  </fieldset>}
  {puedeEditar&&<fieldset disabled={busy||!!pendiente} className="space-y-2"><legend>Aplicar anticipo</legend>
   <label>Anticipo ID <input className={campo} value={anticipo} onChange={e=>setAnticipo(e.target.value)} inputMode="numeric" /></label>{' '}
   <label>Factura ID <input className={campo} value={factura} onChange={e=>setFactura(e.target.value)} inputMode="numeric" /></label>{' '}
   <label>Importe <input className={campo} value={importe} onChange={e=>setImporte(e.target.value)} inputMode="decimal" /></label>{' '}
   <button className={boton} type="button" onClick={()=>enviar({method:'POST',body:{accion:'moneda',facturaId:factura,moneda}})}>Confirmar moneda {moneda || 'seleccionada'} de factura</button>{' '}
   <button className={boton} type="button" onClick={()=>nueva({accion:'aplicar',anticipoId:anticipo,facturaId:factura,fecha,monto:importe})}>Aplicar</button>
  </fieldset>}
  <label>Motivo de reversión <input className={campo} value={motivo} onChange={e=>setMotivo(e.target.value)} /></label>
  {filas.map(a=><article key={a.id} className="rounded border p-3"><p>Anticipo #{a.id} — {a.proveedor} (#{a.proveedorId}) — {a.fecha} — {a.moneda} {a.monto}; disponible {a.disponible}; devuelto {a.devuelto} — {a.referencia}</p>
   {a.devoluciones.map(d=><p key={`devolucion-${d.id}`}>Devolución #{d.id}, {d.fecha}: {d.moneda} {d.monto} — {d.referencia} {d.reversadoEn?`— reversada ${d.reversadoEn}: ${d.motivo}`:puedeReversar&&<button className={boton} disabled={busy||!!pendiente} onClick={()=>enviar({method:'PATCH',body:{accion:'devolucion',id:d.id,motivo}})}>Reversar devolución</button>}</p>)}
   {a.movimientos.map(m=><p key={m.id}>Aplicación #{m.id}, factura #{m.facturaId}, {m.fecha}: {m.moneda} {m.monto} {m.reversadoEn?`— reversada ${m.reversadoEn}: ${m.motivo}`:puedeReversar&&<button className={boton} disabled={busy||!!pendiente} onClick={()=>enviar({method:'PATCH',body:{id:m.id,motivo}})}>Reversar</button>}</p>)}
  </article>)}
 </section>;
}
