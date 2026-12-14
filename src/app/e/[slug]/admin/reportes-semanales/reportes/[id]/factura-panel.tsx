"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Vinculada = { facturaId: number; estadoAdmin: string; numero: string | null; total: string; vigente: boolean; lineas: number; cerradoMotivo: string | null };
type Aviso = { tipo: "ok" | "error"; mensaje: string; detalle?: string[] };
const boton = "rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50";
const primario = "rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50";
const BLOQUEOS: Record<string, string> = {
  IVA_NO_DEFINIDO: "Falta definir el tratamiento de IVA. Defínelo en la plantilla del reporte (o línea por línea) y vuelve a intentar.",
  INTEGRIDAD_NO_VERIFICADA: "La aprobación del reporte no pudo verificarse; no se genera la factura.",
  NO_APROBADO: "Solo un reporte aprobado puede generar un borrador de factura.",
  FACTURACION_PARCIAL: "Algunas líneas ya están facturadas; revisa las facturas vinculadas.",
};

/**
 * F7 (MIL-ACEL-07) — borrador de factura de un reporte APROBADO. Solo genera un BORRADOR: no emite ni certifica. El servidor decide permiso, integridad, IVA y duplicidad; aquí solo se muestran.
 * Reintentar es seguro (idempotente): devuelve la misma factura.
 */
export default function FacturaPanel({ slug, id, aprobado }: { slug: string; id: string; aprobado: boolean }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/reportes/${id}/factura`;
  const [facturas, setFacturas] = useState<Vinculada[] | null>(null);
  const [puedeGenerar, setPuedeGenerar] = useState(false);
  const [sinAcceso, setSinAcceso] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(api, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (r.status === 403 || r.status === 404) { setSinAcceso(true); return; }
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudieron consultar las facturas vinculadas." }); return; }
      setSinAcceso(false); setFacturas(j.facturas as Vinculada[]); setPuedeGenerar(Boolean(j.puedeGenerar));
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); }
  }, [api]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void cargar(); }, [cargar, aprobado]);

  async function generar() {
    setOcupado(true); setAviso(null);
    try {
      const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ condicionPago: "CREDITO" }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setAviso({ tipo: "ok", mensaje: j.reutilizada ? `El reporte ya tenía la factura #${j.facturaId} (Borrador); no se creó otra.` : `Borrador de factura #${j.facturaId} creado con ${j.lineas} línea(s). No está emitido ni certificado.` });
      else setAviso({ tipo: "error", mensaje: BLOQUEOS[j.codigo as string] ?? j.error ?? "No se pudo generar el borrador.", detalle: Array.isArray(j.lineasSinIva) ? (j.lineasSinIva as string[]).map((c) => `Línea sin IVA definido: ${c}`) : undefined });
      await cargar();
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor. Puedes reintentar: la operación es idempotente." }); }
    finally { setOcupado(false); }
  }

  if (sinAcceso) return null;
  const vigentes = (facturas ?? []).filter((f) => f.vigente);
  return (
    <section aria-label="Factura del reporte" data-testid="factura-panel" className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
      <h2 className="text-base font-semibold">Factura del reporte</h2>
      <p className="text-xs text-[var(--muted)]">El importe sale exclusivamente del monto autorizado del reporte aprobado. Aquí solo se crea el <strong>borrador</strong>; emitir y certificar son acciones separadas en Facturación.</p>
      {aviso && <p role={aviso.tipo === "error" ? "alert" : "status"} data-testid="factura-aviso" className={`rounded border p-2 text-xs ${aviso.tipo === "ok" ? "border-emerald-700/50 text-emerald-400" : "border-red-700/50 text-red-400"}`}>{aviso.mensaje}{aviso.detalle?.length ? <ul className="mt-1 list-disc pl-4">{aviso.detalle.map((d) => <li key={d}>{d}</li>)}</ul> : null}</p>}
      {facturas === null ? <p className="text-xs text-[var(--muted)]">Cargando…</p> : facturas.length === 0 ? <p className="text-xs text-[var(--muted)]" data-testid="factura-vacio">Este reporte todavía no tiene factura.</p> : (
        <table className="w-full text-xs" data-testid="factura-tabla"><thead><tr className="text-left text-[var(--muted)]"><th className="py-1">Factura</th><th>Estado</th><th className="text-right">Líneas</th><th className="text-right">Total</th><th className="pl-4">Vínculo</th></tr></thead><tbody>
          {facturas.map((f) => <tr key={`${f.facturaId}-${f.vigente}`} className="border-t border-[var(--border)]"><td className="py-1"><Link className="underline" href={`/e/${slug}/facturacion`}>#{f.facturaId}{f.numero ? ` · ${f.numero}` : ""}</Link></td><td>{f.estadoAdmin}</td><td className="text-right tabular-nums">{f.lineas}</td><td className="text-right tabular-nums">{f.total}</td><td className="pl-4">{f.vigente ? "Vigente" : `Cerrado${f.cerradoMotivo ? ` (${f.cerradoMotivo})` : ""}`}</td></tr>)}
        </tbody></table>
      )}
      {aprobado && puedeGenerar && vigentes.length === 0 && <button type="button" data-testid="factura-generar" className={primario} disabled={ocupado} onClick={() => void generar()}>{ocupado ? "Generando…" : "Generar borrador de factura"}</button>}
      {aprobado && !puedeGenerar && vigentes.length === 0 && <p className="text-xs text-[var(--muted)]">No tienes permiso para generar la factura de este reporte.</p>}
      {!aprobado && vigentes.length === 0 && <p className="text-xs text-[var(--muted)]">Disponible cuando el reporte esté aprobado y su integridad verificada.</p>}
      <button type="button" className={boton} onClick={() => void cargar()}>Actualizar</button>
    </section>
  );
}
