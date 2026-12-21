"use client";
import { useEffect, useState } from "react";
import { LabShell, api, type ContextoLab } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, fmtMonto } from "./tesoreria-comun";

type Cuenta = { id: number; banco: string; alias: string; moneda: string };
type Rech = { fila: number; motivo: string; detalle: string };
type Prev = { moneda: string; archivoSha256: string; filasRecibidas: number; aceptadas: number; rechazadas: Rech[]; advertencias: string[]; saldoInicial: string | null; saldoFinal: string | null; periodoDesde: string | null; periodoHasta: string | null; totalCreditos: string; totalDebitos: string; yaImportado: { extractoId: number } | null; puedeImportar: boolean; muestra: { fila: number; fecha: string; descripcion: string; referencia: string | null; monto: string }[] };
type Imp = { id: number; cuentaBancariaId: number; nombreArchivo: string; tipo: string; filasRecibidas: number; filasImportadas: number; extractoId: number; importadoPor: number; importadoEn: string; archivoSha256: string };
const col = (v: string): string | number => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : v.trim());

function Importar({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/tesoreria`;
  const [cuentas, setCuentas] = useState<Cuenta[]>([]), [error, setError] = useState(""), [ok, setOk] = useState(""), [ver, setVer] = useState(0);
  const [cuenta, setCuenta] = useState(""), [archivo, setArchivo] = useState<{ nombre: string; b64: string; tipo: "CSV" | "XLSX" } | null>(null);
  const [delim, setDelim] = useState(","), [enc, setEnc] = useState(true), [ffecha, setFfecha] = useState("AAAA-MM-DD"), [dec, setDec] = useState("."), [modo, setModo] = useState("MONTO");
  const [cFecha, setCFecha] = useState("fecha"), [cDesc, setCDesc] = useState("descripcion"), [cRef, setCRef] = useState("referencia"), [cMonto, setCMonto] = useState("monto"), [cDeb, setCDeb] = useState(""), [cCre, setCCre] = useState(""), [cSaldo, setCSaldo] = useState(""), [cMon, setCMon] = useState("");
  const [sIni, setSIni] = useState(""), [sFin, setSFin] = useState(""), [prev, setPrev] = useState<Prev | null>(null);
  useEffect(() => {
    let vivo = true;
    api(`${base}/cuentas?${ctx.q}`).then(c => { if (vivo) setCuentas(c.cuentas ?? []); }).catch(e => { if (vivo) setError(e.message); });
    return () => { vivo = false; };
  }, [base, ctx.q, ver]);
  function leerArchivo(f: File | undefined) {
    setPrev(null); setError(""); setOk(""); if (!f) { setArchivo(null); return; }
    const tipo = /\.xlsx$/i.test(f.name) ? "XLSX" : /\.(csv|txt)$/i.test(f.name) ? "CSV" : null;
    if (!tipo) { setArchivo(null); setError("Solo se aceptan archivos .csv o .xlsx."); return; }
    if (f.size > 2 * 1024 * 1024) { setArchivo(null); setError("El archivo excede 2 MB."); return; }
    const r = new FileReader(); r.onload = () => { const s = String(r.result); setArchivo({ nombre: f.name, b64: s.slice(s.indexOf(",") + 1), tipo }); }; r.readAsDataURL(f);
  }
  const cuerpo = () => ({
    cuentaBancariaId: Number(cuenta), nombreArchivo: archivo?.nombre, contenidoBase64: archivo?.b64, ...(sIni && sFin ? { saldoInicial: sIni, saldoFinal: sFin } : {}),
    mapeo: { tipo: archivo?.tipo, ...(archivo?.tipo === "CSV" ? { delimitador: delim } : {}), tieneEncabezado: enc, formatoFecha: ffecha, separadorDecimal: dec,
      columnas: { fecha: col(cFecha), descripcion: col(cDesc), ...(cRef ? { referencia: col(cRef) } : {}), ...(modo === "MONTO" ? { monto: col(cMonto) } : { debito: col(cDeb), credito: col(cCre) }), ...(cSaldo ? { saldo: col(cSaldo) } : {}), ...(cMon ? { moneda: col(cMon) } : {}) } },
  });
  async function previsualizar() { setError(""); setOk(""); try { setPrev((await api(`${base}/importacion-extractos/previsualizar?${ctx.q}`, { method: "POST", body: cuerpo() })).previsualizacion); } catch (e) { setPrev(null); setError((e as Error).message); } }
  async function importar() {
    setError(""); setOk("");
    try { const d = await api(`${base}/importacion-extractos/importar?${ctx.q}`, { method: "POST", body: cuerpo() }); setOk(d.repetido ? `Archivo ya importado antes (extracto #${d.extracto.id}); no se duplicó nada.` : `Extracto #${d.extracto.id} importado con ${d.extracto.lineas} líneas. No se generaron movimientos ni asientos.`); setPrev(null); setVer(v => v + 1); }
    catch (e) { setError((e as Error).message); }
  }
  const listo = !!archivo && !!cuenta;
  return <section className="space-y-4">
    <Aviso error={error} ok={ok} />
    <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>1. Archivo y cuenta bancaria</legend>
      <label>Cuenta bancaria <select data-testid="imp-cuenta" className={CLASE_CAMPO} value={cuenta} onChange={e => { setCuenta(e.target.value); setPrev(null); }}><option value="">Seleccionar</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.banco} · {c.alias} ({c.moneda})</option>)}</select></label>
      <label> Archivo (.csv o .xlsx, máx. 2 MB) <input data-testid="imp-archivo" type="file" accept=".csv,.txt,.xlsx" onChange={e => leerArchivo(e.target.files?.[0])} /></label>
    </fieldset>
    <fieldset className="space-y-2 rounded border border-[var(--border)] p-3"><legend>2. Mapeo de columnas (nada se adivina)</legend>
      {archivo?.tipo === "CSV" && <label>Delimitador <select data-testid="imp-delim" className={CLASE_CAMPO} value={delim} onChange={e => setDelim(e.target.value)}><option value=",">coma (,)</option><option value=";">punto y coma (;)</option><option value={"\t"}>tabulador</option><option value="|">barra (|)</option></select></label>}
      <label> <input data-testid="imp-enc" type="checkbox" checked={enc} onChange={e => setEnc(e.target.checked)} /> La primera fila es encabezado</label>
      <label> Formato de fecha <select data-testid="imp-ffecha" className={CLASE_CAMPO} value={ffecha} onChange={e => setFfecha(e.target.value)}><option>AAAA-MM-DD</option><option>DD/MM/AAAA</option><option>MM/DD/AAAA</option></select></label>
      <label> Separador decimal <select data-testid="imp-dec" className={CLASE_CAMPO} value={dec} onChange={e => setDec(e.target.value)}><option value=".">punto (.)</option><option value=",">coma (,)</option></select></label>
      <p className="text-sm">Indica cada columna por su encabezado o por su número (1, 2, 3…).</p>
      <label>Fecha <input data-testid="imp-c-fecha" className={CLASE_CAMPO} value={cFecha} onChange={e => setCFecha(e.target.value)} /></label>
      <label> Descripción <input data-testid="imp-c-desc" className={CLASE_CAMPO} value={cDesc} onChange={e => setCDesc(e.target.value)} /></label>
      <label> Referencia (opcional) <input data-testid="imp-c-ref" className={CLASE_CAMPO} value={cRef} onChange={e => setCRef(e.target.value)} /></label>
      <label> Importes <select data-testid="imp-modo" className={CLASE_CAMPO} value={modo} onChange={e => setModo(e.target.value)}><option value="MONTO">Una columna con signo</option><option value="DC">Débito y crédito separados</option></select></label>
      {modo === "MONTO" ? <label> Monto <input data-testid="imp-c-monto" className={CLASE_CAMPO} value={cMonto} onChange={e => setCMonto(e.target.value)} /></label>
        : <><label> Débito <input data-testid="imp-c-deb" className={CLASE_CAMPO} value={cDeb} onChange={e => setCDeb(e.target.value)} /></label><label> Crédito <input data-testid="imp-c-cre" className={CLASE_CAMPO} value={cCre} onChange={e => setCCre(e.target.value)} /></label></>}
      <label> Saldo (opcional) <input data-testid="imp-c-saldo" className={CLASE_CAMPO} value={cSaldo} onChange={e => setCSaldo(e.target.value)} /></label>
      <label> Moneda (opcional) <input data-testid="imp-c-mon" className={CLASE_CAMPO} value={cMon} onChange={e => setCMon(e.target.value)} /></label>
      {!cSaldo && <><label>Saldo inicial <input data-testid="imp-sini" inputMode="decimal" className={CLASE_CAMPO} value={sIni} onChange={e => setSIni(e.target.value)} /></label><label> Saldo final <input data-testid="imp-sfin" inputMode="decimal" className={CLASE_CAMPO} value={sFin} onChange={e => setSFin(e.target.value)} /></label></>}
      <button data-testid="imp-previsualizar" className={CLASE_BOTON} disabled={!listo} onClick={previsualizar}>Vista previa</button>
    </fieldset>
    {prev && <div className="space-y-2" data-testid="imp-previa">
      <p role="status" data-testid="imp-resumen">{prev.filasRecibidas} fila(s): {prev.aceptadas} aceptada(s), {prev.rechazadas.length} rechazada(s). Créditos {fmtMonto(prev.totalCreditos)} · Débitos {fmtMonto(prev.totalDebitos)} · Saldo {prev.saldoInicial ? fmtMonto(prev.saldoInicial) : "—"} → {prev.saldoFinal ? fmtMonto(prev.saldoFinal) : "—"} · Período {prev.periodoDesde ?? "—"} a {prev.periodoHasta ?? "—"} · SHA-256 {prev.archivoSha256.slice(0, 16)}…</p>
      {prev.yaImportado && <p role="note">Este archivo ya fue importado (extracto #{prev.yaImportado.extractoId}).</p>}
      {prev.advertencias.map(a => <p key={a} role="note">{a}</p>)}
      {prev.rechazadas.length > 0 && <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="imp-rechazadas"><thead><tr><th className={CLASE_TH}>Fila</th><th className={CLASE_TH}>Motivo</th><th className={CLASE_TH}>Detalle</th></tr></thead><tbody>{prev.rechazadas.map((r, i) => <tr key={i}><td>{r.fila}</td><td>{r.motivo}</td><td>{r.detalle}</td></tr>)}</tbody></table></div>}
      <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="imp-muestra"><thead><tr><th className={CLASE_TH}>Fila</th><th className={CLASE_TH}>Fecha</th><th className={CLASE_TH}>Descripción</th><th className={CLASE_TH}>Referencia</th><th className={CLASE_TH}>Monto</th></tr></thead><tbody>{prev.muestra.map(m => <tr key={m.fila}><td>{m.fila}</td><td>{m.fecha}</td><td>{m.descripcion}</td><td>{m.referencia ?? "—"}</td><td>{fmtMonto(m.monto)}</td></tr>)}</tbody></table></div>
      <button data-testid="imp-importar" className={CLASE_BOTON} disabled={!prev.puedeImportar} onClick={importar}>Importar extracto (no genera movimientos ni asientos)</button>
    </div>}
  </section>;
}
function Historial({ ctx }: { ctx: ContextoLab }) {
  const [h, setH] = useState<Imp[]>([]), [error, setError] = useState("");
  useEffect(() => { let vivo = true; api(`${ctx.raiz}/tesoreria/importacion-extractos/historial?${ctx.q}`).then(d => { if (vivo) setH(d.importaciones ?? []); }).catch(e => { if (vivo) setError(e.message); }); return () => { vivo = false; }; }, [ctx.raiz, ctx.q]);
  return <section className="space-y-3"><Aviso error={error} ok="" />
    <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="imp-historial"><thead><tr>{["#", "Archivo", "Tipo", "Filas", "Extracto", "Usuario", "Fecha", "SHA-256"].map(x => <th key={x} className={CLASE_TH}>{x}</th>)}</tr></thead><tbody>
      {h.map(i => <tr key={i.id}><td>{i.id}</td><td>{i.nombreArchivo}</td><td>{i.tipo}</td><td>{i.filasImportadas}/{i.filasRecibidas}</td><td>#{i.extractoId}</td><td>{i.importadoPor}</td><td>{i.importadoEn}</td><td className="font-mono">{i.archivoSha256.slice(0, 12)}…</td></tr>)}
    </tbody></table></div></section>;
}
export function ImportacionExtractosPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Importación de extractos bancarios (laboratorio)" descripcion="Carga operativa de CSV o Excel con mapeo explícito, vista previa, rechazos y detección de duplicados. No define formatos bancarios reales y no genera movimientos ni asientos." tabs={["Importar", "Historial"]}>
    {(ctx, tab) => tab === "Importar" ? <Importar ctx={ctx} /> : <Historial ctx={ctx} />}
  </LabShell>;
}
