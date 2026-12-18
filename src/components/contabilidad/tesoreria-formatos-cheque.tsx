"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Cuenta = { id: number; banco: string; alias: string; moneda: string };
type Formato = { id: number; cuentaBancariaId: number; nombre: string; version: number; estado: string; huella: string; muestraRef: string; muestraTipo: string | null; muestraHuella: string | null; esSintetico: boolean; creadoPor: number; aprobadoPor: number | null; motivoRetiro: string | null };
type Verif = { disenoIntegro: boolean; muestraIntegra: boolean; huellaGuardada: string };
const LAYOUT_BASE = { ancho: 612, alto: 252, campos: [
  { campo: "numero", x: 500, y: 20, tam: 10, alinear: "derecha", ancho: 90 }, { campo: "fecha", x: 420, y: 50, tam: 10, alinear: "izquierda", ancho: 170 },
  { campo: "beneficiario", x: 60, y: 90, tam: 11, alinear: "izquierda", ancho: 380 }, { campo: "monto", x: 450, y: 90, tam: 11, alinear: "derecha", ancho: 140 },
  { campo: "monto_letras", x: 60, y: 120, tam: 9, alinear: "izquierda", ancho: 500 }, { campo: "concepto", x: 60, y: 160, tam: 8, alinear: "izquierda", ancho: 400 }] };
const MAX_MUESTRA = 200 * 1024;

/** MIL-CONSOL-06 A — H12: formatos de impresión de cheques por cuenta (LABORATORIO, SINTÉTICOS). No se aprueban diseños definitivos de bancos reales. */
export function PanelFormatosCheque({ base, q, cuentas }: { base: string; q: string; cuentas: Cuenta[] }) {
  const [filas, setFilas] = useState<Formato[]>([]), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false), [motivo, setMotivo] = useState(""), [muestraNombre, setMuestraNombre] = useState("");
  const [hist, setHist] = useState<{ titulo: string; eventos: { formatoId: number; accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; motivo: string | null; en: string }[] } | null>(null);
  const [verif, setVerif] = useState<Record<number, Verif>>({});
  const [f, setF] = useState({ cuentaBancariaId: "", nombre: "", muestraRef: "", layout: JSON.stringify(LAYOUT_BASE, null, 1), muestraBase64: "", muestraTipo: "", sintetico: false });
  const url = `${base}/formatos-cheque${q}`, sep = q.includes("?") ? "&" : "?";
  const cargar = useCallback(() => fetch(url, { cache: "no-store" }).then(leer).then(d => { setFilas(d.formatos); setError(""); }).catch(e => setError(e.message)), [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const enviar = async (ruta: string, cuerpo: unknown, msg: string) => {
    setOcupado(true); setError(""); setOk("");
    try { await fetch(`${base}/formatos-cheque${ruta}${q}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo ?? {}) }).then(leer); setOk(msg); await cargar(); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const verificar = (id: number) => fetch(`${base}/formatos-cheque/verificar/${id}${q}`, { cache: "no-store" }).then(leer).then(d => { setVerif(v => ({ ...v, [id]: d.verificacion })); setOk(`Verificación del formato ${id}: ${d.verificacion.disenoIntegro && d.verificacion.muestraIntegra ? "huellas íntegras" : "HUELLA NO COINCIDE"}.`); setError(""); }).catch(e => setError(e.message));
  const historial = (x: Formato) => fetch(`${base}/formatos-cheque/historial${q}${sep}cuenta=${x.cuentaBancariaId}&nombre=${encodeURIComponent(x.nombre)}`, { cache: "no-store" }).then(leer).then(d => setHist({ titulo: `${x.nombre} (cuenta ${x.cuentaBancariaId})`, eventos: d.eventos })).catch(e => setError(e.message));
  const cargarMuestra = (file: File | undefined) => {
    if (!file) { setF(v => ({ ...v, muestraBase64: "", muestraTipo: "" })); setMuestraNombre(""); return; }
    if (file.size > MAX_MUESTRA) { setError("La muestra supera 200 KB."); return; }
    const lector = new FileReader();
    lector.onload = () => { const r = String(lector.result), i = r.indexOf(","); setF(v => ({ ...v, muestraBase64: r.slice(i + 1), muestraTipo: file.type })); setMuestraNombre(file.name); };
    lector.readAsDataURL(file);
  };
  const nom = (id: number) => { const c = cuentas.find(x => x.id === id); return c ? `${c.banco} · ${c.alias}` : `#${id}`; };
  const crear = () => {
    let layout: unknown; try { layout = JSON.parse(f.layout); } catch { setError("El diseño no es JSON válido."); return; }
    if (!f.sintetico) { setError("Declara que la muestra es sintética: no se registran diseños definitivos de bancos reales."); return; }
    void enviar("", { cuentaBancariaId: Number(f.cuentaBancariaId), nombre: f.nombre, muestraRef: f.muestraRef, layout, ...(f.muestraBase64 ? { muestraBase64: f.muestraBase64, muestraTipo: f.muestraTipo } : {}) }, "Formato registrado en BORRADOR.");
  };
  const motivoCorto = motivo.trim().length < 10;
  return <div className="space-y-4">
    <p>Formatos de impresión de cheques por cuenta bancaria. <strong>Laboratorio: solo formatos SINTÉTICOS.</strong> Un formato nace en BORRADOR, lo aprueba <strong>otra persona</strong>, solo uno puede estar vigente por cuenta y su huella se verifica al imprimir. Sin formato aprobado se imprime el formato sintético con su leyenda.</p>
    <Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Motivo del retiro <input aria-label="Motivo del retiro del formato" className={CLASE_CAMPO} value={motivo} placeholder="mín. 10 caracteres" onChange={e => setMotivo(e.target.value)} /></label></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Formatos de cheque</caption><thead><tr>{["Id", "Cuenta", "Nombre", "Versión", "Estado", "Muestra", "Huella", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{nom(x.cuentaBancariaId)}</td><td className="p-2">{x.nombre}</td><td className="p-2">{x.version}</td><td className="p-2">{x.estado}{x.esSintetico ? " (sintético)" : ""}</td><td className="p-2">{x.muestraRef}{x.muestraTipo ? ` · ${x.muestraTipo}` : ""}</td><td className="p-2">{x.huella.slice(0, 12)}{verif[x.id] ? (verif[x.id].disenoIntegro && verif[x.id].muestraIntegra ? " ✓" : " ✗") : ""}</td>
        <td className="p-2"><div className="flex flex-wrap gap-1">
          {x.estado === "BORRADOR" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`/aprobar/${x.id}`, {}, "Formato aprobado.")}>Aprobar formato {x.id}</button>}
          {x.estado !== "RETIRADO" && <button disabled={ocupado || motivoCorto} className={CLASE_BOTON} onClick={() => enviar(`/retirar/${x.id}`, { motivo }, "Formato retirado.")}>Retirar formato {x.id}</button>}
          <button className={CLASE_BOTON} onClick={() => verificar(x.id)}>Verificar huella {x.id}</button>
          <a className={CLASE_BOTON} target="_blank" rel="noreferrer" href={`${base}/formatos-cheque/vista-previa/${x.id}${q}`}>Vista previa {x.id}</a>
          <button className={CLASE_BOTON} onClick={() => historial(x)}>Historial {x.id}</button></div></td></tr>)}
        {!filas.length && <tr><td className="p-2" colSpan={8}>No hay formatos registrados.</td></tr>}</tbody></table></div>
    {hist && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de versiones: {hist.titulo}</caption><thead><tr>{["Formato", "Acción", "De", "A", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{hist.eventos.map((e, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{e.formatoId}</td><td className="p-2">{e.accion}</td><td className="p-2">{e.anterior ?? "—"}</td><td className="p-2">{e.nuevo ?? "—"}</td><td className="p-2">u{e.usuarioId}</td><td className="p-2">{e.motivo ?? ""}</td><td className="p-2">{e.en}</td></tr>)}</tbody></table></div>}
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={e => { e.preventDefault(); crear(); }}>
      <h2 className="font-semibold">Registrar formato sintético</h2>
      <label>Cuenta bancaria del formato <select aria-label="Cuenta bancaria del formato" className={CLASE_CAMPO} required value={f.cuentaBancariaId} onChange={e => setF({ ...f, cuentaBancariaId: e.target.value })}><option value="">Selecciona</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.banco} · {c.alias}</option>)}</select></label>
      <label>Nombre del formato <input aria-label="Nombre del formato" className={CLASE_CAMPO} required value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} /></label>
      <label>Referencia de la muestra <input aria-label="Referencia de la muestra" className={CLASE_CAMPO} required value={f.muestraRef} placeholder="p. ej. MUESTRA SINTÉTICA lote 1" onChange={e => setF({ ...f, muestraRef: e.target.value })} /></label>
      <label>Archivo de muestra (PNG, JPEG o PDF, máx. 200 KB) <input aria-label="Archivo de muestra" type="file" accept="image/png,image/jpeg,application/pdf" onChange={e => cargarMuestra(e.target.files?.[0])} /></label>{muestraNombre && <p role="note">Muestra cargada: {muestraNombre}</p>}
      <label>Diseño (JSON de coordenadas) <textarea aria-label="Diseño del formato" className={CLASE_CAMPO} rows={8} value={f.layout} onChange={e => setF({ ...f, layout: e.target.value })} /></label>
      <label className="flex items-center gap-2"><input aria-label="La muestra es sintética" type="checkbox" checked={f.sintetico} onChange={e => setF({ ...f, sintetico: e.target.checked })} /> Declaro que la muestra y el diseño son SINTÉTICOS (no un cheque real de un banco)</label>
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Registrar formato</button>
    </form>
  </div>;
}
