"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";
import type { CuentaBanc } from "./tesoreria-pagos";

type Extracto = { id: number; cuentaBancariaId: number; periodoDesde: string; periodoHasta: string; saldoInicial: string; saldoFinal: string; lineas: number; pendientes: number };
type Ingreso = { id: number; origenId: number; fecha: string; monto: string; moneda: string; referencia: string | null };
type CIng = Record<string, { ingresoId: number; conciliacionId: number }>;
type Linea = { id: number; lineaNo: number; fecha: string; descripcion: string; referencia: string | null; monto: string; estado: "PENDIENTE" | "CONCILIADA"; desembolsoId: number | null; conciliacionId: number | null };
type Resumen = { saldoExtracto: string; conciliado: string; conciliadoCreditos?: string; pendienteLineas: { debitos: string; creditos: string; cantidad: number }; enTransito: { cantidad: number; total: string }; ingresosEnTransito?: { cantidad: number; total: string } };
type Emitido = { id: number; numeroVoucher: string | null; beneficiarioNombre: string; monto: string; instrumento: string; cuentaBancariaId: number };

const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const EJEMPLO = "fecha,descripcion,referencia,monto\n2026-12-01,Transferencia TRF-0001,TRF-0001,-250.00";

export function PanelConciliacion({ base, q, cuentas }: { base: string; q: string; cuentas: CuentaBanc[] }) {
  const [extractos, setExtractos] = useState<Extracto[] | null>(null), [sel, setSel] = useState<number | null>(null);
  const [ingPend, setIngPend] = useState<Ingreso[]>([]), [concIng, setConcIng] = useState<CIng>({});
  const [lineas, setLineas] = useState<Linea[]>([]), [resumen, setResumen] = useState<Resumen | null>(null), [emitidos, setEmitidos] = useState<Emitido[]>([]);
  const [f, setF] = useState({ cuentaBancariaId: "", saldoInicial: "", saldoFinal: "", csv: EJEMPLO });
  const [asignar, setAsignar] = useState<Record<number, string>>({}), [motivo, setMotivo] = useState("");
  const [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  const cargar = useCallback(async (id: number | null) => {
    const d = await fetch(`${base}/extractos${q}`, { cache: "no-store" }).then(leer);
    setExtractos(d.extractos);
    const actual = id ?? null;
    if (actual) {
      const x = await fetch(`${base}/extractos/${actual}${q}`, { cache: "no-store" }).then(leer);
      setLineas(x.lineas); setResumen(x.resumen); setConcIng(x.conciliacionesIngreso ?? {});
      const ip = await fetch(`${base}/ingresos${q}&cuenta=${x.extracto.cuentaBancariaId}&conciliacion=PENDIENTE&estado=REGISTRADO`, { cache: "no-store" }).then(leer).catch(() => ({ ingresos: [] }));
      setIngPend(ip.ingresos);
      const ds = await fetch(`${base}/desembolsos${q}&estado=EMITIDO&cuenta=${x.extracto.cuentaBancariaId}`, { cache: "no-store" }).then(leer).catch(() => ({ desembolsos: [] }));
      setEmitidos(ds.desembolsos);
    } else { setLineas([]); setResumen(null); setEmitidos([]); setIngPend([]); setConcIng({}); }
  }, [base, q]);
  useEffect(() => { Promise.resolve().then(() => cargar(sel)).catch(() => setExtractos([])); }, [cargar, sel]);
  async function ejecutar(fn: () => Promise<string>) {
    if (ocupado) return;
    setOcupado(true); setError(""); setOk("");
    try { setOk(await fn()); } catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  }
  const importar = () => ejecutar(async () => {
    const r = await post(`${base}/extractos${q}`, { cuentaBancariaId: Number(f.cuentaBancariaId), saldoInicial: f.saldoInicial, saldoFinal: f.saldoFinal, csv: f.csv }).then(leer);
    setSel(r.extracto.id); await cargar(r.extracto.id);
    return r.repetido ? `El extracto ya estaba importado (#${r.extracto.id}).` : `Extracto #${r.extracto.id} importado con ${r.extracto.lineas} líneas.`;
  });
  const auto = () => ejecutar(async () => {
    const r = (await post(`${base}/extractos/${sel}/conciliar-auto${q}`, {}).then(leer)).resultado;
    await cargar(sel);
    return `Conciliación automática: ${r.conciliadas} conciliadas, ${r.ambiguas.length} ambiguas, ${r.sinCoincidencia} sin coincidencia.`;
  });
  const manual = (l: Linea) => ejecutar(async () => {
    await post(`${base}/conciliaciones${q}`, { lineaId: l.id, desembolsoId: Number(asignar[l.id]) }).then(leer); await cargar(sel);
    return `Línea ${l.lineaNo} conciliada.`;
  });
  const autoIng = () => ejecutar(async () => {
    const r = (await post(`${base}/extractos/${sel}/conciliar-ingresos${q}`, {}).then(leer)).resultado;
    await cargar(sel);
    return `Conciliación automática de ingresos: ${r.conciliadas} conciliados, ${r.ambiguas.length} ambiguos, ${r.sinCoincidencia} sin coincidencia.`;
  });
  const manualIng = (l: Linea) => ejecutar(async () => {
    await post(`${base}/conciliaciones-ingreso${q}`, { lineaId: l.id, ingresoId: Number(asignar[l.id]), motivo: motivo || undefined }).then(leer); await cargar(sel);
    return `Línea ${l.lineaNo} conciliada con un ingreso.`;
  });
  const deshacerIng = (l: Linea, cid: number) => ejecutar(async () => {
    await post(`${base}/conciliaciones-ingreso/${cid}/deshacer${q}`, { motivo }).then(leer); await cargar(sel);
    return `Conciliación del ingreso de la línea ${l.lineaNo} deshecha.`;
  });
  const deshacer = (l: Linea) => ejecutar(async () => {
    await post(`${base}/conciliaciones/${l.conciliacionId}/deshacer${q}`, { motivo }).then(leer); await cargar(sel);
    return `Conciliación de la línea ${l.lineaNo} deshecha.`;
  });
  return <div className="space-y-4">
    <p>Conciliación de laboratorio con extractos en formato SINTÉTICO (SINTETICO-CSV-1: fecha,descripcion,referencia,monto; débito = negativo). No es un formato bancario real ni una política contable definitiva.</p>
    <Aviso error={error} ok={ok} />
    <div className={`${CLASE_TABLA} space-y-2`}>
      <h3 className="font-semibold">Importar extracto</h3>
      <div className="flex flex-wrap gap-3">
        <label>Cuenta <select aria-label="Cuenta del extracto" className={CLASE_CAMPO} value={f.cuentaBancariaId} onChange={e => setF({ ...f, cuentaBancariaId: e.target.value })}>
          <option value="">Cuenta…</option>{cuentas.filter(c => c.activa).map(c => <option key={c.id} value={c.id}>{c.banco} · {c.alias} ({c.moneda})</option>)}</select></label>
        <label>Saldo inicial <input aria-label="Saldo inicial del extracto" className={CLASE_CAMPO} value={f.saldoInicial} onChange={e => setF({ ...f, saldoInicial: e.target.value })} /></label>
        <label>Saldo final <input aria-label="Saldo final del extracto" className={CLASE_CAMPO} value={f.saldoFinal} onChange={e => setF({ ...f, saldoFinal: e.target.value })} /></label>
      </div>
      <label className="block">Contenido (CSV sintético)<textarea aria-label="Contenido del extracto" rows={5} className={`${CLASE_CAMPO} w-full font-mono`} value={f.csv} onChange={e => setF({ ...f, csv: e.target.value })} /></label>
      <button disabled={ocupado || !f.cuentaBancariaId || !f.saldoInicial || !f.saldoFinal} className={CLASE_BOTON} onClick={importar}>Importar extracto</button>
    </div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Extractos importados</caption>
      <thead><tr>{["Id", "Período", "Saldo final", "Líneas", "Pendientes", ""].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(extractos ?? []).map(e => <tr key={e.id} className="border-t border-[var(--border)]"><td className="p-2">{e.id}</td><td className="p-2">{e.periodoDesde} a {e.periodoHasta}</td><td className="p-2">{e.saldoFinal}</td><td className="p-2">{e.lineas}</td><td className="p-2">{e.pendientes}</td>
        <td className="p-2"><button className={CLASE_BOTON} aria-pressed={sel === e.id} onClick={() => setSel(e.id)}>Abrir extracto {e.id}</button></td></tr>)}
        {extractos && !extractos.length && <tr><td className="p-2" colSpan={6}>No hay extractos.</td></tr>}</tbody></table></div>
    {sel && <>
      {resumen && <p role="status" aria-label="Resumen de conciliación">Saldo del extracto {resumen.saldoExtracto} · <span data-testid="conc-debitos">débitos conciliados (salidas del banco): {resumen.conciliado}</span> · <span data-testid="conc-creditos">créditos conciliados (entradas al banco): {resumen.conciliadoCreditos ?? "0.00"}</span> · líneas pendientes: {resumen.pendienteLineas.cantidad} (débitos {resumen.pendienteLineas.debitos}, créditos {resumen.pendienteLineas.creditos}) · en tránsito: {resumen.enTransito.cantidad} desembolsos por {resumen.enTransito.total} · depósitos en tránsito: {resumen.ingresosEnTransito?.cantidad ?? 0} ingresos por {resumen.ingresosEnTransito?.total ?? "0.00"}</p>}
      <div className="flex flex-wrap items-center gap-3"><button disabled={ocupado} className={CLASE_BOTON} onClick={auto}>Conciliar automáticamente</button>
        <button disabled={ocupado} className={CLASE_BOTON} onClick={autoIng}>Conciliar ingresos automáticamente</button>
        <label>Motivo para deshacer <input aria-label="Motivo para deshacer" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm" aria-label="Líneas del extracto"><caption className="pb-2 text-left">Líneas del extracto {sel}</caption>
        <thead><tr>{["#", "Fecha", "Descripción", "Referencia", "Monto", "Tipo", "Estado", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{lineas.map(l => <tr key={l.id} className="border-t border-[var(--border)]"><td className="p-2">{l.lineaNo}</td><td className="p-2">{l.fecha}</td><td className="p-2">{l.descripcion}</td><td className="p-2">{l.referencia ?? "—"}</td><td className="p-2">{l.monto}</td><td className="p-2" data-testid={`conc-tipo-${l.lineaNo}`}>{l.monto.startsWith("-") ? "Débito (salida)" : "Crédito (entrada)"}</td>
          <td className="p-2">{l.estado}{l.desembolsoId ? ` (desembolso ${l.desembolsoId})` : ""}{concIng[l.id] ? ` (ingreso ${concIng[l.id].ingresoId})` : ""}</td>
          <td className="flex flex-wrap gap-1 p-2">
            {l.estado === "PENDIENTE" && l.monto.startsWith("-") && <>
              <select aria-label={`Desembolso para la línea ${l.lineaNo}`} className={CLASE_CAMPO} value={asignar[l.id] ?? ""} onChange={e => setAsignar({ ...asignar, [l.id]: e.target.value })}>
                <option value="">Desembolso…</option>{emitidos.map(d => <option key={d.id} value={d.id}>{d.numeroVoucher ?? d.id} · {d.beneficiarioNombre} · {d.monto}</option>)}</select>
              <button disabled={ocupado || !asignar[l.id]} className={CLASE_BOTON} onClick={() => manual(l)}>Conciliar línea {l.lineaNo}</button></>}
            {l.estado === "PENDIENTE" && !l.monto.startsWith("-") && <>
              <select aria-label={`Ingreso para la línea ${l.lineaNo}`} className={CLASE_CAMPO} value={asignar[l.id] ?? ""} onChange={e => setAsignar({ ...asignar, [l.id]: e.target.value })}>
                <option value="">Ingreso…</option>{ingPend.map(i => <option key={i.id} value={i.id}>{i.referencia ?? `ingreso ${i.id}`} · {i.monto} {i.moneda}</option>)}</select>
              <button disabled={ocupado || !asignar[l.id]} className={CLASE_BOTON} onClick={() => manualIng(l)}>Conciliar ingreso línea {l.lineaNo}</button></>}
            {l.estado === "CONCILIADA" && concIng[l.id] && <button disabled={ocupado || !motivo} className={CLASE_BOTON} onClick={() => deshacerIng(l, concIng[l.id].conciliacionId)}>Deshacer ingreso línea {l.lineaNo}</button>}
            {l.estado === "CONCILIADA" && !concIng[l.id] && <button disabled={ocupado || !motivo} className={CLASE_BOTON} onClick={() => deshacer(l)}>Deshacer línea {l.lineaNo}</button>}
          </td></tr>)}</tbody></table></div>
    </>}
  </div>;
}
