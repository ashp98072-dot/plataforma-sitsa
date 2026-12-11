"use client";

import { useCallback, useEffect, useState } from "react";
import type { EventoTarifa, ItemPrevia, RutaCliente, Tarifa } from "@/lib/reportes-semanales/tarifas";
import { fechaVisible } from "@/lib/reportes-semanales/presentacion";

type Cliente = { id: number; nombre: string; codigo?: string | null };
type Aviso = { tipo: "ok" | "error"; mensaje: string };
type Permisos = { gestionar: boolean; adoptar: boolean };
const campo = "w-full rounded border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-sm text-[var(--text)]";
const boton = "rounded border border-[var(--border)] px-3 py-1.5 text-xs disabled:opacity-50";
const nuevaClave = () => `ui-${crypto.randomUUID()}`;
const ESTADO_ORIGEN: Record<string, string> = {
  ADOPTABLE: "Lista para adoptar", YA_ADOPTADA: "Ya adoptada", CONFLICTO_TARIFA_EXISTENTE: "Conflicto con una tarifa existente", CONFLICTO_ENTRE_ORIGENES: "Conflicto entre tarifas de Programación",
  MONEDA_NO_SOPORTADA: "Moneda no soportada", MONEDA_NO_DETERMINADA: "Moneda no determinada", MONTO_INVALIDO: "Monto no válido", VIGENCIA_INVALIDA: "Vigencia no válida",
};
const MODO: Record<string, string> = { FIJA: "Tarifa fija", POR_KM: "Por kilómetro" };

export default function TarifasClient({ slug }: { slug: string }) {
  const api = `/api/empresas/${encodeURIComponent(slug)}/reportes-semanales`;
  const [texto, setTexto] = useState("");
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [rutas, setRutas] = useState<RutaCliente[]>([]);
  const [tarifas, setTarifas] = useState<Tarifa[] | null>(null);
  const [permisos, setPermisos] = useState<Permisos>({ gestionar: false, adoptar: false });
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [historial, setHistorial] = useState<{ id: number; eventos: EventoTarifa[] } | null>(null);
  // alta
  const [fRuta, setFRuta] = useState("0"); const [fTamano, setFTamano] = useState(""); const [fModo, setFModo] = useState("FIJA"); const [fMonto, setFMonto] = useState(""); const [fDesde, setFDesde] = useState(""); const [fHasta, setFHasta] = useState(""); const [fMotivo, setFMotivo] = useState("");
  // reemplazo / cierre
  const [edit, setEdit] = useState<{ id: number; tipo: "reemplazar" | "cerrar" } | null>(null);
  const [eMonto, setEMonto] = useState(""); const [eFecha, setEFecha] = useState(""); const [eMotivo, setEMotivo] = useState("");
  // adopción
  const [previa, setPrevia] = useState<ItemPrevia[] | null>(null);
  const [marcadas, setMarcadas] = useState<Map<number, string>>(new Map());
  const [mAdopcion, setMAdopcion] = useState("");

  useEffect(() => {
    const t = setTimeout(async () => {
      try { const r = await fetch(`${api}/clientes?q=${encodeURIComponent(texto)}`, { cache: "no-store" }); const j = await r.json().catch(() => ({})); setClientes(r.ok ? (j.clientes as Cliente[]) : []); } catch { setClientes([]); }
    }, 200);
    return () => clearTimeout(t);
  }, [api, texto]);

  const cargar = useCallback(async (c: Cliente) => {
    setError(null); setTarifas(null);
    try {
      const [rt, rr] = await Promise.all([fetch(`${api}/tarifas?clienteId=${c.id}`, { cache: "no-store" }), fetch(`${api}/tarifas/rutas?clienteId=${c.id}`, { cache: "no-store" })]);
      const j = await rt.json().catch(() => ({}));
      if (!rt.ok) { setTarifas(null); setError(rt.status === 404 ? "Cliente no encontrado o sin autorización fiscal sobre todas sus entidades." : (j.error ?? "No se pudieron consultar las tarifas.")); return; }
      setTarifas(j.tarifas as Tarifa[]); setPermisos(j.permisos as Permisos);
      setRutas(rr.ok ? ((await rr.json()).rutas as RutaCliente[]) : []);
    } catch { setError("No se pudo conectar con el servidor."); }
  }, [api]);

  const elegir = (c: Cliente) => { setCliente(c); setPrevia(null); setHistorial(null); setEdit(null); setAviso(null); void cargar(c); };
  const nombreRuta = (id: number) => (id === 0 ? "Todas las rutas del cliente" : (rutas.find((r) => r.id === id)?.codigo ?? `Ruta #${id}`));

  const enviar = async (ruta: string, cuerpo: Record<string, unknown>, exito: string) => {
    setOcupado(true); setAviso(null);
    try {
      const r = await fetch(`${api}${ruta}`, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ ...cuerpo, clave: nuevaClave() }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo completar la operación." }); return false; }
      setAviso({ tipo: "ok", mensaje: exito }); if (cliente) await cargar(cliente); return true;
    } catch { setAviso({ tipo: "error", mensaje: "No se pudo conectar con el servidor." }); return false; } finally { setOcupado(false); }
  };

  const verHistorial = async (id: number) => {
    if (historial?.id === id) { setHistorial(null); return; }
    const r = await fetch(`${api}/tarifas/${id}/historial`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
    if (r.ok) setHistorial({ id, eventos: j.eventos as EventoTarifa[] }); else setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo consultar el historial." });
  };
  const cargarPrevia = async (conservarAviso = false) => {
    if (!cliente) return; if (!conservarAviso) setAviso(null);
    const r = await fetch(`${api}/tarifas/adopcion/previa?clienteId=${cliente.id}`, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
    if (!r.ok) { setPrevia(null); setAviso({ tipo: "error", mensaje: j.error ?? "No se pudo obtener la vista previa." }); return; }
    setPrevia(j.items as ItemPrevia[]); setMarcadas(new Map());
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-semibold">Tarifas de reportes semanales</h1>
        <p className="text-sm text-[var(--muted)]">Catálogo comercial interno de la empresa transportista: una tarifa pertenece al <strong>cliente</strong> y rige por la <strong>fecha de servicio</strong>. Los montos se muestran tal como están registrados:
          <strong> no se asume IVA</strong> (incluido o agregado) mientras Contabilidad no lo configure expresamente.</p>
      </header>

      <section aria-label="Cliente" className="relative max-w-md text-xs text-[var(--muted)]">
        <label htmlFor="tf-cliente">Cliente</label>
        <input id="tf-cliente" className={`${campo} mt-1`} autoComplete="off" placeholder="Escribe el nombre del cliente" value={cliente ? cliente.nombre : texto} onChange={(e) => { setCliente(null); setTarifas(null); setTexto(e.target.value); }} />
        {!cliente && clientes.length > 0 && (
          <ul role="listbox" aria-label="Clientes" className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded border border-[var(--border)] bg-[var(--card)] text-sm text-[var(--text)] shadow-lg">
            {clientes.map((c) => <li key={c.id} role="option" aria-selected={false} className="cursor-pointer px-2 py-1.5 hover:bg-[var(--border)]" onMouseDown={(e) => { e.preventDefault(); elegir(c); }}>{c.nombre}</li>)}
          </ul>
        )}
      </section>

      {error && <div role="alert" className="max-w-xl rounded-xl border border-amber-700/60 bg-amber-950/20 p-3 text-sm text-amber-300">{error}</div>}
      {aviso && <div role={aviso.tipo === "error" ? "alert" : "status"} className={`rounded-xl border p-3 text-sm ${aviso.tipo === "ok" ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-400" : "border-rose-700/60 bg-rose-950/20 text-rose-300"}`}>{aviso.mensaje}</div>}

      {cliente && tarifas && (
        <>
          <p className="text-xs text-[var(--muted)]">Permisos en este cliente: consulta · {permisos.gestionar ? "gestión" : "sin gestión"} · {permisos.adoptar ? "adopción desde Programación" : "sin adopción"}.</p>
          <section aria-label="Tarifas registradas" className="space-y-2">
            <h2 className="text-base font-semibold">Tarifas registradas</h2>
            {tarifas.length === 0 ? <p className="text-xs text-[var(--muted)]">Este cliente aún no tiene tarifas. Nada se calcula ni se inventa sin ellas.</p> : (
              <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)]">
                <table className="min-w-full text-left text-xs">
                  <thead><tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]"><th className="px-2 py-2">Ruta</th><th className="px-2 py-2">Tamaño</th><th className="px-2 py-2">Modo</th><th className="px-2 py-2">Monto</th><th className="px-2 py-2">Vigencia</th><th className="px-2 py-2">Acciones</th></tr></thead>
                  <tbody>
                    {tarifas.map((t) => (
                      <tr key={t.id} className="border-b border-[var(--border)] align-top last:border-0">
                        <td className="px-2 py-1.5">{nombreRuta(t.rutaId)}</td>
                        <td className="px-2 py-1.5">{t.tamano || <span className="text-[var(--muted)]">Cualquiera</span>}</td>
                        <td className="px-2 py-1.5">{MODO[t.modo]}</td>
                        <td className="whitespace-nowrap px-2 py-1.5">{t.moneda} {t.monto}{t.modo === "POR_KM" ? " / km" : ""}</td>
                        <td className="whitespace-nowrap px-2 py-1.5">{fechaVisible(t.vigenteDesde)} – {t.abierta ? "sin fin" : fechaVisible(t.vigenteHastaExcl)}</td>
                        <td className="space-x-1 whitespace-nowrap px-2 py-1.5">
                          <button type="button" className={boton} onClick={() => void verHistorial(t.id)}>{historial?.id === t.id ? "Ocultar historial" : "Historial"}</button>
                          {permisos.gestionar && t.abierta && <button type="button" className={boton} onClick={() => { setEdit({ id: t.id, tipo: "reemplazar" }); setEMonto(""); setEFecha(""); setEMotivo(""); }}>Reemplazar</button>}
                          {permisos.gestionar && t.abierta && <button type="button" className={boton} onClick={() => { setEdit({ id: t.id, tipo: "cerrar" }); setEFecha(""); setEMotivo(""); }}>Cerrar</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {edit && permisos.gestionar && (
              <form className="grid gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 md:grid-cols-4" aria-label={edit.tipo === "reemplazar" ? "Reemplazar tarifa" : "Cerrar tarifa"}
                onSubmit={async (e) => { e.preventDefault(); const ok = edit.tipo === "reemplazar"
                  ? await enviar(`/tarifas/${edit.id}/reemplazar`, { monto: eMonto, vigenteDesde: eFecha, motivo: eMotivo }, "Tarifa reemplazada: la anterior queda cerrada y su historial se conserva.")
                  : await enviar(`/tarifas/${edit.id}/cerrar`, { vigenteHastaExcl: eFecha, motivo: eMotivo }, "Tarifa cerrada."); if (ok) setEdit(null); }}>
                {edit.tipo === "reemplazar" && <label className="text-xs text-[var(--muted)]">Nuevo monto<input className={`${campo} mt-1`} inputMode="decimal" value={eMonto} onChange={(e) => setEMonto(e.target.value)} required /></label>}
                <label className="text-xs text-[var(--muted)]">{edit.tipo === "reemplazar" ? "Rige desde" : "Fin de vigencia (exclusivo)"}<input type="date" className={`${campo} mt-1`} value={eFecha} onChange={(e) => setEFecha(e.target.value)} required /></label>
                <label className="text-xs text-[var(--muted)]">Motivo (obligatorio)<input className={`${campo} mt-1`} maxLength={300} value={eMotivo} onChange={(e) => setEMotivo(e.target.value)} required /></label>
                <div className="flex items-end gap-2"><button type="submit" disabled={ocupado || eMotivo.trim().length < 5} className={boton}>Confirmar</button><button type="button" className={boton} onClick={() => setEdit(null)}>Cancelar</button></div>
              </form>
            )}
            {historial && (
              <ol aria-label="Historial de la tarifa" className="space-y-1 text-xs">
                {historial.eventos.map((ev) => <li key={ev.id} className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-2"><span className="font-medium">{ev.accion}</span> · {fechaVisible(ev.creadoEn.slice(0, 10))} {ev.creadoEn.slice(11, 16)} · usuario #{ev.usuarioId}<span className="block text-[var(--muted)]">{ev.motivo}</span></li>)}
              </ol>
            )}
          </section>

          {permisos.gestionar && (
            <section aria-label="Nueva tarifa" className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
              <h2 className="text-base font-semibold">Nueva tarifa</h2>
              <form className="grid gap-2 md:grid-cols-4" onSubmit={async (e) => { e.preventDefault(); if (await enviar("/tarifas", { clienteId: cliente.id, rutaId: Number(fRuta), tamano: fTamano.trim().toUpperCase(), modo: fModo, monto: fMonto, moneda: "GTQ", vigenteDesde: fDesde, ...(fHasta ? { vigenteHastaExcl: fHasta } : {}), motivo: fMotivo }, "Tarifa registrada.")) { setFMonto(""); setFMotivo(""); } }}>
                <label className="text-xs text-[var(--muted)]">Ruta<select className={`${campo} mt-1`} value={fRuta} onChange={(e) => setFRuta(e.target.value)}><option value="0">Todas las rutas del cliente</option>{rutas.map((r) => <option key={r.id} value={r.id}>{r.codigo}{r.nombre ? ` — ${r.nombre}` : ""}</option>)}</select></label>
                <label className="text-xs text-[var(--muted)]">Tamaño (vacío = cualquiera)<input className={`${campo} mt-1`} maxLength={20} value={fTamano} onChange={(e) => setFTamano(e.target.value)} placeholder="Ej. 10T" /></label>
                <label className="text-xs text-[var(--muted)]">Modo<select className={`${campo} mt-1`} value={fModo} onChange={(e) => setFModo(e.target.value)}><option value="FIJA">Tarifa fija</option><option value="POR_KM">Por kilómetro</option></select></label>
                <label className="text-xs text-[var(--muted)]">Monto en GTQ (mayor que cero)<input className={`${campo} mt-1`} inputMode="decimal" value={fMonto} onChange={(e) => setFMonto(e.target.value)} required /></label>
                <label className="text-xs text-[var(--muted)]">Rige desde<input type="date" className={`${campo} mt-1`} value={fDesde} onChange={(e) => setFDesde(e.target.value)} required /></label>
                <label className="text-xs text-[var(--muted)]">Hasta (exclusivo, opcional)<input type="date" className={`${campo} mt-1`} value={fHasta} onChange={(e) => setFHasta(e.target.value)} /></label>
                <label className="text-xs text-[var(--muted)]">Motivo (obligatorio)<input className={`${campo} mt-1`} maxLength={300} value={fMotivo} onChange={(e) => setFMotivo(e.target.value)} required /></label>
                <div className="flex items-end"><button type="submit" disabled={ocupado || fMotivo.trim().length < 5} className={boton}>Registrar tarifa</button></div>
              </form>
            </section>
          )}

          {permisos.adoptar && (
            <section aria-label="Adopción desde Programación" className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
              <h2 className="text-base font-semibold">Adoptar tarifas desde Programación</h2>
              <p className="text-xs text-[var(--muted)]">Vista previa de solo lectura. Programación no se modifica ni se sincroniza sola: cada tarifa se adopta de forma explícita, con motivo, y queda en el historial.</p>
              <button type="button" className={boton} onClick={() => void cargarPrevia()}>Ver vista previa</button>
              {previa && (previa.length === 0 ? <p className="text-xs text-[var(--muted)]">Programación no tiene tarifas para este cliente.</p> : (
                <>
                  <div className="overflow-x-auto"><table className="min-w-full text-left text-xs">
                    <thead><tr className="border-b border-[var(--border)] text-[11px] uppercase text-[var(--muted)]"><th className="px-2 py-1.5" /><th className="px-2 py-1.5">Ruta</th><th className="px-2 py-1.5">Monto</th><th className="px-2 py-1.5">Vigencia</th><th className="px-2 py-1.5">Tamaño a adoptar</th><th className="px-2 py-1.5">Estado</th></tr></thead>
                    <tbody>{previa.map((it) => (
                      <tr key={it.origenId} className="border-b border-[var(--border)] last:border-0">
                        <td className="px-2 py-1.5"><input type="checkbox" aria-label={`Adoptar ${it.rutaCodigo}`} disabled={it.estado !== "ADOPTABLE"} checked={marcadas.has(it.origenId)} onChange={() => setMarcadas((m) => { const n = new Map(m); if (n.has(it.origenId)) n.delete(it.origenId); else n.set(it.origenId, ""); return n; })} /></td>
                        <td className="px-2 py-1.5">{it.rutaCodigo}</td><td className="whitespace-nowrap px-2 py-1.5">{it.moneda} {it.monto}</td><td className="whitespace-nowrap px-2 py-1.5">{fechaVisible(it.desde)} – {it.hasta ? fechaVisible(it.hasta) : "sin fin"}</td>
                        <td className="px-2 py-1.5"><input className={`${campo} w-24`} aria-label={`Tamaño de ${it.rutaCodigo}`} disabled={!marcadas.has(it.origenId)} value={marcadas.get(it.origenId) ?? ""} placeholder="Cualquiera" onChange={(e) => setMarcadas((m) => new Map(m).set(it.origenId, e.target.value.toUpperCase()))} /></td>
                        <td className="px-2 py-1.5">{ESTADO_ORIGEN[it.estado] ?? it.estado}</td>
                      </tr>))}</tbody>
                  </table></div>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="min-w-64 flex-1 text-xs text-[var(--muted)]">Motivo de la adopción (obligatorio)<input className={`${campo} mt-1`} maxLength={300} value={mAdopcion} onChange={(e) => setMAdopcion(e.target.value)} /></label>
                    <button type="button" disabled={ocupado || marcadas.size === 0 || mAdopcion.trim().length < 5} className={boton}
                      onClick={async () => { const items = previa.filter((i) => marcadas.has(i.origenId)).map((i) => ({ origenId: i.origenId, tamano: marcadas.get(i.origenId) ?? "", huella: i.huella })); if (await enviar("/tarifas/adopcion", { clienteId: cliente.id, items, motivo: mAdopcion }, `${items.length} tarifa(s) adoptada(s) desde Programación.`)) { setMAdopcion(""); await cargarPrevia(true); } }}>Adoptar {marcadas.size || ""} seleccionada{marcadas.size === 1 ? "" : "s"}</button>
                  </div>
                </>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
