"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/** Conciliación de combustible (MIL-ACEL-CIERRE-03 Q03, SOLO laboratorio): consumo ↔ factura de proveedor ↔ obligación ↔ pago. No genera asientos. */
type Consumo = { id: number; proveedorId: number; referencia: string; fecha: string; galones: string; importe: string; estado: string; galonesFacturados: string; importeFacturado: string; difGalones: string; difImporte: string; posibleDuplicadoDe: string[]; facturas: number[] };
type Factura = { id: number; documento: string; total: string; pagado: string; saldo: string; contabilizadaEnCxp: boolean };
type Lista = { aviso: string; tolerancias: { galones: string; importe: string }; consumos: Consumo[]; facturas: Factura[]; resumen: Record<string, number> };
const msg = (x: unknown) => (x as Error).message;
const clave = () => `comb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function CombustiblePanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/combustible`, [d, setD] = useState<Lista | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [n, setN] = useState(0);
  const [f, setF] = useState({ proveedorId: "", referencia: "", fecha: "", galones: "", importe: "" }), [e, setE] = useState({ consumoId: "", facturaId: "", galones: "", importe: "" }), [kc, setKc] = useState(clave), [ke, setKe] = useState(clave);
  useEffect(() => { api(`${base}?${ctx.q}`).then(r => setD(r as Lista)).catch(x => setError(msg(x))); }, [base, ctx.q, n]);
  const post = (ruta: string, body: unknown, texto: string, despues: () => void) => async () => { setError(""); setOk(""); try { await api(`${base}/${ruta}?${ctx.q}`, { method: "POST", body }); setOk(texto); despues(); setN(v => v + 1); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="comb-aviso" className="font-semibold">Laboratorio con datos SINTÉTICOS. El consumo y los enlaces son control: no generan asientos; el gasto lo reconoce la factura por Compras/CxP. Redondeo: galones a 3 y importes a 2 decimales.</p>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Proveedor (id) <input data-testid="comb-prov" inputMode="numeric" className={CLASE_CAMPO} value={f.proveedorId} onChange={x => setF({ ...f, proveedorId: x.target.value.replace(/\D/g, "") })} /></label>
      <label>Vale <input data-testid="comb-ref" className={CLASE_CAMPO} value={f.referencia} onChange={x => setF({ ...f, referencia: x.target.value })} /></label>
      <label>Fecha <input data-testid="comb-fecha" type="date" className={CLASE_CAMPO} value={f.fecha} onChange={x => setF({ ...f, fecha: x.target.value })} /></label>
      <label>Galones <input data-testid="comb-gal" inputMode="decimal" className={CLASE_CAMPO} value={f.galones} onChange={x => setF({ ...f, galones: x.target.value })} /></label>
      <label>Importe <input data-testid="comb-imp" inputMode="decimal" className={CLASE_CAMPO} value={f.importe} onChange={x => setF({ ...f, importe: x.target.value })} /></label>
      <button data-testid="comb-registrar" className={CLASE_BOTON} disabled={!f.proveedorId || !f.referencia || !f.fecha || !f.galones || !f.importe} onClick={post("consumo", { ...f, proveedorId: Number(f.proveedorId), clave: kc }, "Consumo registrado (sin asiento)", () => setKc(clave()))}>Registrar consumo</button>
    </div>
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label>Consumo (id) <input data-testid="comb-e-cons" inputMode="numeric" className={CLASE_CAMPO} value={e.consumoId} onChange={x => setE({ ...e, consumoId: x.target.value.replace(/\D/g, "") })} /></label>
      <label>Factura CxP (id) <input data-testid="comb-e-fact" inputMode="numeric" className={CLASE_CAMPO} value={e.facturaId} onChange={x => setE({ ...e, facturaId: x.target.value.replace(/\D/g, "") })} /></label>
      <label>Galones facturados <input data-testid="comb-e-gal" inputMode="decimal" className={CLASE_CAMPO} value={e.galones} onChange={x => setE({ ...e, galones: x.target.value })} /></label>
      <label>Importe facturado <input data-testid="comb-e-imp" inputMode="decimal" className={CLASE_CAMPO} value={e.importe} onChange={x => setE({ ...e, importe: x.target.value })} /></label>
      <button data-testid="comb-enlazar" className={CLASE_BOTON} disabled={!e.consumoId || !e.facturaId || !e.galones || !e.importe} onClick={post("enlace", { consumoId: Number(e.consumoId), facturaId: Number(e.facturaId), galones: e.galones, importe: e.importe, clave: ke }, "Factura enlazada", () => setKe(clave()))}>Enlazar factura</button>
    </div>
    {d && <p data-testid="comb-resumen">Pendientes {d.resumen.pendientes} · Facturados {d.resumen.facturados} · Parciales {d.resumen.parciales} · Con diferencia {d.resumen.conDiferencia} · Posibles duplicados {d.resumen.posiblesDuplicados} · Tolerancias lab: {d.tolerancias.galones} gal / {d.tolerancias.importe}</p>}
    <table className={CLASE_TABLA}><thead><tr>{["Id", "Vale", "Fecha", "Galones", "Importe", "Estado", "Facturado (gal / importe)", "Diferencia (gal / importe)", "Facturas", "Duplicado de"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(d?.consumos ?? []).map(k => <tr key={k.id} data-testid="comb-consumo"><td>{k.id}</td><td>{k.referencia}</td><td>{k.fecha}</td><td>{k.galones}</td><td>{k.importe}</td><td>{k.estado}</td><td>{k.galonesFacturados} / {k.importeFacturado}</td><td>{k.difGalones} / {k.difImporte}</td><td>{k.facturas.join(", ") || "—"}</td><td>{k.posibleDuplicadoDe.join(", ") || "—"}</td></tr>)}</tbody></table>
    <table className={CLASE_TABLA}><thead><tr>{["Factura", "Documento", "Total", "Pagado", "Saldo", "Contabilizada en CxP"].map(h => <th key={h} className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(d?.facturas ?? []).map(x => <tr key={x.id} data-testid="comb-factura"><td>{x.id}</td><td>{x.documento}</td><td>{x.total}</td><td>{x.pagado}</td><td>{x.saldo}</td><td>{x.contabilizadaEnCxp ? "Sí" : "No"}</td></tr>)}</tbody></table>
  </div>;
}
