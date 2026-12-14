"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ViajeRepSem } from "@/lib/reportes-semanales/viajes-consulta";
import { fechaVisible } from "@/lib/reportes-semanales/presentacion";

type Rechazo = { planId: number; codigo: string; mensaje: string };
type Contexto = { plantilla: { id: number; codigo: string; version: number; nombre: string } | null; entidades: { id: number; nombre: string }[] };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";

/** REP-SEM-05 (F3) — crea un BORRADOR persistente con los viajes seleccionados. El servidor revalida todo; aquí solo se guía a la persona. */
export default function CrearBorrador({ slug, cliente, viajes, desde, hasta, onCerrar }: {
  slug: string; cliente: { id: number; nombre: string }; viajes: ViajeRepSem[]; desde: string; hasta: string; onCerrar: () => void;
}) {
  const router = useRouter();
  const [ctx, setCtx] = useState<Contexto | null>(null);
  const [errorCtx, setErrorCtx] = useState("");
  const [entidadId, setEntidadId] = useState("");
  const [pd, setPd] = useState(desde);
  const [ph, setPh] = useState(hasta);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<{ mensaje: string; rechazos: Rechazo[] } | null>(null);
  // Una clave por apertura del diálogo: un reintento tras un corte de red NO duplica el reporte.
  const clave = useRef(`ui-${crypto.randomUUID()}`);
  const noCerrados = viajes.filter((v) => !v.cerrado).length;
  const fueraDeRango = useMemo(() => viajes.filter((v) => v.fecha < pd || v.fecha > ph), [viajes, pd, ph]);
  const codigos = useMemo(() => new Map(viajes.map((v) => [v.id, v.codigo])), [viajes]);

  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/contexto?clienteId=${cliente.id}`, { cache: "no-store", signal: ctl.signal })
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? "No se pudo preparar el reporte."); return j as { contexto: Contexto }; })
      .then((j) => { setCtx(j.contexto); if (j.contexto.entidades.length === 1) setEntidadId(String(j.contexto.entidades[0].id)); })
      .catch((e) => { if (e?.name !== "AbortError") setErrorCtx(e instanceof Error ? e.message : "No se pudo preparar el reporte."); });
    return () => ctl.abort();
  }, [slug, cliente.id]);

  const puede = !!ctx?.plantilla && ctx.entidades.length > 0 && entidadId !== "" && pd !== "" && ph !== "" && fueraDeRango.length === 0 && !enviando;

  const crear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puede) return;
    setEnviando(true); setError(null);
    try {
      const r = await fetch(`/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/reportes`, {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ clienteId: cliente.id, entidadId: Number(entidadId), periodoDesde: pd, periodoHasta: ph, planIds: viajes.map((v) => v.id), clave: clave.current }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError({ mensaje: j.error ?? "No se pudo crear el borrador.", rechazos: Array.isArray(j.rechazos) ? j.rechazos : [] }); return; }
      router.push(`/e/${slug}/admin/reportes-semanales/reportes/${j.reporte.reporteId}`);
    } catch {
      setError({ mensaje: "No se pudo conectar con el servidor. Puedes reintentar: no se duplicará el reporte.", rechazos: [] });
    } finally { setEnviando(false); }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="rs-crear-titulo" className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4">
      <form onSubmit={crear} className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 text-sm">
        <h2 id="rs-crear-titulo" className="text-lg font-semibold">Crear borrador de reporte</h2>
        <p className="text-xs text-[var(--muted)]">{cliente.nombre} · {viajes.length} viaje{viajes.length === 1 ? "" : "s"}. Se guarda como BORRADOR; no modifica los viajes ni emite facturas.</p>
        {errorCtx && <p role="alert" className="rounded border border-rose-700/60 bg-rose-950/20 p-2 text-xs text-rose-300">{errorCtx}</p>}
        {ctx && !ctx.plantilla && <p role="alert" className="rounded border border-amber-700/60 bg-amber-950/20 p-2 text-xs text-amber-300">Este cliente no tiene una plantilla de reporte vigente. Pide que la configuren antes de crear reportes.</p>}
        {ctx?.plantilla && ctx.entidades.length === 0 && <p role="alert" className="rounded border border-amber-700/60 bg-amber-950/20 p-2 text-xs text-amber-300">No tienes autorización fiscal sobre ninguna entidad admitida por la plantilla de este cliente.</p>}
        {ctx?.plantilla && <p className="text-xs text-[var(--muted)]">Plantilla: {ctx.plantilla.nombre} (v{ctx.plantilla.version})</p>}
        <label className="block text-xs text-[var(--muted)]">Entidad fiscal
          <select className={`${campo} mt-1`} value={entidadId} onChange={(e) => setEntidadId(e.target.value)} required disabled={!ctx || ctx.entidades.length === 0}>
            <option value="">Selecciona…</option>
            {ctx?.entidades.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs text-[var(--muted)]">Período desde<input type="date" className={`${campo} mt-1`} value={pd} onChange={(e) => setPd(e.target.value)} required /></label>
          <label className="block text-xs text-[var(--muted)]">Período hasta<input type="date" className={`${campo} mt-1`} value={ph} onChange={(e) => setPh(e.target.value)} required /></label>
        </div>
        {fueraDeRango.length > 0 && <p role="alert" className="text-xs text-amber-400">{fueraDeRango.length} viaje(s) seleccionado(s) quedan fuera del período ({fueraDeRango.slice(0, 3).map((v) => `${v.codigo} ${fechaVisible(v.fecha)}`).join(", ")}{fueraDeRango.length > 3 ? "…" : ""}). Ajusta el período.</p>}
        {noCerrados > 0 && <p className="text-xs text-amber-400">{noCerrados} viaje(s) no están cerrados: pueden estar en el borrador, pero no serán facturables hasta cerrarse.</p>}
        {error && (
          <div role="alert" className="rounded border border-rose-700/60 bg-rose-950/20 p-2 text-xs text-rose-300">
            <p className="font-medium">{error.mensaje}</p>
            {error.rechazos.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4">{error.rechazos.map((x, i) => <li key={`${x.planId}-${i}`}><span className="font-medium">{codigos.get(x.planId) ?? `#${x.planId}`}</span>: {x.mensaje}</li>)}</ul>}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="rounded border border-[var(--border)] px-3 py-1.5 text-xs" onClick={onCerrar} disabled={enviando}>Cancelar</button>
          <button type="submit" disabled={!puede} className="rounded bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50">{enviando ? "Guardando…" : "Crear borrador"}</button>
        </div>
      </form>
    </div>
  );
}
