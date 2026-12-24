"use client";
import { useEffect, useState } from "react";
import { AutorizacionContenidoPanel } from "./autorizacion-contenido-panel";

/**
 * CIERRE-11 A: panel del CIERRE ACREDITABLE dentro de la pestaña «Cierre» de Estados. No contiene lógica financiera: consulta y dispara los escritores/lectores existentes
 * (cierre mensual/anual con `acreditable`, revertir, expedientes, conciliaciones, requisitos). El cierre ordinario NO acredita; la ACREDITACIÓN la calcula el servidor
 * (expediente íntegro + períodos cerrados + vínculo con la revisión efectiva del cierre del período) y aquí solo se muestra.
 */
type Conc = { area: string; estado: string; detalle: string; bloquea: boolean };
type Exp = { cierreId: number; tipo: string; desde: string; hasta: string; estadoCierre: string; estadoExpediente: string; acreditacion: string; huellaPersistida: string | null; huellaActual: string | null; alcance: string; causas: string[]; evidenciaIntegra: boolean;
  huellas: { expediente: string | null; conciliaciones: string | null; autorizaciones: string | null; componentes: Record<string, string> };
  conciliaciones: { area: string; estado: string; detalle: string }[]; autorizaciones: { actorId: number | null; autorizacionId: unknown; autorizacionesAdicionales: unknown } | null;
  periodos: { id: number; codigo: string; estado: string; revisionCierre: number; vinculado: boolean }[]; reapertura: { revertidoPor: number | null; revertidoEn: string | null; motivo: string | null; asientoReversoId: number | null } | null };
type Req = { cierre: { politicas: { politicaId: number; requeridas: number; autorizadoresDisponibles: number; diagnostico: string }[] }; reapertura: { politicas: { politicaId: number; requeridas: number; autorizadoresDisponibles: number; diagnostico: string }[] }; aprobadoresB1: number; reglaBase: string };
const ETIQUETA: Record<string, string> = {
  ACREDITADO: "ACREDITADO: expediente íntegro, período cerrado y vinculado a la revisión efectiva del cierre",
  PENDIENTE_CIERRE_EFECTIVO: "Expediente válido · período PENDIENTE de cierre efectivo",
  CERRADO_SIN_VINCULO: "Período CERRADO sin vínculo con este expediente: NO acreditado",
  INVALIDADO: "Expediente INVALIDADO: genera un nuevo cierre acreditable",
  REAPERTURA_AUTORIZADA: "Reapertura autorizada: la evidencia anterior queda como historial",
  EVIDENCIA_INCONSISTENTE: "Evidencia inconsistente: NO acreditado",
};
const json = async (url: string) => { const r = await fetch(url, { cache: "no-store" }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error ?? "No se pudo consultar."); return d; };

export function CierreAcreditablePanel({ slug, entidad, base, desde, hasta, tipoCierre, ocupado, refresco, autId, setAutId, autAdic, setAutAdic, motivoReap, setMotivoReap, onGenerar, onRevertir }: {
  slug: string; entidad: string; base: string; desde: string; hasta: string; tipoCierre: string; ocupado: boolean; refresco: string;
  autId: string; setAutId: (v: string) => void; autAdic: string; setAutAdic: (v: string) => void; motivoReap: string; setMotivoReap: (v: string) => void;
  onGenerar: () => void; onRevertir: (id: number) => void;
}) {
  const [conc, setConc] = useState<{ conciliaciones: Conc[]; huella: string; bloqueantes: number } | null>(null), [exps, setExps] = useState<Exp[]>([]), [req, setReq] = useState<Req | null>(null), [err, setErr] = useState("");
  const [errReq, setErrReq] = useState("");
  useEffect(() => {
    let vivo = true;
    json(`${base}/estados/cierre/expedientes?entidad=${entidad}`).then(d => { if (vivo) { setExps(d.expedientes); setErr(""); } }).catch(x => { if (vivo) setErr((x as Error).message); });
    json(`${base}/estados/cierre/requisitos?entidad=${entidad}`).then(d => { if (vivo) { setReq(d); setErrReq(""); } }).catch(x => { if (vivo) { setReq(null); setErrReq((x as Error).message); } });
    return () => { vivo = false; };
  }, [base, entidad, refresco]);
  const consultar = async () => { setConc(null); try { setConc(await json(`${base}/estados/cierre/conciliaciones?entidad=${entidad}&desde=${desde}&hasta=${hasta}`)); setErr(""); } catch (x) { setErr((x as Error).message); } };
  const ctxAut = { slug, entidad, raiz: base, q: `entidad=${entidad}` };
  const contenidoCierre = JSON.stringify({ tipo: tipoCierre, desde, hasta });
  return <section data-testid="panel-acreditable" className="space-y-3 rounded-lg border border-[var(--border)] p-3" aria-label="Cierre acreditable">
    <h3 className="text-lg font-semibold">Cierre acreditable</h3>
    <p className="text-sm" data-testid="acr-diferencia"><strong>Cierre ordinario</strong>: registra el asiento y los estados del período; no acredita las conciliaciones. <strong>Cierre acreditable</strong>: exige las seis conciliaciones sin incidentes bloqueantes y conserva un expediente con huellas; el período se acredita solo cuando, además, se cierra efectivamente con ese expediente vigente. Un período en estado CERRADO no es, por sí solo, un período acreditado.</p>
    {err && <p role="alert" data-testid="acr-error">{err}</p>}
    <div className="space-y-1"><h4 className="font-semibold">Autorizaciones requeridas</h4>
      {!req ? <p role="status" data-testid="acr-req-estado">{errReq ? `Requisitos no disponibles: ${errReq}` : "Cargando requisitos…"}</p> : <ul className="list-disc pl-5 text-sm" data-testid="acr-requisitos">
        <li>Regla base: {req.reglaBase} (aprobadores con B1 en esta entidad: {req.aprobadoresB1}).</li>
        <li data-testid="acr-req-cierre">Cierre: {req.cierre.politicas.length ? req.cierre.politicas.map(p => `política #${p.politicaId}: ${p.requeridas} autorización(es), disponibles ${p.autorizadoresDisponibles} (${p.diagnostico})`).join("; ") : "sin política vigente: no añade requisitos."}</li>
        <li data-testid="acr-req-reapertura">Reapertura: {req.reapertura.politicas.length ? req.reapertura.politicas.map(p => `política #${p.politicaId}: ${p.requeridas} autorización(es), disponibles ${p.autorizadoresDisponibles} (${p.diagnostico})`).join("; ") : "sin política vigente: no añade requisitos."}</li></ul>}
      <p className="text-sm">Contenido a entregar a la segunda persona para autorizar el cierre: <code data-testid="acr-contenido">{contenidoCierre}</code></p>
      <div className="flex flex-wrap gap-2 items-end">
        <label>Autorización (nº) <input data-testid="acr-aut-id" inputMode="numeric" value={autId} onChange={e => setAutId(e.target.value)} /></label>
        <label>Adicionales (nº separados por coma) <input data-testid="acr-aut-adic" value={autAdic} onChange={e => setAutAdic(e.target.value)} /></label>
        <label>Motivo de reapertura <input data-testid="acr-motivo-reap" size={36} value={motivoReap} onChange={e => setMotivoReap(e.target.value)} /></label></div>
      <details><summary>Autorizar como segunda persona (desde tu propia sesión)</summary><AutorizacionContenidoPanel ctx={ctxAut} operaciones={["CIERRE_CONTABLE", "REAPERTURA_CONTABLE"]} /></details>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" data-testid="acr-consultar" disabled={ocupado || !desde || !hasta} onClick={consultar}>Consultar conciliaciones</button>
      <button type="button" data-testid="acr-generar" data-primario="" disabled={ocupado || !desde || !hasta} onClick={onGenerar}>Generar cierre acreditable</button></div>
    {conc && <div data-testid="acr-conciliaciones"><p>Conciliaciones del {desde} al {hasta} · bloqueantes: <strong data-testid="acr-bloqueantes">{conc.bloqueantes}</strong></p>
      <table><thead><tr><th>Área</th><th>Estado</th><th>Detalle</th></tr></thead><tbody>{conc.conciliaciones.map(k => <tr key={k.area}><td>{k.area}</td><td data-testid={`conc-${k.area}`}>{k.estado}{k.bloquea ? " ⛔" : ""}</td><td>{k.detalle}</td></tr>)}</tbody></table></div>}
    <h4 className="font-semibold">Expedientes acreditables</h4>
    {exps.length === 0 && <p className="vacio" data-testid="acr-sin-expedientes">Esta entidad todavía no tiene cierres acreditables.</p>}
    {exps.map(x => <article key={x.cierreId} data-testid={`exp-${x.cierreId}`} className="space-y-1 rounded border border-[var(--border)] p-2 text-sm">
      <p><strong>Cierre #{x.cierreId}</strong> · {x.tipo} · {x.desde} a {x.hasta} · cierre contable <span data-testid={`exp-cierre-${x.cierreId}`}>{x.estadoCierre}</span></p>
      <p>Estado del expediente: <strong data-testid={`exp-estado-${x.cierreId}`}>{x.estadoExpediente}</strong> · alcance {x.alcance} · evidencia {x.evidenciaIntegra ? "íntegra" : "INCONSISTENTE"}</p>
      <p data-testid={`exp-acred-${x.cierreId}`} data-acreditacion={x.acreditacion}>{ETIQUETA[x.acreditacion] ?? x.acreditacion}</p>
      <p data-testid={`exp-periodos-${x.cierreId}`}>Períodos: {x.periodos.map(p => `${p.codigo} ${p.estado}${p.estado === "CERRADO" ? (p.vinculado ? " (vinculado a la revisión " + p.revisionCierre + ")" : " (sin vínculo)") : ""}`).join(" · ") || "ninguno"}</p>
      {x.causas.length > 0 && <p data-testid={`exp-causas-${x.cierreId}`}>{x.estadoExpediente === "PERIODO_CERRADO" ? "Cambios posteriores informativos (la evidencia al corte queda congelada)" : "Causas"}: {x.causas.join(", ")}</p>}
      <p className="break-all" data-testid={`exp-huella-${x.cierreId}`}>Huella del expediente: {x.huellas.expediente ?? "—"}</p>
      <p className="break-all">Huella de conciliaciones: {x.huellas.conciliaciones ?? "—"} · de autorizaciones: {x.huellas.autorizaciones ?? "—"}</p>
      {Object.keys(x.huellas.componentes).length > 0 && <p className="break-all" data-testid={`exp-componentes-${x.cierreId}`}>Componentes: {Object.entries(x.huellas.componentes).map(([k, v]) => `${k} ${v.slice(0, 12)}…`).join(" · ")}</p>}
      <p data-testid={`exp-aut-${x.cierreId}`}>Autorizaciones: actor {x.autorizaciones?.actorId ?? "—"} · autorización {String(x.autorizaciones?.autorizacionId ?? "ninguna")} · adicionales {JSON.stringify(x.autorizaciones?.autorizacionesAdicionales ?? null)}</p>
      <p>Conciliaciones persistidas: {x.conciliaciones.map(k => `${k.area}=${k.estado}`).join(", ") || "—"}</p>
      {x.reapertura && <p data-testid={`exp-reapertura-${x.cierreId}`}>Reapertura autorizada por usuario {x.reapertura.revertidoPor ?? "—"} el {x.reapertura.revertidoEn ?? "—"} · asiento de reverso {x.reapertura.asientoReversoId ?? "—"} · motivo: {x.reapertura.motivo}</p>}
      {x.estadoCierre === "EJECUTADO" && <button type="button" data-peligro="" data-testid={`acr-reabrir-${x.cierreId}`} disabled={ocupado} onClick={() => onRevertir(x.cierreId)}>Reapertura autorizada (revertir cierre)</button>}
    </article>)}
  </section>;
}
