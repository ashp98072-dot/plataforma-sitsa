"use client";
import { useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Libro de ventas", "Libro de compras", "Resumen de IVA", "Retenciones", "Conciliación"] as const;
const RUTA: Record<string, string> = { "Libro de ventas": "ventas", "Libro de compras": "compras", "Resumen de IVA": "iva", "Retenciones": "retenciones", "Conciliación": "conciliacion" };
const hoy = () => new Date().toISOString().slice(0, 10);
type Libro = { aviso: string; formato: string; desde: string; hasta: string; lineas: { fecha: string; documento: string; tipo: string; nit: string | null; nombre: string | null; base: string; iva: string; total: string; moneda: string; marcas: string[] }[]; totales: { base: string; iva: string; total: string; documentos: number; anuladas: number; sinDesglose: number }; sinEntidad?: number };
type Iva = { aviso: string; desde: string; hasta: string; ventas: { base: string; iva: string; documentos: number; sinDesglose: number }; compras: { base: string; iva: string; documentos: number }; retencionesIvaRecibidas: string; ivaPorPagarAntesDeRetenciones: string; ivaPorPagarDespuesDeRetenciones: string; sinEntidad: number };
type Ret = { aviso: string; desde: string; hasta: string; lineas: { fecha: string; documento: string; nit: string | null; nombre: string | null; ivaFactura: string; porcentaje: number; retencion: string }[]; total: string };
type Con = { aviso: string; desde: string; hasta: string; lineas: { facturaId: number; documento: string; estadoDocumento: string; totalDocumento: string; asientoId: number | null; totalAsiento: string | null; estado: string; diferencia: string | null }[]; resumen: Record<string, number>; conciliado: boolean };

export function ReportesFiscalesPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Reportes fiscales" tabs={TABS} descripcion="Libros de compras y ventas, resumen de IVA, retenciones y conciliación documento ↔ partida por entidad fiscal. Formato interno de laboratorio: NO es una declaración ni el formato ASISTE LIBROS, que no está homologado. Requiere autorización fiscal de consulta (B1) sobre la entidad.">
    {(ctx, tab) => <Reporte key={tab} ctx={ctx} tab={tab} />}
  </LabShell>;
}

function Reporte({ ctx, tab }: { ctx: ContextoLab; tab: string }) {
  const ruta = RUTA[tab], base = `${ctx.raiz}/reportes-fiscales/${ruta}`, [rango, setRango] = useState({ desde: `${hoy().slice(0, 7)}-01`, hasta: hoy() });
  const [datos, setDatos] = useState<unknown>(null), [error, setError] = useState("");
  const generar = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setDatos(null); try { setDatos((await api(`${base}?${ctx.q}&desde=${rango.desde}&hasta=${rango.hasta}`)).reporte); } catch (x) { setError((x as Error).message); } };
  const aviso = (datos as { aviso?: string } | null)?.aviso;
  return <div className="space-y-4">
    <Aviso error={error} ok="" />
    <form className="flex flex-wrap items-end gap-2 print:hidden" onSubmit={generar} aria-label={`Filtros de ${tab}`}>
      <label>Desde <input type="date" className={CLASE_CAMPO} value={rango.desde} onChange={e => setRango({ ...rango, desde: e.target.value })} required /></label>
      <label>Hasta <input type="date" className={CLASE_CAMPO} value={rango.hasta} onChange={e => setRango({ ...rango, hasta: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Generar {tab.toLowerCase()}</button>
    </form>
    {datos != null && <>
      <div className="flex gap-2 print:hidden">
        {ruta !== "iva" && <a className={CLASE_BOTON} href={`${base}?${ctx.q}&desde=${rango.desde}&hasta=${rango.hasta}&formato=csv`}>Exportar CSV</a>}
        <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button>
      </div>
      {(ruta === "ventas" || ruta === "compras") && <LibroTabla l={datos as Libro} nombre={tab} />}
      {ruta === "iva" && <IvaTabla r={datos as Iva} />}
      {ruta === "retenciones" && <RetTabla r={datos as Ret} />}
      {ruta === "conciliacion" && <ConTabla r={datos as Con} />}
      {aviso && <p className="text-sm">{aviso}</p>}
    </>}
  </div>;
}
function LibroTabla({ l, nombre }: { l: Libro; nombre: string }) {
  return <>
    {!!l.sinEntidad && <p role="status">Hay {l.sinEntidad} documento(s) sin entidad asignada que no se incluyen en este libro.</p>}
    <p role="status">Totales: base {l.totales.base} · IVA {l.totales.iva} · total {l.totales.total} · {l.totales.documentos} documento(s), {l.totales.anuladas} anulada(s), {l.totales.sinDesglose} sin desglose.</p>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">{nombre} del {l.desde} al {l.hasta}</caption>
      <thead><tr>{["Fecha", "Documento", "NIT", "Nombre", "Base", "IVA", "Total", "Marcas"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{l.lineas.map((x, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{x.fecha}</td><td className="p-2">{x.documento}</td><td className="p-2">{x.nit ?? ""}</td><td className="p-2">{x.nombre ?? ""}</td><td className={CLASE_NUM}>{x.base}</td><td className={CLASE_NUM}>{x.iva}</td><td className={CLASE_NUM}>{x.total}</td><td className="p-2">{x.marcas.join(", ")}</td></tr>)}
        {!l.lineas.length && <tr><td className="p-2" colSpan={8}>Sin documentos en el período.</td></tr>}</tbody></table></div>
  </>;
}
function IvaTabla({ r }: { r: Iva }) {
  const f: [string, string][] = [["Ventas — base", r.ventas.base], ["Ventas — IVA", r.ventas.iva], ["Compras — base", r.compras.base], ["Compras — IVA", r.compras.iva], ["Retenciones de IVA recibidas", r.retencionesIvaRecibidas], ["IVA por pagar antes de retenciones", r.ivaPorPagarAntesDeRetenciones], ["IVA por pagar después de retenciones", r.ivaPorPagarDespuesDeRetenciones]];
  return <>
    {r.sinEntidad > 0 && <p role="status">Hay {r.sinEntidad} documento(s) sin entidad asignada fuera de este resumen.</p>}
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Resumen de IVA del {r.desde} al {r.hasta}</caption>
      <thead><tr><th scope="col" className={CLASE_TH}>Concepto</th><th scope="col" className={CLASE_TH}>Importe</th></tr></thead>
      <tbody>{f.map(([k, v]) => <tr key={k} className="border-t border-[var(--border)]"><td className="p-2">{k}</td><td className={CLASE_NUM}>{v}</td></tr>)}</tbody></table></div>
    <p className="text-sm">Documentos de ventas: {r.ventas.documentos} ({r.ventas.sinDesglose} sin desglose) · de compras: {r.compras.documentos}.</p>
  </>;
}
function RetTabla({ r }: { r: Ret }) {
  return <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Retenciones de IVA del {r.desde} al {r.hasta} — total {r.total}</caption>
    <thead><tr>{["Fecha", "Documento", "NIT", "Nombre", "IVA de la factura", "%", "Retención"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
    <tbody>{r.lineas.map((x, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{x.fecha}</td><td className="p-2">{x.documento}</td><td className="p-2">{x.nit ?? ""}</td><td className="p-2">{x.nombre ?? ""}</td><td className={CLASE_NUM}>{x.ivaFactura}</td><td className={CLASE_NUM}>{x.porcentaje}</td><td className={CLASE_NUM}>{x.retencion}</td></tr>)}
      {!r.lineas.length && <tr><td className="p-2" colSpan={7}>Sin retenciones en el período.</td></tr>}</tbody></table></div>;
}
function ConTabla({ r }: { r: Con }) {
  return <>
    <p role="status">{r.conciliado ? "Todos los documentos concilian con su partida." : "Hay documentos sin conciliar."} {Object.entries(r.resumen).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Conciliación documento ↔ partida del {r.desde} al {r.hasta}</caption>
      <thead><tr>{["Documento", "Estado del documento", "Total documento", "Partida", "Total partida", "Resultado", "Diferencia"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{r.lineas.map(x => <tr key={x.facturaId} className="border-t border-[var(--border)]"><td className="p-2">{x.documento}</td><td className="p-2">{x.estadoDocumento}</td><td className={CLASE_NUM}>{x.totalDocumento}</td><td className="p-2">{x.asientoId ?? "—"}</td><td className={CLASE_NUM}>{x.totalAsiento ?? "—"}</td><td className="p-2">{x.estado}</td><td className={CLASE_NUM}>{x.diferencia ?? ""}</td></tr>)}
        {!r.lineas.length && <tr><td className="p-2" colSpan={7}>Sin documentos en el período.</td></tr>}</tbody></table></div>
  </>;
}
