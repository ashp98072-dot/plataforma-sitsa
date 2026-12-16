'use client';
import { useState } from 'react';
type Registro=Record<string,string|number|boolean|null>;
type Estado={facturas:Registro[];pagos:Registro[];cobros:Registro[];aplicaciones:Registro[];anticipos:Registro[];aplicacionesAnticipo:Registro[];conciliacionCobros:Registro[];totales:{saldoFacturas:string;anticiposDisponibles:string};limitaciones:string[]};
export function CxcEstadoCuentaLab({slug,entidadId}:{slug:string;entidadId:string}){
 const [cliente,setCliente]=useState(''),[moneda,setMoneda]=useState('GTQ'),[datos,setDatos]=useState<Estado|null>(null),[error,setError]=useState('');
 async function consultar(){setDatos(null);setError('');try{const p=new URLSearchParams({entidad:entidadId,clienteId:cliente,moneda});const r=await fetch(`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/estado-cuenta-lab?${p}`,{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error);setDatos(d);}catch(e){setError(e instanceof Error?e.message:'Error de consulta');}}
 const lista=(titulo:string,filas:Registro[])=> <section><h3>{titulo} ({filas.length})</h3><ul>{filas.map((f,i)=><li key={i}>{Object.entries(f).map(([k,v])=>`${k}: ${v??'—'}`).join(' · ')}</li>)}</ul></section>;
 return <section className="space-y-3"><h2>Estado de cuenta — laboratorio</h2><div className="print:hidden"><label>Cliente (ID) <input type="number" min="1" value={cliente} onChange={e=>{setCliente(e.target.value);setDatos(null);}} /></label> <label>Moneda <select value={moneda} onChange={e=>{setMoneda(e.target.value);setDatos(null);}}><option>GTQ</option><option>USD</option></select></label> <button onClick={consultar}>Consultar</button> <button onClick={()=>window.print()}>Imprimir</button></div>
 {error&&<p role="alert">{error}</p>}{datos&&<><p>Saldo calculado de facturas: {moneda} {datos.totales.saldoFacturas} · Anticipos calculados sin devoluciones: {moneda} {datos.totales.anticiposDisponibles}</p>{datos.limitaciones.map(x=><p key={x}>{x}</p>)}{lista('Facturas',datos.facturas)}{lista('Pagos individuales',datos.pagos)}{lista('Cobros múltiples',datos.cobros)}{lista('Aplicaciones de cobros',datos.aplicaciones)}{lista('Conciliación de cobros y aplicaciones',datos.conciliacionCobros)}{lista('Anticipos',datos.anticipos)}{lista('Aplicaciones y reversos de anticipos',datos.aplicacionesAnticipo)}</>}
 </section>;
}
