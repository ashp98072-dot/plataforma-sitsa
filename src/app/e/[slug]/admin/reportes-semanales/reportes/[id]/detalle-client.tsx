"use client";

import { useCallback, useEffect, useState } from "react";
import type { DetalleReporte, EventoHistorial, LineaDetalle } from "@/lib/reportes-semanales/borradores";
import type { ViajeRepSem } from "@/lib/reportes-semanales/viajes-consulta";
import { fechaVisible } from "@/lib/reportes-semanales/presentacion";
import EconomiaPanel from "./economia-panel";
import ExportarPanel from "./exportar-panel";
import RevisionPanel from "./revision-panel";
import FacturaPanel from "./factura-panel";
import ConsistenciaPanel from "./consistencia-panel";

type Rechazo = { planId: number; codigo: string; mensaje: string };
type Aviso = { tipo: "ok" | "error"; mensaje: string; rechazos?: Rechazo[] };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";
const SEV = { BLOQUEO: "border-rose-700/60 bg-rose-950/20 text-rose-300", RESTRICCION: "border-amber-700/60 bg-amber-950/20 text-amber-300", AVISO: "border-[var(--border)] text-[var(--muted)]" } as const;
const ACCION: Record<string, string> = { CREAR: "Creación", INCORPORAR: "Viajes incorporados", RETIRAR: "Viajes retirados", EDITAR_PERIODO: "Período modificado" };
const nuevaClave = () => `ui-${crypto.randomUUID()}`;

export default function DetalleClient({ slug, id }: { slug: string; id: string }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales`;
  const base = `/e/${slug}/admin/reportes-semanales`;
  const [rep, setRep] = useState<DetalleReporte | null>(null);
  const [aprobacionVerificada, setAprobacionVerificada] = useState(false);   // REP-SEM-09: APROBADO + huella e integridad verificadas (única condición para quitar el aviso PRELIMINAR)
  const [puedeGestionar, setPuedeGestionar] = useState(false);   // lo decide el servidor sobre la entidad de ESTE reporte
  const [eventos, setEventos] = useState<EventoHistorial[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<{ mensaje: string; noEncontrado: boolean } | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [marcadas, setMarcadas] = useState<Set<number>>(new Set());
  const [motivoRetiro, setMotivoRetiro] = useState("");
  const [pd, setPd] = useState(""); const [ph, setPh] = useState(""); const [motivoPeriodo, setMotivoPeriodo] = useState("");
  const [disponibles, setDisponibles] = useState<ViajeRepSem[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [aAgregar, setAAgregar] = useState<Set<number>>(new Set());

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [r, h] = await Promise.all([fetch(`${api}/reportes/${id}`, { cache: "no-store" }), fetch(`${api}/reportes/${id}/historial`, { cache: "no-store" })]);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setRep(null); setPuedeGestionar(false); setError({ mensaje: j.error ?? "No se pudo abrir el reporte.", noEncontrado: r.status === 404 }); return; }
      setRep(j.reporte as DetalleReporte); setPuedeGestionar(j.permisos?.gestionar === true); setError(null);
      setPd((j.reporte as DetalleReporte).periodoDesde); setPh((j.reporte as DetalleReporte).periodoHasta);
      setEventos(h.ok ? ((await h.json()).eventos as EventoHistorial[]) : []);
      setMarcadas(new Set());
    } catch { setRep(null); setError({ mensaje: "No se pudo conectar con el servidor.", noEncontrado: false }); } finally { setCargando(false); }
  }, [api, id]);
  // Carga inicial (mismo patrón que el resto de paneles): el estado solo cambia tras la respuesta del servidor.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void cargar(); }, [cargar]);

  /** Envía una modificación con clave de idempotencia y versión; ante cualquier rechazo recarga para mostrar el estado real. */
  const enviar = async (ruta: string, metodo: "POST" | "PATCH", cuerpo: Record<string, unknown>, exito: string) => {
    if (!rep) return false;
    setOcupado(true); setAviso(null);
    try {
      const r = await fetch(`${api}/reportes/${id}${ruta}`, { method: metodo, headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ ...cuerpo, clave: nuevaClave(), versionEsperada: rep.version }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo completar la operación.", rechazos: Array.isArray(j.rechazos) ? j.rechazos : [] }); if (r.status === 409) await cargar(); return false; }
      setAviso({ tipo: "ok", mensaje: exito }); await cargar(); return true;
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); return false; } finally { setOcupado(false); }
  };

  const buscarDisponibles = async () => {
    if (!rep) return;
    setBuscando(true); setAviso(null);
    const q = new URLSearchParams({ clienteId: String(rep.clienteId), fechaDesde: rep.periodoDesde, fechaHasta: rep.periodoHasta, estado: "todos", reporte: "sin_reporte", facturacion: "sin_facturar", q: "", page: "1", pageSize: "100" });
    try {
      const r = await fetch(`${api}/viajes?${q}`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo buscar viajes." }); return; }
      setDisponibles((j.viajes as ViajeRepSem[]).filter((v) => v.seleccionable)); setAAgregar(new Set());
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); } finally { setBuscando(false); }
  };

  if (cargando && !rep) return <p className="text-sm text-[var(--muted)]" role="status">Cargando reporte…</p>;
  if (error || !rep) {
    return (
      <div className="space-y-3">
        <div role="alert" className="max-w-xl rounded-xl border border-amber-700/60 bg-amber-950/20 p-4 text-sm text-amber-300">
          <p className="font-semibold">{error?.noEncontrado ? "Reporte no encontrado" : "No se pudo abrir el reporte"}</p>
          <p className="mt-1">{error?.noEncontrado ? "No existe o no tienes autorización sobre su entidad fiscal." : error?.mensaje}</p>
        </div>
        <a className="text-sm underline" href={`${base}/reportes`}>← Reportes guardados</a>
      </div>
    );
  }

  const vigentes = rep.lineas.filter((l) => l.vigente);
  const retiradas = rep.lineas.filter((l) => !l.vigente);
  // Acciones de escritura SOLO con permiso de gestión (solo lectura ⇒ consulta sin crear, incorporar, retirar ni modificar) Y estado editable.
  const editable = rep.editable && puedeGestionar;
  const alternar = (set: Set<number>, n: number) => { const x = new Set(set); if (x.has(n)) x.delete(n); else x.add(n); return x; };

  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]"><a className="underline" href={`${base}/reportes`}>Reportes guardados</a> / {rep.numero ?? `#${rep.id}`}</p>
        <h1 className="mt-1 text-2xl font-semibold">{rep.numero ?? `Reporte #${rep.id}`} <span className="ml-2 rounded border border-[var(--border)] px-2 py-0.5 align-middle text-xs font-normal">{editable ? "Borrador" : rep.estado}</span></h1>
        <p className="text-sm text-[var(--muted)]">{rep.clienteNombre} · {rep.entidadNombre ?? "Sin entidad"} · {fechaVisible(rep.periodoDesde)} – {fechaVisible(rep.periodoHasta)} · Plantilla {rep.plantilla.nombre} v{rep.plantilla.version} · versión {rep.version}</p>
      </header>

      <div className="grid gap-2 text-xs md:grid-cols-3">
        <p className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3"><span className="text-lg font-semibold">{rep.vigentes}</span> viajes vigentes · el borrador no inventa tarifas: el cálculo es una acción explícita (ver «Economía del reporte»)</p>
        <p className={`rounded-xl border p-3 ${rep.bloqueos > 0 ? SEV.BLOQUEO : "border-[var(--border)] bg-[var(--card)]"}`}><span className="text-lg font-semibold">{rep.bloqueos}</span> bloqueo{rep.bloqueos === 1 ? "" : "s"} detectado{rep.bloqueos === 1 ? "" : "s"} al revalidar con Programación y Facturación</p>
        <p className={`rounded-xl border p-3 ${rep.estado === "APROBADO" ? (aprobacionVerificada ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : SEV.BLOQUEO) : rep.facturable ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : SEV.RESTRICCION}`}>{rep.estado === "APROBADO"
          ? (aprobacionVerificada ? "Reporte APROBADO: la huella y la integridad del contenido aprobado están verificadas." : "PRELIMINAR: el reporte figura como aprobado, pero su huella o integridad NO pudo verificarse. No lo uses para facturar.")
          : rep.facturable
          ? "Sin impedimentos detectados para facturar en el futuro. El reporte sigue siendo PRELIMINAR: la revisión y la aprobación son etapas posteriores."
          : `No facturable todavía: ${[rep.noCerrados > 0 ? `${rep.noCerrados} viaje(s) sin cerrar` : "", rep.sinImporte > 0 ? `${rep.sinImporte} viaje(s) sin importe registrado (sin calcular, sin tarifa, sin km o con moneda no determinada)` : "", rep.bloqueos > 0 ? "bloqueos pendientes" : "", rep.vigentes === 0 ? "no hay viajes vigentes" : ""].filter(Boolean).join("; ")}.`}</p>
      </div>

      {aviso && (
        <div role={aviso.tipo === "error" ? "alert" : "status"} className={`rounded-xl border p-3 text-sm ${aviso.tipo === "ok" ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>
          <p>{aviso.mensaje}</p>
          {aviso.rechazos && aviso.rechazos.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">{aviso.rechazos.map((x, i) => <li key={`${x.planId}-${i}`}>{x.mensaje}</li>)}</ul>}
        </div>
      )}

      <section aria-label="Líneas del reporte" className="space-y-2">
        <h2 className="text-base font-semibold">Viajes del reporte</h2>
        <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)]">
          <table className="min-w-full text-left text-xs">
            <thead><tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              {editable && <th className="px-2 py-2" />}<th className="px-2 py-2">Viaje</th><th className="px-2 py-2">Fecha</th><th className="px-2 py-2">Estado al incorporar</th><th className="px-2 py-2">Placa</th><th className="px-2 py-2">Piloto</th><th className="px-2 py-2">Ruta</th><th className="px-2 py-2">Km</th><th className="px-2 py-2">Monto</th><th className="px-2 py-2">Revalidación</th>
            </tr></thead>
            <tbody>
              {vigentes.map((l: LineaDetalle) => (
                <tr key={l.id} className="border-b border-[var(--border)] align-top last:border-0">
                  {editable && <td className="px-2 py-1.5"><input type="checkbox" aria-label={`Marcar ${l.planCodigo} para retirar`} checked={marcadas.has(l.id)} onChange={() => setMarcadas(alternar(marcadas, l.id))} /></td>}
                  <td className="whitespace-nowrap px-2 py-1.5 font-medium">{l.planCodigo}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{fechaVisible(l.fecha)}</td>
                  <td className="px-2 py-1.5">{l.estadoSnapshot}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{l.placa ?? <span className="text-[var(--muted)]">Sin dato</span>}</td>
                  <td className="px-2 py-1.5">{l.piloto ?? <span className="text-[var(--muted)]">Sin piloto</span>}</td>
                  <td className="px-2 py-1.5">{[l.ruta, l.destino].filter(Boolean).join(" → ") || <span className="text-[var(--muted)]">Sin ruta</span>}</td>
                  <td className="px-2 py-1.5">{l.kmSnapshot ?? <span className="text-[var(--muted)]">—</span>}</td>
                  <td className="px-2 py-1.5">{l.sinTarifar ? <span className="text-[var(--muted)]">Sin tarifar</span> : (l.monto ?? <span className="text-[var(--muted)]">Con monto (oculto)</span>)}</td>
                  <td className="px-2 py-1.5">
                    {l.inconsistencias.length === 0 ? <span className="text-emerald-400">Sin hallazgos</span> : (
                      <ul className="space-y-1">{l.inconsistencias.map((i) => <li key={i.codigo} className={`rounded border px-1.5 py-0.5 text-[11px] ${SEV[i.severidad]}`}>{i.mensaje}</li>)}</ul>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {editable && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await enviar("/lineas/retirar", "POST", { lineaIds: [...marcadas], motivo: motivoRetiro }, "Viajes retirados del borrador.")) setMotivoRetiro(""); }}>
            <label className="min-w-64 flex-1 text-xs text-[var(--muted)]">Motivo del retiro (obligatorio)
              <input className={`${campo} mt-1`} value={motivoRetiro} maxLength={300} onChange={(e) => setMotivoRetiro(e.target.value)} placeholder="Ej. el viaje corresponde a otra semana" />
            </label>
            <button type="submit" disabled={ocupado || marcadas.size === 0 || motivoRetiro.trim().length < 5} className="rounded border border-rose-700/60 px-3 py-1.5 text-xs text-rose-300 disabled:opacity-50">Retirar {marcadas.size || ""} seleccionado{marcadas.size === 1 ? "" : "s"}</button>
          </form>
        )}
        {retiradas.length > 0 && (
          <details className="rounded-xl border border-[var(--border)] p-3 text-xs">
            <summary className="cursor-pointer">{retiradas.length} línea{retiradas.length === 1 ? "" : "s"} retirada{retiradas.length === 1 ? "" : "s"}</summary>
            <ul className="mt-2 space-y-1 text-[var(--muted)]">{retiradas.map((l) => <li key={l.id}><span className="font-medium text-[var(--text)]">{l.planCodigo}</span> — {l.retiradaMotivo} {l.retiradaEn ? `(${fechaVisible(l.retiradaEn.slice(0, 10))})` : ""}</li>)}</ul>
          </details>
        )}
      </section>

      {editable && (
        <section aria-label="Incorporar viajes" className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
          <h2 className="text-base font-semibold">Incorporar viajes</h2>
          <p className="text-xs text-[var(--muted)]">Busca viajes del cliente en el período del reporte que estén libres (sin reporte ni factura). El servidor vuelve a validarlos al incorporar.</p>
          <button type="button" className="rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50" onClick={buscarDisponibles} disabled={buscando}>{buscando ? "Buscando…" : "Buscar viajes disponibles"}</button>
          {disponibles && (disponibles.length === 0 ? <p className="text-xs text-[var(--muted)]">No hay viajes disponibles en este período.</p> : (
            <>
              <ul className="max-h-56 space-y-1 overflow-auto text-xs">
                {disponibles.map((v) => (
                  <li key={v.id}><label className="flex items-center gap-2"><input type="checkbox" checked={aAgregar.has(v.id)} onChange={() => setAAgregar(alternar(aAgregar, v.id))} aria-label={`Agregar ${v.codigo}`} />
                    <span className="font-medium">{v.codigo}</span> <span className="text-[var(--muted)]">{fechaVisible(v.fecha)} · {v.estado}{v.cerrado ? "" : " (no facturable)"}</span></label></li>
                ))}
              </ul>
              <button type="button" disabled={ocupado || aAgregar.size === 0} className="rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                onClick={async () => { if (await enviar("/lineas", "POST", { planIds: [...aAgregar] }, "Viajes incorporados al borrador.")) setDisponibles(null); }}>Incorporar {aAgregar.size || ""} viaje{aAgregar.size === 1 ? "" : "s"}</button>
            </>
          ))}
        </section>
      )}

      {editable && (
        <section aria-label="Editar período" className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
          <h2 className="text-base font-semibold">Período del reporte</h2>
          <form className="mt-2 grid gap-2 md:grid-cols-4" onSubmit={async (e) => { e.preventDefault(); if (await enviar("", "PATCH", { periodoDesde: pd, periodoHasta: ph, motivo: motivoPeriodo }, "Período actualizado.")) setMotivoPeriodo(""); }}>
            <label className="text-xs text-[var(--muted)]">Desde<input type="date" className={`${campo} mt-1`} value={pd} onChange={(e) => setPd(e.target.value)} required /></label>
            <label className="text-xs text-[var(--muted)]">Hasta<input type="date" className={`${campo} mt-1`} value={ph} onChange={(e) => setPh(e.target.value)} required /></label>
            <label className="text-xs text-[var(--muted)] md:col-span-1">Motivo (obligatorio)<input className={`${campo} mt-1`} value={motivoPeriodo} maxLength={300} onChange={(e) => setMotivoPeriodo(e.target.value)} /></label>
            <div className="flex items-end"><button type="submit" disabled={ocupado || motivoPeriodo.trim().length < 5 || (pd === rep.periodoDesde && ph === rep.periodoHasta)} className="rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50">Guardar período</button></div>
          </form>
        </section>
      )}

      <RevisionPanel slug={slug} id={id} onCambio={() => void cargar()} onVerificacion={setAprobacionVerificada} />

      <FacturaPanel slug={slug} id={id} aprobado={aprobacionVerificada} />
      <ConsistenciaPanel slug={slug} id={id} />

      <EconomiaPanel slug={slug} id={id} editable={editable} onCambio={() => void cargar()} />

      <ExportarPanel key={rep.version} slug={slug} id={id} />

      <section aria-label="Historial" className="space-y-2">
        <h2 className="text-base font-semibold">Historial de cambios</h2>
        <ol className="space-y-1.5 text-xs">
          {eventos.map((ev) => (
            <li key={ev.id} className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-2.5">
              <span className="font-medium">{ACCION[ev.accion] ?? ev.accion}</span> · v{ev.version} · {fechaVisible(ev.creadoEn.slice(0, 10))} {ev.creadoEn.slice(11, 16)} · usuario #{ev.usuarioId}
              <span className="block text-[var(--muted)]">{ev.motivo}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
