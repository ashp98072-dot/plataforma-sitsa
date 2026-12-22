"use client";
import { useEffect, useState } from "react";
import { AutorizacionContenidoPanel } from "./autorizacion-contenido-panel";
import { LabShell, api, type ContextoLab } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, nuevaClave } from "./tesoreria-comun";

type Rol = { rol: string; estado: string; cuentaId: number | null; codigo: string | null; nombre: string | null };
type Cuenta = { id: number; codigo: string; nombre: string };
type Inv = { operaciones: { tipoEvento: string; escritor: string; reglaVigente: boolean; habilitada: boolean; roles: string[]; faltantes: { rol: string; motivo: string }[]; listoParaOperar: boolean; evidencia: { rol: string; autorizadoPor: number; accion: string }[] }[]; incompletas: number; aviso: string };
type Hist = { id: number; accion: string; anterior: number | null; nueva: number | null; vigenteDesde: string; motivo: string; hechoPor: number; autorizadoPor: number };

function Roles({ ctx }: { ctx: ContextoLab }) {
  const [roles, setRoles] = useState<Rol[]>([]), [cuentas, setCuentas] = useState<Cuenta[]>([]), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [sel, setSel] = useState(""), [cuentaId, setCuentaId] = useState(""), [vigente, setVigente] = useState(""), [motivo, setMotivo] = useState(""), [autId, setAutId] = useState(""), [clave, setClave] = useState(() => nuevaClave("rol"));
  const [hist, setHist] = useState<Hist[]>([]), [rev, setRev] = useState(""), [revVig, setRevVig] = useState(""), [revMotivo, setRevMotivo] = useState(""), [revAut, setRevAut] = useState(""), [revClave, setRevClave] = useState(() => nuevaClave("rev"));
  const base = `${ctx.raiz}/operaciones/roles-control`;
  const [inv, setInv] = useState<Inv | null>(null);
  const [ver, setVer] = useState(0), cargar = async () => setVer(v => v + 1);
  useEffect(() => {
    let vivo = true;
    api(`${base}?${ctx.q}`).then(d => { if (vivo) { setRoles(d.roles); setCuentas(d.cuentasValidas); } }).catch(e => { if (vivo) setError(e.message); });
    api(`${base}/inventario?${ctx.q}`).then(d => { if (vivo) setInv(d); }).catch(e => { if (vivo) setError(e.message); });
    return () => { vivo = false; };
  }, [base, ctx.q, ver]);
  const contenido = JSON.stringify({ rol: sel, cuentaId: Number(cuentaId), vigenteDesde: vigente, motivo: motivo.trim() });
  async function ejecutar() {
    setError(""); setOk("");
    try { const d = await api(`${base}/asignar?${ctx.q}`, { method: "POST", body: { rol: sel, cuentaId: Number(cuentaId), vigenteDesde: vigente, motivo, autorizacionId: Number(autId), clave } });
      setOk(d.repetido ? "Operación repetida: ya estaba aplicada." : `Rol ${sel} actualizado (historial #${d.historialId}).`); setClave(nuevaClave("rol")); setAutId(""); await cargar(); } catch (e) { setError(`${(e as { codigo?: string }).codigo ?? ""} ${(e as Error).message}`.trim()); }
  }
  const contenidoRev = JSON.stringify({ rol: rev, vigenteDesde: revVig, motivo: revMotivo.trim() });
  async function revocar() {
    setError(""); setOk("");
    try { const d = await api(`${base}/revocar?${ctx.q}`, { method: "POST", body: { rol: rev, vigenteDesde: revVig, motivo: revMotivo, autorizacionId: Number(revAut), clave: revClave } });
      setOk(d.repetido ? "Revocación repetida: ya estaba aplicada." : `Rol ${rev} revocado (historial #${d.historialId}).`); setRevClave(nuevaClave("rev")); setRevAut(""); setRev(""); await cargar(); } catch (e) { setError(`${(e as { codigo?: string }).codigo ?? ""} ${(e as Error).message}`.trim()); }
  }
  async function verHist(rol: string) { try { setHist((await api(`${base}/historial?${ctx.q}&rol=${encodeURIComponent(rol)}`)).historial); setSel(rol); } catch (e) { setError((e as Error).message); } }
  const pend = roles.filter(r => r.estado === "PENDIENTE").length;
  return <section className="space-y-3">
    <Aviso error={error} ok={ok} />
    {inv && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption data-testid="inv-resumen" className="pb-2 text-left">Inventario por operación: {inv.incompletas} operación(es) con configuración incompleta de {inv.operaciones.length}. {inv.aviso}</caption>
      <thead><tr>{["Operación", "Escritor propietario", "Roles requeridos", "Faltantes", "Listo", "Autorizó"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{inv.operaciones.map(o => <tr key={o.tipoEvento} data-testid={`inv-${o.tipoEvento}`} className="border-t border-[var(--border)]"><td className="p-2">{o.tipoEvento}</td><td className="p-2">{o.escritor}</td><td className="p-2">{o.roles.join(", ")}</td><td className="p-2">{o.faltantes.length ? o.faltantes.map(f => `${f.rol} (${f.motivo})`).join(", ") : "—"}</td><td className="p-2">{o.listoParaOperar ? "Sí" : "No"}</td><td className="p-2">{o.evidencia.map(e => `${e.rol}: usuario ${e.autorizadoPor}`).join("; ") || "—"}</td></tr>)}</tbody></table></div>}
    <p data-testid="roles-pendientes">{pend} rol(es) pendiente(s) de configuración de {roles.length}.</p>
    <div className={CLASE_TABLA}><table className="w-full text-left"><thead><tr><th className={CLASE_TH}>Rol</th><th className={CLASE_TH}>Estado</th><th className={CLASE_TH}>Cuenta</th><th /></tr></thead><tbody>
      {roles.map(r => <tr key={r.rol} data-testid={`rol-${r.rol}`}><td>{r.rol}</td><td>{r.estado}</td><td>{r.codigo ? `${r.codigo} — ${r.nombre}` : "—"}</td>
        <td><button className={CLASE_BOTON} onClick={() => setSel(r.rol)}>{r.estado === "PENDIENTE" ? "Configurar" : "Sustituir"}</button> {r.estado !== "PENDIENTE" && <button data-testid={`rol-revocar-${r.rol}`} className={CLASE_BOTON} onClick={() => setRev(r.rol)}>Revocar</button>} <button className={CLASE_BOTON} onClick={() => verHist(r.rol)}>Historial</button></td></tr>)}
    </tbody></table></div>
    {sel && <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>Preparar cambio del rol {sel}</legend>
      <label>Cuenta (solo activas e imputables) <select data-testid="rol-cuenta" className={CLASE_CAMPO} value={cuentaId} onChange={e => setCuentaId(e.target.value)}><option value="">Seleccionar</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}</select></label>
      <label> Vigencia desde <input data-testid="rol-vigencia" type="date" className={CLASE_CAMPO} value={vigente} onChange={e => setVigente(e.target.value)} /></label>
      <label className="block">Motivo <input data-testid="rol-motivo" className={`${CLASE_CAMPO} w-full`} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <label className="block">Contenido a entregar a quien autoriza <input data-testid="rol-contenido" readOnly className={`${CLASE_CAMPO} w-full font-mono text-sm`} value={contenido} /></label>
      <label>N.º de autorización de la segunda persona <input data-testid="rol-autorizacion" inputMode="numeric" className={CLASE_CAMPO} value={autId} onChange={e => setAutId(e.target.value)} /></label>
      <button data-testid="rol-ejecutar" className={CLASE_BOTON} disabled={!cuentaId || !vigente || motivo.trim().length < 5 || !autId} onClick={ejecutar}>Aplicar cambio autorizado</button>
    </fieldset>}
    {rev && <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>Preparar revocación del rol {rev}</legend>
      <p>Mientras el rol esté revocado, las operaciones que lo necesitan se detienen sin efectos parciales hasta que se asigne otra cuenta con autorización. Los asientos históricos no cambian.</p>
      <label> Vigencia desde <input data-testid="rev-vigencia" type="date" className={CLASE_CAMPO} value={revVig} onChange={e => setRevVig(e.target.value)} /></label>
      <label className="block">Motivo <input data-testid="rev-motivo" className={`${CLASE_CAMPO} w-full`} value={revMotivo} onChange={e => setRevMotivo(e.target.value)} /></label>
      <label className="block">Contenido a entregar a quien autoriza <input data-testid="rev-contenido" readOnly className={`${CLASE_CAMPO} w-full font-mono text-sm`} value={contenidoRev} /></label>
      <label>N.º de autorización de la segunda persona <input data-testid="rev-autorizacion" inputMode="numeric" className={CLASE_CAMPO} value={revAut} onChange={e => setRevAut(e.target.value)} /></label>
      <button data-testid="rev-ejecutar" className={CLASE_BOTON} disabled={!revVig || revMotivo.trim().length < 5 || !revAut} onClick={revocar}>Aplicar revocación autorizada</button>
    </fieldset>}
    {hist.length > 0 && <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="rol-historial"><thead><tr><th>#</th><th>Acción</th><th>Anterior</th><th>Nueva</th><th>Vigencia</th><th>Motivo</th><th>Preparó</th><th>Autorizó</th></tr></thead><tbody>
      {hist.map(h => <tr key={h.id}><td>{h.id}</td><td>{h.accion}</td><td>{h.anterior ?? "—"}</td><td>{h.nueva ?? "—"}</td><td>{h.vigenteDesde}</td><td>{h.motivo}</td><td>{h.hechoPor}</td><td>{h.autorizadoPor}</td></tr>)}
    </tbody></table></div>}
  </section>;
}

export function RolesCuentasPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Cuentas por rol (laboratorio)" descripcion="Configuración controlada de la cuenta que usa cada rol contable. Laboratorio sintético: no sustituye la política de Contabilidad. Un cambio lo prepara una persona y lo autoriza otra, con autorización fiscal vigente." tabs={["Roles", "Autorizar"]}>
    {(ctx, tab) => tab === "Roles" ? <Roles ctx={ctx} /> : <AutorizacionContenidoPanel ctx={ctx} operaciones={["A09_ROL", "A09_REVOCACION"]} />}
  </LabShell>;
}
