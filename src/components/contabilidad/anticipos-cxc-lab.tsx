'use client';
import {useEffect,useState} from 'react';

type Movimiento={id:number;facturaId:number;fecha:string;monto:string;moneda:string;creadoPor:number;reversadoPor:number|null;reversadoEn:string|null;motivo:string|null};
type Anticipo={id:number;cliente:string;clienteId:number;fecha:string;monto:string;disponible:string;referencia:string;moneda:string|null;movimientos:Movimiento[]};
type Solicitud={clienteId:number;fecha:string;monto:string;referencia:string;clave:string;moneda:string};
type PeticionMovimiento={method:'POST'|'PATCH';body:Record<string,unknown>};
export function AnticiposCxcLab({slug,entidadId,puedeCobrar,puedeReversar,sesion}:{slug:string;entidadId:string;puedeCobrar:boolean;puedeReversar:boolean;sesion:string}){
 const url=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/anticipos-lab?entidad=${encodeURIComponent(entidadId)}`;
 const [filas,setFilas]=useState<Anticipo[]>([]),[error,setError]=useState(''),[mensaje,setMensaje]=useState(''),[busy,setBusy]=useState(false),[version,setVersion]=useState(0);
 const [cliente,setCliente]=useState(''),[fecha,setFecha]=useState(''),[monto,setMonto]=useState(''),[referencia,setReferencia]=useState('');
 const [moneda,setMoneda]=useState('');
 const [anticipo,setAnticipo]=useState(''),[factura,setFactura]=useState(''),[fechaAplicacion,setFechaAplicacion]=useState(''),[montoAplicacion,setMontoAplicacion]=useState(''),[motivo,setMotivo]=useState('');
 const [movPendiente,setMovPendiente]=useState<PeticionMovimiento|null>(null);
 const storageKey=sesion?`mil06-anticipo:${JSON.stringify([slug,entidadId,sesion])}`:'';
 const [pendiente,setPendiente]=useState<Solicitud|null>(null);
 const [recuperacionLista,setRecuperacionLista]=useState(false);
 useEffect(()=>{let activo=true;if(storageKey)queueMicrotask(()=>{if(!activo)return;try{const valor=sessionStorage.getItem(storageKey),mov=sessionStorage.getItem(`${storageKey}:mov`);if(valor)setPendiente(JSON.parse(valor));if(mov)setMovPendiente(JSON.parse(mov));setRecuperacionLista(true);}catch{setError('No se pudo recuperar la solicitud pendiente.');}});return()=>{activo=false;};},[storageKey]);
 useEffect(()=>{const ac=new AbortController();fetch(url,{signal:ac.signal,cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(!ac.signal.aborted)setFilas(d.anticipos);}).catch(e=>{if(!ac.signal.aborted)setError(e.message);});return()=>ac.abort();},[url,version]);
 async function registrar(){setBusy(true);setError('');setMensaje('');
  try{if(!storageKey)throw Error('Inicia sesión nuevamente para registrar anticipos.');const solicitud=pendiente??{clienteId:Number(cliente),fecha,monto,referencia,moneda,clave:crypto.randomUUID()};
   sessionStorage.setItem(storageKey,JSON.stringify(solicitud));setPendiente(solicitud);
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(solicitud)});const d=await r.json();
   if(!r.ok){if(r.status===400||(r.status===409&&['REFERENCIA_DUPLICADA','CLAVE_REUTILIZADA'].includes(d.codigo))){sessionStorage.removeItem(storageKey);setPendiente(null);}throw Error(d.error);}
   sessionStorage.removeItem(storageKey);setPendiente(null);setMonto('');setReferencia('');setMensaje(`Anticipo #${d.id} registrado.`);setVersion(x=>x+1);
  }catch(e){setError(e instanceof Error?e.message:'Error al registrar');}finally{setBusy(false);}}
 async function mover(peticion:PeticionMovimiento){setBusy(true);setError('');setMensaje('');try{
  if(!storageKey)throw Error('Inicia sesión nuevamente.');const p=movPendiente??peticion;sessionStorage.setItem(`${storageKey}:mov`,JSON.stringify(p));setMovPendiente(p);
  const r=await fetch(url,{method:p.method,headers:{'Content-Type':'application/json'},body:JSON.stringify(p.body)});const d=await r.json();
  if(!r.ok){if(r.status===400||r.status===404||(r.status===409&&['CLAVE_REUTILIZADA','SOBREAPLICACION','MONEDA_DISTINTA','CLIENTE_DISTINTO','FACTURA_NO_EMITIDA','FECHA_INVALIDA','YA_REVERSADA'].includes(d.codigo))){sessionStorage.removeItem(`${storageKey}:mov`);setMovPendiente(null);}throw Error(d.error);}
  sessionStorage.removeItem(`${storageKey}:mov`);setMovPendiente(null);setMensaje(`Movimiento #${d.id} confirmado.`);setVersion(x=>x+1);
 }catch(e){setError(e instanceof Error?e.message:'Error al procesar movimiento');}finally{setBusy(false);}}
 return <section className="space-y-3"><h2 className="text-lg font-semibold">Anticipos de clientes — laboratorio</h2>
  <p>Registro y aplicaciones sintéticas. No genera pólizas contables. Los reportes fuera de CxC aún pueden no reflejar aplicaciones.</p>
  {error&&<p role="alert">{error}</p>}{mensaje&&<p role="status">{mensaje}</p>}
  {pendiente&&<p>Hay una solicitud pendiente de confirmar: cliente #{pendiente.clienteId}, {pendiente.moneda} {pendiente.monto}, referencia {pendiente.referencia}. Reintenta para recuperar el resultado.</p>}
  {puedeCobrar&&<><fieldset disabled={busy||!!pendiente||!recuperacionLista} className="flex flex-wrap gap-2"><label>Id del cliente <input type="number" min="1" value={cliente} onChange={e=>setCliente(e.target.value)} /></label><label>Fecha <input type="date" value={fecha} onChange={e=>setFecha(e.target.value)} /></label><label>Moneda <select value={moneda} onChange={e=>setMoneda(e.target.value)}><option value="">Seleccionar</option><option value="GTQ">GTQ</option><option value="USD">USD</option></select></label><label>Monto <input value={monto} onChange={e=>setMonto(e.target.value)} /></label><label>Referencia <input value={referencia} onChange={e=>setReferencia(e.target.value)} /></label></fieldset><button type="button" disabled={busy||!recuperacionLista} onClick={registrar}>{pendiente?'Recuperar solicitud':'Registrar anticipo'}</button></>}
  <table><thead><tr><th>Cliente</th><th>Fecha</th><th>Referencia</th><th>Moneda</th><th>Recibido</th><th>Disponible</th></tr></thead><tbody>{filas.map(a=><tr key={a.id}><td>{a.cliente} (#{a.clienteId})</td><td>{a.fecha}</td><td>{a.referencia}</td><td>{a.moneda??'Sin definir'}</td><td>{a.monto}</td><td>{a.disponible}</td></tr>)}</tbody></table>
  {movPendiente&&<p>Existe un movimiento pendiente de confirmación. Reintenta para recuperar el resultado.</p>}
  {puedeCobrar&&<><fieldset disabled={busy||!!movPendiente||!recuperacionLista} className="flex flex-wrap gap-2"><label>Anticipo <select aria-label="Seleccionar anticipo" value={anticipo} onChange={e=>setAnticipo(e.target.value)}><option value="">Seleccionar</option>{filas.map(a=><option key={a.id} value={a.id}>#{a.id} {a.cliente} — {a.moneda??'Sin moneda'} {a.disponible}</option>)}</select></label><label>Id de factura <input type="number" min="1" value={factura} onChange={e=>setFactura(e.target.value)} /></label><label>Fecha de aplicación <input type="date" value={fechaAplicacion} onChange={e=>setFechaAplicacion(e.target.value)} /></label><label>Importe a aplicar <input value={montoAplicacion} onChange={e=>setMontoAplicacion(e.target.value)} /></label></fieldset><button type="button" disabled={busy||!recuperacionLista} onClick={()=>mover({method:'POST',body:{accion:'aplicar',anticipoId:Number(anticipo),facturaId:Number(factura),fecha:fechaAplicacion,monto:montoAplicacion,clave:crypto.randomUUID()}})}>{movPendiente?'Recuperar movimiento':'Aplicar anticipo'}</button></>}
  <h3>Movimientos</h3><label>Motivo de reversión <input value={motivo} onChange={e=>setMotivo(e.target.value)} disabled={busy||!!movPendiente}/></label>
  <table><thead><tr><th>Anticipo</th><th>Factura</th><th>Fecha</th><th>Aplicado</th><th>Estado</th><th>Actor</th><th>Reversión</th><th /></tr></thead><tbody>{filas.flatMap(a=>a.movimientos.map(m=><tr key={m.id}><td>#{a.id}</td><td>#{m.facturaId}</td><td>{m.fecha}</td><td>{m.moneda} {m.monto}</td><td>{m.reversadoEn?'Reversado':'Vigente'}</td><td>#{m.creadoPor}</td><td>{m.reversadoEn?`${m.reversadoEn} · #${m.reversadoPor} · ${m.motivo}`:'—'}</td><td>{puedeReversar&&!m.reversadoEn&&<button type="button" disabled={busy||!!movPendiente||!recuperacionLista} onClick={()=>mover({method:'PATCH',body:{id:m.id,motivo}})}>Revertir</button>}</td></tr>))}</tbody></table>
 </section>;
}
