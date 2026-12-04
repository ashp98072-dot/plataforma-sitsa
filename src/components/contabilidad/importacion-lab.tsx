'use client';
import {useEffect,useState} from 'react';
type Entidad={id:number;codigo:string;nombre:string;activa:number};
type Vista={huella:string;confirmado:boolean;partidas:{origen:string;numero:string;fecha:string;total:string;id?:number}[]};
export default function ImportacionLab({slug}:{slug:string}){
 const base=`/api/empresas/${encodeURIComponent(slug)}/contabilidad`,[entidades,setEntidades]=useState<Entidad[]>([]),[entidad,setEntidad]=useState(''),[tipo,setTipo]=useState<'historico'|'apertura'>('historico'),[texto,setTexto]=useState(''),[vista,setVista]=useState<Vista|null>(null),[error,setError]=useState(''),[ocupado,setOcupado]=useState(false);
 useEffect(()=>{const c=new AbortController();fetch(`${base}/entidades`,{signal:c.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);setEntidades(d.entidades);}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[base]);
 async function enviar(accion:'previsualizar'|'confirmar'){
  setOcupado(true);setError('');try{const r=await fetch(`${base}/importacion-lab?entidad=${entidad}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({accion,tipo,documento:texto,...(accion==='confirmar'?{huella:vista?.huella}:{})})});const d=await r.json();if(!r.ok)throw Error(d.error);setVista(d);}catch(e){setError(e instanceof Error?e.message:'Error de importación.');}finally{setOcupado(false);}
 }
 return <main className="space-y-4 p-4"><h1 className="text-2xl font-semibold">Importación histórica y apertura sintética</h1><p>Laboratorio: registra únicamente partidas sintéticas en un período abierto. El lote completo se confirma o revierte como una unidad.</p>
  <label>Entidad <select value={entidad} onChange={e=>{setEntidad(e.target.value);setVista(null);}}><option value="">Seleccionar</option>{entidades.filter(e=>Number(e.activa)===1).map(e=><option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}</select></label>
  <label> Tipo <select value={tipo} onChange={e=>{setTipo(e.target.value as 'historico'|'apertura');setVista(null);}}><option value="historico">Importación histórica</option><option value="apertura">Apertura con saldos iniciales</option></select></label>{tipo==='apertura'&&<p>La apertura requiere una sola partida y un libro sin partidas registradas. Los saldos y cuentas se introducen expresamente.</p>}
  <p>Formato JSON MIL06-HIST-1: cada partida incluye origen único, número, fecha, glosa y líneas con cuentaId, debe y haber como texto decimal.</p>
  <textarea className="w-full border" aria-label="Documento histórico sintético" placeholder={'{"version":"MIL06-HIST-1","partidas":[{"origen":"ejemplo-1","numero":"HIST-1","fecha":"2026-01-01","glosa":"Ejemplo sintético","lineas":[{"cuentaId":51,"debe":"10.00","haber":"0.00"},{"cuentaId":52,"debe":"0.00","haber":"10.00"}]}]}'} rows={10} value={texto} onChange={e=>{setTexto(e.target.value);setVista(null);}}/>
  <button disabled={!entidad||!texto||ocupado} onClick={()=>enviar('previsualizar')}>Validar y previsualizar</button>{' '}
  {vista&&!vista.confirmado&&<button disabled={ocupado} onClick={()=>enviar('confirmar')}>Confirmar importación sintética</button>}
  {error&&<p role="alert">{error}</p>}{vista&&<section><h2>{vista.confirmado?'Importación confirmada':'Vista previa validada'}</h2><table><thead><tr><th>Origen</th><th>Número</th><th>Fecha</th><th>Total por lado</th></tr></thead><tbody>{vista.partidas.map(p=><tr key={p.origen}><td>{p.origen}</td><td>{p.numero}</td><td>{p.fecha}</td><td>{p.total}</td></tr>)}</tbody></table><p>Huella del documento: {vista.huella}</p></section>}
 </main>;
}
