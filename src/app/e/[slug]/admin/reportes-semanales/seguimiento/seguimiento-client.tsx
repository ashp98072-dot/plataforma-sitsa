"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fechaVisible } from "@/lib/reportes-semanales/presentacion";

type Mon = { aprobado: string; aprobadoSinFacturar: string; facturadoEmitido: string; cobrado: string; anticipado: string; ajusteNotas: string; compensado: string; saldoFactura: string; saldo: string; antiguedad: Record<string, string>; otrosPeriodos: { facturas: number; total: string; saldo: string } };
type Indicador = { clave: string; titulo: string; cantidad: number; detalle?: string; importes?: Record<string, string>; enlace: { ruta: string; params: Record<string, string> } };
type Control = { montos: string; indicadores: Indicador[]; inconsistencias: { errores: number; advertencias: number; porCodigo: Record<string, number>; reportes: { id: number; hallazgos: number }[] }; nota: string };
type Fila = { clienteId: number; cliente: string | null; viajes: { planificados: number; ejecutados: number; pendientesEjecucion: number; cancelados: number; sinEntidadFiscal: number };
  servicios: { sinReportar: number; incorporados: number; enBorrador: number; enRevision: number; aprobadosSinFacturar: number; facturaBorrador: number; facturados: number; facturaFueraAlcance: number };
  reportes: { borrador: number; enRevision: number; aprobados: number }; facturas: { borrador: number; emitidas: number; pendientesCertificacion: number; conViajesOtroPeriodo: number; conSaldo: number }; porMoneda: Record<string, Mon> };
type Servicio = { planId: number; codigo: string; cliente: string | null; fecha: string; estadoViaje: string; etapa: string; diasDesdeServicio: number; reporteId: number | null; reporteNumero: string | null; reporteEstado: string | null; facturaId: number | null; facturaNumero: string | null; facturaEstado: string | null; importe: string | null; moneda: string | null };
type Lista<T> = { montos?: string; total: number; page: number; totalPaginas: number; corte: string; rotulo?: string; nota?: string; aviso?: string; entidades?: { id: number; nombre: string }[] } & T;
type Traza = { pasos: { etapa: string; id: number; estado: string | null; referencia: string | null; importe: string | null; moneda?: string | null }[]; cobradoFactura: Record<string, string>; cobroAtribuible: { estado: string }; vinculosFueraDeAlcance: number };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";
const ETAPA: Record<string, string> = { PENDIENTE_EJECUCION: "Pendiente de ejecución", SIN_REPORTAR: "Ejecutado sin reportar", EN_BORRADOR: "En reporte borrador", EN_REVISION: "Reporte pendiente de autorización", APROBADO_SIN_FACTURAR: "Aprobado sin facturar", FACTURA_BORRADOR: "Factura en borrador", FACTURADO: "Facturado", FACTURA_FUERA_ALCANCE: "Facturado en una entidad fuera de su alcance", SIN_CLASIFICACION_FISCAL: "Pendiente de clasificación fiscal", CANCELADO: "Cancelado" };
const ATRIB: Record<string, string> = { SIN_FACTURA: "Sin factura", ATRIBUIBLE_FACTURA_UN_VIAJE: "Cobro atribuible (factura de un solo viaje)", NO_ATRIBUIBLE_MULTIVIAJE: "Cobro NO atribuible a un viaje (la factura incluye varios)", MIXTA: "Mixta" };
const hoy = () => new Date().toISOString().slice(0, 10);
const inicioMes = () => `${hoy().slice(0, 8)}01`;

export default function SeguimientoClient({ slug }: { slug: string }) {
  const inicial = new URLSearchParams();   // los filtros de la URL se aplican tras montar (evita diferencias de hidratación)
  type Vista = "control" | "clientes" | "servicios" | "excepciones";
  const [vista, setVista] = useState<Vista>((["control", "clientes", "servicios", "excepciones"] as const).find((v) => v === inicial.get("vista")) ?? "control");
  const [control, setControl] = useState<Control | null>(null);
  const [desde, setDesde] = useState(inicial.get("desde") || inicioMes()); const [hasta, setHasta] = useState(inicial.get("hasta") || hoy());
  const [entidadId, setEntidadId] = useState(inicial.get("entidadId") ?? ""); const [clienteTxt, setClienteTxt] = useState(""); const [clienteId, setClienteId] = useState<number | null>(inicial.get("clienteId") ? Number(inicial.get("clienteId")) : null);
  const [estado, setEstado] = useState(""); const [moneda, setMoneda] = useState(inicial.get("moneda") ?? ""); const [etapa, setEtapa] = useState(inicial.get("etapa") ?? "");
  const [page, setPage] = useState(1);
  const [filas, setFilas] = useState<Lista<{ filas: Fila[] }> | null>(null);
  const [servicios, setServicios] = useState<Lista<{ servicios: Servicio[] }> | null>(null);
  const [detalle, setDetalle] = useState<{ cliente: Fila; datos: Lista<{ servicios: Servicio[] }> } | null>(null);
  const [traza, setTraza] = useState<{ planId: number; t: Traza } | null>(null);
  const [entidades, setEntidades] = useState<{ id: number; nombre: string }[]>([]);
  const [cargando, setCargando] = useState(true); const [error, setError] = useState<string | null>(null);
  const [opciones, setOpciones] = useState<{ id: number; nombre: string }[]>([]); const [abierto, setAbierto] = useState(false);
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales`;

  const params = useCallback((p: number, extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ desde, hasta, page: String(p), pageSize: "25", ...extra });
    if (entidadId) q.set("entidadId", entidadId); if (clienteId) q.set("clienteId", String(clienteId)); if (estado && vista === "clientes") q.set("estado", estado); if (moneda) q.set("moneda", moneda.toUpperCase()); if (etapa && (vista === "excepciones" || vista === "servicios")) q.set("etapa", etapa);
    return q;
  }, [desde, hasta, entidadId, clienteId, estado, moneda, etapa, vista]);

  // Solo la ÚLTIMA consulta puede pintar: una respuesta lenta de una vista anterior (p. ej. el Centro de control) no debe sobrescribir la vista actual.
  const secuencia = useRef(0);
  const cargar = useCallback(async (p: number) => {
    const mia = ++secuencia.current;
    setCargando(true); setError(null); setDetalle(null); setTraza(null);
    try {
      const r = await fetch(`${api}/seguimiento?${params(p, { vista })}`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (mia !== secuencia.current) return;
      if (!r.ok) { setFilas(null); setServicios(null); setError(j.error ?? "No se pudo consultar el seguimiento."); return; }
      if (vista === "control") { setControl(j); setFilas(null); setServicios(null); }
      else if (vista === "clientes") { setFilas(j); setServicios(null); setControl(null); if (j.entidades) setEntidades(j.entidades); } else { setServicios(j); setFilas(null); setControl(null); }
    } catch { if (mia === secuencia.current) setError("No se pudo conectar con el servidor."); } finally { if (mia === secuencia.current) setCargando(false); }
  }, [api, params, vista]);
  const [listo, setListo] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    const u = new URLSearchParams(window.location.search); const v = (["control", "clientes", "servicios", "excepciones"] as const).find((x) => x === u.get("vista"));
    if (v) setVista(v); if (u.get("desde")) setDesde(u.get("desde")!); if (u.get("hasta")) setHasta(u.get("hasta")!); if (u.get("entidadId")) setEntidadId(u.get("entidadId")!);
    if (u.get("clienteId")) setClienteId(Number(u.get("clienteId"))); if (u.get("moneda")) setMoneda(u.get("moneda")!); if (u.get("etapa")) setEtapa(u.get("etapa")!);
    setListo(true);
  }, []);
  // Carga inicial y al cambiar de vista (el estado solo cambia tras la respuesta del servidor).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (!listo) return; setPage(1); void cargar(1); }, [vista, listo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!abierto) return; const ctl = new AbortController();
    const t = setTimeout(() => { fetch(`${api}/clientes?q=${encodeURIComponent(clienteTxt)}`, { cache: "no-store", signal: ctl.signal }).then((r) => (r.ok ? r.json() : { clientes: [] })).then((j) => setOpciones(j.clientes)).catch(() => undefined); }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [abierto, clienteTxt, api]);

  const abrirDetalle = async (f: Fila) => {
    const q = new URLSearchParams({ desde, hasta, vista: "servicios", clienteId: String(f.clienteId), pageSize: "100" }); if (entidadId) q.set("entidadId", entidadId); if (moneda) q.set("moneda", moneda.toUpperCase());
    const r = await fetch(`${api}/seguimiento?${q}`, { cache: "no-store" }); const j = await r.json().catch(() => ({})); if (r.ok) { setDetalle({ cliente: f, datos: j }); setTraza(null); }
  };
  const verTraza = async (planId: number) => { const r = await fetch(`${api}/viajes/${planId}/trazabilidad`, { cache: "no-store" }); const j = await r.json().catch(() => ({})); if (r.ok) setTraza({ planId, t: j }); };
  const csvHref = `${api}/seguimiento?${params(1, { vista, formato: "csv" })}`.replace(/&?page=1&pageSize=25/, "");
  const base = `/e/${slug}/admin/reportes-semanales`;
  const total = vista === "clientes" ? filas : vista === "control" ? null : servicios;

  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">Administración</p>
        <h1 className="mt-1 text-2xl font-semibold">Seguimiento por cliente</h1>
        <p className="text-sm text-[var(--muted)]">Del viaje al cobro, por cliente y período. Solo lectura; solo ves las entidades fiscales que puedes gestionar. <a className="underline" href={`${base}/reportes`}>← Reportes guardados</a></p>
      </header>
      <div role="tablist" className="flex gap-2">
        {([["control", "Centro de control"], ["clientes", "Seguimiento por cliente"], ["servicios", "Servicios por etapa"], ["excepciones", "Excepciones operativas"]] as const).map(([v, t]) => (
          <button key={v} role="tab" aria-selected={vista === v} data-testid={`seg-vista-${v}`} onClick={() => setVista(v)} className={`rounded border px-3 py-1.5 text-sm ${vista === v ? "border-[var(--accent)] font-semibold" : "border-[var(--border)]"}`}>{t}</button>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); setPage(1); void cargar(1); }} className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 md:grid-cols-3 xl:grid-cols-7" aria-label="Filtros de seguimiento">
        <label className="block text-xs text-[var(--muted)]">Desde<input type="date" required className={`${campo} mt-1`} data-testid="seg-desde" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label className="block text-xs text-[var(--muted)]">Hasta<input type="date" required className={`${campo} mt-1`} data-testid="seg-hasta" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <label className="block text-xs text-[var(--muted)]">Entidad fiscal
          <select className={`${campo} mt-1`} data-testid="seg-entidad" value={entidadId} onChange={(e) => setEntidadId(e.target.value)}><option value="">Todas las autorizadas</option>{entidades.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select>
        </label>
        <div className="relative text-xs text-[var(--muted)]">
          <label htmlFor="seg-cliente">Cliente</label>
          <input id="seg-cliente" className={`${campo} mt-1`} autoComplete="off" placeholder="Todos" value={clienteId ? clienteTxt : clienteTxt} onFocus={() => setAbierto(true)} onChange={(e) => { setClienteId(null); setClienteTxt(e.target.value); setAbierto(true); }} onBlur={() => setTimeout(() => setAbierto(false), 150)} />
          {abierto && <ul role="listbox" className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded border border-[var(--border)] bg-[var(--card)] text-sm text-[var(--text)] shadow-lg">
            {opciones.length === 0 && <li className="px-2 py-1.5 text-xs text-[var(--muted)]">Sin coincidencias.</li>}
            {opciones.map((o) => <li key={o.id} role="option" aria-selected={clienteId === o.id} className="cursor-pointer px-2 py-1.5 hover:bg-[var(--border)]" onMouseDown={(e) => { e.preventDefault(); setClienteId(o.id); setClienteTxt(o.nombre); setAbierto(false); }}>{o.nombre}</li>)}
          </ul>}
        </div>
        {vista === "control" ? <span /> : vista === "clientes" ? (
          <label className="block text-xs text-[var(--muted)]">Estado
            <select className={`${campo} mt-1`} data-testid="seg-estado" value={estado} onChange={(e) => setEstado(e.target.value)}><option value="">Todos</option><option value="CON_PENDIENTES">Con pendientes</option><option value="CON_SALDO">Con saldo</option><option value="SIN_PENDIENTES">Sin pendientes ni saldo</option></select>
          </label>
        ) : (
          <label className="block text-xs text-[var(--muted)]">Excepción
            <select className={`${campo} mt-1`} data-testid="seg-etapa" value={etapa} onChange={(e) => setEtapa(e.target.value)}><option value="">Todas</option>{(vista === "servicios" ? Object.keys(ETAPA) : ["SIN_REPORTAR", "EN_REVISION", "APROBADO_SIN_FACTURAR", "SIN_CLASIFICACION_FISCAL"]).map((e) => <option key={e} value={e}>{ETAPA[e]}</option>)}</select>
          </label>
        )}
        <label className="block text-xs text-[var(--muted)]">Moneda<input className={`${campo} mt-1 uppercase`} maxLength={3} placeholder="Todas" data-testid="seg-moneda" value={moneda} onChange={(e) => setMoneda(e.target.value.replace(/[^a-zA-Z]/g, ""))} /></label>
        <div className="flex items-end gap-2"><button type="submit" disabled={cargando} className="rounded bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">Consultar</button></div>
      </form>
      {error && <div role="alert" className="rounded-xl border border-rose-700/60 bg-rose-950/20 p-4 text-sm text-rose-300">{error}</div>}
      {cargando && <p className="text-sm text-[var(--muted)]" role="status">Cargando…</p>}
      {control && !error && (
        <section className="space-y-3" data-testid="ctl-centro">
          {control.montos !== "COMPLETOS" && <p className="text-xs text-amber-400" data-testid="seg-montos-aviso">Los importes {control.montos === "NINGUNO" ? "no se muestran" : "se muestran solo en las entidades con permiso"}: requieren ver tarifas.</p>}
          <p className="text-xs text-[var(--muted)]">{control.nota}</p>
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {control.indicadores.map((i) => (
              <li key={i.clave} className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4" data-testid={`ctl-${i.clave}`}>
                <p className="text-xs text-[var(--muted)]">{i.titulo}</p>
                <p className="mt-1 text-2xl font-semibold" data-testid={`ctl-cant-${i.clave}`}>{i.cantidad}</p>
                {i.detalle && <p className="text-[11px] text-[var(--muted)]">{i.detalle}</p>}
                {i.importes && Object.keys(i.importes).length > 0 && <p className="text-[11px]">{Object.entries(i.importes).map(([m, v]) => `${m} ${v}`).join(" · ")}</p>}
                <a className="mt-2 inline-block text-xs underline" data-testid={`ctl-ir-${i.clave}`} href={`/e/${slug}/${i.enlace.ruta}${Object.keys(i.enlace.params).length ? `?${new URLSearchParams(i.enlace.params)}` : ""}`}>Ver documentos →</a>
              </li>))}
          </ul>
          {control.inconsistencias.reportes.length > 0 && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 text-xs" data-testid="ctl-inconsistencias">
              <p className="font-semibold">Reportes con inconsistencias ({control.inconsistencias.errores} errores, {control.inconsistencias.advertencias} avisos)</p>
              <ul className="mt-1 flex flex-wrap gap-3">{control.inconsistencias.reportes.map((r) => <li key={r.id}><a className="underline" href={`${base}/reportes/${r.id}`}>Reporte #{r.id}</a> ({r.hallazgos})</li>)}</ul>
            </div>)}
        </section>
      )}
      {total && !error && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-[var(--muted)]" data-testid="seg-total">{total.total} {vista === "clientes" ? "cliente" : "servicio"}{total.total === 1 ? "" : "s"}</p>
            {total.total > 0 && <a className="rounded border border-[var(--border)] px-3 py-1.5 text-xs" data-testid="seg-exportar" href={csvHref}>Exportar CSV</a>}
          </div>
          <p className="text-xs text-[var(--muted)]">{filas?.nota ?? servicios?.aviso} {filas?.rotulo}</p>
          {total.montos && total.montos !== "COMPLETOS" && <p className="text-xs text-amber-400" data-testid="seg-montos-aviso">{total.montos === "NINGUNO" ? "Los importes no se muestran: requieren el permiso de ver tarifas en la entidad." : "Algunos importes no se muestran: requieren el permiso de ver tarifas en cada entidad."}</p>}
          {filas && (filas.filas.length === 0 ? <p className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--muted)]">No hay viajes del período con estos filtros.</p> : (
            <>
            <p className="mb-2 text-[11px] text-[var(--muted)]" data-testid="seg-nota-saldos">Los saldos son los VIGENTES a la fecha de consulta (no un histórico al corte); el corte solo determina los tramos de antigüedad. Una factura que incluye viajes de otros períodos se informa completa y se marca. La cartera completa está en Cuentas por cobrar.</p>
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)]">
              <table className="min-w-full text-left text-xs" data-testid="seg-tabla">
                <thead><tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]"><th className="px-3 py-2">Cliente</th><th className="px-3 py-2">Planificados</th><th className="px-3 py-2">Ejecutados</th><th className="px-3 py-2">Sin reportar</th><th className="px-3 py-2">En reportes</th><th className="px-3 py-2">Reportes pend.</th><th className="px-3 py-2">Aprob. sin facturar</th><th className="px-3 py-2">Facturas</th><th className="px-3 py-2">Por moneda</th><th className="px-3 py-2" /></tr></thead>
                <tbody>{filas.filas.map((f) => (
                  <tr key={f.clienteId} className="border-b border-[var(--border)] align-top last:border-0" data-testid={`seg-fila-${f.clienteId}`}>
                    <td className="px-3 py-2 font-medium">{f.cliente ?? `#${f.clienteId}`}{f.viajes.sinEntidadFiscal > 0 && <span className="block text-[11px] font-normal text-amber-400">{f.viajes.sinEntidadFiscal} sin entidad fiscal</span>}</td>
                    <td className="px-3 py-2">{f.viajes.planificados}{f.viajes.cancelados > 0 && <span className="block text-[11px] text-[var(--muted)]">{f.viajes.cancelados} cancel.</span>}</td>
                    <td className="px-3 py-2">{f.viajes.ejecutados}{f.viajes.pendientesEjecucion > 0 && <span className="block text-[11px] text-[var(--muted)]">{f.viajes.pendientesEjecucion} pend.</span>}</td>
                    <td className="px-3 py-2">{f.servicios.sinReportar}</td><td className="px-3 py-2">{f.servicios.incorporados}</td>
                    <td className="px-3 py-2">{f.reportes.borrador} borr. / {f.reportes.enRevision} rev.<span className="block text-[11px] text-[var(--muted)]">{f.reportes.aprobados} aprob.</span></td>
                    <td className="px-3 py-2">{f.servicios.aprobadosSinFacturar}</td>
                    <td className="px-3 py-2">{f.facturas.borrador} borr. / {f.facturas.emitidas} emit.{f.facturas.pendientesCertificacion > 0 && <span className="block text-[11px] text-amber-400">{f.facturas.pendientesCertificacion} sin certificar</span>}</td>
                    <td className="px-3 py-2">{Object.keys(f.porMoneda).length === 0 ? "—" : Object.entries(f.porMoneda).map(([m, z]) => (
                      <div key={m} className="mb-1 whitespace-nowrap"><b>{m}</b> aprob. {z.aprobado} · fact. {z.facturadoEmitido} · cobr. {z.cobrado}{Number(z.anticipado) > 0 && ` · antic. ${z.anticipado}`}{Number(z.ajusteNotas) !== 0 && ` · notas ${z.ajusteNotas}`}{Number(z.compensado) > 0 && ` · comp. ${z.compensado}`} · saldo factura {z.saldoFactura} · <span data-testid={`seg-saldo-${f.clienteId}-${m}`}>saldo cartera {z.saldo}</span>{z.otrosPeriodos.facturas > 0 && <span className="block text-[11px] text-amber-400" data-testid={`seg-otros-${f.clienteId}-${m}`}>{z.otrosPeriodos.facturas} factura(s) incluyen viajes de otros períodos: total {z.otrosPeriodos.total}, saldo {z.otrosPeriodos.saldo}</span>}
                        {Number(z.saldo) > 0 && <span className="block text-[11px] text-[var(--muted)]">{Object.entries(z.antiguedad).filter(([, v]) => Number(v) > 0).map(([t, v]) => `${t}: ${v}`).join(" · ")}</span>}</div>))}</td>
                    <td className="px-3 py-2"><button type="button" className="underline" onClick={() => void abrirDetalle(f)}>Servicios</button></td>
                  </tr>))}</tbody>
              </table>
            </div></>))}
          {servicios && <TablaServicios s={servicios.servicios} base={base} onTraza={verTraza} vacio="No hay excepciones con estos filtros." />}
          {total.totalPaginas > 1 && <div className="flex items-center gap-3 text-sm"><button className="rounded border border-[var(--border)] px-3 py-1 disabled:opacity-50" disabled={page <= 1 || cargando} onClick={() => { setPage(page - 1); void cargar(page - 1); }}>Anterior</button><span>Página {page} de {total.totalPaginas}</span><button className="rounded border border-[var(--border)] px-3 py-1 disabled:opacity-50" disabled={page >= total.totalPaginas || cargando} onClick={() => { setPage(page + 1); void cargar(page + 1); }}>Siguiente</button></div>}
        </section>
      )}
      {detalle && (
        <section className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4" data-testid="seg-detalle">
          <h2 className="text-sm font-semibold">Servicios de {detalle.cliente.cliente ?? `#${detalle.cliente.clienteId}`} en el período</h2>
          <TablaServicios s={detalle.datos.servicios} base={base} onTraza={verTraza} vacio="Sin servicios." />
        </section>
      )}
      {traza && (
        <section className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4" data-testid="seg-traza" aria-label="Trazabilidad del servicio">
          <h2 className="text-sm font-semibold">Trazabilidad del viaje #{traza.planId}</h2>
          <ul className="space-y-1 text-xs">{traza.t.pasos.map((p, i) => <li key={i}>{p.etapa} #{p.id} — {p.estado ?? "—"}{p.referencia ? ` · ${p.referencia}` : ""}{p.importe ? ` · ${p.importe}${p.moneda ? ` ${p.moneda}` : ""}` : ""}</li>)}</ul>
          <p className="text-xs text-[var(--muted)]" data-testid="seg-traza-cobro">{ATRIB[traza.t.cobroAtribuible.estado] ?? traza.t.cobroAtribuible.estado}. Cobrado de la factura: {Object.keys(traza.t.cobradoFactura).length ? Object.entries(traza.t.cobradoFactura).map(([m, v]) => `${m} ${v}`).join(", ") : "—"}.</p>
        </section>
      )}
    </div>
  );
}

function TablaServicios({ s, base, onTraza, vacio }: { s: Servicio[]; base: string; onTraza: (id: number) => void; vacio: string }) {
  if (!s.length) return <p className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--muted)]">{vacio}</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)]">
      <table className="min-w-full text-left text-xs" data-testid="seg-servicios">
        <thead><tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]"><th className="px-3 py-2">Viaje</th><th className="px-3 py-2">Cliente</th><th className="px-3 py-2">Fecha</th><th className="px-3 py-2">Etapa</th><th className="px-3 py-2">Días</th><th className="px-3 py-2">Reporte</th><th className="px-3 py-2">Factura</th><th className="px-3 py-2">Importe</th><th className="px-3 py-2" /></tr></thead>
        <tbody>{s.map((x) => (
          <tr key={x.planId} className="border-b border-[var(--border)] last:border-0" data-testid={`seg-servicio-${x.planId}`}>
            <td className="px-3 py-2 font-medium">{x.codigo}</td><td className="px-3 py-2">{x.cliente ?? "—"}</td><td className="whitespace-nowrap px-3 py-2">{fechaVisible(x.fecha)}</td>
            <td className="px-3 py-2" data-etapa={x.etapa}>{ETAPA[x.etapa] ?? x.etapa}</td><td className="px-3 py-2">{x.diasDesdeServicio}</td>
            <td className="px-3 py-2">{x.reporteId ? <a className="underline" href={`${base}/reportes/${x.reporteId}`}>{x.reporteNumero ?? `#${x.reporteId}`}</a> : "—"}{x.reporteEstado ? ` (${x.reporteEstado})` : ""}</td>
            <td className="px-3 py-2">{x.facturaId ? (x.facturaNumero ?? `#${x.facturaId}`) : "—"}{x.facturaEstado ? ` (${x.facturaEstado})` : ""}</td>
            <td className="whitespace-nowrap px-3 py-2 text-right">{x.importe ? `${x.importe} ${x.moneda ?? ""}` : "—"}</td>
            <td className="px-3 py-2"><button type="button" className="underline" onClick={() => onTraza(x.planId)}>Trazabilidad</button></td>
          </tr>))}</tbody>
      </table>
    </div>
  );
}
