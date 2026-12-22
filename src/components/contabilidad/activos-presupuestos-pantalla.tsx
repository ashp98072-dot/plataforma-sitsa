"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Activos", "Depreciación", "Presupuestos", "Ejecución", "Variaciones"] as const;
const hoy = () => new Date().toISOString().slice(0, 10);
type Activo = { id: number; codigo: string; descripcion: string; categoria: string; ubicacion: string; fechaAdquisicion: string; costo: string; moneda: string; estado: string };
type Presupuesto = { id: number; codigo: string; nombre: string; ejercicio: number; estado: string; control: string; total: string };
const msg = (x: unknown) => (x as Error).message;

export function ActivosPresupuestosPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Activos fijos y presupuestos" tabs={TABS} descripcion="Laboratorio con datos sintéticos. Las reglas de depreciación son configurables y NO están aprobadas; el cálculo no genera asientos. El presupuesto es informativo y no bloquea operaciones.">
    {(ctx, tab) => tab === "Activos" ? <Activos ctx={ctx} /> : tab === "Depreciación" ? <Depreciacion ctx={ctx} /> : tab === "Presupuestos" ? <Presupuestos ctx={ctx} /> : tab === "Ejecución" ? <Ejecucion ctx={ctx} /> : <Variaciones ctx={ctx} />}
  </LabShell>;
}

function Activos({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/activos-presupuestos/activos`, [l, setL] = useState<Activo[]>([]), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ codigo: "", descripcion: "", categoria: "", ubicacion: "", fechaAdquisicion: hoy(), costo: "", moneda: "GTQ" });
  const [mov, setMov] = useState({ id: "", ubicacion: "", monto: "", motivo: "" });
  const cargar = useCallback(() => api(`${base}?${ctx.q}`).then(d => setL(d.activos)).catch(e => setError(e.message)), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const crear = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { await api(`${base}?${ctx.q}`, { method: "POST", body: f }); await cargar(); setOk(`Activo ${f.codigo.trim().toUpperCase()} registrado.`); } catch (x) { setError(msg(x)); } };
  const accion = (ruta: string, body: unknown, texto: string) => async () => { setError(""); setOk(""); try { await api(`${base}/${mov.id}/${ruta}?${ctx.q}`, { method: "POST", body }); await cargar(); setOk(texto); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4">
    <Aviso error={error} ok={ok} />
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={crear} aria-label="Registrar activo">
      {([["codigo", "Código del activo"], ["descripcion", "Descripción"], ["categoria", "Categoría"], ["ubicacion", "Ubicación"], ["costo", "Costo"], ["moneda", "Moneda"]] as const).map(([k, t]) => <label key={k}>{t} <input className={CLASE_CAMPO} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} required /></label>)}
      <label>Fecha de adquisición <input type="date" className={CLASE_CAMPO} value={f.fechaAdquisicion} onChange={e => setF({ ...f, fechaAdquisicion: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Registrar activo</button>
    </form>
    <fieldset className="grid max-w-xl gap-2 print:hidden"><legend>Movimientos del activo</legend>
      <label>Activo <select aria-label="Activo del movimiento" className={CLASE_CAMPO} value={mov.id} onChange={e => setMov({ ...mov, id: e.target.value })}><option value="">Seleccionar</option>{l.filter(a => a.estado === "ACTIVO").map(a => <option key={a.id} value={a.id}>{a.codigo}</option>)}</select></label>
      <label>Nueva ubicación <input className={CLASE_CAMPO} value={mov.ubicacion} onChange={e => setMov({ ...mov, ubicacion: e.target.value })} /></label>
      <label>Monto de la mejora <input className={CLASE_CAMPO} value={mov.monto} onChange={e => setMov({ ...mov, monto: e.target.value })} /></label>
      <label>Motivo o descripción <input className={CLASE_CAMPO} value={mov.motivo} onChange={e => setMov({ ...mov, motivo: e.target.value })} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={CLASE_BOTON} disabled={!mov.id} onClick={accion("traslado", { ubicacion: mov.ubicacion, fecha: hoy() }, "Traslado registrado.")}>Trasladar</button>
        <button type="button" className={CLASE_BOTON} disabled={!mov.id} onClick={accion("mejora", { monto: mov.monto, fecha: hoy(), descripcion: mov.motivo }, "Mejora registrada.")}>Registrar mejora</button>
        <button type="button" className={CLASE_BOTON} disabled={!mov.id} onClick={accion("baja", { fecha: hoy(), motivo: mov.motivo }, "Baja registrada.")}>Dar de baja</button>
      </div>
    </fieldset>
    <ReporteOrigen ctx={ctx} activos={l} />
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Activos de la entidad</caption>
      <thead><tr>{["Código", "Descripción", "Categoría", "Ubicación", "Adquisición", "Costo", "Moneda", "Estado"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{l.map(a => <tr key={a.id} className="border-t border-[var(--border)]"><td className="p-2">{a.codigo}</td><td className="p-2">{a.descripcion}</td><td className="p-2">{a.categoria}</td><td className="p-2">{a.ubicacion}</td><td className="p-2">{a.fechaAdquisicion}</td><td className={`p-2 ${CLASE_NUM}`}>{a.costo}</td><td className="p-2">{a.moneda}</td><td className="p-2">{a.estado}</td></tr>)}
        {!l.length && <tr><td className="p-2" colSpan={8}>Sin activos registrados.</td></tr>}</tbody></table></div>
  </div>;
}

type Regla = { categoria: string; metodo: string; vidaMeses: number; residual: string; inicioEn: string; aprobada: boolean };
type Dep = { aviso: string; hasta: string; lineas: { codigo: string; categoria: string; moneda: string; costo: string; depreciacionAcumulada: string; valorEnLibros: string; mesesTranscurridos: number }[]; sinRegla: { codigo: string }[]; totalesPorMoneda: { moneda: string; costo: string; depreciacionAcumulada: string; valorEnLibros: string }[] };
function Depreciacion({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/activos-presupuestos/activos`, [reglas, setR] = useState<Regla[]>([]), [dep, setDep] = useState<Dep | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ categoria: "", metodo: "LINEA_RECTA", vidaMeses: "60", residual: "0", inicioEn: "MES_ADQUISICION" }), [hasta, setHasta] = useState(hoy());
  const cargar = useCallback(() => api(`${base}/reglas?${ctx.q}`).then(d => setR(d.reglas)).catch(e => setError(e.message)), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const guardar = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { await api(`${base}/reglas?${ctx.q}`, { method: "PUT", body: { ...f, vidaMeses: Number(f.vidaMeses) } }); await cargar(); setOk(`Regla de ${f.categoria} guardada (no aprobada).`); } catch (x) { setError(msg(x)); } };
  const calcular = async () => { setError(""); setOk(""); try { const d = await api(`${base}/depreciacion?hasta=${hasta}&${ctx.q}`); setDep(d.depreciacion); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4">
    <Aviso error={error} ok={ok} />
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={guardar} aria-label="Regla de depreciación">
      <label>Categoría <input className={CLASE_CAMPO} value={f.categoria} onChange={e => setF({ ...f, categoria: e.target.value })} required /></label>
      <label>Método <select className={CLASE_CAMPO} value={f.metodo} onChange={e => setF({ ...f, metodo: e.target.value })}><option value="LINEA_RECTA">Línea recta (laboratorio)</option><option value="SIN_DEPRECIACION">Sin depreciación</option></select></label>
      <label>Vida útil en meses <input className={CLASE_CAMPO} value={f.vidaMeses} onChange={e => setF({ ...f, vidaMeses: e.target.value })} required /></label>
      <label>Valor residual <input className={CLASE_CAMPO} value={f.residual} onChange={e => setF({ ...f, residual: e.target.value })} required /></label>
      <label>Inicio <select className={CLASE_CAMPO} value={f.inicioEn} onChange={e => setF({ ...f, inicioEn: e.target.value })}><option value="MES_ADQUISICION">Mes de adquisición</option><option value="MES_SIGUIENTE">Mes siguiente</option></select></label>
      <button className={CLASE_BOTON} type="submit">Guardar regla</button>
    </form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Reglas configuradas</caption>
      <thead><tr>{["Categoría", "Método", "Vida (meses)", "Residual", "Inicio", "Aprobada"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{reglas.map(r => <tr key={r.categoria} className="border-t border-[var(--border)]"><td className="p-2">{r.categoria}</td><td className="p-2">{r.metodo}</td><td className="p-2">{r.vidaMeses}</td><td className={`p-2 ${CLASE_NUM}`}>{r.residual}</td><td className="p-2">{r.inicioEn}</td><td className="p-2">{r.aprobada ? "Sí" : "No"}</td></tr>)}
        {!reglas.length && <tr><td className="p-2" colSpan={6}>Sin reglas configuradas.</td></tr>}</tbody></table></div>
    <div className="flex flex-wrap items-end gap-2 print:hidden"><label>Fecha de corte <input type="date" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <button type="button" className={CLASE_BOTON} onClick={calcular}>Calcular depreciación</button>
      <a className={CLASE_BOTON} href={`${base}/depreciacion?hasta=${hasta}&formato=csv&${ctx.q}`}>Exportar CSV</a>
      <button type="button" className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
    {dep && <div className="space-y-2"><p role="status">{dep.aviso}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Depreciación al {dep.hasta}</caption>
        <thead><tr>{["Código", "Categoría", "Moneda", "Costo", "Meses", "Depreciación acumulada", "Valor en libros"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{dep.lineas.map(x => <tr key={x.codigo} className="border-t border-[var(--border)]"><td className="p-2">{x.codigo}</td><td className="p-2">{x.categoria}</td><td className="p-2">{x.moneda}</td><td className={`p-2 ${CLASE_NUM}`}>{x.costo}</td><td className="p-2">{x.mesesTranscurridos}</td><td className={`p-2 ${CLASE_NUM}`}>{x.depreciacionAcumulada}</td><td className={`p-2 ${CLASE_NUM}`}>{x.valorEnLibros}</td></tr>)}</tbody>
        <tfoot>{dep.totalesPorMoneda.map(t => <tr key={t.moneda} className="border-t font-semibold"><td className="p-2" colSpan={3}>Total {t.moneda}</td><td className={`p-2 ${CLASE_NUM}`}>{t.costo}</td><td />{<td className={`p-2 ${CLASE_NUM}`}>{t.depreciacionAcumulada}</td>}<td className={`p-2 ${CLASE_NUM}`}>{t.valorEnLibros}</td></tr>)}</tfoot></table></div>
      {dep.sinRegla.length > 0 && <p role="alert">Sin regla configurada: {dep.sinRegla.map(s => s.codigo).join(", ")}</p>}</div>}
  </div>;
}

function usePres(ctx: ContextoLab) {
  const base = `${ctx.raiz}/activos-presupuestos/presupuestos`, [l, setL] = useState<Presupuesto[]>([]), [error, setError] = useState("");
  const cargar = useCallback(() => api(`${base}?${ctx.q}`).then(d => setL(d.presupuestos)).catch(e => setError(e.message)), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  return { base, l, cargar, error };
}
function Presupuestos({ ctx }: { ctx: ContextoLab }) {
  const { base, l, cargar, error: e0 } = usePres(ctx), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ codigo: "", nombre: "", ejercicio: String(new Date().getFullYear()), control: "NINGUNO" }), [ln, setLn] = useState({ id: "", cuentaId: "", mes: "1", monto: "" });
  const crear = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { await api(`${base}?${ctx.q}`, { method: "POST", body: { ...f, ejercicio: Number(f.ejercicio) } }); await cargar(); setOk(`Presupuesto ${f.codigo.trim().toUpperCase()} creado en borrador.`); } catch (x) { setError(msg(x)); } };
  const lineas = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { const r = await api(`${base}/${ln.id}/lineas?${ctx.q}`, { method: "PUT", body: { lineas: [{ cuentaId: Number(ln.cuentaId), mes: Number(ln.mes), monto: ln.monto }] } }); await cargar(); setOk(`Líneas guardadas (total ${r.total}).`); } catch (x) { setError(msg(x)); } };
  const avanzar = (id: number, estado: string) => async () => { setError(""); setOk(""); try { await api(`${base}/${id}/estado?${ctx.q}`, { method: "PUT", body: { estado } }); await cargar(); setOk(`Presupuesto en estado ${estado}.`); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4">
    <Aviso error={error || e0} ok={ok} />
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={crear} aria-label="Crear presupuesto">
      <label>Código del presupuesto <input className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} required /></label>
      <label>Nombre del presupuesto <input className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></label>
      <label>Ejercicio <input className={CLASE_CAMPO} value={f.ejercicio} onChange={e => setF({ ...f, ejercicio: e.target.value })} required /></label>
      <label>Control <select className={CLASE_CAMPO} value={f.control} onChange={e => setF({ ...f, control: e.target.value })}><option value="NINGUNO">Ninguno</option><option value="ADVERTENCIA">Advertencia (informativa)</option></select></label>
      <button className={CLASE_BOTON} type="submit">Crear presupuesto</button>
    </form>
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={lineas} aria-label="Definir líneas">
      <label>Presupuesto <select aria-label="Presupuesto de las líneas" className={CLASE_CAMPO} value={ln.id} onChange={e => setLn({ ...ln, id: e.target.value })} required><option value="">Seleccionar</option>{l.filter(p => p.estado === "BORRADOR").map(p => <option key={p.id} value={p.id}>{p.codigo}</option>)}</select></label>
      <label>Id de cuenta (ingreso/gasto) <input className={CLASE_CAMPO} value={ln.cuentaId} onChange={e => setLn({ ...ln, cuentaId: e.target.value })} required /></label>
      <label>Mes <input className={CLASE_CAMPO} value={ln.mes} onChange={e => setLn({ ...ln, mes: e.target.value })} required /></label>
      <label>Monto presupuestado <input className={CLASE_CAMPO} value={ln.monto} onChange={e => setLn({ ...ln, monto: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Reemplazar líneas</button>
    </form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Presupuestos de la entidad</caption>
      <thead><tr>{["Código", "Nombre", "Ejercicio", "Estado", "Control", "Total", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{l.map(p => <tr key={p.id} className="border-t border-[var(--border)]"><td className="p-2">{p.codigo}</td><td className="p-2">{p.nombre}</td><td className="p-2">{p.ejercicio}</td><td className="p-2">{p.estado}</td><td className="p-2">{p.control}</td><td className={`p-2 ${CLASE_NUM}`}>{p.total}</td>
        <td className="p-2 print:hidden">{p.estado === "BORRADOR" ? <button className={CLASE_BOTON} onClick={avanzar(p.id, "VIGENTE")}>Dejar vigente {p.codigo}</button> : p.estado === "VIGENTE" ? <button className={CLASE_BOTON} onClick={avanzar(p.id, "CERRADO")}>Cerrar {p.codigo}</button> : null}</td></tr>)}
        {!l.length && <tr><td className="p-2" colSpan={7}>Sin presupuestos.</td></tr>}</tbody></table></div>
  </div>;
}

type Ej = { aviso: string; hastaMes: number; presupuesto: { codigo: string }; lineas: { cuenta: string; grupo: string; presupuestado: string; registrado: string; diferencia: string; excedido: boolean }[]; totales: { presupuestado: string; registrado: string; diferencia: string }; advertencias: string[] };
function Ejecucion({ ctx }: { ctx: ContextoLab }) {
  const { base, l, error: e0 } = usePres(ctx), [id, setId] = useState(""), [mes, setMes] = useState("12"), [r, setR] = useState<Ej | null>(null), [error, setError] = useState("");
  const ver = async () => { setError(""); try { const d = await api(`${base}/${id}/ejecucion?mes=${mes}&${ctx.q}`); setR(d.ejecucion); } catch (x) { setError(msg(x)); } };
  const [tz, setTz] = useState({ cuenta: "", mes: "1" }), [tr, setTr] = useState<{ grupo: string; total: string; partidas: { asientoId: number; numero: string; fecha: string; glosa: string; monto: string }[] } | null>(null);
  const trazar = async () => { setError(""); try { const d = await api(`${base}/${id}/trazabilidad?cuenta=${tz.cuenta}&mes=${tz.mes}&${ctx.q}`); setTr(d.trazabilidad); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4">
    <Aviso error={error || e0} ok="" />
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Presupuesto a comparar <select aria-label="Presupuesto a comparar" className={CLASE_CAMPO} value={id} onChange={e => setId(e.target.value)}><option value="">Seleccionar</option>{l.map(p => <option key={p.id} value={p.id}>{p.codigo}</option>)}</select></label>
      <label>Hasta el mes <input className={CLASE_CAMPO} value={mes} onChange={e => setMes(e.target.value)} /></label>
      <button type="button" className={CLASE_BOTON} disabled={!id} onClick={ver}>Comparar</button>
      {id && <a className={CLASE_BOTON} href={`${base}/${id}/ejecucion?mes=${mes}&formato=csv&${ctx.q}`}>Exportar CSV</a>}
      <button type="button" className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
    {r && <div className="space-y-2"><p role="status">{r.aviso}</p>{r.advertencias.map(a => <p key={a} role="alert">{a}</p>)}
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Presupuesto {r.presupuesto.codigo} hasta el mes {r.hastaMes}</caption>
        <thead><tr>{["Cuenta", "Grupo", "Presupuestado", "Registrado", "Diferencia"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{r.lineas.map(x => <tr key={x.cuenta} className="border-t border-[var(--border)]"><td className="p-2">{x.cuenta}</td><td className="p-2">{x.grupo}</td><td className={`p-2 ${CLASE_NUM}`}>{x.presupuestado}</td><td className={`p-2 ${CLASE_NUM}`}>{x.registrado}</td><td className={`p-2 ${CLASE_NUM}`}>{x.diferencia}</td></tr>)}</tbody>
        <tfoot><tr className="border-t font-semibold"><td className="p-2" colSpan={2}>Total</td><td className={`p-2 ${CLASE_NUM}`}>{r.totales.presupuestado}</td><td className={`p-2 ${CLASE_NUM}`}>{r.totales.registrado}</td><td className={`p-2 ${CLASE_NUM}`}>{r.totales.diferencia}</td></tr></tfoot></table></div></div>}
    <fieldset className="flex flex-wrap items-end gap-2 print:hidden"><legend>Trazabilidad del importe real (MIL-CONSOL-16)</legend>
      <label>Id de cuenta <input data-testid="pres-tz-cuenta" className={CLASE_CAMPO} value={tz.cuenta} onChange={e => setTz({ ...tz, cuenta: e.target.value })} /></label>
      <label>Mes <input data-testid="pres-tz-mes" className={CLASE_CAMPO} value={tz.mes} onChange={e => setTz({ ...tz, mes: e.target.value })} /></label>
      <button type="button" data-testid="pres-tz-ver" className={CLASE_BOTON} disabled={!id || !tz.cuenta} onClick={trazar}>Ver partidas del importe real</button></fieldset>
    {tr && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left" data-testid="pres-tz-total">Partidas ({tr.grupo}) · total {tr.total}</caption>
      <thead><tr>{["Asiento", "Fecha", "Glosa", "Monto"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="pres-tz">{tr.partidas.map((x, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{x.numero}</td><td className="p-2">{x.fecha}</td><td className="p-2">{x.glosa}</td><td className={`p-2 ${CLASE_NUM}`}>{x.monto}</td></tr>)}</tbody></table></div>}
  </div>;
}

type Fila = { etiqueta: string; presupuestado: string; registrado: string; variacion: string; variacionPct: string | null; desfavorable: boolean };
type Var = { por: string; aviso?: string; filas: Fila[]; totales: { presupuestado: string; registrado: string; variacion: string } };
function Variaciones({ ctx }: { ctx: ContextoLab }) {
  const { base, l, error: e0 } = usePres(ctx), [id, setId] = useState(""), [por, setPor] = useState("cuenta"), [r, setR] = useState<Var | null>(null), [error, setError] = useState("");
  const [ent, setEnt] = useState<{ filas: { entidadId: number; presupuestado: string; registrado: string; variacion: string; variacionPct: string | null }[]; entidadesSinAcceso: number } | null>(null), [codigo, setCodigo] = useState("");
  const ver = async () => { setError(""); try { const d = await api(`${base}/${id}/variaciones?por=${por}&${ctx.q}`); setR({ ...(d.variaciones ?? d), por }); } catch (x) { setError(msg(x)); } };
  const comparar = async () => { setError(""); try { const d = await api(`${base}/comparativo-entidades?codigo=${encodeURIComponent(codigo)}&${ctx.q}`); setEnt(d.comparativo ?? d); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4">
    <Aviso error={error || e0} ok="" />
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Presupuesto para variaciones <select aria-label="Presupuesto para variaciones" className={CLASE_CAMPO} value={id} onChange={e => setId(e.target.value)}><option value="">Seleccionar</option>{l.map(p => <option key={p.id} value={p.id}>{p.codigo}</option>)}</select></label>
      <label>Agrupar por <select aria-label="Agrupar por" className={CLASE_CAMPO} value={por} onChange={e => setPor(e.target.value)}><option value="cuenta">Cuenta</option><option value="periodo">Período</option><option value="centro">Centro de costo</option></select></label>
      <button type="button" className={CLASE_BOTON} disabled={!id} onClick={ver}>Ver variaciones</button>
      {id && <a className={CLASE_BOTON} href={`${base}/${id}/variaciones?por=${por}&formato=csv&${ctx.q}`}>Exportar variaciones CSV</a>}</div>
    {r && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Variaciones por {r.por} (informativo; no bloquea operaciones)</caption>
      <thead><tr>{["Dimensión", "Presupuestado", "Registrado", "Variación", "%"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{r.filas.map(x => <tr key={x.etiqueta} className="border-t border-[var(--border)]"><td className="p-2">{x.etiqueta}{x.desfavorable ? " (desfavorable)" : ""}</td><td className={`p-2 ${CLASE_NUM}`}>{x.presupuestado}</td><td className={`p-2 ${CLASE_NUM}`}>{x.registrado}</td><td className={`p-2 ${CLASE_NUM}`}>{x.variacion}</td><td className={`p-2 ${CLASE_NUM}`}>{x.variacionPct ?? "—"}</td></tr>)}</tbody>
      <tfoot><tr className="border-t font-semibold"><td className="p-2">Total</td><td className={`p-2 ${CLASE_NUM}`}>{r.totales.presupuestado}</td><td className={`p-2 ${CLASE_NUM}`}>{r.totales.registrado}</td><td className={`p-2 ${CLASE_NUM}`}>{r.totales.variacion}</td><td /></tr></tfoot></table></div>}
    <div className="flex flex-wrap items-end gap-2 print:hidden"><label>Código de presupuesto (todas las entidades) <input className={CLASE_CAMPO} value={codigo} onChange={e => setCodigo(e.target.value)} /></label><button type="button" className={CLASE_BOTON} disabled={!codigo} onClick={comparar}>Comparar entidades</button></div>
    {ent && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Comparativo por entidad fiscal ({ent.entidadesSinAcceso} sin acceso)</caption>
      <thead><tr>{["Entidad", "Presupuestado", "Registrado", "Variación", "%"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{ent.filas.map(x => <tr key={x.entidadId} className="border-t border-[var(--border)]"><td className="p-2">{x.entidadId}</td><td className={`p-2 ${CLASE_NUM}`}>{x.presupuestado}</td><td className={`p-2 ${CLASE_NUM}`}>{x.registrado}</td><td className={`p-2 ${CLASE_NUM}`}>{x.variacion}</td><td className={`p-2 ${CLASE_NUM}`}>{x.variacionPct ?? "—"}</td></tr>)}</tbody></table></div>}
  </div>;
}

type Reporte = { hasta: string; aviso: string; grupos: { categoria: string; ubicacion: string; activos: number; costo: string; depreciacionAcumulada: string; valorEnLibros: string }[]; totales: { activos: number; costo: string; respaldadoPorOrigenes: string }; sinOrigen: string[]; respaldoDistinto: { codigo: string; costo: string; respaldado: string }[] };
/** MIL-CONSOL-15B F: origen referencial de la adquisición (no duplica el costo) y reporte por categoría y ubicación. */
function ReporteOrigen({ ctx, activos }: { ctx: ContextoLab; activos: Activo[] }) {
  const base = `${ctx.raiz}/activos-presupuestos/activos`, [r, setR] = useState<Reporte | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ activoId: "", tipo: "FACTURA_CXP", origenId: "" });
  const cargar = useCallback(() => api(`${base}/reporte?${ctx.q}&hasta=${hoy()}`).then(d => setR(d.reporte)).catch(e => setError(e.message)), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const [conc, setConc] = useState<{ conciliado: boolean; costo: { registro: string; mayor: string; diferencia: string }; depreciacionAcumulada: { registro: string; mayor: string; diferencia: string }; activosSinReglaAprobada: string[] } | null>(null);
  const conciliar = async () => { setError(""); try { const d = await api(`${ctx.raiz}/operaciones/activos/conciliacion?hasta=${hoy()}&${ctx.q}`); setConc(d.conciliacion); } catch (e) { setError((e as Error).message); } };
  const vincular = async () => { setError(""); setOk(""); try { await api(`${base}/origen?${ctx.q}`, { method: "POST", body: { activoId: Number(f.activoId), tipo: f.tipo, origenId: Number(f.origenId), clave: `ui-${f.activoId}-${f.tipo}-${f.origenId}` } }); await cargar(); setOk("Origen vinculado (referencia: no duplica el costo ni genera asientos)."); } catch (e) { setError((e as Error).message); } };
  return <div className="space-y-3"><Aviso error={error} ok={ok} />
    <fieldset className="grid max-w-xl gap-2 print:hidden"><legend>Origen de la adquisición (referencia)</legend>
      <label>Activo <select aria-label="Activo del origen" data-testid="af-o-activo" className={CLASE_CAMPO} value={f.activoId} onChange={e => setF({ ...f, activoId: e.target.value })}><option value="">Seleccionar</option>{activos.map(a => <option key={a.id} value={a.id}>{a.codigo}</option>)}</select></label>
      <label>Tipo de origen <select data-testid="af-o-tipo" className={CLASE_CAMPO} value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })}><option value="FACTURA_CXP">Factura de CxP</option><option value="DESEMBOLSO_TESORERIA">Desembolso de Tesorería</option></select></label>
      <label>Id del origen <input data-testid="af-o-id" className={CLASE_CAMPO} value={f.origenId} onChange={e => setF({ ...f, origenId: e.target.value })} /></label>
      <button type="button" data-testid="af-o-vincular" className={CLASE_BOTON} disabled={!f.activoId || !f.origenId} onClick={vincular}>Vincular origen</button>
    </fieldset>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left" data-testid="af-rep-resumen">Reporte por categoría y ubicación al {r?.hasta ?? "—"} · {r?.totales.activos ?? 0} activos · costo {r?.totales.costo ?? "0.00"} · respaldado por orígenes {r?.totales.respaldadoPorOrigenes ?? "0.00"} · sin origen: {r?.sinOrigen.length ?? 0} · {r?.aviso}</caption>
      <thead><tr>{["Categoría", "Ubicación", "Activos", "Costo", "Depreciación acumulada", "Valor en libros"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="af-rep">{r?.grupos.map((g, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{g.categoria}</td><td className="p-2">{g.ubicacion}</td><td className="p-2">{g.activos}</td><td className="p-2">{g.costo}</td><td className="p-2">{g.depreciacionAcumulada}</td><td className="p-2">{g.valorEnLibros}</td></tr>)}</tbody></table></div>
    <a className={CLASE_BOTON} href={`${base}/reporte?${ctx.q}&hasta=${hoy()}&formato=csv`}>Exportar reporte (CSV)</a>
    <button type="button" data-testid="af-conciliar" className={CLASE_BOTON} onClick={conciliar}>Conciliar contra el Mayor</button>
    {conc && <p role="status" data-testid="af-conc">Conciliación al corte: costo registro {conc.costo.registro} vs Mayor {conc.costo.mayor} (diferencia {conc.costo.diferencia}); depreciación acumulada registro {conc.depreciacionAcumulada.registro} vs Mayor {conc.depreciacionAcumulada.mayor} (diferencia {conc.depreciacionAcumulada.diferencia}); {conc.conciliado ? "CONCILIADO" : "NO CONCILIADO"}{conc.activosSinReglaAprobada.length ? `; sin regla aprobada: ${conc.activosSinReglaAprobada.join(", ")}` : ""}</p>}</div>;
}
