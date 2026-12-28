"use client";
import { type GrupoPestanas } from "./pestanas-agrupadas";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";
import { CxpOperacionesPanel } from "./cxp-operaciones-panel";
import { CxpProgramacionPanel } from "./cxp-programacion-panel";
import { OrdenesCompraPanel } from "./ordenes-compra-panel";
import { PoliticasAutorizacionPanel } from "./politicas-autorizacion-panel";
import { SegregacionPanel } from "./segregacion-panel";
import { PartidasRecurrentesPanel } from "./partidas-recurrentes-panel";
import { CajaChicaPanel } from "./caja-chica-panel";
import { FacturacionRecurrentePanel } from "./facturacion-recurrente-panel";
import { EstablecimientosPanel } from "./establecimientos-panel";
import { DimensionesPanel } from "./dimensiones-panel";
import { RentabilidadPanel } from "./rentabilidad-panel";
import { InventarioPanel } from "./inventario-panel";
import { RecuperacionPanel } from "./recuperacion-panel";
import { GopPanel } from "./gop-panel";
import { FondosLiqPanel } from "./fondos-liq-panel";
import { CombustiblePanel } from "./combustible-panel";
import { RetencionesComprasPanel } from "./retenciones-compras-panel";
import { ObligacionesPanel } from "./obligaciones-panel";
import { CompraContadoPanel } from "./compra-contado-panel";
import { ReportesConfigurablesPanel } from "./reportes-configurables-panel";
import { ExpedienteCierrePanel } from "./expediente-cierre-panel";
import { EnvioDocumentosPanel } from "./envio-documentos-panel";
import { ConstanciasRetencionPanel } from "./constancias-retencion-panel";
import { ReglasFiscalesPanel } from "./reglas-fiscales-panel";
import { AutorizacionContenidoPanel } from "./autorizacion-contenido-panel";
import { CxpReportesPanel } from "./cxp-reportes-panel";

const TABS = ["Clasificación", "Documentos", "Configuración", "Compras", "Cuentas por pagar", "Programación de pagos", "Reglas fiscales", "Constancias de retención", "Envío de documentos", "Órdenes de compra", "Facturación recurrente", "Establecimientos", "Caja chica", "Partidas recurrentes", "Segregación", "Políticas de autorización", "Autorizaciones", "Reportes CxP", "Activos fijos", "Compra al contado", "Reportes configurables", "Expediente de cierre", "Departamentos y proyectos", "Rentabilidad", "Inventario inicial", "Recuperar certificación", "Gastos operativos", "Fondos y liquidaciones", "Combustible", "Retenciones en compras", "Obligaciones fiscales"] as const;
/** UAT-01 P1-5: las 31 pestañas se presentan por área; ninguna cambia de nombre ni de contenido. */
const GRUPOS_OPERACIONES: readonly GrupoPestanas[] = [
  { titulo: "Clasificación y documentos", tabs: ["Clasificación", "Documentos", "Configuración", "Envío de documentos", "Establecimientos", "Segregación"] },
  { titulo: "Compras y pagos", tabs: ["Compras", "Órdenes de compra", "Compra al contado", "Cuentas por pagar", "Programación de pagos", "Reportes CxP", "Retenciones en compras", "Gastos operativos", "Combustible", "Caja chica", "Fondos y liquidaciones"] },
  { titulo: "Fiscal", tabs: ["Reglas fiscales", "Constancias de retención", "Obligaciones fiscales"] },
  { titulo: "Autorizaciones", tabs: ["Políticas de autorización", "Autorizaciones", "Recuperar certificación"] },
  { titulo: "Planificación y análisis", tabs: ["Facturación recurrente", "Partidas recurrentes", "Activos fijos", "Inventario inicial", "Departamentos y proyectos", "Rentabilidad", "Reportes configurables", "Expediente de cierre"] },
];
const msg = (x: unknown) => (x as Error).message;
const hoy = () => new Date().toISOString().slice(0, 10);
type Punto = { id: string; modulo: string; nombre: string; clase: string; fuente: string; disparador: string; motivo: string; tipoEvento: string | null; decisionPendiente: string | null };
type Doc = { id: number; referencia: string; estado: string; monto: string | null; entidadFuente: number | null; situacion: string; eventoId: number | null };
type Etapa = { etapa: string; clase: string; estado: string; detalle: string };
type Conc = { hasta: string; aviso: string; costo: { registro: string; mayor: string; diferencia: string }; depreciacionAcumulada: { registro: string; mayor: string; diferencia: string }; activosSinReglaAprobada: unknown[]; conciliado: boolean };

export function OperacionesPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Operaciones → Contabilidad" tabs={TABS} grupos={GRUPOS_OPERACIONES} descripcion="Laboratorio con reglas SINTÉTICAS pendientes de aprobación del negocio. Solo los hechos económicos se contabilizan, uno por documento; solicitudes, reservas y movimientos administrativos no generan partida. Bloqueado fuera del laboratorio.">
    {(ctx, tab) => tab === "Clasificación" ? <Clasificacion ctx={ctx} /> : tab === "Documentos" ? <Documentos ctx={ctx} /> : tab === "Configuración" ? <Configuracion ctx={ctx} /> : tab === "Compras" ? <><Compras ctx={ctx} /><details data-testid="cc-integrado-compras" className="mt-4"><summary className="cursor-pointer font-semibold">Compra al contado (misma operación y mismo escritor que la pestaña «Compra al contado»)</summary><CompraContadoPanel ctx={ctx} /></details></> : tab === "Cuentas por pagar" ? <><CxpOperacionesPanel ctx={ctx} /><details data-testid="cc-integrado-cxp" className="mt-4"><summary className="cursor-pointer font-semibold">Compra al contado (misma operación y mismo escritor que la pestaña «Compra al contado»)</summary><CompraContadoPanel ctx={ctx} /></details></> : tab === "Programación de pagos" ? <CxpProgramacionPanel ctx={ctx} /> : tab === "Reglas fiscales" ? <ReglasFiscalesPanel ctx={ctx} /> : tab === "Constancias de retención" ? <ConstanciasRetencionPanel ctx={ctx} /> : tab === "Envío de documentos" ? <EnvioDocumentosPanel ctx={ctx} /> : tab === "Órdenes de compra" ? <OrdenesCompraPanel ctx={ctx} /> : tab === "Facturación recurrente" ? <FacturacionRecurrentePanel ctx={ctx} /> : tab === "Establecimientos" ? <EstablecimientosPanel ctx={ctx} /> : tab === "Caja chica" ? <CajaChicaPanel ctx={ctx} /> : tab === "Partidas recurrentes" ? <PartidasRecurrentesPanel ctx={ctx} /> : tab === "Segregación" ? <SegregacionPanel ctx={ctx} /> : tab === "Políticas de autorización" ? <PoliticasAutorizacionPanel ctx={ctx} /> : tab === "Autorizaciones" ? <AutorizacionContenidoPanel ctx={ctx} operaciones={["F06_PAGO_AUTORIZAR", "A10_REGLA_AUTORIZAR", "C02_OC_AUTORIZAR", "A14_POLITICA_AUTORIZAR", "GOP_CONTABILIZAR", "GOP_REVERSO"]} /> : tab === "Reportes CxP" ? <CxpReportesPanel ctx={ctx} /> : tab === "Compra al contado" ? <CompraContadoPanel ctx={ctx} /> : tab === "Reportes configurables" ? <ReportesConfigurablesPanel ctx={ctx} /> : tab === "Expediente de cierre" ? <ExpedienteCierrePanel ctx={ctx} /> : tab === "Departamentos y proyectos" ? <DimensionesPanel ctx={ctx} /> : tab === "Rentabilidad" ? <RentabilidadPanel ctx={ctx} /> : tab === "Inventario inicial" ? <InventarioPanel ctx={ctx} /> : tab === "Recuperar certificación" ? <RecuperacionPanel ctx={ctx} /> : tab === "Fondos y liquidaciones" ? <FondosLiqPanel ctx={ctx} /> : tab === "Gastos operativos" ? <GopPanel ctx={ctx} /> : tab === "Combustible" ? <CombustiblePanel ctx={ctx} /> : tab === "Retenciones en compras" ? <RetencionesComprasPanel ctx={ctx} /> : tab === "Obligaciones fiscales" ? <ObligacionesPanel ctx={ctx} /> : <ActivosFijos ctx={ctx} />}
  </LabShell>;
}

function Clasificacion({ ctx }: { ctx: ContextoLab }) {
  const [l, setL] = useState<Punto[]>([]), [error, setError] = useState("");
  useEffect(() => { api(`${ctx.raiz}/operaciones/catalogo?${ctx.q}`).then(d => setL(d.catalogo)).catch(e => setError(e.message)); }, [ctx.raiz, ctx.q]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Puntos de conexión con Contabilidad</caption>
      <thead><tr>{["Módulo", "Punto", "Clase", "Se contabiliza", "Motivo / decisión pendiente"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{l.map(p => <tr key={p.id} className="border-t border-[var(--border)]"><td className="p-2">{p.modulo}</td><td className="p-2">{p.nombre}</td><td className="p-2">{p.clase}</td><td className="p-2">{p.tipoEvento ? "Sí" : "No"}</td><td className="p-2">{p.decisionPendiente ?? p.motivo}</td></tr>)}</tbody></table></div></div>;
}

const TIPOS = [["OP_FONDO_LIQUIDADO", "Solicitudes de fondos liquidadas"], ["OP_VIATICO_LIQUIDADO", "Viáticos liquidados"], ["OP_VIATICO_REQ_LIQUIDADO", "Requerimientos de viáticos liquidados"], ["OP_CANECA_RECEPCION", "Recepciones de canecas"], ["OP_CANECA_VENTA_COSTO", "Salidas de canecas (costo de venta)"], ["OP_COMPRA_RECEPCION", "Compras recibidas"]] as const;
const TIPOS_CXP = [["CXP_OBLIGACION", "CxP: obligación con recepción"], ["CXP_OBLIGACION_DIRECTA", "CxP: obligación sin recepción"], ["CXP_OBLIGACION_RET", "CxP: obligación con retención (recepción, sintética)"], ["CXP_OBLIGACION_DIRECTA_RET", "CxP: obligación con retención (directa, sintética)"], ["CXP_NOTA_CREDITO_DIRECTA", "CxP: nota de crédito del proveedor"]] as const;
function Documentos({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones`, [tipo, setTipo] = useState<string>(TIPOS[0][0]), [d, setD] = useState<{ habilitada: boolean; documentos: Doc[] } | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [centro, setCentro] = useState(""), [motivo, setMotivo] = useState(""), [fecha, setFecha] = useState(hoy()), [confirmar, setConfirmar] = useState(false);
  const cargar = useCallback(() => api(`${base}/documentos?tipo=${tipo}&${ctx.q}`).then(x => { setD(x); setError(""); }).catch(e => { setD(null); setError(e.message); }), [base, tipo, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const contabilizar = (id: number) => async () => { setError(""); setOk(""); try { await api(`${base}/contabilizar?${ctx.q}`, { method: "POST", body: { tipoEvento: tipo, origenId: id, centroId: centro ? Number(centro) : undefined, confirmarEntidad: confirmar } }); await cargar(); setOk(`Documento ${id} contabilizado.`); } catch (x) { setError(msg(x)); } };
  const reversar = (id: number) => async () => { setError(""); setOk(""); try { await api(`${base}/reversar?${ctx.q}`, { method: "POST", body: { tipoEvento: tipo, origenId: id, fecha, motivo } }); await cargar(); setOk(`Documento ${id} reversado.`); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <div className="grid max-w-xl gap-2 print:hidden">
      <label>Tipo de documento <select className={CLASE_CAMPO} value={tipo} onChange={e => setTipo(e.target.value)}>{TIPOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      <label>Centro de costo (id, opcional) <input className={CLASE_CAMPO} value={centro} onChange={e => setCentro(e.target.value)} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={confirmar} onChange={e => setConfirmar(e.target.checked)} /> Confirmo que el documento pertenece a esta entidad</label>
      <label>Fecha del reverso <input type="date" className={CLASE_CAMPO} value={fecha} onChange={e => setFecha(e.target.value)} /></label>
      <label>Motivo del reverso <input className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    </div>
    {d && <p role="status">{d.habilitada ? "Contabilización habilitada para esta entidad." : "Contabilización NO habilitada para esta entidad."}</p>}
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Documentos fuente</caption>
      <thead><tr>{["Documento", "Estado", "Monto", "Situación", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.documentos.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.referencia}</td><td className="p-2">{x.estado}</td><td className={`p-2 ${CLASE_NUM}`}>{x.monto ?? "—"}</td><td className="p-2">{x.situacion}</td>
        <td className="p-2">{x.situacion === "PENDIENTE" && <button type="button" className={CLASE_BOTON} aria-label={`Contabilizar ${x.referencia}`} onClick={contabilizar(x.id)}>Contabilizar</button>}{x.situacion === "CONTABILIZADO" && <button type="button" className={CLASE_BOTON} aria-label={`Reversar ${x.referencia}`} onClick={reversar(x.id)}>Reversar</button>}</td></tr>)}
        {d && !d.documentos.length && <tr><td className="p-2" colSpan={5}>Sin documentos.</td></tr>}</tbody></table></div></div>;
}

function Configuracion({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones`, [roles, setRoles] = useState<{ rol: string; cuenta: string | null }[]>([]), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ rol: "GASTOS_OPERATIVOS", cuentaId: "" }), [tipo, setTipo] = useState<string>(TIPOS[0][0]);
  const cargar = useCallback(() => api(`${base}/roles?${ctx.q}`).then(d => setRoles(d.roles)).catch(e => setError(e.message)), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (x) { setError(msg(x)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <button type="button" className={CLASE_BOTON} onClick={run(() => api(`${base}/reglas-sinteticas?${ctx.q}`, { method: "POST", body: {} }), "Reglas sintéticas sembradas (no aprobadas).")}>Sembrar reglas sintéticas</button>
      <label>Operación <select aria-label="Operación a habilitar" className={CLASE_CAMPO} value={tipo} onChange={e => setTipo(e.target.value)}>{[...TIPOS, ...TIPOS_CXP].map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      <button type="button" className={CLASE_BOTON} onClick={run(() => api(`${base}/habilitar?${ctx.q}`, { method: "PUT", body: { tipoEvento: tipo, habilitada: true } }), "Operación habilitada.")}>Habilitar</button>
      <button type="button" className={CLASE_BOTON} onClick={run(() => api(`${base}/habilitar?${ctx.q}`, { method: "PUT", body: { tipoEvento: tipo, habilitada: false } }), "Operación deshabilitada.")}>Deshabilitar</button>
    </div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Asignar cuenta a rol" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/roles/${f.rol}?${ctx.q}`, { method: "PUT", body: { cuentaId: Number(f.cuentaId) } }), `Rol ${f.rol} asignado.`)(); }}>
      <label>Rol <select aria-label="Rol" className={CLASE_CAMPO} value={f.rol} onChange={e => setF({ ...f, rol: e.target.value })}>{roles.map(r => <option key={r.rol}>{r.rol}</option>)}</select></label>
      <label>Id de la cuenta <input className={CLASE_CAMPO} value={f.cuentaId} onChange={e => setF({ ...f, cuentaId: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Asignar cuenta</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Roles contables de operaciones</caption>
      <thead><tr>{["Rol", "Cuenta"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{roles.map(r => <tr key={r.rol} className="border-t border-[var(--border)]"><td className="p-2">{r.rol}</td><td className="p-2">{r.cuenta ?? "Sin asignar"}</td></tr>)}</tbody></table></div></div>;
}

function Compras({ ctx }: { ctx: ContextoLab }) {
  const [linea, setLinea] = useState(""), [t, setT] = useState<{ completas: number; aviso: string; etapas: Etapa[] } | null>(null), [error, setError] = useState("");
  const consultar = async (e: React.FormEvent) => { e.preventDefault(); setError(""); try { const d = await api(`${ctx.raiz}/operaciones/compras/trazabilidad?linea=${encodeURIComponent(linea)}&${ctx.q}`); setT(d.trazabilidad); } catch (x) { setT(null); setError(msg(x)); } };
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <form className="flex flex-wrap items-end gap-2 print:hidden" onSubmit={consultar} aria-label="Trazabilidad de compra"><label>Línea de compra (id) <input className={CLASE_CAMPO} value={linea} onChange={e => setLinea(e.target.value)} required /></label><button className={CLASE_BOTON} type="submit">Consultar trazabilidad</button></form>
    {t && <div className="space-y-2"><p role="status">{t.completas} de {t.etapas.length} etapas completas. {t.aviso}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Solicitud → recepción → documento → CxP → Tesorería</caption>
        <thead><tr>{["Etapa", "Clase", "Estado", "Detalle"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{t.etapas.map(e => <tr key={e.etapa} className="border-t border-[var(--border)]"><td className="p-2">{e.etapa}</td><td className="p-2">{e.clase}</td><td className="p-2">{e.estado}</td><td className="p-2">{e.detalle}</td></tr>)}</tbody></table></div></div>}</div>;
}

function ActivosFijos({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/activos`, [error, setError] = useState(""), [ok, setOk] = useState(""), [c, setC] = useState<Conc | null>(null);
  const [cat, setCat] = useState(""), [periodo, setPeriodo] = useState(hoy().slice(0, 7)), [baja, setBaja] = useState(""), [hasta, setHasta] = useState(hoy());
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); setOk(texto); } catch (x) { setError(msg(x)); } };
  const conciliar = async () => { setError(""); try { const d = await api(`${base}/conciliacion?hasta=${hasta}&${ctx.q}`); setC(d.conciliacion); } catch (x) { setC(null); setError(msg(x)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <div className="grid max-w-xl gap-2 print:hidden">
      <label>Categoría a aprobar para laboratorio <input className={CLASE_CAMPO} value={cat} onChange={e => setCat(e.target.value)} /></label>
      <button type="button" className={CLASE_BOTON} onClick={run(() => api(`${base}/aprobar-regla?${ctx.q}`, { method: "POST", body: { categoria: cat } }), `Regla de ${cat} aprobada solo para laboratorio.`)}>Aprobar regla (laboratorio)</button>
      <label>Período a depreciar <input className={CLASE_CAMPO} value={periodo} onChange={e => setPeriodo(e.target.value)} placeholder="AAAA-MM" /></label>
      <button type="button" className={CLASE_BOTON} onClick={run(() => api(`${base}/depreciar?${ctx.q}`, { method: "POST", body: { periodo } }), `Depreciación de ${periodo} contabilizada.`)}>Contabilizar depreciación</button>
      <label>Id del activo dado de baja <input className={CLASE_CAMPO} value={baja} onChange={e => setBaja(e.target.value)} /></label>
      <button type="button" className={CLASE_BOTON} disabled={!baja} onClick={run(() => api(`${base}/baja/${baja}?${ctx.q}`, { method: "POST", body: {} }), "Baja contabilizada.")}>Contabilizar baja</button>
      <label>Conciliar al <input type="date" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <button type="button" className={CLASE_BOTON} onClick={conciliar}>Conciliar con el Mayor</button>
    </div>
    {c && <div className="space-y-2"><p role="status">{c.conciliado ? "Conciliado: el registro de activos coincide con el Mayor." : "NO conciliado: hay diferencias."} {c.aviso}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Conciliación al {c.hasta}</caption>
        <thead><tr>{["Concepto", "Registro de activos", "Mayor", "Diferencia"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{([["Costo", c.costo], ["Depreciación acumulada", c.depreciacionAcumulada]] as const).map(([n, x]) => <tr key={n} className="border-t border-[var(--border)]"><td className="p-2">{n}</td><td className={`p-2 ${CLASE_NUM}`}>{x.registro}</td><td className={`p-2 ${CLASE_NUM}`}>{x.mayor}</td><td className={`p-2 ${CLASE_NUM}`}>{x.diferencia}</td></tr>)}</tbody></table></div></div>}</div>;
}
