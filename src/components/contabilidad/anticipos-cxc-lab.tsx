'use client';
import {useEffect,useState} from 'react';

type Anticipo={id:number;cliente:string;clienteId:number;fecha:string;monto:string;disponible:string;referencia:string;moneda:string|null};
type Solicitud={clienteId:number;fecha:string;monto:string;referencia:string;clave:string;moneda:string};
export function AnticiposCxcLab({slug,entidadId,puedeCobrar,sesion}:{slug:string;entidadId:string;puedeCobrar:boolean;sesion:string}){
 const url=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/anticipos-lab?entidad=${encodeURIComponent(entidadId)}`;
 const [filas,setFilas]=useState<Anticipo[]>([]),[error,setError]=useState(''),[mensaje,setMensaje]=useState(''),[busy,setBusy]=useState(false),[version,setVersion]=useState(0);
 const [cliente,setCliente]=useState(''),[fecha,setFecha]=useState(''),[monto,setMonto]=useState(''),[referencia,setReferencia]=useState('');
 const [moneda,setMoneda]=useState('');
 const storageKey=sesion?`mil06-anticipo:${JSON.stringify([slug,entidadId,sesion])}`:'';
 const [pendiente,setPendiente]=useState<Solicitud|null>(null);
 const [recuperacionLista,setRecuperacionLista]=useState(false);
 useEffect(()=>{let activo=true;if(storageKey)queueMicrotask(()=>{if(!activo)return;try{const valor=sessionStorage.getItem(storageKey);if(valor)setPendiente(JSON.parse(valor));setRecuperacionLista(true);}catch{setError('No se pudo recuperar la solicitud pendiente.');}});return()=>{activo=false;};},[storageKey]);
 useEffect(()=>{const ac=new AbortController();fetch(url,{signal:ac.signal,cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(!ac.signal.aborted)setFilas(d.anticipos);}).catch(e=>{if(!ac.signal.aborted)setError(e.message);});return()=>ac.abort();},[url,version]);
 async function registrar(){setBusy(true);setError('');setMensaje('');
  try{if(!storageKey)throw Error('Inicia sesión nuevamente para registrar anticipos.');const solicitud=pendiente??{clienteId:Number(cliente),fecha,monto,referencia,moneda,clave:crypto.randomUUID()};
   sessionStorage.setItem(storageKey,JSON.stringify(solicitud));setPendiente(solicitud);
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(solicitud)});const d=await r.json();
   if(!r.ok){if(r.status===400){sessionStorage.removeItem(storageKey);setPendiente(null);}throw Error(d.error);}
   sessionStorage.removeItem(storageKey);setPendiente(null);setMonto('');setReferencia('');setMensaje(`Anticipo #${d.id} registrado.`);setVersion(x=>x+1);
  }catch(e){setError(e instanceof Error?e.message:'Error al registrar');}finally{setBusy(false);}}
 return <section className="space-y-3"><h2 className="text-lg font-semibold">Anticipos de clientes — laboratorio</h2>
  <p>Registro sintético de efectivo. Las aplicaciones a facturas y las pólizas aún no están disponibles.</p>
  {error&&<p role="alert">{error}</p>}{mensaje&&<p role="status">{mensaje}</p>}
  {pendiente&&<p>Hay una solicitud pendiente de confirmar: cliente #{pendiente.clienteId}, {pendiente.moneda} {pendiente.monto}, referencia {pendiente.referencia}. Reintenta para recuperar el resultado.</p>}
  {puedeCobrar&&<><fieldset disabled={busy||!!pendiente||!recuperacionLista} className="flex flex-wrap gap-2"><label>Id del cliente <input type="number" min="1" value={cliente} onChange={e=>setCliente(e.target.value)} /></label><label>Fecha <input type="date" value={fecha} onChange={e=>setFecha(e.target.value)} /></label><label>Moneda <select value={moneda} onChange={e=>setMoneda(e.target.value)}><option value="">Seleccionar</option><option value="GTQ">GTQ</option><option value="USD">USD</option></select></label><label>Monto <input value={monto} onChange={e=>setMonto(e.target.value)} /></label><label>Referencia <input value={referencia} onChange={e=>setReferencia(e.target.value)} /></label></fieldset><button type="button" disabled={busy||!recuperacionLista} onClick={registrar}>{pendiente?'Recuperar solicitud':'Registrar anticipo'}</button></>}
  <table><thead><tr><th>Cliente</th><th>Fecha</th><th>Referencia</th><th>Moneda</th><th>Recibido</th><th>Disponible</th></tr></thead><tbody>{filas.map(a=><tr key={a.id}><td>{a.cliente} (#{a.clienteId})</td><td>{a.fecha}</td><td>{a.referencia}</td><td>{a.moneda??'Sin definir'}</td><td>{a.monto}</td><td>{a.disponible}</td></tr>)}</tbody></table>
 </section>;
}
