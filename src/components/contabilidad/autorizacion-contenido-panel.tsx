"use client";
import { useState } from "react";
import { api, type ContextoLab } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO } from "./tesoreria-comun";

/**
 * Panel de la SEGUNDA PERSONA (A15): desde su propia sesión pega el «contenido a autorizar» que le entrega quien prepara, lo revisa y emite una autorización
 * ligada a ese contenido exacto. No se puede autorizar nada que el servidor no recalcule igual: cualquier cambio posterior invalida la autorización.
 */
export function AutorizacionContenidoPanel({ ctx, operaciones }: { ctx: ContextoLab; operaciones: readonly string[] }) {
  const [operacion, setOperacion] = useState(operaciones[0]), [texto, setTexto] = useState(""), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [lista, setLista] = useState<{ id: number; operacion: string; autorizadoPor: number; estado: string; consumidoPor: number | null }[]>([]);
  const url = `${ctx.raiz}/operaciones/autorizaciones?${ctx.q}`;
  const cargar = () => api(url).then(d => setLista(d.autorizaciones)).catch(e => setError(e.message));
  let contenido: unknown = null; try { contenido = texto.trim() ? JSON.parse(texto) : null; } catch { contenido = undefined; }
  async function emitir() {
    setError(""); setOk("");
    try { const d = await api(url, { method: "POST", body: { operacion, contenido } }); setOk(`Autorización #${d.autorizacionId} emitida. Entrégala a quien prepara la operación.`); await cargar(); } catch (e) { setError((e as Error).message); }
  }
  async function revocar(id: number) {
    setError(""); setOk("");
    try { await api(`${ctx.raiz}/operaciones/autorizaciones/revocar?${ctx.q}`, { method: "POST", body: { autorizacionId: id } }); setOk(`Autorización #${id} revocada.`); await cargar(); } catch (e) { setError((e as Error).message); }
  }
  return <section className="space-y-3" aria-label="Autorizar como segunda persona">
    <p>Autoriza como segunda persona desde tu propia sesión. Revisa el contenido: la autorización queda ligada a él y se consume una sola vez.</p>
    <Aviso error={error} ok={ok} />
    <label>Operación <select data-testid="aut-operacion" className={CLASE_CAMPO} value={operacion} onChange={e => setOperacion(e.target.value)}>{operaciones.map(o => <option key={o} value={o}>{o}</option>)}</select></label>
    <label className="block">Contenido a autorizar (JSON entregado por quien prepara)
      <textarea data-testid="aut-contenido" className={`${CLASE_CAMPO} block w-full font-mono text-sm`} rows={6} value={texto} onChange={e => setTexto(e.target.value)} /></label>
    {contenido === undefined && <p role="alert">El contenido no es un JSON válido.</p>}
    {contenido != null && <pre data-testid="aut-revision" className="overflow-x-auto rounded border border-[var(--border)] p-2 text-sm">{JSON.stringify(contenido, null, 2)}</pre>}
    <div className="flex gap-2"><button data-testid="aut-emitir" className={CLASE_BOTON} disabled={!contenido} onClick={emitir}>Emitir autorización</button><button className={CLASE_BOTON} onClick={cargar}>Ver mis autorizaciones</button></div>
    {lista.length > 0 && <table className="w-full text-left"><thead><tr><th>#</th><th>Operación</th><th>Autorizó</th><th>Estado</th><th /></tr></thead><tbody>
      {lista.map(a => <tr key={a.id}><td>{a.id}</td><td>{a.operacion}</td><td>{a.autorizadoPor}</td><td>{a.estado}{a.consumidoPor ? ` por ${a.consumidoPor}` : ""}</td><td>{a.estado === "VIGENTE" && <button className={CLASE_BOTON} onClick={() => revocar(a.id)}>Revocar</button>}</td></tr>)}
    </tbody></table>}
  </section>;
}
