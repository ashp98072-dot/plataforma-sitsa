'use client';
import { useState } from 'react';
type Historial = { condiciones: { id: number; tipo: string; dias: number | null; procedencia: string }[]; vencimientos: { id: number; factura_id: number; fecha_vencimiento: string; procedencia: string }[] };
export function CxcCondicionesLab({slug,entidadId,puedeEditar}:{slug:string;entidadId:string;puedeEditar:boolean}) {
  const [cliente,setCliente]=useState(''),[factura,setFactura]=useState(''),[tipo,setTipo]=useState('CONTADO'),[dias,setDias]=useState(''),[fecha,setFecha]=useState(''),[procedencia,setProcedencia]=useState(''),[error,setError]=useState(''),[datos,setDatos]=useState<Historial|null>(null);
  const url=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/condiciones-lab?entidad=${encodeURIComponent(entidadId)}`;
  async function consultar() { setError(''); try { const r=await fetch(`${url}&clienteId=${encodeURIComponent(cliente)}`,{cache:'no-store'}),d=await r.json(); if(!r.ok)throw Error(d.error);setDatos(d); } catch(e) { setDatos(null);setError(e instanceof Error?e.message:'Error de consulta'); } }
  async function guardar(accion:string) { setError(''); try {
    const storageKey=`cxc-condiciones-pendiente:${JSON.stringify([slug,entidadId])}`;
    const pendiente=sessionStorage.getItem(storageKey);
    const solicitud=pendiente ? JSON.parse(pendiente) : {accion,clienteId:cliente,facturaId:factura,tipo,dias:tipo==='CREDITO'?dias:null,fechaVencimiento:fecha,procedencia,clave:crypto.randomUUID()};
    if (pendiente && solicitud.accion!==accion) throw Error('Hay otra operación pendiente; reintenta la misma acción.');
    sessionStorage.setItem(storageKey,JSON.stringify(solicitud));
    const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(solicitud)}),d=await r.json();
    if(!r.ok) { if (r.status===400 || r.status===404 || r.status===409) sessionStorage.removeItem(storageKey); throw Error(d.error); }
    sessionStorage.removeItem(storageKey); await consultar();
  } catch(e) { setError(e instanceof Error?e.message:'Error al guardar'); } }
  return <section className="space-y-3"><h2 className="text-lg font-semibold">Condiciones y vencimientos — laboratorio</h2><p>Los vencimientos se registran con evidencia explícita. Cambiar condiciones no modifica facturas anteriores.</p>
    <label>Cliente (ID) <input type="number" min="1" value={cliente} onChange={e=>setCliente(e.target.value)} /></label> <button onClick={consultar}>Consultar</button>
    {error && <p role="alert">{error}</p>}
    {puedeEditar && <><div><label>Condición <select value={tipo} onChange={e=>setTipo(e.target.value)}><option>CONTADO</option><option>CREDITO</option></select></label> {tipo==='CREDITO' && <label>Plazo (días) <input type="number" min="1" max="3650" value={dias} onChange={e=>setDias(e.target.value)} /></label>} <label>Procedencia <input value={procedencia} onChange={e=>setProcedencia(e.target.value)} /></label> <button onClick={()=>guardar('condicion')}>Guardar condición</button></div>
    <div><label>Factura (ID) <input type="number" min="1" value={factura} onChange={e=>setFactura(e.target.value)} /></label> <label>Vencimiento acreditado <input type="date" value={fecha} onChange={e=>setFecha(e.target.value)} /></label> <button onClick={()=>guardar('vencimiento')}>Guardar vencimiento</button> <button onClick={()=>guardar('rectificacion')}>Rectificar vencimiento</button></div></>}
    {datos && <><h3>Historial de condiciones</h3><ul>{datos.condiciones.map(x=><li key={x.id}>{x.tipo} {x.dias == null ? '' : `${x.dias} días`} · {x.procedencia}</li>)}</ul><h3>Historial de vencimientos</h3><ul>{datos.vencimientos.map(x=><li key={x.id}>Factura #{x.factura_id} · {x.fecha_vencimiento} · {x.procedencia}</li>)}</ul></>}
  </section>;
}
