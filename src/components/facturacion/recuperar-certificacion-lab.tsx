"use client";
import { useEffect, useState } from "react";

const RECUPERABLES = ["PENDIENTE_CERTIFICACION", "CERTIFICADA_SIN_ASIENTO"];

/**
 * MIL-ACEL-CIERRE-02 (SOLO laboratorio, certificador SIMULADO): opción «Recuperar certificación» en la factura emitida sin certificar o sin asiento.
 * Se oculta si el servidor no tiene el servicio simulado registrado (producción) o si la factura no es recuperable. Las reglas viven en el servidor.
 */
export function RecuperarCertificacionLab({ slug, facturaId, onCambio }: { slug: string; facturaId: number; onCambio: () => void }) {
  const url = `/api/empresas/${encodeURIComponent(slug)}/facturacion/facturas/${facturaId}/recuperar-certificacion`;
  const [clase, setClase] = useState<string | null>(null);
  const [msg, setMsg] = useState(""), [error, setError] = useState(""), [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    fetch(url, { cache: "no-store", signal: ac.signal }).then(async r => ({ ok: r.ok, d: await r.json().catch(() => ({})) })).then(({ ok, d }) => { if (!ac.signal.aborted) setClase(ok && d.disponible ? String(d.clase ?? "") : null); }).catch(() => { if (!ac.signal.aborted) setClase(null); });
    return () => ac.abort();
  }, [url]);
  if (!clase || !RECUPERABLES.includes(clase)) return null;
  async function recuperar() {
    setOcupado(true); setError(""); setMsg("");
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const d = await r.json().catch(() => ({}));
      if (r.status === 202) { setMsg("Certificación pendiente de confirmación: se consultará antes de reenviar."); return; }
      if (!r.ok) { setError(String(d.mensaje ?? d.error ?? "No se pudo recuperar la certificación.")); return; }
      setMsg("Certificación recuperada y factura contabilizada (certificador simulado)."); setClase(null); onCambio();
    } finally { setOcupado(false); }
  }
  return (
    <div className="space-y-1 text-xs" data-testid="recuperar-cert">
      <p className="font-medium">Recuperación de certificación (laboratorio, certificador simulado)</p>
      <p>Estado contable: {clase === "PENDIENTE_CERTIFICACION" ? "emitida sin certificar" : "certificada sin asiento"}.</p>
      <button type="button" data-testid="recuperar-cert-btn" disabled={ocupado} className="rounded border border-[var(--border)] px-2 py-1 disabled:opacity-50" onClick={() => void recuperar()}>{ocupado ? "Recuperando…" : "Recuperar certificación"}</button>
      {msg ? <p role="status">{msg}</p> : null}
      {error ? <p role="alert" className="text-rose-500">{error}</p> : null}
    </div>
  );
}
