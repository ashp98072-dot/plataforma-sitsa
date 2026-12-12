"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Entidad = { id: number; nombre: string };
type Evento = { entidad_anterior_id: number | null; entidad_nueva_id: number | null; motivo: string; usuario_id: number; creado_en: string };

export function EntidadFiscalControl({ slug, clienteId, planId }: { slug: string; clienteId: number; planId?: number }) {
  const [entidades, setEntidades] = useState<Entidad[]>([]);
  const [acceso, setAcceso] = useState(false);
  const [errorCatalogo, setErrorCatalogo] = useState(false);
  const [elegida, setElegida] = useState(0);
  const [motivo, setMotivo] = useState("");
  const [actual, setActual] = useState<number | null>(null);
  const [historial, setHistorial] = useState<Evento[]>([]);
  const [historialLeido, setHistorialLeido] = useState(false);
  const [mostrarHistorial, setMostrarHistorial] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [guardando, setGuardando] = useState(false);
  const secuenciaConsulta = useRef(0);
  const url = `/api/empresas/${encodeURIComponent(slug)}/tms/planes/${planId}/entidad-fiscal`;

  useEffect(() => {
    const control = new AbortController();
    if (clienteId > 0) void fetch(`/api/empresas/${encodeURIComponent(slug)}/tms/entidades-fiscales?clienteId=${clienteId}`, { signal: control.signal })
      .then(async r => ({ status: r.status, ok: r.ok, data: await r.json() }))
      .then(({ status, ok, data }) => { if (!control.signal.aborted) { setAcceso(ok); setErrorCatalogo(!ok && status !== 403); setEntidades(ok && Array.isArray(data.entidades) ? data.entidades : []); } })
      .catch(() => { if (!control.signal.aborted) { setAcceso(false); setErrorCatalogo(true); setEntidades([]); } });
    return () => control.abort();
  }, [slug, clienteId]);

  const consultar = useCallback(async () => {
    if (!planId) return;
    const secuencia = ++secuenciaConsulta.current;
    try {
      const r = await fetch(url); const data = await r.json().catch(() => ({}));
      if (secuencia !== secuenciaConsulta.current) return;
      if (!r.ok) {
        setActual(null); setHistorial([]); setHistorialLeido(false);
        if (r.status === 403) { setAcceso(false); setEntidades([]); setElegida(0); setMotivo(""); }
        setMensaje(r.status === 403 ? "No tienes permiso para consultar la atribución fiscal." : "No se pudo consultar la atribución fiscal. Intenta nuevamente."); return;
      }
      setActual(data.entidadId ?? null); setHistorial(Array.isArray(data.historial) ? data.historial : []); setHistorialLeido(true);
    } catch { if (secuencia === secuenciaConsulta.current) { setActual(null); setHistorial([]); setHistorialLeido(false); setMensaje("No se pudo consultar la atribución fiscal. Intenta nuevamente."); } }
  }, [planId, url]);

  useEffect(() => { if (acceso && planId) void Promise.resolve().then(consultar); }, [acceso, planId, consultar]);
  useEffect(() => () => { secuenciaConsulta.current++; }, []);

  async function asignar() {
    if (!planId || !elegida || !motivo.trim()) { setMensaje("Selecciona una entidad e indica el motivo."); return; }
    setGuardando(true); setMensaje("");
    try {
      const r = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entidadId: elegida, motivo: motivo.trim() }) });
      const data = await r.json().catch(() => ({}));
      if (r.ok) { setMensaje("Atribución fiscal actualizada."); setMotivo(""); await consultar(); }
      else if (r.status === 403) { secuenciaConsulta.current++; setAcceso(false); setEntidades([]); setActual(null); setHistorial([]); setHistorialLeido(false); setElegida(0); setMotivo(""); setMensaje("No tienes permiso para asignar esta entidad."); }
      else if (r.status === 409) setMensaje(data.error ?? "La atribución entra en conflicto con un documento vinculado.");
      else if (r.status === 503) setMensaje("La asignación fiscal no está disponible. El viaje puede continuar pendiente.");
      else setMensaje("No se pudo actualizar la atribución fiscal.");
    } catch { setMensaje("No se pudo actualizar la atribución fiscal. Intenta nuevamente."); }
    finally { setGuardando(false); }
  }

  if (clienteId <= 0) return null;
  if (!acceso) return errorCatalogo ? <p role="status" className="text-xs">No se pudo consultar la información fiscal. El viaje puede continuar pendiente.</p> : null;
  return <fieldset className="rounded border border-[var(--border)] p-3">
    <legend className="text-sm font-medium">Entidad fiscal del viaje</legend>
    <p className="text-xs">Opcional para programar; necesaria para facturar.</p>
    {planId && <p className="mt-1 text-xs">Entidad asignada: {!historialLeido ? "No disponible" : actual == null ? "Pendiente de asignación fiscal" : entidades.find(e => e.id === actual)?.nombre ?? `Entidad #${actual}`}</p>}
    <label className="mt-2 block text-xs">Entidad fiscal
      <select aria-label="Entidad fiscal" className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--input)] p-2" value={elegida} disabled={!planId || guardando} onChange={e => setElegida(Number(e.target.value))}>
        <option value={0}>Pendiente de asignación fiscal</option>
        {entidades.map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}
      </select>
    </label>
    {!planId && <p className="mt-1 text-xs">El viaje se creará pendiente de asignación fiscal.</p>}
    {planId && <>
      <label className="mt-2 block text-xs">Motivo de la asignación<input className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--input)] p-2" value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <div className="mt-2 flex gap-2"><button type="button" disabled={guardando} onClick={() => void asignar()}>Asignar entidad</button><button type="button" onClick={() => { setMostrarHistorial(v => !v); void consultar(); }}>Consultar historial</button></div>
      {mostrarHistorial && historialLeido && (historial.length ? historial.map((h, i) => <p key={i} className="mt-1 text-xs">{String(h.creado_en)} · {h.entidad_anterior_id ?? "Sin entidad"} → {h.entidad_nueva_id ?? "Sin entidad"} · {h.motivo} · usuario #{h.usuario_id}</p>) : <p className="mt-1 text-xs">Sin atribuciones registradas.</p>)}
    </>}
    {mensaje && <p role="status" className="mt-1 text-xs">{mensaje}</p>}
  </fieldset>;
}
