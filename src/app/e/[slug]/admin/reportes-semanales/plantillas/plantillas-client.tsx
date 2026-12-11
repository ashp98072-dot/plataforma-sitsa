"use client";

import { useCallback, useEffect, useState } from "react";
import type { PlantillaExportacion } from "@/lib/reportes-semanales/exportacion";
import type { ClaveColumna, ConfigExportacion, FormatoExportacion } from "@/lib/reportes-semanales/exportacion-config";

type Cliente = { id: number; nombre: string };
type Aviso = { tipo: "ok" | "error"; mensaje: string };
type Catalogo = { clave: ClaveColumna; titulo: string; soloInterna: boolean };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";
const boton = "rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50";
const FORMATO: Record<string, string> = { GENERICO: "Genérico", QUEDELY: "Quedely (Reporte de servicios de flete)", ULTRUS: "Ultrus (Orden de servicio de transporte)" };

export default function PlantillasClient({ slug }: { slug: string }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales`;
  const [texto, setTexto] = useState("");
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [plantillas, setPlantillas] = useState<PlantillaExportacion[] | null>(null);
  const [columnas, setColumnas] = useState<Catalogo[]>([]);
  const [presets, setPresets] = useState<Record<string, ConfigExportacion>>({});
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [sel, setSel] = useState<PlantillaExportacion | null>(null);
  const [formato, setFormato] = useState<FormatoExportacion>("GENERICO");
  const [activas, setActivas] = useState<ClaveColumna[]>([]);
  const [motivo, setMotivo] = useState("");

  useEffect(() => {
    const t = setTimeout(async () => {
      try { const r = await fetch(`${api}/clientes?q=${encodeURIComponent(texto)}`, { cache: "no-store" }); const j = await r.json().catch(() => ({})); setClientes(r.ok ? (j.clientes as Cliente[]) : []); } catch { setClientes([]); }
    }, 200);
    return () => clearTimeout(t);
  }, [api, texto]);

  const cargar = useCallback(async (c: Cliente) => {
    setError(null); setPlantillas(null);
    try {
      const r = await fetch(`${api}/plantillas?clienteId=${c.id}`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(r.status === 403 ? "No tienes permiso para configurar plantillas de exportación." : r.status === 404 ? "Cliente no encontrado o sin autorización fiscal sobre todas sus entidades." : (j.error ?? "No se pudieron consultar las plantillas.")); return; }
      setPlantillas(j.plantillas as PlantillaExportacion[]); setColumnas(j.columnas as Catalogo[]); setPresets(j.presets as Record<string, ConfigExportacion>);
    } catch { setError("No se pudo conectar con el servidor."); }
  }, [api]);

  const elegirCliente = (c: Cliente) => { setCliente(c); setSel(null); setAviso(null); void cargar(c); };
  const editar = (p: PlantillaExportacion) => { setSel(p); setFormato(p.formato); setActivas(p.config.columnas.map((x) => x.clave)); setMotivo(""); setAviso(null); };
  const aplicarPreset = (f: FormatoExportacion) => { setFormato(f); const pr = presets[f]; if (pr) setActivas(pr.columnas.map((x) => x.clave)); };
  const alternar = (k: ClaveColumna) => setActivas((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]));

  const guardar = async () => {
    if (!sel || !cliente) return;
    // Parte de la configuración guardada (o del preset), con las columnas elegidas en el orden del catálogo; títulos y totales se conservan si la columna sigue.
    const base = (presets[formato] ?? sel.config);
    const previas = new Map(sel.config.columnas.concat(base.columnas).map((c) => [c.clave, c]));
    const cols = activas.map((k) => previas.get(k) ?? { clave: k });
    const config: ConfigExportacion = { ...base, columnas: cols, totales: { ...base.totales, km: base.totales.km && activas.includes("km"), monto: base.totales.monto && activas.includes("monto") } };
    setOcupado(true); setAviso(null);
    try {
      const r = await fetch(`${api}/plantillas/${sel.id}/exportacion`, { method: "PUT", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ formato, config, motivo, huella: sel.huella }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo guardar la configuración." }); return; }
      setAviso({ tipo: "ok", mensaje: "Configuración guardada y registrada en el historial." }); setSel(null); await cargar(cliente);
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); } finally { setOcupado(false); }
  };

  return (
    <div className="space-y-4 p-4">
      <header><h1 className="text-xl font-semibold">Plantillas de exportación</h1>
        <p className="text-xs text-[var(--muted)]">Columnas y formato del Excel por cliente. Las columnas disponibles son una lista cerrada; el archivo para el cliente nunca incluye costos operativos, márgenes ni rentabilidad. El IVA no se asume.</p></header>
      <section aria-label="Cliente" className="space-y-2">
        <label className="text-xs text-[var(--muted)]">Buscar cliente<input className={`${campo} mt-1`} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre del cliente" /></label>
        <ul className="flex flex-wrap gap-2">{clientes.map((c) => <li key={c.id}><button type="button" className={boton} onClick={() => elegirCliente(c)}>{c.nombre}</button></li>)}</ul>
      </section>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {aviso && <p role={aviso.tipo === "error" ? "alert" : "status"} className={`rounded-xl border p-2 text-xs ${aviso.tipo === "ok" ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>{aviso.mensaje}</p>}
      {cliente && plantillas && (
        <section aria-label="Plantillas del cliente" className="space-y-2">
          <h2 className="text-base font-semibold">{cliente.nombre}</h2>
          {plantillas.length === 0 && <p className="text-xs text-[var(--muted)]">Este cliente no tiene plantillas activas.</p>}
          <table className="w-full text-xs"><thead><tr className="text-left text-[var(--muted)]"><th className="py-1">Plantilla</th><th>Formato</th><th>Origen</th><th>Columnas</th><th>IVA</th><th /></tr></thead>
            <tbody>{plantillas.map((p) => (
              <tr key={p.id} className="border-t border-[var(--border)]"><td className="py-1">{p.nombre} <span className="text-[var(--muted)]">({p.codigo} v{p.version})</span></td><td>{FORMATO[p.formato]}</td><td>{p.origen === "GUARDADA" ? "Configurada" : "Predeterminada"}</td>
                <td>{p.config.columnas.length}</td><td>{p.ivaTratamiento === "POR_LINEA" ? "Pendiente de definir" : p.ivaTratamiento === "INCLUIDO" ? "Incluido" : "Agregado"}</td>
                <td><button type="button" className={boton} onClick={() => editar(p)}>Configurar</button></td></tr>
            ))}</tbody></table>
        </section>
      )}
      {sel && (
        <section aria-label="Editar configuración" className="space-y-3 rounded-xl border border-[var(--border)] p-3">
          <h2 className="text-base font-semibold">Configurar «{sel.nombre}»</h2>
          <label className="text-xs text-[var(--muted)]">Formato<select className={`${campo} mt-1`} value={formato} onChange={(e) => aplicarPreset(e.target.value as FormatoExportacion)}>{Object.entries(FORMATO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <fieldset className="space-y-1"><legend className="text-xs text-[var(--muted)]">Columnas del archivo (las «solo interno» únicamente salen en el archivo de uso interno)</legend>
            <div className="grid gap-1 md:grid-cols-3">{columnas.map((c) => (
              <label key={c.clave} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={activas.includes(c.clave)} onChange={() => alternar(c.clave)} />{c.titulo}{c.soloInterna ? " (solo interno)" : ""}</label>
            ))}</div></fieldset>
          <label className="text-xs text-[var(--muted)]">Motivo del cambio (obligatorio)<input className={`${campo} mt-1`} value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} /></label>
          <div className="flex gap-2"><button type="button" className={boton} disabled={ocupado || motivo.trim().length < 5 || activas.length === 0} onClick={() => void guardar()}>Guardar configuración</button><button type="button" className={boton} onClick={() => setSel(null)}>Cancelar</button></div>
        </section>
      )}
    </div>
  );
}
