'use client';
import {useState} from 'react';
type Efecto={id:number;nota_id:number;factura_id:number;efecto:string;monto:string;moneda:string;estado:string;tipo:string};
const boton='rounded border border-[var(--border)] px-3 py-1 text-sm disabled:opacity-50';
export function CxcNotasLab({slug,entidadId,puedeEditar}:{slug:string;entidadId:string;puedeEditar:boolean}){
 const url=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/notas-lab?entidad=${encodeURIComponent(entidadId)}`;
 const [efectos,setEfectos]=useState<Efecto[]>([]),[error,setError]=useState(''),[mensaje,setMensaje]=useState(''),[busy,setBusy]=useState(false);
 async function consultar(){setError('');try{const r=await fetch(url,{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error);setEfectos(d.efectos);}catch(e){setError(e instanceof Error?e.message:'No se pudieron consultar los efectos.');}}
 async function aplicar(id:number){setError('');setMensaje('');setBusy(true);try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({efectoId:id})}),d=await r.json();if(!r.ok)throw Error(d.error);setMensaje(`Efecto #${id}: saldo actual ${d.saldo}.`);await consultar();}catch(e){setError(e instanceof Error?e.message:'No se pudo procesar el efecto.');}finally{setBusy(false);}}
 return <section className="space-y-3"><h2 className="text-lg font-semibold">Efectos de notas en cartera</h2><p>Los efectos proceden de notas fiscales de laboratorio y requieren autorización fiscal de aprobación. Se muestran los 100 más recientes.</p><button className={boton} disabled={busy} onClick={()=>void consultar()}>Consultar efectos</button>{error&&<p role="alert">{error}</p>}{mensaje&&<p role="status">{mensaje}</p>}
 <div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{['Efecto','Nota','Factura','Operación','Monto','Estado',''].map(x=><th key={x} className="p-2 text-left">{x}</th>)}</tr></thead><tbody>{efectos.map(e=><tr key={e.id}><td>{e.id}</td><td>{e.nota_id}</td><td>{e.factura_id}</td><td>{e.efecto}</td><td>{e.moneda} {e.monto}</td><td>{e.estado}</td><td>{puedeEditar&&e.estado==='PENDIENTE'&&<button className={boton} disabled={busy} onClick={()=>void aplicar(e.id)}>Aplicar a cartera</button>}</td></tr>)}</tbody></table></div></section>;
}
