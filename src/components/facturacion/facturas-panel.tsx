"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { type LineaBorrador } from "@/components/facturacion/factura-borrador-form";
import { FacturaFormulario } from "@/components/facturacion/factura-formulario";
import { ConfirmacionesBancariasPanel } from "@/components/facturacion/confirmaciones-bancarias-panel";
import { BitacoraFacturaPanel } from "@/components/facturacion/bitacora-factura-panel";
import { RecuperarCertificacionLab } from "@/components/facturacion/recuperar-certificacion-lab";
import { EstablecimientoFacturaLab } from "@/components/facturacion/establecimiento-factura-lab";
import { parsearMontoCobro } from "@/lib/contabilidad/cxc/monto";
import {
  badgeAdminClase,
  badgeFinancieroClase,
  calcularTotalPaginas,
  detalleCorrespondeAFactura,
  esBorrador,
  esEmitida,
  interpretarError,
  etiquetaAnular,
  etiquetaTratamientoIva,
  formatearMonto,
  resumenTratamientoIva,
  puedeOfrecerAnular,
  puedeRegistrarOtroPago,
  validarEmision,
  type EstadoAdmin,
  type EstadoFinanciero,
} from "@/lib/facturacion/ui-logica";

/**
 * FACT-1-UI (Fase F/G/H/I/J/K) — Operaciones → Facturación clientes →
 * Facturas. Consume GET/PATCH /facturacion/facturas(/[id]) y los 3
 * endpoints de acción (emitir/anular/pagos) — NUNCA un PATCH directo de
 * estado_admin (eso solo lo hacen emitir/anular en el backend).
 */

type Factura = {
  id: number;
  clienteId: number;
  cliente: string;
  numeroFactura: string | null;
  fechaEmision: string | null;
  montoTotal: number;
  estadoAdmin: EstadoAdmin;
  observaciones: string | null;
  totalPagado: number;
  anticipoAplicado: number;
  compensado?: number;
  saldo: number;
  estadoFinanciero: EstadoFinanciero | null;
  // FACT-2 — desglose congelado (null en facturas anteriores a FACT-2).
  moneda: string;
  subtotal: number | null;
  iva: number | null;
  porcentajeIva: number | null;
  precioIncluyeIva: boolean | null;
  clienteNit: string | null;
};

type FacturaViajeLinea = {
  id: number; planId: number; codigo: string; fechaPlan: string; montoAsignado: number;
  descripcion: string | null; precioIncluyeIva: boolean | null; base: number | null; iva: number | null; total: number | null;
  origen: string | null; destino: string | null;
};
// FACT-4 — líneas de factura y decisiones de contabilidad congeladas (mismas formas que obtenerFactura).
type FacturaLineaDetalle = {
  id: number; orden: number; cantidad: number; descripcion: string; precioUnitario: number; valor: number;
  clasificacion: "SERVICIO" | "BIEN" | null; precioIncluyeIva: boolean | null; porcentajeIva: number | null;
  base: number | null; iva: number | null; total: number | null;
  viajes: { planId: number | null; codigo: string }[];
};
type ContabilidadFactura = {
  modeloLineas: boolean; entidadId: number | null; entidadNombre: string | null;
  condicionPago: "CREDITO" | "CONTADO" | null;
  cuentaBancaria: { cuentaBancariaId: number; banco: string; alias: string; referencia: string | null; entidadNombre: string } | null;
  retencionIva: { aplicadaPct: number; clientePct: number | null; monto: number };
  esquemaPendiente: boolean;
};
type PagoFactura = { id: number; fechaPago: string; monto: number; referencia: string | null; medioPago: string | null; observaciones: string | null; registradoPor: number; creadoEn: string };
type AnulacionFactura = { fecha: string; usuario: string | null };
type ClienteCat = { clienteId: number; nombre: string };

type Props = {
  slug: string;
  puedeEditar: boolean;
  puedeEmitir: boolean;
  puedeAnular: boolean;
  puedePagar: boolean;
  abrirFacturaId: number | null;
  onAbierta: () => void;
  onCambio: () => void;
};

const inputCls = "rounded border border-[var(--border)] bg-[var(--input)] px-2 py-1.5 text-sm text-[var(--text)]";
const linkCls = "text-[var(--accent)] hover:underline";
const PAGE_SIZE = 50;

export function FacturasPanel({ slug, puedeEditar, puedeEmitir, puedeAnular, puedePagar, abrirFacturaId, onAbierta, onCambio }: Props) {
  const [clientesCat, setClientesCat] = useState<ClienteCat[]>([]);
  useEffect(() => {
    fetch(`/api/empresas/${slug}/facturacion/facturas/catalogos`)
      .then((r) => r.json())
      .then((data) => setClientesCat((data.clientes ?? []) as ClienteCat[]))
      .catch(() => undefined);
  }, [slug]);

  const [fCliente, setFCliente] = useState("");
  const [fEstado, setFEstado] = useState("");
  const [fDesde, setFDesde] = useState("");
  const [fHasta, setFHasta] = useState("");

  const [facturas, setFacturas] = useState<Factura[]>([]);
  const [page, setPage] = useState(1);
  const [totalReal, setTotalReal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const filtrosQueryString = useCallback(() => {
    const p = new URLSearchParams();
    if (fCliente) p.set("clienteId", fCliente);
    if (fEstado) p.set("estadoAdmin", fEstado);
    if (fDesde) p.set("fechaDesde", fDesde);
    if (fHasta) p.set("fechaHasta", fHasta);
    return p;
  }, [fCliente, fEstado, fDesde, fHasta]);

  const cargar = useCallback(async (paginaSolicitada = 1) => {
    setLoading(true);
    setError("");
    try {
      const p = filtrosQueryString();
      p.set("page", String(paginaSolicitada));
      p.set("pageSize", String(PAGE_SIZE));
      const res = await fetch(`/api/empresas/${slug}/facturacion/facturas?${p.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error ?? "No se pudo cargar las facturas."); return; }
      setFacturas((data.facturas ?? []) as Factura[]);
      setTotalReal(Number(data.totalReal ?? 0));
      setPage(paginaSolicitada);
    } catch {
      setError("Error de conexión.");
    } finally {
      setLoading(false);
    }
  }, [slug, filtrosQueryString]);

  const [buscarTick, setBuscarTick] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buscarTick]);

  function buscar() { setBuscarTick((t) => t + 1); }
  function limpiarFiltros() {
    setFCliente(""); setFEstado(""); setFDesde(""); setFHasta("");
    setBuscarTick((t) => t + 1);
  }

  // --- Detalle expandible (Fase G) ---
  const [expandido, setExpandido] = useState<number | null>(null);
  const [detalle, setDetalle] = useState<{ factura: Factura; viajes: FacturaViajeLinea[]; pagos: PagoFactura[]; anulacion?: AnulacionFactura | null; lineas: FacturaLineaDetalle[]; contabilidad: ContabilidadFactura } | null>(null);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);
  const [editandoBorrador, setEditandoBorrador] = useState(false);
  const [confirmandoEmitir, setConfirmandoEmitir] = useState(false);
  const [emitNumero, setEmitNumero] = useState("");
  const [emitFecha, setEmitFecha] = useState("");
  const [emitiendo, setEmitiendo] = useState(false);
  const [errorEmitir, setErrorEmitir] = useState("");
  const [avisoCredito, setAvisoCredito] = useState<{facturaId:number;mensaje:string}|null>(null);
  const [confirmandoAnular, setConfirmandoAnular] = useState(false);
  const [motivoAnular, setMotivoAnular] = useState("");
  const [anulando, setAnulando] = useState(false);
  const [errorAnular, setErrorAnular] = useState("");
  const [requiereAnulacionFiscal, setRequiereAnulacionFiscal] = useState(false);
  const [avisoAnulacionFiscal, setAvisoAnulacionFiscal] = useState("");
  const [mostrarPago, setMostrarPago] = useState(false);
  const [pagoFecha, setPagoFecha] = useState("");
  const [pagoMonto, setPagoMonto] = useState("");
  const [pagoMedio, setPagoMedio] = useState("");
  const [pagoReferencia, setPagoReferencia] = useState("");
  const [pagoObs, setPagoObs] = useState("");
  const [registrandoPago, setRegistrandoPago] = useState(false);
  const [errorPago, setErrorPago] = useState("");

  // HOTFIX PRE-MERGE PR #114 (Hallazgo 2) — información financiera: el
  // detalle de UNA factura nunca puede seguir en pantalla mientras se
  // carga o falla la carga de OTRA. Doble defensa: (a) `setDetalle(null)`
  // ANTES del fetch, para que un fetch lento nunca deje ver el detalle
  // viejo bajo la fila nueva; (b) el render abajo vuelve a comprobar
  // `detalle.factura.id === f.id` antes de mostrar contenido, por si
  // dos aperturas se solapan en el tiempo.
  const [errorDetalle, setErrorDetalle] = useState("");

  const cargarDetalle = useCallback(async (facturaId: number) => {
    setDetalle(null);
    setErrorDetalle("");
    setCargandoDetalle(true);
    try {
      const res = await fetch(`/api/empresas/${slug}/facturacion/facturas/${facturaId}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.factura?.id === facturaId) {
        setDetalle(data);
      } else if (res.ok) {
        setErrorDetalle("La respuesta del servidor no corresponde a esta factura. Reintenta.");
      } else {
        setErrorDetalle(interpretarError(data, "No se pudo cargar el detalle de la factura."));
      }
    } catch {
      setErrorDetalle("Error de conexión al cargar el detalle.");
    } finally {
      setCargandoDetalle(false);
    }
  }, [slug]);

  const abrirDetalle = useCallback(async (facturaId: number) => {
    if (expandido === facturaId) { setExpandido(null); return; }
    setExpandido(facturaId);
    setEditandoBorrador(false);
    setConfirmandoEmitir(false);
    setConfirmandoAnular(false); setRequiereAnulacionFiscal(false); setAvisoAnulacionFiscal("");
    setMostrarPago(false);
    setErrorEmitir(""); setErrorAnular(""); setErrorPago("");
    await cargarDetalle(facturaId);
  }, [expandido, cargarDetalle]);

  // Cruce desde Viajes pendientes: al crear una factura, el padre pide
  // abrirla aquí directamente.
  useEffect(() => {
    if (abrirFacturaId == null) return;
    void (async () => {
      await cargar(1);
      setExpandido(abrirFacturaId);
      await cargarDetalle(abrirFacturaId);
      onAbierta();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abrirFacturaId]);

  async function refrescarDetalle(facturaId: number) {
    await cargarDetalle(facturaId);
    await cargar(page);
    onCambio();
  }

  async function emitir(facturaId: number) {
    // Fase I — validación de UI antes del POST (el backend sigue siendo
    // la autoridad final: valida de nuevo con el dato ya guardado si el
    // campo se deja vacío aquí).
    const numeroParaValidar = emitNumero.trim() || detalle?.factura.numeroFactura || "";
    const fechaParaValidar = emitFecha || detalle?.factura.fechaEmision || "";
    const errorValidacion = validarEmision(numeroParaValidar, fechaParaValidar);
    if (errorValidacion) { setErrorEmitir(errorValidacion); return; }
    setEmitiendo(true);
    setErrorEmitir("");
    setAvisoCredito(null);
    try {
      const res = await fetch(`/api/empresas/${slug}/facturacion/facturas/${facturaId}/emitir`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ numeroFactura: emitNumero.trim() || undefined, fechaEmision: emitFecha || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrorEmitir(interpretarError(data, "No se pudo emitir la factura.")); return; }
      setAvisoCredito(typeof data.advertenciaCredito === "string" ? {facturaId,mensaje:data.advertenciaCredito} : null);
      setConfirmandoEmitir(false);
      await refrescarDetalle(facturaId);
    } finally {
      setEmitiendo(false);
    }
  }

  async function anular(facturaId: number) {
    setAnulando(true);
    setErrorAnular("");
    try {
      const res = await fetch(`/api/empresas/${slug}/facturacion/facturas/${facturaId}/anular`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo: motivoAnular.trim() || undefined }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = interpretarError(data, "No se pudo anular la factura.");
        setRequiereAnulacionFiscal(/ANULACION_FISCAL_REQUERIDA/.test(msg));
        setErrorAnular(msg); return;
      }
      setConfirmandoAnular(false);
      setMotivoAnular("");
      await refrescarDetalle(facturaId);
    } finally {
      setAnulando(false);
    }
  }

  async function solicitarAnulacionFiscal(facturaId: number) {
    if (motivoAnular.trim().length < 5) { setErrorAnular("La anulación fiscal exige un motivo de al menos 5 caracteres."); return; }
    setAnulando(true);
    setErrorAnular(""); setAvisoAnulacionFiscal("");
    try {
      const res = await fetch(`/api/empresas/${slug}/facturacion/facturas/${facturaId}/anulacion-fiscal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo: motivoAnular.trim() }) });
      const data = await res.json().catch(() => ({}));
      if (res.status === 202) { setAvisoAnulacionFiscal(String((data as { mensaje?: string }).mensaje ?? "Anulación fiscal pendiente de confirmación.")); return; }
      if (!res.ok) { setErrorAnular(interpretarError(data, "No se pudo solicitar la anulación fiscal.")); return; }
      setConfirmandoAnular(false); setRequiereAnulacionFiscal(false); setMotivoAnular("");
      await refrescarDetalle(facturaId);
    } finally {
      setAnulando(false);
    }
  }

  async function registrarPago(facturaId: number) {
    const monto = parsearMontoCobro(pagoMonto);
    if (!pagoFecha || monto === null) { setErrorPago("Fecha y monto (mayor que cero) son obligatorios."); return; }
    setRegistrandoPago(true);
    setErrorPago("");
    try {
      const res = await fetch(`/api/empresas/${slug}/facturacion/facturas/${facturaId}/pagos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fechaPago: pagoFecha, monto,
          medioPago: pagoMedio.trim() || undefined,
          referencia: pagoReferencia.trim() || undefined,
          observaciones: pagoObs.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrorPago(interpretarError(data, "No se pudo registrar el pago.")); return; }
      setMostrarPago(false);
      setPagoFecha(""); setPagoMonto(""); setPagoMedio(""); setPagoReferencia(""); setPagoObs("");
      await refrescarDetalle(facturaId);
    } finally {
      setRegistrandoPago(false);
    }
  }

  const totalPaginas = calcularTotalPaginas(totalReal, PAGE_SIZE);

  return (
    <div className="space-y-3">
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
            Cliente
            <select className={inputCls} value={fCliente} onChange={(e) => setFCliente(e.target.value)}>
              <option value="">Todos</option>
              {clientesCat.map((c) => <option key={c.clienteId} value={c.clienteId}>{c.nombre}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
            Estado
            <select className={inputCls} value={fEstado} onChange={(e) => setFEstado(e.target.value)}>
              <option value="">Todos</option>
              <option value="Borrador">Borrador</option>
              <option value="Emitida">Emitida</option>
              <option value="Anulada">Anulada</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
            Fecha desde
            <input className={inputCls} type="date" value={fDesde} onChange={(e) => setFDesde(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
            Fecha hasta
            <input className={inputCls} type="date" value={fHasta} onChange={(e) => setFHasta(e.target.value)} />
          </label>
          <button type="button" className="rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white" onClick={buscar}>Buscar</button>
          <button type="button" className="rounded border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text)]" onClick={limpiarFiltros}>Limpiar filtros</button>
        </div>
      </section>

      {error ? <p className="text-sm text-rose-500">{error}</p> : null}

      <div className="table-scroll rounded-xl border border-[var(--border)]">
        <table className="min-w-[900px] w-full text-left text-sm">
          <thead className="bg-[var(--thead)] text-xs uppercase text-[var(--muted)]">
            <tr>
              <th className="px-2 py-2">Número</th>
              <th className="px-2 py-2">Cliente</th>
              <th className="px-2 py-2">Fecha emisión</th>
              <th className="px-2 py-2">Monto total</th>
              <th className="px-2 py-2">Cobrado</th>
              <th className="px-2 py-2">Anticipo aplicado</th>
              <th className="px-2 py-2">Saldo</th>
              <th className="px-2 py-2">Estado</th>
              <th className="px-2 py-2">Liquidación</th>
              <th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {facturas.map((f) => (
              <Fragment key={f.id}>
                <tr className="border-t border-[var(--border)] align-top">
                  <td className="px-2 py-1.5 font-mono text-xs">{f.numeroFactura ?? "—"}</td>
                  <td className="px-2 py-1.5 text-xs">{f.cliente}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-xs">{f.fechaEmision ?? "—"}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-xs">{formatearMonto(f.montoTotal, f.moneda)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-xs">{formatearMonto(f.totalPagado, f.moneda)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-xs">{formatearMonto(f.anticipoAplicado, f.moneda)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-xs">{formatearMonto(f.saldo, f.moneda)}</td>
                  <td className="px-2 py-1.5"><span className={`rounded-full px-2 py-0.5 text-[10px] font-medium text-white ${badgeAdminClase(f.estadoAdmin)}`}>{f.estadoAdmin}</span></td>
                  <td className="px-2 py-1.5"><span className={`rounded-full px-2 py-0.5 text-[10px] font-medium text-white ${badgeFinancieroClase(f.estadoFinanciero)}`}>{f.estadoFinanciero === "Cobrado" ? "Liquidada" : f.estadoFinanciero === "Pago parcial" ? "Parcial" : f.estadoFinanciero === "Sin pagos" ? "Sin liquidar" : "—"}</span></td>
                  <td className="px-2 py-1.5"><button type="button" className={linkCls} onClick={() => void abrirDetalle(f.id)}>{expandido === f.id ? "Cerrar" : "Ver detalle"}</button></td>
                </tr>
                {expandido === f.id ? (
                  <tr className="border-t border-[var(--border)] bg-[var(--panel)]">
                    <td colSpan={10} className="px-3 py-3">
                      {cargandoDetalle ? (
                        <p className="text-xs text-[var(--muted)]">Cargando…</p>
                      ) : errorDetalle ? (
                        <div className="space-y-1.5 text-xs">
                          <p className="text-rose-500">{errorDetalle}</p>
                          <button type="button" className="rounded border border-[var(--border)] px-2.5 py-1 text-[var(--text)]" onClick={() => void cargarDetalle(f.id)}>
                            Reintentar
                          </button>
                        </div>
                      ) : !detalle || !detalleCorrespondeAFactura(detalle, f.id) ? (
                        // Segunda defensa: nunca mostrar contenido de OTRA
                        // factura si, por lo que sea, `detalle` quedó
                        // desalineado con la fila expandida.
                        <p className="text-xs text-[var(--muted)]">Cargando…</p>
                      ) : editandoBorrador ? (
                        <FacturaFormulario
                          slug={slug}
                          clienteId={detalle.factura.clienteId}
                          clienteNombre={detalle.factura.cliente}
                          facturaId={detalle.factura.id}
                          detalle={{
                            moneda: detalle.factura.moneda,
                            viajes: detalle.viajes.map((v) => ({ planId: v.planId, codigo: v.codigo, fechaPlan: v.fechaPlan, montoAsignado: v.montoAsignado, precioIncluyeIva: v.precioIncluyeIva, origen: v.origen, destino: v.destino })),
                            lineas: detalle.lineas,
                            contabilidad: detalle.contabilidad,
                          }}
                          lineasIniciales={detalle.viajes.map((v): LineaBorrador => ({ planId: v.planId, codigo: v.codigo, fechaPlan: v.fechaPlan, placa: null, tarifaComercial: null, montoAsignado: v.montoAsignado, precioIncluyeIva: v.precioIncluyeIva ?? true, moneda: detalle.factura.moneda }))}
                          numeroFacturaInicial={detalle.factura.numeroFactura}
                          fechaEmisionInicial={detalle.factura.fechaEmision}
                          observacionesInicial={detalle.factura.observaciones}
                          onGuardado={async () => { setEditandoBorrador(false); await refrescarDetalle(f.id); }}
                          onCancelar={() => setEditandoBorrador(false)}
                        />
                      ) : (
                        <div className="space-y-3">
                          <div className="grid gap-4 lg:grid-cols-3">
                            <div>
                              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">A. Datos</p>
                              <ul className="mt-1 space-y-0.5 text-xs text-[var(--text)]">
                                <li>Número: {detalle.factura.numeroFactura ?? "—"}</li>
                                <li>Cliente: {detalle.factura.cliente}</li>
                                <li>Fecha emisión: {detalle.factura.fechaEmision ?? "—"}</li>
                                <li>Estado: {detalle.factura.estadoAdmin}</li>
                                {detalle.factura.estadoAdmin === "Anulada" ? (
                                  <li className="font-semibold text-rose-600">
                                    Anulada{detalle.anulacion ? ` el ${detalle.anulacion.fecha}${detalle.anulacion.usuario ? ` por ${detalle.anulacion.usuario}` : ""}` : ""} · documento inmutable
                                  </li>
                                ) : null}
                                {detalle.factura.clienteNit ? <li>NIT: {detalle.factura.clienteNit}</li> : null}
                                {detalle.factura.subtotal != null && detalle.factura.iva != null ? (
                                  <>
                                    <li>Tratamiento de IVA: {resumenTratamientoIva(detalle.viajes.map((v) => v.precioIncluyeIva))}</li>
                                    <li>Subtotal: {formatearMonto(detalle.factura.subtotal, detalle.factura.moneda)}</li>
                                    <li>IVA{detalle.factura.porcentajeIva != null ? ` (${detalle.factura.porcentajeIva} %)` : ""}: {formatearMonto(detalle.factura.iva, detalle.factura.moneda)}</li>
                                  </>
                                ) : null}
                                {detalle.contabilidad?.condicionPago ? (
                                  <li>
                                    Condición de pago: {detalle.contabilidad.condicionPago === "CONTADO" ? "Contado" : "Crédito"}
                                    {detalle.contabilidad.cuentaBancaria ? ` · ${detalle.contabilidad.cuentaBancaria.banco} ${detalle.contabilidad.cuentaBancaria.alias}` : ""}
                                  </li>
                                ) : null}
                                {detalle.contabilidad?.entidadNombre ? <li>Entidad emisora: {detalle.contabilidad.entidadNombre}</li> : null}
                                {detalle.contabilidad?.modeloLineas ? (
                                  <li>
                                    Retención de IVA: {detalle.contabilidad.retencionIva.aplicadaPct} %
                                    {detalle.contabilidad.retencionIva.aplicadaPct ? ` · ${formatearMonto(detalle.contabilidad.retencionIva.monto, detalle.factura.moneda)}` : ""}
                                    {detalle.contabilidad.retencionIva.clientePct != null && detalle.contabilidad.retencionIva.clientePct !== detalle.contabilidad.retencionIva.aplicadaPct
                                      ? ` (configurada del cliente: ${detalle.contabilidad.retencionIva.clientePct} %)`
                                      : ""}
                                  </li>
                                ) : null}
                                <li>Monto total: {formatearMonto(detalle.factura.montoTotal, detalle.factura.moneda)}</li>
                                <li>Cobrado: {formatearMonto(detalle.factura.totalPagado, detalle.factura.moneda)}</li>
                                <li>Anticipo aplicado: {formatearMonto(detalle.factura.anticipoAplicado, detalle.factura.moneda)}</li>
                                {detalle.factura.compensado ? <li>Compensado (CxC/CxP): {formatearMonto(detalle.factura.compensado, detalle.factura.moneda)}</li> : null}
                                <li>Saldo: {formatearMonto(detalle.factura.saldo, detalle.factura.moneda)}</li>
                                <li>Estado de liquidación: {detalle.factura.estadoFinanciero === "Cobrado" ? "Liquidada" : detalle.factura.estadoFinanciero === "Pago parcial" ? "Parcial" : detalle.factura.estadoFinanciero === "Sin pagos" ? "Sin liquidar" : "—"}</li>
                                <li>Observaciones: {detalle.factura.observaciones ?? "—"}</li>
                              </ul>
                              {puedeEditar && esBorrador(detalle.factura.estadoAdmin) ? (
                                <button type="button" className="mt-2 rounded border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text)]" onClick={() => setEditandoBorrador(true)}>
                                  Editar borrador
                                </button>
                              ) : null}
                              <a
                                href={`/api/empresas/${slug}/facturacion/facturas/${detalle.factura.id}/pdf-demo`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-2 ml-2 inline-block rounded border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text)] hover:underline"
                                title={
                                  detalle.factura.estadoAdmin === "Anulada"
                                    ? "Representación de prueba con la marca ANULADA, desde el detalle conservado al anular. No es un documento fiscal."
                                    : "Representación de prueba para validar el formato. No es un documento fiscal."
                                }
                              >
                                Ver PDF demo
                              </a>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">B. {detalle.contabilidad?.modeloLineas ? "Líneas de factura y viajes" : "Viajes"}</p>
                              {detalle.contabilidad?.modeloLineas && detalle.lineas?.length ? (
                                <div className="table-scroll mt-1 rounded border border-[var(--border)]">
                                  <table className="min-w-full text-left text-[11px]">
                                    <thead className="bg-[var(--thead)] uppercase text-[var(--muted)]">
                                      <tr>
                                        <th className="px-1.5 py-1">Cant.</th>
                                        <th className="px-1.5 py-1">Descripción</th>
                                        <th className="px-1.5 py-1 text-right">Precio unit.</th>
                                        <th className="px-1.5 py-1 text-right">Valor</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {detalle.lineas.map((l) => (
                                        <tr key={l.id} className="border-t border-[var(--border)] align-top">
                                          <td className="px-1.5 py-1">{l.cantidad}</td>
                                          <td className="px-1.5 py-1">
                                            {l.descripcion}
                                            <span className="block text-[var(--muted)]">
                                              {l.clasificacion === "BIEN" ? "Bien" : "Servicio"} · {l.precioIncluyeIva == null ? "IVA —" : etiquetaTratamientoIva(l.precioIncluyeIva)} · Viajes: {l.viajes.map((v) => v.codigo).join(", ") || "—"}
                                            </span>
                                          </td>
                                          <td className="whitespace-nowrap px-1.5 py-1 text-right">{formatearMonto(l.precioUnitario, detalle.factura.moneda)}</td>
                                          <td className="whitespace-nowrap px-1.5 py-1 text-right">{formatearMonto(l.valor, detalle.factura.moneda)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ) : null}
                              <ul className="mt-1 space-y-0.5 text-xs text-[var(--text)]">
                                {detalle.viajes.map((v) => (
                                  <li key={v.id}>
                                    {v.codigo} · {v.fechaPlan} · {formatearMonto(v.montoAsignado, detalle.factura.moneda)}
                                    {v.descripcion ? <span className="block text-[var(--muted)]">{v.descripcion}</span> : null}
                                    {v.base != null && v.iva != null && v.total != null ? (
                                      <span className="block text-[var(--muted)]">
                                        {etiquetaTratamientoIva(v.precioIncluyeIva)} · Base {formatearMonto(v.base, detalle.factura.moneda)} · IVA {formatearMonto(v.iva, detalle.factura.moneda)} · Total {formatearMonto(v.total, detalle.factura.moneda)}
                                      </span>
                                    ) : null}
                                  </li>
                                ))}
                                {!detalle.viajes.length ? (
                                  <li className="text-[var(--muted)]">
                                    {detalle.factura.estadoAdmin === "Anulada"
                                      ? "Esta factura se anuló antes de que se conservara el histórico de sus viajes: no hay detalle disponible."
                                      : "Sin viajes."}
                                  </li>
                                ) : null}
                                {detalle.factura.estadoAdmin === "Anulada" && detalle.viajes.length ? (
                                  <li className="pt-1 text-[11px] text-[var(--muted)]">Detalle histórico conservado. Estos viajes quedaron libres y pueden facturarse de nuevo.</li>
                                ) : null}
                              </ul>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">C. Pagos</p>
                              <ul className="mt-1 space-y-0.5 text-xs text-[var(--text)]">
                                {detalle.pagos.map((pg) => (
                                  <li key={pg.id}>{pg.fechaPago} · {formatearMonto(pg.monto, detalle.factura.moneda)} {pg.medioPago ? `· ${pg.medioPago}` : ""} {pg.referencia ? `· ref. ${pg.referencia}` : ""}</li>
                                ))}
                                {!detalle.pagos.length ? <li className="text-[var(--muted)]">Sin pagos registrados.</li> : null}
                              </ul>
                            </div>
                          </div>

                          {/* Fase I: emitir — solo Borrador */}
                          {avisoCredito?.facturaId === f.id ? <p role="status" className="text-amber-600">{avisoCredito.mensaje}</p> : null}
                          {puedeEmitir && esBorrador(detalle.factura.estadoAdmin) ? (
                            confirmandoEmitir ? (
                              <div className="space-y-1.5 rounded border border-sky-700/60 bg-sky-950/10 p-2 text-xs">
                                <p className="font-semibold text-sky-700">Confirmar emisión</p>
                                <ul className="grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
                                  <li>Cliente: {detalle.factura.cliente}</li>
                                  <li>Viajes: {detalle.viajes.length}</li>
                                  <li>Total: {formatearMonto(detalle.factura.montoTotal, detalle.factura.moneda)}</li>
                                </ul>
                                <div className="grid gap-2 sm:grid-cols-2">
                                  <label className="flex flex-col gap-1">
                                    Número de factura
                                    <input className={inputCls} value={emitNumero} onChange={(e) => setEmitNumero(e.target.value)} placeholder={detalle.factura.numeroFactura ?? "Requerido"} />
                                  </label>
                                  <label className="flex flex-col gap-1">
                                    Fecha de emisión
                                    <input className={inputCls} type="date" value={emitFecha} onChange={(e) => setEmitFecha(e.target.value)} placeholder={detalle.factura.fechaEmision ?? "Requerida"} />
                                  </label>
                                </div>
                                {errorEmitir ? <p className="text-rose-500">{errorEmitir}</p> : null}
                                <div className="flex gap-2 pt-1">
                                  <button type="button" disabled={emitiendo} className="rounded bg-sky-600 px-2.5 py-1 font-medium text-white disabled:opacity-50" onClick={() => void emitir(f.id)}>
                                    {emitiendo ? "Emitiendo…" : "Confirmar emisión"}
                                  </button>
                                  <button type="button" disabled={emitiendo} className="rounded border border-[var(--border)] px-2.5 py-1 text-[var(--text)]" onClick={() => { setConfirmandoEmitir(false); setErrorEmitir(""); }}>Cancelar</button>
                                </div>
                              </div>
                            ) : (
                              <button type="button" className="rounded bg-sky-600 px-2.5 py-1 text-xs font-medium text-white" onClick={() => { setConfirmandoEmitir(true); setEmitNumero(detalle.factura.numeroFactura ?? ""); setEmitFecha(detalle.factura.fechaEmision ?? ""); }}>
                                Emitir factura
                              </button>
                            )
                          ) : null}

                          <ConfirmacionesBancariasPanel key={`${slug}:${f.id}`} slug={slug} facturaId={f.id} />
                          <EstablecimientoFacturaLab key={`est:${slug}:${f.id}:${detalle.factura.estadoAdmin}`} slug={slug} facturaId={f.id} entidadId={detalle.contabilidad?.entidadId ?? null} borrador={esBorrador(detalle.factura.estadoAdmin)} />
                          {esEmitida(detalle.factura.estadoAdmin) ? <RecuperarCertificacionLab key={`rec:${slug}:${f.id}`} slug={slug} facturaId={f.id} onCambio={() => void refrescarDetalle(f.id)} /> : null}
                          <BitacoraFacturaPanel key={`bit:${slug}:${f.id}`} slug={slug} facturaId={f.id} />
                          {/* Fase J: pagos — solo Emitida. HOTFIX PR #114
                              (Hallazgo 3): con saldo 0 no se ofrece registrar
                              otro pago (acción imposible) — se informa
                              "Factura liquidada" en su lugar. */}
                          {esEmitida(detalle.factura.estadoAdmin) ? (
                            <div>
                              <p className="mb-1 text-xs text-[var(--muted)]">Saldo actual: <span className="font-medium text-[var(--text)]">{formatearMonto(detalle.factura.saldo, detalle.factura.moneda)}</span></p>
                              {puedePagar && puedeRegistrarOtroPago(detalle.factura.estadoAdmin, detalle.factura.saldo) ? (
                                mostrarPago ? (
                                  <div className="space-y-1.5 rounded border border-[var(--border)] p-2 text-xs">
                                    <div className="grid gap-2 sm:grid-cols-2">
                                      <label className="flex flex-col gap-1">Fecha de pago<input className={inputCls} type="date" value={pagoFecha} onChange={(e) => setPagoFecha(e.target.value)} /></label>
                                      <label className="flex flex-col gap-1">Monto<input className={inputCls} type="text" inputMode="decimal" autoComplete="off" placeholder="2,000.00" value={pagoMonto} onChange={(e) => setPagoMonto(e.target.value)} /></label>
                                      <label className="flex flex-col gap-1">Medio de pago<input className={inputCls} value={pagoMedio} onChange={(e) => setPagoMedio(e.target.value)} /></label>
                                      <label className="flex flex-col gap-1">Referencia<input className={inputCls} value={pagoReferencia} onChange={(e) => setPagoReferencia(e.target.value)} /></label>
                                      <label className="flex flex-col gap-1 sm:col-span-2">Observaciones<input className={inputCls} value={pagoObs} onChange={(e) => setPagoObs(e.target.value)} /></label>
                                    </div>
                                    {errorPago ? <p className="text-rose-500">{errorPago}</p> : null}
                                    <div className="flex gap-2 pt-1">
                                      <button type="button" disabled={registrandoPago || parsearMontoCobro(pagoMonto) === null || !pagoFecha} className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white disabled:opacity-50" onClick={() => void registrarPago(f.id)}>
                                        {registrandoPago ? "Registrando…" : "Guardar pago"}
                                      </button>
                                      <button type="button" disabled={registrandoPago} className="rounded border border-[var(--border)] px-2.5 py-1 text-[var(--text)]" onClick={() => { setMostrarPago(false); setErrorPago(""); }}>Cancelar</button>
                                    </div>
                                  </div>
                                ) : (
                                  <button type="button" className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white" onClick={() => setMostrarPago(true)}>Registrar pago</button>
                                )
                              ) : detalle.factura.saldo <= 0 ? (
                                <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-medium text-white">Factura liquidada</span>
                              ) : null}
                            </div>
                          ) : null}

                          {/* Fase K: anular — Borrador o Emitida, nunca ya Anulada */}
                          {puedeAnular && puedeOfrecerAnular(detalle.factura.estadoAdmin) ? (
                            confirmandoAnular ? (
                              <div className="space-y-1.5 rounded border border-rose-700/60 bg-rose-950/10 p-2 text-xs">
                                <p className="font-semibold text-rose-600">Confirmar: {etiquetaAnular(detalle.factura.estadoAdmin).toLowerCase()}</p>
                                <p>Si la factura no tiene pagos, cobros ni anticipos aplicados, los viajes quedarán libres para volver a facturarse y la factura anulada conservará su detalle.</p>
                                <input type="text" maxLength={500} value={motivoAnular} onChange={(e) => setMotivoAnular(e.target.value)} placeholder="Motivo de la anulación (opcional, queda en la bitácora)" aria-label="Motivo de la anulación" className="w-full rounded border border-[var(--border)] bg-[var(--input)] p-1.5" />
                                {errorAnular ? <p className="text-rose-500" data-testid="anular-error">{errorAnular}</p> : null}
                                {avisoAnulacionFiscal ? <p className="text-amber-500" data-testid="anulacion-fiscal-pendiente">{avisoAnulacionFiscal}</p> : null}
                                <div className="flex gap-2 pt-1">
                                  {requiereAnulacionFiscal ? (
                                    <button type="button" data-testid="anulacion-fiscal-solicitar" disabled={anulando} className="rounded bg-amber-600 px-2.5 py-1 font-medium text-white disabled:opacity-50" onClick={() => void solicitarAnulacionFiscal(f.id)}>
                                      {anulando ? "Solicitando…" : "Solicitar anulación fiscal"}
                                    </button>
                                  ) : null}
                                  <button type="button" disabled={anulando} className="rounded bg-rose-600 px-2.5 py-1 font-medium text-white disabled:opacity-50" onClick={() => void anular(f.id)}>
                                    {anulando ? "Anulando…" : "Confirmar anulación"}
                                  </button>
                                  <button type="button" disabled={anulando} className="rounded border border-[var(--border)] px-2.5 py-1 text-[var(--text)]" onClick={() => { setConfirmandoAnular(false); setErrorAnular(""); }}>Cancelar</button>
                                </div>
                              </div>
                            ) : (
                              <button type="button" className="text-xs text-rose-500 hover:underline" onClick={() => setConfirmandoAnular(true)}>{etiquetaAnular(detalle.factura.estadoAdmin)}</button>
                            )
                          ) : null}
                        </div>
                      )}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
            {!facturas.length && !loading ? (
              <tr><td colSpan={10} className="px-3 py-4 text-center text-sm text-[var(--muted)]">Sin facturas con estos filtros.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
        <span>{totalReal ? `${totalReal} factura(s)` : loading ? "Cargando…" : "Sin facturas con estos filtros."}</span>
        <div className="flex gap-2">
          <button type="button" className="rounded border border-[var(--border)] px-2.5 py-1 text-[var(--text)] disabled:opacity-40" disabled={loading || page <= 1} onClick={() => void cargar(page - 1)}>← Anterior</button>
          <span className="px-1 py-1">Página {page} de {totalPaginas}</span>
          <button type="button" className="rounded border border-[var(--border)] px-2.5 py-1 text-[var(--text)] disabled:opacity-40" disabled={loading || page >= totalPaginas} onClick={() => void cargar(page + 1)}>Siguiente →</button>
        </div>
      </div>
    </div>
  );
}
