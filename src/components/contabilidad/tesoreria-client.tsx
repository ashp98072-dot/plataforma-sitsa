"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CompraContadoPanel } from "./compra-contado-panel";
import { libroUnicoActivo } from "@/lib/contabilidad/seleccion-libro";
import { PanelCheques, PanelDesembolsos } from "./tesoreria-pagos";
import { PanelConciliacion } from "./tesoreria-conciliacion";
import { PanelReportesCheques } from "./tesoreria-reportes-cheques";
import { PanelLibroComprobantes } from "./tesoreria-libro-comprobantes";
import { PanelTransitos } from "./tesoreria-transitos";
import { PanelMovimientos } from "./tesoreria-movimientos";
import { PanelDisponibilidad } from "./tesoreria-disponibilidad";
import { PanelFormatosCheque } from "./tesoreria-formatos-cheque";
import { PanelChequesRecibidos } from "./tesoreria-cheques-recibidos";
import { PanelVouchers } from "./tesoreria-vouchers";
import { PanelPosfechados } from "./tesoreria-posfechados";
import { PanelTransferencias } from "./tesoreria-transferencias";
import { PanelChequesObligaciones } from "./tesoreria-cheques-obligaciones";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, leer, nuevaClave, type Entidad } from "./tesoreria-comun";

type Cuenta = { id: number; cuentaContableId: number; banco: string; alias: string; referencia: string | null; moneda: string; activa: boolean };
type Chequera = { id: number; cuentaBancariaId: number; serie: string; numeroInicial: number; numeroFinal: number; siguienteNumero: number; disponibles: number; estado: string; version: number };
type Numero = { id: number; numero: number; estado: string; referencia: string | null; motivo: string | null };
type Evento = { id: number; objeto: string; objetoId: number; accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; motivo: string | null; creadoEn: string };
type Politica = { configurada: boolean; numeracionCheque: string | null; voucherPrefijo: string | null; contabilizacion?: string | null; segregacionModo: string; segundaFirmaDesde: string | null; vigenciaChequeDias: number | null; provisional: boolean };
import { PestanasAgrupadas, type GrupoPestanas } from "./pestanas-agrupadas";
/** UAT-01 P1-5: las 19 pestañas se presentan por área; ninguna cambia de nombre ni de contenido. */
const GRUPOS_TESORERIA: readonly GrupoPestanas[] = [
  { titulo: "Bancos", tabs: ["Cuentas bancarias", "Chequeras y numeración", "Series y vouchers", "Formatos de cheque", "Movimientos bancarios", "Transferencias", "Tránsitos", "Disponibilidad"] },
  { titulo: "Cheques", tabs: ["Cheques", "Cheques recibidos", "Cheques posfechados", "Cheques y obligaciones", "Reportes de cheques"] },
  { titulo: "Pagos y conciliación", tabs: ["Desembolsos", "Compra al contado", "Conciliación", "Libro y comprobantes"] },
  { titulo: "Control", tabs: ["Política", "Historial"] },
];
const TABS = ["Cuentas bancarias", "Chequeras y numeración", "Desembolsos", "Cheques", "Conciliación", "Reportes de cheques", "Libro y comprobantes", "Tránsitos", "Transferencias", "Movimientos bancarios", "Disponibilidad", "Cheques y obligaciones", "Cheques recibidos", "Series y vouchers", "Cheques posfechados", "Formatos de cheque", "Política", "Historial", "Compra al contado"] as const;

export function TesoreriaClient({ slug }: { slug: string }) {
  const [entidades, setEntidades] = useState<Entidad[] | null>(null), [entidad, setEntidad] = useState(""), [error, setError] = useState("");
  const [tab, setTab] = useState<string>(TABS[0]);
  const raiz = `/api/empresas/${encodeURIComponent(slug)}/contabilidad`;
  useEffect(() => {
    const ac = new AbortController();
    fetch(`${raiz}/bancos`, { cache: "no-store", signal: ac.signal }).then(leer).then(d => { if (!ac.signal.aborted) { setEntidades(d.entidades); setEntidad(libroUnicoActivo(d.entidades)); } })
      .catch(e => { if (!ac.signal.aborted) setError(e.message); });
    return () => ac.abort();
  }, [raiz]);
  const base = `${raiz}/tesoreria`;
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Tesorería</h1>
    <p>Cuentas bancarias, chequeras y control de numeración. <strong>Laboratorio:</strong> la política de numeración es provisional y no sustituye las reglas que apruebe Contabilidad.</p>
    <a className="underline print:hidden" href={`/e/${encodeURIComponent(slug)}/contabilidad`}>Volver a Contabilidad</a>
    {error ? <p role="alert">{error}</p> : entidades === null ? <p role="status">Cargando entidades…</p> : !entidades.length ? <p>No hay entidades disponibles.</p> : <>
      <label>Entidad contable <select aria-label="Entidad contable" value={entidad} onChange={e => setEntidad(e.target.value)} className={CLASE_CAMPO}>
        <option value="">Seleccionar entidad</option>
        {entidades.map(e => <option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}
      </select></label>
      {entidad && <Panel key={`${base}:${entidad}`} base={base} entidad={entidad} raiz={raiz} tab={tab} setTab={setTab} />}
    </>}
  </div>;
}

function Panel({ base, entidad, raiz, tab, setTab }: { base: string; entidad: string; raiz: string; tab: string; setTab: (t: string) => void }) {
  const [cuentas, setCuentas] = useState<Cuenta[] | null>(null), [error, setError] = useState("");
  const q = `?entidad=${entidad}`;
  const cargar = useCallback(() => fetch(`${base}/cuentas${q}`, { cache: "no-store" }).then(leer).then(d => setCuentas(d.cuentas)).catch(e => { setCuentas([]); setError(e.message); }), [base, q]);   // sin permiso de cuentas: las demás pestañas (p. ej. autorizar) siguen disponibles
  useEffect(() => { cargar(); }, [cargar]);
  const tabs = [...TABS];
  return <div className="space-y-4">
    <PestanasAgrupadas etiqueta="Secciones de Tesorería" tabs={tabs} grupos={GRUPOS_TESORERIA} activa={tab} onSelect={setTab} />
    {error && (tab === TABS[0] || tab === TABS[1]) && <p role="alert">{error}</p>}
    {cuentas === null ? (error ? null : <p role="status">Cargando…</p>) : <>
      {tab === TABS[0] && <PanelCuentas base={base} q={q} raiz={raiz} entidad={entidad} cuentas={cuentas} recargar={cargar} />}
      {tab === TABS[1] && <PanelChequeras base={base} q={q} cuentas={cuentas} />}
      {tab === "Desembolsos" && <PanelDesembolsos base={base} q={q} cuentas={cuentas} />}
      {tab === "Cheques" && <PanelCheques base={base} q={q} />}
      {tab === "Conciliación" && <PanelConciliacion base={base} q={q} cuentas={cuentas} />}
      {tab === "Reportes de cheques" && <PanelReportesCheques base={base} q={q} cuentas={cuentas} />}
      {tab === "Libro y comprobantes" && <PanelLibroComprobantes base={base} q={q} cuentas={cuentas} />}
      {tab === "Cheques y obligaciones" && <PanelChequesObligaciones base={base} q={q} />}
      {tab === "Movimientos bancarios" && <PanelMovimientos base={base} q={q} cuentas={cuentas} />}
      {tab === "Disponibilidad" && <PanelDisponibilidad base={base} q={q} />}
      {tab === "Compra al contado" && <CompraContadoPanel ctx={{ slug: raiz.split("/")[3] ? decodeURIComponent(raiz.split("/")[3]) : "", entidad, raiz, q: `entidad=${entidad}` }} />}
      {tab === "Transferencias" && <PanelTransferencias base={base} q={q} cuentas={cuentas} />}
      {tab === "Tránsitos" && <PanelTransitos base={base} q={q} cuentas={cuentas} />}
      {tab === "Cheques recibidos" && <PanelChequesRecibidos base={base} q={q} cuentas={cuentas} />}
      {tab === "Series y vouchers" && <PanelVouchers base={base} q={q} />}
      {tab === "Cheques posfechados" && <PanelPosfechados base={base} q={q} />}
      {tab === "Formatos de cheque" && <PanelFormatosCheque base={base} q={q} cuentas={cuentas} />}
      {tab === "Política" && <PanelPolitica base={base} q={q} />}
      {tab === "Historial" && <PanelHistorial base={base} q={q} />}
    </>}
  </div>;
}

function PanelCuentas({ base, q, raiz, entidad, cuentas, recargar }: { base: string; q: string; raiz: string; entidad: string; cuentas: Cuenta[]; recargar: () => void }) {
  const [contables, setContables] = useState<{ id: number; codigo: string; nombre: string; activa: number }[]>([]);
  const [f, setF] = useState({ cuentaContableId: "", banco: "", alias: "", moneda: "GTQ", referencia: "" }), [error, setError] = useState(""), [ok, setOk] = useState("");
  useEffect(() => { fetch(`${raiz}/cuentas?entidad=${entidad}`, { cache: "no-store" }).then(leer).then(d => setContables(d.cuentas)).catch(() => setContables([])); }, [raiz, entidad]);
  const usadas = new Set(cuentas.map(c => c.cuentaContableId));
  async function enviar(url: string, method: string, body: unknown, mensaje: string) {
    setError(""); setOk("");
    try { await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(leer); setOk(mensaje); recargar(); }
    catch (e) { setError((e as Error).message); }
  }
  return <div className="space-y-4">
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Cuentas bancarias de la entidad</caption>
      <thead><tr>{["Banco", "Alias", "Moneda", "Referencia", "Estado", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{cuentas.map(c => <tr key={c.id} className="border-t border-[var(--border)] hover:bg-[var(--input)]"><td className="p-2">{c.banco}</td><td className="p-2">{c.alias}</td><td className="p-2">{c.moneda}</td><td className="p-2">{c.referencia ?? "—"}</td>
        <td className="p-2">{c.activa ? "Activa" : "Inactiva"}</td>
        <td className="p-2"><button className={CLASE_BOTON} onClick={() => enviar(`${base}/cuentas/${c.id}${q}`, "PATCH", { activa: !c.activa }, c.activa ? "Cuenta desactivada." : "Cuenta activada.")}>{c.activa ? "Desactivar" : "Activar"} {c.alias}</button></td></tr>)}
        {!cuentas.length && <tr><td className="p-2" colSpan={6}>No hay cuentas bancarias registradas.</td></tr>}</tbody></table></div>
    <form className="grid max-w-2xl gap-2 print:hidden" onSubmit={e => { e.preventDefault(); enviar(`${base}/cuentas${q}`, "POST", { ...f, cuentaContableId: Number(f.cuentaContableId), referencia: f.referencia || null }, "Cuenta bancaria creada.").then(() => setF({ ...f, banco: "", alias: "", referencia: "" })); }}>
      <h2 className="font-semibold">Nueva cuenta bancaria</h2>
      <label>Cuenta contable <select required aria-label="Cuenta contable" className={CLASE_CAMPO} value={f.cuentaContableId} onChange={e => setF({ ...f, cuentaContableId: e.target.value })}><option value="">Seleccionar</option>
        {contables.filter(c => Number(c.activa) === 1 && !usadas.has(c.id)).map(c => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}</select></label>
      <label>Banco <input required aria-label="Banco" className={CLASE_CAMPO} value={f.banco} onChange={e => setF({ ...f, banco: e.target.value })} /></label>
      <label>Alias <input required aria-label="Alias" className={CLASE_CAMPO} value={f.alias} onChange={e => setF({ ...f, alias: e.target.value })} /></label>
      <label>Moneda <input required aria-label="Moneda" maxLength={3} className={CLASE_CAMPO} value={f.moneda} onChange={e => setF({ ...f, moneda: e.target.value.toUpperCase() })} /></label>
      <label>Referencia <input aria-label="Referencia" className={CLASE_CAMPO} value={f.referencia} onChange={e => setF({ ...f, referencia: e.target.value })} /></label>
      <button className={CLASE_BOTON} type="submit">Crear cuenta bancaria</button>
    </form>
    <Aviso error={error} ok={ok} />
  </div>;
}

function PanelChequeras({ base, q, cuentas }: { base: string; q: string; cuentas: Cuenta[] }) {
  const [cuenta, setCuenta] = useState(""), [chequeras, setChequeras] = useState<Chequera[]>([]), [sel, setSel] = useState<number | null>(null);
  const [f, setF] = useState({ serie: "", numeroInicial: "", numeroFinal: "" }), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  const recargar = useCallback(() => { if (cuenta) fetch(`${base}/chequeras${q}&cuenta=${cuenta}`, { cache: "no-store" }).then(leer).then(d => setChequeras(d.chequeras)).catch(e => setError(e.message)); }, [base, q, cuenta]);
  useEffect(() => { recargar(); }, [recargar]);
  async function enviar(url: string, method: string, body: unknown, mensaje: string) {
    if (ocupado) return false;
    setOcupado(true); setError(""); setOk("");
    try { await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(leer); setOk(mensaje); recargar(); return true; }
    catch (e) { setError((e as Error).message); return false; }
    finally { setOcupado(false); }
  }
  return <div className="space-y-4">
    <label>Cuenta bancaria <select aria-label="Cuenta bancaria" className={CLASE_CAMPO} value={cuenta} onChange={e => { setCuenta(e.target.value); setSel(null); }}><option value="">Seleccionar</option>
      {cuentas.filter(c => c.activa).map(c => <option key={c.id} value={c.id}>{c.banco} — {c.alias} ({c.moneda})</option>)}</select></label>
    {cuenta && <>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Chequeras de la cuenta</caption>
        <thead><tr>{["Serie", "Rango", "Siguiente", "Disponibles", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{chequeras.map(c => <tr key={c.id} className="border-t border-[var(--border)] hover:bg-[var(--input)]"><td className="p-2">{c.serie || "—"}</td><td className="p-2">{c.numeroInicial}–{c.numeroFinal}</td>
          <td className="p-2">{c.siguienteNumero}</td><td className="p-2">{c.disponibles}</td><td className="p-2">{c.estado}</td>
          <td className="flex flex-wrap gap-1 p-2"><button className={CLASE_BOTON} onClick={() => setSel(c.id)}>Numeración de {c.serie || "chequera"} {c.numeroInicial}</button>
            {c.estado === "ACTIVA" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`${base}/chequeras/${c.id}/estado${q}`, "POST", { accion: "SUSPENDER", version: c.version, motivo: "Suspensión desde la pantalla" }, "Chequera suspendida.")}>Suspender {c.numeroInicial}</button>}
            {c.estado === "SUSPENDIDA" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`${base}/chequeras/${c.id}/estado${q}`, "POST", { accion: "REACTIVAR", version: c.version }, "Chequera reactivada.")}>Reactivar {c.numeroInicial}</button>}
            {c.estado !== "CERRADA" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`${base}/chequeras/${c.id}/estado${q}`, "POST", { accion: "CERRAR", version: c.version, motivo: "Cierre desde la pantalla" }, "Chequera cerrada.")}>Cerrar {c.numeroInicial}</button>}</td></tr>)}
          {!chequeras.length && <tr><td className="p-2" colSpan={6}>No hay chequeras en esta cuenta.</td></tr>}</tbody></table></div>
      <form className="grid max-w-md gap-2 print:hidden" onSubmit={e => { e.preventDefault(); enviar(`${base}/chequeras${q}`, "POST", { cuentaBancariaId: Number(cuenta), serie: f.serie, numeroInicial: Number(f.numeroInicial), numeroFinal: Number(f.numeroFinal) }, "Chequera creada."); }}>
        <h2 className="font-semibold">Nueva chequera</h2>
        <label>Serie (opcional) <input aria-label="Serie" className={CLASE_CAMPO} value={f.serie} onChange={e => setF({ ...f, serie: e.target.value })} /></label>
        <label>Número inicial <input required inputMode="numeric" aria-label="Número inicial" className={CLASE_CAMPO} value={f.numeroInicial} onChange={e => setF({ ...f, numeroInicial: e.target.value })} /></label>
        <label>Número final <input required inputMode="numeric" aria-label="Número final" className={CLASE_CAMPO} value={f.numeroFinal} onChange={e => setF({ ...f, numeroFinal: e.target.value })} /></label>
        <button disabled={ocupado} className={CLASE_BOTON} type="submit">Crear chequera</button>
      </form>
      {sel !== null && <Numeracion key={sel} base={base} q={q} chequeraId={sel} alCambiar={recargar} />}
    </>}
    <Aviso error={error} ok={ok} />
  </div>;
}

function Numeracion({ base, q, chequeraId, alCambiar }: { base: string; q: string; chequeraId: number; alCambiar: () => void }) {
  const [numeros, setNumeros] = useState<Numero[]>([]), [motivo, setMotivo] = useState(""), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  const url = `${base}/chequeras/${chequeraId}/numeros${q}`;
  const recargar = useCallback(() => fetch(url, { cache: "no-store" }).then(leer).then(d => setNumeros(d.numeros)).catch(e => setError(e.message)), [url]);
  useEffect(() => { recargar(); }, [recargar]);
  async function enviar(u: string, body: unknown, mensaje: string) {
    if (ocupado) return;
    setOcupado(true); setError(""); setOk("");
    try { await fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(leer); setOk(mensaje); setMotivo(""); await recargar(); alCambiar(); }
    catch (e) { setError((e as Error).message); }
    finally { setOcupado(false); }
  }
  return <section className="space-y-2" aria-label="Numeración de la chequera">
    <h2 className="font-semibold">Numeración (política provisional de laboratorio)</h2>
    <div className="flex flex-wrap items-end gap-2">
      <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(url, { accion: "CONSUMIR", claveIdempotencia: nuevaClave("ui") }, "Número consumido.")}>Consumir siguiente número</button>
      <label>Motivo <input aria-label="Motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(url, { accion: "INUTILIZAR", motivo }, "Número inutilizado.")}>Inutilizar siguiente número</button>
    </div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Números de la chequera (más recientes primero)</caption>
      <thead><tr>{["Número", "Estado", "Referencia", "Motivo", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{numeros.map(n => <tr key={n.id} className="border-t border-[var(--border)]"><td className="p-2">{n.numero}</td><td className="p-2">{n.estado}</td><td className="p-2">{n.referencia ?? "—"}</td><td className="p-2">{n.motivo ?? "—"}</td>
        <td className="p-2">{n.estado === "CONSUMIDO" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`${base}/numeros/${n.id}/anular${q}`, { motivo: motivo || "Anulación desde la pantalla" }, "Número anulado.")}>Anular {n.numero}</button>}</td></tr>)}
        {!numeros.length && <tr><td className="p-2" colSpan={5}>Todavía no se ha consumido ningún número.</td></tr>}</tbody></table></div>
    <Aviso error={error} ok={ok} />
  </section>;
}

function PanelPolitica({ base, q }: { base: string; q: string }) {
  const [p, setP] = useState<Politica | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setFRaw] = useState({ numeracionCheque: "", voucherPrefijo: "", contabilizacion: "", segregacionModo: "ESTRICTA", segundaFirmaDesde: "", vigenciaChequeDias: "" });
  const tocado = useRef(false), aForm = (d: Politica) => setFRaw({ numeracionCheque: d.numeracionCheque ?? "", voucherPrefijo: d.voucherPrefijo ?? "", contabilizacion: d.contabilizacion ?? "", segregacionModo: d.segregacionModo, segundaFirmaDesde: d.segundaFirmaDesde ?? "", vigenciaChequeDias: d.vigenciaChequeDias == null ? "" : String(d.vigenciaChequeDias) });
  const setF = (v: typeof f) => { tocado.current = true; setFRaw(v); };
  // Una lectura (re)iniciada o tardía NUNCA pisa lo que la persona ya editó en el formulario (defecto: el GET inicial repetido restablecía el formulario justo antes de «Guardar» y guardaba una política vacía).
  useEffect(() => { let vigente = true; fetch(`${base}/politica${q}`, { cache: "no-store" }).then(leer).then(d => { if (!vigente) return; setP(d.politica); if (!tocado.current) aForm(d.politica); }).catch(e => { if (vigente) setError(e.message); }); return () => { vigente = false; }; }, [base, q]);
  async function guardar() {
    setError(""); setOk("");
    try {
      const d = await fetch(`${base}/politica${q}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        numeracionCheque: f.numeracionCheque || null, voucherPrefijo: f.voucherPrefijo || null, contabilizacion: f.contabilizacion || null, segregacionModo: f.segregacionModo,
        segundaFirmaDesde: f.segundaFirmaDesde || null, vigenciaChequeDias: f.vigenciaChequeDias ? Number(f.vigenciaChequeDias) : null }) }).then(leer);
      setP(d.politica); tocado.current = false; aForm(d.politica); setOk("Política guardada (provisional).");
    } catch (e) { setError((e as Error).message); }
  }
  return <div className="space-y-2">
    <h2 className="font-semibold">Política de Tesorería de la entidad</h2>
    <p>{p === null ? "Cargando…" : p.configurada ? `Política provisional de laboratorio${p.provisional ? " — pendiente de aprobación de Contabilidad" : ""}.` : "Sin política configurada: la numeración de cheques y la autorización de desembolsos (voucher) están bloqueadas."}</p>
    {p !== null && <><div className="grid max-w-xl gap-2">
      <label>Momento de numeración <select aria-label="Momento de numeración" className={CLASE_CAMPO} value={f.numeracionCheque} onChange={e => setF({ ...f, numeracionCheque: e.target.value })}><option value="">No configurada (bloquea la numeración)</option><option value="AL_EMITIR">Al emitir (provisional de laboratorio)</option></select></label>
      <label>Prefijo de voucher <input aria-label="Prefijo de voucher" maxLength={10} className={CLASE_CAMPO} value={f.voucherPrefijo} onChange={e => setF({ ...f, voucherPrefijo: e.target.value.toUpperCase() })} placeholder="Vacío = bloquea la autorización" /></label>
      <label>Contabilización automática <select aria-label="Contabilización automática" className={CLASE_CAMPO} value={f.contabilizacion} onChange={e => setF({ ...f, contabilizacion: e.target.value })}><option value="">No contabiliza</option><option value="LABORATORIO">Laboratorio (reglas sintéticas)</option><option value="PRODUCCION">Producción (solo reglas aprobadas)</option></select></label>
      <label>Segregación de funciones <select aria-label="Segregación de funciones" className={CLASE_CAMPO} value={f.segregacionModo} onChange={e => setF({ ...f, segregacionModo: e.target.value })}><option value="ESTRICTA">Estricta (quien prepara no autoriza)</option><option value="CONFIGURADA">Configurada (permite al preparador autorizar)</option></select></label>
      <label>Segunda firma desde (monto) <input aria-label="Segunda firma desde" inputMode="decimal" className={CLASE_CAMPO} value={f.segundaFirmaDesde} onChange={e => setF({ ...f, segundaFirmaDesde: e.target.value })} placeholder="Vacío = una sola firma" /></label>
      <label>Vigencia del cheque (días) <input aria-label="Vigencia del cheque" inputMode="numeric" className={CLASE_CAMPO} value={f.vigenciaChequeDias} onChange={e => setF({ ...f, vigenciaChequeDias: e.target.value })} placeholder="Vacío = sin vencimiento" /></label>
    </div>
    <div><button className={CLASE_BOTON} onClick={guardar}>Guardar política</button></div></>}
    <Aviso error={error} ok={ok} />
  </div>;
}

function PanelHistorial({ base, q }: { base: string; q: string }) {
  const [ev, setEv] = useState<Evento[] | null>(null), [error, setError] = useState(""), [filtro, setFiltro] = useState("");
  useEffect(() => { fetch(`${base}/eventos${q}`, { cache: "no-store" }).then(leer).then(d => setEv(d.eventos)).catch(e => setError(e.message)); }, [base, q]);
  if (error) return <p role="alert">{error}</p>;
  if (ev === null) return <p role="status">Cargando historial…</p>;
  const t = filtro.trim().toLowerCase(), visibles = t ? ev.filter(e => [e.objeto, e.accion, e.anterior, e.nuevo, e.motivo, String(e.usuarioId), `#${e.objetoId}`].some(x => (x ?? "").toLowerCase().includes(t))) : ev;
  return <div className="space-y-2"><label className="block print:hidden">Filtrar historial <input aria-label="Filtrar historial" className={CLASE_CAMPO} value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Objeto, acción, usuario o motivo" /></label>
  <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de Tesorería (solo lectura){t ? ` — ${visibles.length} de ${ev.length}` : ""}</caption>
    <thead><tr>{["Fecha", "Objeto", "Acción", "Estado", "Usuario", "Motivo"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
    <tbody>{visibles.map(e => <tr key={e.id} className="border-t border-[var(--border)] hover:bg-[var(--input)]"><td className="p-2">{e.creadoEn}</td><td className="p-2">{e.objeto} #{e.objetoId}</td><td className="p-2">{e.accion}</td>
      <td className="p-2">{e.anterior ?? "—"} → {e.nuevo ?? "—"}</td><td className="p-2">{e.usuarioId}</td><td className="p-2">{e.motivo ?? "—"}</td></tr>)}
      {!ev.length ? <tr><td className="p-2" colSpan={6}>Sin movimientos.</td></tr> : !visibles.length && <tr><td className="p-2" colSpan={6}>Ningún movimiento coincide con el filtro.</td></tr>}</tbody></table></div></div>;
}
