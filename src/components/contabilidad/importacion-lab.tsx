'use client';
import {useEffect,useRef,useState} from 'react';
type Entidad={id:number;codigo:string;nombre:string;activa:number};
type Vista={token?:string;huella:string;confirmado:boolean;repetida:boolean;partidas:{origen:string;numero:string;fecha:string;total:string;id?:number}[]};
type Pendiente={entidad:string;tipo:'historico'|'apertura';documento:string;token:string};
export default function ImportacionLab({slug}:{slug:string}){
 const base=`/api/empresas/${encodeURIComponent(slug)}/contabilidad`,[entidades,setEntidades]=useState<Entidad[]>([]),[entidad,setEntidad]=useState(''),[tipo,setTipo]=useState<'historico'|'apertura'>('historico'),[texto,setTexto]=useState(''),[vista,setVista]=useState<Vista|null>(null),[error,setError]=useState(''),[ocupado,setOcupado]=useState(false),[clave,setClave]=useState(''),[pendiente,setPendiente]=useState<Pendiente|null>(null);
 const locked=useRef(false),vivo=useRef(true),revision=useRef(0),abort=useRef<AbortController|null>(null);
 useEffect(()=>{vivo.current=true;const c=new AbortController(),version=revision;fetch(`${base}/entidades`,{signal:c.signal,cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(c.signal.aborted)return;setEntidades(d.entidades);
  const s=d.sesionLab;if(!s?.id||!s.usuarioId||!s.empresaId){setError('Inicia sesión nuevamente para usar importaciones.');return;}
  const k=`mil06-importacion:${s.usuarioId}:${s.empresaId}:${s.id}`;setClave(k);const guardado=sessionStorage.getItem(k);if(guardado){try{const p=JSON.parse(guardado) as Pendiente;if(!p.entidad||!['historico','apertura'].includes(p.tipo)||typeof p.documento!=='string'||typeof p.token!=='string')throw Error();setEntidad(p.entidad);setTipo(p.tipo);setTexto(p.documento);setPendiente(p);}catch{setError('No se puede leer la recuperación local. Consulta el historial antes de descartarla.');}}
 }).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>{vivo.current=false;version.current++;c.abort();abort.current?.abort();};},[base]);
 async function enviar(accion:'previsualizar'|'confirmar',recuperar=false){
  if(locked.current||!clave)return;const datos:Pendiente=recuperar&&pendiente?pendiente:{entidad,tipo,documento:texto,token:vista?.token??''};
  if(accion==='confirmar'&&!datos.token)return;locked.current=true;setOcupado(true);setError('');const rev=++revision.current,c=new AbortController();abort.current=c;
  try{if(accion==='confirmar'){sessionStorage.setItem(clave,JSON.stringify(datos));setPendiente(datos);}
   const r=await fetch(`${base}/importacion-lab?entidad=${encodeURIComponent(datos.entidad)}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({accion,tipo:datos.tipo,documento:datos.documento,...(accion==='confirmar'?{token:datos.token}:{})}),signal:c.signal});const d=await r.json();if(!r.ok)throw Error(d.error);if(!vivo.current||rev!==revision.current)return;
   if(accion==='confirmar'){sessionStorage.removeItem(clave);setPendiente(null);}setVista(d);
  }catch(e){if(vivo.current&&rev===revision.current&&!c.signal.aborted)setError(e instanceof Error?e.message:'Error de importación.');}
  finally{if(vivo.current&&rev===revision.current){locked.current=false;setOcupado(false);}}
 }
 function invalidar(){if(locked.current)return false;revision.current++;abort.current?.abort();setVista(null);return true;}
 const bloqueado=ocupado||!!pendiente;
 return <main className="space-y-4 p-4"><h1 className="text-2xl font-semibold">Importación histórica y apertura sintética</h1><p>Laboratorio: registra únicamente partidas sintéticas en un período abierto. El lote completo se confirma o revierte como una unidad.</p>
  <label>Entidad <select disabled={bloqueado} value={entidad} onChange={e=>{if(invalidar())setEntidad(e.target.value);}}><option value="">Seleccionar</option>{entidades.filter(e=>Number(e.activa)===1).map(e=><option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}</select></label>
  <label> Tipo <select disabled={bloqueado} value={tipo} onChange={e=>{if(invalidar())setTipo(e.target.value as 'historico'|'apertura');}}><option value="historico">Importación histórica</option><option value="apertura">Apertura con saldos iniciales</option></select></label>{tipo==='apertura'&&<p>La apertura requiere una sola partida y un libro sin partidas registradas. Los saldos y cuentas se introducen expresamente.</p>}
  <p>Formato JSON MIL06-HIST-1: cada partida incluye origen único, número, fecha, glosa y líneas con cuentaId, debe y haber como texto decimal.</p>
  <textarea disabled={bloqueado} className="w-full border" aria-label="Documento histórico sintético" placeholder={'{"version":"MIL06-HIST-1","partidas":[{"origen":"ejemplo-1","numero":"HIST-1","fecha":"2026-01-01","glosa":"Ejemplo sintético","lineas":[{"cuentaId":51,"debe":"10.00","haber":"0.00"},{"cuentaId":52,"debe":"0.00","haber":"10.00"}]}]}'} rows={10} value={texto} onChange={e=>{if(invalidar())setTexto(e.target.value);}}/>
  {pendiente?<div role="status"><p>Hay una confirmación pendiente. Recupérala antes de enviar otro lote.</p><button disabled={ocupado} onClick={()=>enviar('confirmar',true)}>Recuperar importación pendiente</button>{' '}<button disabled={ocupado} onClick={()=>{if(window.confirm('Consulta el Diario antes de descartar la recuperación local. ¿Continuar?')){sessionStorage.removeItem(clave);setPendiente(null);setVista(null);}}}>Descartar recuperación local</button></div>:<><button disabled={!clave||!entidad||!texto||ocupado} onClick={()=>enviar('previsualizar')}>Validar y previsualizar</button>{' '}{vista&&!vista.confirmado&&<button disabled={ocupado} onClick={()=>enviar('confirmar')}>Confirmar importación sintética</button>}</>}
  {error&&<p role="alert">{error}</p>}{vista&&<section><h2>{vista.confirmado?'Importación confirmada':'Vista previa validada'}</h2>{vista.repetida&&<p>Se recuperó la confirmación anterior sin duplicar partidas.</p>}<table><thead><tr><th>Origen</th><th>Número</th><th>Fecha</th><th>Total por lado</th></tr></thead><tbody>{vista.partidas.map(p=><tr key={p.origen}><td>{p.origen}</td><td>{p.numero}</td><td>{p.fecha}</td><td>{p.total}</td></tr>)}</tbody></table><p>Huella del documento: {vista.huella}</p></section>}
 </main>;
}
