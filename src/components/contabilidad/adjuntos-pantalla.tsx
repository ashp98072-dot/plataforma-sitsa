"use client";
import { useState } from "react";
import { LabShell, api, type ContextoLab } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

const OBJETOS = ["VOUCHER", "DESEMBOLSO", "INGRESO"], MAX = 2 * 1024 * 1024, MIMES = ["application/pdf", "image/png", "image/jpeg"];
type Adj = { id: number; objetoTipo: string; objetoId: number; nombre: string; mime: string; tamano: number; sha256: string; estado: string; subidoPor: number; subidoEn: string };
type Ev = { accion: string; usuarioId: number; motivo: string | null; en: string };

function aBase64(buf: ArrayBuffer) { let s = ""; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
async function sha256Hex(buf: ArrayBuffer) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map(x => x.toString(16).padStart(2, "0")).join(""); }

function Adjuntos({ ctx }: { ctx: ContextoLab }) {
  const [tipo, setTipo] = useState(OBJETOS[0]), [objeto, setObjeto] = useState(""), [lista, setLista] = useState<Adj[]>([]), [error, setError] = useState(""), [ok, setOk] = useState(""), [retirados, setRetirados] = useState(false);
  const [hist, setHist] = useState<Ev[]>([]), [motivo, setMotivo] = useState(""), [retirando, setRetirando] = useState<number | null>(null), [integridad, setIntegridad] = useState("");
  const base = `${ctx.raiz}/tesoreria/adjuntos`;
  const consultar = async () => { try { setLista((await api(`${base}?${ctx.q}&tipo=${tipo}&objeto=${encodeURIComponent(objeto)}${retirados ? "&retirados=1" : ""}`)).adjuntos); setError(""); } catch (e) { setLista([]); setError((e as Error).message); } };
  async function subir(f: File | undefined) {
    setError(""); setOk(""); if (!f) return;
    if (f.size > MAX) { setError("El archivo supera el máximo de 2 MiB."); return; }
    if (!MIMES.includes(f.type)) { setError("Tipo de archivo no admitido (PDF, PNG o JPEG)."); return; }
    try {
      const buf = await f.arrayBuffer();
      const d = await api(`${base}?${ctx.q}`, { method: "POST", body: { objetoTipo: tipo, objetoId: Number(objeto), nombre: f.name, mime: f.type, contenidoBase64: aBase64(buf) } });
      setOk(d.repetido ? "El documento ya estaba cargado (mismo contenido)." : `Documento #${d.id} cargado. SHA-256 ${d.sha256}.`); await consultar();
    } catch (e) { setError(`${(e as { codigo?: string }).codigo ?? ""} ${(e as Error).message}`.trim()); }
  }
  async function descargar(a: Adj) {
    setError(""); setIntegridad("");
    try {
      const r = await fetch(`${base}/descargar/${a.id}?${ctx.q}`, { cache: "no-store" }); if (!r.ok) await leer(r);
      const buf = await r.arrayBuffer(), calc = await sha256Hex(buf);
      setIntegridad(calc === a.sha256 && calc === r.headers.get("X-Content-SHA256") ? `Integridad verificada: ${a.nombre} coincide con SHA-256 ${calc}.` : `INTEGRIDAD NO VERIFICADA para ${a.nombre}.`);
      const url = URL.createObjectURL(new Blob([buf], { type: a.mime })), el = document.createElement("a"); el.href = url; el.download = a.nombre; el.click(); URL.revokeObjectURL(url);
    } catch (e) { setError((e as Error).message); }
  }
  async function verHist(id: number) { try { setHist((await api(`${base}/historial/${id}?${ctx.q}`)).historial); } catch (e) { setError((e as Error).message); } }
  async function retirar(id: number) { setError(""); setOk(""); try { await api(`${base}/retirar/${id}?${ctx.q}`, { method: "POST", body: { motivo } }); setOk(`Documento #${id} retirado (se conserva su historial).`); setRetirando(null); setMotivo(""); await consultar(); } catch (e) { setError((e as Error).message); } }
  return <section className="space-y-3">
    <Aviso error={error} ok={ok} />
    <p>Cargar, consultar, descargar o retirar un documento NO genera movimientos ni asientos: es evidencia vinculada a la operación.</p>
    <div className="flex flex-wrap items-end gap-2">
      <label>Objeto <select data-testid="adj-tipo" className={CLASE_CAMPO} value={tipo} onChange={e => setTipo(e.target.value)}>{OBJETOS.map(o => <option key={o}>{o}</option>)}</select></label>
      <label>Identificador <input data-testid="adj-objeto" inputMode="numeric" className={CLASE_CAMPO} value={objeto} onChange={e => setObjeto(e.target.value)} /></label>
      <label><input type="checkbox" checked={retirados} onChange={e => setRetirados(e.target.checked)} /> Incluir retirados</label>
      <button data-testid="adj-consultar" className={CLASE_BOTON} disabled={!objeto} onClick={consultar}>Consultar</button>
    </div>
    <label className="block">Cargar documento (PDF, PNG o JPEG, máx. 2 MiB) <input data-testid="adj-archivo" type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={!objeto} onChange={e => { subir(e.target.files?.[0]); e.target.value = ""; }} /></label>
    {integridad && <p data-testid="adj-integridad" role="status">{integridad}</p>}
    <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="adj-lista"><thead><tr><th className={CLASE_TH}>#</th><th className={CLASE_TH}>Asociado a</th><th className={CLASE_TH}>Archivo</th><th className={CLASE_TH}>Tamaño</th><th className={CLASE_TH}>SHA-256</th><th className={CLASE_TH}>Cargó</th><th className={CLASE_TH}>Estado</th><th /></tr></thead><tbody>
      {lista.map(a => <tr key={a.id}><td>{a.id}</td><td>{a.objetoTipo} #{a.objetoId}</td><td>{a.nombre}</td><td>{a.tamano}</td><td className="font-mono text-xs">{a.sha256.slice(0, 16)}…</td><td>{a.subidoPor}</td><td>{a.estado}</td>
        <td className="space-x-1"><button className={CLASE_BOTON} onClick={() => descargar(a)}>Descargar</button><button className={CLASE_BOTON} onClick={() => verHist(a.id)}>Historial</button>{a.estado === "VIGENTE" && <button className={CLASE_BOTON} onClick={() => setRetirando(a.id)}>Retirar</button>}</td></tr>)}
    </tbody></table></div>
    {retirando !== null && <div className="flex gap-2"><input aria-label="Motivo del retiro" data-testid="adj-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /><button data-testid="adj-retirar" className={CLASE_BOTON} disabled={motivo.trim().length < 5} onClick={() => retirar(retirando)}>Confirmar retiro</button></div>}
    {hist.length > 0 && <ul data-testid="adj-historial">{hist.map((h, i) => <li key={i}>{h.en} · {h.accion} · usuario {h.usuarioId}{h.motivo ? ` · ${h.motivo}` : ""}</li>)}</ul>}
  </section>;
}

export function AdjuntosPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Documentos de respaldo de Tesorería (laboratorio)" descripcion="Evidencia vinculada a vouchers, desembolsos e ingresos, con huella SHA-256 y verificación de integridad al descargar." tabs={["Documentos"]}>
    {ctx => <Adjuntos ctx={ctx} />}
  </LabShell>;
}
