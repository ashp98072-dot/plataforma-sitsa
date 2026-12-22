"use client";
import { useState } from "react";
import { AutorizacionContenidoPanel } from "./autorizacion-contenido-panel";
import { LabShell, api, type ContextoLab } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, nuevaClave } from "./tesoreria-comun";

type Det = { detalleId: number; linea: number; descripcion: string; cantidad: string; total: string; devuelta: string; disponible: string; montoDevuelto: string; montoDisponible: string };
type Dev = { id: number; fecha: string; total: string; motivo: string; estado: string; notaCreditoId: number | null; efectoFinanciero: string; autorizadoPor: number | null; lineas: { linea: number; cantidad: string; monto: string }[] };
type Vista = { factura: { id: number; documento: string; total: string; estado: string }; trazabilidad: { obligacion: { tipoEvento: string; vigente: boolean; eventoId: number } | null; recepciones: { lineaCompraId: number }[] }; detalle: Det[]; devoluciones: Dev[] };
type Conc = { activas: string; acreditadas: string; sinAcreditar: string; notasVigentesVinculadas: string; inconsistentes: number; lineasExcedidas: number; cuadra: boolean };
const cod = (e: unknown) => `${(e as { codigo?: string }).codigo ?? ""} ${(e as Error).message}`.trim();

function Devoluciones({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/cxp/devoluciones`;
  const [facturaId, setFacturaId] = useState(""), [vista, setVista] = useState<Vista | null>(null), [conc, setConc] = useState<Conc | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [filas, setFilas] = useState([{ descripcion: "", cantidad: "", total: "" }]);
  const [fecha, setFecha] = useState(""), [motivo, setMotivo] = useState(""), [cants, setCants] = useState<Record<number, string>>({}), [clave, setClave] = useState(() => nuevaClave("dev"));
  const [nc, setNc] = useState<Record<number, string>>({}), [rev, setRev] = useState<number | null>(null), [rFecha, setRFecha] = useState(""), [rMotivo, setRMotivo] = useState(""), [rAut, setRAut] = useState("");
  async function consultar(f = facturaId) { setError(""); try { setVista(await api(`${base}?${ctx.q}&factura=${encodeURIComponent(f)}`)); } catch (e) { setVista(null); setError(cod(e)); } }
  async function conciliar() { setError(""); try { setConc(await api(`${base}/conciliacion?${ctx.q}`)); } catch (e) { setError(cod(e)); } }
  async function accion(fn: () => Promise<string>) { setError(""); setOk(""); try { setOk(await fn()); await consultar(); } catch (e) { setError(cod(e)); } }
  const lineasPedidas = Object.entries(cants).filter(([, v]) => v.trim()).map(([k, v]) => ({ linea: Number(k), cantidad: v.trim() }));
  const contRev = JSON.stringify({ devolucionId: rev, fecha: rFecha, motivo: rMotivo.trim() });
  return <section className="space-y-3">
    <Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-2"><label>Factura de CxP (n.º) <input data-testid="dv-factura" inputMode="numeric" className={CLASE_CAMPO} value={facturaId} onChange={e => setFacturaId(e.target.value)} /></label>
      <button data-testid="dv-consultar" className={CLASE_BOTON} disabled={!facturaId} onClick={() => consultar()}>Consultar</button>
      <button data-testid="dv-conciliar" className={CLASE_BOTON} onClick={conciliar}>Conciliar devoluciones</button></div>
    {conc && <p data-testid="dv-conciliacion" role="status">Activas Q{conc.activas} · acreditadas Q{conc.acreditadas} · notas vigentes vinculadas Q{conc.notasVigentesVinculadas} · sin acreditar Q{conc.sinAcreditar} · {conc.cuadra ? "Cuadra" : "No cuadra"}</p>}
    {vista && <>
      <p data-testid="dv-trazabilidad">Factura {vista.factura.documento} (Q{vista.factura.total}) · Obligación: {vista.trazabilidad.obligacion ? `${vista.trazabilidad.obligacion.tipoEvento}${vista.trazabilidad.obligacion.vigente ? " vigente" : " reversada"} (evento ${vista.trazabilidad.obligacion.eventoId})` : "sin contabilizar"} · Recepciones vinculadas: {vista.trazabilidad.recepciones.length}</p>
      {!vista.detalle.length ? <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>Declarar el detalle de la compra (debe sumar el total del documento)</legend>
        {filas.map((f, i) => <div key={i} className="flex gap-2"><input data-testid={`dt-desc-${i}`} aria-label={`Descripción ${i + 1}`} placeholder="Descripción" className={CLASE_CAMPO} value={f.descripcion} onChange={e => setFilas(filas.map((x, j) => j === i ? { ...x, descripcion: e.target.value } : x))} />
          <input data-testid={`dt-cant-${i}`} aria-label={`Cantidad ${i + 1}`} placeholder="Cantidad" inputMode="decimal" className={CLASE_CAMPO} value={f.cantidad} onChange={e => setFilas(filas.map((x, j) => j === i ? { ...x, cantidad: e.target.value } : x))} />
          <input data-testid={`dt-total-${i}`} aria-label={`Total ${i + 1}`} placeholder="Total Q" inputMode="decimal" className={CLASE_CAMPO} value={f.total} onChange={e => setFilas(filas.map((x, j) => j === i ? { ...x, total: e.target.value } : x))} /></div>)}
        <div className="flex gap-2"><button className={CLASE_BOTON} onClick={() => setFilas([...filas, { descripcion: "", cantidad: "", total: "" }])}>Agregar línea</button>
          <button data-testid="dt-declarar" className={CLASE_BOTON} onClick={() => accion(async () => { await api(`${base}/detalle?${ctx.q}`, { method: "POST", body: { facturaId: Number(facturaId), lineas: filas } }); return "Detalle de la compra declarado."; })}>Declarar detalle</button></div>
      </fieldset> : <>
        <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="dv-detalle"><thead><tr><th className={CLASE_TH}>Línea</th><th>Descripción</th><th>Cantidad</th><th>Total</th><th>Devuelta</th><th>Disponible</th><th>Monto disponible</th><th>Devolver</th></tr></thead><tbody>
          {vista.detalle.map(d => <tr key={d.detalleId} data-testid={`dv-linea-${d.linea}`}><td>{d.linea}</td><td>{d.descripcion}</td><td>{d.cantidad}</td><td>{d.total}</td><td>{d.devuelta}</td><td>{d.disponible}</td><td>{d.montoDisponible}</td>
            <td><input data-testid={`dv-cant-${d.linea}`} aria-label={`Cantidad a devolver de la línea ${d.linea}`} inputMode="decimal" className={CLASE_CAMPO} value={cants[d.linea] ?? ""} onChange={e => setCants({ ...cants, [d.linea]: e.target.value })} /></td></tr>)}
        </tbody></table></div>
        <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>Registrar devolución (efecto administrativo)</legend>
          <label>Fecha <input data-testid="dv-fecha" type="date" className={CLASE_CAMPO} value={fecha} onChange={e => setFecha(e.target.value)} /></label>
          <label className="block">Motivo <input data-testid="dv-motivo" className={`${CLASE_CAMPO} w-full`} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
          <button data-testid="dv-registrar" className={CLASE_BOTON} disabled={!fecha || motivo.trim().length < 3 || !lineasPedidas.length} onClick={() => accion(async () => { const d = await api(base + `?${ctx.q}`, { method: "POST", body: { facturaId: Number(facturaId), fecha, motivo, lineas: lineasPedidas, claveIdempotencia: clave } }); setClave(nuevaClave("dev")); setCants({}); return `Devolución #${d.devolucionId} registrada por Q${d.total}.`; })}>Registrar devolución</button>
        </fieldset>
        <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="dv-lista"><thead><tr><th className={CLASE_TH}>#</th><th>Fecha</th><th>Total</th><th>Estado</th><th>Efecto financiero</th><th>Motivo</th><th /></tr></thead><tbody>
          {vista.devoluciones.map(d => <tr key={d.id} data-testid={`dv-fila-${d.id}`}><td>{d.id}</td><td>{d.fecha}</td><td>{d.total}</td><td>{d.estado}</td><td>{d.efectoFinanciero}{d.notaCreditoId ? ` (nota ${d.notaCreditoId})` : ""}</td><td>{d.motivo}</td>
            <td>{d.estado === "ACTIVA" && d.notaCreditoId == null && <span className="flex gap-1"><input data-testid={`dv-nc-${d.id}`} aria-label={`Número de la nota del proveedor para la devolución ${d.id}`} placeholder="N.º nota proveedor" className={CLASE_CAMPO} value={nc[d.id] ?? ""} onChange={e => setNc({ ...nc, [d.id]: e.target.value })} />
              <button data-testid={`dv-acreditar-${d.id}`} className={CLASE_BOTON} disabled={!(nc[d.id] ?? "").trim()} onClick={() => accion(async () => { const r = await api(`${base}/acreditar?${ctx.q}`, { method: "POST", body: { devolucionId: d.id, numero: nc[d.id] } }); return `Devolución #${d.id} acreditada con la nota ${r.notaId}.`; })}>Acreditar con nota de crédito</button></span>}
              {d.estado === "ACTIVA" && <button data-testid={`dv-revertir-${d.id}`} className={CLASE_BOTON} onClick={() => setRev(d.id)}>Revertir</button>}</td></tr>)}
        </tbody></table></div>
        {rev !== null && <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>Preparar reverso de la devolución {rev}</legend>
          <label>Fecha del reverso <input data-testid="rv-fecha" type="date" className={CLASE_CAMPO} value={rFecha} onChange={e => setRFecha(e.target.value)} /></label>
          <label className="block">Motivo <input data-testid="rv-motivo" className={`${CLASE_CAMPO} w-full`} value={rMotivo} onChange={e => setRMotivo(e.target.value)} /></label>
          <label className="block">Contenido a entregar a quien autoriza <input data-testid="rv-contenido" readOnly className={`${CLASE_CAMPO} w-full font-mono text-sm`} value={contRev} /></label>
          <label>N.º de autorización de la segunda persona <input data-testid="rv-autorizacion" inputMode="numeric" className={CLASE_CAMPO} value={rAut} onChange={e => setRAut(e.target.value)} /></label>
          <button data-testid="rv-ejecutar" className={CLASE_BOTON} disabled={!rFecha || rMotivo.trim().length < 3 || !rAut} onClick={() => accion(async () => { await api(`${base}/revertir?${ctx.q}`, { method: "POST", body: { devolucionId: rev, fecha: rFecha, motivo: rMotivo, autorizacionId: Number(rAut) } }); setRev(null); setRAut(""); return `Devolución #${rev} revertida.`; })}>Aplicar reverso autorizado</button>
        </fieldset>}
      </>}
    </>}
  </section>;
}

export function DevolucionesCompraPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Devoluciones de compra (laboratorio)" descripcion="Devoluciones sobre una factura de CxP con detalle declarado: cantidad y monto disponibles, efecto administrativo, acreditación única con la nota de crédito del proveedor y reverso autorizado por una segunda persona. Laboratorio sintético: no sustituye la política de Contabilidad." tabs={["Devoluciones", "Autorizar"]}>
    {(ctx, tab) => tab === "Devoluciones" ? <Devoluciones ctx={ctx} /> : <AutorizacionContenidoPanel ctx={ctx} operaciones={["C06_REVERSO"]} />}
  </LabShell>;
}
