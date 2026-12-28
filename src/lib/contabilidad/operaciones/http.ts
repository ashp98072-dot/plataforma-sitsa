import { huellaCierreContable, huellaReaperturaContable } from "@/lib/contabilidad/cierre-contable";
import { huellaReversoNotaParaAutorizar } from "@/lib/contabilidad/notas-reglas-fiscales-lab";
import { emitirAutorizacionContenidoLab, listarAutorizacionesContenidoLab, revocarAutorizacionContenidoLab } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { consultaFinancieraCajaLab, desvincularOrigenCajaLab, vincularOrigenCajaLab } from "@/lib/contabilidad/caja-chica-vinculos-lab";
import { asignarRolControladoLab, estadoRolesLab, inventarioRolesOperacionesLab, historialRolLab, huellaContenidoRevocacion, huellaContenidoRol, revocarRolControladoLab } from "@/lib/contabilidad/cuentas-rol-control-lab";
import { huellaContenidoAjuste, huellaContenidoReverso, listarAjustesLab, registrarAjusteLab, revertirAjusteLab } from "@/lib/contabilidad/ajustes-contables-lab";
import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "../ambito";
import { aprobarReglaLaboratorio, conciliarActivos, contabilizarBaja, depreciarPeriodo } from "../activos-presupuestos/contabilidad-activos";
import { cuerpo, idRuta, json, manejarError, NO_STORE } from "../http-comun";
import { contabilizarObligacionCxp, listarObligacionesCxp } from "../cxp/obligacion";
import { pagarFacturasConDesembolsoCxp } from "../cxp/pago-tesoreria";
import { huellaContenidoReversoDevolucion, acreditarDevolucionCompraLab, conciliarDevolucionesCompraLab, consultarDevolucionesCompraLab, declararDetalleCompraLab, registrarDevolucionCompraLab, revertirDevolucionCompraLab } from "../cxp/devolucion-compra";
import { listarNotasCreditoCxp, registrarNotaCreditoCxp } from "../cxp/nota-credito";
import { generarReporteCxp, reporteCxpAExcel } from "../cxp/reportes-cxp";
import { cerrarFondoLab, crearFondoLab, entregarAnticipoLab, liquidarAnticipoLab, listarCajaLab, registrarArqueoLab, registrarMovimientoCajaLab, reversarMovimientoCajaLab } from "@/lib/contabilidad/caja-chica-lab";
import { aprobarBorradorPartidaLab, cambiarEstadoPartidaRecurrenteLab, crearPartidaRecurrenteLab, descartarBorradorPartidaLab, generarBorradorPartidaLab, listarPartidasRecurrentesLab } from "@/lib/contabilidad/partidas-recurrentes-lab";
import { activarPoliticaLab, crearPoliticaLab, huellaPoliticaParaAutorizar, listarPoliticasLab, revocarPoliticaLab } from "@/lib/contabilidad/politicas-autorizacion-lab";
import { diagnosticarSegregacionLab } from "@/lib/contabilidad/segregacion-diagnostico-lab";
import { prepararCompraContadoNuevaLab, activarConfigContadoLab, autorizarCompraContadoLab, conciliarCompraContadoLab, ejecutarCompraContadoLab, listarContadoLab, prepararCompraContadoLab, proponerConfigContadoLab, revertirCompraContadoLab, revocarConfigContadoLab } from "@/lib/contabilidad/cxp/compra-contado-lab";
import { abrirExpedienteLab, actualizarItemExpedienteLab, cerrarExpedienteLab, capturarConciliacionesExpedienteLab, consultarExpedienteLab, enviarRevisionExpedienteLab, listarExpedientesLab, reabrirExpedienteLab, registrarDiferenciaExpedienteLab, resolverDiferenciaExpedienteLab, revisarExpedienteLab } from "@/lib/contabilidad/cierre-expediente-lab";
import { archivarPlantillaReporteLab, editarPlantillaReporteLab, ejecutarPlantillaReporteLab, ejecutarReporteConfigurableLab, guardarPlantillaReporteLab, listarPlantillasReporteLab, reporteConfigurableAExcel } from "@/lib/contabilidad/reportes/reportes-configurables-lab";
import { cambiarEstadoCatalogoInventarioLab, catalogoInventarioLab, crearItemInventarioLab, crearUbicacionInventarioLab, definirMetodoInventarioLab, entradaInventarioLab, existenciasInventarioLab, kardexInventarioLab, reversarMovimientoInventarioLab, salidaInventarioLab, trasladoInventarioLab } from "@/lib/contabilidad/inventario/inventario-lab";
import { asociarOrigenDimensionLab, cambiarEstadoDimensionLab, crearDimensionLab, editarDimensionLab, listarDimensionesLab, retirarOrigenDimensionLab } from "@/lib/contabilidad/dimensiones/dimensiones-lab";
import { csvRentabilidad, rentabilidadLab, xlsxRentabilidad } from "@/lib/contabilidad/rentabilidad/rentabilidad-lab";
import { listarDocumentosModuloLab, proponerDocumentoModuloLab, resolverDocumentoModuloLab } from "@/lib/contabilidad/gastos-operativos/documentos-modulo";
import { huellaFdlParaAutorizar, autorizarEntregaFdlLab, autorizarReintegroFdlLab, configurarFdlLab, liquidarFdlLab, listarFdlLab, solicitarPagoReintegroFdlLab, autorizarPagoReintegroFdlLab, registrarRespaldoFdlLab, reversarLiquidacionFdlLab, solicitarEntregaFdlLab } from "@/lib/contabilidad/fondos-liquidacion/fondos-liq-lab";
import { proponerAsociacionOrigenGopLab, resolverAsociacionOrigenGopLab, registrarEvidenciaGopLab, autorizarOperacionGopLab, cambiarEstadoConfigGopLab, confirmarEventoGopLab, contabilizarOperacionGopLab, crearConfigGopLab, huellaGopParaAutorizar, editarConfigGopLab, listarGopLab, reversarOperacionGopLab, solicitarOperacionGopLab } from "@/lib/contabilidad/gastos-operativos/gastos-op-lab";
import { activarConfigRetLab, configurarContabRetLab, huellaRetReversoParaAutorizar, configurarEntidadRetLab, constanciaRetLab, crearConfigRetLab, listarRetLab, previsualizarRetencionRetLab, registrarRetencionRetLab, reversarRetencionRetLab } from "@/lib/contabilidad/controles-lab/retenciones-compras-lab";
import { conciliarCombustibleReal, csvCombustibleReal, normalizarFiltrosCombReal, xlsxCombustibleReal } from "@/lib/contabilidad/controles-lab/combustible-real-lab";
import { anularEnlaceCombLab, configurarToleranciasCombLab, enlazarFacturaCombLab, listarCombLab, registrarConsumoCombLab } from "@/lib/contabilidad/controles-lab/combustible-lab";
import { csvFdlLab, csvGopLab, csvRetLab } from "@/lib/contabilidad/reportes-lab-csv";
import { agregarDocumentoOblLab, avanzarExpedienteOblLab, consultaPendienteOblLab, crearExpedienteOblLab, crearTipoOblLab, csvOblLab, listarOblLab } from "@/lib/contabilidad/controles-lab/obligaciones-lab";
import { consultarRecuperacionLab, recuperarCertificacionLab } from "@/lib/contabilidad/operaciones/recuperacion-lab";
import { asociarEstablecimientoFacturaLab, cambiarEstadoEstablecimientoLab, consultarEstablecimientoFacturaLab, crearEstablecimientoLab, editarEstablecimientoLab, listarEstablecimientosLab } from "@/lib/facturacion/establecimientos-lab";
import { cambiarEstadoRecurrenciaLab, crearRecurrenciaLab, generarBorradorPeriodoLab, ejecutarRecurrenciasLab, planificacionRecurrenciasLab, listarRecurrenciasLab, previsualizarPeriodoLab } from "../facturacion-recurrente-lab";
import { bandejaAutorizacionOc, firmarOcDesdeBandeja, crearOcLab, huellaOcParaAutorizar, listarOcLab, modificarOcLab, recibirOcLab, transicionarOcLab, vincularFacturaOcLab } from "../ordenes-compra-lab";
import { cancelarEnvioLab, listarEnviosLab, prepararEnvioLab, previsualizarEnvioLab, procesarEnvioLab } from "../envio-documentos-lab";
import { anularConstanciaLab, conciliarConstanciasLab, descargarConstanciaLab, emitirConstanciaLab, listarConstanciasLab } from "../constancias-retencion-lab";
import { anularReglaFiscalLab, aplicacionesDocumentoLab, autorizarReglaFiscalLab, crearReglaFiscalLab, fijarExigenciaReglaLab, huellaReglaParaAutorizar, listarReglasFiscalesLab, prevalidarReglasLab, revocarReglaFiscalLab } from "../reglas-fiscales-lab";
import { bandejaAutorizacionProgramaciones, firmarProgramacionDesdeBandeja, calendarioPagosCxp, crearProgramacionPagos, ejecutarLineaProgramacionLab, huellaProgramacionParaAutorizar, listarProgramacionesPagos, transicionarProgramacionPagos, vincularPagoProgramacion } from "../cxp/programacion-pagos";
import { trazabilidadCompra } from "./compras";
import { catalogoPublico, configurarRol, contabilizarOperacion, habilitarOperacion, listarDocumentos, reversarOperacion, rolesRequeridos, sembrarReglasSinteticas } from "./operaciones";

/** Operaciones empresariales → Contabilidad (MIL-ACEL-10, laboratorio). Empresa y usuario salen de la sesión; los importes los lee el servidor del documento; B1 revalidada dentro de cada transacción. */
export async function operacionesHttp(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  // CIERRE-03: las CONSULTAS (GET) toman el bloqueo de autorización B1 (revocación segura) y dos lecturas simultáneas pueden chocar (deadlock/espera) → «CONFLICTO» transitorio.
  // Reintento estrictamente acotado (3 intentos, solo GET y solo ese código); la autorización y sus bloqueos NO se tocan; escrituras jamás se reintentan aquí.
  let r = await operacionesHttpUna(req.clone(), slug, ruta);
  if (req.method !== "GET") return r;
  for (let i = 1; i < 3; i++) {
    const conflicto = r.status === 409 && (await r.clone().json().catch(() => null))?.codigo === "CONFLICTO";
    if (!conflicto) break;
    await new Promise(res => setTimeout(res, 40 * i + Math.floor(Math.random() * 40)));
    r = await operacionesHttpUna(req.clone(), slug, ruta);
  }
  return r;
}
async function operacionesHttpUna(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  const m = req.method, g = await requireTenantModulo(slug, "contabilidad", m !== "GET");
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!["entidad", "tipo", "hasta", "linea", "desde", "proveedor", "corte", "moneda", "formato", "rol", "factura", "facturaId", "id", "estado", "q", "vigenteEn", "itemId", "ubicacionId", "page", "configId"].includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const [a, b, c] = ruta;
    if (a === "catalogo" && m === "GET") return json({ catalogo: catalogoPublico() });
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id;
    if (a === "documentos" && m === "GET") return json(await listarDocumentos(e, ambito, sp.get("tipo")));
    if (a === "contabilizar" && m === "POST") { const x = await cuerpo(req); return json(await contabilizarOperacion(e, ambito, { tipoEvento: x.tipoEvento, origenId: x.origenId, centroId: x.centroId, confirmarEntidad: x.confirmarEntidad }), 201); }
    if (a === "reversar" && m === "POST") { const x = await cuerpo(req); return json(await reversarOperacion(e, ambito, { tipoEvento: x.tipoEvento, origenId: x.origenId, fecha: x.fecha, motivo: x.motivo })); }
    if (a === "habilitar" && m === "PUT") { const x = await cuerpo(req); return json(await habilitarOperacion(e, ambito, x.tipoEvento, x.habilitada)); }
    if (a === "reglas-sinteticas" && m === "POST") return json(await sembrarReglasSinteticas(e, ambito), 201);
    if (a === "roles" && m === "GET") return json({ roles: await rolesRequeridos(e, ambito) });
    if (a === "roles" && m === "PUT" && b) { const x = await cuerpo(req); return json(await configurarRol(e, ambito, b, x.cuentaId)); }
    if (a === "compras" && b === "trazabilidad" && m === "GET") return json({ trazabilidad: await trazabilidadCompra(e, ambito, sp.get("linea")) });
    if (a === "cxp" && b === "obligaciones" && m === "GET") return json({ obligaciones: await listarObligacionesCxp(e, ambito) });
    if (a === "cxp" && b === "obligacion" && m === "POST") { const x = await cuerpo(req); return json(await contabilizarObligacionCxp(e, ambito, { facturaId: x.facturaId, centroId: x.centroId, sinRecepcion: x.sinRecepcion }), 201); }
    if (a === "cxp" && b === "notas-credito" && m === "GET") return json({ notas: await listarNotasCreditoCxp(e, ambito) });
    if (a === "cxp" && b === "nota-credito" && m === "POST") { const x = await cuerpo(req); return json(await registrarNotaCreditoCxp(e, ambito, { facturaId: x.facturaId, fecha: x.fecha, monto: x.monto, serie: x.serie, numero: x.numero, motivo: x.motivo, claveIdempotencia: x.claveIdempotencia, centroId: x.centroId }), 201); }
    if (a === "cxp" && b === "pago-desembolso" && m === "POST") { const x = await cuerpo(req); return json(await pagarFacturasConDesembolsoCxp(e, ambito, { desembolsoId: x.desembolsoId, aplicaciones: x.aplicaciones, claveIdempotencia: x.claveIdempotencia, observaciones: x.observaciones }), 201); }
    if (a === "cxp" && b === "reporte" && m === "GET") {
      const r = await generarReporteCxp(e, ambito, sp.get("tipo"), { proveedorId: sp.get("proveedor"), desde: sp.get("desde"), hasta: sp.get("hasta"), corte: sp.get("corte"), moneda: sp.get("moneda") });
      if (sp.get("formato") === "xlsx") return new NextResponse(new Uint8Array(await reporteCxpAExcel(r)), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="cxp-${r.tipo}-entidad-${ambito.entidadId}.xlsx"`, "Cache-Control": "no-store" } });
      return json(r);
    }
    if (a === "cxp" && b === "programaciones" && m === "GET") return json({ programaciones: await listarProgramacionesPagos(e, ambito) });
    if (a === "cxp" && b === "calendario" && m === "GET") return json(await calendarioPagosCxp(e, ambito, { desde: sp.get("desde") ?? undefined, hasta: sp.get("hasta") ?? undefined }));
    if (a === "cxp" && b === "programacion" && m === "POST" && !c) { const x = await cuerpo(req); return json(await crearProgramacionPagos(e, ambito, { referencia: x.referencia, fechaProgramada: x.fechaProgramada, claveIdempotencia: x.claveIdempotencia, lineas: x.lineas }), 201); }
    if (a === "cxp" && b === "programacion" && c === "transicion" && m === "POST") { const x = await cuerpo(req); if (x.autorizadoPor !== undefined) throw new AccesoContable("El autorizador no se indica: la segunda persona emite su autorización desde su propia sesión.", 400); return json(await transicionarProgramacionPagos(e, ambito, { programacionId: x.programacionId, accion: x.accion, version: x.version, motivo: x.motivo, autorizacionId: x.autorizacionId, autorizacionesAdicionales: x.autorizacionesAdicionales, exigirContenido: true, vincularAutorizacion: x.vincularAutorizacion === true })); }
    if (a === "cxp" && b === "programacion" && c === "bandeja" && m === "GET") return json({ pendientes: await bandejaAutorizacionProgramaciones(e, ambito), usuarioActual: ambito.usuarioId });
    if (a === "cxp" && b === "programacion" && c === "firmar" && m === "POST") { const x = await cuerpo(req); return json(await firmarProgramacionDesdeBandeja(e, ambito, x.programacionId), 201); }
    if (a === "cxp" && b === "programacion" && c === "ejecutar-linea" && m === "POST") { const x = await cuerpo(req); return json(await ejecutarLineaProgramacionLab(e, ambito, { programacionId: x.programacionId, facturaId: x.facturaId, desembolsoId: x.desembolsoId }), 201); }
    if (a === "cxp" && b === "programacion" && c === "vincular-pago" && m === "POST") { const x = await cuerpo(req); return json(await vincularPagoProgramacion(e, ambito, { programacionId: x.programacionId, facturaId: x.facturaId, pagoId: x.pagoId })); }
    // MIL-CONSOL-12 C06: devoluciones de compra (laboratorio). Reverso autorizado por segunda persona; el autorizador nunca lo indica el cliente.
    if (a === "cxp" && b === "devoluciones" && c === "conciliacion" && m === "GET") return json(await conciliarDevolucionesCompraLab(e, ambito));
    if (a === "cxp" && b === "devoluciones" && !c && m === "GET") return json(await consultarDevolucionesCompraLab(e, ambito, Number(sp.get("factura"))));
    if (a === "cxp" && b === "devoluciones" && c === "detalle" && m === "POST") { const x = await cuerpo(req); return json(await declararDetalleCompraLab(e, ambito, { facturaId: x.facturaId, lineas: x.lineas }), 201); }
    if (a === "cxp" && b === "devoluciones" && !c && m === "POST") { const x = await cuerpo(req); return json(await registrarDevolucionCompraLab(e, ambito, { facturaId: x.facturaId, fecha: x.fecha, motivo: x.motivo, lineas: x.lineas, claveIdempotencia: x.claveIdempotencia }), 201); }
    if (a === "cxp" && b === "devoluciones" && c === "acreditar" && m === "POST") { const x = await cuerpo(req); return json(await acreditarDevolucionCompraLab(e, ambito, { devolucionId: x.devolucionId, serie: x.serie, numero: x.numero, fecha: x.fecha, centroId: x.centroId }), 201); }
    if (a === "cxp" && b === "devoluciones" && c === "revertir" && m === "POST") { const x = await cuerpo(req); if (x.autorizadoPor !== undefined) throw new AccesoContable("El autorizador no se indica: la segunda persona emite su autorización desde su propia sesión.", 400); return json(await revertirDevolucionCompraLab(e, ambito, { devolucionId: x.devolucionId, fecha: x.fecha, motivo: x.motivo, autorizacionId: x.autorizacionId ?? 0 })); }
    if (a === "ajustes" && !b && m === "GET") return json({ ajustes: await listarAjustesLab(e, ambito) });
    // MIL-CONSOL-11: el autorizador NUNCA lo indica el cliente; sale de una autorización emitida por la segunda persona desde su propia sesión.
    const sinAutorizadorCliente = (x: Record<string, unknown>) => { if (x.autorizadoPor !== undefined) throw new AccesoContable("El autorizador no se indica: la segunda persona emite su autorización desde su propia sesión.", 400); };
    if (a === "ajustes" && !b && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await registrarAjusteLab(e, g.session.username, ambito, { tipo: x.tipo, fecha: x.fecha, motivo: x.motivo, respaldoRef: x.respaldoRef, respaldoSha256: x.respaldoSha256, lineas: x.lineas, autorizacionId: x.autorizacionId ?? 0, autorizacionesAdicionales: x.autorizacionesAdicionales, clave: x.clave }), 201); }
    if (a === "ajustes" && b === "revertir" && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await revertirAjusteLab(e, g.session.username, ambito, { ajusteId: x.ajusteId, fecha: x.fecha, motivo: x.motivo, autorizacionId: x.autorizacionId ?? 0 })); }
    if (a === "roles-control" && !b && m === "GET") return json(await estadoRolesLab(e, ambito));
    if (a === "roles-control" && b === "inventario" && m === "GET") return json(await inventarioRolesOperacionesLab(e, ambito));   // MIL-CONSOL-15B C
    if (a === "roles-control" && b === "historial" && m === "GET") return json({ historial: await historialRolLab(e, ambito, String(sp.get("rol") ?? "")) });
    if (a === "roles-control" && b === "asignar" && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await asignarRolControladoLab(e, ambito, { rol: x.rol, cuentaId: x.cuentaId, vigenteDesde: x.vigenteDesde, motivo: x.motivo, autorizacionId: x.autorizacionId ?? 0, clave: x.clave }), 201); }
    if (a === "roles-control" && b === "revocar" && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await revocarRolControladoLab(e, ambito, { rol: x.rol, vigenteDesde: x.vigenteDesde, motivo: x.motivo, autorizacionId: x.autorizacionId ?? 0, autorizacionesAdicionales: x.autorizacionesAdicionales, clave: x.clave }), 201); }
    // MIL-CONSOL-13 (O05): constancias INTERNAS de retención de ISR a proveedores (documento sintético sin validez fiscal).
    if (a === "constancias-retencion") {
      if (!b && m === "GET") return json(await listarConstanciasLab(e, ambito, { desde: sp.get("desde"), hasta: sp.get("hasta"), proveedor: sp.get("proveedor"), estado: sp.get("estado") }));
      if (!b && m === "POST") { const x = await cuerpo(req); return json(await emitirConstanciaLab(e, ambito, { facturaId: x.facturaId }), 201); }
      if (b === "anular" && m === "POST") { const x = await cuerpo(req); return json(await anularConstanciaLab(e, ambito, { constanciaId: x.constanciaId, motivo: x.motivo })); }
      if (b === "conciliacion" && m === "GET") return json(await conciliarConstanciasLab(e, ambito, { desde: sp.get("desde"), hasta: sp.get("hasta") }));
      if (b === "descargar" && m === "GET") { const d = await descargarConstanciaLab(e, ambito, sp.get("id")); return new NextResponse(d.html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Disposition": `attachment; filename="${d.numero}.html"`, "Cache-Control": "no-store" } }); }
    }
    // MIL-CONSOL-13 (D24): envío controlado de documentos con outbox y proveedor SIMULADO (no se envía correo real).
    if (a === "envios") {
      if (!b && m === "GET") return json(await listarEnviosLab(e, ambito));
      if (b === "previsualizar" && m === "POST") return json(await previsualizarEnvioLab(e, ambito, await cuerpo(req)));
      if (!b && m === "POST") return json(await prepararEnvioLab(e, ambito, await cuerpo(req)), 201);
      if (b === "procesar" && m === "POST") { const x = await cuerpo(req); return json(await procesarEnvioLab(e, ambito, { envioId: x.envioId })); }
      if (b === "cancelar" && m === "POST") { const x = await cuerpo(req); return json(await cancelarEnvioLab(e, ambito, { envioId: x.envioId, motivo: x.motivo })); }
    }
    // MIL-CONSOL-13 (C02): órdenes de compra. La OC no crea gasto ni asiento; la autorización la emite otra persona sobre el contenido.
    if (a === "ordenes-compra") {
      if (b === "bandeja" && m === "GET") return json({ pendientes: await bandejaAutorizacionOc(e, ambito), usuarioActual: ambito.usuarioId });
      if (b === "firmar" && m === "POST") { const x = await cuerpo(req); return json(await firmarOcDesdeBandeja(e, ambito, x.ocId), 201); }
      if (!b && m === "GET") return json(await listarOcLab(e, ambito));
      if (!b && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await crearOcLab(e, ambito, x), 201); }
      if (b === "modificar" && m === "POST") { const x = await cuerpo(req); return json(await modificarOcLab(e, ambito, { ocId: x.ocId, version: x.version, lineas: x.lineas })); }
      if (b === "transicion" && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await transicionarOcLab(e, ambito, { ocId: x.ocId, accion: x.accion, version: x.version, motivo: x.motivo, autorizacionId: x.autorizacionId, autorizacionesAdicionales: x.autorizacionesAdicionales })); }
      if (b === "recibir" && m === "POST") { const x = await cuerpo(req); return json(await recibirOcLab(e, ambito, { ocId: x.ocId, lineaN: x.lineaN, cantidad: x.cantidad, clave: x.clave })); }
      if (b === "vincular-factura" && m === "POST") { const x = await cuerpo(req); return json(await vincularFacturaOcLab(e, ambito, { ocId: x.ocId, facturaId: x.facturaId })); }
    }
    // MIL-CONSOL-13 (D04): facturación recurrente = BORRADORES periódicos (nunca emite, certifica, contabiliza ni cobra).
    if (a === "recurrentes") {
      if (b === "planificacion" && m === "GET") return json(await planificacionRecurrenciasLab(e, ambito));   // MIL-CONSOL-15B E
      if (!b && m === "GET") return json(await listarRecurrenciasLab(e, ambito));
      if (!b && m === "POST") return json(await crearRecurrenciaLab(e, ambito, await cuerpo(req)), 201);
      if (b === "previsualizar" && m === "POST") return json(await previsualizarPeriodoLab(e, ambito, { recurrenciaId: (await cuerpo(req)).recurrenciaId }));
      if (b === "ejecutar" && m === "POST") return json(await ejecutarRecurrenciasLab(e, ambito, g.session.username, { maxPeriodos: (await cuerpo(req)).maxPeriodos }));
      if (b === "generar" && m === "POST") return json(await generarBorradorPeriodoLab(e, ambito, g.session.username, { recurrenciaId: (await cuerpo(req)).recurrenciaId }), 201);
      if (b === "estado" && m === "POST") return json(await cambiarEstadoRecurrenciaLab(e, ambito, await cuerpo(req) as { recurrenciaId: unknown; accion: unknown; motivo?: unknown }));
    }
    // MIL-ACEL-CIERRE-01 P0-D (C05): compra al contado configurable sobre los escritores existentes (laboratorio; configuración SINTÉTICA).
    if (a === "compra-contado") {
      if (!b && m === "GET") return json(await listarContadoLab(e, ambito));
      if (b === "config" && m === "POST") return json(await proponerConfigContadoLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "config-activar" && m === "POST") return json(await activarConfigContadoLab(e, ambito, await cuerpo(req) as never));
      if (b === "config-revocar" && m === "POST") return json(await revocarConfigContadoLab(e, ambito, await cuerpo(req) as never));
      if (b === "preparar" && m === "POST") return json(await prepararCompraContadoLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "preparar-nueva" && m === "POST") return json(await prepararCompraContadoNuevaLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "autorizar" && m === "POST") return json(await autorizarCompraContadoLab(e, ambito, await cuerpo(req) as never));
      if (b === "ejecutar" && m === "POST") return json(await ejecutarCompraContadoLab(e, ambito, await cuerpo(req) as never));
      if (b === "revertir" && m === "POST") return json(await revertirCompraContadoLab(e, ambito, await cuerpo(req) as never));
      if (b === "conciliar" && m === "GET") return json(await conciliarCompraContadoLab(e, ambito, Number(new URL(req.url).searchParams.get("operacionId"))));
    }
    // MIL-ACEL-CIERRE-01 P1-C (B12): expediente de cierre (laboratorio); el cierre/reapertura los ejecutan los escritores existentes.
    if (a === "expediente-cierre") {
      if (!b && m === "GET") { const id = new URL(req.url).searchParams.get("expedienteId"); return json(id ? await consultarExpedienteLab(e, ambito, id) : await listarExpedientesLab(e, ambito)); }
      const x = m === "POST" ? await cuerpo(req) : {};
      if (!b && m === "POST") return json(await abrirExpedienteLab(e, ambito, x as never), 201);
      if (b === "item" && m === "POST") return json(await actualizarItemExpedienteLab(e, ambito, x as never));
      if (b === "diferencia" && m === "POST") return json(await registrarDiferenciaExpedienteLab(e, ambito, x as never), 201);
      if (b === "resolver" && m === "POST") return json(await resolverDiferenciaExpedienteLab(e, ambito, x as never));
      if (b === "capturar" && m === "POST") return json(await capturarConciliacionesExpedienteLab(e, ambito, x as never));
      if (b === "enviar" && m === "POST") return json(await enviarRevisionExpedienteLab(e, ambito, x as never));
      if (b === "revisar" && m === "POST") return json(await revisarExpedienteLab(e, ambito, x as never));
      if (b === "cerrar" && m === "POST") return json(await cerrarExpedienteLab(e, ambito, x as never));
      if (b === "reabrir" && m === "POST") return json(await reabrirExpedienteLab(e, ambito, x as never));
    }
    // MIL-ACEL-CIERRE-01 P1-B (N09): reportes contables configurables sobre fuentes existentes (laboratorio; configuración declarativa, sin SQL del usuario).
    if (a === "reportes-configurables") {
      if (!b && m === "GET") return json(await listarPlantillasReporteLab(e, ambito));
      if (b === "ejecutar" && m === "POST") { const x = await cuerpo(req); return json(await (x.plantillaId != null ? ejecutarPlantillaReporteLab(e, ambito, { plantillaId: x.plantillaId, parametros: x.parametros }) : ejecutarReporteConfigurableLab(e, ambito, x.configuracion))); }
      if (b === "excel" && m === "POST") { const x = await cuerpo(req); const r = await (x.plantillaId != null ? ejecutarPlantillaReporteLab(e, ambito, { plantillaId: x.plantillaId, parametros: x.parametros }) : ejecutarReporteConfigurableLab(e, ambito, x.configuracion)); return json({ nombre: "reporte-configurable.xlsx", base64: (await reporteConfigurableAExcel(r)).toString("base64") }); }
      if (b === "plantilla" && m === "POST") return json(await guardarPlantillaReporteLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "editar" && m === "POST") return json(await editarPlantillaReporteLab(e, ambito, await cuerpo(req) as never));
      if (b === "archivar" && m === "POST") return json(await archivarPlantillaReporteLab(e, ambito, await cuerpo(req) as never));
    }
    // MIL-ACEL-CIERRE-02 (A07): departamentos y proyectos configurables (laboratorio); las asociaciones son etiquetas, no partidas.
    if (a === "dimensiones") {
      if (!b && m === "GET") return json(await listarDimensionesLab(e, ambito, { tipo: sp.get("tipo"), estado: sp.get("estado"), vigenteEn: sp.get("vigenteEn"), q: sp.get("q") }));
      if (!b && m === "POST") return json(await crearDimensionLab(e, ambito, await cuerpo(req)), 201);
      if (b === "editar" && m === "POST") return json(await editarDimensionLab(e, ambito, await cuerpo(req)));
      if (b === "estado" && m === "POST") return json(await cambiarEstadoDimensionLab(e, ambito, await cuerpo(req) as never));
      if (b === "asociar" && m === "POST") return json(await asociarOrigenDimensionLab(e, ambito, await cuerpo(req) as never));
      if (b === "retirar" && m === "POST") return json(await retirarOrigenDimensionLab(e, ambito, await cuerpo(req) as never));
    }
    // MIL-ACEL-CIERRE-02 (L01): inventario inicial de laboratorio (catálogo, existencias, kárdex, entradas/salidas/traslados/reverso). Sin partidas contables.
    if (a === "inventario") {
      if (!b && m === "GET") return json(await catalogoInventarioLab(e, ambito));
      if (b === "existencias" && m === "GET") return json(await existenciasInventarioLab(e, ambito, { itemId: sp.get("itemId") || undefined, ubicacionId: sp.get("ubicacionId") || undefined }));
      if (b === "kardex" && m === "GET") return json(await kardexInventarioLab(e, ambito, { itemId: sp.get("itemId"), ubicacionId: sp.get("ubicacionId") || undefined, desde: sp.get("desde") || undefined, hasta: sp.get("hasta") || undefined, page: sp.get("page") || undefined }));
      if (b === "item" && m === "POST") return json(await crearItemInventarioLab(e, ambito, await cuerpo(req)), 201);
      if (b === "ubicacion" && m === "POST") return json(await crearUbicacionInventarioLab(e, ambito, await cuerpo(req)), 201);
      if (b === "estado" && m === "POST") return json(await cambiarEstadoCatalogoInventarioLab(e, ambito, await cuerpo(req) as never));
      if (b === "metodo" && m === "POST") return json(await definirMetodoInventarioLab(e, ambito, await cuerpo(req) as never));
      if (b === "entrada" && m === "POST") return json(await entradaInventarioLab(e, ambito, await cuerpo(req)), 201);
      if (b === "salida" && m === "POST") return json(await salidaInventarioLab(e, ambito, await cuerpo(req)), 201);
      if (b === "traslado" && m === "POST") return json(await trasladoInventarioLab(e, ambito, await cuerpo(req)), 201);
      if (b === "reverso" && m === "POST") return json(await reversarMovimientoInventarioLab(e, ambito, await cuerpo(req) as never));
    }
    // MIL-ACEL-CIERRE-02 (M02): rentabilidad configurable (solo lectura; lo no atribuido se muestra aparte).
    if (a === "rentabilidad" && m === "POST") {
      if (!b) return json(await rentabilidadLab(e, ambito, await cuerpo(req)));
      if (b === "excel") { const buf = await xlsxRentabilidad(await rentabilidadLab(e, ambito, await cuerpo(req))); return json({ nombre: "rentabilidad.xlsx", base64: buf.toString("base64") }); }
      if (b === "csv") return json({ nombre: "rentabilidad.csv", contenido: csvRentabilidad(await rentabilidadLab(e, ambito, await cuerpo(req))) });
    }
    // MIL-ACEL-CIERRE-01 P0-C (A02): establecimientos/sucursales ligados a la entidad fiscal (laboratorio; códigos INTERNOS).
    if (a === "establecimientos") {
      if (!b && m === "GET") return json(await listarEstablecimientosLab(e, ambito));
      if (!b && m === "POST") return json(await crearEstablecimientoLab(e, ambito, await cuerpo(req)), 201);
      if (b === "editar" && m === "POST") return json(await editarEstablecimientoLab(e, ambito, await cuerpo(req)));
      if (b === "estado" && m === "POST") return json(await cambiarEstadoEstablecimientoLab(e, ambito, await cuerpo(req) as never));
      if (b === "factura" && m === "POST") return json(await asociarEstablecimientoFacturaLab(e, ambito, await cuerpo(req) as never));
      if (b === "factura" && m === "GET") return json(await consultarEstablecimientoFacturaLab(e, ambito, Number(new URL(req.url).searchParams.get("facturaId"))));
    }
    // MIL-ACEL-CIERRE-03 P1-A (Q03): conciliación de combustible consumo ↔ factura ↔ obligación ↔ pago (laboratorio, sin asientos)
    if (a === "combustible") {
      if (!b && m === "GET") return json(await listarCombLab(e, ambito));
      if (b === "real" && m === "POST") return json(await conciliarCombustibleReal(e, ambito, normalizarFiltrosCombReal(await cuerpo(req))));
      if (b === "real-csv" && m === "POST") return json({ nombre: "combustible-conciliacion.csv", contenido: csvCombustibleReal(await conciliarCombustibleReal(e, ambito, normalizarFiltrosCombReal(await cuerpo(req)))) });
      if (b === "real-excel" && m === "POST") return json({ nombre: "combustible-conciliacion.xlsx", base64: (await xlsxCombustibleReal(await conciliarCombustibleReal(e, ambito, normalizarFiltrosCombReal(await cuerpo(req))))).toString("base64") });
      if (b === "tolerancias" && m === "POST") return json(await configurarToleranciasCombLab(e, ambito, await cuerpo(req) as never));
      if (b === "consumo" && m === "POST") return json(await registrarConsumoCombLab(e, ambito, await cuerpo(req)), 201);
      if (b === "enlace" && m === "POST") return json(await enlazarFacturaCombLab(e, ambito, await cuerpo(req)), 201);
      if (b === "enlace-anular" && m === "POST") return json(await anularEnlaceCombLab(e, ambito, await cuerpo(req) as never));
    }
    // MIL-ACEL-CIERRE-04 P1-B (C10): retenciones en compras configurables (laboratorio; sin tasas reales, sin asientos)
    if (a === "retenciones-compras") {
      if (!b && m === "GET") return json(await listarRetLab(e, ambito));
      if (b === "csv" && m === "GET") return json({ nombre: "retenciones-compras.csv", contenido: csvRetLab(await listarRetLab(e, ambito)) });
      if (b === "entidad" && m === "POST") return json(await configurarEntidadRetLab(e, ambito, await cuerpo(req) as never));
      if (b === "config" && m === "POST") return json(await crearConfigRetLab(e, ambito, await cuerpo(req)), 201);
      if (b === "config-activar" && m === "POST") return json(await activarConfigRetLab(e, ambito, await cuerpo(req) as never));
      if (b === "huella-reverso" && m === "POST") return json(await huellaRetReversoParaAutorizar(e, ambito, await cuerpo(req) as never));
      if (b === "contab" && m === "POST") return json(await configurarContabRetLab(e, ambito, await cuerpo(req) as never));
      if (b === "calcular" && m === "POST") return json(await previsualizarRetencionRetLab(e, ambito, await cuerpo(req) as never));
      if (b === "registrar" && m === "POST") return json(await registrarRetencionRetLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "reversar" && m === "POST") return json(await reversarRetencionRetLab(e, ambito, await cuerpo(req) as never));
      if (b === "constancia" && m === "POST") return json(await constanciaRetLab(e, ambito, await cuerpo(req) as never));
    }
    // MIL-ACEL-CIERRE-03 P1-C (O06): expediente administrativo de obligaciones fiscales (laboratorio; sin SAT, pagos ni asientos)
    if (a === "obligaciones-fiscales") {
      if (!b && m === "GET") return json(await listarOblLab(e, ambito, new Date().toISOString().slice(0, 10)));
      if (b === "csv" && m === "GET") return json({ nombre: "obligaciones-fiscales.csv", contenido: csvOblLab(await listarOblLab(e, ambito, new Date().toISOString().slice(0, 10))) });
      if (b === "tipo" && m === "POST") return json(await crearTipoOblLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "expediente" && m === "POST") return json(await crearExpedienteOblLab(e, ambito, await cuerpo(req)), 201);
      if (b === "documento" && m === "POST") return json(await agregarDocumentoOblLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "avanzar" && m === "POST") return json(await avanzarExpedienteOblLab(e, ambito, await cuerpo(req) as never));
      if (b === "consulta" && m === "POST") return json(await consultaPendienteOblLab(e, ambito, await cuerpo(req) as never));
    }
    // MIL-ACEL-CIERRE-05 P0-B (J02/J03): fondos, viáticos y liquidaciones con entrega por Tesorería (laboratorio)
    if (a === "fondos-liquidacion") {
      if (!b && m === "GET") return json(await listarFdlLab(e, ambito));
      if (b === "csv" && m === "GET") return json({ nombre: "fondos-liquidacion.csv", contenido: csvFdlLab(await listarFdlLab(e, ambito)) });
      if (b === "config" && m === "POST") return json(await configurarFdlLab(e, ambito, await cuerpo(req) as never));
      if (b === "huella" && m === "POST") return json(await huellaFdlParaAutorizar(e, ambito, await cuerpo(req) as never));
      if (b === "entrega" && m === "POST") return json(await solicitarEntregaFdlLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "autorizar-entrega" && m === "POST") return json(await autorizarEntregaFdlLab(e, ambito, await cuerpo(req) as never));
      if (b === "respaldo" && m === "POST") return json(await registrarRespaldoFdlLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "liquidar" && m === "POST") return json(await liquidarFdlLab(e, ambito, await cuerpo(req) as never));
      if (b === "reintegro" && m === "POST") return json(await autorizarReintegroFdlLab(e, ambito, await cuerpo(req) as never));
      if (b === "reintegro-pago" && m === "POST") return json(await solicitarPagoReintegroFdlLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "reintegro-pago-autorizar" && m === "POST") return json(await autorizarPagoReintegroFdlLab(e, ambito, await cuerpo(req) as never));
      if (b === "reversar" && m === "POST") return json(await reversarLiquidacionFdlLab(e, ambito, await cuerpo(req) as never));
    }
    // MIL-ACEL-CIERRE-03 P0-C/P1-B (J06/Q02/Q06): gastos operativos configurables (TMS, Flota, Compras, Reciclaje, Tarimas) → motor contable (laboratorio)
    if (a === "gastos-operativos") {
      if (b === "csv" && m === "GET") { const k = new URL(req.url).searchParams; return json({ nombre: "gastos-operativos.csv", contenido: csvGopLab(await listarGopLab(e, ambito, { estado: k.get("estado") ?? undefined, page: k.get("page") ? Number(k.get("page")) : undefined })) }); }
      if (!b && m === "GET") { const k = new URL(req.url).searchParams; return json(await listarGopLab(e, ambito, { estado: k.get("estado") ?? undefined, configId: k.get("configId") ? Number(k.get("configId")) : undefined, page: Number(k.get("page") ?? 1), pageSize: Number(k.get("pageSize") ?? 100) })); }
      if (b === "config" && m === "POST") return json(await crearConfigGopLab(e, ambito, await cuerpo(req)), 201);
      if (b === "config-editar" && m === "POST") return json(await editarConfigGopLab(e, ambito, await cuerpo(req)));
      if (b === "config-estado" && m === "POST") return json(await cambiarEstadoConfigGopLab(e, ambito, await cuerpo(req) as never));
      if (b === "operacion" && m === "POST") return json(await solicitarOperacionGopLab(e, ambito, await cuerpo(req)), 201);
      if (b === "documentos-modulo" && m === "GET") return json({ documentos: await listarDocumentosModuloLab(e, ambito) });
      if (b === "documento-modulo" && m === "POST") return json(await proponerDocumentoModuloLab(e, ambito, await cuerpo(req)), 201);
      if (b === "documento-modulo-resolver" && m === "POST") return json(await resolverDocumentoModuloLab(e, ambito, await cuerpo(req)));
      if (b === "asociacion" && m === "POST") return json(await proponerAsociacionOrigenGopLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "asociacion-resolver" && m === "POST") return json(await resolverAsociacionOrigenGopLab(e, ambito, await cuerpo(req) as never));
      if (b === "evidencia" && m === "POST") return json(await registrarEvidenciaGopLab(e, ambito, await cuerpo(req) as never), 201);
      if (b === "autorizar" && m === "POST") return json(await autorizarOperacionGopLab(e, ambito, await cuerpo(req) as never));
      if (b === "confirmar" && m === "POST") return json(await confirmarEventoGopLab(e, ambito, await cuerpo(req) as never));
      if (b === "huella" && m === "POST") return json(await huellaGopParaAutorizar(e, ambito, await cuerpo(req) as never));
      if (b === "contabilizar" && m === "POST") return json(await contabilizarOperacionGopLab(e, ambito, await cuerpo(req) as never));
      if (b === "reversar" && m === "POST") return json(await reversarOperacionGopLab(e, ambito, await cuerpo(req) as never));
    }
    // MIL-ACEL-CIERRE-03 P0-A: recuperación de certificación desde Contabilidad (certificador SIMULADO inyectado; laboratorio). Facturación no participa.
    if (a === "recuperacion-certificacion") {
      if (!b && m === "GET") return json(await consultarRecuperacionLab(e, ambito, new URL(req.url).searchParams.get("facturaId")));
      if (!b && m === "POST") { const r = await recuperarCertificacionLab(e, ambito, await cuerpo(req)); return json(r, r.estado === "BLOQUEADA" || r.estado === "RECHAZO_DEFINITIVO" ? 409 : r.estado === "PENDIENTE_CONFIRMACION" ? 202 : r.estado === "FALLO_TEMPORAL" ? 503 : 200); }
    }
    if (a === "segregacion" && !b && m === "GET") return json(await diagnosticarSegregacionLab(e, ambito));   // MIL-CONSOL-14 (A14/R03): diagnóstico de solo lectura
    // MIL-CONSOL-15 (A14/A15/R03): políticas SINTÉTICAS versionadas de autorización (solo añaden requisitos; propuesta de laboratorio). El activador lo emite otra persona por A15.
    if (a === "politicas-autorizacion") {
      if (!b && m === "GET") return json(await listarPoliticasLab(e, ambito));
      if (!b && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await crearPoliticaLab(e, ambito, x), 201); }
      if (b === "activar" && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await activarPoliticaLab(e, ambito, { politicaId: x.politicaId, autorizacionId: x.autorizacionId })); }
      if (b === "revocar" && m === "POST") { const x = await cuerpo(req); return json(await revocarPoliticaLab(e, ambito, { politicaId: x.politicaId, motivo: x.motivo })); }
    }
    // MIL-CONSOL-14 (B05): partidas contables recurrentes = BORRADORES; el asiento solo se registra al aprobarlos otra persona.
    if (a === "partidas-recurrentes") {
      if (!b && m === "GET") return json(await listarPartidasRecurrentesLab(e, ambito));
      if (!b && m === "POST") return json(await crearPartidaRecurrenteLab(e, ambito, await cuerpo(req)), 201);
      if (b === "estado" && m === "POST") return json(await cambiarEstadoPartidaRecurrenteLab(e, ambito, await cuerpo(req)));
      if (b === "generar" && m === "POST") return json(await generarBorradorPartidaLab(e, ambito, await cuerpo(req)), 201);
      if (b === "aprobar" && m === "POST") return json(await aprobarBorradorPartidaLab(e, ambito, g.session.username, await cuerpo(req)));
      if (b === "descartar" && m === "POST") return json(await descartarBorradorPartidaLab(e, ambito, await cuerpo(req)));
    }
    // MIL-CONSOL-14 (J01/J05/J04): caja chica, arqueos (la diferencia se registra, no se ajusta) y anticipos con liquidación. Sin asientos automáticos.
    if (a === "caja") {
      if (!b && m === "GET") return json(await listarCajaLab(e, ambito));
      if (b === "fondo" && m === "POST") return json(await crearFondoLab(e, ambito, await cuerpo(req)), 201);
      if (b === "movimiento" && m === "POST") return json(await registrarMovimientoCajaLab(e, ambito, await cuerpo(req)), 201);
      if (b === "reversar" && m === "POST") return json(await reversarMovimientoCajaLab(e, ambito, await cuerpo(req)), 201);
      if (b === "anticipo" && m === "POST") return json(await entregarAnticipoLab(e, ambito, await cuerpo(req)), 201);
      if (b === "liquidar" && m === "POST") return json(await liquidarAnticipoLab(e, ambito, await cuerpo(req)));
      if (b === "arqueo" && m === "POST") return json(await registrarArqueoLab(e, ambito, await cuerpo(req)), 201);
      if (b === "cerrar" && m === "POST") return json(await cerrarFondoLab(e, ambito, await cuerpo(req)));
      if (b === "financiero" && m === "GET") return json(await consultaFinancieraCajaLab(e, ambito));   // MIL-CONSOL-15B D
      if (b === "vincular" && m === "POST") return json(await vincularOrigenCajaLab(e, ambito, await cuerpo(req)), 201);
      if (b === "desvincular" && m === "POST") return json(await desvincularOrigenCajaLab(e, ambito, await cuerpo(req)));
    }
    // MIL-CONSOL-13 (A10/D13): reglas fiscales versionadas, SINTÉTICAS (laboratorio). El autorizador nunca lo indica el cliente.
    if (a === "reglas-fiscales") {
      if (!b && m === "GET") return json(await listarReglasFiscalesLab(e, ambito));
      if (!b && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await crearReglaFiscalLab(e, ambito, x), 201); }
      if (b === "autorizar" && m === "POST") { const x = await cuerpo(req); sinAutorizadorCliente(x); return json(await autorizarReglaFiscalLab(e, ambito, { reglaId: x.reglaId, autorizacionId: x.autorizacionId })); }
      if (b === "anular" && m === "POST") { const x = await cuerpo(req); return json(await anularReglaFiscalLab(e, ambito, { reglaId: x.reglaId, motivo: x.motivo })); }
      if (b === "revocar" && m === "POST") { const x = await cuerpo(req); return json(await revocarReglaFiscalLab(e, ambito, { reglaId: x.reglaId, motivo: x.motivo })); }
      if (b === "exigencia" && m === "PUT") { const x = await cuerpo(req); return json(await fijarExigenciaReglaLab(e, ambito, { tipo: x.tipo, activa: x.activa })); }
      if (b === "prevalidar" && m === "POST") { const x = await cuerpo(req); return json(await prevalidarReglasLab(e, ambito, { tipos: x.tipos, fecha: x.fecha })); }
      if (b === "documento" && m === "GET") return json(await aplicacionesDocumentoLab(e, ambito, String(sp.get("tipo") ?? ""), Number(sp.get("id"))));
    }
    if (a === "autorizaciones" && !b && m === "GET") return json({ autorizaciones: await listarAutorizacionesContenidoLab(e, ambito) });
    if (a === "autorizaciones" && !b && m === "POST") {
      const x = await cuerpo(req), k = (x.contenido ?? {}) as Record<string, unknown>;
      const huella = x.operacion === "A09_ROL" ? huellaContenidoRol(k as never) : x.operacion === "A09_REVOCACION" ? huellaContenidoRevocacion(k as never) : x.operacion === "B14_AJUSTE" ? huellaContenidoAjuste(k as never) : x.operacion === "B14_REVERSO" ? huellaContenidoReverso(k as never) : x.operacion === "C06_REVERSO" ? huellaContenidoReversoDevolucion(k as never) : "";
      const huellaFinal = x.operacion === "F06_PAGO_AUTORIZAR" ? await huellaProgramacionParaAutorizar(e, ambito, k.programacionId) : x.operacion === "C02_OC_AUTORIZAR" ? await huellaOcParaAutorizar(e, ambito, k.ocId) : x.operacion === "A14_POLITICA_AUTORIZAR" ? await huellaPoliticaParaAutorizar(e, ambito, k.politicaId) : x.operacion === "NOTA_FISCAL_REVERSO" ? await huellaReversoNotaParaAutorizar(e, ambito, Number(k.efectoId)) : x.operacion === "A10_REGLA_AUTORIZAR" ? await huellaReglaParaAutorizar(e, ambito, Number(k.reglaId)) : x.operacion === "CIERRE_CONTABLE" ? huellaCierreContable(e, ambito.entidadId, k.tipo === "ANUAL" ? "ANUAL" : "MENSUAL", String(k.desde ?? ""), String(k.hasta ?? "")) : x.operacion === "REAPERTURA_CONTABLE" ? huellaReaperturaContable(e, ambito.entidadId, Number(k.cierreId), String(k.motivo ?? "")) : x.operacion === "GOP_CONTABILIZAR" || x.operacion === "GOP_REVERSO" ? (await huellaGopParaAutorizar(e, ambito, { operacionId: k.operacionId, accion: x.operacion })).huella : huella;
      return json(await emitirAutorizacionContenidoLab(e, ambito, String(x.operacion), huellaFinal), 201);
    }
    if (a === "autorizaciones" && b === "revocar" && m === "POST") { const x = await cuerpo(req); return json(await revocarAutorizacionContenidoLab(e, ambito, Number(x.autorizacionId))); }
    if (a === "activos") {
      if (b === "aprobar-regla" && m === "POST") { const x = await cuerpo(req); return json(await aprobarReglaLaboratorio(e, ambito, x.categoria)); }
      if (b === "depreciar" && m === "POST") { const x = await cuerpo(req); return json(await depreciarPeriodo(e, ambito, { periodo: x.periodo, centroId: x.centroId, confirmarEntidad: x.confirmarEntidad }), 201); }
      if (b === "baja" && m === "POST" && c) { const x = await cuerpo(req); return json(await contabilizarBaja(e, ambito, { activoId: idRuta(c), centroId: x.centroId }), 201); }
      if (b === "conciliacion" && m === "GET") { const r = await conciliarActivos(e, ambito, sp.get("hasta")); return json({ conciliacion: r }); }
    }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (err) { return manejarError(err, "operaciones"); }
}
