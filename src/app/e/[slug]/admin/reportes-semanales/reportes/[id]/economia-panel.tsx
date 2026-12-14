"use client";

import { useCallback, useEffect, useState } from "react";
import type { EconomiaReporte, EventoEconomico, LineaEconomia, TipoCorreccion } from "@/lib/reportes-semanales/economia";
import { fechaVisible } from "@/lib/reportes-semanales/presentacion";

type Permisos = { calcular: boolean; ajustar: boolean };
type Aviso = { tipo: "ok" | "error"; mensaje: string };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";
const boton = "rounded border border-[var(--border)] px-2.5 py-1 text-xs disabled:opacity-50";
const nuevaClave = () => `ui-${crypto.randomUUID()}`;
const ESTADO: Record<string, string> = {
  SIN_CALCULAR: "Sin calcular", TARIFADA: "Tarifada", SIN_TARIFA: "Sin tarifa", SIN_KM: "Sin kilómetros", AMBIGUA: "Tarifa ambigua", MONEDA_NO_DETERMINADA: "Moneda no determinada",
  MONEDA_NO_SOPORTADA: "Moneda no soportada", MONTO_CERO: "Monto en cero", ENTRADA_INVALIDA: "Entrada no válida",
};
const DESFASE: Record<string, string> = { SIN_CALCULAR: "nunca calculada", ENTRADA_CAMBIO: "cambiaron los datos del viaje", CATALOGO_CAMBIO: "cambió el catálogo de tarifas" };
const TIPOS: { v: TipoCorreccion; t: string; pide: "monto" | "km" | "tamano" | "moneda" | null }[] = [
  { v: "AJUSTE_MONTO", t: "Ajustar monto", pide: "monto" }, { v: "CORTESIA", t: "Cortesía (monto cero)", pide: null }, { v: "REVERTIR_AJUSTE", t: "Revertir ajuste", pide: null },
  { v: "CORREGIR_KM", t: "Corregir kilómetros", pide: "km" }, { v: "CORREGIR_TAMANO", t: "Corregir tamaño del vehículo", pide: "tamano" }, { v: "CONFIRMAR_MONEDA", t: "Confirmar moneda (GTQ)", pide: "moneda" },
];

/**
 * Economía del borrador (REP-SEM-06, F4c/F4d). Solo se muestra a quien tiene `ver_reportes` + `ver_tarifas`: sin ese permiso el servidor responde 403 y el panel no aparece (ni un solo monto).
 * Calcular y ajustar exigen además permisos propios; el recálculo NUNCA pisa un ajuste manual. No se asume IVA.
 */
export default function EconomiaPanel({ slug, id, editable, onCambio }: { slug: string; id: string; editable: boolean; onCambio: () => void }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/reportes/${id}`;
  const [eco, setEco] = useState<EconomiaReporte | null>(null);
  const [permisos, setPermisos] = useState<Permisos>({ calcular: false, ajustar: false });
  const [sinAcceso, setSinAcceso] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [sel, setSel] = useState<{ lineaId: number; planCodigo: string } | null>(null);
  const [tipo, setTipo] = useState<TipoCorreccion>("AJUSTE_MONTO"); const [valor, setValor] = useState(""); const [motivo, setMotivo] = useState("");
  const [hist, setHist] = useState<{ lineaId: number; eventos: EventoEconomico[] } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(`${api}/economia`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (r.status === 403 || r.status === 404) { setSinAcceso(true); setEco(null); return; }
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo consultar la economía del reporte." }); return; }
      setSinAcceso(false); setEco(j.economia as EconomiaReporte); setPermisos(j.permisos as Permisos);
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); }
  }, [api]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void cargar(); }, [cargar]);

  const enviar = async (ruta: string, cuerpo: Record<string, unknown>, exito: string) => {
    if (!eco) return false;
    setOcupado(true); setAviso(null);
    try {
      const r = await fetch(`${api}${ruta}`, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ ...cuerpo, clave: nuevaClave(), version: eco.version }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo completar la operación." }); if (r.status === 409) { await cargar(); onCambio(); } return false; }
      setAviso({ tipo: "ok", mensaje: exito }); await cargar(); onCambio(); return true;
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); return false; } finally { setOcupado(false); }
  };
  const verHistorial = async (l: LineaEconomia) => {
    if (hist?.lineaId === l.lineaId) { setHist(null); return; }
    const r = await fetch(`${api}/economia/lineas/${l.lineaId}`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
    if (r.ok) setHist({ lineaId: l.lineaId, eventos: j.eventos as EventoEconomico[] }); else setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo consultar el historial." });
  };

  if (sinAcceso) return <p className="text-xs text-[var(--muted)]" role="note">Los montos de este reporte requieren el permiso de consulta de tarifas; no se muestran con tu acceso actual.</p>;
  if (!eco) return aviso ? <div role="alert" className="rounded-xl border border-rose-700/60 bg-rose-950/20 p-3 text-sm text-rose-300">{aviso.mensaje}</div> : <p className="text-sm text-[var(--muted)]" role="status">Cargando economía…</p>;

  const puedeCalcular = editable && eco.editable && permisos.calcular;
  const puedeAjustar = editable && eco.editable && permisos.ajustar;
  const t = eco.totales;
  const def = TIPOS.find((x) => x.v === tipo)!;
  const enviarCorreccion = async () => {
    if (!sel) return;
    const cuerpo: Record<string, unknown> = { tipo, motivo };
    if (def.pide === "monto" || def.pide === "km" || def.pide === "tamano") cuerpo.valor = valor;
    if (def.pide === "moneda") cuerpo.valor = "GTQ";
    if (await enviar(`/economia/lineas/${sel.lineaId}`, cuerpo, "Corrección registrada con su historial.")) { setSel(null); setValor(""); setMotivo(""); }
  };

  return (
    <section aria-label="Economía del reporte" className="space-y-3">
      <h2 className="text-base font-semibold">Economía del reporte</h2>
      <p className="text-xs text-[var(--muted)]">Montos en GTQ según el catálogo interno de tarifas, por fecha de servicio. <strong>No se asume IVA</strong>. Un ajuste manual no se sobrescribe al recalcular; los viajes sin tarifa quedan sin monto.</p>
      <div className="grid gap-2 text-xs md:grid-cols-4">
        <p className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3"><span className="text-lg font-semibold">{t.final}</span> total final</p>
        <p className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3"><span className="text-lg font-semibold">{t.calculado}</span> total calculado</p>
        <p className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3"><span className="text-lg font-semibold">{t.conMonto}</span> con monto · <span className="font-semibold">{t.sinMonto}</span> sin monto</p>
        <p className={`rounded-xl border p-3 ${t.desfasadas > 0 ? "border-amber-700/60 bg-amber-950/20 text-amber-300" : "border-[var(--border)] bg-[var(--card)]"}`}><span className="text-lg font-semibold">{t.desfasadas}</span> desfasada{t.desfasadas === 1 ? "" : "s"} · {t.ajustadas} ajustada{t.ajustadas === 1 ? "" : "s"} · {t.cortesias} cortesía{t.cortesias === 1 ? "" : "s"}</p>
      </div>
      {aviso && <div role={aviso.tipo === "error" ? "alert" : "status"} className={`rounded-xl border p-3 text-sm ${aviso.tipo === "ok" ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>{aviso.mensaje}</div>}
      {puedeCalcular && <button type="button" disabled={ocupado || eco.lineas.length === 0} className={boton} onClick={() => void enviar("/economia/calcular", {}, "Cálculo guardado. Los ajustes manuales se conservaron.")}>{t.desfasadas > 0 ? `Calcular / recalcular (${t.desfasadas} desfasada${t.desfasadas === 1 ? "" : "s"})` : "Calcular / recalcular"}</button>}
      <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)]">
        <table className="min-w-full text-left text-xs">
          <thead><tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]"><th className="px-2 py-2">Viaje</th><th className="px-2 py-2">Fecha</th><th className="px-2 py-2">Km</th><th className="px-2 py-2">Tamaño</th><th className="px-2 py-2">Estado</th><th className="px-2 py-2">Calculado</th><th className="px-2 py-2">Final</th><th className="px-2 py-2">Vigencia de la información</th><th className="px-2 py-2">Acciones</th></tr></thead>
          <tbody>
            {eco.lineas.map((l) => (
              <tr key={l.lineaId} className="border-b border-[var(--border)] align-top last:border-0">
                <td className="whitespace-nowrap px-2 py-1.5 font-medium">{l.planCodigo}</td><td className="whitespace-nowrap px-2 py-1.5">{fechaVisible(l.fecha)}</td>
                <td className="px-2 py-1.5">{l.km ?? <span className="text-[var(--muted)]">—</span>}</td><td className="px-2 py-1.5">{l.tamano ?? <span className="text-[var(--muted)]">—</span>}</td>
                <td className="px-2 py-1.5">{ESTADO[l.estadoCalculo] ?? l.estadoCalculo}{l.estadoCalculo !== "TARIFADA" && l.resultadoActual.mensaje ? <span className="block text-[var(--muted)]">{l.resultadoActual.mensaje}</span> : null}</td>
                <td className="px-2 py-1.5">{l.montoCalculado ?? <span className="text-[var(--muted)]">—</span>}</td>
                <td className="px-2 py-1.5">{l.montoFinal ?? <span className="text-[var(--muted)]">Sin monto</span>}
                  {l.cortesia ? <span className="ml-1 rounded border border-[var(--border)] px-1">cortesía</span> : l.ajustada ? <span className="ml-1 rounded border border-amber-700/60 px-1 text-amber-300">ajustado{l.diferencia.delta ? ` (${l.diferencia.delta})` : ""}</span> : null}</td>
                <td className="px-2 py-1.5">{l.desfase.desfasada ? <span className="text-amber-300">Desfasada: {l.desfase.motivos.map((m) => DESFASE[m]).join(", ")}{l.resultadoActual.montoCalculado ? ` (hoy daría ${l.resultadoActual.montoCalculado})` : ""}</span> : <span className="text-emerald-400">Al día</span>}</td>
                <td className="space-x-1 whitespace-nowrap px-2 py-1.5">
                  <button type="button" className={boton} onClick={() => void verHistorial(l)}>{hist?.lineaId === l.lineaId ? "Ocultar historial" : "Historial"}</button>
                  {puedeAjustar && <button type="button" className={boton} onClick={() => { setSel({ lineaId: l.lineaId, planCodigo: l.planCodigo }); setTipo("AJUSTE_MONTO"); setValor(""); setMotivo(""); }}>Ajustar…</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sel && puedeAjustar && (
        <form aria-label={`Corrección de ${sel.planCodigo}`} className="grid gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void enviarCorreccion(); }}>
          <label className="text-xs text-[var(--muted)]">Corrección para {sel.planCodigo}<select className={`${campo} mt-1`} value={tipo} onChange={(e) => { setTipo(e.target.value as TipoCorreccion); setValor(""); }}>{TIPOS.map((x) => <option key={x.v} value={x.v}>{x.t}</option>)}</select></label>
          {(def.pide === "monto" || def.pide === "km" || def.pide === "tamano") && <label className="text-xs text-[var(--muted)]">{def.pide === "monto" ? "Nuevo monto (mayor que cero)" : def.pide === "km" ? "Kilómetros (entero)" : "Tamaño (vacío = usar el sugerido)"}<input className={`${campo} mt-1`} value={valor} onChange={(e) => setValor(e.target.value)} inputMode={def.pide === "tamano" ? "text" : "decimal"} /></label>}
          <label className="text-xs text-[var(--muted)]">Motivo (obligatorio)<input className={`${campo} mt-1`} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} required /></label>
          <div className="flex items-end gap-2"><button type="submit" disabled={ocupado || motivo.trim().length < 5} className={boton}>Registrar</button><button type="button" className={boton} onClick={() => setSel(null)}>Cancelar</button></div>
        </form>
      )}
      {hist && (
        <ol aria-label="Historial económico de la línea" className="space-y-1 text-xs">
          {hist.eventos.map((ev) => (
            <li key={`${ev.origen}-${ev.id}`} className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-2">
              <span className="font-medium">{ev.origen === "CALCULO" ? "Cálculo" : "Ajuste"} · {ev.tipo}</span> · {fechaVisible(ev.creadoEn.slice(0, 10))} {ev.creadoEn.slice(11, 16)} · usuario #{ev.usuarioId}
              {ev.motivo ? <span className="block text-[var(--muted)]">{ev.motivo}</span> : null}
              {ev.origen === "AJUSTE" && "valorAnterior" in ev.detalle ? <span className="block">Original {String(ev.detalle.valorAnterior ?? "—")} → nuevo {String(ev.detalle.valorNuevo ?? "—")}</span> : null}
              {ev.origen === "CALCULO" && ev.detalle.montoCalculado ? <span className="block">Monto calculado {String(ev.detalle.montoCalculado)}</span> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
