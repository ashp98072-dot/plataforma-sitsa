"use client";
import { useEffect, useState } from "react";
import { AutorizacionContenidoPanel } from "./autorizacion-contenido-panel";
import { LabShell, api, type ContextoLab } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, fmtMonto, nuevaClave } from "./tesoreria-comun";

/** Lista SINTÉTICA de tipos (la valida el servidor); los tipos definitivos los define Contabilidad. */
const TIPOS = ["RECLASIFICACION", "CORRECCION_ERROR", "PROVISION", "REGULARIZACION"];
type Cuenta = { id: number; codigo: string; nombre: string };
type Ajuste = { id: number; tipo: string; fecha: string; motivo: string; respaldoRef: string; asientoId: number | null; estado: string; reversoAsientoId: number | null; creadoPor: number; autorizadoPor: number };
type Linea = { cuentaId: string; debe: string; haber: string };
const num = (v: string) => (v.trim() === "" ? 0 : Number(v));

function Ajustes({ ctx }: { ctx: ContextoLab }) {
  const [cuentas, setCuentas] = useState<Cuenta[]>([]), [lista, setLista] = useState<Ajuste[]>([]), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [tipo, setTipo] = useState(TIPOS[0]), [fecha, setFecha] = useState(""), [motivo, setMotivo] = useState(""), [respaldo, setRespaldo] = useState(""), [sha, setSha] = useState(""), [autId, setAutId] = useState(""), [clave, setClave] = useState(() => nuevaClave("aj"));
  const [lineas, setLineas] = useState<Linea[]>([{ cuentaId: "", debe: "", haber: "" }, { cuentaId: "", debe: "", haber: "" }]);
  const [rev, setRev] = useState<number | null>(null), [revFecha, setRevFecha] = useState(""), [revMotivo, setRevMotivo] = useState(""), [revAut, setRevAut] = useState("");
  const base = `${ctx.raiz}/operaciones`;
  const [ver, setVer] = useState(0), cargar = async () => setVer(v => v + 1);
  useEffect(() => {
    let vivo = true;
    Promise.all([api(`${base}/roles-control?${ctx.q}`), api(`${base}/ajustes?${ctx.q}`)]).then(([r, a]) => { if (vivo) { setCuentas(r.cuentasValidas); setLista(a.ajustes); } }).catch(e => { if (vivo) setError(e.message); });
    return () => { vivo = false; };
  }, [base, ctx.q, ver]);
  const totD = lineas.reduce((s, l) => s + num(l.debe), 0), totH = lineas.reduce((s, l) => s + num(l.haber), 0), cuadra = Math.abs(totD - totH) < 0.005 && totD > 0;
  const cuerpo = { tipo, fecha, motivo: motivo.trim(), respaldoRef: respaldo.trim(), ...(sha.trim() ? { respaldoSha256: sha.trim().toLowerCase() } : {}), lineas: lineas.map(l => ({ cuentaId: Number(l.cuentaId), debe: num(l.debe), haber: num(l.haber) })) };
  const setL = (i: number, k: keyof Linea, v: string) => setLineas(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  async function registrar() {
    setError(""); setOk("");
    try { const d = await api(`${base}/ajustes?${ctx.q}`, { method: "POST", body: { ...cuerpo, autorizacionId: Number(autId), clave } }); setOk(d.repetido ? "Ajuste ya registrado (repetido)." : `Ajuste #${d.ajusteId} registrado con asiento #${d.asientoId}.`); setClave(nuevaClave("aj")); setAutId(""); await cargar(); } catch (e) { setError(`${(e as { codigo?: string }).codigo ?? ""} ${(e as Error).message}`.trim()); }
  }
  async function revertir() {
    setError(""); setOk("");
    try { const d = await api(`${base}/ajustes/revertir?${ctx.q}`, { method: "POST", body: { ajusteId: rev, fecha: revFecha, motivo: revMotivo.trim(), autorizacionId: Number(revAut) } }); setOk(`Ajuste #${rev} revertido con contra-asiento #${d.reversoAsientoId}.`); setRev(null); setRevAut(""); await cargar(); } catch (e) { setError(`${(e as { codigo?: string }).codigo ?? ""} ${(e as Error).message}`.trim()); }
  }
  return <section className="space-y-4">
    <Aviso error={error} ok={ok} />
    <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>Preparar ajuste</legend>
      <label>Tipo <select data-testid="aj-tipo" className={CLASE_CAMPO} value={tipo} onChange={e => setTipo(e.target.value)}>{TIPOS.map(t => <option key={t}>{t}</option>)}</select></label>
      <label> Fecha <input data-testid="aj-fecha" type="date" className={CLASE_CAMPO} value={fecha} onChange={e => setFecha(e.target.value)} /></label>
      <label className="block">Motivo <input data-testid="aj-motivo" className={`${CLASE_CAMPO} w-full`} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <label>Documento de respaldo <input data-testid="aj-respaldo" className={CLASE_CAMPO} value={respaldo} onChange={e => setRespaldo(e.target.value)} /></label>
      <label> SHA-256 del respaldo (opcional) <input data-testid="aj-sha" className={`${CLASE_CAMPO} font-mono`} value={sha} onChange={e => setSha(e.target.value)} /></label>
      <table className="w-full text-left"><thead><tr><th>Cuenta (imputables)</th><th>Debe</th><th>Haber</th><th /></tr></thead><tbody>
        {lineas.map((l, i) => <tr key={i}><td><select aria-label={`Cuenta ${i + 1}`} data-testid={`aj-cuenta-${i}`} className={CLASE_CAMPO} value={l.cuentaId} onChange={e => setL(i, "cuentaId", e.target.value)}><option value="">Seleccionar</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}</select></td>
          <td><input aria-label={`Debe ${i + 1}`} data-testid={`aj-debe-${i}`} inputMode="decimal" className={CLASE_CAMPO} value={l.debe} onChange={e => setL(i, "debe", e.target.value)} /></td>
          <td><input aria-label={`Haber ${i + 1}`} data-testid={`aj-haber-${i}`} inputMode="decimal" className={CLASE_CAMPO} value={l.haber} onChange={e => setL(i, "haber", e.target.value)} /></td>
          <td>{lineas.length > 2 && <button className={CLASE_BOTON} onClick={() => setLineas(ls => ls.filter((_, j) => j !== i))}>Quitar</button>}</td></tr>)}
      </tbody></table>
      <button className={CLASE_BOTON} onClick={() => setLineas(ls => [...ls, { cuentaId: "", debe: "", haber: "" }])}>Agregar línea</button>
      <p data-testid="aj-cuadre" role="status">Debe {fmtMonto(totD.toFixed(2))} · Haber {fmtMonto(totH.toFixed(2))} · {cuadra ? "Cuadra" : "No cuadra"}</p>
      <label className="block">Contenido a entregar a quien autoriza <input data-testid="aj-contenido" readOnly className={`${CLASE_CAMPO} w-full font-mono text-sm`} value={JSON.stringify(cuerpo)} /></label>
      <label>N.º de autorización de la segunda persona <input data-testid="aj-autorizacion" inputMode="numeric" className={CLASE_CAMPO} value={autId} onChange={e => setAutId(e.target.value)} /></label>
      <button data-testid="aj-registrar" className={CLASE_BOTON} disabled={!cuadra || !fecha || motivo.trim().length < 10 || respaldo.trim().length < 3 || !autId || lineas.some(l => !l.cuentaId)} onClick={registrar}>Ejecutar ajuste autorizado</button>
    </fieldset>
    <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="aj-lista"><thead><tr><th className={CLASE_TH}>#</th><th className={CLASE_TH}>Tipo</th><th className={CLASE_TH}>Fecha</th><th className={CLASE_TH}>Motivo</th><th className={CLASE_TH}>Respaldo</th><th className={CLASE_TH}>Asiento</th><th className={CLASE_TH}>Contra-asiento</th><th className={CLASE_TH}>Preparó / Autorizó</th><th className={CLASE_TH}>Estado</th><th /></tr></thead><tbody>
      {lista.map(a => <tr key={a.id}><td>{a.id}</td><td>{a.tipo}</td><td>{a.fecha}</td><td>{a.motivo}</td><td>{a.respaldoRef}</td><td>{a.asientoId ?? "—"}</td><td>{a.reversoAsientoId ?? "—"}</td><td>{a.creadoPor} / {a.autorizadoPor}</td><td>{a.estado}</td>
        <td>{a.estado === "VIGENTE" && <button className={CLASE_BOTON} onClick={() => setRev(a.id)}>Revertir</button>}</td></tr>)}
    </tbody></table></div>
    {rev !== null && <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>Revertir el ajuste #{rev} con contra-asiento</legend>
      <label>Fecha del reverso <input data-testid="rev-fecha" type="date" className={CLASE_CAMPO} value={revFecha} onChange={e => setRevFecha(e.target.value)} /></label>
      <label className="block">Motivo <input data-testid="rev-motivo" className={`${CLASE_CAMPO} w-full`} value={revMotivo} onChange={e => setRevMotivo(e.target.value)} /></label>
      <label className="block">Contenido a entregar a quien autoriza <input data-testid="rev-contenido" readOnly className={`${CLASE_CAMPO} w-full font-mono text-sm`} value={JSON.stringify({ ajusteId: rev, fecha: revFecha, motivo: revMotivo.trim() })} /></label>
      <label>N.º de autorización <input data-testid="rev-autorizacion" inputMode="numeric" className={CLASE_CAMPO} value={revAut} onChange={e => setRevAut(e.target.value)} /></label>
      <button data-testid="rev-ejecutar" className={CLASE_BOTON} disabled={!revFecha || revMotivo.trim().length < 10 || !revAut} onClick={revertir}>Ejecutar reverso autorizado</button>
    </fieldset>}
  </section>;
}

export function AjustesPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Ajustes contables (laboratorio)" descripcion="Ajustes con motivo, respaldo y autorización de una segunda persona; nunca sobre cuentas de control y solo en períodos abiertos. Los tipos son sintéticos hasta que Contabilidad defina los definitivos." tabs={["Ajustes", "Autorizar"]}>
    {(ctx, tab) => tab === "Ajustes" ? <Ajustes ctx={ctx} /> : <AutorizacionContenidoPanel ctx={ctx} operaciones={["B14_AJUSTE", "B14_REVERSO"]} />}
  </LabShell>;
}
