"use client";
import { CxcCompensacionesLab } from '@/components/contabilidad/cxc-compensaciones-lab';

import { useEffect, useState } from "react";
import { parsearMontoCobro } from "@/lib/contabilidad/cxc/monto";
import { lineaBitacora, type EventoBitacoraVista } from "@/lib/facturacion/bitacora-formato";
import { CobrosAplicadosPanel } from "@/components/contabilidad/cobros-aplicados-panel";
import { AnticiposCxcLab } from '@/components/contabilidad/anticipos-cxc-lab';
import { CxcAntiguedad } from '@/components/contabilidad/cxc-antiguedad';
import { CxcCondicionesLab } from '@/components/contabilidad/cxc-condiciones-lab';
import { CxcCuotasLab } from '@/components/contabilidad/cxc-cuotas-lab';
import { CxcNotasLab } from '@/components/contabilidad/cxc-notas-lab';
import { CxcDevolucionesLab } from '@/components/contabilidad/cxc-devoluciones-lab';
import { CxcAbiertosLab } from '@/components/contabilidad/cxc-abiertos-lab';
import { CxcCarteraUnificadaLab } from '@/components/contabilidad/cxc-cartera-unificada-lab';
import { CxcLimitesLab } from '@/components/contabilidad/cxc-limites-lab';
import { CxcEstadoCuentaLab } from '@/components/contabilidad/cxc-estado-cuenta-lab';
import { CxcEstadoCuentaPresentacionLab } from '@/components/contabilidad/cxc-estado-cuenta-presentacion-lab';

type Entidad = { id: number; codigo: string; nombre: string; activa: number };
type Documento = {
  moneda: string | null; facturaId: number; clienteId: number; cliente: string; numeroFactura: string | null; fechaEmision: string | null; estadoAdmin: "Emitida" | "Anulada";
  estadoFinanciero: "SIN_PAGOS" | "PARCIAL" | "PAGADA" | "ANULADA"; montoOriginal: string; totalPagado: string; anticipoAplicado?:string; ajusteNotas?:string; saldoInformativo: string | null; cantidadPagos: number;
};
type Totales = { moneda: string | null; cantidad: number; montoOriginal: string | null; totalPagado: string | null; saldoInformativo: string | null };
type Cobro = { moneda: string | null; id: number; facturaId: number; numeroFactura: string | null; cliente: string; fechaPago: string; monto: string; medioPago: string | null; referencia: string | null; observaciones: string | null };
type Legado = { id: number; cliente: string; documento: string | null; fecha: string; vencimiento: string | null; monto: string; saldo: string; estado: string };

const campo = "rounded border border-[var(--border)] bg-[var(--input)] p-2 text-sm";
const boton = "rounded border border-[var(--border)] px-3 py-1 text-sm hover:bg-[var(--input)] disabled:opacity-50";
const q = (n: string | null, moneda: string | null = null) => n == null ? "—" : `${moneda ?? "Moneda no registrada"} ${Number(n).toLocaleString("es-GT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const SITUACION: Record<Documento["estadoFinanciero"], string> = { SIN_PAGOS: "Sin liquidar", PARCIAL: "Parcial", PAGADA: "Liquidada", ANULADA: "Anulada" };
const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Guatemala" });
async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: "no-store", ...init });
  const data = await res.json().catch(() => ({ error: "Respuesta inválida del servidor." }));
  if (!res.ok) throw new Error(data.error || "No se pudo completar la operación.");
  return data;
}

export function CxcClient({ slug, puedeVer, puedeCobrar, puedeVerBitacora = false, puedeAnularCobro = false, anticiposLab = false, sesionAnticipos = '' }: { slug: string; puedeVer: boolean; puedeCobrar: boolean; puedeVerBitacora?: boolean; puedeAnularCobro?: boolean; anticiposLab?: boolean; sesionAnticipos?: string }) {
  const [entidades, setEntidades] = useState<Entidad[]>([]);
  const [entidadId, setEntidadId] = useState("");
  const [vista, setVista] = useState<"documentos" | "cobros" | "aplicados" | "bitacora" | "legado" | "anticipos" | "antiguedad" | "condiciones" | "estado" | "migrados" | "devoluciones" | "notas" | "cartera-unificada" | "limites" | "cuotas" | "compensaciones">("documentos");
  const [error, setError] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/empresas/${slug}/contabilidad/entidades`, { cache: "no-store", signal: ac.signal })
      .then(async r => ({ ok: r.ok, d: await r.json() }))
      .then(({ ok, d }) => {
        if (ac.signal.aborted) return;
        if (!ok) return setError(d.error ?? "No se pudieron cargar las entidades.");
        const activas = (d.entidades as Entidad[]).filter(e => Number(e.activa) === 1);
        setEntidades(activas);
        if (activas.length === 1) setEntidadId(String(activas[0].id));
      }).catch(() => { if (!ac.signal.aborted) setError("No se pudieron cargar las entidades."); });
    return () => ac.abort();
  }, [slug]);
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Cuentas por cobrar</h1>
    <p className="text-sm text-[var(--muted)]">Facturas emitidas a clientes y sus cobros, tal como se registran en Facturación. Saldo informativo = total de la factura − cobros registrados{anticiposLab ? ' − anticipos aplicados y ajustes de notas de laboratorio' : ''}; no es la cartera legal de Milenium. Los registros manuales anteriores se consultan aparte, sin mezclarse con estos saldos.</p>
    <label className="block text-sm">Libro contable (entidad)
      <select className={`${campo} ml-2`} value={entidadId} onChange={e => setEntidadId(e.target.value)} aria-label="Entidad">
        <option value="">Seleccionar entidad</option>{entidades.map(e => <option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}
      </select></label>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {entidadId && puedeVer && <>
      <div className="flex gap-2">
        <button type="button" className={boton} aria-pressed={vista === "documentos"} onClick={() => setVista("documentos")}>Documentos</button>
        <button type="button" className={boton} aria-pressed={vista === "antiguedad"} onClick={() => setVista("antiguedad")}>Antigüedad</button>
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "cartera-unificada"} onClick={() => setVista("cartera-unificada")}>Cartera unificada</button>}
        {anticiposLab && <a className={boton} href={`/e/${encodeURIComponent(slug)}/contabilidad/monedas`}>Simular diferencia cambiaria</a>}
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "limites"} onClick={() => setVista("limites")}>Límites de crédito</button>}
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "condiciones"} onClick={() => setVista("condiciones")}>Condiciones</button>}
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "cuotas"} onClick={() => setVista("cuotas")}>Planes de cuotas</button>}
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "compensaciones"} onClick={() => setVista("compensaciones")}>Compensaciones</button>}
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "notas"} onClick={() => setVista("notas")}>Notas de cartera</button>}
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "devoluciones"} onClick={() => setVista("devoluciones")}>Devoluciones</button>}
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "migrados"} onClick={() => setVista("migrados")}>Documentos migrados</button>}
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "estado"} onClick={() => setVista("estado")}>Estado de cuenta</button>}
        <button type="button" className={boton} aria-pressed={vista === "cobros"} onClick={() => setVista("cobros")}>Cobros</button>
        <button type="button" className={boton} aria-pressed={vista === "aplicados"} onClick={() => setVista("aplicados")}>Cobros a varias facturas</button>
        {anticiposLab && <button type="button" className={boton} aria-pressed={vista === "anticipos"} onClick={() => setVista("anticipos")}>Anticipos sintéticos</button>}
        {puedeVerBitacora && <button type="button" className={boton} aria-pressed={vista === "bitacora"} onClick={() => setVista("bitacora")}>Bitácora</button>}
        <button type="button" className={boton} aria-pressed={vista === "legado"} onClick={() => setVista("legado")}>Registros manuales (legado)</button>
      </div>
      {vista === "documentos" && <Documentos key={`d${entidadId}`} slug={slug} entidadId={entidadId} puedeCobrar={puedeCobrar} />}
      {vista === "antiguedad" && <CxcAntiguedad key={`g${entidadId}`} slug={slug} entidadId={entidadId} />}
      {vista === "cartera-unificada" && anticiposLab && <CxcCarteraUnificadaLab key={`cu${entidadId}`} slug={slug} entidadId={entidadId} />}
      {vista === "limites" && anticiposLab && <CxcLimitesLab key={`lim${entidadId}`} slug={slug} entidadId={entidadId} puedeEditar={puedeCobrar} />}
      {vista === "condiciones" && anticiposLab && <CxcCondicionesLab key={`co${entidadId}`} slug={slug} entidadId={entidadId} puedeEditar={puedeCobrar} />}
      {vista === "cuotas" && anticiposLab && <CxcCuotasLab key={`cuotas${entidadId}`} slug={slug} entidadId={entidadId} puedeEditar={puedeCobrar} />}
      {vista === "compensaciones" && anticiposLab && <CxcCompensacionesLab key={`comp${entidadId}`} slug={slug} entidadId={entidadId} puedeCrear={puedeCobrar} puedeReversar={puedeAnularCobro} />}
      {vista === "notas" && anticiposLab && <CxcNotasLab key={`not${entidadId}`} slug={slug} entidadId={entidadId} puedeEditar={puedeCobrar} />}
      {vista === "devoluciones" && anticiposLab && <CxcDevolucionesLab key={`dev${entidadId}`} slug={slug} entidadId={entidadId} puedeEditar={puedeCobrar} puedeReversar={puedeAnularCobro} sesion={sesionAnticipos} />}
      {vista === "migrados" && anticiposLab && <CxcAbiertosLab key={`mi${entidadId}`} slug={slug} entidadId={entidadId} puedeCobrar={puedeCobrar} puedeReversar={puedeAnularCobro} sesion={sesionAnticipos} />}
      {vista === "estado" && anticiposLab && <CxcEstadoCuentaLab key={`ec${entidadId}`} slug={slug} entidadId={entidadId} />}
      {vista === "estado" && anticiposLab && <CxcEstadoCuentaPresentacionLab key={`ep${entidadId}`} slug={slug} entidadId={entidadId} />}
      {vista === "cobros" && <Cobros key={`c${entidadId}`} slug={slug} entidadId={entidadId} />}
      {vista === "aplicados" && <CobrosAplicadosPanel key={`a${entidadId}`} slug={slug} entidadId={entidadId} puedeCobrar={puedeCobrar} puedeAnular={puedeAnularCobro} laboratorio={anticiposLab} />}
      {vista === "anticipos" && anticiposLab && <AnticiposCxcLab key={`an${entidadId}`} slug={slug} entidadId={entidadId} puedeCobrar={puedeCobrar} puedeReversar={puedeAnularCobro} sesion={sesionAnticipos} />}
      {vista === "bitacora" && puedeVerBitacora && <Bitacora key={`b${entidadId}`} slug={slug} entidadId={entidadId} />}
      {vista === "legado" && <LegadoManual key={`l${entidadId}`} slug={slug} entidadId={entidadId} />}
    </>}
    {!puedeVer && <p>Sin permiso para ver Cuentas por cobrar.</p>}
  </div>;
}

function Documentos({ slug, entidadId, puedeCobrar }: { slug: string; entidadId: string; puedeCobrar: boolean }) {
  const base = `/api/empresas/${slug}/contabilidad/cxc`;
  const [version, setVersion] = useState(0);
  const [f, setF] = useState({ alcance: "abiertas", textoCliente: "", numeroFactura: "", fechaDesde: "", fechaHasta: "" });
  const [page, setPage] = useState(1);
  const [lista, setLista] = useState<{ filas: Documento[]; totalReal: number; pageSize: number; porEntidad: Totales[] } | null>(null);
  const [msg, setMsg] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [cobrando, setCobrando] = useState<number | null>(null);
  const [c, setC] = useState({ fechaPago: hoy(), monto: "", medioPago: "", referencia: "", observaciones: "" });

  useEffect(() => {
    const ac = new AbortController();
    const sp = new URLSearchParams({ entidad: entidadId, alcance: f.alcance, page: String(page) });
    for (const k of ["textoCliente", "numeroFactura", "fechaDesde", "fechaHasta"] as const) if (f[k]) sp.set(k, f[k]);
    fetch(`${base}/documentos?${sp}`, { cache: "no-store", signal: ac.signal }).then(async r => ({ ok: r.ok, d: await r.json() }))
      .then(({ ok, d }) => { if (ac.signal.aborted) return; if (ok) { setLista(d); setError(""); } else setError(d.error ?? "No se pudo cargar."); })
      .catch(() => { if (!ac.signal.aborted) setError("No se pudieron cargar los documentos."); });
    return () => ac.abort();
  }, [base, entidadId, f, page, version]);

  const cambiar = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  async function cobrar(facturaId: number) {
    const monto = parsearMontoCobro(c.monto);
    if (monto === null) { setError("Indica un monto válido, mayor que cero y con máximo dos decimales (por ejemplo 2000, 2000.00 o 2,000.00)."); return; }
    setBusy(true); setError(""); setMsg("");
    try {
      await api(`${base}/cobros?entidad=${entidadId}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facturaId, fechaPago: c.fechaPago, monto: parsearMontoCobro(c.monto), medioPago: c.medioPago || null, referencia: c.referencia || null, observaciones: c.observaciones || null }) });
      setMsg("Cobro registrado."); setCobrando(null); setC({ fechaPago: hoy(), monto: "", medioPago: "", referencia: "", observaciones: "" }); setVersion(v => v + 1);
    } catch (e) { setError(e instanceof Error ? e.message : "Error"); setVersion(v => v + 1); } finally { setBusy(false); }
  }
  const paginas = lista ? Math.max(1, Math.ceil(lista.totalReal / lista.pageSize)) : 1;

  return <section className="space-y-4">
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {msg && <p role="status" className="text-sm text-emerald-400">{msg}</p>}
    <div className="flex flex-wrap gap-2">
      <select className={campo} aria-label="Situación" value={f.alcance} onChange={cambiar("alcance")}>
        <option value="abiertas">Con saldo pendiente</option><option value="todas">Todas</option><option value="pagadas">Cobradas</option><option value="anuladas">Anuladas</option></select>
      <input className={campo} placeholder="Buscar cliente" value={f.textoCliente} onChange={cambiar("textoCliente")} />
      <input className={campo} placeholder="Buscar factura / documento" value={f.numeroFactura} onChange={cambiar("numeroFactura")} />
      <label className="text-xs">Desde<input type="date" className={`${campo} block`} value={f.fechaDesde} onChange={cambiar("fechaDesde")} /></label>
      <label className="text-xs">Hasta<input type="date" className={`${campo} block`} value={f.fechaHasta} onChange={cambiar("fechaHasta")} /></label>
    </div>
    {lista?.porEntidad.map((tot, i) => <dl key={i} className="grid max-w-xl grid-cols-2 gap-x-4 text-sm sm:grid-cols-4" aria-label={`Totales del filtro: ${tot.moneda ?? "moneda no registrada"}`}>
      {tot.moneda == null && <div className="col-span-full">Moneda pendiente de clasificación; importes excluidos de los totales.</div>}
      <div><dt className="text-xs text-[var(--muted)]">Facturado</dt><dd>{q(tot.montoOriginal, tot.moneda)}</dd></div>
      <div><dt className="text-xs text-[var(--muted)]">Cobrado</dt><dd>{q(tot.totalPagado, tot.moneda)}</dd></div>
      <div><dt className="text-xs text-[var(--muted)]">Saldo</dt><dd className="font-semibold">{q(tot.saldoInformativo, tot.moneda)}</dd></div>
      <div><dt className="text-xs text-[var(--muted)]">Documentos</dt><dd>{tot.cantidad}</dd></div>
    </dl>)}
    <div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{["Fecha", "Cliente", "Documento", "Total", "Cobrado", "Anticipo aplicado", "Ajuste de notas", "Saldo", "Situación", ""].map(t => <th key={t} className="p-2 text-left">{t}</th>)}</tr></thead>
      <tbody>{lista?.filas.map(x => <tr key={x.facturaId} className="border-t border-[var(--border)] align-top">
        <td className="p-2">{x.fechaEmision ?? "—"}</td><td>{x.cliente}</td><td>{x.numeroFactura ?? `#${x.facturaId}`}</td><td>{q(x.montoOriginal, x.moneda)}</td><td>{q(x.totalPagado, x.moneda)}</td><td>{q(x.anticipoAplicado??'0', x.moneda)}</td><td>{q(x.ajusteNotas??'0', x.moneda)}</td>
        <td className="font-medium">{x.saldoInformativo == null ? "—" : q(x.saldoInformativo, x.moneda)}</td><td>{SITUACION[x.estadoFinanciero]}</td>
        <td>{puedeCobrar && x.estadoAdmin === "Emitida" && Number(x.saldoInformativo) > 0 && (cobrando === x.facturaId
          ? <div className="flex max-w-xs flex-col gap-1">
            <span>Moneda: {x.moneda ?? "no registrada"}</span><input type="date" className={campo} aria-label="Fecha del cobro" value={c.fechaPago} onChange={e => setC({ ...c, fechaPago: e.target.value })} />
            <span className="flex gap-1"><input className={`${campo} w-28`} inputMode="decimal" aria-label="Monto del cobro" placeholder="0.00" value={c.monto} onChange={e => setC({ ...c, monto: e.target.value })} />
              <button type="button" className={boton} onClick={() => setC({ ...c, monto: x.saldoInformativo ?? "" })}>Cobrar saldo</button></span>
            <input className={campo} placeholder="Medio (transferencia, cheque…)" value={c.medioPago} onChange={e => setC({ ...c, medioPago: e.target.value })} />
            <input className={campo} placeholder="Referencia" value={c.referencia} onChange={e => setC({ ...c, referencia: e.target.value })} />
            <input className={campo} placeholder="Observaciones" value={c.observaciones} onChange={e => setC({ ...c, observaciones: e.target.value })} />
            <span className="flex gap-1"><button type="button" className={boton} disabled={busy || parsearMontoCobro(c.monto) === null || !c.fechaPago} onClick={() => cobrar(x.facturaId)}>Registrar cobro</button>
              <button type="button" className={boton} onClick={() => setCobrando(null)}>Cancelar</button></span></div>
          : <button type="button" className={boton} onClick={() => { setCobrando(x.facturaId); setMsg(""); setError(""); }}>Cobrar</button>)}</td>
      </tr>)}</tbody></table></div>
    {lista && lista.filas.length === 0 && <p className="text-sm">No hay documentos para este filtro en el libro seleccionado.</p>}
    <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
      <button type="button" className={boton} disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
      <span>{lista ? `${lista.totalReal} documentos · página ${page} de ${paginas}` : "Cargando…"}</span>
      <button type="button" className={boton} disabled={page >= paginas} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>
    <p className="text-xs text-[var(--muted)]">Saldo informativo — documentos registrados en plataforma. No es la cartera legal de Milenium. Un cobro no puede exceder el saldo pendiente. Los cobros registrados no se reversan desde esta pantalla (no existe esa función).</p>
  </section>;
}

function Cobros({ slug, entidadId }: { slug: string; entidadId: string }) {
  const base = `/api/empresas/${slug}/contabilidad/cxc`;
  const [f, setF] = useState({ textoCliente: "", numeroFactura: "", fechaDesde: "", fechaHasta: "" });
  const [page, setPage] = useState(1);
  const [lista, setLista] = useState<{ cobros: Cobro[]; totalReal: number; totalesPorMoneda: { moneda: string | null; total: string }[]; cobrosSinMoneda?: number; pageSize: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    const sp = new URLSearchParams({ entidad: entidadId, page: String(page) });
    for (const k of Object.keys(f) as (keyof typeof f)[]) if (f[k]) sp.set(k, f[k]);
    fetch(`${base}/cobros?${sp}`, { cache: "no-store", signal: ac.signal }).then(async r => ({ ok: r.ok, d: await r.json() }))
      .then(({ ok, d }) => { if (ac.signal.aborted) return; if (ok) { setLista(d); setError(""); } else setError(d.error ?? "No se pudo cargar."); })
      .catch(() => { if (!ac.signal.aborted) setError("No se pudieron cargar los cobros."); });
    return () => ac.abort();
  }, [base, entidadId, f, page]);
  const cambiar = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const paginas = lista ? Math.max(1, Math.ceil(lista.totalReal / lista.pageSize)) : 1;
  return <section className="space-y-4">
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <input className={campo} placeholder="Buscar cliente" value={f.textoCliente} onChange={cambiar("textoCliente")} />
      <input className={campo} placeholder="Buscar factura / documento" value={f.numeroFactura} onChange={cambiar("numeroFactura")} />
      <label className="text-xs">Desde<input type="date" className={`${campo} block`} value={f.fechaDesde} onChange={cambiar("fechaDesde")} /></label>
      <label className="text-xs">Hasta<input type="date" className={`${campo} block`} value={f.fechaHasta} onChange={cambiar("fechaHasta")} /></label>
    </div>
    {lista?.totalesPorMoneda.map((t, i) => <p key={i} className="text-sm">Total cobrado en este filtro: <strong>{q(t.total, t.moneda)}</strong></p>)}
    {!!lista?.cobrosSinMoneda && <p className="text-sm">Cobros de documentos sin moneda registrada: {lista.cobrosSinMoneda}. Se muestran individualmente y se excluyen de los totales.</p>}
    <div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{["Fecha", "Cliente", "Documento", "Monto cobrado", "Medio", "Referencia", "Observaciones"].map(t => <th key={t} className="p-2 text-left">{t}</th>)}</tr></thead>
      <tbody>{lista?.cobros.map(x => <tr key={x.id} className="border-t border-[var(--border)]">
        <td className="p-2">{x.fechaPago}</td><td>{x.cliente}</td><td>{x.numeroFactura ?? `#${x.facturaId}`}</td><td>{q(x.monto, x.moneda)}</td><td>{x.medioPago ?? "—"}</td><td>{x.referencia ?? "—"}</td><td>{x.observaciones ?? "—"}</td>
      </tr>)}</tbody></table></div>
    {lista && lista.cobros.length === 0 && <p className="text-sm">No hay cobros para este filtro en el libro seleccionado.</p>}
    <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
      <button type="button" className={boton} disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
      <span>{lista ? `${lista.totalReal} cobros · página ${page} de ${paginas}` : "Cargando…"}</span>
      <button type="button" className={boton} disabled={page >= paginas} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>
    <p className="text-xs text-[var(--muted)]">Los cobros se registran desde la pestaña Documentos. La anulación se hace en «Cobros aplicados»: un cobro administrativo se anula con motivo; uno integrado a Tesorería y Contabilidad se anula con su reverso contable. Un cobro conciliado con el banco o con confirmación bancaria activa NO puede anularse: primero debe desconciliarse (el servidor lo rechaza).</p>
  </section>;
}

type EventoApi = EventoBitacoraVista & { facturaId: number | null; accion: string };
const ACCIONES_FILTRO: [string, string][] = [["", "Todas las acciones"], ["crear_factura", "Creó borrador"], ["editar_factura_borrador", "Editó borrador"], ["emitir_factura", "Emitió factura"],
  ["anular_factura", "Anuló factura"], ["registrar_pago", "Registró cobro"], ["registrar_cobro_multiple", "Registró cobro múltiple"], ["anular_cobro_multiple", "Anuló cobro múltiple"], ["confirmar_ingreso_bancario", "Confirmó ingreso bancario"], ["anular_confirmacion_bancaria", "Anuló confirmación bancaria"]];

/** SOLO LECTURA. Auditoría de Facturación/CxC del libro (permiso propio cxc_bitacora). */
function Bitacora({ slug, entidadId }: { slug: string; entidadId: string }) {
  const base = `/api/empresas/${slug}/contabilidad/cxc`;
  const [f, setF] = useState({ accion: "", usuario: "", fechaDesde: "", fechaHasta: "" });
  const [page, setPage] = useState(1);
  const [lista, setLista] = useState<{ eventos: EventoApi[]; totalReal: number; pageSize: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    const sp = new URLSearchParams({ entidad: entidadId, page: String(page) });
    for (const k of Object.keys(f) as (keyof typeof f)[]) if (f[k]) sp.set(k, f[k]);
    fetch(`${base}/bitacora?${sp}`, { cache: "no-store", signal: ac.signal }).then(async r => ({ ok: r.ok, d: await r.json() }))
      .then(({ ok, d }) => { if (ac.signal.aborted) return; if (ok) { setLista(d); setError(""); } else setError(d.error ?? "No se pudo cargar."); })
      .catch(() => { if (!ac.signal.aborted) setError("No se pudo cargar la bitácora."); });
    return () => ac.abort();
  }, [base, entidadId, f, page]);
  const cambiar = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const paginas = lista ? Math.max(1, Math.ceil(lista.totalReal / lista.pageSize)) : 1;
  return <section className="space-y-4">
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <select className={campo} aria-label="Acción" value={f.accion} onChange={cambiar("accion")}>{ACCIONES_FILTRO.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      <input className={campo} placeholder="Usuario (exacto)" value={f.usuario} onChange={cambiar("usuario")} />
      <label className="text-xs">Desde<input type="date" className={`${campo} block`} value={f.fechaDesde} onChange={cambiar("fechaDesde")} /></label>
      <label className="text-xs">Hasta<input type="date" className={`${campo} block`} value={f.fechaHasta} onChange={cambiar("fechaHasta")} /></label>
    </div>
    <ul className="space-y-1 text-sm">{lista?.eventos.map(e => <li key={e.id} className="border-t border-[var(--border)] pt-1">{lineaBitacora(e)}
      {e.cambios && e.cambios.length > 0 && <small className="block text-[var(--muted)]">{e.cambios.map(c => `${c.campo}: ${c.antes ?? "—"} → ${c.despues ?? "—"}`).join(" · ")}</small>}</li>)}</ul>
    {lista && lista.eventos.length === 0 && <p className="text-sm">No hay movimientos para este filtro en el libro seleccionado.</p>}
    <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
      <button type="button" className={boton} disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
      <span>{lista ? `${lista.totalReal} movimientos · página ${page} de ${paginas}` : "Cargando…"}</span>
      <button type="button" className={boton} disabled={page >= paginas} onClick={() => setPage(page + 1)}>Siguiente</button>
    </div>
    <p className="text-xs text-[var(--muted)]">Registro de auditoría: los eventos no se editan ni se borran. Se muestran los movimientos de las facturas de este libro (creación y edición de borradores, emisión, anulación y cobros).</p>
  </section>;
}

/** SOLO LECTURA. `cont_cxc` es el registro manual anterior: no se borra ni se migra, y NUNCA entra en los saldos de arriba. */
function LegadoManual({ slug, entidadId }: { slug: string; entidadId: string }) {
  const [lista, setLista] = useState<Legado[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/empresas/${slug}/contabilidad/cxc?entidad=${entidadId}`, { cache: "no-store", signal: ac.signal }).then(async r => ({ ok: r.ok, d: await r.json() }))
      .then(({ ok, d }) => { if (ac.signal.aborted) return; if (ok) setLista(d.cxc); else setError(d.error ?? "No se pudo cargar."); })
      .catch(() => { if (!ac.signal.aborted) setError("No se pudieron cargar los registros manuales."); });
    return () => ac.abort();
  }, [slug, entidadId]);
  return <section className="space-y-3">
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    <p className="rounded border border-amber-500/50 p-2 text-sm">Registros manuales anteriores (solo lectura). No son facturas ni tienen cobros: <strong>no forman parte de los saldos de Cuentas por cobrar</strong> y no se migran automáticamente. Ya no se crean desde aquí.</p>
    {lista && lista.length === 0 && <p className="text-sm">No hay registros manuales en este libro.</p>}
    {lista && lista.length > 0 && <div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{["Fecha", "Cliente (texto)", "Documento (texto)", "Vencimiento", "Monto", "Saldo registrado", "Estado"].map(t => <th key={t} className="p-2 text-left">{t}</th>)}</tr></thead>
      <tbody>{lista.map(r => <tr key={r.id} className="border-t border-[var(--border)]"><td className="p-2">{r.fecha}</td><td>{r.cliente}</td><td>{r.documento ?? "—"}</td><td>{r.vencimiento ?? "—"}</td><td>{q(r.monto)}</td><td>{q(r.saldo)}</td><td>{r.estado}</td></tr>)}</tbody></table></div>}
  </section>;
}
