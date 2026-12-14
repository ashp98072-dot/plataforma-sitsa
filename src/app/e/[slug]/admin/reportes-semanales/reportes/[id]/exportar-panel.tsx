"use client";

import { useCallback, useEffect, useState } from "react";
import type { RegistroExportacion } from "@/lib/reportes-semanales/exportacion";

type Aviso = { tipo: "ok" | "error"; mensaje: string };
const boton = "rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50";

/**
 * Exportación a Excel del reporte (REP-SEM-06, F5). Solo se muestra a quien tiene `ver_reportes` + `exportar_reportes` + `ver_tarifas` sobre la entidad del reporte (el servidor decide;
 * sin permiso no aparece nada). El archivo se genera con los importes REGISTRADOS (sin recalcular). El de uso interno añade la conciliación y exige además `ajustar_montos`.
 */
export default function ExportarPanel({ slug, id }: { slug: string; id: string }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/reportes/${id}`;
  const [lista, setLista] = useState<RegistroExportacion[] | null>(null);
  const [permisos, setPermisos] = useState({ cliente: false, interno: false });
  const [sinAcceso, setSinAcceso] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(`${api}/exportaciones`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (r.status === 403 || r.status === 404) { setSinAcceso(true); setLista(null); return; }
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo consultar el historial de exportaciones." }); return; }
      setSinAcceso(false); setLista(j.exportaciones as RegistroExportacion[]); setPermisos(j.permisos);
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); }
  }, [api]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void cargar(); }, [cargar]);

  const descargar = async (audiencia: "CLIENTE" | "INTERNO") => {
    setOcupado(true); setAviso(null);
    try {
      const r = await fetch(`${api}/exportar`, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ audiencia }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo generar el archivo." }); return; }
      const nombre = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "reporte.xlsx";
      const preliminar = r.headers.get("x-exportacion-preliminar") === "1";
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a"); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setAviso({ tipo: "ok", mensaje: `Archivo generado: ${nombre}.${preliminar ? " Es PRELIMINAR: hay viajes pendientes, información desfasada o el reporte aún no está aprobado." : ""}` });
      await cargar();
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); } finally { setOcupado(false); }
  };

  if (sinAcceso || lista === null) return aviso ? <p role="alert" className="text-xs text-rose-300">{aviso.mensaje}</p> : null;
  return (
    <section aria-label="Exportar a Excel" className="space-y-2">
      <h2 className="text-base font-semibold">Exportar a Excel</h2>
      <p className="text-xs text-[var(--muted)]">Los importes son los registrados en el reporte (no se recalculan con tarifas nuevas). Los viajes pendientes o con moneda no determinada salen sin importe y fuera del total. El IVA no se asume.</p>
      <div className="flex flex-wrap gap-2">
        {permisos.cliente && <button type="button" disabled={ocupado} onClick={() => void descargar("CLIENTE")} className={boton}>Descargar para el cliente (.xlsx)</button>}
        {permisos.interno && <button type="button" disabled={ocupado} onClick={() => void descargar("INTERNO")} className={boton}>Descargar uso interno con conciliación (.xlsx)</button>}
      </div>
      {aviso && <p role={aviso.tipo === "error" ? "alert" : "status"} className={`rounded-xl border p-2 text-xs ${aviso.tipo === "ok" ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>{aviso.mensaje}</p>}
      {lista.length > 0 && (
        <table className="w-full text-xs"><caption className="sr-only">Exportaciones registradas</caption>
          <thead><tr className="text-left text-[var(--muted)]"><th className="py-1">Fecha</th><th>Archivo</th><th>Audiencia</th><th>Versión</th><th>Incluidos / pendientes</th><th>Total</th></tr></thead>
          <tbody>{lista.map((x) => (
            <tr key={x.codigo} className="border-t border-[var(--border)]"><td className="py-1">{x.creadoEn}</td><td>{x.nombreArchivo}{x.preliminar ? " · preliminar" : ""}</td><td>{x.audiencia === "CLIENTE" ? "Cliente" : "Interno"}</td><td>{x.versionReporte}</td><td>{x.incluidas} / {x.pendientes}</td><td>Q {x.total}</td></tr>
          ))}</tbody>
        </table>
      )}
    </section>
  );
}
