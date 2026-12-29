"use client";

import { useCallback, useEffect, useState } from "react";
import { fechaVisible } from "@/lib/reportes-semanales/presentacion";

type Resumen = { id: number; numero: string | null; clienteNombre: string; entidadNombre: string | null; estado: string; periodoDesde: string; periodoHasta: string; lineas: number; noCerrados: number; version: number; actualizadoEn: string; importeAprobado: string | null; importeFacturado: string | null; facturas: number };
type Lista = { reportes: Resumen[]; total: number; page: number; pageSize: number; totalPaginas: number; permisos?: { gestionar: boolean } };
type Cliente = { id: number; nombre: string; codigo: string | null };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";
const FACTURACION = [["", "Todas"], ["SIN_FACTURA", "Sin factura vigente"], ["CON_FACTURA", "Con factura vigente"]];
const ESTADOS = [["", "Todos"], ["BORRADOR", "Borrador"], ["EN_REVISION", "En revisión"], ["APROBADO", "Aprobado"], ["ANULADO", "Anulado"]];

export default function ReportesClient({ slug }: { slug: string }) {
  const [estado, setEstado] = useState("");
  const [facturacion, setFacturacion] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [clienteTexto, setClienteTexto] = useState("");
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [opciones, setOpciones] = useState<Cliente[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [page, setPage] = useState(1);
  const [datos, setDatos] = useState<Lista | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<{ mensaje: string; bloqueado: boolean } | null>(null);

  const cargar = useCallback(async (p: number, f: { estado: string; desde: string; hasta: string; clienteId: number | null; facturacion?: string }) => {
    setCargando(true); setError(null);
    const q = new URLSearchParams({ page: String(p), pageSize: "25" });
    if (f.estado) q.set("estado", f.estado);
    if (f.facturacion) q.set("facturacion", f.facturacion);
    if (f.desde) q.set("desde", f.desde);
    if (f.hasta) q.set("hasta", f.hasta);
    if (f.clienteId) q.set("clienteId", String(f.clienteId));
    try {
      const r = await fetch(`/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/reportes?${q}`, { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setDatos(null); setError({ mensaje: j.error ?? "No se pudo consultar los reportes.", bloqueado: r.status === 403 }); return; }
      setDatos(j as Lista);
    } catch { setDatos(null); setError({ mensaje: "No se pudo conectar con el servidor.", bloqueado: false }); } finally { setCargando(false); }
  }, [slug]);

  // Carga inicial (mismo patrón que el resto de paneles): el estado solo cambia tras la respuesta del servidor.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    const u = new URLSearchParams(window.location.search); const f = { estado: u.get("estado") ?? "", desde: u.get("desde") ?? "", hasta: u.get("hasta") ?? "", facturacion: u.get("facturacion") ?? "", clienteId: null as number | null };
    setEstado(f.estado); setDesde(f.desde); setHasta(f.hasta); setFacturacion(f.facturacion); void cargar(1, f);
  }, [cargar]);
  useEffect(() => {
    if (!abierto) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/clientes?q=${encodeURIComponent(clienteTexto)}`, { cache: "no-store", signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : { clientes: [] })).then((j: { clientes: Cliente[] }) => setOpciones(j.clientes)).catch(() => undefined);
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [abierto, clienteTexto, slug]);

  const filtros = () => ({ estado, desde, hasta, clienteId: cliente?.id ?? null, facturacion });
  const aplicar = (e: React.FormEvent) => { e.preventDefault(); setPage(1); void cargar(1, filtros()); };
  const ir = (p: number) => { setPage(p); void cargar(p, filtros()); };
  const base = `/e/${slug}/admin/reportes-semanales`;

  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">Administración</p>
        <h1 className="mt-1 text-2xl font-semibold">Reportes guardados</h1>
        <p className="text-sm text-[var(--muted)]">Borradores de reportes semanales. Solo ves los de las entidades fiscales que puedes gestionar. <a className="underline" href={base}>{datos?.permisos?.gestionar ? "← Consultar viajes y crear un borrador" : "← Consultar viajes"}</a> · <a className="underline" data-testid="rep-ir-seguimiento" href={`${base}/seguimiento`}>Seguimiento por cliente y excepciones →</a></p>
      </header>
      <form onSubmit={aplicar} className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 md:grid-cols-2 xl:grid-cols-5" aria-label="Filtros de reportes">
        <div className="relative text-xs text-[var(--muted)]">
          <label htmlFor="rg-cliente">Cliente</label>
          <input id="rg-cliente" className={`${campo} mt-1`} autoComplete="off" placeholder="Todos" value={cliente ? cliente.nombre : clienteTexto}
            onFocus={() => setAbierto(true)} onChange={(e) => { setCliente(null); setClienteTexto(e.target.value); setAbierto(true); }} onBlur={() => setTimeout(() => setAbierto(false), 150)} />
          {abierto && (
            <ul role="listbox" className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded border border-[var(--border)] bg-[var(--card)] text-sm text-[var(--text)] shadow-lg">
              {opciones.length === 0 && <li className="px-2 py-1.5 text-xs text-[var(--muted)]">Sin coincidencias.</li>}
              {opciones.map((o) => <li key={o.id} role="option" aria-selected={cliente?.id === o.id} className="cursor-pointer px-2 py-1.5 hover:bg-[var(--border)]" onMouseDown={(e) => { e.preventDefault(); setCliente(o); setClienteTexto(o.nombre); setAbierto(false); }}>{o.nombre}</li>)}
            </ul>
          )}
        </div>
        <label className="block text-xs text-[var(--muted)]">Estado
          <select className={`${campo} mt-1`} value={estado} onChange={(e) => setEstado(e.target.value)}>{ESTADOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        </label>
        <label className="block text-xs text-[var(--muted)]">Facturación
          <select className={`${campo} mt-1`} data-testid="rep-filtro-facturacion" value={facturacion} onChange={(e) => setFacturacion(e.target.value)}>{FACTURACION.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        </label>
        <label className="block text-xs text-[var(--muted)]">Período desde<input type="date" className={`${campo} mt-1`} value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label className="block text-xs text-[var(--muted)]">Período hasta<input type="date" className={`${campo} mt-1`} value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <div className="flex items-end gap-2">
          <button type="submit" disabled={cargando} className="rounded bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">Filtrar</button>
          <button type="button" className="rounded border border-[var(--border)] px-3 py-2 text-xs" onClick={() => { setEstado(""); setFacturacion(""); setDesde(""); setHasta(""); setCliente(null); setClienteTexto(""); setPage(1); void cargar(1, { estado: "", desde: "", hasta: "", clienteId: null }); }}>Limpiar</button>
        </div>
      </form>

      {error && <div role="alert" className={`rounded-xl border p-4 text-sm ${error.bloqueado ? "border-amber-700/60 bg-amber-950/20 text-amber-300" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>{error.bloqueado ? "Acceso no habilitado. " : ""}{error.mensaje}</div>}
      {cargando && <p className="text-sm text-[var(--muted)]" role="status">Cargando reportes…</p>}
      {datos && !error && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-[var(--muted)]">{datos.total} reporte{datos.total === 1 ? "" : "s"}</p>
            {datos.total > 0 && <a className="rounded border border-[var(--border)] px-3 py-1.5 text-xs" data-testid="rep-lista-exportar" href={`/api/empresas/${encodeURIComponent(slug)}/reportes-semanales/reportes/lista-csv?${new URLSearchParams(Object.entries({ estado, desde, hasta, facturacion, ...(cliente ? { clienteId: String(cliente.id) } : {}) }).filter(([, v]) => v)).toString()}`}>Exportar lista (CSV)</a>}
          </div>
          {datos.reportes.length === 0 ? <p className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--muted)]">No hay reportes guardados con estos filtros.</p> : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)]">
              <table className="min-w-full text-left text-xs">
                <thead><tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  <th className="px-3 py-2">Número</th><th className="px-3 py-2">Cliente</th><th className="px-3 py-2">Entidad</th><th className="px-3 py-2">Período</th><th className="px-3 py-2">Estado</th><th className="px-3 py-2">Viajes</th><th className="px-3 py-2">Aprobado</th><th className="px-3 py-2">Facturado</th><th className="px-3 py-2">Actualizado</th><th className="px-3 py-2" />
                </tr></thead>
                <tbody>
                  {datos.reportes.map((r) => (
                    <tr key={r.id} className="border-b border-[var(--border)] last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 font-medium">{r.numero ?? `#${r.id}`}</td>
                      <td className="px-3 py-2">{r.clienteNombre}</td><td className="px-3 py-2">{r.entidadNombre ?? "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2">{fechaVisible(r.periodoDesde)} – {fechaVisible(r.periodoHasta)}</td>
                      <td className="px-3 py-2"><span className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">{r.estado === "BORRADOR" ? "Borrador" : r.estado}</span></td>
                      <td className="px-3 py-2">{r.lineas}{r.noCerrados > 0 && <span className="block text-[11px] text-amber-400">{r.noCerrados} sin cerrar</span>}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">{r.importeAprobado ?? "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right" data-testid="rep-lista-facturado">{r.facturas > 0 ? (r.importeFacturado !== null ? `${r.importeFacturado} (${r.facturas} fact.)` : `${r.facturas} fact.`) : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-[var(--muted)]">{fechaVisible(r.actualizadoEn.slice(0, 10))} {r.actualizadoEn.slice(11, 16)}</td>
                      <td className="px-3 py-2"><a className="underline" href={`${base}/reportes/${r.id}`}>Abrir</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button type="button" className="rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50" disabled={cargando || page <= 1} onClick={() => ir(page - 1)}>Anterior</button>
            <span className="text-xs text-[var(--muted)]">Página {datos.page} de {Math.max(1, datos.totalPaginas)}</span>
            <button type="button" className="rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50" disabled={cargando || page >= datos.totalPaginas} onClick={() => ir(page + 1)}>Siguiente</button>
          </div>
        </section>
      )}
    </div>
  );
}
