"use client";
import { useEffect, useState } from "react";
import { LabShell, api, type ContextoLab } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";

type Doc = { id: number; facturaId: number; entidadId: number; tipo: string; estado: string; codigo: string | null };
type Ejec = { id: number; entidadId: number | null; modo: string; limite: number; estado: string; resumen: Record<string, number> | null; error: string | null; iniciadoPor: number; iniciadoEn: string; finalizadoEn: string | null };
type Serie = { emisorId: number; ambiente: string; serie: string; documentos: number; anulados: number; numeroMin: number | null; numeroMax: number | null; huecosObservados: number; numerosNoNumericos: number };
const base = (c: ContextoLab) => `/api/empresas/${encodeURIComponent(c.slug)}/facturacion/fel-lab/reconciliacion`;
const err = (e: unknown) => `${(e as { codigo?: string }).codigo ?? ""} ${(e as Error).message}`.trim();

function Ejecucion({ ctx }: { ctx: ContextoLab }) {
  const [limite, setLimite] = useState("50"), [ult, setUlt] = useState<Ejec["resumen"]>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  async function ejecutar() {
    setError(""); setOk(""); setOcupado(true);
    try { const d = await api(`${base(ctx)}/ejecutar?${ctx.q}`, { method: "POST", body: { limite: Number(limite) } }); setUlt(d.resumen); setOk(`Ejecución #${d.ejecucionId} ${d.estado}.`); } catch (e) { setError(err(e)); } finally { setOcupado(false); }
  }
  return <section className="space-y-3">
    <Aviso error={error} ok={ok} />
    <p>Consulta al proveedor SIMULADO el estado de los documentos pendientes o inciertos y recupera XML faltantes. Nunca reenvía ni certifica de nuevo. Solo laboratorio: no se conecta a INFILE.</p>
    <label>Lote (1–200) <input data-testid="rec-limite" inputMode="numeric" className={CLASE_CAMPO} value={limite} onChange={e => setLimite(e.target.value)} /></label>
    <button data-testid="rec-ejecutar" className={CLASE_BOTON} disabled={ocupado} onClick={ejecutar}>Ejecutar reconciliación</button>
    {ult && <dl data-testid="rec-resumen" className="grid grid-cols-2 gap-1 sm:grid-cols-4">{Object.entries(ult).map(([k, v]) => <div key={k}><dt className="text-sm">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>}
  </section>;
}
function Inciertos({ ctx }: { ctx: ContextoLab }) {
  const [d, setD] = useState<{ inciertos: Doc[]; certificadosSinXml: Doc[] } | null>(null), [error, setError] = useState("");
  useEffect(() => { let v = true; api(`${base(ctx)}/inciertos?${ctx.q}`).then(x => { if (v) setD(x); }).catch(e => { if (v) setError(err(e)); }); return () => { v = false; }; }, [ctx]);
  const tabla = (t: string, f: Doc[]) => <div className={CLASE_TABLA}><h3 className="font-medium">{t} ({f.length})</h3><table className="w-full text-left"><thead><tr><th className={CLASE_TH}>Documento</th><th className={CLASE_TH}>Factura</th><th className={CLASE_TH}>Tipo</th><th className={CLASE_TH}>Estado</th><th className={CLASE_TH}>Código</th></tr></thead><tbody>{f.map(x => <tr key={x.id}><td>{x.id}</td><td>{x.facturaId}</td><td>{x.tipo}</td><td>{x.estado}</td><td>{x.codigo ?? "—"}</td></tr>)}</tbody></table></div>;
  return <section className="space-y-3" data-testid="rec-inciertos"><Aviso error={error} ok="" />{d && <>{tabla("Documentos pendientes o inciertos", d.inciertos)}{tabla("Certificados sin XML", d.certificadosSinXml)}</>}</section>;
}
function Historial({ ctx }: { ctx: ContextoLab }) {
  const [h, setH] = useState<Ejec[]>([]), [error, setError] = useState("");
  useEffect(() => { let v = true; api(`${base(ctx)}/historial?${ctx.q}`).then(x => { if (v) setH(x.historial); }).catch(e => { if (v) setError(err(e)); }); return () => { v = false; }; }, [ctx]);
  return <section className="space-y-3"><Aviso error={error} ok="" /><div className={CLASE_TABLA}><table className="w-full text-left" data-testid="rec-historial"><thead><tr><th className={CLASE_TH}>#</th><th className={CLASE_TH}>Modo</th><th className={CLASE_TH}>Lote</th><th className={CLASE_TH}>Estado</th><th className={CLASE_TH}>Resumen</th><th className={CLASE_TH}>Inicio</th><th className={CLASE_TH}>Fin</th></tr></thead><tbody>
    {h.map(x => <tr key={x.id}><td>{x.id}</td><td>{x.modo}</td><td>{x.limite}</td><td>{x.estado}{x.error ? ` (${x.error})` : ""}</td><td>{x.resumen ? `rev ${x.resumen.revisados} · cert ${x.resumen.certificados} · inc ${x.resumen.siguenInciertos}` : "—"}</td><td>{x.iniciadoEn}</td><td>{x.finalizadoEn ?? "—"}</td></tr>)}</tbody></table></div></section>;
}
function Programa({ ctx }: { ctx: ContextoLab }) {
  const [iv, setIv] = useState("60"), [lim, setLim] = useState("50"), [hab, setHab] = useState(false), [error, setError] = useState(""), [ok, setOk] = useState("");
  useEffect(() => { let v = true; api(`${base(ctx)}/programa?${ctx.q}`).then(x => { if (v && x.programa) { setIv(String(x.programa.intervaloMinutos)); setLim(String(x.programa.limite)); setHab(x.programa.habilitado); } }).catch(e => { if (v) setError(err(e)); }); return () => { v = false; }; }, [ctx]);
  async function guardar() { setError(""); setOk(""); try { await api(`${base(ctx)}/programa?${ctx.q}`, { method: "POST", body: { intervaloMinutos: Number(iv), limite: Number(lim), habilitado: hab } }); setOk("Programa guardado. Un planificador externo debe invocar la ejecución planificada; no hay ejecución automática dentro de la aplicación."); } catch (e) { setError(err(e)); } }
  return <section className="space-y-3"><Aviso error={error} ok={ok} />
    <label>Intervalo (minutos, 5–1440) <input data-testid="prog-intervalo" className={CLASE_CAMPO} value={iv} onChange={e => setIv(e.target.value)} /></label>
    <label> Lote <input data-testid="prog-limite" className={CLASE_CAMPO} value={lim} onChange={e => setLim(e.target.value)} /></label>
    <label><input data-testid="prog-habilitado" type="checkbox" checked={hab} onChange={e => setHab(e.target.checked)} /> Habilitado</label>
    <button data-testid="prog-guardar" className={CLASE_BOTON} onClick={guardar}>Guardar programa</button></section>;
}
function Numeraciones({ ctx }: { ctx: ContextoLab }) {
  const [s, setS] = useState<Serie[] | null>(null), [error, setError] = useState("");
  useEffect(() => { let v = true; api(`${base(ctx)}/numeracion?${ctx.q}`).then(x => { if (v) setS(x.series); }).catch(e => { if (v) setError(err(e)); }); return () => { v = false; }; }, [ctx]);
  return <section className="space-y-3"><Aviso error={error} ok="" /><p>Numeración que entrega el certificador simulado. Solo lectura: la aplicación no asigna números ni define correlativos continuos; los huecos son los observados.</p>
    <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="rec-numeraciones"><thead><tr><th className={CLASE_TH}>Emisor</th><th className={CLASE_TH}>Ambiente</th><th className={CLASE_TH}>Serie</th><th className={CLASE_TH}>Documentos</th><th className={CLASE_TH}>Anulados</th><th className={CLASE_TH}>Rango</th><th className={CLASE_TH}>Huecos observados</th></tr></thead><tbody>
      {(s ?? []).map(x => <tr key={`${x.emisorId}${x.ambiente}${x.serie}`}><td>{x.emisorId}</td><td>{x.ambiente}</td><td>{x.serie}</td><td>{x.documentos}</td><td>{x.anulados}</td><td>{x.numeroMin ?? "—"} – {x.numeroMax ?? "—"}</td><td>{x.huecosObservados}</td></tr>)}</tbody></table></div></section>;
}

export function ReconciliacionFiscalPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Reconciliación y numeración fiscal (laboratorio)" descripcion="Operación controlada con el proveedor fiscal SIMULADO: consulta documentos inciertos, recupera XML faltantes y muestra la numeración recibida. No emite, no reenvía y no usa INFILE." tabs={["Ejecución", "Inciertos", "Historial", "Programa", "Numeraciones"]}>
    {(ctx, tab) => tab === "Ejecución" ? <Ejecucion ctx={ctx} /> : tab === "Inciertos" ? <Inciertos ctx={ctx} /> : tab === "Historial" ? <Historial ctx={ctx} /> : tab === "Programa" ? <Programa ctx={ctx} /> : <Numeraciones ctx={ctx} />}
  </LabShell>;
}
