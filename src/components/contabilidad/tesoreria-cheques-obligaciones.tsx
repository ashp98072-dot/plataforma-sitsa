"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Fila = { chequeId: number; numero: number; serie: string; estadoCheque: string; voucher: string | null; beneficiario: string; monto: string; moneda: string; pagoCxpId: number | null; estadoPago: string | null;
  aplicaciones: { facturaId: number; documento: string; monto: string }[]; aplicado: string; emision: { asientoId: number } | null; reversoEmision: { asientoId: number } | null; liquidacion: unknown; origen: string; diferencia: string | null };
type Res = { cheques: number; acreditados: number; sinOrigen: number; pagoReversado: number; noAplica: number; conDiferencia: number };

/** MIL-CONSOL-03 H11 — Trazabilidad cheque ↔ obligación (solo lectura): factura → pago de CxP → desembolso → cheque → partida → conciliación → reverso. Señala los cheques sin origen acreditado. */
export function PanelChequesObligaciones({ base, q }: { base: string; q: string }) {
  const [filas, setFilas] = useState<Fila[]>([]), [res, setRes] = useState<Res | null>(null), [estado, setEstado] = useState(""), [error, setError] = useState("");
  const url = `${base}/cheques-obligaciones${q}${estado ? `&estado=${estado}` : ""}`;
  const cargar = useCallback(() => fetch(url, { cache: "no-store" }).then(leer).then(d => { setFilas(d.reporte.filas); setRes(d.reporte.resumen); setError(""); }).catch(e => setError(e.message)), [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <section className="space-y-3" aria-label="Cheques y obligaciones de proveedor">
    <p className="text-sm text-gray-600">Laboratorio: cada cheque con su obligación de proveedor, el pago de CxP vinculado, la partida de emisión, la conciliación y el reverso. Solo lectura.</p>
    <Aviso error={error} ok="" />
    {res && <p className="text-sm" role="status">Cheques: {res.cheques} · acreditados: {res.acreditados} · sin origen acreditado: {res.sinOrigen} · pago reversado: {res.pagoReversado} · con diferencia: {res.conDiferencia}</p>}
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-sm">Estado del cheque <select aria-label="Estado del cheque (obligaciones)" className={CLASE_CAMPO} value={estado} onChange={e => setEstado(e.target.value)}><option value="">Todos</option>{["EMITIDO", "ENTREGADO", "COBRADO", "ANULADO"].map(x => <option key={x}>{x}</option>)}</select></label>
      <a className="text-sm underline" href={`${url}${url.includes("?") ? "&" : "?"}formato=csv`}>Exportar cheques y obligaciones (CSV)</a>
    </div>
    <div className="overflow-x-auto"><table className={CLASE_TABLA}><thead><tr>{["Cheque", "Estado", "Beneficiario", "Monto", "Pago CxP", "Documentos aplicados", "Aplicado", "Partida emisión", "Reverso", "Conciliado", "Origen", "Diferencia"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(f => <tr key={f.chequeId}><td>{f.serie}-{f.numero}</td><td>{f.estadoCheque}</td><td>{f.beneficiario}</td><td className={CLASE_NUM}>{f.monto}</td><td>{f.pagoCxpId ? `#${f.pagoCxpId} (${f.estadoPago})` : "—"}</td>
        <td>{f.aplicaciones.map(a => `${a.documento}: ${a.monto}`).join(" | ") || "—"}</td><td className={CLASE_NUM}>{f.aplicado}</td><td>{f.emision ? `#${f.emision.asientoId}` : "—"}</td><td>{f.reversoEmision ? `#${f.reversoEmision.asientoId}` : "—"}</td>
        <td>{f.liquidacion ? "Sí" : "No"}</td><td className={f.origen === "SIN_ORIGEN" ? "font-semibold text-red-700" : ""}>{f.origen === "SIN_ORIGEN" ? "SIN ORIGEN ACREDITADO" : f.origen}</td><td className={CLASE_NUM}>{f.diferencia ?? "—"}</td></tr>)}</tbody></table></div>
  </section>;
}
