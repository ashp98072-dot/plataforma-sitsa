"use client";
import { useEffect, useState } from "react";

type Est = { id: number; codigo: string; nombre: string; estado: string };
const base = (slug: string) => `/api/empresas/${encodeURIComponent(slug)}/contabilidad/operaciones/establecimientos`;

/**
 * MIL-ACEL-CIERRE-02 (A02, SOLO laboratorio): selección del establecimiento emisor en la factura REAL.
 * Se oculta por completo si la base no es de laboratorio o si el usuario no tiene acceso fiscal B1 (el servidor decide; aquí no hay reglas).
 * Solo la factura en Borrador puede elegir; después de emitida la asociación queda congelada y solo se consulta.
 */
export function EstablecimientoFacturaLab({ slug, facturaId, entidadId, borrador }: { slug: string; facturaId: number; entidadId: number | null; borrador: boolean }) {
  const [ests, setEsts] = useState<Est[] | null>(null);
  const [actual, setActual] = useState<Est | null>(null);
  const [sel, setSel] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!entidadId) return;
    const ac = new AbortController(), q = `entidad=${entidadId}`;
    const leer = async (u: string) => { for (let i = 0; ; i++) { const r = await fetch(u, { cache: "no-store", signal: ac.signal }); if (r.status === 409 && i < 5) { await new Promise(res => setTimeout(res, 300 * (i + 1))); continue; } return { ok: r.ok, d: await r.json().catch(() => ({})) }; } };   // 409 transitorio por lecturas simultáneas: reintento acotado
    // En serie (no en paralelo): cada lectura abre su propia transacción con la autorización B1 y las dos simultáneas pueden chocar entre sí.
    (async () => {
      const l = await leer(`${base(slug)}?${q}`), f = await leer(`${base(slug)}/factura?${q}&facturaId=${facturaId}`);
      if (ac.signal.aborted) return;
      if (!l.ok || !f.ok) { setVisible(false); return; }
      setEsts((l.d.establecimientos ?? []) as Est[]);
      const a = (f.d.establecimiento ?? null) as Est | null;
      setActual(a); setSel(a ? String(a.id) : "");
    })().catch(() => { if (!ac.signal.aborted) setVisible(false); });
    return () => ac.abort();
  }, [slug, facturaId, entidadId]);
  if (!visible || !entidadId || ests === null) return null;
  const activos = ests.filter(e => e.estado === "ACTIVO");
  async function guardar() {
    setError(""); setMsg("");
    const r = await fetch(`${base(slug)}/factura?entidad=${entidadId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ facturaId, establecimientoId: Number(sel) }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(String(d.error ?? "No se pudo asociar el establecimiento.")); return; }
    setActual(ests?.find(e => e.id === Number(sel)) ?? null); setMsg("Establecimiento asociado a la factura.");
  }
  return (
    <div className="space-y-1 text-xs" data-testid="est-factura">
      <p className="font-medium">Establecimiento emisor (laboratorio)</p>
      {borrador ? <div className="flex flex-wrap items-center gap-2">
        <label>Establecimiento de la factura <select aria-label="Establecimiento de la factura" data-testid="est-factura-sel" value={sel} onChange={e => setSel(e.target.value)} className="rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1">
          <option value="">Seleccionar establecimiento</option>{activos.map(e => <option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}
        </select></label>
        <button type="button" data-testid="est-factura-guardar" disabled={!sel} className="rounded border border-[var(--border)] px-2 py-1 disabled:opacity-50" onClick={() => void guardar()}>Asociar establecimiento</button>
      </div> : null}
      <p data-testid="est-factura-actual">{actual ? `Asociado: ${actual.codigo} — ${actual.nombre}${borrador ? "" : " (congelado tras la emisión)"}` : "Sin establecimiento asociado."}</p>
      {msg ? <p role="status">{msg}</p> : null}
      {error ? <p role="alert" className="text-rose-500">{error}</p> : null}
    </div>
  );
}
