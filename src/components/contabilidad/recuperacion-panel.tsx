"use client";
import { useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Recuperación de certificación (MIL-ACEL-CIERRE-03 P0-A, SOLO laboratorio, certificador SIMULADO): consulta la clase contable de una factura emitida y, si está pendiente de certificar,
 * la certifica y contabiliza con los escritores existentes (un solo evento/asiento). La clave de idempotencia se conserva entre reintentos de la misma factura.
 */
type Consulta = { facturaId: number; disponible: boolean; clase: string | null };
const msg = (x: unknown) => (x as Error).message;
const nuevaClave = () => `rec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function RecuperacionPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/recuperacion-certificacion`, [facturaId, setFacturaId] = useState(""), [claves, setClaves] = useState<Record<string, string>>({});
  const [c, setC] = useState<Consulta | null>(null), [res, setRes] = useState<{ estado: string; mensaje?: string } | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const run = (fn: () => Promise<unknown>) => async () => { setError(""); setOk(""); try { await fn(); } catch (e) { setError(msg(e)); } };
  const consultar = run(async () => { setRes(null); setC(await api(`${base}?${ctx.q}&facturaId=${encodeURIComponent(facturaId)}`) as Consulta); });
  const recuperar = run(async () => {
    const k = claves[facturaId] ?? nuevaClave(); setClaves({ ...claves, [facturaId]: k });
    const r = await api(`${base}?${ctx.q}`, { method: "POST", body: { facturaId: Number(facturaId), clave: k } }) as { estado: string; mensaje?: string };
    setRes(r); setOk(`Resultado: ${r.estado}`); setC(await api(`${base}?${ctx.q}&facturaId=${encodeURIComponent(facturaId)}`) as Consulta);
  });
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="rcp-aviso" className="font-semibold">Recuperación SIMULADA de laboratorio: sin FEL/INFILE real. Certifica con el certificador simulado y contabiliza una sola vez con el escritor existente.</p>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Factura (id) <input data-testid="rcp-factura" inputMode="numeric" className={CLASE_CAMPO} value={facturaId} onChange={e => { setFacturaId(e.target.value.replace(/\D/g, "")); setC(null); setRes(null); }} /></label>
      <button data-testid="rcp-consultar" className={CLASE_BOTON} disabled={!facturaId} onClick={consultar}>Consultar</button>
      <button data-testid="rcp-recuperar" className={CLASE_BOTON} disabled={!c?.disponible || !(c.clase === "PENDIENTE_CERTIFICACION" || c.clase === "CERTIFICADA_SIN_ASIENTO")} onClick={recuperar}>Recuperar certificación</button>
    </div>
    {c && <p data-testid="rcp-clase">Factura {c.facturaId}: {c.disponible ? `clase contable ${c.clase ?? "desconocida"}` : "recuperación no disponible en este entorno"}.</p>}
    {res && <p data-testid="rcp-resultado">Resultado: {res.estado}{res.mensaje ? ` — ${res.mensaje}` : ""}</p>}
  </div>;
}
