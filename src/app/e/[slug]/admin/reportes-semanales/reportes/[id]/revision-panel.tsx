"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { EstadoRevision } from "@/lib/reportes-semanales/aprobacion";

type Permisos = { enviar: boolean; devolver: boolean; aprobar: boolean; anularBorrador: boolean; anularRevision: boolean; anularAprobado: boolean; autorizarAjustes: boolean; crearReemplazo: boolean; verImportes: boolean };
type Aviso = { tipo: "ok" | "error"; mensaje: string; impedimentos?: { codigo: string; mensaje: string; planCodigo?: string }[] };
const boton = "rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50";
const primario = "rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50";
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";
const ESTADO: Record<string, string> = { BORRADOR: "Borrador", EN_REVISION: "En revisión", APROBADO: "Aprobado", ANULADO: "Anulado" };
const COLOR: Record<string, string> = { BORRADOR: "border-[var(--border)] text-[var(--muted)]", EN_REVISION: "border-amber-700/60 bg-amber-950/20 text-amber-300", APROBADO: "border-emerald-700/50 bg-emerald-950/20 text-emerald-400", ANULADO: "border-rose-700/60 bg-rose-950/20 text-rose-300" };
const OPERACION: Record<string, string> = { ENVIAR: "Enviado a revisión", DEVOLVER: "Devuelto a borrador", APROBAR: "Aprobado", ANULAR: "Anulado" };
const ROL: Record<string, string> = { CREO_REPORTE: "creaste el reporte", MODIFICO_VIAJES: "modificaste sus viajes o período", CALCULO: "calculaste sus importes", AJUSTO_IMPORTES: "ajustaste importes", ENVIO_A_REVISION: "lo enviaste a revisión" };
const TIPO_AJUSTE: Record<string, string> = { AJUSTE_MONTO: "Ajuste de monto", CORTESIA: "Cortesía", REVERTIR_AJUSTE: "Ajuste revertido", CONFIRMAR_MONEDA: "Moneda confirmada", CORREGIR_KM: "Km corregidos", CORREGIR_TAMANO: "Tamaño corregido" };
const nuevaClave = () => `ui-${crypto.randomUUID()}`;
const corta = (h: string | null) => (h ? `${h.slice(0, 12)}…` : "—");

/**
 * Revisión y aprobación (REP-SEM-08, F6). Todo lo que se muestra o se habilita lo decide el SERVIDOR sobre la entidad fiscal de ESTE reporte; los botones solo son indicadores: el servidor
 * vuelve a exigir permiso, autorización fiscal, versión, estado, impedimentos, segregación y huella en cada operación. Un reporte aprobado es inmutable: se corrige anulando y creando un reemplazo.
 */
export default function RevisionPanel({ slug, id, onCambio, onVerificacion }: { slug: string; id: string; onCambio: () => void; /** REP-SEM-09: informa si el reporte está APROBADO con huella e integridad verificadas (única condición para dejar de mostrarlo como PRELIMINAR). */ onVerificacion?: (verificada: boolean) => void }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/reportes/${id}`;
  const base = `/e/${slug}/admin/reportes-semanales`;
  const router = useRouter();
  const [rev, setRev] = useState<EstadoRevision | null>(null);
  const [permisos, setPermisos] = useState<Permisos | null>(null);
  const [sinAcceso, setSinAcceso] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [motivoAjuste, setMotivoAjuste] = useState("");
  const [marcados, setMarcados] = useState<Set<number>>(new Set());

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(`${api}/revision`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (r.status === 403 || r.status === 404) { setSinAcceso(true); setRev(null); onVerificacion?.(false); return; }
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo consultar la revisión." }); return; }
      setSinAcceso(false); setRev(j.revision as EstadoRevision); setPermisos(j.permisos as Permisos);
      const rv = j.revision as EstadoRevision; onVerificacion?.(rv.estado === "APROBADO" && rv.aprobacion?.integridad === "COINCIDE");
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); onVerificacion?.(false); }
  }, [api, onVerificacion]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void cargar(); }, [cargar]);

  const llamar = async (url: string, cuerpo: unknown, ok: string, metodo = "POST"): Promise<boolean> => {
    setOcupado(true); setAviso(null);
    try {
      const r = await fetch(url, { method: metodo, headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify(cuerpo) }); const j = await r.json().catch(() => ({}));
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo completar la operación.", impedimentos: j.impedimentos }); if (r.status === 409 || r.status === 422) await cargar(); return false; }
      setAviso({ tipo: "ok", mensaje: ok }); setMotivo(""); setMotivoAjuste(""); setMarcados(new Set()); await cargar(); onCambio(); return true;
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); return false; } finally { setOcupado(false); }
  };
  const operar = (operacion: string, ok: string, conMotivo = false) => llamar(`${api}/revision`, { operacion, clave: nuevaClave(), versionEsperada: rev!.version, ...(conMotivo ? { motivo } : {}) }, ok);

  if (sinAcceso || !rev || !permisos) return aviso ? <p role="alert" className="text-xs text-rose-300">{aviso.mensaje}</p> : null;
  const e = rev.estado; const motivoOk = motivo.trim().length >= 5;
  const puedeAnular = (e === "BORRADOR" && permisos.anularBorrador) || (e === "EN_REVISION" && permisos.anularRevision) || (e === "APROBADO" && permisos.anularAprobado);
  const pendientes = rev.ajustes.filter((x) => x.autorizadoPor === null);
  return (
    <section aria-label="Revisión y aprobación" className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">Revisión y aprobación</h2>
        <span data-testid="estado-revision" className={`rounded-full border px-2 py-0.5 text-xs font-medium ${COLOR[e] ?? ""}`}>{ESTADO[e] ?? e}</span>
        <span className="text-xs text-[var(--muted)]">versión {rev.version}</span>
        {rev.reemplazaA && <a className="text-xs underline" href={`${base}/reportes/${rev.reemplazaA}`}>Reemplaza al reporte #{rev.reemplazaA}</a>}
        {rev.reemplazadoPor && <a className="text-xs underline" href={`${base}/reportes/${rev.reemplazadoPor}`}>Reemplazado por el reporte #{rev.reemplazadoPor}</a>}
      </div>

      <p data-testid="politica-estado" className={`rounded-lg border p-2 text-xs ${rev.politica.ratificada ? "border-emerald-700/50 text-emerald-400" : "border-amber-700/60 bg-amber-950/20 text-amber-300"}`}>
        Política de segregación de funciones: {rev.politica.segregarPreparadorAprobador ? "quien prepara o modifica el reporte no lo aprueba" : "sin segregación entre preparador y aprobador"}; {rev.politica.ajustesAutorizacionIndependiente ? "los ajustes y cortesías exigen autorización independiente" : "los ajustes no exigen autorización independiente"}.
        {rev.politica.ratificada ? " Ratificada por Administración." : rev.politica.porDefecto ? " PROPUESTA vigente por defecto, pendiente de ratificación administrativa." : " Configurada, pendiente de ratificación administrativa."}{" "}
        <a className="underline" href={`${base}/politica`}>Ver política</a>
      </p>

      {(e === "BORRADOR" || e === "EN_REVISION") && (
        rev.impedimentos.length === 0
          ? <p data-testid="sin-impedimentos" className="rounded-lg border border-emerald-700/50 bg-emerald-950/20 p-2 text-xs text-emerald-400">{e === "BORRADOR" ? "Sin impedimentos detectados para enviar a revisión." : "Sin impedimentos detectados para aprobar."} La verificación se repite en el servidor al ejecutar la operación.</p>
          : <div data-testid="impedimentos" className="rounded-lg border border-rose-700/60 bg-rose-950/20 p-2 text-xs text-rose-300"><p className="font-medium">Impedimentos ({rev.impedimentos.length})</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">{rev.impedimentos.map((i, k) => <li key={k}><span className="font-mono">{i.codigo}</span>{i.planCodigo ? ` · ${i.planCodigo}` : ""} — {i.mensaje}</li>)}</ul></div>
      )}
      {e === "EN_REVISION" && rev.segregacion.bloqueado && <p data-testid="segregacion-bloqueo" className="rounded-lg border border-amber-700/60 bg-amber-950/20 p-2 text-xs text-amber-300">No puedes aprobar este reporte porque {rev.segregacion.roles.map((r) => ROL[r] ?? r).join(", ")}. Lo aprueba otra persona.</p>}

      {e === "APROBADO" && rev.aprobacion && (
        <div data-testid="aprobacion" className="rounded-lg border border-emerald-700/50 bg-emerald-950/10 p-2 text-xs">
          <p><span className="font-medium">Importe aprobado congelado:</span> {rev.aprobacion.total ?? "(sin permiso para ver importes)"} · aprobado por usuario #{rev.aprobacion.aprobadoPor} · {rev.aprobacion.aprobadoEn}</p>
          <p className="text-[var(--muted)]">Huella <span className="font-mono">{corta(rev.aprobacion.huella)}</span> {rev.aprobacion.integridad === "COINCIDE" ? "— el contenido, la atribución fiscal y la configuración económica actuales COINCIDEN con lo aprobado." : <span className="text-rose-300">— ¡el contenido actual DIFIERE de lo aprobado! No factures: anula y crea un reemplazo.</span>}</p>
          <p className="text-[var(--muted)]">El importe aprobado es el del servicio: no equivale necesariamente a la base imponible ni al total con IVA (el IVA no se asume).</p>
        </div>
      )}
      {e === "EN_REVISION" && rev.ultimoEnvio && <p className="text-xs text-[var(--muted)]">Enviado por usuario #{rev.ultimoEnvio.usuarioId} el {rev.ultimoEnvio.creadoEn} · huella <span className="font-mono">{corta(rev.ultimoEnvio.huella)}</span>{rev.ultimoEnvio.total ? ` · total ${rev.ultimoEnvio.total}` : ""}</p>}

      {rev.ajustes.length > 0 && (e === "EN_REVISION" || e === "BORRADOR") && (
        <div className="space-y-1 text-xs"><p className="font-medium">Ajustes y cortesías</p>
          <table className="w-full"><caption className="sr-only">Ajustes y cortesías del reporte</caption>
            <thead><tr className="text-left text-[var(--muted)]">{e === "EN_REVISION" && permisos.autorizarAjustes && <th className="w-6"></th>}<th>Línea</th><th>Tipo</th><th>Registrado por</th><th>Autorización independiente</th></tr></thead>
            <tbody>{rev.ajustes.map((a) => (
              <tr key={a.id} className="border-t border-[var(--border)]">
                {e === "EN_REVISION" && permisos.autorizarAjustes && <td>{a.autorizadoPor === null && <input type="checkbox" aria-label={`Autorizar ajuste ${a.id}`} checked={marcados.has(a.id)} onChange={() => setMarcados((s) => { const n = new Set(s); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })} />}</td>}
                <td>{a.planCodigo}</td><td>{TIPO_AJUSTE[a.tipo] ?? a.tipo}</td><td>usuario #{a.autorId}</td><td>{a.autorizadoPor === null ? <span className="text-amber-300">Pendiente</span> : `usuario #${a.autorizadoPor}`}</td>
              </tr>))}</tbody></table>
          {e === "EN_REVISION" && permisos.autorizarAjustes && pendientes.length > 0 && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={async (ev) => { ev.preventDefault(); await llamar(`${api}/ajustes-autorizacion`, { historialIds: [...marcados], motivo: motivoAjuste }, "Ajustes autorizados."); }}>
              <label className="flex-1 text-[var(--muted)]">Motivo de la autorización<input className={`${campo} mt-1`} value={motivoAjuste} maxLength={300} onChange={(x) => setMotivoAjuste(x.target.value)} /></label>
              <button type="submit" disabled={ocupado || marcados.size === 0 || motivoAjuste.trim().length < 5} className={boton}>Autorizar seleccionados</button>
            </form>)}
        </div>
      )}

      {aviso && (
        <div role={aviso.tipo === "error" ? "alert" : "status"} className={`rounded-xl border p-2 text-xs ${aviso.tipo === "ok" ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>
          {aviso.mensaje}{aviso.impedimentos && <ul className="mt-1 list-disc pl-4">{aviso.impedimentos.map((i, k) => <li key={k}>{i.codigo}{i.planCodigo ? ` · ${i.planCodigo}` : ""}</li>)}</ul>}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        {e === "BORRADOR" && permisos.enviar && <button type="button" disabled={ocupado || rev.impedimentos.length > 0} onClick={() => void operar("ENVIAR", "Reporte enviado a revisión: ya no es editable.")} className={primario}>Enviar a revisión</button>}
        {e === "EN_REVISION" && permisos.aprobar && <button type="button" disabled={ocupado || rev.impedimentos.length > 0 || rev.segregacion.bloqueado} onClick={() => void operar("APROBAR", "Reporte aprobado. Su importe quedó congelado.")} className={primario}>Aprobar</button>}
        {((e === "EN_REVISION" && permisos.devolver) || puedeAnular) && (
          <label className="min-w-[16rem] flex-1 text-xs text-[var(--muted)]">Motivo (obligatorio para devolver o anular)<input aria-label="Motivo de la operación" className={`${campo} mt-1`} value={motivo} maxLength={300} onChange={(x) => setMotivo(x.target.value)} /></label>
        )}
        {e === "EN_REVISION" && permisos.devolver && <button type="button" disabled={ocupado || !motivoOk} onClick={() => void operar("DEVOLVER", "Reporte devuelto a borrador.", true)} className={boton}>Devolver a borrador</button>}
        {puedeAnular && <button type="button" disabled={ocupado || !motivoOk} onClick={() => void operar("ANULAR", e === "APROBADO" ? "Reporte anulado. Los viajes quedaron libres; crea un reemplazo si corresponde." : "Reporte anulado y viajes liberados.", true)} className="rounded border border-rose-700/60 px-3 py-1.5 text-xs text-rose-300 disabled:opacity-50">Anular reporte</button>}
        {e === "ANULADO" && !rev.reemplazadoPor && permisos.crearReemplazo && (
          <button type="button" disabled={ocupado} className={primario} onClick={async () => {
            setOcupado(true); setAviso(null);
            try {
              const r = await fetch(`${api}/reemplazo`, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ clave: nuevaClave(), motivo: "Reemplazo de reporte anulado" }) }); const j = await r.json().catch(() => ({}));
              if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo crear el reemplazo." }); return; }
              router.push(`${base}/reportes/${j.reporte.reporteId}`);
            } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); } finally { setOcupado(false); }
          }}>Crear reemplazo</button>)}
      </div>

      {rev.operaciones.length > 0 && (
        <table className="w-full text-xs" aria-label="Historial de operaciones"><caption className="sr-only">Historial de revisión y aprobación</caption>
          <thead><tr className="text-left text-[var(--muted)]"><th className="py-1">Fecha</th><th>Operación</th><th>Estado</th><th>Versión</th><th>Usuario</th><th>Huella</th><th>Motivo</th></tr></thead>
          <tbody>{rev.operaciones.map((o) => (
            <tr key={o.id} className="border-t border-[var(--border)]"><td className="py-1">{o.creadoEn}</td><td>{OPERACION[o.accion] ?? o.accion}</td><td>{ESTADO[o.estadoAntes]} → {ESTADO[o.estadoDespues]}</td><td>{o.versionAntes} → {o.versionDespues}</td><td>#{o.usuarioId}</td><td className="font-mono">{corta(o.huella)}</td><td>{o.motivo ?? ""}</td></tr>))}</tbody>
        </table>
      )}
    </section>
  );
}
