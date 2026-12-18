'use client';
import { useRef, useState } from 'react';

type Plan = { plan: { politica: string; total: string; factura_id:number }; revision:string; cuotas: { numero:number; vencimiento:string; monto:string; saldo:string }[] };
export function CxcCuotasLab({slug,entidadId,puedeEditar}:{slug:string;entidadId:string;puedeEditar:boolean}) {
  const [factura,setFactura]=useState(''),[politica,setPolitica]=useState<'VENCIMIENTO'|'ORDEN_INDICADO'>('VENCIMIENTO');
  const [cuotas,setCuotas]=useState([{vencimiento:'',monto:''}]),[plan,setPlan]=useState<Plan|null>(null),[error,setError]=useState(''),[ocupado,setOcupado]=useState(false);
  const [clave,setClave]=useState('');
  const solicitud=useRef(0);
  const url=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/cuotas-lab?entidad=${encodeURIComponent(entidadId)}`;
  async function consultar(facturaConsultada=factura){const actual=++solicitud.current;setError('');setPlan(null);try{const r=await fetch(`${url}&facturaId=${encodeURIComponent(facturaConsultada)}`,{cache:'no-store'});const d=await r.json();if(actual!==solicitud.current)return;if(!r.ok)throw new Error(d.error);setPlan(d);}catch(e){if(actual===solicitud.current)setError(e instanceof Error?e.message:'No se pudo consultar.');}}
  async function crear(){const facturaCreada=factura,actual=++solicitud.current;setError('');setOcupado(true);try{const operacion=clave||crypto.randomUUID();if(!clave)setClave(operacion);const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({facturaId:Number(facturaCreada),politica,clave:operacion,cuotas})});const d=await r.json();if(actual!==solicitud.current)return;if(!r.ok)throw new Error(d.error);await consultar(facturaCreada);}catch(e){if(actual===solicitud.current)setError(e instanceof Error?e.message:'No se pudo crear.');}finally{setOcupado(false);}}
  function cambiar(i:number,campo:'vencimiento'|'monto',valor:string){setClave('');setCuotas(actual=>actual.map((q,n)=>n===i?{...q,[campo]:valor}:q));}
  return <section className="space-y-3" aria-label="Planes de cuotas"><h2 className="font-semibold">Planes de cuotas sintéticos</h2>
    <label>Factura <input aria-label="Factura de cuotas" type="number" min="1" value={factura} onChange={e=>{solicitud.current++;setFactura(e.target.value);setClave('');setPlan(null);setError('');}} className="border rounded p-1" /></label>{' '}
    <button type="button" onClick={()=>void consultar()} className="border rounded p-1">Consultar plan</button>
    {puedeEditar&&<div className="space-y-2"><label>Distribución <select aria-label="Distribución de cuotas" value={politica} onChange={e=>{setPolitica(e.target.value as typeof politica);setClave('');}}><option value="VENCIMIENTO">Por vencimiento</option><option value="ORDEN_INDICADO">Orden indicado</option></select></label>
      {cuotas.map((q,i)=><div key={i}><label>Vencimiento {i+1} <input aria-label={`Vencimiento cuota ${i+1}`} type="date" value={q.vencimiento} onChange={e=>cambiar(i,'vencimiento',e.target.value)} /></label>{' '}<label>Monto {i+1} <input aria-label={`Monto cuota ${i+1}`} inputMode="decimal" value={q.monto} onChange={e=>cambiar(i,'monto',e.target.value)} className="border rounded p-1" /></label></div>)}
      <button type="button" onClick={()=>{setClave('');setCuotas([...cuotas,{vencimiento:'',monto:''}]);}} className="border rounded p-1">Agregar cuota</button>{' '}
      <button type="button" disabled={ocupado} onClick={()=>void crear()} className="border rounded p-1">Crear plan</button></div>}
    {error&&<p role="alert">{error}</p>}{plan&&<div><p>Política: {plan.plan.politica} · Total: {plan.plan.total}</p><table><thead><tr><th>Cuota</th><th>Vencimiento</th><th>Importe</th><th>Saldo</th></tr></thead><tbody>{plan.cuotas.map(q=><tr key={q.numero}><td>{q.numero}</td><td>{q.vencimiento}</td><td>{q.monto}</td><td>{q.saldo}</td></tr>)}</tbody></table><a href={`${url}&facturaId=${encodeURIComponent(String(plan.plan.factura_id))}&formato=xlsx&revision=${encodeURIComponent(plan.revision)}`}>Exportar Excel</a></div>}
  </section>;
}
