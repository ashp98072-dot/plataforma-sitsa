"use client";

import { useMemo, useState } from "react";
import { CLASE_SEVERIDAD, ETIQUETA_SEVERIDAD, calcularAlertas, evaluarFrescura, textoDiagnostico, type Severidad } from "@/lib/tms/pricesmart-alertas";
import type { PriceSmartBandejaUi } from "@/lib/tms/pricesmart-bandeja-ui";

const SEVERIDADES: Severidad[] = ["CRITICA", "ALTA", "MEDIA", "BAJA"];

/** CIERRE-04 — panel de monitoreo: resumen por severidad + alertas ordenadas. Solo lectura; usa los datos que la bandeja ya cargó (sin consultas nuevas). Oculto fuera del laboratorio/sandbox. */
export function PriceSmartAlertasPanel({ bandeja, ahora, ultimaOkMs = null, falloRefresco = false }: { bandeja: PriceSmartBandejaUi; ahora: number; ultimaOkMs?: number | null; falloRefresco?: boolean }) {
  const resumen = useMemo(() => calcularAlertas(bandeja, ahora), [bandeja, ahora]);
  const [copiado, setCopiado] = useState(false);
  if (!bandeja.enabled) return null;
  const frescura = evaluarFrescura(ultimaOkMs, falloRefresco, ahora);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(textoDiagnostico(resumen, new Date(ahora).toISOString())); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { setCopiado(false); }
  };
  return (
    <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3" data-testid="pricesmart-alertas">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">Monitoreo PriceSmart</p>
        {resumen.total === 0 ? (
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-500">Sin alertas</span>
        ) : (
          SEVERIDADES.filter((s) => resumen.porSeveridad[s] > 0).map((s) => (
            <span key={s} className={`rounded-full px-2 py-0.5 text-xs font-medium ${CLASE_SEVERIDAD[s]}`}>{ETIQUETA_SEVERIDAD[s]}: {resumen.porSeveridad[s]}</span>
          ))
        )}
        {resumen.reconocidas > 0 ? <span className="text-xs text-[var(--muted)]">{resumen.reconocidas} reconocida(s)</span> : null}
        <button type="button" className="ml-auto rounded border border-[var(--border)] px-2 py-0.5 text-xs underline" onClick={() => void copiar()}>
          {copiado ? "Copiado" : "Copiar diagnóstico"}
        </button>
      </div>
      <p className="text-xs text-[var(--muted)]" data-testid="pricesmart-ultima-actualizacion">
        Última actualización: {frescura.ultimaActualizacionMs == null ? "sin datos" : new Date(frescura.ultimaActualizacionMs).toLocaleTimeString("es-GT")}
      </p>
      {frescura.desactualizado ? (
        <p role="alert" className="rounded bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-500" data-testid="pricesmart-desactualizado">
          Datos desactualizados: {frescura.motivo === "FALLO_REFRESCO" ? "falló el último refresco; se muestra la última información recibida." : "la información tiene más de 3 minutos."} Las alertas podrían no reflejar el estado actual.
        </p>
      ) : null}
      {resumen.alertas.length ? (
        <ul className="space-y-1 text-xs">
          {resumen.alertas.map((a) => (
            <li key={a.clave} className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 font-medium ${CLASE_SEVERIDAD[a.severidad]}`}>{ETIQUETA_SEVERIDAD[a.severidad]}</span>
              <span className="font-mono">{a.referencia}</span>
              <span className="text-[var(--muted)]">{a.mensaje}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
