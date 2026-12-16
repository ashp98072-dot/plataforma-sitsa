"use client";
import { useCallback, useEffect, useState } from "react";
import { CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Notas", "Nueva nota", "Efectos para cartera"] as const;
type Nota = { id: number; facturaId: number; tipo: string; monto: string; motivo: string; estado: string; referenciaEmisor: string | null; autorizacion: string | null; serie: string | null; numero: string | null; ultimoMensaje: string | null; anulacionIncierta: boolean; motivoAnulacion: string | null; creadoEn: string };
type Hist = { id: number; accion: string; estadoAntes: string | null; estadoDespues: string; detalle: string | null; creadoEn: string };
type Efecto = { id: number; notaId: number; facturaId: number; efecto: string; monto: string; estado: string; referenciaCxc: string | null };
type Saldo = { montoFactura: string; creditosVigentes: string; debitosCertificados: string; acreditable: string };
const ESTADOS = ["", "BORRADOR", "SOLICITADA", "CERTIFICADA", "RECHAZADA", "INCIERTA", "ANULADA"];
const clave = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Notas de crédito y débito NEUTRALES (MIL-ACEL-19 P4): creación, consulta, estados, historial, documentos sintéticos, conciliación de respuestas inciertas y anulación. Laboratorio: sin certificación real ni política fiscal definitiva. */
export function NotasFiscalesPantalla({ slug }: { slug: string }) {
  const [abrir, setAbrir] = useState<number | null>(null);
  return <LabShell slug={slug} titulo="Notas de crédito y débito (neutrales)" tabs={TABS} descripcion="Vinculadas a una factura emitida y certificada. Laboratorio: el certificador es un puerto simulado; no se certifica nada real y las políticas fiscales pendientes (IVA, tope de notas de débito, notas sobre facturas anuladas, multimoneda) no están adoptadas.">
    {(ctx, tab, irA) => tab === TABS[0] ? <Lista ctx={ctx} abrir={abrir} /> : tab === TABS[1] ? <Nueva ctx={ctx} listo={id => { setAbrir(id); irA(TABS[0]); }} /> : <Efectos ctx={ctx} />}
  </LabShell>;
}

function Nueva({ ctx, listo }: { ctx: ContextoLab; listo: (id: number) => void }) {
  const base = `${ctx.raiz}/notas-fiscales`, [facturaId, setFactura] = useState(""), [tipo, setTipo] = useState("NOTA_CREDITO"), [monto, setMonto] = useState(""), [motivo, setMotivo] = useState("");
  const [saldo, setSaldo] = useState<Saldo | null>(null), [error, setError] = useState(""), [ocupado, setOcupado] = useState(false), [k] = useState(clave);
  const ver = async () => { setError(""); setSaldo(null); try { setSaldo((await api(`${base}/saldo/${encodeURIComponent(facturaId)}?${ctx.q}`)).saldo); } catch (e) { setError((e as Error).message); } };
  const crear = async () => { setError(""); setOcupado(true); try { const r = await api(`${base}/notas?${ctx.q}`, { method: "POST", body: { facturaId: Number(facturaId), tipo, monto, motivo, claveIdempotencia: k } }); listo(r.nota.id); } catch (e) { setError((e as Error).message); } finally { setOcupado(false); } };
  return <section className="space-y-3" aria-label="Nueva nota">
    <div className="flex flex-wrap items-end gap-3">
      <label>Factura (id) <input aria-label="Id de la factura" className={`${CLASE_CAMPO} ${CLASE_NUM}`} inputMode="numeric" value={facturaId} onChange={e => setFactura(e.target.value)} /></label>
      <button className={CLASE_BOTON} disabled={!/^[1-9]\d*$/.test(facturaId)} onClick={ver}>Ver saldo acreditable</button>
    </div>
    {saldo && <p role="status">Factura Q{saldo.montoFactura} · créditos vigentes Q{saldo.creditosVigentes} · débitos certificados Q{saldo.debitosCertificados} · <strong>acreditable Q{saldo.acreditable}</strong></p>}
    <div className="flex flex-wrap items-end gap-3">
      <label>Tipo <select aria-label="Tipo de nota" className={CLASE_CAMPO} value={tipo} onChange={e => setTipo(e.target.value)}><option value="NOTA_CREDITO">Nota de crédito</option><option value="NOTA_DEBITO">Nota de débito</option></select></label>
      <label>Monto <input aria-label="Monto de la nota" className={`${CLASE_CAMPO} ${CLASE_NUM}`} inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} /></label>
      <label>Motivo <input aria-label="Motivo de la nota" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <button className={CLASE_BOTON} disabled={ocupado || !facturaId || !monto || motivo.trim().length < 5} onClick={crear}>Crear nota (borrador)</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function Lista({ ctx, abrir }: { ctx: ContextoLab; abrir: number | null }) {
  const base = `${ctx.raiz}/notas-fiscales`, [estado, setEstado] = useState(""), [tipo, setTipo] = useState(""), [fac, setFac] = useState(""), [notas, setNotas] = useState<Nota[] | null>(null);
  const [sel, setSel] = useState<number | null>(abrir), [det, setDet] = useState<{ nota: Nota; historial: Hist[] } | null>(null), [motivo, setMotivo] = useState(""), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  const cargar = useCallback(async () => {
    setError("");
    const p = new URLSearchParams(ctx.q); if (estado) p.set("estado", estado); if (tipo) p.set("tipo", tipo); if (/^[1-9]\d*$/.test(fac)) p.set("facturaId", fac);
    try { setNotas((await api(`${base}/notas?${p}`)).notas); } catch (e) { setError((e as Error).message); }
  }, [base, ctx.q, estado, tipo, fac]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const detalle = useCallback(async (id: number) => { setSel(id); setDet(null); try { setDet(await api(`${base}/notas/${id}?${ctx.q}`)); } catch (e) { setError((e as Error).message); } }, [base, ctx.q]);
  useEffect(() => { if (sel != null) Promise.resolve().then(() => detalle(sel)); }, [sel, detalle]);
  const accion = async (id: number, a: "certificar" | "reconciliar" | "anular") => {
    setError(""); setOk(""); setOcupado(true);
    try { const r = await api(`${base}/notas/${id}/${a}?${ctx.q}`, { method: "POST", body: a === "anular" ? { motivo } : {} }); setOk(`Nota ${id}: ${r.nota.estado}${r.nota.anulacionIncierta ? " (anulación incierta: reconcilie)" : ""}`); await cargar(); await detalle(id); } catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  return <section className="space-y-3" aria-label="Notas">
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <label>Estado <select aria-label="Filtrar por estado" className={CLASE_CAMPO} value={estado} onChange={e => setEstado(e.target.value)}>{ESTADOS.map(x => <option key={x} value={x}>{x || "Todos"}</option>)}</select></label>
      <label>Tipo <select aria-label="Filtrar por tipo" className={CLASE_CAMPO} value={tipo} onChange={e => setTipo(e.target.value)}><option value="">Todos</option><option value="NOTA_CREDITO">Nota de crédito</option><option value="NOTA_DEBITO">Nota de débito</option></select></label>
      <label>Factura <input aria-label="Filtrar por factura" className={`${CLASE_CAMPO} ${CLASE_NUM}`} value={fac} onChange={e => setFac(e.target.value)} /></label>
    </div>
    {error && <p role="alert">{error}</p>}{ok && <p role="status">{ok}</p>}
    {notas === null ? <p role="status">Cargando…</p> : !notas.length ? <p>No hay notas con esos filtros.</p> :
      <table className={CLASE_TABLA} aria-label="Notas fiscales"><thead><tr>{["Nota", "Tipo", "Factura", "Monto", "Estado", "Documento", ""].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{notas.map(n => <tr key={n.id}><td>{n.id}</td><td>{n.tipo === "NOTA_CREDITO" ? "Crédito" : "Débito"}</td><td>{n.facturaId}</td><td className={CLASE_NUM}>{n.monto}</td><td>{n.estado}{n.anulacionIncierta ? " · anulación incierta" : ""}</td><td>{n.serie ? `${n.serie}-${n.numero}` : "—"}</td><td><button className={CLASE_BOTON} aria-label={`Abrir nota ${n.id}`} onClick={() => setSel(n.id)}>Abrir</button></td></tr>)}</tbody></table>}
    {sel != null && det && <div className="space-y-3 border p-3" aria-label={`Detalle de la nota ${det.nota.id}`}>
      <h2 className="text-lg font-semibold">Nota {det.nota.id} — {det.nota.estado}</h2>
      <p>{det.nota.motivo} · Q{det.nota.monto} · factura {det.nota.facturaId}{det.nota.autorizacion ? ` · autorización ${det.nota.autorizacion}` : ""}{det.nota.ultimoMensaje ? ` · ${det.nota.ultimoMensaje}` : ""}</p>
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        {det.nota.estado === "BORRADOR" && <button className={CLASE_BOTON} disabled={ocupado} onClick={() => accion(det.nota.id, "certificar")}>Certificar (simulado)</button>}
        {(det.nota.estado === "SOLICITADA" || det.nota.estado === "INCIERTA" || det.nota.anulacionIncierta) && <button className={CLASE_BOTON} disabled={ocupado} onClick={() => accion(det.nota.id, "reconciliar")}>Reconciliar con el certificador</button>}
        {det.nota.estado === "CERTIFICADA" && !det.nota.anulacionIncierta && <><label>Motivo de anulación <input aria-label="Motivo de anulación" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label><button className={CLASE_BOTON} disabled={ocupado || motivo.trim().length < 5} onClick={() => accion(det.nota.id, "anular")}>Anular nota</button></>}
        {(det.nota.estado === "CERTIFICADA" || det.nota.estado === "ANULADA") && <><a className="underline" href={`${base}/notas/${det.nota.id}/xml?${ctx.q}`}>Descargar XML (sintético)</a><a className="underline" href={`${base}/notas/${det.nota.id}/pdf?${ctx.q}`}>Descargar PDF (sintético)</a></>}
      </div>
      <table className={CLASE_TABLA} aria-label="Historial de la nota"><thead><tr>{["Fecha", "Acción", "Antes", "Después", "Detalle"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{det.historial.map(h => <tr key={h.id}><td>{h.creadoEn}</td><td>{h.accion}</td><td>{h.estadoAntes ?? "—"}</td><td>{h.estadoDespues}</td><td>{h.detalle ?? ""}</td></tr>)}</tbody></table>
    </div>}
  </section>;
}

function Efectos({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/notas-fiscales`, [estado, setEstado] = useState("PENDIENTE"), [lista, setLista] = useState<Efecto[] | null>(null), [error, setError] = useState("");
  useEffect(() => { Promise.resolve().then(() => api(`${base}/efectos?${ctx.q}&estado=${estado}`).then(d => setLista(d.efectos)).catch(e => setError(e.message))); }, [base, ctx.q, estado]);
  return <section className="space-y-3" aria-label="Efectos para cartera">
    <p>La cartera (CxC) pertenece a otro escritor: aquí solo se muestra la bandeja de efectos que Facturación publica; no se escriben saldos.</p>
    <label>Estado <select aria-label="Estado del efecto" className={CLASE_CAMPO} value={estado} onChange={e => { setLista(null); setEstado(e.target.value); }}>{["PENDIENTE", "APLICADO", "CANCELADO"].map(x => <option key={x}>{x}</option>)}</select></label>
    {error && <p role="alert">{error}</p>}
    {lista === null ? <p role="status">Cargando…</p> : !lista.length ? <p>No hay efectos {estado.toLowerCase()}s.</p> :
      <table className={CLASE_TABLA} aria-label="Efectos"><thead><tr>{["Efecto", "Nota", "Factura", "Monto", "Estado", "Referencia de cartera"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{lista.map(e => <tr key={e.id}><td>{e.efecto}</td><td>{e.notaId}</td><td>{e.facturaId}</td><td className={CLASE_NUM}>{e.monto}</td><td>{e.estado}</td><td>{e.referenciaCxc ?? "—"}</td></tr>)}</tbody></table>}
  </section>;
}
