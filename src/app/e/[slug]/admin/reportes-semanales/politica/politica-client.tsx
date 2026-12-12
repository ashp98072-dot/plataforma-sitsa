"use client";

import { useCallback, useEffect, useState } from "react";
import type { PoliticaAprobacion } from "@/lib/reportes-semanales/aprobacion-huella";

type Historial = { version: number; antes: Record<string, unknown> | null; despues: Record<string, unknown>; motivo: string; usuarioId: number; creadoEn: string };
type Aviso = { tipo: "ok" | "error"; mensaje: string };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";

export default function PoliticaClient({ slug }: { slug: string }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/politica`;
  const [pol, setPol] = useState<PoliticaAprobacion | null>(null);
  const [historial, setHistorial] = useState<Historial[]>([]);
  const [puede, setPuede] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [segregar, setSegregar] = useState(true);
  const [ajustes, setAjustes] = useState(true);
  const [ratificar, setRatificar] = useState(false);
  const [motivo, setMotivo] = useState("");

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(api, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(j.error ?? "No se pudo consultar la política."); return; }
      const p = j.politica as PoliticaAprobacion; setPol(p); setHistorial(j.historial as Historial[]); setPuede(j.puedeConfigurar === true); setSegregar(p.segregarPreparadorAprobador); setAjustes(p.ajustesAutorizacionIndependiente); setRatificar(false); setError(null);
    } catch { setError("No se pudo conectar con el servidor."); }
  }, [api]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void cargar(); }, [cargar]);

  const guardar = async () => {
    if (!pol) return; setOcupado(true); setAviso(null);
    try {
      const r = await fetch(api, { method: "PUT", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ segregarPreparadorAprobador: segregar, ajustesAutorizacionIndependiente: ajustes, ratificar, motivo, versionEsperada: pol.version }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo guardar la política." }); if (r.status === 409) await cargar(); return; }
      setAviso({ tipo: "ok", mensaje: ratificar ? "Política guardada y ratificada." : "Política guardada. Queda pendiente de ratificación administrativa." }); setMotivo(""); await cargar();
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); } finally { setOcupado(false); }
  };

  if (error) return <p role="alert" className="p-4 text-sm text-rose-300">{error}</p>;
  if (!pol) return <p className="p-4 text-sm text-[var(--muted)]">Cargando…</p>;
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <h1 className="text-2xl font-semibold">Política de aprobación de reportes semanales</h1>
      <p data-testid="politica-estado" className={`rounded-xl border p-3 text-sm ${pol.ratificada ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : "border-amber-700/60 bg-amber-950/20 text-amber-300"}`}>
        {pol.ratificada ? "Política ratificada por Administración." : pol.porDefecto ? "Rige la PROPUESTA administrativa por defecto. Está PENDIENTE DE RATIFICACIÓN ADMINISTRATIVA antes de producción." : "Política configurada, PENDIENTE DE RATIFICACIÓN ADMINISTRATIVA antes de producción."} Versión {pol.version}.
      </p>
      <form className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4" onSubmit={(e) => { e.preventDefault(); void guardar(); }}>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={!puede} checked={segregar} onChange={(e) => setSegregar(e.target.checked)} className="mt-1" />
          <span><span className="font-medium">Quien prepara o modifica los importes no aprueba su propio reporte.</span><span className="block text-xs text-[var(--muted)]">Aplica a quien creó el reporte, modificó sus viajes o período, calculó o ajustó importes, o lo envió a revisión.</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={!puede} checked={ajustes} onChange={(e) => setAjustes(e.target.checked)} className="mt-1" />
          <span><span className="font-medium">Los ajustes y cortesías exigen autorización independiente.</span><span className="block text-xs text-[var(--muted)]">Otra persona con permiso expreso debe autorizar cada ajuste antes de aprobar; no puede ser quien lo registró.</span></span></label>
        {puede && <>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={ratificar} onChange={(e) => setRatificar(e.target.checked)} className="mt-1" /><span>Ratifico esta política como decisión administrativa.</span></label>
          <label className="block text-xs text-[var(--muted)]">Motivo (obligatorio)<input className={`${campo} mt-1`} value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} /></label>
          <button type="submit" disabled={ocupado || motivo.trim().length < 5} className="rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">Guardar política</button>
        </>}
        {!puede && <p className="text-xs text-[var(--muted)]">Solo quien tiene el permiso expreso de configurar la política puede cambiarla.</p>}
        {aviso && <p role={aviso.tipo === "error" ? "alert" : "status"} className={`rounded-xl border p-2 text-xs ${aviso.tipo === "ok" ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>{aviso.mensaje}</p>}
      </form>
      {historial.length > 0 && (
        <section aria-label="Historial de la política" className="space-y-1.5 text-xs"><h2 className="text-base font-semibold">Historial</h2>
          <ol>{historial.map((h) => <li key={h.version} className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-2.5">v{h.version} · {h.creadoEn} · usuario #{h.usuarioId} — segregación {String(h.despues.segregarPreparadorAprobador)}, ajustes {String(h.despues.ajustesAutorizacionIndependiente)}, ratificada {String(h.despues.ratificada)}<span className="block text-[var(--muted)]">{h.motivo}</span></li>)}</ol></section>
      )}
    </div>
  );
}
