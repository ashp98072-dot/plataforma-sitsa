"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/** Expediente de obligaciones fiscales (MIL-ACEL-CIERRE-03 O06, SOLO laboratorio): control administrativo; no presenta ante la SAT, no paga ni genera asientos. */
type Exp = { id: number; tipo: string; periodo: string; responsableId: number; fechaVencimiento: string; estado: string; vencido: boolean; refPresentacion: string | null; refPago: string | null; consultaPendiente: string | null; version: number; estadoPeriodoContable: string | null; soportes: number; revisiones: number };
type Lista = { aviso: string; tipos: { id: number; codigo: string; nombre: string; activo: boolean }[]; expedientes: Exp[]; historial: { expedienteId: number; accion: string; usuarioId: number }[] };
const msg = (x: unknown) => (x as Error).message;

export function ObligacionesPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/obligaciones-fiscales`, [d, setD] = useState<Lista | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [n, setN] = useState(0);
  const [t, setT] = useState({ codigo: "", nombre: "" }), [x, setX] = useState({ tipoId: "", periodo: "", responsableId: "", fechaVencimiento: "" }), [refs, setRefs] = useState<Record<number, string>>({}), [docs, setDocs] = useState<Record<number, string>>({});
  useEffect(() => { api(`${base}?${ctx.q}`).then(r => setD(r as Lista)).catch(e => setError(msg(e))); }, [base, ctx.q, n]);
  const post = (ruta: string, body: unknown, texto: string) => async () => { setError(""); setOk(""); try { await api(`${base}/${ruta}?${ctx.q}`, { method: "POST", body }); setOk(texto); setN(v => v + 1); } catch (e) { setError(msg(e)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="obl-aviso" className="font-semibold">Laboratorio administrativo: no presenta ante la SAT, no paga ni genera asientos. Los vencimientos los captura el usuario; no hay calendarios ni reglas fiscales automáticas.</p>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Código del tipo <input data-testid="obl-t-codigo" className={CLASE_CAMPO} value={t.codigo} onChange={e => setT({ ...t, codigo: e.target.value.toUpperCase() })} /></label>
      <label>Nombre <input data-testid="obl-t-nombre" className={CLASE_CAMPO} value={t.nombre} onChange={e => setT({ ...t, nombre: e.target.value })} /></label>
      <button data-testid="obl-t-crear" className={CLASE_BOTON} disabled={!t.codigo || !t.nombre} onClick={post("tipo", t, "Tipo creado")}>Crear tipo</button>
    </div>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Tipo <select data-testid="obl-x-tipo" className={CLASE_CAMPO} value={x.tipoId} onChange={e => setX({ ...x, tipoId: e.target.value })}><option value="">—</option>{(d?.tipos ?? []).filter(y => y.activo).map(y => <option key={y.id} value={y.id}>{y.codigo}</option>)}</select></label>
      <label>Período (AAAA-MM) <input data-testid="obl-x-periodo" className={CLASE_CAMPO} value={x.periodo} onChange={e => setX({ ...x, periodo: e.target.value })} /></label>
      <label>Responsable (id) <input data-testid="obl-x-resp" inputMode="numeric" className={CLASE_CAMPO} value={x.responsableId} onChange={e => setX({ ...x, responsableId: e.target.value.replace(/\D/g, "") })} /></label>
      <label>Vencimiento (capturado) <input data-testid="obl-x-venc" type="date" className={CLASE_CAMPO} value={x.fechaVencimiento} onChange={e => setX({ ...x, fechaVencimiento: e.target.value })} /></label>
      <button data-testid="obl-x-crear" className={CLASE_BOTON} disabled={!x.tipoId || !x.periodo || !x.responsableId || !x.fechaVencimiento} onClick={post("expediente", { ...x, tipoId: Number(x.tipoId), responsableId: Number(x.responsableId) }, "Expediente creado")}>Crear expediente</button>
    </div>
    <table className={CLASE_TABLA}><thead><tr>{["Tipo", "Período", "Responsable", "Vence", "Estado", "Soportes / revisiones", "Período contable", "Referencias", "Acciones"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(d?.expedientes ?? []).map(y => <tr key={y.id} data-testid="obl-expediente"><td>{y.tipo}</td><td>{y.periodo}</td><td>{y.responsableId}</td><td>{y.fechaVencimiento}{y.vencido ? " (VENCIDO)" : ""}</td><td>{y.estado}</td><td>{y.soportes} / {y.revisiones}</td><td>{y.estadoPeriodoContable ?? "—"}</td><td>{y.refPresentacion ?? "—"} · {y.refPago ?? "—"}{y.consultaPendiente ? ` · Consulta: ${y.consultaPendiente}` : ""}</td>
        <td className="space-x-1">{y.estado !== "PAGADA" && <>
          <input data-testid="obl-doc" aria-label="Referencia del documento" className={CLASE_CAMPO} value={docs[y.id] ?? ""} onChange={e => setDocs({ ...docs, [y.id]: e.target.value })} />
          <button data-testid="obl-soporte" className={CLASE_BOTON} disabled={!docs[y.id]} onClick={post("documento", { expedienteId: y.id, clase: "SOPORTE", descripcion: `Soporte ${docs[y.id]}`, referencia: docs[y.id] }, "Soporte agregado")}>Agregar soporte</button>
          <button data-testid="obl-revision" className={CLASE_BOTON} disabled={!docs[y.id]} onClick={post("documento", { expedienteId: y.id, clase: "REVISION", descripcion: `Revisión ${docs[y.id]}`, referencia: docs[y.id] }, "Evidencia de revisión agregada")}>Agregar revisión</button>
          {(y.estado === "EN_REVISION" || y.estado === "PRESENTADA") && <input data-testid="obl-ref" aria-label="Referencia de presentación o pago" className={CLASE_CAMPO} value={refs[y.id] ?? ""} onChange={e => setRefs({ ...refs, [y.id]: e.target.value })} />}
          <button data-testid="obl-avanzar" className={CLASE_BOTON} onClick={post("avanzar", { expedienteId: y.id, version: y.version, refPresentacion: refs[y.id], refPago: refs[y.id] }, "Estado actualizado")}>Avanzar estado</button></>}</td></tr>)}</tbody></table>
    <div className="print:hidden"><button data-testid="obl-exportar" className={CLASE_BOTON} onClick={async () => { setError(""); try { const r = await api(`${base}/csv?${ctx.q}`) as { nombre: string; contenido: string }; const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([r.contenido], { type: "text/csv" })); a.download = r.nombre; a.click(); setOk(`Exportado ${r.nombre}`); } catch (x) { setError((x as Error).message); } }}>Exportar CSV</button></div>
    <section><h3 className="font-semibold">Historial</h3><ul data-testid="obl-historial" className="text-sm">{(d?.historial ?? []).slice(0, 15).map((h, i) => <li key={i}>Expediente #{h.expedienteId}: {h.accion} (u{h.usuarioId})</li>)}</ul></section>
  </div>;
}
