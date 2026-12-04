'use client';
import {useEffect,useRef,useState} from 'react';

type Anticipo={id:number;cliente:string;clienteId:number;fecha:string;monto:string;disponible:string;referencia:string};
export function AnticiposCxcLab({slug,entidadId,puedeCobrar}:{slug:string;entidadId:string;puedeCobrar:boolean}){
 const url=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/anticipos-lab?entidad=${encodeURIComponent(entidadId)}`;
 const [filas,setFilas]=useState<Anticipo[]>([]),[error,setError]=useState(''),[mensaje,setMensaje]=useState(''),[busy,setBusy]=useState(false),[version,setVersion]=useState(0);
 const [cliente,setCliente]=useState(''),[fecha,setFecha]=useState(''),[monto,setMonto]=useState(''),[referencia,setReferencia]=useState('');
 const clave=useRef<string|null>(null);
 useEffect(()=>{const ac=new AbortController();fetch(url,{signal:ac.signal,cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(!ac.signal.aborted)setFilas(d.anticipos);}).catch(e=>{if(!ac.signal.aborted)setError(e.message);});return()=>ac.abort();},[url,version]);
 async function registrar(){setBusy(true);setError('');setMensaje('');clave.current??=crypto.randomUUID();
  try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clienteId:Number(cliente),fecha,monto,referencia,clave:clave.current})});const d=await r.json();if(!r.ok)throw Error(d.error);clave.current=null;setMonto('');setReferencia('');setMensaje(`Anticipo #${d.id} registrado.`);setVersion(x=>x+1);}catch(e){setError(e instanceof Error?e.message:'Error al registrar');}finally{setBusy(false);}}
 return <section className="space-y-3"><h2 className="text-lg font-semibold">Anticipos de clientes — laboratorio</h2>
  <p>Registro sintético de efectivo. Las aplicaciones a facturas y las pólizas aún no están disponibles.</p>
  {error&&<p role="alert">{error}</p>}{mensaje&&<p role="status">{mensaje}</p>}
  {puedeCobrar&&<fieldset disabled={busy} className="flex flex-wrap gap-2"><label>Id del cliente <input type="number" min="1" value={cliente} onChange={e=>setCliente(e.target.value)} /></label><label>Fecha <input type="date" value={fecha} onChange={e=>setFecha(e.target.value)} /></label><label>Monto <input value={monto} onChange={e=>setMonto(e.target.value)} /></label><label>Referencia <input value={referencia} onChange={e=>setReferencia(e.target.value)} /></label><button type="button" onClick={registrar}>Registrar anticipo</button></fieldset>}
  <table><thead><tr><th>Cliente</th><th>Fecha</th><th>Referencia</th><th>Recibido</th><th>Disponible</th></tr></thead><tbody>{filas.map(a=><tr key={a.id}><td>{a.cliente} (#{a.clienteId})</td><td>{a.fecha}</td><td>{a.referencia}</td><td>Q{a.monto}</td><td>Q{a.disponible}</td></tr>)}</tbody></table>
 </section>;
}
