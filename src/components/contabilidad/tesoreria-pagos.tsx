"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, fmtMonto, leer, nuevaClave } from "./tesoreria-comun";

export type CuentaBanc = { id: number; banco: string; alias: string; moneda: string; activa: boolean };
type Desembolso = { id: number; cuentaBancariaId: number; instrumento: "CHEQUE" | "TRANSFERENCIA"; numeroVoucher: string | null; moneda: string; monto: string; fechaDocumento: string; beneficiarioNombre: string; concepto: string; estado: string; referenciaPago: string | null; version: number; firmas: number; firmasRequeridas: number | null };
type Cheque = { id: number; desembolsoId: number; serie: string; numero: number; estado: string; fechaCheque: string; fechaVence: string | null; impresiones: number; recibidoPorNombre: string | null; version: number; voucher: string | null; beneficiario: string; moneda: string; monto: string };
type Chequera = { id: number; serie: string; numeroInicial: number; numeroFinal: number; disponibles: number; estado: string };

const post = (url: string, body: unknown, method = "POST") => fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function useAccion() {
  const [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  async function ejecutar(fn: () => Promise<unknown>, mensaje: string) {
    if (ocupado) return false;
    setOcupado(true); setError(""); setOk("");
    try { await fn(); setOk(mensaje); return true; } catch (e) { setError((e as Error).message); return false; } finally { setOcupado(false); }
  }
  return { error, ok, ocupado, ejecutar, setError };
}

export function PanelDesembolsos({ base, q, cuentas }: { base: string; q: string; cuentas: CuentaBanc[] }) {
  const [lista, setLista] = useState<Desembolso[] | null>(null), [chequeras, setChequeras] = useState<Record<number, Chequera[]>>({});
  const [f, setF] = useState({ cuentaBancariaId: "", instrumento: "TRANSFERENCIA", monto: "", fechaDocumento: "", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: "", beneficiarioNombre: "", concepto: "" });
  const [proveedores, setProveedores] = useState<{ id: number; nombre: string }[]>([]), [buscaProv, setBuscaProv] = useState("");
  useEffect(() => { if (f.beneficiarioTipo !== "PROVEEDOR") return; const ac = new AbortController(); fetch(`${base}/proveedores${q}&q=${encodeURIComponent(buscaProv)}`, { cache: "no-store", signal: ac.signal }).then(leer).then(d => setProveedores(d.proveedores)).catch(() => undefined); return () => ac.abort(); }, [base, q, f.beneficiarioTipo, buscaProv]);
  const [motivo, setMotivo] = useState(""), [referencia, setReferencia] = useState(""), [chequeraSel, setChequeraSel] = useState<Record<number, string>>({});
  const { error, ok, ocupado, ejecutar } = useAccion();
  const cargar = useCallback(async () => {
    const d = await fetch(`${base}/desembolsos${q}`, { cache: "no-store" }).then(leer).catch(e => { throw e; });
    setLista(d.desembolsos);
    const cs = new Set<number>(d.desembolsos.filter((x: Desembolso) => x.instrumento === "CHEQUE" && x.estado === "AUTORIZADO").map((x: Desembolso) => x.cuentaBancariaId));
    const mapa: Record<number, Chequera[]> = {};
    // Las chequeras solo sirven para emitir: quien autoriza sin permiso de chequeras no debe perder la confirmación de su acción.
    for (const c of cs) mapa[c] = await fetch(`${base}/chequeras${q}&cuenta=${c}`, { cache: "no-store" }).then(leer).then(r => r.chequeras.filter((x: Chequera) => x.estado === "ACTIVA")).catch(() => []);
    setChequeras(mapa);
  }, [base, q]);
  useEffect(() => { Promise.resolve().then(cargar).catch(() => setLista([])); }, [cargar]);
  const cuenta = cuentas.find(c => String(c.id) === f.cuentaBancariaId);
  const accion = (d: Desembolso, ruta: string, cuerpo: Record<string, unknown>, mensaje: string, extraOk?: () => void) =>
    ejecutar(async () => { await post(`${base}/desembolsos/${d.id}/${ruta}${q}`, { version: d.version, ...cuerpo }).then(leer); extraOk?.(); await cargar(); }, mensaje);
  return <div className="space-y-4">
    <p>Flujo de laboratorio: preparar → solicitar → autorizar (otra persona; segunda firma según la política) → emitir. El voucher se asigna al autorizar.</p>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Desembolsos de la entidad</caption>
      <thead><tr>{["Id", "Voucher", "Beneficiario", "Instrumento", "Monto", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(lista ?? []).map(d => <tr key={d.id} className="border-t border-[var(--border)] hover:bg-[var(--input)]"><td className="p-2">{d.id}</td><td className="p-2">{d.numeroVoucher ?? "—"}</td><td className="p-2">{d.beneficiarioNombre}</td>
        <td className="p-2">{d.instrumento}</td><td className="p-2">{d.moneda} {fmtMonto(d.monto)}</td>
        <td className="p-2">{d.estado}{d.estado === "SOLICITADO" && d.firmas > 0 ? ` (${d.firmas} firma)` : ""}</td>
        <td className="flex flex-wrap gap-1 p-2">
          {d.estado === "BORRADOR" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => accion(d, "solicitar", {}, `Desembolso ${d.id} solicitado.`)}>Solicitar {d.id}</button>}
          {d.estado === "SOLICITADO" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => accion(d, "autorizar", {}, `Desembolso ${d.id} autorizado.`)}>Autorizar {d.id}</button>}
          {d.estado === "SOLICITADO" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => accion(d, "devolver", { motivo: motivo || "Devuelto desde la pantalla" }, `Desembolso ${d.id} devuelto.`)}>Devolver {d.id}</button>}
          {d.estado === "AUTORIZADO" && d.instrumento === "CHEQUE" && <>
            <select aria-label={`Chequera para ${d.id}`} className={CLASE_CAMPO} value={chequeraSel[d.id] ?? ""} onChange={e => setChequeraSel({ ...chequeraSel, [d.id]: e.target.value })}>
              <option value="">Chequera…</option>{(chequeras[d.cuentaBancariaId] ?? []).map(c => <option key={c.id} value={c.id}>{c.serie ? `${c.serie} ` : ""}{c.numeroInicial}–{c.numeroFinal} ({c.disponibles} disp.)</option>)}</select>
            <button disabled={ocupado || !chequeraSel[d.id]} className={CLASE_BOTON} onClick={() => accion(d, "emitir", { chequeraId: Number(chequeraSel[d.id]) }, `Cheque del desembolso ${d.id} emitido.`)}>Emitir cheque {d.id}</button></>}
          {d.estado === "AUTORIZADO" && d.instrumento === "TRANSFERENCIA" && <button disabled={ocupado || !referencia} className={CLASE_BOTON} onClick={() => accion(d, "emitir", { referenciaPago: referencia }, `Transferencia ${d.id} emitida.`, () => setReferencia(""))}>Emitir transferencia {d.id}</button>}
          {["BORRADOR", "SOLICITADO", "AUTORIZADO"].includes(d.estado) || (d.estado === "EMITIDO" && d.instrumento === "TRANSFERENCIA") ? <button disabled={ocupado || !motivo} className={CLASE_BOTON} onClick={() => accion(d, "anular", { motivo }, `Desembolso ${d.id} anulado.`, () => setMotivo(""))}>Anular desembolso {d.id}</button> : null}
          {d.numeroVoucher && <a className={CLASE_BOTON} target="_blank" rel="noopener" href={`${base}/desembolsos/${d.id}/comprobante${q}&formato=pdf`}>Comprobante {d.numeroVoucher}</a>}
        </td></tr>)}
        {lista && !lista.length && <tr><td className="p-2" colSpan={7}>No hay desembolsos.</td></tr>}</tbody></table></div>
    <div className="flex flex-wrap gap-3">
      <label>Motivo <input aria-label="Motivo del desembolso" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <label>Referencia de transferencia <input aria-label="Referencia de transferencia" className={CLASE_CAMPO} value={referencia} onChange={e => setReferencia(e.target.value)} /></label>
    </div>
    <Aviso error={error} ok={ok} />
    <form className="grid max-w-2xl gap-2" onSubmit={e => { e.preventDefault(); ejecutar(async () => {
      await post(`${base}/desembolsos${q}`, { ...f, beneficiarioRef: f.beneficiarioTipo === "PROVEEDOR" && f.beneficiarioRef ? Number(f.beneficiarioRef) : null, cuentaBancariaId: Number(f.cuentaBancariaId), moneda: cuenta?.moneda, claveIdempotencia: nuevaClave("des") }).then(leer);
      setF({ ...f, monto: "", beneficiarioRef: "", beneficiarioNombre: "", concepto: "" }); await cargar();
    }, "Desembolso creado en borrador."); }}>
      <h2 className="font-semibold">Nuevo desembolso</h2>
      <label>Cuenta bancaria <select required aria-label="Cuenta del desembolso" className={CLASE_CAMPO} value={f.cuentaBancariaId} onChange={e => setF({ ...f, cuentaBancariaId: e.target.value })}><option value="">Seleccionar</option>
        {cuentas.filter(c => c.activa).map(c => <option key={c.id} value={c.id}>{c.banco} — {c.alias} ({c.moneda})</option>)}</select></label>
      <label>Instrumento <select aria-label="Instrumento" className={CLASE_CAMPO} value={f.instrumento} onChange={e => setF({ ...f, instrumento: e.target.value })}><option value="TRANSFERENCIA">Transferencia</option><option value="CHEQUE">Cheque</option></select></label>
      <label>Monto <input required inputMode="decimal" aria-label="Monto" className={CLASE_CAMPO} value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} /></label>
      <label>Fecha del documento <input required type="date" aria-label="Fecha del documento" className={CLASE_CAMPO} value={f.fechaDocumento} onChange={e => setF({ ...f, fechaDocumento: e.target.value })} /></label>
      <label>Tipo de beneficiario <select aria-label="Tipo de beneficiario" className={CLASE_CAMPO} value={f.beneficiarioTipo} onChange={e => setF({ ...f, beneficiarioTipo: e.target.value, beneficiarioRef: "", beneficiarioNombre: "" })}><option value="PROVEEDOR">Proveedor</option><option value="EMPLEADO">Empleado</option><option value="OTRO">Otro</option></select></label>
      {f.beneficiarioTipo === "PROVEEDOR" && <>
        <label>Buscar proveedor <input type="search" aria-label="Buscar proveedor" className={CLASE_CAMPO} placeholder="Nombre o NIT" value={buscaProv} onChange={e => setBuscaProv(e.target.value)} /></label>
        <label>Proveedor registrado <select aria-label="Proveedor registrado" className={CLASE_CAMPO} value={f.beneficiarioRef} onChange={e => { const p = proveedores.find(x => String(x.id) === e.target.value); setF({ ...f, beneficiarioRef: e.target.value, beneficiarioNombre: p?.nombre ?? "" }); }}>
          <option value="">Seleccionar proveedor</option>{proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
        {!f.beneficiarioRef && <p role="note" data-testid="aviso-sin-proveedor" className="text-xs">Sin proveedor registrado, este desembolso NO podrá aplicarse a facturas de Cuentas por pagar. Elige un proveedor de la lista; si no existe, regístralo primero.</p>}
      </>}
      <label>Beneficiario <input required aria-label="Beneficiario" className={CLASE_CAMPO} readOnly={f.beneficiarioTipo === "PROVEEDOR" && !!f.beneficiarioRef} value={f.beneficiarioNombre} onChange={e => setF({ ...f, beneficiarioNombre: e.target.value })} /></label>
      <label>Concepto <input required aria-label="Concepto" className={CLASE_CAMPO} value={f.concepto} onChange={e => setF({ ...f, concepto: e.target.value })} /></label>
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Crear desembolso</button>
    </form>
  </div>;
}

export function PanelCheques({ base, q }: { base: string; q: string }) {
  const [lista, setLista] = useState<Cheque[] | null>(null), [motivo, setMotivo] = useState(""), [recibe, setRecibe] = useState(""), [pdf, setPdf] = useState<{ url: string; texto: string } | null>(null);
  const { error, ok, ocupado, ejecutar } = useAccion();
  const cargar = useCallback(async () => { setLista((await fetch(`${base}/cheques${q}`, { cache: "no-store" }).then(leer)).cheques); }, [base, q]);
  useEffect(() => { Promise.resolve().then(cargar).catch(() => setLista([])); }, [cargar]);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);
  const accion = (c: Cheque, ruta: string, cuerpo: Record<string, unknown>, mensaje: string, limpiar?: () => void) =>
    ejecutar(async () => { await post(`${base}/cheques/${c.id}/${ruta}${q}`, { version: c.version, ...cuerpo }).then(leer); limpiar?.(); await cargar(); }, mensaje);
  const imprimir = (c: Cheque) => ejecutar(async () => {
    const res = await post(`${base}/cheques/${c.id}/imprimir${q}`, { version: c.version, motivo: motivo || undefined });
    if (!res.ok) await leer(res);
    const secuencia = res.headers.get("X-Impresion-Secuencia"), huella = res.headers.get("X-Impresion-Huella") ?? "";
    setPdf({ url: URL.createObjectURL(await res.blob()), texto: `Cheque ${c.numero}: impresión ${secuencia}, huella ${huella.slice(0, 12)}…` });
    setMotivo(""); await cargar();
  }, `Cheque ${c.numero} impreso (formato sintético).`);
  return <div className="space-y-4">
    <p>Los cheques se emiten desde un desembolso autorizado. El formato de impresión es <strong>sintético de laboratorio</strong> y no tiene validez bancaria.</p>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Cheques de la entidad</caption>
      <thead><tr>{["Número", "Voucher", "Beneficiario", "Monto", "Fecha", "Vence", "Impresiones", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(lista ?? []).map(c => <tr key={c.id} className="border-t border-[var(--border)]"><td className="p-2">{c.serie ? `${c.serie}-` : ""}{c.numero}</td><td className="p-2">{c.voucher ?? "—"}</td><td className="p-2">{c.beneficiario}</td>
        <td className="p-2">{c.moneda} {fmtMonto(c.monto)}</td><td className="p-2">{c.fechaCheque}</td><td className="p-2">{c.fechaVence ?? "—"}</td><td className="p-2">{c.impresiones}</td><td className="p-2">{c.estado}</td>
        <td className="flex flex-wrap gap-1 p-2">
          {(c.estado === "EMITIDO" || c.estado === "ENTREGADO") && <button disabled={ocupado || (c.impresiones > 0 && !motivo)} className={CLASE_BOTON} onClick={() => imprimir(c)}>{c.impresiones > 0 ? "Reimprimir" : "Imprimir"} cheque {c.numero}</button>}
          {c.estado === "EMITIDO" && <button disabled={ocupado || !recibe} className={CLASE_BOTON} onClick={() => accion(c, "entregar", { recibidoPorNombre: recibe }, `Cheque ${c.numero} entregado.`, () => setRecibe(""))}>Entregar cheque {c.numero}</button>}
          {(c.estado === "EMITIDO" || c.estado === "ENTREGADO") && <button disabled={ocupado || !motivo} className={CLASE_BOTON} onClick={() => accion(c, "anular", { motivo }, `Cheque ${c.numero} anulado.`, () => setMotivo(""))}>Anular cheque {c.numero}</button>}
        </td></tr>)}
        {lista && !lista.length && <tr><td className="p-2" colSpan={9}>No hay cheques emitidos.</td></tr>}</tbody></table></div>
    <div className="flex flex-wrap gap-3">
      <label>Motivo (reimpresión o anulación) <input aria-label="Motivo del cheque" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <label>Recibe (entrega) <input aria-label="Recibe el cheque" className={CLASE_CAMPO} value={recibe} onChange={e => setRecibe(e.target.value)} /></label>
    </div>
    {pdf && <p role="status"><a className="underline" href={pdf.url} target="_blank" rel="noreferrer">Abrir PDF sintético</a> — {pdf.texto}</p>}
    <Aviso error={error} ok={ok} />
  </div>;
}
