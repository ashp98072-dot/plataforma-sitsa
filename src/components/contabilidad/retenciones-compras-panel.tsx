"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/** Retenciones en compras (MIL-ACEL-CIERRE-04 C10, SOLO laboratorio): configuración sintética versionada, cálculo por factura de CxP y constancia interna sin validez fiscal. No genera asientos. */
type Cfg = { id: number; tipo: string; version: number; porcentaje: string; base: string; montoMinimo: string; desde: string; hasta: string | null; estado: string };
type Ret = { id: number; facturaId: number; nit: string; tipo: string; configVersion: number; baseImporte: string; porcentaje: string; monto: string; bruto: string; neto: string; constancia: string; estado: string; saldoCxp: string | null; conciliacion: string };
type Lista = { aviso: string; contab: { habilitada: boolean; version: number; obligacionRetencionesMayor: string; retencionesAsentadasVigentes: string; conciliado: boolean }; entidad: { habilitado: boolean; fuente: string | null }; configuraciones: Cfg[]; retenciones: Ret[]; resumen: { vigentes: number; totalRetenido: string; conDiferencia: number } };
const msg = (x: unknown) => (x as Error).message;
const clave = () => `retc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function RetencionesComprasPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/retenciones-compras`, [d, setD] = useState<Lista | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [n, setN] = useState(0);
  const [fuente, setFuente] = useState(""), [c, setC] = useState({ tipo: "IVA", porcentaje: "", base: "IVA_DOCUMENTO", montoMinimo: "0", vigenteDesde: "", fuente: "" }), [r, setR] = useState({ facturaId: "", tipo: "IVA" }), [kr, setKr] = useState(clave), [prev, setPrev] = useState<string>("");
  useEffect(() => { api(`${base}?${ctx.q}`).then(x => setD(x as Lista)).catch(x => setError(msg(x))); }, [base, ctx.q, n]);
  const post = (ruta: string, body: unknown, texto: string, despues?: () => void) => async () => { setError(""); setOk(""); try { await api(`${base}/${ruta}?${ctx.q}`, { method: "POST", body }); setOk(texto); despues?.(); setN(v => v + 1); } catch (x) { setError(msg(x)); } };
  const calcular = async () => { setError(""); setPrev(""); try { const k = await api(`${base}/calcular?${ctx.q}`, { method: "POST", body: { facturaId: Number(r.facturaId), tipo: r.tipo } }) as { monto: string; neto: string; configVersion: number; baseImporte: string }; setPrev(`Retención ${k.monto} sobre base ${k.baseImporte} (versión ${k.configVersion}); neto ${k.neto}`); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="retc-aviso" className="font-semibold">Laboratorio: tasas SINTÉTICAS capturadas por la entidad; ninguna tasa ni agente de retención es real. La constancia es INTERNA y sin validez fiscal. No genera asientos ni modifica la factura de CxP.</p>
    {d && <section data-testid="retc-contab" className="space-y-1"><p data-testid="retc-contab-estado">Contabilización SINTÉTICA de retenciones (pendiente de aprobación): <strong>{d.contab.habilitada ? `Habilitada v${d.contab.version}` : "Deshabilitada"}</strong> · Obligación en el Mayor {d.contab.obligacionRetencionesMayor} · Retenciones asentadas vigentes {d.contab.retencionesAsentadasVigentes} · {d.contab.conciliado ? "Conciliado" : "CON DIFERENCIA"}</p>
      {d.contab.habilitada ? <button data-testid="retc-contab-deshabilitar" className={CLASE_BOTON} onClick={post("contab", { accion: "DESHABILITAR", motivo: "Deshabilitada desde la pantalla" }, "Contabilización deshabilitada")}>Deshabilitar contabilización</button>
        : <button data-testid="retc-contab-habilitar" className={CLASE_BOTON} onClick={post("contab", { accion: "HABILITAR" }, "Contabilización habilitada")}>Habilitar contabilización sintética</button>}</section>}
    {d && <p data-testid="retc-entidad">Agente de retención en este laboratorio: <strong>{d.entidad.habilitado ? "Habilitado" : "Deshabilitado"}</strong>{d.entidad.fuente ? ` · ${d.entidad.fuente}` : ""}</p>}
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Fuente de la designación <input data-testid="retc-fuente" className={CLASE_CAMPO} value={fuente} onChange={x => setFuente(x.target.value)} /></label>
      <button data-testid="retc-habilitar" className={CLASE_BOTON} disabled={fuente.trim().length < 5} onClick={post("entidad", { habilitado: true, fuente }, "Entidad habilitada (laboratorio)")}>Habilitar</button>
      <button data-testid="retc-deshabilitar" className={CLASE_BOTON} onClick={post("entidad", { habilitado: false }, "Entidad deshabilitada")}>Deshabilitar</button>
    </div>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Tipo <select data-testid="retc-c-tipo" className={CLASE_CAMPO} value={c.tipo} onChange={x => setC({ ...c, tipo: x.target.value })}><option>IVA</option><option>ISR</option></select></label>
      <label>Porcentaje <input data-testid="retc-c-pct" inputMode="decimal" className={CLASE_CAMPO} value={c.porcentaje} onChange={x => setC({ ...c, porcentaje: x.target.value })} /></label>
      <label>Base <select data-testid="retc-c-base" className={CLASE_CAMPO} value={c.base} onChange={x => setC({ ...c, base: x.target.value })}><option>IVA_DOCUMENTO</option><option>BASE_NETO</option><option>TOTAL_DOCUMENTO</option></select></label>
      <label>Mínimo <input data-testid="retc-c-min" inputMode="decimal" className={CLASE_CAMPO} value={c.montoMinimo} onChange={x => setC({ ...c, montoMinimo: x.target.value })} /></label>
      <label>Vigente desde <input data-testid="retc-c-desde" type="date" className={CLASE_CAMPO} value={c.vigenteDesde} onChange={x => setC({ ...c, vigenteDesde: x.target.value })} /></label>
      <label>Fuente <input data-testid="retc-c-fuente" className={CLASE_CAMPO} value={c.fuente} onChange={x => setC({ ...c, fuente: x.target.value })} /></label>
      <button data-testid="retc-c-crear" className={CLASE_BOTON} disabled={!c.porcentaje || !c.vigenteDesde || c.fuente.trim().length < 5} onClick={post("config", c, "Versión creada (propuesta)")}>Crear versión</button>
    </div>
    <table className={CLASE_TABLA}><thead><tr>{["Id", "Tipo", "Versión", "Porcentaje", "Base", "Mínimo", "Desde", "Hasta", "Estado", ""].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(d?.configuraciones ?? []).map(x => <tr key={x.id} data-testid="retc-config"><td>{x.id}</td><td>{x.tipo}</td><td>{x.version}</td><td>{x.porcentaje}</td><td>{x.base}</td><td>{x.montoMinimo}</td><td>{x.desde}</td><td>{x.hasta ?? "—"}</td><td>{x.estado}</td><td>{x.estado === "PROPUESTA" && <button data-testid="retc-activar" className={CLASE_BOTON} onClick={post("config-activar", { configId: x.id }, "Versión activada")}>Activar</button>}</td></tr>)}</tbody></table>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Factura CxP (id) <input data-testid="retc-r-fact" inputMode="numeric" className={CLASE_CAMPO} value={r.facturaId} onChange={x => setR({ ...r, facturaId: x.target.value.replace(/\D/g, "") })} /></label>
      <label>Tipo <select data-testid="retc-r-tipo" className={CLASE_CAMPO} value={r.tipo} onChange={x => setR({ ...r, tipo: x.target.value })}><option>IVA</option><option>ISR</option></select></label>
      <button data-testid="retc-calcular" className={CLASE_BOTON} disabled={!r.facturaId} onClick={calcular}>Calcular</button>
      <button data-testid="retc-registrar" className={CLASE_BOTON} disabled={!r.facturaId} onClick={post("registrar", { facturaId: Number(r.facturaId), tipo: r.tipo, clave: kr, fecha: new Date().toISOString().slice(0, 10) }, "Retención registrada", () => setKr(clave()))}>Registrar retención</button>
    </div>
    {prev && <p data-testid="retc-previa">{prev}</p>}
    {d && <p data-testid="retc-resumen">Retenciones vigentes {d.resumen.vigentes} · Total retenido {d.resumen.totalRetenido} · Con diferencia {d.resumen.conDiferencia}</p>}
    <table className={CLASE_TABLA}><thead><tr>{["Constancia", "Factura", "NIT", "Tipo", "Versión", "Base", "%", "Retenido", "Bruto", "Neto", "Estado", "Saldo CxP", "Conciliación", ""].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(d?.retenciones ?? []).map(x => <tr key={x.id} data-testid="retc-retencion"><td>{x.constancia}</td><td>{x.facturaId}</td><td>{x.nit}</td><td>{x.tipo}</td><td>{x.configVersion}</td><td>{x.baseImporte}</td><td>{x.porcentaje}</td><td>{x.monto}</td><td>{x.bruto}</td><td>{x.neto}</td><td>{x.estado}</td><td>{x.saldoCxp ?? "—"}</td><td>{x.conciliacion}</td><td>{x.estado === "VIGENTE" && <button data-testid="retc-reversar" className={CLASE_BOTON} onClick={post("reversar", { retencionId: x.id, motivo: "Reversión desde pantalla", fecha: new Date().toISOString().slice(0, 10) }, "Retención reversada")}>Reversar</button>}</td></tr>)}</tbody></table>
  </div>;
}
