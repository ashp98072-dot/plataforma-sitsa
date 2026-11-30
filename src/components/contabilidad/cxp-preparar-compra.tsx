"use client";
import { useEffect, useRef, useState } from "react";

type Opcion = { requerimientoId: number; lineaId: number; codigo: string; estado: string; proveedor: string; numero: string | null };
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
export function CxpPrepararCompra({ slug, entidadId }: { slug: string; entidadId: string }) {
  const [confirmada, setConfirmada] = useState(false);
  const [opciones, setOpciones] = useState<Opcion[]>([]);
  const [seleccion, setSeleccion] = useState("");
  const [origen, setOrigen] = useState<Origen | null>(null);
  const [campos, setCampos] = useState(vacio);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const secuencia = useRef(0);
  const base = `/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxp/origen-compra`;
  const ambito = `?entidad=${encodeURIComponent(entidadId)}`;
  useEffect(() => {
    if (!confirmada) return;
    const ac = new AbortController();
    leer(`${base}${ambito}`, { signal: ac.signal }).then(d => setOpciones(d.origenes)).catch(e => { if (!ac.signal.aborted) setError(e.message); });
    return () => ac.abort();
  }, [confirmada, base, ambito]);
  function invalidar() { secuencia.current++; setResultado(null); setBusy(false); }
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
  return <details className="rounded border border-[var(--border)] p-4">
    <summary className="cursor-pointer font-semibold">Preparar factura desde Compras</summary>
    <div className="mt-3 space-y-3">
      <p className="text-sm text-[var(--muted)]">Revisa los datos de una línea de compra. Esta preparación no registra la factura ni crea un vínculo.</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmada} onChange={e => { invalidar(); setConfirmada(e.target.checked); setSeleccion(""); setOrigen(null); setCampos(vacio); setOpciones([]); setError(""); }} />Confirmo la entidad seleccionada para esta revisión</label>
      {confirmada && <><label className="block text-sm">Línea de compra
        <select className={campo} value={seleccion} onChange={e => void elegir(e.target.value)}><option value="">Seleccionar requerimiento y línea</option>{opciones.map(o => <option key={`${o.requerimientoId}/${o.lineaId}`} value={`${o.requerimientoId}/${o.lineaId}`}>{o.codigo} · {o.proveedor} · {o.numero || "sin número"} · {o.estado}</option>)}</select></label>
        <p className="text-xs text-[var(--muted)]">Se muestran hasta 200 líneas recientes de la entidad seleccionada.</p></>}
      {origen && <><p className="text-sm">Proveedor #{origen.proveedorId} · Estado de compra: {origen.estado} · Total de referencia: {origen.totalReferencia} (moneda sin confirmar)</p>
        <div className="grid gap-3 sm:grid-cols-3">{([
          ["serie", "Serie", "text"], ["numero", "Número de factura", "text"], ["fechaDocumento", "Fecha de factura", "date"],
          ["fechaVencimiento", "Vencimiento (opcional)", "date"], ["baseNeto", "Base neta sin IVA", "text"], ["ivaMonto", "IVA (ingresa 0 si corresponde)", "text"],
        ] as const).map(([key, label, tipo]) => <label className="text-sm" key={key}>{label}<input className={campo} type={tipo} value={campos[key]} onChange={e => actualizar(key, e.target.value)} /></label>)}</div>
        {(campos.serie !== (origen.serie ?? "") || campos.numero !== (origen.numero ?? "")) && <p className="text-sm text-amber-600">El documento capturado difiere del dato de Compras; verifica el comprobante.</p>}
        <button type="button" className={boton} onClick={() => void calcular()} disabled={busy || !campos.numero || !campos.fechaDocumento || !campos.baseNeto || !campos.ivaMonto}>Previsualizar factura</button>
      </>}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {resultado && <section aria-label="Previsualización" className="space-y-2 rounded bg-[var(--input)] p-3 text-sm">
        <p className="font-semibold">Previsualización · {resultado.calculo.proveedorNombre}</p>
        <dl className="grid max-w-md grid-cols-2 gap-1"><dt>Base neta</dt><dd>Q{resultado.calculo.baseNeto}</dd><dt>IVA</dt><dd>Q{resultado.calculo.ivaMonto}</dd><dt>ISR retenido</dt><dd>Q{resultado.calculo.isrMonto}</dd><dt>Total de factura</dt><dd>Q{resultado.calculo.totalDocumento}</dd><dt>Monto neto a pagar</dt><dd>Q{resultado.calculo.totalNetoPagar}</dd></dl>
        <p role="status" className={resultado.diferencia === "0.00" ? "text-emerald-600" : "font-semibold text-amber-600"}>Diferencia numérica frente a Compras: {resultado.diferencia} · Sin conversión; confirma que ambas monedas coincidan.{resultado.diferencia !== "0.00" && " Revisa los importes."}</p>
        {resultado.calculo.advertencias.map(a => <p key={a}>{a}</p>)}
      </section>}
    </div>
  </details>;
}
