"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ViajeRepSem } from "@/lib/reportes-semanales/viajes-consulta";
import CrearBorrador from "./crear-borrador";
import { estadoAcceso, etiquetaReporte, fechaVisible, hoyGuatemala, rangoMostrado, resumenSeleccion, semanaDe, textoKm, tonoFacturacion } from "@/lib/reportes-semanales/presentacion";

type ClienteOpcion = { id: number; nombre: string; codigo: string | null };
type EmpresaOpcion = { slug: string; nombre: string; codigo: string };
type Respuesta = {
  cliente: { id: number; nombre: string };
  viajes: ViajeRepSem[];
  total: number; page: number; pageSize: number; totalPaginas: number;
  fuentes: { reportes: string; borradores?: string; vehiculoSolicitado: string; km: string; pilotoExtra: string };
  diagnosticos?: { codigo: string; mensaje: string }[];
  /** Lo calcula el servidor (permiso `gestionar_borradores`); sin él NO se muestran acciones de escritura. La escritura se vuelve a exigir en el servidor. */
  permisos?: { gestionar: boolean };
};
type Filtros = { clienteId: number; desde: string; hasta: string; estado: string; reporte: string; facturacion: string; q: string; pageSize: number };

const TONOS = {
  ok: "border-emerald-700/50 bg-emerald-950/20 text-emerald-400",
  aviso: "border-amber-700/60 bg-amber-950/20 text-amber-400",
  neutro: "border-[var(--border)] text-[var(--muted)]",
} as const;
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";

function Insignia({ tono, children }: { tono: keyof typeof TONOS; children: React.ReactNode }) {
  return <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-medium ${TONOS[tono]}`}>{children}</span>;
}

export default function ViajesRepSemClient({ slug }: { slug: string }) {
  const router = useRouter();
  const hoy = useMemo(() => hoyGuatemala(), []);
  const semanaPasada = useMemo(() => semanaDe(hoy, -1), [hoy]);

  const [empresas, setEmpresas] = useState<EmpresaOpcion[] | null | "error">(null);
  const [clienteTexto, setClienteTexto] = useState("");
  const [opciones, setOpciones] = useState<ClienteOpcion[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [cliente, setCliente] = useState<ClienteOpcion | null>(null);
  const [desde, setDesde] = useState(semanaPasada.desde);
  const [hasta, setHasta] = useState(semanaPasada.hasta);
  const [estado, setEstado] = useState("todos");
  const [reporte, setReporte] = useState("todos");
  const [facturacion, setFacturacion] = useState("todos");
  const [q, setQ] = useState("");
  const [pageSize, setPageSize] = useState(25);

  const [consulta, setConsulta] = useState<{ filtros: Filtros; page: number } | null>(null);
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<{ mensaje: string; bloqueado: boolean } | null>(null);
  const [errorCliente, setErrorCliente] = useState("");
  const [expandidos, setExpandidos] = useState<Set<number>>(new Set());
  // Selección PRELIMINAR: solo en memoria de esta pantalla; no se guarda ni genera nada.
  const [seleccion, setSeleccion] = useState<Map<number, ViajeRepSem>>(new Map());
  const [creando, setCreando] = useState(false);
  const abortar = useRef<AbortController | null>(null);

  // Al cambiar de empresa nada de la consulta anterior sobrevive (ni datos, ni cliente, ni selección): la página remonta este componente con `key={slug}`.

  // Empresas autorizadas (el servidor solo lista aquellas para las que el usuario tiene acceso y autorización).
  useEffect(() => {
    let vivo = true;
    fetch("/api/reportes-semanales/empresas", { cache: "no-store" })
      .then((r) => { if (!r.ok) throw new Error("sin respuesta"); return r.json(); })
      .then((j: { empresas: EmpresaOpcion[] }) => { if (vivo) setEmpresas(j.empresas); })
      .catch(() => { if (vivo) setEmpresas("error"); });
    return () => { vivo = false; };
  }, []);

  // Búsqueda de cliente por NOMBRE (con espera para no consultar en cada tecla).
  useEffect(() => {
    if (!abierto) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/clientes?q=${encodeURIComponent(clienteTexto)}`, { cache: "no-store", signal: ctl.signal })
        .then(async (r) => {
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "No se pudo buscar clientes.");
          return r.json() as Promise<{ clientes: ClienteOpcion[] }>;
        })
        .then((j) => { setOpciones(j.clientes); setErrorCliente(""); })
        .catch((e) => { if (e?.name !== "AbortError") setErrorCliente(e instanceof Error ? e.message : "No se pudo buscar clientes."); });
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [abierto, clienteTexto, slug]);

  const cargar = useCallback(async (filtros: Filtros, page: number) => {
    abortar.current?.abort();
    const ctl = new AbortController();
    abortar.current = ctl;
    setCargando(true); setError(null);
    const p = new URLSearchParams({
      clienteId: String(filtros.clienteId), fechaDesde: filtros.desde, fechaHasta: filtros.hasta, estado: filtros.estado,
      reporte: filtros.reporte, facturacion: filtros.facturacion, q: filtros.q, page: String(page), pageSize: String(filtros.pageSize),
    });
    try {
      const r = await fetch(`/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/viajes?${p}`, { cache: "no-store", signal: ctl.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const detalle = Array.isArray(j.errores) ? j.errores.map((e: { mensaje: string }) => e.mensaje).join(" ") : "";
        setDatos(null);
        setError({ mensaje: detalle || j.error || "No se pudo consultar los viajes.", bloqueado: r.status === 403 });
        return;
      }
      setDatos(j as Respuesta);
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
      setDatos(null);
      setError({ mensaje: "No se pudo conectar con el servidor. Intenta de nuevo.", bloqueado: false });
    } finally {
      if (abortar.current === ctl) setCargando(false);
    }
  }, [slug]);

  const consultar = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!cliente) { setError({ mensaje: "Selecciona un cliente de la lista.", bloqueado: false }); return; }
    // Una selección de otro cliente nunca se arrastra a la consulta nueva.
    if (!consulta || consulta.filtros.clienteId !== cliente.id) setSeleccion(new Map());
    const filtros: Filtros = { clienteId: cliente.id, desde, hasta, estado, reporte, facturacion, q: q.trim(), pageSize };
    setConsulta({ filtros, page: 1 });
    setExpandidos(new Set());
    void cargar(filtros, 1);
  };
  const irAPagina = (page: number) => { if (!consulta) return; setConsulta({ ...consulta, page }); void cargar(consulta.filtros, page); };

  const alternar = (v: ViajeRepSem) => setSeleccion((s) => { const n = new Map(s); if (n.has(v.id)) n.delete(v.id); else n.set(v.id, v); return n; });
  const puedeGestionar = datos?.permisos?.gestionar === true;
  const resumen = resumenSeleccion([...seleccion.values()]);
  const seleccionables = datos?.viajes.filter((v) => v.seleccionable) ?? [];
  const todosMarcados = seleccionables.length > 0 && seleccionables.every((v) => seleccion.has(v.id));
  const marcarPagina = () => setSeleccion((s) => { const n = new Map(s); for (const v of seleccionables) { if (todosMarcados) n.delete(v.id); else n.set(v.id, v); } return n; });
  const alternarParadas = (id: number) => setExpandidos((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const acceso = estadoAcceso(empresas, slug);
  const listaEmpresas = Array.isArray(empresas) ? empresas : [];

  if (acceso === "bloqueado") {
    return (
      <div className="space-y-5">
        <header>
          <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">Administración</p>
          <h1 className="mt-1 text-2xl font-semibold">Reportes semanales</h1>
        </header>
        <div role="alert" className="max-w-2xl rounded-xl border border-amber-700/60 bg-amber-950/20 p-5 text-sm text-amber-300">
          <p className="text-base font-semibold">Acceso no habilitado</p>
          <p className="mt-2">No tienes habilitado Reportes semanales en esta empresa. Se requiere permiso explícito y autorización fiscal individual vigente; esto aplica también a los administradores.</p>
          {listaEmpresas.length > 0 ? (
            <p className="mt-3">Puedes usarlo en: {listaEmpresas.map((e, i) => (
              <button key={e.slug} type="button" className="underline" onClick={() => router.push(`/e/${e.slug}/admin/reportes-semanales`)}>{i ? ", " : ""}{e.nombre}</button>
            ))}</p>
          ) : <p className="mt-3 text-xs opacity-80">Si necesitas acceso, solicítalo a quien administra los permisos fiscales.</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">Administración</p>
        <h1 className="mt-1 text-2xl font-semibold">Reportes semanales</h1>
        <p className="text-sm text-[var(--muted)]">Consulta los viajes de Programación de un cliente en un rango de fechas para preparar su reporte. Desde aquí puedes guardar un borrador de reporte con los viajes elegibles; nunca se modifican los viajes ni se emiten facturas.</p>
        <p className="mt-1 text-sm"><a className="underline" href={`/e/${slug}/admin/reportes-semanales/reportes`}>Ver reportes guardados →</a></p>
      </header>

      <form onSubmit={consultar} className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Filtros de consulta">
        <label className="block text-xs text-[var(--muted)]">Empresa
          <select className={`${campo} mt-1`} value={slug} onChange={(e) => router.push(`/e/${e.target.value}/admin/reportes-semanales`)} disabled={acceso !== "permitido"}>
            {(acceso === "permitido" ? listaEmpresas : [{ slug, nombre: acceso === "cargando" ? "Cargando…" : slug, codigo: "" }]).map((x) => <option key={x.slug} value={x.slug}>{x.nombre}</option>)}
          </select>
        </label>

        <div className="relative text-xs text-[var(--muted)] md:col-span-1 xl:col-span-1">
          <label htmlFor="rs-cliente">Cliente</label>
          <input id="rs-cliente" className={`${campo} mt-1`} autoComplete="off" role="combobox" aria-expanded={abierto} aria-controls="rs-clientes-lista"
            placeholder="Escribe el nombre del cliente" value={cliente ? cliente.nombre : clienteTexto}
            onFocus={() => setAbierto(true)}
            onChange={(e) => { setCliente(null); setClienteTexto(e.target.value); setAbierto(true); setSeleccion(new Map()); }}
            onBlur={() => setTimeout(() => setAbierto(false), 150)} />
          {abierto && (
            <ul id="rs-clientes-lista" role="listbox" className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded border border-[var(--border)] bg-[var(--card)] text-sm text-[var(--text)] shadow-lg">
              {errorCliente && <li className="px-2 py-1.5 text-xs text-rose-500">{errorCliente}</li>}
              {!errorCliente && opciones.length === 0 && <li className="px-2 py-1.5 text-xs text-[var(--muted)]">Sin clientes que coincidan.</li>}
              {opciones.map((o) => (
                <li key={o.id} role="option" aria-selected={cliente?.id === o.id} className="cursor-pointer px-2 py-1.5 hover:bg-[var(--border)]"
                  onMouseDown={(e) => { e.preventDefault(); setCliente(o); setClienteTexto(o.nombre); setAbierto(false); }}>
                  {o.nombre}{o.codigo ? <span className="ml-2 text-xs text-[var(--muted)]">{o.codigo}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <label className="block text-xs text-[var(--muted)]">Fecha inicial
          <input type="date" className={`${campo} mt-1`} value={desde} onChange={(e) => setDesde(e.target.value)} required />
        </label>
        <label className="block text-xs text-[var(--muted)]">Fecha final
          <input type="date" className={`${campo} mt-1`} value={hasta} onChange={(e) => setHasta(e.target.value)} required />
        </label>

        <div className="flex flex-wrap items-center gap-2 md:col-span-2 xl:col-span-4">
          <span className="text-xs text-[var(--muted)]">Rango rápido:</span>
          <button type="button" className="rounded border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text)]" onClick={() => { const s = semanaDe(hoy, -1); setDesde(s.desde); setHasta(s.hasta); }}>Semana pasada</button>
          <button type="button" className="rounded border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text)]" onClick={() => { const s = semanaDe(hoy, 0); setDesde(s.desde); setHasta(s.hasta); }}>Esta semana</button>
        </div>

        <label className="block text-xs text-[var(--muted)]">Estado del viaje
          <select className={`${campo} mt-1`} value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="todos">Todos (excepto cancelados)</option>
            {["Programado", "Cargado", "En ruta", "Descargado", "Cerrado"].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label className="block text-xs text-[var(--muted)]">Reporte
          <select className={`${campo} mt-1`} value={reporte} onChange={(e) => setReporte(e.target.value)}>
            <option value="todos">Todos</option><option value="sin_reporte">Sin reporte</option><option value="en_reporte">Ya en un reporte</option>
          </select>
        </label>
        <label className="block text-xs text-[var(--muted)]">Facturación
          <select className={`${campo} mt-1`} value={facturacion} onChange={(e) => setFacturacion(e.target.value)}>
            <option value="todos">Todos</option><option value="sin_facturar">Sin facturar</option><option value="borrador">En borrador de factura</option><option value="facturado">Facturados</option><option value="inconsistente">Vínculo inconsistente</option>
          </select>
        </label>
        <label className="block text-xs text-[var(--muted)]">Buscar (código, ruta, placa, piloto)
          <input className={`${campo} mt-1`} value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder="Ej. P-123, Xela, ABC123" />
        </label>
        <label className="block text-xs text-[var(--muted)]">Filas por página
          <select className={`${campo} mt-1`} value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
            {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <div className="flex items-end">
          <button type="submit" disabled={cargando} className="rounded bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{cargando ? "Consultando…" : "Consultar viajes"}</button>
        </div>
      </form>

      {acceso === "error" && <p role="status" className="rounded-xl border border-amber-700/60 bg-amber-950/20 p-3 text-xs text-amber-300">No se pudo verificar tu acceso a otras empresas. Puedes consultar esta empresa; si el servidor la rechaza lo verás aquí.</p>}

      {error && (
        <div role="alert" className={`rounded-xl border p-4 text-sm ${error.bloqueado ? "border-amber-700/60 bg-amber-950/20 text-amber-300" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>
          <p className="font-medium">{error.bloqueado ? "Acceso no habilitado" : "No se pudo completar la consulta"}</p>
          <p className="mt-1">{error.mensaje}</p>
          {!error.bloqueado && consulta && <button type="button" className="mt-2 rounded border border-current px-3 py-1 text-xs" onClick={() => void cargar(consulta.filtros, consulta.page)}>Reintentar</button>}
        </div>
      )}

      {!consulta && !error && <p className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--muted)]">Selecciona un cliente y un rango de fechas, y pulsa «Consultar viajes».</p>}
      {cargando && <p className="text-sm text-[var(--muted)]" role="status" aria-live="polite">Cargando viajes…</p>}

      {datos && !error && (
        <section className="space-y-3" aria-busy={cargando}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm"><span className="font-semibold">{datos.cliente.nombre}</span> · {rangoMostrado(datos.page, datos.pageSize, datos.total)} viajes</p>
          </div>
          {(datos.diagnosticos ?? []).map((d) => <p key={d.codigo} role="alert" className="rounded-xl border border-amber-700/60 bg-amber-950/20 p-3 text-xs text-amber-300">{d.mensaje}</p>)}

          {datos.viajes.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--muted)]">No hay viajes que coincidan con estos filtros.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)]">
              <table className="min-w-full text-left">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    {puedeGestionar && <th className="px-2 py-2"><input type="checkbox" aria-label="Seleccionar todos los elegibles de esta página" checked={todosMarcados} onChange={marcarPagina} disabled={seleccionables.length === 0} /></th>}
                    <th className="px-2 py-2">Viaje</th><th className="px-2 py-2">Fecha</th><th className="px-2 py-2">Estado</th><th className="px-2 py-2">Placa</th>
                    <th className="px-2 py-2">Piloto / Auxiliares</th><th className="px-2 py-2">Vehículo solicitado</th><th className="px-2 py-2">Ruta y paradas</th>
                    <th className="px-2 py-2">Kilómetros</th><th className="px-2 py-2">Facturación</th><th className="px-2 py-2">Reporte</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.viajes.map((v) => {
                    const km = textoKm(v.km); const rep = etiquetaReporte(v.reporte);
                    return (
                      <tr key={v.id} className="border-b border-[var(--border)] align-top last:border-0">
                        {puedeGestionar && (
                        <td className="px-2 py-1.5">
                          <input type="checkbox" aria-label={`Seleccionar viaje ${v.codigo}`} checked={seleccion.has(v.id)} disabled={!v.seleccionable} onChange={() => alternar(v)} title={v.seleccionable ? undefined : v.motivosBloqueo.join(" ")} />
                        </td>
                        )}
                        <td className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">{v.codigo}{v.tipoTraslado ? <span className="block text-[11px] font-normal text-[var(--muted)]">{v.tipoTraslado}</span> : null}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-xs">{fechaVisible(v.fecha)}</td>
                        <td className="px-2 py-1.5 text-xs"><Insignia tono={v.cerrado ? "ok" : "aviso"}>{v.estado}</Insignia>{!v.cerrado && <span className="mt-1 block text-[11px] text-[var(--muted)]">Pendiente de cierre: no facturable</span>}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-xs">{v.placa ? <>{v.placa.valor}{v.placa.origen === "EXTERNA" && <span className="block text-[11px] text-[var(--muted)]">Externa</span>}</> : <span className="text-[var(--muted)]">Sin dato</span>}</td>
                        <td className="px-2 py-1.5 text-xs">
                          {v.piloto ? <>{v.piloto.nombre}{v.piloto.origen === "EXTERNO" && <span className="text-[var(--muted)]"> (externo)</span>}</> : <span className="text-[var(--muted)]">Sin piloto</span>}
                          {v.pilotoExtra && <span className="block text-[11px] text-[var(--muted)]">Piloto extra: {v.pilotoExtra}</span>}
                          <span className="block text-[11px] text-[var(--muted)]">{v.auxiliares.length || v.auxiliaresExternos ? `Aux.: ${[...v.auxiliares, ...(v.auxiliaresExternos ? [v.auxiliaresExternos] : [])].join(", ")}` : "Sin auxiliares"}</span>
                        </td>
                        <td className="px-2 py-1.5 text-xs">{v.vehiculoSolicitado ?? <span className="text-[var(--muted)]">Sin dato</span>}</td>
                        <td className="px-2 py-1.5 text-xs">
                          {v.rutaCodigo ?? v.destino ? <>{v.rutaCodigo}{v.rutaCodigo && v.destino ? " → " : ""}{v.destino}</> : <span className="text-[var(--muted)]">Sin ruta</span>}
                          {v.paradas.length > 0 ? (
                            <>
                              <button type="button" className="ml-2 text-[11px] underline" aria-expanded={expandidos.has(v.id)} onClick={() => alternarParadas(v.id)}>{expandidos.has(v.id) ? "Ocultar" : `${v.paradas.length} parada${v.paradas.length === 1 ? "" : "s"}`}</button>
                              {expandidos.has(v.id) && <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[11px] text-[var(--muted)]">{v.paradas.map((p) => <li key={`${v.id}-${p.orden}-${p.lugar}`}>{p.lugar} <span className="opacity-70">({p.tipo})</span></li>)}</ol>}
                            </>
                          ) : <span className="block text-[11px] text-[var(--muted)]">Sin paradas</span>}
                        </td>
                        <td className="px-2 py-1.5 text-xs"><Insignia tono={km.tono}>{km.principal}</Insignia>{km.detalle && <span className="mt-1 block text-[11px] text-[var(--muted)]">{km.detalle}</span>}</td>
                        <td className="px-2 py-1.5 text-xs"><Insignia tono={tonoFacturacion(v.facturacion)}>{v.facturacion}</Insignia></td>
                        <td className="px-2 py-1.5 text-xs"><Insignia tono={rep.tono}>{rep.texto}</Insignia></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button type="button" className="rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50" disabled={cargando || datos.page <= 1} onClick={() => irAPagina(datos.page - 1)}>Anterior</button>
              <span className="text-xs text-[var(--muted)]">Página {datos.page} de {datos.totalPaginas}</span>
              <button type="button" className="rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50" disabled={cargando || datos.page >= datos.totalPaginas} onClick={() => irAPagina(datos.page + 1)}>Siguiente</button>
            </div>
          </div>
        </section>
      )}

      {puedeGestionar && creando && datos && consulta && <CrearBorrador slug={slug} cliente={datos.cliente} viajes={[...seleccion.values()]} desde={consulta.filtros.desde} hasta={consulta.filtros.hasta} onCerrar={() => setCreando(false)} />}
      {puedeGestionar && seleccion.size > 0 && <div aria-hidden="true" className="h-44" />}
      {puedeGestionar && seleccion.size > 0 && (
        <aside className="fixed bottom-10 right-4 z-30 w-[min(30rem,calc(100vw-2rem))] rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 text-sm shadow-lg" aria-live="polite" aria-label="Selección preliminar de viajes">
          <p><span className="font-semibold">{resumen.total}</span> viaje{resumen.total === 1 ? "" : "s"} seleccionado{resumen.total === 1 ? "" : "s"} (preliminar) · {resumen.cerrados} cerrado{resumen.cerrados === 1 ? "" : "s"}
            {resumen.noCerrados > 0 && <span className="text-amber-400"> · {resumen.noCerrados} sin cerrar (no se podrán facturar)</span>}</p>
          <p className="mt-1 text-xs text-[var(--muted)]">La selección solo existe en esta pantalla hasta que crees el borrador.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="rounded bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white disabled:opacity-50" disabled={!datos || (datos.diagnosticos ?? []).some((d) => d.codigo === "BORRADORES_NO_DISPONIBLES")} title={(datos?.diagnosticos ?? []).length ? "El modelo de reportes no está disponible: no se puede guardar." : undefined} onClick={() => setCreando(true)}>Crear borrador con la selección</button>
            <button type="button" className="rounded border border-[var(--border)] px-3 py-1 text-xs" onClick={() => setSeleccion(new Map())}>Limpiar selección</button>
          </div>
        </aside>
      )}
    </div>
  );
}
