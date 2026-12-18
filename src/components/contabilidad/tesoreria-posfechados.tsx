"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Pf = { id: number; chequeId: number; fechaCheque: string; estado: string; declaradoPor: number; autorizadoPor: number | null; motivoRechazo: string | null; reponeAId: number | null; repuestoPorId: number | null; version: number };
type Pol = { maxDiasPosfecha: number | null; requiereAutorizacion: boolean; disponibilidad: string; permitirCobroAnticipado: boolean };

/** MIL-CONSOL-07 D — H13: cheques posfechados EMITIDOS (laboratorio). Separado de los cheques recibidos. No contabiliza por sí mismo. */
export function PanelPosfechados({ base, q }: { base: string; q: string }) {
  const [filas, setFilas] = useState<Pf[]>([]), [pol, setPol] = useState<Pol | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  const [motivo, setMotivo] = useState(""), [evidencia, setEvidencia] = useState(""), [sustituto, setSustituto] = useState(""), [cheque, setCheque] = useState(""), [dias, setDias] = useState("");
  const [req, setReq] = useState(true), [ant, setAnt] = useState(false);
  const url = `${base}/posfechados`;
  const cargar = useCallback(() => Promise.all([fetch(`${url}${q}`, { cache: "no-store" }).then(leer), fetch(`${url}/politica${q}`, { cache: "no-store" }).then(leer)]).then(([l, p]) => { setFilas(l.posfechados); setPol(p.politica); }).catch(e => setError((e as Error).message)), [url, q]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const enviar = async (ruta: string, cuerpo: unknown, msg: string, metodo = "POST") => {
    setOcupado(true); setError(""); setOk("");
    try { await fetch(`${url}${ruta}${q}`, { method: metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo ?? {}) }).then(leer); setOk(msg); await cargar(); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const corto = motivo.trim().length < 5;
  return <div className="space-y-4">
    <p>Cheques <strong>posfechados emitidos</strong> (laboratorio): sin política configurada no se permite posfechar; la autorización la da otra persona y sin ella el cheque no se entrega; el cobro anticipado se rechaza según la política; el rechazo exige motivo y evidencia; la reposición exige anular antes el cheque rechazado. No contabiliza por sí mismo ni mezcla los cheques recibidos.</p>
    <Aviso error={error} ok={ok} />
    <p role="note">Política: {pol ? `máximo ${pol.maxDiasPosfecha ?? "sin configurar"} días · autorización ${pol.requiereAutorizacion ? "requerida" : "no requerida"} · cobro anticipado ${pol.permitirCobroAnticipado ? "permitido" : "no permitido"} · disponibilidad ${pol.disponibilidad}` : "—"}</p>
    <form className="flex flex-wrap items-end gap-3 print:hidden" onSubmit={e => { e.preventDefault(); enviar("/politica", { maxDiasPosfecha: dias === "" ? null : Number(dias), requiereAutorizacion: req, permitirCobroAnticipado: ant, disponibilidad: "DESDE_EMISION" }, "Política guardada.", "PUT"); }}>
      <label>Máximo de días de posfecha <input aria-label="Máximo de días de posfecha" className={CLASE_CAMPO} value={dias} onChange={e => setDias(e.target.value)} /></label>
      <label><input type="checkbox" checked={req} onChange={e => setReq(e.target.checked)} /> Requiere autorización</label>
      <label><input type="checkbox" checked={ant} onChange={e => setAnt(e.target.checked)} /> Permitir cobro anticipado</label>
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Guardar política de posfechados</button></form>
    <form className="flex flex-wrap items-end gap-3 print:hidden" onSubmit={e => { e.preventDefault(); enviar("/declarar", { chequeId: Number(cheque) }, "Posfechado declarado.").then(() => setCheque("")); }}>
      <label>Cheque emitido a posfechar <input aria-label="Cheque emitido a posfechar" className={CLASE_CAMPO} value={cheque} onChange={e => setCheque(e.target.value)} /></label>
      <button disabled={ocupado || !cheque} className={CLASE_BOTON} type="submit">Declarar posfechado</button></form>
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <label>Motivo de la acción <input aria-label="Motivo de la acción del posfechado" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <label>Evidencia del rechazo <input aria-label="Evidencia del rechazo bancario" className={CLASE_CAMPO} value={evidencia} onChange={e => setEvidencia(e.target.value)} /></label>
      <label>Cheque sustituto <input aria-label="Cheque sustituto" className={CLASE_CAMPO} value={sustituto} onChange={e => setSustituto(e.target.value)} /></label></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Posfechados emitidos</caption><thead><tr>{["Id", "Cheque", "Fecha", "Estado", "Repone a", "Acciones"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.chequeId}</td><td className="p-2">{x.fechaCheque}</td><td className="p-2">{x.estado}{x.motivoRechazo ? ` (${x.motivoRechazo})` : ""}</td><td className="p-2">{x.reponeAId ?? "—"}</td>
        <td className="p-2"><div className="flex flex-wrap gap-1">
          {x.estado === "PROGRAMADO" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`/autorizar/${x.id}`, { version: x.version }, "Posfechado autorizado.")}>Autorizar posfechado {x.id}</button>}
          {["PROGRAMADO", "AUTORIZADO"].includes(x.estado) && <button disabled={ocupado || corto} className={CLASE_BOTON} onClick={() => enviar(`/cancelar/${x.id}`, { version: x.version, motivo }, "Posfechado cancelado.")}>Cancelar posfechado {x.id}</button>}
          {x.estado === "AUTORIZADO" && <button disabled={ocupado || corto || evidencia.trim().length < 5} className={CLASE_BOTON} onClick={() => enviar(`/rechazar/${x.id}`, { version: x.version, motivo, evidencia }, "Rechazo registrado.")}>Rechazar posfechado {x.id}</button>}
          {x.estado === "RECHAZADO" && <button disabled={ocupado || !sustituto} className={CLASE_BOTON} onClick={() => enviar(`/reponer/${x.id}`, { version: x.version, chequeSustitutoId: Number(sustituto) }, "Reposición vinculada.")}>Reponer posfechado {x.id}</button>}
        </div></td></tr>)}
        {!filas.length && <tr><td className="p-2" colSpan={6}>No hay posfechados.</td></tr>}</tbody></table></div>
  </div>;
}
