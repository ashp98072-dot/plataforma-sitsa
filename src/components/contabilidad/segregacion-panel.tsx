"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/** Diagnóstico de segregación de funciones por entidad (MIL-CONSOL-14 A14/R03, solo lectura, laboratorio). */
type D = { usuarios: { usuarioId: number; usuario: string; consulta: boolean; gestion: boolean; aprobacion: boolean }[]; operaciones: { operacion: string; control: string; ejecutableConDosPersonas: boolean }[]; parejasPosibles: number; hallazgos: { codigo: string; detalle: string }[]; aviso: string };
const si = (v: boolean) => (v ? "Sí" : "No");

export function SegregacionPanel({ ctx }: { ctx: ContextoLab }) {
  const [d, setD] = useState<D | null>(null), [error, setError] = useState("");
  useEffect(() => { api(`${ctx.raiz}/operaciones/segregacion?${ctx.q}`).then(setD).catch(e => setError((e as Error).message)); }, [ctx.raiz, ctx.q]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <p role="note" data-testid="sg-aviso" className="font-semibold">{d?.aviso ?? "Diagnóstico de solo lectura."}</p>
    {d && <p data-testid="sg-parejas">Parejas posibles (gestión + aprobación distintas): {d.parejasPosibles}</p>}
    <ul data-testid="sg-hallazgos" className="list-disc pl-5">{d?.hallazgos.map((h, i) => <li key={i}><strong>{h.codigo}</strong>: {h.detalle}</li>)}{d && !d.hallazgos.length && <li>Sin hallazgos.</li>}</ul>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Asignaciones fiscales vigentes</caption>
      <thead><tr>{["Usuario", "Consulta", "Gestión", "Aprobación"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.usuarios.map(u => <tr key={u.usuarioId} className="border-t border-[var(--border)]"><td className="p-2">{u.usuario}</td><td className="p-2">{si(u.consulta)}</td><td className="p-2">{si(u.gestion)}</td><td className="p-2">{si(u.aprobacion)}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Operaciones con segunda persona</caption>
      <thead><tr>{["Operación", "Control", "¿Ejecutable hoy con dos personas?"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.operaciones.map(o => <tr key={o.operacion} className="border-t border-[var(--border)]"><td className="p-2">{o.operacion}</td><td className="p-2">{o.control}</td><td className="p-2">{si(o.ejecutableConDosPersonas)}</td></tr>)}</tbody></table></div></div>;
}
