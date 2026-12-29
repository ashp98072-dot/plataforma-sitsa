"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Catálogo", "Monedas de la empresa", "Tipos de cambio", "Conversión", "Diferencia cambiaria", "Historial", "Reporte"] as const;
const hoy = () => new Date().toISOString().slice(0, 10);
type Moneda = { codigo: string; nombre: string; decimales: number; activa: boolean };

export function MonedasPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Multimoneda" tabs={TABS} descripcion="Catálogo, moneda funcional, tipos de cambio por fecha con su procedencia, conversiones trazables y diferencia cambiaria. Laboratorio: no se inventan tasas ni se convierten obligaciones automáticamente; la política de moneda funcional y de fuente de tasas está pendiente de decisión empresarial.">
    {(ctx, tab) => tab === "Catálogo" ? <Catalogo ctx={ctx} /> : tab === "Monedas de la empresa" ? <MonedasEmpresa ctx={ctx} /> : tab === "Tipos de cambio" ? <Tasas ctx={ctx} /> : tab === "Conversión" ? <Conversion ctx={ctx} /> : tab === "Diferencia cambiaria" ? <Diferencia ctx={ctx} /> : tab === "Historial" ? <Historial ctx={ctx} /> : <Reporte ctx={ctx} />}
  </LabShell>;
}
function useMonedas(ctx: ContextoLab) {
  const base = `${ctx.raiz}/monedas`, [monedas, setM] = useState<Moneda[]>([]), [conf, setConf] = useState<{ funcional: string | null; operativa: string | null } | null>(null), [error, setError] = useState("");
  const cargar = useCallback(() => api(`${base}/catalogo?${ctx.q}`).then(d => { setM(d.monedas); setConf(d.configuracion); }).catch(e => setError(e.message)), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  return { base, monedas, conf, cargar, error };
}

function Catalogo({ ctx }: { ctx: ContextoLab }) {
  const { base, monedas, conf, cargar, error: e0 } = useMonedas(ctx), [f, setF] = useState({ codigo: "", nombre: "", decimales: "2" }), [c, setC] = useState({ funcional: "", operativa: "" }), [error, setError] = useState(""), [ok, setOk] = useState("");
  const crear = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { await api(`${base}/catalogo?${ctx.q}`, { method: "POST", body: { codigo: f.codigo, nombre: f.nombre, decimales: Number(f.decimales) } }); setOk(`Moneda ${f.codigo.trim().toUpperCase()} guardada.`); setF({ codigo: "", nombre: "", decimales: "2" }); await cargar(); } catch (x) { setError((x as Error).message); } };
  const config = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { await api(`${base}/configuracion?${ctx.q}`, { method: "PUT", body: c }); setOk("Configuración de moneda guardada."); cargar(); } catch (x) { setError((x as Error).message); } };
  return <div className="space-y-4">
    <Aviso error={error || e0} ok={ok} />
    <p role="status">Moneda funcional: {conf?.funcional ?? "sin configurar"} · Moneda operativa: {conf?.operativa ?? "sin configurar"}</p>
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={crear} aria-label="Definir moneda">
      <label>Código ISO <input className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} required maxLength={3} /></label>
      <label>Nombre de la moneda <input className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></label>
      <label>Decimales <input className={CLASE_CAMPO} inputMode="numeric" value={f.decimales} onChange={e => setF({ ...f, decimales: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Guardar moneda</button>
    </form>
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={config} aria-label="Configurar monedas">
      <label>Moneda funcional <select className={CLASE_CAMPO} value={c.funcional} onChange={e => setC({ ...c, funcional: e.target.value })} required><option value="">Seleccionar</option>{monedas.filter(m => m.activa).map(m => <option key={m.codigo}>{m.codigo}</option>)}</select></label>
      <label>Moneda operativa <select className={CLASE_CAMPO} value={c.operativa} onChange={e => setC({ ...c, operativa: e.target.value })} required><option value="">Seleccionar</option>{monedas.filter(m => m.activa).map(m => <option key={m.codigo}>{m.codigo}</option>)}</select></label>
      <button className={CLASE_BOTON} type="submit">Guardar configuración</button>
    </form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Monedas de la entidad</caption>
      <thead><tr>{["Código", "Nombre", "Decimales", "Estado"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{monedas.map(m => <tr key={m.codigo} className="border-t border-[var(--border)]"><td className="p-2">{m.codigo}</td><td className="p-2">{m.nombre}</td><td className="p-2">{m.decimales}</td><td className="p-2">{m.activa ? "Activa" : "Inactiva"}</td></tr>)}
        {!monedas.length && <tr><td className="p-2" colSpan={4}>Sin monedas definidas.</td></tr>}</tbody></table></div>
  </div>;
}

type Tasa = { id: number; origen: string; destino: string; fecha: string; version: number; tasa: string; tipoFuente: string; fuente: string; vigente: boolean };
function Tasas({ ctx }: { ctx: ContextoLab }) {
  const { base, monedas } = useMonedas(ctx), [l, setL] = useState<Tasa[] | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ origen: "", destino: "", fecha: hoy(), tasa: "", tipoFuente: "MANUAL", fuente: "", referencia: "" });
  const cargar = useCallback(() => api(`${base}/tasas?${ctx.q}`).then(d => setL(d.tasas)).catch(e => { setL([]); setError(e.message); }), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const guardar = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { const r = await api(`${base}/tasas?${ctx.q}`, { method: "POST", body: f }); setOk(`Tipo de cambio registrado (versión ${r.version}).`); cargar(); } catch (x) { setError((x as Error).message); } };
  const opts = monedas.filter(m => m.activa).map(m => <option key={m.codigo}>{m.codigo}</option>);
  return <div className="space-y-4">
    <Aviso error={error} ok={ok} />
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={guardar} aria-label="Registrar tipo de cambio">
      <label>Moneda origen <select className={CLASE_CAMPO} value={f.origen} onChange={e => setF({ ...f, origen: e.target.value })} required><option value="">Seleccionar</option>{opts}</select></label>
      <label>Moneda destino <select className={CLASE_CAMPO} value={f.destino} onChange={e => setF({ ...f, destino: e.target.value })} required><option value="">Seleccionar</option>{opts}</select></label>
      <label>Fecha de vigencia <input type="date" className={CLASE_CAMPO} value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} required /></label>
      <label>Tasa <input className={CLASE_CAMPO} inputMode="decimal" value={f.tasa} onChange={e => setF({ ...f, tasa: e.target.value })} required /></label>
      <label>Tipo de fuente <select className={CLASE_CAMPO} value={f.tipoFuente} onChange={e => setF({ ...f, tipoFuente: e.target.value })}>{["MANUAL", "OFICIAL", "SINTETICO", "IMPORTADO"].map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Fuente (obligatoria) <input className={CLASE_CAMPO} value={f.fuente} onChange={e => setF({ ...f, fuente: e.target.value })} required minLength={3} /></label>
      <label>Referencia <input className={CLASE_CAMPO} value={f.referencia} onChange={e => setF({ ...f, referencia: e.target.value })} /></label>
      <button className={CLASE_BOTON} type="submit">Registrar tipo de cambio</button>
    </form>
    <div className="print:hidden"><a className={CLASE_BOTON} href={`${base}/tasas?${ctx.q}&formato=csv`}>Exportar CSV</a></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Tipos de cambio registrados (cada cambio crea una versión nueva)</caption>
      <thead><tr>{["Fecha", "Par", "Versión", "Tasa", "Fuente", "Vigente"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(l ?? []).map(t => <tr key={t.id} className="border-t border-[var(--border)]"><td className="p-2">{t.fecha}</td><td className="p-2">{t.origen}→{t.destino}</td><td className="p-2">{t.version}</td><td className={CLASE_NUM}>{t.tasa}</td><td className="p-2">{t.tipoFuente}: {t.fuente}</td><td className="p-2">{t.vigente ? "Sí" : "No"}</td></tr>)}
        {l && !l.length && <tr><td className="p-2" colSpan={6}>Sin tipos de cambio registrados.</td></tr>}</tbody></table></div>
  </div>;
}

function Conversion({ ctx }: { ctx: ContextoLab }) {
  const { base, monedas } = useMonedas(ctx), [error, setError] = useState(""), [ok, setOk] = useState(""), [r, setR] = useState<{ equivalente: string; tasa: { version: number; tasa: string; fuente: string } } | null>(null);
  const [f, setF] = useState({ monto: "", origen: "", destino: "", fecha: hoy(), politica: "EXACTA", maxDias: "0", redondeo: "HALF_UP" }), [lista, setLista] = useState<{ id: number; origen: string; original: string; destino: string; equivalente: string; version: number; tasa: string; fuente: string; redondeo: string }[]>([]);
  const cargar = useCallback(() => api(`${base}/conversiones?${ctx.q}`).then(d => setLista(d.conversiones)).catch(e => setError(e.message)), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const body = { monto: f.monto, origen: f.origen, destino: f.destino, fecha: f.fecha, politica: f.politica, maxDias: Number(f.maxDias), redondeo: f.redondeo };
  const consultar = async () => { setError(""); setOk(""); setR(null); try { const d = await api(`${base}/consulta?${ctx.q}&origen=${f.origen}&destino=${f.destino}&fecha=${f.fecha}&politica=${f.politica}&maxDias=${f.maxDias}`); setOk(`Tasa aplicable: ${d.tasa.tasa} (v${d.tasa.version}, fecha ${d.tasa.fechaTasa}, ${d.tasa.fuente}).`); } catch (x) { setError((x as Error).message); } };
  const registrar = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { const d = await api(`${base}/conversiones?${ctx.q}`, { method: "POST", body }); setR(d); setOk("Conversión registrada."); cargar(); } catch (x) { setError((x as Error).message); } };
  const opts = monedas.filter(m => m.activa).map(m => <option key={m.codigo}>{m.codigo}</option>);
  return <div className="space-y-4">
    <Aviso error={error} ok={ok} />
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={registrar} aria-label="Convertir monto">
      <label>Monto a convertir <input className={CLASE_CAMPO} inputMode="decimal" value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} required /></label>
      <label>Moneda de origen <select className={CLASE_CAMPO} value={f.origen} onChange={e => setF({ ...f, origen: e.target.value })} required><option value="">Seleccionar</option>{opts}</select></label>
      <label>Moneda de destino <select className={CLASE_CAMPO} value={f.destino} onChange={e => setF({ ...f, destino: e.target.value })} required><option value="">Seleccionar</option>{opts}</select></label>
      <label>Fecha de la tasa <input type="date" className={CLASE_CAMPO} value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} required /></label>
      <label>Política de fecha <select className={CLASE_CAMPO} value={f.politica} onChange={e => setF({ ...f, politica: e.target.value })}><option value="EXACTA">Solo fecha exacta</option><option value="ANTERIOR">Última anterior</option></select></label>
      <label>Días máximos hacia atrás <input className={CLASE_CAMPO} inputMode="numeric" value={f.maxDias} onChange={e => setF({ ...f, maxDias: e.target.value })} /></label>
      <label>Redondeo <select className={CLASE_CAMPO} value={f.redondeo} onChange={e => setF({ ...f, redondeo: e.target.value })}><option>HALF_UP</option><option>HALF_EVEN</option><option>DOWN</option></select></label>
      <div className="flex gap-2"><button type="button" className={CLASE_BOTON} onClick={consultar}>Consultar tasa</button><button type="submit" className={CLASE_BOTON}>Registrar conversión</button></div>
    </form>
    {r && <p role="status">Equivalente: {r.equivalente} (tasa {r.tasa.tasa}, versión {r.tasa.version})</p>}
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Conversiones registradas</caption>
      <thead><tr>{["N.º", "Original", "Equivalente", "Tasa (versión)", "Fuente", "Redondeo"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{lista.map(c => <tr key={c.id} className="border-t border-[var(--border)]"><td className="p-2">{c.id}</td><td className={CLASE_NUM}>{c.original} {c.origen}</td><td className={CLASE_NUM}>{c.equivalente} {c.destino}</td><td className="p-2">{c.tasa} (v{c.version})</td><td className="p-2">{c.fuente}</td><td className="p-2">{c.redondeo}</td></tr>)}
        {!lista.length && <tr><td className="p-2" colSpan={6}>Sin conversiones.</td></tr>}</tbody></table></div>
  </div>;
}

function Diferencia({ ctx }: { ctx: ContextoLab }) {
  const { base, monedas } = useMonedas(ctx), [regla, setRegla] = useState<{ cuentaGanancia: string; cuentaPerdida: string; redondeo: string; activa: boolean } | null | undefined>(undefined), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [r, setR] = useState({ cuentaGananciaId: "", cuentaPerdidaId: "", redondeo: "HALF_UP" }), [c, setC] = useState({ monto: "", origen: "", fechaDocumento: hoy(), fechaLiquidacion: hoy(), naturaleza: "ACTIVO" }), [res, setRes] = useState<unknown>(null);
  const cargar = useCallback(() => api(`${base}/diferencia-cambio?${ctx.q}`).then(d => setRegla(d.regla)).catch(e => { setRegla(null); setError(e.message); }), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const definir = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { await api(`${base}/diferencia-cambio?${ctx.q}`, { method: "PUT", body: { cuentaGananciaId: Number(r.cuentaGananciaId), cuentaPerdidaId: Number(r.cuentaPerdidaId), redondeo: r.redondeo } }); setOk("Regla de diferencia cambiaria guardada."); cargar(); } catch (x) { setError((x as Error).message); } };
  const calcular = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); setRes(null); try { setRes((await api(`${base}/diferencia-cambio?${ctx.q}`, { method: "POST", body: c })).diferencia); } catch (x) { setError((x as Error).message); } };
  return <div className="space-y-4">
    <Aviso error={error} ok={ok} />
    <p role="status">{regla === undefined ? "Cargando regla…" : regla ? `Regla activa: ganancia ${regla.cuentaGanancia} · pérdida ${regla.cuentaPerdida} · redondeo ${regla.redondeo}` : "Sin regla de diferencia cambiaria: el cálculo se rechaza hasta definirla."}</p>
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={definir} aria-label="Definir regla de diferencia cambiaria">
      <label>ID de cuenta de ganancia <input className={CLASE_CAMPO} inputMode="numeric" value={r.cuentaGananciaId} onChange={e => setR({ ...r, cuentaGananciaId: e.target.value })} required /></label>
      <label>ID de cuenta de pérdida <input className={CLASE_CAMPO} inputMode="numeric" value={r.cuentaPerdidaId} onChange={e => setR({ ...r, cuentaPerdidaId: e.target.value })} required /></label>
      <label>Redondeo de la regla <select className={CLASE_CAMPO} value={r.redondeo} onChange={e => setR({ ...r, redondeo: e.target.value })}><option>HALF_UP</option><option>HALF_EVEN</option><option>DOWN</option></select></label>
      <button className={CLASE_BOTON} type="submit">Guardar regla</button>
    </form>
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={calcular} aria-label="Calcular diferencia cambiaria">
      <label>Monto en moneda extranjera <input className={CLASE_CAMPO} inputMode="decimal" value={c.monto} onChange={e => setC({ ...c, monto: e.target.value })} required /></label>
      <label>Moneda del documento <select className={CLASE_CAMPO} value={c.origen} onChange={e => setC({ ...c, origen: e.target.value })} required><option value="">Seleccionar</option>{monedas.filter(m => m.activa).map(m => <option key={m.codigo}>{m.codigo}</option>)}</select></label>
      <label>Fecha del documento <input type="date" className={CLASE_CAMPO} value={c.fechaDocumento} onChange={e => setC({ ...c, fechaDocumento: e.target.value })} required /></label>
      <label>Fecha de liquidación <input type="date" className={CLASE_CAMPO} value={c.fechaLiquidacion} onChange={e => setC({ ...c, fechaLiquidacion: e.target.value })} required /></label>
      <label>Naturaleza <select className={CLASE_CAMPO} value={c.naturaleza} onChange={e => setC({ ...c, naturaleza: e.target.value })}><option>ACTIVO</option><option>PASIVO</option></select></label>
      <button className={CLASE_BOTON} type="submit">Calcular diferencia (sin contabilizar)</button>
    </form>
    {res != null && <pre role="status" aria-label="Resultado de diferencia cambiaria" className="overflow-auto text-sm">{JSON.stringify(res, null, 2)}</pre>}
  </div>;
}

function Historial({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/monedas`, [h, setH] = useState<{ id: number; objeto: string; referencia: string; accion: string; detalle: unknown; usuarioId: number; fecha: string }[] | null>(null), [error, setError] = useState("");
  useEffect(() => { api(`${base}/historial?${ctx.q}`).then(d => setH(d.historial)).catch(e => { setH([]); setError(e.message); }); }, [base, ctx.q]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de modificaciones (solo lectura)</caption>
      <thead><tr>{["Fecha", "Objeto", "Referencia", "Acción", "Usuario", "Detalle"].map(x => <th key={x} scope="col" className={CLASE_TH}>{x}</th>)}</tr></thead>
      <tbody>{(h ?? []).map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.fecha}</td><td className="p-2">{x.objeto}</td><td className="p-2">{x.referencia}</td><td className="p-2">{x.accion}</td><td className="p-2">{x.usuarioId}</td><td className="p-2"><code className="break-all text-xs">{JSON.stringify(x.detalle)}</code></td></tr>)}
        {h && !h.length && <tr><td className="p-2" colSpan={6}>Sin modificaciones registradas.</td></tr>}</tbody></table></div></div>;
}

function Reporte({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/monedas`, [rango, setRango] = useState({ desde: `${hoy().slice(0, 7)}-01`, hasta: hoy() }), [r, setR] = useState<{ desde: string; hasta: string; aviso: string; pares: { origen: string; destino: string; conversiones: number; totalOriginal: string; totalEquivalente: string; tasaMinima: string; tasaMaxima: string }[] } | null>(null), [error, setError] = useState("");
  const generar = async (e: React.FormEvent) => { e.preventDefault(); setError(""); try { setR((await api(`${base}/reporte?${ctx.q}&desde=${rango.desde}&hasta=${rango.hasta}`)).reporte); } catch (x) { setR(null); setError((x as Error).message); } };
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <form className="flex flex-wrap items-end gap-2 print:hidden" onSubmit={generar} aria-label="Reporte monetario">
      <label>Desde <input type="date" className={CLASE_CAMPO} value={rango.desde} onChange={e => setRango({ ...rango, desde: e.target.value })} required /></label>
      <label>Hasta <input type="date" className={CLASE_CAMPO} value={rango.hasta} onChange={e => setRango({ ...rango, hasta: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Generar reporte</button></form>
    {r && <><div className="flex gap-2 print:hidden"><a className={CLASE_BOTON} href={`${base}/reporte?${ctx.q}&desde=${r.desde}&hasta=${r.hasta}&formato=csv`}>Exportar CSV</a><button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Conversiones por par de monedas del {r.desde} al {r.hasta}</caption>
        <thead><tr>{["Par", "Conversiones", "Total original", "Total equivalente", "Tasa mín.", "Tasa máx."].map(x => <th key={x} scope="col" className={CLASE_TH}>{x}</th>)}</tr></thead>
        <tbody>{r.pares.map(p => <tr key={p.origen + p.destino} className="border-t border-[var(--border)]"><td className="p-2">{p.origen}→{p.destino}</td><td className="p-2">{p.conversiones}</td><td className={CLASE_NUM}>{p.totalOriginal}</td><td className={CLASE_NUM}>{p.totalEquivalente}</td><td className={CLASE_NUM}>{p.tasaMinima}</td><td className={CLASE_NUM}>{p.tasaMaxima}</td></tr>)}
          {!r.pares.length && <tr><td className="p-2" colSpan={6}>Sin conversiones en el rango.</td></tr>}</tbody></table></div><p className="text-sm">{r.aviso}</p></>}
  </div>;
}

type VersionEmp = { id: number; codigo: string; nombre: string; decimales: number; vigenteDesde: string; vigenteHasta: string | null };
/** B10 / A03: catálogo de monedas POR EMPRESA con vigencia. La configuración de cada entidad no cambia; nada se infiere y el usuario de auditoría es el de la sesión. */
function MonedasEmpresa({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/monedas/empresa`, [v, setV] = useState<VersionEmp[] | null>(null), [falt, setFalt] = useState<string[] | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ codigo: "", nombre: "", decimales: "2", vigenteDesde: hoy(), vigenteHasta: "" }), [c, setC] = useState({ codigo: "", vigenteHasta: hoy() });
  const cargar = useCallback(() => {
    api(`${base}?${ctx.q}&todas=1`).then(d => setV(d.monedas)).catch(e => { setV([]); setError(e.message); });
    api(`${base}/conciliacion?${ctx.q}&fecha=${hoy()}`).then(d => setFalt(d.sinVigenciaEnEmpresa)).catch(() => setFalt(null));
  }, [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const definir = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { await api(`${base}?${ctx.q}`, { method: "POST", body: { codigo: f.codigo, nombre: f.nombre, decimales: Number(f.decimales), vigenteDesde: f.vigenteDesde, vigenteHasta: f.vigenteHasta || null } }); setOk("Versión de moneda de la empresa registrada."); cargar(); } catch (x) { setError((x as Error).message); } };
  const cerrar = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk(""); try { await api(`${base}/cerrar?${ctx.q}`, { method: "POST", body: c }); setOk("Vigencia cerrada."); cargar(); } catch (x) { setError((x as Error).message); } };
  return <div className="space-y-4">
    <Aviso error={error} ok={ok} />
    <p>El catálogo de la empresa declara qué monedas existen y desde/hasta cuándo. No sustituye la configuración de cada entidad ni infiere monedas o tasas; las versiones no se editan ni se borran (solo se cierra su vigencia).</p>
    {falt && <p role="status">{falt.length ? `Monedas activas de esta entidad sin vigencia declarada en la empresa hoy: ${falt.join(", ")}. Contabilidad debe declararlas o desactivarlas.` : "Todas las monedas activas de esta entidad tienen vigencia declarada en la empresa."}</p>}
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={definir} aria-label="Declarar moneda de la empresa">
      <label>Código ISO <input className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} required maxLength={3} /></label>
      <label>Nombre de la moneda <input className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></label>
      <label>Decimales <input className={CLASE_CAMPO} inputMode="numeric" value={f.decimales} onChange={e => setF({ ...f, decimales: e.target.value })} required /></label>
      <label>Vigente desde <input type="date" className={CLASE_CAMPO} value={f.vigenteDesde} onChange={e => setF({ ...f, vigenteDesde: e.target.value })} required /></label>
      <label>Vigente hasta (opcional) <input type="date" className={CLASE_CAMPO} value={f.vigenteHasta} onChange={e => setF({ ...f, vigenteHasta: e.target.value })} /></label>
      <button className={CLASE_BOTON} type="submit">Guardar versión</button>
    </form>
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={cerrar} aria-label="Cerrar vigencia de una moneda">
      <label>Moneda a cerrar <input className={CLASE_CAMPO} value={c.codigo} onChange={e => setC({ ...c, codigo: e.target.value })} required maxLength={3} /></label>
      <label>Vigente hasta <input type="date" className={CLASE_CAMPO} value={c.vigenteHasta} onChange={e => setC({ ...c, vigenteHasta: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Cerrar vigencia</button>
    </form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Monedas de la empresa por vigencia</caption>
      <thead><tr>{["Código", "Nombre", "Decimales", "Desde", "Hasta"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(v ?? []).map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.codigo}</td><td className="p-2">{x.nombre}</td><td className="p-2">{x.decimales}</td><td className="p-2">{x.vigenteDesde}</td><td className="p-2">{x.vigenteHasta ?? "Abierta"}</td></tr>)}
        {v && !v.length && <tr><td className="p-2" colSpan={5}>Sin monedas declaradas para la empresa.</td></tr>}</tbody></table></div>
  </div>;
}
