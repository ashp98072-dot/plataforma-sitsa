"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Balance jerárquico", "Anticipos de clientes", "Cartera vs Mayor"] as const;
type FilaJ = { cuentaId: number; codigo: string; nombre: string; nivel: number; imputable: boolean; tieneHijas: boolean; saldoInicial: string; debe: string; haber: string; saldoFinal: string };
type BalJ = { filas: FilaJ[]; totales: { debe: string; haber: string; saldoInicial: string; saldoFinal: string }; movimientosEnAgrupadoras: { codigo: string; debe: string; haber: string }[]; estado: string; aviso: string };
type FilaA = { anticipoId: number; cliente: string | null; clienteId: number; fecha: string; referencia: string; moneda: string; anticipado: string; aplicado: string; saldo: string; aplicaciones: { aplicacionId: number; facturaId: number; monto: string }[] };
type RepA = { filas: FilaA[]; auxiliarSaldo: string; mayorAnticipos: string | null; diferencia: string | null; estado: string; aviso: string };
type RepC = { auxiliarCartera: string; mayorClientes: string | null; diferencia: string | null; efectoNetoNotas: string; residuoNoExplicado: string | null; estado: string; aviso: string; porEfecto: { notaId: number; facturaId: number; efecto: string; monto: string }[] };

/** MIL-CONSOL-02 Bloque B/C — reportes financieros de laboratorio (solo lectura): jerarquía padre/hijo, anticipos y cartera frente al Mayor, con CSV e impresión. */
export function ReportesFinancierosPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Reportes financieros (laboratorio)" tabs={TABS} descripcion="Vistas de solo lectura con filtros, exportación CSV e impresión. Las diferencias frente al Mayor se muestran tal cual; nada se ajusta ni se oculta.">
    {(ctx, tab) => tab === TABS[0] ? <BalanceJ ctx={ctx} /> : tab === TABS[1] ? <Anticipos ctx={ctx} /> : <Cartera ctx={ctx} />}
  </LabShell>;
}

function BalanceJ({ ctx }: { ctx: ContextoLab }) {
  const [desde, setDesde] = useState(""), [hasta, setHasta] = useState(""), [d, setD] = useState<BalJ | null>(null), [error, setError] = useState("");
  const qs = `${ctx.q}${desde ? `&desde=${desde}` : ""}${hasta ? `&hasta=${hasta}` : ""}`, url = `${ctx.raiz}/reportes/balance-jerarquico?${qs}`;
  const cargar = useCallback(() => { setError(""); api(url).then(x => setD(x.balance)).catch(e => { setD(null); setError(e.message); }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Desde <input type="date" aria-label="Desde" className={CLASE_CAMPO} value={desde} onChange={e => setDesde(e.target.value)} /></label>
      <label>Hasta <input type="date" aria-label="Hasta" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a><button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
    {d && <><p>Estado: <strong>{d.estado}</strong>. {d.aviso}</p>
      {d.movimientosEnAgrupadoras.length > 0 && <p role="alert">Movimientos en cuentas agrupadoras: {d.movimientosEnAgrupadoras.map(m => `${m.codigo} (${m.debe}/${m.haber})`).join(", ")}</p>}
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Balance de comprobación jerárquico</caption>
        <thead><tr>{["Cuenta", "Nombre", "Nivel", "Imputable", "Saldo inicial", "Debe", "Haber", "Saldo final"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.filas.map(f => <tr key={f.cuentaId} className={`border-t border-[var(--border)] ${f.tieneHijas ? "font-semibold" : ""}`}><td className="p-2" style={{ paddingLeft: `${f.nivel * 14}px` }}>{f.codigo}</td><td className="p-2">{f.nombre}</td><td className={CLASE_NUM}>{f.nivel}</td><td className="p-2">{f.imputable ? "Sí" : "No (agrupadora)"}</td>
          <td className={CLASE_NUM}>{f.saldoInicial}</td><td className={CLASE_NUM}>{f.debe}</td><td className={CLASE_NUM}>{f.haber}</td><td className={CLASE_NUM}>{f.saldoFinal}</td></tr>)}
          <tr className="border-t font-semibold"><td className="p-2" colSpan={4}>Total (solo cuentas hoja)</td><td className={CLASE_NUM}>{d.totales.saldoInicial}</td><td className={CLASE_NUM}>{d.totales.debe}</td><td className={CLASE_NUM}>{d.totales.haber}</td><td className={CLASE_NUM}>{d.totales.saldoFinal}</td></tr></tbody></table></div></>}
  </div>;
}

function Anticipos({ ctx }: { ctx: ContextoLab }) {
  const [hasta, setHasta] = useState(""), [d, setD] = useState<RepA | null>(null), [error, setError] = useState("");
  const qs = `${ctx.q}${hasta ? `&hasta=${hasta}` : ""}`, url = `${ctx.raiz}/reportes-lab/anticipos-clientes?${qs}`;
  const cargar = useCallback(() => { setError(""); api(url).then(x => setD(x.reporte)).catch(e => { setD(null); setError(e.message); }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Corte <input type="date" aria-label="Corte" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a><button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
    {d && <><p>Auxiliar {d.auxiliarSaldo} · Mayor de Anticipos {d.mayorAnticipos ?? "—"} · Diferencia {d.diferencia ?? "—"} · Estado <strong>{d.estado}</strong>. {d.aviso}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Anticipos de clientes</caption>
        <thead><tr>{["Anticipo", "Cliente", "Fecha", "Referencia", "Moneda", "Anticipado", "Aplicado", "Saldo", "Aplicaciones (factura)"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.filas.map(f => <tr key={f.anticipoId} className="border-t border-[var(--border)]"><td className="p-2">{f.anticipoId}</td><td className="p-2">{f.cliente ?? `#${f.clienteId}`}</td><td className="p-2">{f.fecha}</td><td className="p-2">{f.referencia}</td><td className="p-2">{f.moneda}</td>
          <td className={CLASE_NUM}>{f.anticipado}</td><td className={CLASE_NUM}>{f.aplicado}</td><td className={CLASE_NUM}>{f.saldo}</td><td className="p-2">{f.aplicaciones.map(a => `F${a.facturaId}: ${a.monto}`).join("; ") || "—"}</td></tr>)}</tbody></table>
        {!d.filas.length && <p>No hay anticipos en esta entidad.</p>}</div></>}
  </div>;
}

function Cartera({ ctx }: { ctx: ContextoLab }) {
  const [d, setD] = useState<RepC | null>(null), [error, setError] = useState(""), url = `${ctx.raiz}/reportes-lab/cartera-mayor?${ctx.q}`;
  const cargar = useCallback(() => { setError(""); api(url).then(x => setD(x.reporte)).catch(e => { setD(null); setError(e.message); }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <p className="print:hidden"><a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a> <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></p>
    {d && <><p>Estado: <strong>{d.estado}</strong>. {d.aviso}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Cartera frente al Mayor de Clientes</caption><tbody>
        {([["Auxiliar de cartera", d.auxiliarCartera], ["Mayor de Clientes", d.mayorClientes ?? "—"], ["Diferencia", d.diferencia ?? "—"], ["Efecto neto de notas (sin asiento)", d.efectoNetoNotas], ["Residuo no explicado", d.residuoNoExplicado ?? "—"]] as const).map(([k, v]) => <tr key={k} className="border-t border-[var(--border)]"><th scope="row" className="p-2 text-left">{k}</th><td className={CLASE_NUM}>{v}</td></tr>)}</tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Efectos de notas</caption><thead><tr>{["Nota", "Factura", "Efecto", "Monto"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.porEfecto.map(x => <tr key={`${x.notaId}-${x.efecto}`} className="border-t border-[var(--border)]"><td className="p-2">{x.notaId}</td><td className="p-2">{x.facturaId}</td><td className="p-2">{x.efecto}</td><td className={CLASE_NUM}>{x.monto}</td></tr>)}</tbody></table></div></>}
  </div>;
}
