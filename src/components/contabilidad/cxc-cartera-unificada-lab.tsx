'use client';
import { useRef, useState } from 'react';

type Fila={origen:string;identidad:string;clienteId:number;cliente:string;documento:string;fecha:string;vencimiento:string|null;situacion:string;tramo:string;moneda:string;original:string;cobrado:string;anticipo:string;notas:string;compensado:string;saldo:string};
type Datos={filas:Fila[];totalesCliente:{clienteId:number;moneda:string;saldo:string}[];totales:{clienteId:number;origen:string;tramo:string;moneda:string;saldo:string}[];nota:string};
export function CxcCarteraUnificadaLab({slug,entidadId}:{slug:string;entidadId:string}) {
 const [cliente,setCliente]=useState(''),[moneda,setMoneda]=useState(''),[origen,setOrigen]=useState('TODOS'),[vencimiento,setVencimiento]=useState('TODOS');
 const [datos,setDatos]=useState<Datos|null>(null),[consulta,setConsulta]=useState(''),[error,setError]=useState('');
 const base=`/api/empresas/${slug}/contabilidad/cxc/cartera-unificada-lab`;
 const secuencia=useRef(0);
 function limpiar(){secuencia.current++;setDatos(null);setConsulta('');setError('');}
 async function buscar(){
  const solicitud=++secuencia.current;const p=new URLSearchParams({entidad:entidadId,origen,vencimiento});if(cliente)p.set('clienteId',cliente);if(moneda)p.set('moneda',moneda);
  try{const r=await fetch(`${base}?${p}`,{cache:'no-store'});const d=await r.json();if(solicitud!==secuencia.current)return;if(!r.ok)throw new Error(d.error);p.set('corte',d.fechaCorte);setDatos(d);setConsulta(p.toString());setError('');}catch(e){if(solicitud!==secuencia.current)return;setDatos(null);setConsulta('');setError(e instanceof Error?e.message:'No se pudo consultar.');}
 }
 return <section className="space-y-3"><h2 className="text-lg font-semibold">Cartera y vencimientos unificados</h2>
  <p>Saldos actuales; la clasificación por vencimiento no reconstruye saldos históricos. Las notas todavía no acreditan su asiento contable definitivo.</p>
  <div className="flex flex-wrap gap-2"><label>Cliente ID <input className="rounded border p-1" aria-label="Cliente ID cartera" value={cliente} onChange={e=>(limpiar(),setCliente(e.target.value))} /></label><label>Moneda <input className="rounded border p-1" aria-label="Moneda cartera" value={moneda} onChange={e=>(limpiar(),setMoneda(e.target.value))} /></label>
   <label>Origen <select aria-label="Origen cartera" value={origen} onChange={e=>(limpiar(),setOrigen(e.target.value))}><option value="TODOS">Todos</option><option value="NOVALVION">NOVALVION</option><option value="MILENIUM">Milenium migrado</option></select></label>
   <label>Vencimiento <select aria-label="Vencimiento cartera" value={vencimiento} onChange={e=>(limpiar(),setVencimiento(e.target.value))}><option value="TODOS">Todos</option><option value="VIGENTE">Vigente</option><option value="VENCIDA">Vencida</option><option value="SIN_VENCIMIENTO">Sin acreditar</option></select></label>
   <button type="button" className="rounded border px-2" onClick={buscar}>Consultar cartera</button>{consulta&&<a className="underline" href={`${base}?${consulta}&formato=xlsx`}>Exportar cartera Excel</a>}</div>
  {error&&<p role="alert">{error}</p>}{datos&&<><p>{datos.nota}</p><div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{['Origen','Identidad','Cliente','Documento','Emisión','Vencimiento','Tramo','Moneda','Original','Cobrado','Anticipo','Notas','Compensado','Saldo'].map(x=><th className="p-1 text-left" key={x}>{x}</th>)}</tr></thead><tbody>{datos.filas.map(f=><tr key={`${f.origen}:${f.identidad}`}><td>{f.origen}</td><td>{f.identidad}</td><td>{f.cliente} (#{f.clienteId})</td><td>{f.documento}</td><td>{f.fecha}</td><td>{f.vencimiento??'Sin acreditar'}</td><td>{f.tramo}</td><td>{f.moneda}</td><td>{f.original}</td><td>{f.cobrado}</td><td>{f.anticipo}</td><td>{f.notas}</td><td>{f.compensado}</td><td>{f.saldo}</td></tr>)}</tbody></table></div>
   <h3>Totales por cliente</h3><ul>{datos.totalesCliente.map(t=><li key={`${t.clienteId}-${t.moneda}`}>Cliente #{t.clienteId} · {t.moneda} {t.saldo}</li>)}</ul><h3>Totales por cliente, origen y antigüedad</h3><ul>{datos.totales.map(t=><li key={`${t.clienteId}-${t.origen}-${t.tramo}-${t.moneda}`}>Cliente #{t.clienteId} · {t.origen} · {t.tramo} · {t.moneda} {t.saldo}</li>)}</ul></>}
 </section>;
}
