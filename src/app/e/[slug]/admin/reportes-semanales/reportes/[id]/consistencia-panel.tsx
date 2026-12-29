"use client";

import { useCallback, useEffect, useState } from "react";

type Hallazgo = { codigo: string; severidad: "ERROR" | "ADVERTENCIA"; lineaId: number | null; planId: number | null; facturaId: number | null; detalle: string };

/** Controles de consistencia y duplicidad del reporte (solo lectura): muestra lo que ya debería cuadrar por construcción y no corrige nada. */
export default function ConsistenciaPanel({ slug, id }: { slug: string; id: string }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/consistencia?reporteId=${encodeURIComponent(id)}`;
  const [h, setH] = useState<Hallazgo[] | null>(null);
  const [revisados, setRevisados] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const cargar = useCallback(async () => {
    try {
      const r = await fetch(api, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(r.status === 403 || r.status === 404 ? null : (j.error ?? "No se pudieron ejecutar los controles.")); setH(null); return; }
      setMsg(null); setH(j.hallazgos as Hallazgo[]); setRevisados(Number(j.revisados ?? 0));
    } catch { setMsg("No se pudo conectar con el servidor."); }
  }, [api]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void cargar(); }, [cargar]);
  if (h === null && !msg) return null;
  const errores = (h ?? []).filter((x) => x.severidad === "ERROR").length;
  return (
    <section className="rounded-lg border border-[var(--border)] p-4" aria-label="Controles de consistencia" data-testid="rep-consistencia">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Controles de consistencia</h2>
        <button type="button" onClick={() => void cargar()} className="rounded border border-[var(--border)] px-3 py-1.5 text-xs">Volver a revisar</button>
      </div>
      {msg && <p role="alert" className="mt-2 text-xs text-red-600">{msg}</p>}
      {h && h.length === 0 && <p role="status" className="mt-2 text-xs" data-testid="rep-consistencia-ok">Sin diferencias: {revisados} línea(s) revisadas contra viaje, cliente, entidad, factura e importes.</p>}
      {h && h.length > 0 && (
        <div className="mt-2">
          <p role="status" className="text-xs">{errores} error(es) y {h.length - errores} advertencia(s). Revisa con Facturación/Contabilidad; esta pantalla no modifica datos.</p>
          <ul className="mt-2 space-y-1 text-xs" data-testid="rep-consistencia-lista">
            {h.map((x, i) => <li key={`${x.codigo}-${i}`}><strong>{x.severidad === "ERROR" ? "Error" : "Aviso"}</strong> · {x.detalle}</li>)}
          </ul>
        </div>
      )}
    </section>
  );
}
