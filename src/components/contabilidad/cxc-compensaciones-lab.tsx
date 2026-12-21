'use client';
import {useState} from 'react';
type Aplicacion={facturaId:string;monto:string};
const nueva=():Aplicacion=>({facturaId:'',monto:''});
export function CxcCompensacionesLab({slug,entidadId,puedeCrear,puedeReversar}:{slug:string;entidadId:string;puedeCrear:boolean;puedeReversar:boolean}){
 const [proveedor,setProveedor]=useState(''),[cliente,setCliente]=useState(''),[fecha,setFecha]=useState(''),[autorizacion,setAutorizacion]=useState('');
 const [cxp,setCxp]=useState<Aplicacion[]>([nueva()]),[cxc,setCxc]=useState<Aplicacion[]>([nueva()]);
 const [clave,setClave]=useState(''),[id,setId]=useState(''),[motivo,setMotivo]=useState(''),[mensaje,setMensaje]=useState(''),[ocupado,setOcupado]=useState(false);
 const url=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/compensaciones-lab?entidad=${encodeURIComponent(entidadId)}`;
 function filas(titulo:string,items:Aplicacion[],actualizar:(v:Aplicacion[])=>void){return <fieldset><legend>{titulo}</legend>{items.map((a,i)=><div key={i}><label>Factura {titulo} <input type="number" min="1" value={a.facturaId} onChange={e=>actualizar(items.map((x,j)=>i===j?{...x,facturaId:e.target.value}:x))}/></label> <label>Importe GTQ <input inputMode="decimal" value={a.monto} onChange={e=>actualizar(items.map((x,j)=>i===j?{...x,monto:e.target.value}:x))}/></label> {items.length>1&&<button type="button" onClick={()=>actualizar(items.filter((_,j)=>j!==i))}>Quitar</button>}</div>)}<button type="button" disabled={items.length>=50} onClick={()=>actualizar([...items,nueva()])}>Agregar factura</button></fieldset>;}
 const urlAut=`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/compensaciones-lab/autorizaciones?entidad=${encodeURIComponent(entidadId)}`;
 /** La persona autorizadora es la sesión autenticada que pulsa el botón; el identificador de la autorización se entrega a quien ejecuta. */
 async function autorizar(operacion:'APLICAR'|'REVERTIR'){
  setOcupado(true);setMensaje('');try{
   const convertir=(v:Aplicacion[])=>v.map(a=>({facturaId:Number(a.facturaId),monto:a.monto.trim()}));
   const cuerpo=operacion==='APLICAR'?{operacion,proveedorId:Number(proveedor),clienteId:Number(cliente),fecha,aplicacionesCxp:convertir(cxp),aplicacionesCxc:convertir(cxc)}:{operacion,compensacionId:Number(id),fecha,motivo};
   const res=await fetch(urlAut,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(cuerpo)}),data=await res.json();
   if(!res.ok)throw Error(data.error||'No se pudo registrar la autorización.');
   setAutorizacion(String(data.id));setMensaje(`Autorización #${data.id} registrada para esta operación exacta; cualquier cambio de datos la invalida.`);
  }catch(e){setMensaje(e instanceof Error?e.message:'No se pudo registrar la autorización.');}finally{setOcupado(false);}
 }
 async function enviar(method:'POST'|'PATCH'){
  setOcupado(true);setMensaje('');try{
   let k=clave;if(method==='POST'&&!k){k=crypto.randomUUID();setClave(k);}
   const convertir=(v:Aplicacion[])=>v.map(a=>({facturaId:Number(a.facturaId),monto:a.monto.trim()}));
   const cuerpo=method==='POST'?{proveedorId:Number(proveedor),clienteId:Number(cliente),fecha,autorizacionId:Number(autorizacion),clave:k,aplicacionesCxp:convertir(cxp),aplicacionesCxc:convertir(cxc)}:{id:Number(id),fecha,motivo,autorizacionId:Number(autorizacion)};
   const res=await fetch(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(cuerpo)}),data=await res.json();
   if(!res.ok)throw Error(data.error||'No se pudo completar la operación.');
   setId(String(data.id));setMensaje(method==='POST'?`Compensación #${data.id} ${data.repetido?(data.estado==='REVERTIDA'?'ya registrada y revertida':'ya registrada'):'registrada'}.`:`Compensación #${data.id} ${data.repetido?'ya revertida':'revertida'}.`);
  }catch(e){setMensaje(e instanceof Error?e.message:'No se pudo completar la operación.');}finally{setOcupado(false);}
 }
 return <section className="space-y-3"><h2>Compensaciones CxC/CxP — laboratorio</h2><p>La autorización la registra otra persona con su propia sesión y queda ligada a todos los datos de la operación. Las aplicaciones de ambos lados deben sumar el mismo importe.</p>
  <div><label>Fecha <input type="date" value={fecha} onChange={e=>setFecha(e.target.value)}/></label> <label>ID de autorización <input type="number" min="1" value={autorizacion} onChange={e=>setAutorizacion(e.target.value)}/></label></div>
  {puedeCrear&&<div><label>ID de proveedor <input type="number" min="1" value={proveedor} onChange={e=>setProveedor(e.target.value)}/></label> <label>ID de cliente <input type="number" min="1" value={cliente} onChange={e=>setCliente(e.target.value)}/></label>{filas('CxP',cxp,setCxp)}{filas('CxC',cxc,setCxc)}<button type="button" disabled={ocupado} onClick={()=>void autorizar('APLICAR')}>Autorizar esta compensación (otra persona)</button> <button type="button" disabled={ocupado} onClick={()=>void enviar('POST')}>Aplicar compensación</button> <button type="button" disabled={ocupado} onClick={()=>{setClave('');setMensaje('');}}>Nueva operación</button></div>}
  {puedeReversar&&<div><h3>Reversión completa</h3><label>ID de compensación <input type="number" min="1" value={id} onChange={e=>setId(e.target.value)}/></label> <label>Motivo <input value={motivo} maxLength={300} onChange={e=>setMotivo(e.target.value)}/></label> <button type="button" disabled={ocupado} onClick={()=>void autorizar('REVERTIR')}>Autorizar esta reversión (otra persona)</button> <button type="button" disabled={ocupado} onClick={()=>void enviar('PATCH')}>Revertir compensación</button></div>}
  {mensaje&&<p role="status">{mensaje}</p>}
 </section>;
}
