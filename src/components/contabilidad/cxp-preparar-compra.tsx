"use client";
import { useEffect, useRef, useState } from "react";

type Opcion = { requerimientoId: number; lineaId: number; codigo: string; estado: string; proveedor: string; descripcion: string; serie: string | null; numero: string | null };
type Origen = { requerimientoId: number; lineaId: number; proveedorId: number; serie: string | null; numero: string | null; totalReferencia: string; estado: string };
type Resultado = { calculo: { baseNeto: string; ivaMonto: string; totalDocumento: string; isrMonto: string; totalNetoPagar: string; advertencias: string[]; proveedorNombre: string }; diferencia: string };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--input)] p-2 text-sm";
const boton = "rounded border border-[var(--border)] px-3 py-2 text-sm hover:bg-[var(--input)] disabled:opacity-50";
const vacio = { serie: "", numero: "", fechaDocumento: "", fechaVencimiento: "", baseNeto: "", ivaMonto: "" };
async function leer(url: string, init?: RequestInit) {
  const r = await fetch(url, { ...init, cache: "no-store" });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "No se pudo completar la consulta.");
  return data;
}
export function CxpPrepararCompra({ slug, entidadId, laboratorio=false, onRegistrada }: { slug: string; entidadId: string; laboratorio?:boolean; onRegistrada?:()=>void }) {
  return <Preparacion key={JSON.stringify([slug, entidadId])} slug={slug} entidadId={entidadId} laboratorio={laboratorio} onRegistrada={onRegistrada} />;
}
function Preparacion({ slug, entidadId, laboratorio, onRegistrada }: { slug: string; entidadId: string; laboratorio:boolean; onRegistrada?:()=>void }) {
  const [confirmada, setConfirmada] = useState(false);
  const [opciones, setOpciones] = useState<Opcion[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const [pagina, setPagina] = useState(1);
  const [hayMas, setHayMas] = useState(false);
  const [seleccion, setSeleccion] = useState("");
  const [origen, setOrigen] = useState<Origen | null>(null);
  const [campos, setCampos] = useState(vacio);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const secuencia = useRef(0);
  const secuenciaLista = useRef(0);
  const base = `/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxp/origen-compra`;
  const ambito = `?entidad=${encodeURIComponent(entidadId)}`;
  useEffect(() => {
    const id = ++secuenciaLista.current;
    secuencia.current++;
    if (!confirmada) return;
    const ac = new AbortController();
    leer(`${base}${ambito}&q=${encodeURIComponent(busqueda)}&pagina=${pagina}`, { signal: ac.signal })
      .then(d => { if (id === secuenciaLista.current) { setOpciones(d.origenes); setHayMas(d.hayMas); } })
      .catch(e => { if (id === secuenciaLista.current && !ac.signal.aborted) setError(e.message); });
    return () => { ac.abort(); };
  }, [confirmada, base, ambito, busqueda, pagina]);
  function invalidar() { secuencia.current++; setResultado(null); setBusy(false); }
  function limpiarSeleccion() { invalidar(); setOpciones([]); setSeleccion(""); setOrigen(null); setCampos(vacio); }
  async function elegir(valor: string) {
    invalidar(); setSeleccion(valor); setOrigen(null); setCampos(vacio); setError("");
    if (!valor) return;
    const id = ++secuencia.current;
    try {
      const d = await leer(`${base}/${valor}${ambito}`);
      if (id !== secuencia.current) return;
      setOrigen(d.origen); setCampos({ ...vacio, serie: d.origen.serie ?? "", numero: d.origen.numero ?? "" });
    } catch (e) { if (id === secuencia.current) setError(e instanceof Error ? e.message : "No se pudo cargar la línea."); }
  }
  function actualizar(nombre: keyof typeof campos, valor: string) { invalidar(); setError(""); setCampos(c => ({ ...c, [nombre]: valor })); }
  async function calcular() {
    if (!origen) return;
    const id = ++secuencia.current; setBusy(true); setError(""); setResultado(null);
    try {
      const d = await leer(`${base}/${origen.requerimientoId}/${origen.lineaId}/preview${ambito}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(campos) });
      if (id === secuencia.current) setResultado(d);
    } catch (e) { if (id === secuencia.current) setError(e instanceof Error ? e.message : "No se pudo calcular."); }
    finally { if (id === secuencia.current) setBusy(false); }
  }
  async function registrar() {
    if(!laboratorio||!origen||!resultado||busy)return;
    if(!confirm('Registrar esta factura sintética en CxP. ¿Continuar?'))return;
    setBusy(true);setError('');setMensaje('');
    try {const r=await leer(`${base}/${origen.requerimientoId}/${origen.lineaId}/registrar-lab${ambito}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(campos)});setMensaje(`Factura sintética registrada: #${r.id}.`);setResultado(null);onRegistrada?.();}
    catch(e){setError(e instanceof Error?e.message:'No se confirmó la factura.');}
    finally{setBusy(false);}
  }
  return <details className="rounded border border-[var(--border)] p-4">
    <summary className="cursor-pointer font-semibold">Preparar factura desde Compras</summary>
    <div className="mt-3 space-y-3">
      <p className="text-sm font-semibold">{laboratorio?'Laboratorio sintético: requiere autorización fiscal individual vigente.':'Preparación bloqueada hasta aprobar la autorización individual por entidad.'}</p>
      <p className="text-sm text-[var(--muted)]">{laboratorio?'Revisa y registra una factura sintética vinculada a la línea seleccionada.':'Revisa los datos de una línea de compra. Esta preparación no registra la factura ni crea un vínculo.'}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmada} onChange={e => { invalidar(); secuenciaLista.current++; setConfirmada(e.target.checked); setSeleccion(""); setOrigen(null); setCampos(vacio); setOpciones([]); setError(""); }} />Seleccionar la entidad para esta revisión no concede autorización</label>
      {confirmada && <><label className="block text-sm">Buscar requerimiento, proveedor, serie o número<input className={campo} value={busqueda} maxLength={100} onChange={e => { secuenciaLista.current++; limpiarSeleccion(); setBusqueda(e.target.value); setPagina(1); }} /></label><label className="block text-sm">Línea de compra
        <select className={campo} value={seleccion} onChange={e => void elegir(e.target.value)}><option value="">Seleccionar requerimiento y línea</option>{opciones.map(o => <option key={`${o.requerimientoId}/${o.lineaId}`} value={`${o.requerimientoId}/${o.lineaId}`}>{o.codigo} · {o.proveedor} · {o.descripcion} · {o.serie || "sin serie"}/{o.numero || "sin número"} · {o.estado}</option>)}</select></label>
        <p className="text-xs text-[var(--muted)]">Solo compras autorizadas; la recepción y la facturabilidad están pendientes de verificación.</p><div className="flex gap-2"><button type="button" className={boton} disabled={pagina === 1} onClick={() => { secuenciaLista.current++; limpiarSeleccion(); setPagina(p => p - 1); }}>Anterior</button><span>Página {pagina}</span><button type="button" className={boton} disabled={!hayMas} onClick={() => { secuenciaLista.current++; limpiarSeleccion(); setPagina(p => p + 1); }}>Siguiente</button></div></>}
      {origen && <><p className="text-sm">{opciones.find(o => `${o.requerimientoId}/${o.lineaId}` === seleccion)?.proveedor} · {opciones.find(o => `${o.requerimientoId}/${o.lineaId}` === seleccion)?.codigo} · {opciones.find(o => `${o.requerimientoId}/${o.lineaId}` === seleccion)?.descripcion} · Estado de compra: {origen.estado} · Total de referencia: {origen.totalReferencia} (moneda sin confirmar)</p>
        <div className="grid gap-3 sm:grid-cols-3">{([
          ["serie", "Serie", "text"], ["numero", "Número de factura", "text"], ["fechaDocumento", "Fecha de factura", "date"],
          ["fechaVencimiento", "Vencimiento (opcional)", "date"], ["baseNeto", "Base neta sin IVA", "text"], ["ivaMonto", "IVA (ingresa 0 si corresponde)", "text"],
        ] as const).map(([key, label, tipo]) => <label className="text-sm" key={key}>{label}<input className={campo} type={tipo} value={campos[key]} onChange={e => actualizar(key, e.target.value)} /></label>)}</div>
        {(campos.serie !== (origen.serie ?? "") || campos.numero !== (origen.numero ?? "")) && <p className="text-sm text-amber-600">El documento capturado difiere del dato de Compras; verifica el comprobante.</p>}
        <button type="button" className={boton} onClick={() => void calcular()} disabled={busy || !campos.numero || !campos.fechaDocumento || !campos.baseNeto || !campos.ivaMonto}>Previsualizar factura</button>
      </>}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {mensaje && <p role="status">{mensaje}</p>}
      {resultado && <section aria-label="Previsualización" className="space-y-2 rounded bg-[var(--input)] p-3 text-sm">
        <p className="font-semibold">Previsualización · {resultado.calculo.proveedorNombre}</p>
        <dl className="grid max-w-md grid-cols-2 gap-1"><dt>Base neta</dt><dd>Q{resultado.calculo.baseNeto}</dd><dt>IVA</dt><dd>Q{resultado.calculo.ivaMonto}</dd><dt>ISR retenido</dt><dd>Q{resultado.calculo.isrMonto}</dd><dt>Total de factura</dt><dd>Q{resultado.calculo.totalDocumento}</dd><dt>Monto neto a pagar</dt><dd>Q{resultado.calculo.totalNetoPagar}</dd></dl>
        <p role="status" className="text-[var(--muted)]">Diferencia numérica informativa frente a Compras: {resultado.diferencia}. La moneda de origen no está confirmada; este dato no implica conciliación.</p>
        {resultado.calculo.advertencias.map(a => <p key={a}>{a}</p>)}
        {laboratorio && <button type="button" className={boton} disabled={busy} onClick={()=>void registrar()}>Registrar factura sintética</button>}
      </section>}
    </div>
  </details>;
}
