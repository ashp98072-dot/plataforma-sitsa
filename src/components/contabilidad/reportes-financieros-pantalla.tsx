"use client";
import { useRef, useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Balance jerárquico", "Anticipos de clientes", "Cartera vs Mayor", "Proveedores vs Mayor", "Bancos vs Mayor", "Compras y ventas", "Trazabilidad de asiento"] as const;
type FilaJ = { cuentaId: number; codigo: string; nombre: string; nivel: number; imputable: boolean; tieneHijas: boolean; saldoInicial: string; debe: string; haber: string; saldoFinal: string };
type BalJ = { filas: FilaJ[]; totales: { debe: string; haber: string; saldoInicial: string; saldoFinal: string }; movimientosEnAgrupadoras: { codigo: string; debe: string; haber: string }[]; estado: string; aviso: string };
type FilaA = { anticipoId: number; cliente: string | null; clienteId: number; fecha: string; referencia: string; moneda: string; anticipado: string; aplicado: string; aplicadoMigrado: string; reservadoPendiente: string; devueltoEmitido: string; devueltoLiquidado: string; devolucionesSinEvidencia: string; saldo: string; disponibleOperativo: string; aplicaciones: { aplicacionId: number; facturaId: number; monto: string }[]; devoluciones: { devolucionId: number; estado: string; monto: string; tratamiento: string; asientoEmisionId: number | null; estadoDesembolso: string | null }[] };
type RepA = { filas: FilaA[]; alertas: string[]; auxiliarSaldo: string; mayorAnticipos: string | null; diferencia: string | null; estado: string; aviso: string };
type RepC = { auxiliarCartera: string; mayorClientes: string | null; diferencia: string | null; efectoNetoNotas: string; residuoNoExplicado: string | null; estado: string; aviso: string; porEfecto: { notaId: number; facturaId: number; efecto: string; monto: string }[] };

/** MIL-CONSOL-02 Bloque B/C — reportes financieros de laboratorio (solo lectura): jerarquía padre/hijo, anticipos y cartera frente al Mayor, con CSV e impresión. */
export function ReportesFinancierosPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Reportes financieros (laboratorio)" tabs={TABS} descripcion="Vistas de solo lectura con filtros, exportación CSV e impresión. Las diferencias frente al Mayor se muestran tal cual; nada se ajusta ni se oculta.">
    {(ctx, tab) => tab === TABS[0] ? <BalanceJ ctx={ctx} /> : tab === TABS[1] ? <Anticipos ctx={ctx} /> : tab === TABS[2] ? <Cartera ctx={ctx} /> : tab === TABS[3] ? <ProveedoresMayor ctx={ctx} /> : tab === TABS[4] ? <BancosMayor ctx={ctx} /> : tab === TABS[5] ? <ComprasVentas ctx={ctx} /> : <Trazabilidad ctx={ctx} />}
  </LabShell>;
}

function BalanceJ({ ctx }: { ctx: ContextoLab }) {
  const [desde, setDesde] = useState(""), [hasta, setHasta] = useState(""), [d, setD] = useState<BalJ | null>(null), [error, setError] = useState("");
  const qs = `${ctx.q}${desde ? `&desde=${desde}` : ""}${hasta ? `&hasta=${hasta}` : ""}`, url = `${ctx.raiz}/reportes/balance-jerarquico?${qs}`;
  const cargar = useCallback(() => { setError(""); api(url).then(x => setD(x.balance)).catch(e => { setD(null); setError(e.message); }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Desde <input type="date" aria-label="Desde" className={CLASE_CAMPO} value={desde} onChange={e => setDesde(e.target.value)} /></label>
      <label>Hasta <input type="date" aria-label="Hasta" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a><button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
    {d && <><p>Estado: <strong>{d.estado}</strong>. {d.aviso}</p>
      {d.movimientosEnAgrupadoras.length > 0 && <p role="alert">Movimientos en cuentas agrupadoras: {d.movimientosEnAgrupadoras.map(m => `${m.codigo} (${m.debe}/${m.haber})`).join(", ")}</p>}
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Balance de comprobación jerárquico</caption>
        <thead><tr>{["Cuenta", "Nombre", "Nivel", "Imputable", "Saldo inicial", "Debe", "Haber", "Saldo final"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.filas.map(f => <tr key={f.cuentaId} className={`border-t border-[var(--border)] ${f.tieneHijas ? "font-semibold" : ""}`}><td className="p-2" style={{ paddingLeft: `${f.nivel * 14}px` }}>{f.codigo}</td><td className="p-2">{f.nombre}</td><td className={CLASE_NUM}>{f.nivel}</td><td className="p-2">{f.imputable ? "Sí" : "No (agrupadora)"}</td>
          <td className={CLASE_NUM}>{f.saldoInicial}</td><td className={CLASE_NUM}>{f.debe}</td><td className={CLASE_NUM}>{f.haber}</td><td className={CLASE_NUM}>{f.saldoFinal}</td></tr>)}
          <tr className="border-t font-semibold"><td className="p-2" colSpan={4}>Total (solo cuentas hoja)</td><td className={CLASE_NUM}>{d.totales.saldoInicial}</td><td className={CLASE_NUM}>{d.totales.debe}</td><td className={CLASE_NUM}>{d.totales.haber}</td><td className={CLASE_NUM}>{d.totales.saldoFinal}</td></tr></tbody></table></div></>}
  </div>;
}

function Anticipos({ ctx }: { ctx: ContextoLab }) {
  const [hasta, setHasta] = useState(""), [d, setD] = useState<RepA | null>(null), [error, setError] = useState("");
  const qs = `${ctx.q}${hasta ? `&hasta=${hasta}` : ""}`, url = `${ctx.raiz}/reportes-lab/anticipos-clientes?${qs}`;
  const cargar = useCallback(() => { setError(""); api(url).then(x => setD(x.reporte)).catch(e => { setD(null); setError(e.message); }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Corte <input type="date" aria-label="Corte" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a><button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
    {d && <><p data-testid="ant-resumen">Auxiliar {d.auxiliarSaldo} · Mayor de Anticipos {d.mayorAnticipos ?? "—"} · Diferencia {d.diferencia ?? "—"} · Estado <strong>{d.estado}</strong>. {d.aviso}</p>
      {d.alertas.length > 0 && <div role="alert" className="rounded border border-[var(--border)] p-3 text-sm"><ul className="list-disc pl-5">{d.alertas.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Anticipos de clientes</caption>
        <thead><tr>{["Anticipo", "Cliente", "Fecha", "Referencia", "Moneda", "Anticipado", "Aplicado a facturas", "Aplicado a migrados", "Devuelto emitido", "Devuelto liquidado", "Saldo contable", "Reserva pendiente", "Disponible operativo", "Aplicaciones y devoluciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.filas.map(f => <tr key={f.anticipoId} className="border-t border-[var(--border)]"><td className="p-2">{f.anticipoId}</td><td className="p-2">{f.cliente ?? `#${f.clienteId}`}</td><td className="p-2">{f.fecha}</td><td className="p-2">{f.referencia}</td><td className="p-2">{f.moneda}</td>
          <td className={CLASE_NUM}>{f.anticipado}</td><td className={CLASE_NUM}>{f.aplicado}</td><td className={CLASE_NUM}>{f.aplicadoMigrado}</td><td className={CLASE_NUM}>{f.devueltoEmitido}</td><td className={CLASE_NUM}>{f.devueltoLiquidado}</td><td className={CLASE_NUM} data-testid={`ant-saldo-${f.anticipoId}`}>{f.saldo}</td><td className={CLASE_NUM}>{f.reservadoPendiente}</td><td className={CLASE_NUM} data-testid={`ant-disp-${f.anticipoId}`}>{f.disponibleOperativo}</td><td className="p-2">{[...f.aplicaciones.map(a => `F${a.facturaId}: ${a.monto}`), ...f.devoluciones.map(v => `Devolución #${v.devolucionId} ${v.estado} ${v.monto} (${v.tratamiento}${v.asientoEmisionId ? `, asiento ${v.asientoEmisionId}` : ""})`)].join("; ") || "—"}</td></tr>)}</tbody></table>
        {!d.filas.length && <p>No hay anticipos en esta entidad.</p>}</div></>}
  </div>;
}

function Cartera({ ctx }: { ctx: ContextoLab }) {
  const [d, setD] = useState<RepC | null>(null), [error, setError] = useState(""), url = `${ctx.raiz}/reportes-lab/cartera-mayor?${ctx.q}`;
  const cargar = useCallback(() => { setError(""); api(url).then(x => setD(x.reporte)).catch(e => { setD(null); setError(e.message); }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <p className="print:hidden"><a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a> <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></p>
    {d && <><p>Estado: <strong>{d.estado}</strong>. {d.aviso}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Cartera frente al Mayor de Clientes</caption><tbody>
        {([["Auxiliar de cartera", d.auxiliarCartera], ["Mayor de Clientes", d.mayorClientes ?? "—"], ["Diferencia", d.diferencia ?? "—"], ["Efecto neto de notas (sin asiento)", d.efectoNetoNotas], ["Residuo no explicado", d.residuoNoExplicado ?? "—"]] as const).map(([k, v]) => <tr key={k} className="border-t border-[var(--border)]"><th scope="row" className="p-2 text-left">{k}</th><td className={CLASE_NUM}>{v}</td></tr>)}</tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Efectos de notas</caption><thead><tr>{["Nota", "Factura", "Efecto", "Monto"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.porEfecto.map(x => <tr key={`${x.notaId}-${x.efecto}`} className="border-t border-[var(--border)]"><td className="p-2">{x.notaId}</td><td className="p-2">{x.facturaId}</td><td className="p-2">{x.efecto}</td><td className={CLASE_NUM}>{x.monto}</td></tr>)}</tbody></table></div></>}
  </div>;
}

type RepP = { auxiliarCxp: string; mayorProveedores: string | null; diferencia: string | null; explicacion: { facturasSinObligacion: string; desembolsosSinPagoCxp: string; pagosAdministrativosSinAsiento: string; devolucionesAnticipoSinAsientoOriginal: string; desembolsosSinPagoSinAsiento: string; pagosVinculadosInconsistentes: string }; formula: string; alertaIntegridad: boolean; alertas: string[]; residuoNoExplicado: string | null; estado: string; aviso: string;
  porProveedor: { proveedorId: number; proveedor: string; facturas: number; saldo: string; saldoSinObligacion: string }[]; facturas: { facturaId: number; documento: string; saldo: string; obligacionAsientoId: number | null }[]; desembolsosSinPago: { desembolsoId: number; voucher: string | null; proveedor: string; monto: string; asientoId: number | null; efectoMayor: string; clase: string }[] };
type RepB = { libroConAsientoFueraDeBancosTotal: string; alertas: string[]; desde: string; hasta: string; auxiliarNeto: string; auxiliarSinAsiento: string; mayorNeto: string | null; diferencia: string | null; mayorSinLibro: { categoria: string; monto: string; asientos: number }[]; mayorSinLibroTotal: string; residuoNoExplicado: string | null; estado: string; aviso: string;
  porCuenta: { cuentaBancariaId: number; banco: string; alias: string; ingresos: string; egresos: string; neto: string; sinAsiento: string; lineas: number }[]; trazabilidad: { cuentaBancariaId: number; documento: string | null; clave: string; monto: string; asientoId: number | null }[] };
const Resumen = ({ titulo, filas }: { titulo: string; filas: (readonly [string, string])[] }) => <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">{titulo}</caption><tbody>
  {filas.map(([k, v]) => <tr key={k} className="border-t border-[var(--border)]"><th scope="row" className="p-2 font-normal">{k}</th><td className={CLASE_NUM}>{v}</td></tr>)}</tbody></table></div>;

/** B08 — Auxiliar de CxP (antigüedad de saldos) frente al Mayor de Proveedores, con totales por proveedor y trazabilidad a la obligación contabilizada. */
function ProveedoresMayor({ ctx }: { ctx: ContextoLab }) {
  const [d, setD] = useState<RepP | null>(null), [error, setError] = useState(""), url = `${ctx.raiz}/reportes-lab/proveedores-mayor?${ctx.q}`;
  const cargar = useCallback(() => { setError(""); api(url).then(x => setD(x.reporte)).catch(e => { setD(null); setError(e.message); }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <p className="print:hidden"><a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a> <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></p>
    {d && <><p>Estado: <strong>{d.estado}</strong>. {d.aviso}</p>
      <p className="text-sm">Fórmula: {d.formula}</p>
      {d.alertas.length > 0 && <div role="alert" className="rounded border border-[var(--border)] p-3 text-sm"><strong>Alertas de integridad</strong><ul className="list-disc pl-5">{d.alertas.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
      <Resumen titulo="Proveedores (auxiliar de CxP) frente al Mayor" filas={[["Auxiliar de CxP", d.auxiliarCxp], ["Mayor de Proveedores", d.mayorProveedores ?? "—"], ["Diferencia", d.diferencia ?? "—"], ["Facturas con saldo sin obligación contabilizada", d.explicacion.facturasSinObligacion], ["Desembolsos a proveedores sin pago de CxP vinculado (efecto real en el Mayor)", d.explicacion.desembolsosSinPagoCxp], ["Pagos administrativos sin asiento (suman a la explicación)", d.explicacion.pagosAdministrativosSinAsiento], ["Devoluciones de anticipo sin asiento original (suman a la explicación)", d.explicacion.devolucionesAnticipoSinAsientoOriginal], ["Desembolsos sin pago y sin asiento (NO explican; incidente)", d.explicacion.desembolsosSinPagoSinAsiento], ["Pagos con desembolso inconsistente (NO explican; quedan en el residuo)", d.explicacion.pagosVinculadosInconsistentes], ["Residuo no explicado", d.residuoNoExplicado ?? "—"]]} />
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Totales por proveedor</caption><thead><tr>{["Proveedor", "Facturas", "Saldo", "Saldo sin obligación"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.porProveedor.map(p => <tr key={p.proveedorId} className="border-t border-[var(--border)]"><td className="p-2">{p.proveedor}</td><td className="p-2">{p.facturas}</td><td className={CLASE_NUM}>{p.saldo}</td><td className={CLASE_NUM}>{p.saldoSinObligacion}</td></tr>)}</tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Trazabilidad por factura</caption><thead><tr>{["Documento", "Saldo", "Asiento de la obligación"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.facturas.map(f => <tr key={f.facturaId} className="border-t border-[var(--border)]"><td className="p-2">{f.documento}</td><td className={CLASE_NUM}>{f.saldo}</td><td className="p-2">{f.obligacionAsientoId ? `#${f.obligacionAsientoId}` : "SIN OBLIGACIÓN"}</td></tr>)}</tbody></table></div>
      {d.desembolsosSinPago.length > 0 && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Desembolsos sin pago de CxP vinculado</caption><thead><tr>{["Voucher", "Proveedor", "Monto", "Asiento", "Efecto en el Mayor", "Clase"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.desembolsosSinPago.map(x => <tr key={x.desembolsoId} className="border-t border-[var(--border)]"><td className="p-2">{x.voucher ?? "—"}</td><td className="p-2">{x.proveedor}</td><td className={CLASE_NUM}>{x.monto}</td><td className="p-2">{x.asientoId ? `#${x.asientoId}` : "SIN ASIENTO"}</td><td className={CLASE_NUM}>{x.efectoMayor}</td><td className="p-2">{x.clase}</td></tr>)}</tbody></table></div>}</>}
  </div>;
}

/** B08 — Libro de bancos (auxiliar bancario) frente al movimiento del Mayor en BANCOS + TRÁNSITO BANCARIO, con totales por cuenta bancaria y trazabilidad a los asientos. */
function BancosMayor({ ctx }: { ctx: ContextoLab }) {
  const [desde, setDesde] = useState(""), [hasta, setHasta] = useState(""), [d, setD] = useState<RepB | null>(null), [error, setError] = useState("");
  const url = `${ctx.raiz}/reportes-lab/bancos-mayor?${ctx.q}${desde ? `&desde=${desde}` : ""}${hasta ? `&hasta=${hasta}` : ""}`;
  const cargar = useCallback(() => { setError(""); api(url).then(x => setD(x.reporte)).catch(e => { setD(null); setError(e.message); }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Desde <input aria-label="Desde (bancos vs Mayor)" type="date" className={CLASE_CAMPO} value={desde} onChange={e => setDesde(e.target.value)} /></label>
      <label>Hasta <input aria-label="Hasta (bancos vs Mayor)" type="date" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a> <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
    {d && <><p>Estado: <strong>{d.estado}</strong>. {d.aviso} Período {d.desde} a {d.hasta}.</p>
      {d.alertas.length > 0 && <div role="alert" className="rounded border border-[var(--border)] p-3 text-sm"><strong>Alertas de trazabilidad</strong><ul className="list-disc pl-5">{d.alertas.map((a, k) => <li key={k}>{a}</li>)}</ul></div>}
      <Resumen titulo="Bancos (libro) frente al Mayor" filas={[["Auxiliar: libro de bancos (neto)", d.auxiliarNeto], ["Auxiliar sin asiento", d.auxiliarSinAsiento], ["Auxiliar con asiento que no mueve Bancos/Tránsito", d.libroConAsientoFueraDeBancosTotal], ["Mayor: BANCOS + TRÁNSITO (neto)", d.mayorNeto ?? "—"], ["Diferencia", d.diferencia ?? "—"], ["Mayor sin libro", d.mayorSinLibroTotal], ["Residuo no explicado", d.residuoNoExplicado ?? "—"]]} />
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Mayor sin libro por origen</caption><thead><tr>{["Origen", "Asientos", "Monto"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.mayorSinLibro.map(x => <tr key={x.categoria} className="border-t border-[var(--border)]"><td className="p-2">{x.categoria}</td><td className="p-2">{x.asientos}</td><td className={CLASE_NUM}>{x.monto}</td></tr>)}</tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Totales por cuenta bancaria</caption><thead><tr>{["Cuenta", "Ingresos", "Egresos", "Neto", "Sin asiento", "Líneas"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.porCuenta.map(x => <tr key={x.cuentaBancariaId} className="border-t border-[var(--border)]"><td className="p-2">{x.banco} · {x.alias}</td><td className={CLASE_NUM}>{x.ingresos}</td><td className={CLASE_NUM}>{x.egresos}</td><td className={CLASE_NUM}>{x.neto}</td><td className={CLASE_NUM}>{x.sinAsiento}</td><td className="p-2">{x.lineas}</td></tr>)}</tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Trazabilidad a documentos y asientos</caption><thead><tr>{["Cuenta", "Documento", "Clave", "Monto", "Asiento"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.trazabilidad.map((t, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{t.cuentaBancariaId}</td><td className="p-2">{t.documento ?? "—"}</td><td className="p-2">{t.clave}</td><td className={CLASE_NUM}>{t.monto}</td><td className="p-2">{t.asientoId ? `#${t.asientoId}` : "SIN ASIENTO"}</td></tr>)}</tbody></table></div></>}
  </div>;
}

type RepCV = { desde: string; hasta: string; ventas: { documentos: number; base: string; iva: string; total: string }; compras: { documentos: number; base: string; iva: string; total: string }; ivaNeto: string; ivaNetoSentido: string; aviso: string;
  porMes: { mes: string; ventas: string; compras: string; ivaVentas: string; ivaCompras: string }[]; porTercero: { libro: string; tercero: string; documentos: number; total: string }[]; documentos: { libro: string; documentoId: number; documento: string; fecha: string; tercero: string; base: string; iva: string; total: string; asientoId: number | null }[]; sinAsiento: { ventas: number; compras: number }; comprasExcluidasSinMoneda: number };

/** Reporte unificado de compras y ventas (GTQ): base, IVA y total por libro, IVA neto, totales por mes y tercero, y trazabilidad al asiento. */
function ComprasVentas({ ctx }: { ctx: ContextoLab }) {
  const [desde, setDesde] = useState(""), [hasta, setHasta] = useState(""), [d, setD] = useState<RepCV | null>(null), [error, setError] = useState("");
  const url = `${ctx.raiz}/reportes-lab/compras-ventas?${ctx.q}${desde ? `&desde=${desde}` : ""}${hasta ? `&hasta=${hasta}` : ""}`;
  const ultima = useRef(0);   // UAT-02: una respuesta tardía de un rango anterior no debe pisar la del rango vigente
  const cargar = useCallback(() => { setError(""); const n = ++ultima.current; api(url).then(x => { if (n === ultima.current) setD(x.reporte); }).catch(e => { if (n === ultima.current) { setD(null); setError(e.message); } }); }, [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Desde <input aria-label="Desde (compras y ventas)" type="date" className={CLASE_CAMPO} value={desde} onChange={e => setDesde(e.target.value)} /></label>
      <label>Hasta <input aria-label="Hasta (compras y ventas)" type="date" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar CSV</a> <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
    {d && <><p>Período {d.desde} a {d.hasta}. {d.aviso} Sin asiento: {d.sinAsiento.ventas} ventas, {d.sinAsiento.compras} compras. Compras sin moneda acreditada (excluidas): {d.comprasExcluidasSinMoneda}.</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Compras y ventas del período</caption><thead><tr>{["Libro", "Documentos", "Base", "IVA", "Total"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody><tr className="border-t border-[var(--border)]"><td className="p-2">Ventas</td><td className="p-2">{d.ventas.documentos}</td><td className={CLASE_NUM}>{d.ventas.base}</td><td className={CLASE_NUM}>{d.ventas.iva}</td><td className={CLASE_NUM}>{d.ventas.total}</td></tr>
          <tr className="border-t border-[var(--border)]"><td className="p-2">Compras</td><td className="p-2">{d.compras.documentos}</td><td className={CLASE_NUM}>{d.compras.base}</td><td className={CLASE_NUM}>{d.compras.iva}</td><td className={CLASE_NUM}>{d.compras.total}</td></tr>
          <tr className="border-t font-semibold"><td className="p-2" colSpan={3}>IVA neto ({d.ivaNetoSentido})</td><td className={CLASE_NUM}>{d.ivaNeto}</td><td /></tr></tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Totales por mes</caption><thead><tr>{["Mes", "Ventas", "Compras", "IVA ventas", "IVA compras"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.porMes.map(m => <tr key={m.mes} className="border-t border-[var(--border)]"><td className="p-2">{m.mes}</td><td className={CLASE_NUM}>{m.ventas}</td><td className={CLASE_NUM}>{m.compras}</td><td className={CLASE_NUM}>{m.ivaVentas}</td><td className={CLASE_NUM}>{m.ivaCompras}</td></tr>)}</tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Trazabilidad por documento</caption><thead><tr>{["Libro", "Documento", "Fecha", "Tercero", "Base", "IVA", "Total", "Asiento"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.documentos.map(x => <tr key={`${x.libro}${x.documentoId}`} className="border-t border-[var(--border)]"><td className="p-2">{x.libro}</td><td className="p-2">{x.documento}</td><td className="p-2">{x.fecha}</td><td className="p-2">{x.tercero}</td><td className={CLASE_NUM}>{x.base}</td><td className={CLASE_NUM}>{x.iva}</td><td className={CLASE_NUM}>{x.total}</td><td className="p-2">{x.asientoId ? `#${x.asientoId}` : "SIN ASIENTO"}</td></tr>)}</tbody></table></div></>}
  </div>;
}

type Traza = { asiento: { id: number; numero: string; fecha: string; glosa: string | null; estado: string }; lineas: { cuentaId: number; codigo: string; nombre: string; debe: string; haber: string; rolControl: string | null }[]; totales: { debe: string; haber: string; cuadra: boolean }; origen: { clase: string; escritorPropietario: string | null; evento: { tipo: string } | null; documento: { tipo: string; referencia: string; estado: string | null } | null }; reversaA: { numero: string } | null; reversadoPor: { numero: string; fecha: string; motivo: string } | null; reversible: { si: boolean; motivo: string | null } };

/** B20/B15: de un asiento a su documento de origen; reversión vinculada solo para partidas manuales (el resto se revierte por su escritor propietario). */
function Trazabilidad({ ctx }: { ctx: ContextoLab }) {
  const [ref, setRef] = useState(""), [d, setD] = useState<Traza | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [fecha, setFecha] = useState(""), [motivo, setMotivo] = useState("");
  const consultar = async (r: string, conservarAviso = false) => { setError(""); if (!conservarAviso) setOk(""); const t = r.trim(); if (!t) return; try { const x = await api(`${ctx.raiz}/estados/trazabilidad?${ctx.q}&${/^\d+$/.test(t) ? "asientoId" : "numero"}=${encodeURIComponent(t)}`); setD(x); } catch (e) { setD(null); setError((e as Error).message); } };
  const revertir = async () => { if (!d) return; setError(""); setOk(""); try { const x = await api(`${ctx.raiz}/estados/reversion?${ctx.q}`, { method: "POST", body: { asientoId: d.asiento.id, fecha, motivo } }); setOk(`Reversión registrada: asiento #${x.reversoAsientoId} (${x.numero}).`); await consultar(String(d.asiento.id), true); } catch (e) { setError((e as Error).message); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Asiento (id o número) <input aria-label="Asiento a trazar" className={CLASE_CAMPO} value={ref} onChange={e => setRef(e.target.value)} /></label><button className={CLASE_BOTON} onClick={() => consultar(ref)}>Trazar</button></div>
    {d && <><p>Asiento #{d.asiento.id} · {d.asiento.numero} · {d.asiento.fecha} · {d.asiento.glosa ?? "sin glosa"}. Origen: <strong>{d.origen.clase}</strong>{d.origen.escritorPropietario ? ` (${d.origen.escritorPropietario})` : ""}{d.origen.evento ? ` · evento ${d.origen.evento.tipo}` : ""}{d.origen.documento ? ` · documento: ${d.origen.documento.tipo} ${d.origen.documento.referencia}${d.origen.documento.estado ? ` (${d.origen.documento.estado})` : ""}` : ""}.
      {d.reversaA ? ` Reversa al asiento ${d.reversaA.numero}.` : ""}{d.reversadoPor ? ` Revertido por ${d.reversadoPor.numero} el ${d.reversadoPor.fecha}: ${d.reversadoPor.motivo}.` : ""}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Líneas del asiento</caption><thead><tr>{["Cuenta", "Nombre", "Debe", "Haber", "Control de terceros"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{d.lineas.map((l, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{l.codigo}</td><td className="p-2">{l.nombre}</td><td className={CLASE_NUM}>{l.debe}</td><td className={CLASE_NUM}>{l.haber}</td><td className="p-2">{l.rolControl ?? ""}</td></tr>)}
          <tr className="border-t font-semibold"><td className="p-2" colSpan={2}>Totales {d.totales.cuadra ? "(cuadra)" : "(NO cuadra)"}</td><td className={CLASE_NUM}>{d.totales.debe}</td><td className={CLASE_NUM}>{d.totales.haber}</td><td /></tr></tbody></table></div>
      {d.reversible.si ? <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Fecha de la reversión <input aria-label="Fecha de la reversión" type="date" className={CLASE_CAMPO} value={fecha} onChange={e => setFecha(e.target.value)} /></label>
        <label>Motivo (mín. 10 caracteres) <input aria-label="Motivo de la reversión" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label><button className={CLASE_BOTON} onClick={revertir}>Revertir partida manual</button></div>
        : <p>No reversible desde aquí: {d.reversible.motivo}</p>}</>}
  </div>;
}
