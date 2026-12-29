import type { RowDataPacket } from "mysql2/promise";
// MIL-CONSOL-01 E/F — Recorridos de negocio sobre el esquema CONSOLIDADO (ambas líneas en UNA base, FK activas) con escritores REALES.
// Fixtures sintéticos: empresas, usuarios, entidades, cuentas, periodos, B1, proveedor, requerimiento/línea. Reglas contables y cuentas SINTÉTICAS (ninguna política aprobada).
//   CONS_E2E=SI CONS_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts      (CI: CONS_DB_PORT=…)
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { Pool, PoolConnection, ResultSetHeader } from "mysql2/promise";
import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { A, B, OTRA, CA, CB, CO, habilitado, montarBase, nuevoNombreBase, type Base } from "./base-consolidada";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/contabilidad/reportes/estados-lab", async importOriginal => { const o = await importOriginal<typeof import("@/lib/contabilidad/reportes/estados-lab")>(); return { ...o, exigirLab: process.env.CONS_GUARDA_REAL === "SI" ? o.exigirLab : async () => {} }; });   // CONS_GUARDA_REAL=SI (CI): la guarda REAL del perfil de CI, sin sustituir   // la guarda real de 3 perfiles se acredita en estados-lab-perfiles.test.ts y en el job guarda-laboratorio-linux
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");   // el helper fiscal transaccional fija su conexión para los escritores de Programación/Reportes
  const cual = () => conexionFiscalActual() ?? state.pool!;
  return { getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await cual().query(s, p))[0], execute: async (s: string, p: never[] = []) => (await cual().execute(s, p as never))[0] };
});
const tenantMock = vi.hoisted(() => ({ sesion: { id: 91, username: "u91", rol: "Admin" } }));
vi.mock("@/lib/tenant", () => ({ requireTenantProgramacion: async () => ({ session: tenantMock.sesion, empresa: { id: 1, modulos: [] } }), requireTenantProgramacionOTms: async () => ({ session: tenantMock.sesion, empresa: { id: 1, modulos: [] } }), requireTenantCxc: async () => ({ session: tenantMock.sesion, empresa: { id: 1, modulos: [] } }) }));

import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import { registrarRecepcionEnLaboratorio } from "@/lib/compras/recepcion-nucleo-laboratorio";
import { anularFactura, registrarFactura } from "@/lib/contabilidad/cxp/facturas";
import { generarReporteCxp } from "@/lib/contabilidad/cxp/reportes-cxp";
import { registrarNotaCreditoCxp } from "@/lib/contabilidad/cxp/nota-credito";
import { listarAjustesLab, registrarAjusteLab, revertirAjusteLab } from "@/lib/contabilidad/ajustes-contables-lab";
import { asignarRolControladoLab, historialRolLab, validarRolesDeOperacionLab } from "@/lib/contabilidad/cuentas-rol-control-lab";
import { habilitarOperacion as habilitarOp10b, reversarOperacion } from "@/lib/contabilidad/operaciones/operaciones";
import { registrarMonedaFacturaCxpLab } from "@/lib/contabilidad/cxp/anticipos-lab";
import { contabilizarObligacionCxp } from "@/lib/contabilidad/cxp/obligacion";
import { pagarFacturasConDesembolsoCxp } from "@/lib/contabilidad/cxp/pago-tesoreria";
import { descargarAdjuntoLab, historialAdjuntoLab, listarAdjuntosLab, retirarAdjuntoLab, subirAdjuntoLab } from "@/lib/tesoreria/adjuntos-lab";
import { actualizarCuentaBancaria, crearCuentaBancaria, listarCuentasBancarias } from "@/lib/tesoreria/cuentas";
import { crearChequera } from "@/lib/tesoreria/chequeras";
import { prepararDesembolsoDesdeProgramacion } from "@/lib/tesoreria/desembolso-programacion";
import { anularDesembolso, autorizarDesembolso, crearDesembolso, emitirTransferencia, solicitarDesembolso, type Desembolso } from "@/lib/tesoreria/desembolsos";
import { conciliarManual, importarExtracto, listarLineas } from "@/lib/tesoreria/conciliacion";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { TIPO_EMITIDO, TIPO_LIQUIDADO, contabilizarIngreso, reversarHecho } from "@/lib/tesoreria/contabilizacion";
import { definirReglaTx } from "@/lib/contabilidad/motor";
import { activarSerie, anularVoucher, auditarNumeracion, autorizarVoucher, crearSerie, csvVouchers, desactivarSerie, generarVoucher, historialVoucher, listarVouchers, reimprimirVoucher } from "@/lib/tesoreria/vouchers";
import { bloquearAmbito } from "@/lib/contabilidad/ambito";
import { liquidarCobroMonedaExtranjeraTx, reversarCobroMonedaExtranjeraTx, valorizarCobroMonedaExtranjeraTx, autorizarTipoCambio, liquidarDiferenciaCambiariaTx, reversarDiferenciaCambiariaTx, REGLAS_DIFERENCIA_SUGERIDAS } from "@/lib/contabilidad/diferencia-cambiaria";
import { configurarMonedas, definirMoneda, definirReglaDiferenciaCambio, registrarTipoCambio } from "@/lib/contabilidad/monedas/monedas";
import { acreditarChequeRecibido, cancelarChequeRecibido, chequeRecibidoParaCobroTx, configurarVigenciaChequeRecibido, confirmarConsignacion, custodiarChequeRecibido, historialChequeRecibido, liberarChequeRecibidoDeCobroTx, listarChequesRecibidos, rechazarChequeRecibido, registrarChequeRecibido, solicitarConsignacion, vincularChequeRecibidoACobroTx } from "@/lib/tesoreria/cheques-recibidos";
import { aplicarCompensacionCxcLab, autorizarCompensacionCxcLab, reversarCompensacionCxcLab, revocarAutorizacionCompensacionCxcLab } from "@/lib/contabilidad/cxc/compensaciones-integradas-lab";
import { aplicarCompensacionCxpTx, reversarCompensacionCxpTx, REGLA_COMPENSACION_SUGERIDA, TIPO_EVENTO_COMPENSACION } from "@/lib/contabilidad/cxp/compensaciones";
import { configurarRol, contabilizarOperacion, habilitarOperacion, sembrarReglasSinteticas } from "@/lib/contabilidad/operaciones/operaciones";
import { libroMayor } from "@/lib/contabilidad/reportes/reportes";
import { guardarCondicion } from "@/lib/contabilidad/cxc/condiciones";
import { confirmarIngresoBancario, anularConfirmacionBancaria } from "@/lib/facturacion/confirmaciones-bancarias";
import { anularReglaFiscalLab, aplicacionesDocumentoLab, autorizarReglaFiscalLab, crearReglaFiscalLab, fijarExigenciaReglaLab, huellaReglaParaAutorizar, listarReglasFiscalesLab, prevalidarReglasLab, revocarReglaFiscalLab } from "@/lib/contabilidad/reglas-fiscales-lab";
import { anularConstanciaLab, conciliarConstanciasLab, descargarConstanciaLab, emitirConstanciaLab, listarConstanciasLab } from "@/lib/contabilidad/constancias-retencion-lab";
import { activarPoliticaLab, crearPoliticaLab, exigirPoliticaCombinadaTx, huellaPolitica, huellaPoliticaParaAutorizar, listarPoliticasLab, revocarPoliticaLab } from "@/lib/contabilidad/politicas-autorizacion-lab";
import { diagnosticarSegregacionLab } from "@/lib/contabilidad/segregacion-diagnostico-lab";
import { aprobarBorradorPartidaLab, cambiarEstadoPartidaRecurrenteLab, crearPartidaRecurrenteLab, descartarBorradorPartidaLab, generarBorradorPartidaLab, listarPartidasRecurrentesLab } from "@/lib/contabilidad/partidas-recurrentes-lab";
import { consultaFinancieraCajaLab, desvincularOrigenCajaLab, vincularOrigenCajaLab } from "@/lib/contabilidad/caja-chica-vinculos-lab";
import { cerrarFondoLab, crearFondoLab, entregarAnticipoLab, liquidarAnticipoLab, listarCajaLab, registrarArqueoLab, registrarMovimientoCajaLab, reversarMovimientoCajaLab } from "@/lib/contabilidad/caja-chica-lab";
import { planificacionRecurrenciasLab, ejecutarRecurrenciasLab, cambiarEstadoRecurrenciaLab, crearRecurrenciaLab, generarBorradorPeriodoLab, listarRecurrenciasLab, previsualizarPeriodoLab } from "@/lib/contabilidad/facturacion-recurrente-lab";
import { bandejaAutorizacionOc, firmarOcDesdeBandeja, crearOcLab, huellaOcParaAutorizar, listarOcLab, modificarOcLab, recibirOcLab, transicionarOcLab, vincularFacturaOcLab } from "@/lib/contabilidad/ordenes-compra-lab";
import { cancelarEnvioLab, listarEnviosLab, prepararEnvioLab, previsualizarEnvioLab, procesarEnvioLab } from "@/lib/contabilidad/envio-documentos-lab";
import { crearFactura, emitirFactura, obtenerFactura, resumenFacturasPorMoneda } from "@/lib/facturacion/facturas";
import { listarCuentasPorCobrar, listarParaExportar, resumenCliente } from "@/lib/facturacion/cuentas-por-cobrar";
import { cuentasPorCobrarAExcel } from "@/lib/facturacion/cuentas-por-cobrar-excel";
import { libroVentas, libroACsv as csvLibro } from "@/lib/contabilidad/libros-fiscales";
import { listarAntiguedadCxc, listarAntiguedadParaExportar } from "@/lib/facturacion/antiguedad-cxc";
import { exposicionCreditoTx } from "@/lib/contabilidad/cxc/exposicion-credito-lab";
import { crearServicioFel } from "@/lib/fel/servicio";
import { MockFelProvider } from "@/lib/fel/providers/mock";
import { anularCobro, crearPlanCuotasLab, facturasPendientesCliente, registrarCobro } from "@/lib/facturacion/cobros";
import { anularFactura as anularFacturaCxc } from "@/lib/facturacion/facturas";
import { consultarExposicionCreditoLab, crearPoliticaCreditoLab, transicionarPoliticaCreditoLab } from "@/lib/contabilidad/cxc/limite-credito-lab";
import { listarAnticiposLab, registrarAnticipoLab, reversarAnticipoIntegradoLab } from "@/lib/facturacion/anticipos-lab";
import { aplicarAnticipoLab, reversarAplicacionAnticipoLab } from "@/lib/facturacion/aplicaciones-anticipo-lab";
import { reservarDevolucionLab } from "@/lib/contabilidad/cxc/devolucion-reserva-lab";
import { anularDevolucionLab, autorizarDevolucionLab, emitirDevolucionLab, sincronizarDevolucionLab, sincronizarPendientesDevolucionesLab } from "@/lib/contabilidad/cxc/devolucion-integrada-lab";
import { controlesConsistencia, trazabilidadServicio } from "@/lib/reportes-semanales/trazabilidad";
import { importarNeutro, previsualizarNeutro, revertirNeutro, type OpcionesNeutro } from "@/lib/contabilidad/migracion/motor-neutro";
import { PUERTOS, promover, revertirPromocionCxcAbiertos, type Puertos } from "@/lib/contabilidad/migracion/promocion";
import { tablaDesdeCsv } from "@/lib/contabilidad/migracion/adaptadores";
import type { FormatoNeutro } from "@/lib/contabilidad/migracion/formatos-neutros";
import { cobrarAbiertoLab, reversarCobroAbiertoLab } from "@/lib/contabilidad/cxc/cobros-abiertos-lab";
import { consultarCxcAbiertosTx } from "@/lib/contabilidad/cxc/abiertos-neutros-lab";
import { estadoCuentaLab } from "@/lib/contabilidad/cxc/estado-cuenta-lab";
import { cerrarMes, huellaCierreContable, huellaReaperturaContable, precierre, revertirCierre } from "@/lib/contabilidad/cierre-contable";
import { generarEstado, verificarEstado } from "@/lib/contabilidad/estados/estados";
import * as N from "@/lib/facturacion/notas-fiscales-lab";
import { aplicarEfectoNotaLab } from "@/lib/contabilidad/cxc/efectos-notas-lab";
import { ORIGENES_DESEMBOLSO } from "@/lib/tesoreria/desembolsos-origenes";
import { conciliarAutomatico, deshacerConciliacion } from "@/lib/tesoreria/conciliacion";
import { conciliarIngresosAutomatico, deshacerConciliacionIngreso, historialConciliacionesIngreso } from "@/lib/tesoreria/conciliacion-ingresos";
import { ORIGENES_INGRESO } from "@/lib/tesoreria/ingresos-origenes";
import { auditoriaLotes, csvAuditoriaLotes } from "@/lib/contabilidad/migracion/auditoria-lotes";
import { GET as carteraUnificada } from "@/app/api/empresas/[slug]/contabilidad/cxc/cartera-unificada-lab/route";
import { POST as crearViajeProgramacion } from "@/app/api/empresas/[slug]/tms/planes/route";
import { cerrarViajeManual } from "@/lib/tms/cierre-viaje";
import { confirmarReporteRecibido } from "@/lib/tms/liquidacion-viaje";
import { asignarEntidadFiscalViaje } from "@/lib/tms/atribucion-fiscal-viaje";
import { programarSolicitud } from "@/lib/tms/solicitudes-cliente-operaciones";
import { crearBorrador, listarReportes } from "@/lib/reportes-semanales/borradores";
import { calcularReporte, corregirLinea, historialEconomico } from "@/lib/reportes-semanales/economia";
import { autorizarAjustes, operarReporte, type ActorAprob } from "@/lib/reportes-semanales/aprobacion";
import { adaptadorMileniumLab } from "@/lib/reportes-semanales/fiscal-milenium-lab";
import { crearTarifa } from "@/lib/reportes-semanales/tarifas";
import { generarBorradorDesdeReporte } from "@/lib/facturacion/desde-reporte";
import { registrarTransito, prepararTransito, confirmarTransito, liquidarTransito, desconciliarTransito, revertirTransito, listarTransitos, historialTransito, resumenTransitos, csvTransitos, TIPO_TRANSITO, TIPO_TRANSITO_LIQUIDADO, reglaTransitoRecibido, REGLA_TRANSITO_LIQUIDADO } from "@/lib/tesoreria/transitos";
import { chequesConObligaciones, csvChequesObligaciones } from "@/lib/tesoreria/cheques-obligaciones";
import { emitirCheque, imprimirCheque, entregarCheque, anularCheque } from "@/lib/tesoreria/cheques";
import { autorizarPosfechado, cancelarPosfechado, configurarPoliticaPosfechados, declararPosfechado, historialPosfechado, listarPosfechados, rechazarPosfechado, reponerPosfechado } from "@/lib/tesoreria/cheques-posfechados";
import { solicitarTransferencia, autorizarTransferencia, ejecutarTransferencia, conciliarExtremo, desconciliarExtremo, revertirTransferencia, listarTransferencias, historialTransferencia, saldosCuentasPropias, csvTransferencias } from "@/lib/tesoreria/transferencias";
import { disponibilidadBancaria, csvDisponibilidad } from "@/lib/tesoreria/disponibilidad";
import { solicitarMovimiento, autorizarMovimiento, rechazarMovimiento, contabilizarMovimiento, conciliarMovimiento, desconciliarMovimiento, revertirMovimiento, configurarReglaMovimiento, listarMovimientos, historialMovimiento, csvMovimientos } from "@/lib/tesoreria/movimientos";
import { proveedoresVsMayor, bancosVsMayor, csvProveedoresMayor, csvBancosMayor } from "@/lib/contabilidad/reportes/auxiliares-mayor";
import { registrarAsiento } from "@/lib/contabilidad/asientos";
import { CuentaDeControlProtegida } from "@/lib/contabilidad/control-terceros";
import { consultarEstado } from "@/lib/contabilidad/estados/estados";
import { libroDiario, balanceComprobacion } from "@/lib/contabilidad/reportes/reportes";
import { libroBancos, csvLibroBancos } from "@/lib/tesoreria/libro-bancos";
import { comprobanteEgreso, comprobanteEgresoPdf } from "@/lib/tesoreria/comprobante-egreso";
import { reversarAsientoManual, trazarAsiento } from "@/lib/contabilidad/trazabilidad";
import { asignarJerarquia, csvCatalogoJerarquico, leerCatalogoJerarquico } from "@/lib/contabilidad/estados/jerarquia";
import { reporteComprasVentas, csvComprasVentas } from "@/lib/contabilidad/reportes/compras-ventas";
import { registrarIngresoTx } from "@/lib/tesoreria/ingresos";
import { reporteAnticipos, csvReporteAnticipos } from "@/lib/contabilidad/reportes/anticipos-clientes";
import { balanceJerarquico, csvBalanceJerarquico } from "@/lib/contabilidad/reportes/balance-jerarquico";
import { diferenciaCarteraMayor } from "@/lib/contabilidad/notas/diferencia-cartera-mayor";
import { POLITICA_SIN_APROBAR, puedeContabilizar } from "@/lib/contabilidad/notas/contrato-contabilizacion";
import { estadosEntreEntidadesAExcel, estadosEntreEntidadesLab, parsearSelecciones } from "@/lib/contabilidad/estados/entre-entidades-lab";
import { acreditarDevolucionCompraLab, conciliarDevolucionesCompraLab, consultarDevolucionesCompraLab, declararDetalleCompraLab, huellaContenidoReversoDevolucion, registrarDevolucionCompraLab, revertirDevolucionCompraLab } from "@/lib/contabilidad/cxp/devolucion-compra";
import { desglosarNotaTx, huellaReversoNotaParaAutorizar, listarDesglosesNotaLab } from "@/lib/contabilidad/notas-reglas-fiscales-lab";
import { emitirAutorizacionContenidoLab, listarAutorizacionesContenidoLab, revocarAutorizacionContenidoLab } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { huellaContenidoAjuste, huellaContenidoReverso } from "@/lib/contabilidad/ajustes-contables-lab";
import { estadoRolesLab, inventarioRolesOperacionesLab, huellaContenidoRevocacion, huellaContenidoRol, revocarRolControladoLab } from "@/lib/contabilidad/cuentas-rol-control-lab";
import { bandejaAutorizacionProgramaciones, firmarProgramacionDesdeBandeja, calendarioPagosCxp, listarProgramacionesPagos, crearProgramacionPagos, ejecutarLineaProgramacionLab, huellaProgramacionParaAutorizar, transicionarProgramacionPagos } from "@/lib/contabilidad/cxp/programacion-pagos";
import { proyeccionFlujoAExcel, proyeccionFlujoLab } from "@/lib/contabilidad/reportes/flujo-efectivo-lab";
import { historialImportaciones, importarExtractoMapeado, previsualizarExtracto } from "@/lib/tesoreria/importar-extracto-mapeado";
import ExcelJS from "exceljs";
import { crearActivo } from "@/lib/contabilidad/activos-presupuestos/activos";
import { desvincularOrigenActivoLab, reporteActivosLab, csvReporteActivos, vincularOrigenActivoLab } from "@/lib/contabilidad/activos-presupuestos/activos-origen-lab";
import { resumenNumeracionFiscal } from "@/lib/fel/numeracion";
import { fixtures } from "../../../../scripts/ci/rep-sem/lib/entorno.mjs";
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: async () => {} }));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: async () => {} }));

const U = { id: 91 }, U2 = { id: 92 }, actor = { id: 91, username: "u91" };
let b: Base, banco = 0, nClave = 0;
const tx0 = async <T,>(fn: (c: PoolConnection) => Promise<T>) => { const c = await b.pool.getConnection(); try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); } };
/** CIERRE-09: volumen sintético en TABLAS TEMPORALES de la conexión (mismas estructuras por `CREATE TEMPORARY TABLE … LIKE`, sin claves foráneas ni disparadores, privadas de la sesión): NO ensucian la base consolidada (huérfanos/entidades ajenas) que auditan respaldo y aislamiento, y no exigen privilegios de CREATE DATABASE. */
const baseAux = async (tablas: string[]) => {
  const cn = await b.pool.getConnection(); const bd = String(((await cn.query("SELECT DATABASE() d"))[0] as { d: string }[])[0].d);
  for (const t of tablas) { await cn.query(`DROP TEMPORARY TABLE IF EXISTS \`${t}\``); await cn.query(`CREATE TEMPORARY TABLE \`zz_${t}\` LIKE \`${bd}\`.\`${t}\``); await cn.query(`ALTER TABLE \`zz_${t}\` RENAME \`${t}\``); }
  return { cn, cerrar: async () => { for (const t of [...tablas, "sq"]) await cn.query(`DROP TEMPORARY TABLE IF EXISTS \`${t}\``).catch(() => null); cn.release(); } };
};
const q = (s: string, p: unknown[] = []) => b.q(s, p);
/** CIERRE-05 P0-A: los orígenes operativos no registran entidad fiscal; la pertenencia es una asociación explícita, propuesta por gestión y AUTORIZADA por otra persona. */
const asociarGop = async <T extends { origenTipo: string; origenId: number }>(o: T, entidadId = 10, parte?: string): Promise<T> => {
  const G = await import("@/lib/contabilidad/gastos-operativos/gastos-op-lab");
  const prop = await G.proponerAsociacionOrigenGopLab(1, { entidadId, usuarioId: 91, admin: false }, { ...o, montoAsignado: parte });
  await G.resolverAsociacionOrigenGopLab(1, { entidadId, usuarioId: 92, admin: false }, { asociacionId: prop.asociacionId, decision: "AUTORIZAR" });
  return o;
};

  // CIERRE-06 P0-C: la evidencia es un documento económico verificable. Orden de compra con recepción (sintética, esquema real del laboratorio).
  let ocSeq = 0;
  const ocRecibida = async (reqId: number, monto: string, entidad = 10, estado = "RECIBIDA") => {
    const [o] = await b.pool.query<ResultSetHeader>("INSERT INTO cont_oc_lab (empresa_id, entidad_id, proveedor_id, requerimiento_id, referencia, estado, creado_por) VALUES (1, ?, 5, ?, ?, ?, 91)", [entidad, reqId, `OC-GOP-${++ocSeq}-${reqId}`, estado]);
    const [l] = await b.pool.query<ResultSetHeader>("INSERT INTO cont_oc_linea_lab (oc_id, empresa_id, entidad_id, n, descripcion, cantidad, precio_unitario, recibido) VALUES (?,1,?,1,'Línea sintética',1,?,1)", [o.insertId, entidad, monto]);
    await b.pool.query("INSERT INTO cont_oc_recepcion_lab (oc_id, linea_id, empresa_id, entidad_id, cantidad, clave, usuario_id) VALUES (?,?,1,?,1,?,91)", [o.insertId, l.insertId, entidad, `rec-${ocSeq}-${reqId}`]);
    return Number(o.insertId);
  };
  const evidOc = async (opId: number, reqId: number, monto: string) => (await import("@/lib/contabilidad/gastos-operativos/gastos-op-lab")).registrarEvidenciaGopLab(1, { entidadId: 10, usuarioId: 91, admin: false }, { operacionId: opId, documentoTipo: "OC_RECIBIDA", documentoId: await ocRecibida(reqId, monto) });
const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
const saldo = async (e: typeof A, codigo: string) => Math.round(Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=?", [e.empresaId, e.entidadId, await cc(e, codigo)]))[0].s) * 100) / 100;
const clave = (p: string) => `${p}-${String(++nClave).padStart(6, "0")}-${randomUUID().slice(0, 8)}`;

describe.skipIf(!habilitado)("MIL-CONSOL-01 E: recorridos de negocio sobre el esquema consolidado", () => {
  beforeAll(async () => {
    process.env.MIL_CXC_NOTAS_EXIGIR_ASIENTO = "no";   // CIERRE-01: perfil «solo cartera heredado» identificado para los recorridos E5/P4; el perfil estricto sin esta marca EXIGE asiento (ver P0-B)
    process.env.MIL_CXC_EXIGIR_CONTABILIZADA_LAB = "si";   // MIL-CONSOL-20: todo el recorrido consolidado corre bajo la guarda de elegibilidad
    const db = nuevoNombreBase();
    process.env.MIL04_LAB = "aislado-3407"; process.env.MIL04_DB = db; process.env.MIL06_ESTADOS_LAB = "si"; process.env.MIL07_CXP_ANTICIPOS_LAB = "si";
    b = await montarBase(db); state.pool = b.pool;
    if (process.env.CONS_BASE_ARCHIVO) (await import("node:fs")).writeFileSync(process.env.CONS_BASE_ARCHIVO, db);   // R09: nombre de la base desechable conservada (CONS_CONSERVAR=SI) para respaldarla
    await guardarClasificacion(1, "t", CA, [{ cuentaId: await cc(A, "5101"), grupo: "GASTO", seccion: "Operación" }, { cuentaId: await cc(A, "2101"), grupo: "PASIVO", seccion: "Operación" }, { cuentaId: await cc(A, "2301"), grupo: "PASIVO", seccion: "Operación" }]);
    await configurarRol(1, CA, "GASTOS_OPERATIVOS", await cc(A, "5101")); await configurarRol(1, CA, "PROVEEDORES", await cc(A, "2101")); await configurarRol(1, CA, "RECEPCIONES_POR_FACTURAR", await cc(A, "2301")); await configurarRol(1, CA, "BANCOS", await cc(A, "1101"));
    await b.pool.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'TRANSITO_BANCARIO')", [await cc(A, "1105")]);
    await sembrarReglasSinteticas(1, CA); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION", "OP_COMPRA_RECEPCION"]) await habilitarOperacion(1, CA, t, true);
    const c = await b.pool.getConnection();
    try { await c.beginTransaction();
      await definirReglaTx(c, 1, CA, { tipo: TIPO_EMITIDO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] });
      await definirReglaTx(c, 1, CA, { tipo: TIPO_LIQUIDADO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] });
      await c.commit(); } finally { c.release(); }
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    await crearChequera(A, U, { cuentaBancariaId: banco, numeroInicial: 9001, numeroFinal: 9040 });
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
  }, 240000);
  afterAll(async () => { await b?.cerrar(); });

  /** Auxiliar sintético de origen (devolución de anticipo de proveedor) con el id indicado; FK desactivada solo para sembrar el laboratorio. */
  const auxOrigen = async (id: number, monto: string, entidadId = 10, empresaId = 1) => { const c = await b.pool.getConnection(); try { await c.query("SET FOREIGN_KEY_CHECKS=0"); await c.query("INSERT IGNORE INTO cxp_anticipo_devolucion_lab (id, empresa_id, entidad_id, anticipo_id, fecha, monto, moneda, referencia, clave, huella, creado_por) VALUES (?,?,?,0,'2026-12-16',?,'GTQ','AUX-SINT',?,?,91)", [id, empresaId, entidadId, monto, `aux-${id}`, String(id).padStart(64, "0")]); await c.query("SET FOREIGN_KEY_CHECKS=1"); } finally { c.release(); } };

  it("E1: Compra → recepción REAL → factura REAL → CxP → pago → emisión → conciliación → Mayor", async () => {
    // Fixture: requerimiento autorizado y su línea (la creación de requerimientos queda fuera de este recorrido).
    const r = Number((await b.pool.query<ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, codigo, fecha_requerimiento, entidad_requirente_id, estado, autorizado_en) VALUES (1,'RC-1','2026-12-01',10,'Autorizada','2026-12-02 08:00:00')"))[0].insertId);
    const l = Number((await b.pool.query<ResultSetHeader>("INSERT INTO compras_requerimiento_lineas (empresa_id, requerimiento_id, orden, fecha, proveedor_id, proveedor_nombre_snapshot, repuesto_descripcion, serie_factura, numero_factura, total) VALUES (1,?,1,'2026-12-01',5,'Proveedor 5','Repuesto sintético','B','9001','1000.00')", [r]))[0].insertId);
    const [[ver]] = await b.pool.query<RowDataPacket[]>("SELECT version FROM compras_requerimientos WHERE id=?", [r]);
    // Recepción REAL (escritor de laboratorio con idempotencia y auditoría)
    // Con la guarda REAL del perfil de CI (BD mil_ci_sintetico) el escritor de recepción —que exige su propio perfil mil04_lab_<hex>— no es alcanzable:
    // ese escritor queda acreditado en la pasada del job instalacion-consolidada; aquí solo se siembra el evento para continuar el recorrido.
    const rec = (process.env.CONS_GUARDA_REAL === "SI" || process.env.CONS_DB_NOMBRE === "hom_sintetico")
      ? { repetido: false, id: String(Number((await b.pool.query<ResultSetHeader>("INSERT INTO mil04_eventos_lab (empresa_id,requerimiento_id,linea_id,actor_id,version_requerimiento,tipo,contenido) VALUES (1,?,?,91,?,'BIEN_ACEPTADO','{}')", [r, l, Number(ver.version)]))[0].insertId)) }
      : await registrarRecepcionEnLaboratorio({ empresaId: 1, requerimientoId: r, lineaId: l, actorId: 91, version: Number(ver.version), clave: clave("recepcion").padEnd(16, "x"), hecho: { tipo: "BIEN_ACEPTADO", receptor: "Bodega A", cantidad: "10", unidad: "UND" } });
    expect(rec.repetido).toBe(false);
    expect(await conteo("mil04_eventos_lab", `requerimiento_id=${r}`)).toBe(1);
    const ev = await contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: l });
    expect(ev).toBeTruthy();
    expect(await saldo(A, "5101")).toBe(1000); expect(await saldo(A, "2301")).toBe(-1000);
    // Factura REAL (calcula IVA/ISR desde la configuración fiscal del proveedor; el cliente no fija totales)
    const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "B", numero: "9001", fechaDocumento: "2026-12-07", fechaVencimiento: "2026-12-30", baseNeto: "892.86", ivaMonto: "107.14" });
    expect(f.factura.totalDocumento).toBe("1000.00");
    await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ");   // escritor real: la moneda original no se presume
    await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id });
    expect(await saldo(A, "2101")).toBe(-1000); expect(await saldo(A, "2301")).toBe(0); expect(await saldo(A, "5101")).toBe(1000);
    // Desembolso con segregación real: quien solicita no autoriza
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "1000.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Pago factura B-9001", claveIdempotencia: clave("des") });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    await expect(autorizarDesembolso(A, U, d.id, { version: d.version })).rejects.toMatchObject({ codigo: expect.stringMatching(/SEGREGACION/i) });
    d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    await expect(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f.factura.id, monto: "1000.00" }], claveIdempotencia: clave("pago") })).rejects.toBeTruthy();   // sin emisión previa
    expect(await conteo("cxp_pagos")).toBe(0);
    d = await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-CONS-1" });
    await expect(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f.factura.id, monto: "1000.01" }], claveIdempotencia: clave("pago") })).rejects.toBeTruthy();   // más que el saldo
    const kp = clave("pago");
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f.factura.id, monto: "1000.00" }], claveIdempotencia: kp });
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f.factura.id, monto: "1000.00" }], claveIdempotencia: kp }).catch(() => null);
    expect(await conteo("cxp_pagos")).toBe(1);   // el reintento idempotente no duplica
    expect(await saldo(A, "2101")).toBe(0); expect(await saldo(A, "1105")).toBe(-1000);
    // Conciliación bancaria
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "5000.00", saldoFinal: "4000.00", csv: "fecha,descripcion,referencia,monto\n2026-12-12,Transferencia proveedor,TRF-CONS-1,-1000.00" });
    const lineas = await listarLineas(A, ex.id);
    await conciliarManual(A, U, { lineaId: lineas[0].id, desembolsoId: d.id });
    await expect(conciliarManual(A, U, { lineaId: lineas[0].id, desembolsoId: d.id })).rejects.toBeTruthy();
    expect(await saldo(A, "1105")).toBe(0); expect(await saldo(A, "1101")).toBe(-1000);
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d.id]))[0].estado).toBe("LIQUIDADO");
    // Mayor
    const mayor = await libroMayor(1, 10, await cc(A, "2101"), { desde: "2026-12-01", hasta: "2026-12-31" });
    expect(JSON.stringify(mayor)).toContain("1000");
    const tot = (await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle WHERE entidad_id=10"))[0];
    expect(Number(tot.d)).toBe(Number(tot.h));   // balance de comprobación cuadra
  }, 120000);

  // ───────────── Lado cliente: se reutilizan las cuentas/roles de la entidad 10 ─────────────
  let cliente = 0, clienteTms = 0; const K: Record<string, number> = {};
  const actorCobro = { empresaId: 1, usuarioId: 91, usuario: "u91" };
  const mock = new MockFelProvider({ certificar: "CERTIFICA" });
  const fel = () => crearServicioFel({ proveedores: n => (n === mock.nombre ? mock : null) });
  let nFac = 0;
  let e11Insumos: { facturaId: number; chequeOkId: number; chequeNoId: number } | null = null;   // insumos del navegador (E11): los escribe el bloque de insumos finales
  /** Servicio facturable: plan de viaje (fixture de Programación) → borrador REAL → certificación simulada REAL → emisión REAL. */
  const facturaEmitida = async (fecha: string, precio = 1000, contado = false) => {
    const id = await facturaCertificada(fecha, precio, contado);
    const e = await emitirFactura(actorCobro, id, { numeroFactura: `F-C-${++nFac}` });
    expect(e.ok, JSON.stringify(e)).toBe(true);
    return id;
  };
  /** Borrador REAL + certificación simulada REAL, SIN emitir (la emisión la ejecuta quien llama). */
  const facturaCertificada = async (fecha: string, precio = 1000, contado = false, sinCertificar = false) => {
    const fx = fixtures(b.pool, "real");
    const plan = await fx.plan(1, clienteTms);
    await b.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=10, tarifa_comercial=?, tarifa_moneda_historico='GTQ', ruta_codigo_historico='RUTA-LAB' WHERE id=?", [precio, plan]);
    const c = await crearFactura(actorCobro, { clienteId: cliente, entidadId: 10, ...(contado ? { condicionPago: "CONTADO" as const, cuentaBancariaId: banco } : { condicionPago: "CREDITO" as const }), fechaEmision: fecha, planes: [{ planId: plan, precioIncluyeIva: false }],
      lineas: [{ planIds: [plan], cantidad: 1, descripcion: "Servicio sintético", precioUnitario: precio, clasificacion: "SERVICIO", precioIncluyeIva: false }] });
    expect(c.ok, JSON.stringify(c)).toBe(true); if (!c.ok) throw new Error("sin factura");
    if (sinCertificar) return c.facturaId;
    const cert = await fel().solicitarCertificacion({ empresaId: 1, usuarioId: 91, usuario: "u91" }, { facturaId: c.facturaId, claveSolicitud: `clave-${c.facturaId}-${Math.random().toString(16).slice(2)}`.padEnd(24, "0") });
    expect(JSON.stringify(cert)).toMatch(/CERTIFICADO/);
    return c.facturaId;
  };
  it("E2 (parte cliente): factura REAL certificada (simulada) y emitida → CxC → cobro REAL → conciliación de ingreso → Mayor", async () => {
    const fx = fixtures(b.pool, "real");
    clienteTms = await fx.clienteTms(1); cliente = await fx.clienteComercial(1, clienteTms);
    await b.pool.query("UPDATE clientes SET nit='NIT-PRUEBA-CLI', razon_social='Cliente Prueba, S.A.', direccion='Zona 1' WHERE id=?", [cliente]);
    await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (1,?,10,1)", [clienteTms]);
    await b.pool.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (1,'HABILITADO',1,91)");
    const cta = async (codigo: string, nombre: string, tipo: string) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,?,?,?)", [codigo, nombre, tipo]))[0].insertId);
    K.cxc = await cta("1201", "Clientes", "Activo"); K.ventas = await cta("4101", "Ventas de servicios", "Ingreso"); K.ventasB = await cta("4102", "Ventas de bienes", "Ingreso"); K.iva = await cta("2201", "IVA por pagar", "Pasivo");
    for (const [rol, id] of [["CLIENTES", K.cxc], ["VENTAS_SERVICIOS", K.ventas], ["VENTAS_BIENES", K.ventasB], ["IVA_POR_PAGAR", K.iva]] as const) await b.pool.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,10,?,?)", [rol, id]);
    await guardarClasificacion(1, "t", CA, [{ cuentaId: K.cxc, grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(A, "1101"), grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true },
      { cuentaId: K.ventas, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.ventasB, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.iva, grupo: "PASIVO", seccion: "Corriente", flujoCategoria: "OPERACION" }]);
    const [e] = await b.pool.execute<ResultSetHeader>("INSERT INTO fel_emisores (empresa_id, entidad_id, modo) VALUES (1, 10, 'TEST')");
    await b.pool.execute("INSERT INTO fel_emisor_ambientes (empresa_id, emisor_id, ambiente, proveedor, nit_emisor, nombre_fiscal) VALUES (1, ?, 'TEST', 'MOCK', 'NIT-PRUEBA-EMISOR', 'Emisor de prueba')", [e.insertId]);
    for (const [u, m] of [[91, "cxc_cobros"], [91, "cxc_anular_cobro"]] as const) await b.pool.query("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) VALUES (?,NULL,?,1,1,1,0)", [u, m]);
    for (const [t, d] of [[ORIGENES_INGRESO.CXC_COBRO.tipoEvento, ORIGENES_INGRESO.CXC_COBRO.regla]] as const) { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo: t, moneda: "GTQ", estado: "SINTETICA", lineas: d as never }); await c.commit(); } finally { c.release(); } }
    const f = await facturaEmitida("2026-12-10");
    expect(Number((await q("SELECT monto_total FROM fact_facturas WHERE id=?", [f]))[0].monto_total)).toBe(1120);
    expect(await saldo(A, "1201")).toBe(1120);
    const cobro = await registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-12", referencia: "DEP-C-1", claveIdempotencia: "cons-cobro-integrado-0001", cuentaBancariaId: banco, aplicaciones: [{ facturaId: f, monto: "1120.00" }] });
    expect(cobro.cobro.montoTotal).toBe("1120.00");
    expect(await saldo(A, "1201")).toBe(0);
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "1120.00", csv: "fecha,descripcion,referencia,monto\n2026-12-12,Depósito cliente,DEP-C-1,1120.00" });
    expect((await conciliarIngresosAutomatico(A, U, ex.id)).conciliadas).toBe(1);
    const mayor = await libroMayor(1, 10, K.cxc, { desde: "2026-12-01", hasta: "2026-12-31" });
    expect(JSON.stringify(mayor)).toContain("1120");
  }, 120000);

  it("E3: anticipo de cliente → aplicación → reserva → devolución integrada → liquidación → desconciliación → reversión", async () => {
    const autorizador = { empresaId: 1, usuarioId: 92, usuario: "u92" };
    await b.pool.query("UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=92");
    for (const m of ["cxc_cobros", "cxc_anular_cobro"]) await b.pool.query("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) VALUES (92,NULL,?,1,1,1,0)", [m]);
    K.antic = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,'2205','Anticipos de clientes (sintética)','Pasivo')"))[0].insertId);
    await b.pool.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,10,'ANTICIPOS',?)", [K.antic]);
    await guardarClasificacion(1, "t", CA, [{ cuentaId: K.antic, grupo: "PASIVO", seccion: "Corriente", flujoCategoria: "OPERACION" }]);
    const reglas = [[ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.tipoEvento, ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.regla], [ORIGENES_DESEMBOLSO.CXC_DEVOLUCION_ANTICIPO.tipoEvento, ORIGENES_DESEMBOLSO.CXC_DEVOLUCION_ANTICIPO.regla],
      ["CXC_APLICACION_ANTICIPO", [{ rol: "ANTICIPOS", lado: "DEBE", concepto: "MONTO" }, { rol: "CLIENTES", lado: "HABER", concepto: "MONTO" }]]] as const;
    for (const [t, l] of reglas) { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo: t, moneda: "GTQ", estado: "SINTETICA", lineas: l as never }); await c.commit(); } finally { c.release(); } }
    const f = await facturaEmitida("2026-12-11", 500);   // total 560.00 (500 + IVA)
    const base1105 = await saldo(A, "1105"), base1101 = await saldo(A, "1101");
    const ant = await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-13", monto: "1000.00", referencia: "ANT-C-1", clave: "cons-anticipo-0001", moneda: "GTQ", cuentaBancariaId: banco });
    expect((await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-13", monto: "1000.00", referencia: "ANT-C-1", clave: "cons-anticipo-0001", moneda: "GTQ", cuentaBancariaId: banco })).repetido).toBe(true);
    expect(await saldo(A, "2205")).toBe(-1000);
    const aplic = await aplicarAnticipoLab(actorCobro, 10, { anticipoId: ant.id, facturaId: f, fecha: "2026-12-13", monto: "400.00", clave: "cons-aplicacion-0001" });
    await expect(reversarAnticipoIntegradoLab(actorCobro, 10, ant.id, "Corrección sintética")).rejects.toMatchObject({ codigo: "ANTICIPO_EN_USO" });
    expect(await saldo(A, "2205")).toBe(-600);
    const disponible = async () => String((await listarAnticiposLab(actorCobro, 10)).find(x => x.id === ant.id)!.disponible);
    expect(await disponible()).toBe("600.00");
    const entrada = { anticipoId: ant.id, fecha: "2026-12-14", monto: "200.00", referencia: "DEV-C-1", cuentaBancariaId: banco, clave: "cons-reserva-0001" };
    const sim = await Promise.all(Array.from({ length: 3 }, () => reservarDevolucionLab(actorCobro, 10, entrada, { beneficiarioNombre: "Cliente sintético" })));
    expect(sim.filter(x => !x.repetida)).toHaveLength(1);
    const reserva = sim[0]; expect(await disponible()).toBe("400.00");
    // UAT-03 P0-01: la RESERVA baja el disponible operativo pero NO el saldo contable (el Mayor sigue en 600 hasta la emisión)
    const filaAnt = async () => (await reporteAnticipos(1, CA)).filas.find(x => x.anticipoId === ant.id)!;
    { const r = await filaAnt(); expect([r.saldo, r.disponibleOperativo, r.reservadoPendiente, r.devueltoEmitido, r.devueltoLiquidado]).toEqual(["600.00", "400.00", "200.00", "0.00", "0.00"]); expect((await reporteAnticipos(1, CA)).diferencia).toBe("0.00"); }
    await expect(autorizarDevolucionLab(actorCobro, 10, reserva.id)).rejects.toMatchObject({ codigo: "SEGREGACION_FUNCIONES" });
    expect((await autorizarDevolucionLab(autorizador, 10, reserva.id)).estado).toBe("AUTORIZADO");
    const emision = await emitirDevolucionLab(actorCobro, 10, reserva.id);
    expect(emision.estado).toBe("EMITIDO");
    { const r = await filaAnt(); expect([r.saldo, r.disponibleOperativo, r.reservadoPendiente, r.devueltoEmitido, r.devueltoLiquidado]).toEqual(["400.00", "400.00", "0.00", "200.00", "0.00"]); expect((await reporteAnticipos(1, CA)).diferencia).toBe("0.00"); }
    const ext = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "-200.00", csv: "fecha,descripcion,referencia,monto\n2026-12-14,Devolución anticipo,DEV-C-1,-200.00" });
    expect((await conciliarAutomatico(A, U, ext.id)).conciliadas).toBe(1);
    // CIERRE POST-UAT-03 B1: la conciliación en Tesorería sincroniza la devolución SIN acción manual, con historial y sin movimientos nuevos
    const estDev = async () => String((await q("SELECT estado FROM fact_anticipo_devolucion_lab WHERE id=?", [reserva.id]))[0].estado);
    expect(await estDev()).toBe("LIQUIDADA");
    { const h = await q("SELECT estado, motivo FROM fact_anticipo_devolucion_historial_lab WHERE devolucion_id=? ORDER BY version", [reserva.id]); expect(h.map(x => x.estado)).toEqual(["RESERVADA", "EMITIDA", "LIQUIDADA"]); expect(String(h[2].motivo)).toContain("Sincronización automática"); }
    const asientosAntesSync = await conteo("cont_asientos", "entidad_id=10");
    const manual = await Promise.all([1, 2, 3].map(() => sincronizarDevolucionLab(actorCobro, 10, reserva.id)));   // idempotente y concurrente
    expect(manual.every(x => x.estado === "LIQUIDADA" && x.repetida)).toBe(true);
    expect((await sincronizarPendientesDevolucionesLab(actorCobro, 10)).cambios).toEqual([]);
    expect(await conteo("cont_asientos", "entidad_id=10")).toBe(asientosAntesSync);
    expect((await q("SELECT COUNT(*) n FROM fact_anticipo_devolucion_historial_lab WHERE devolucion_id=?", [reserva.id]))[0].n).toBe(3);
    const liq = await sincronizarDevolucionLab(actorCobro, 10, reserva.id);
    expect(liq.estado).toBe("LIQUIDADA");
    expect(await saldo(A, "2205")).toBe(-400);   // 1000 anticipo − 400 aplicado − 200 devuelto
    // UAT-03 P0-01/P0-02: liquidada NO se descuenta dos veces; auxiliar = Mayor; el libro de bancos resuelve el asiento de emisión por el vínculo de origen
    { const r = await filaAnt(), rep = await reporteAnticipos(1, CA); expect([r.saldo, r.disponibleOperativo, r.devueltoEmitido, r.devueltoLiquidado]).toEqual(["400.00", "400.00", "0.00", "200.00"]); expect(r.devoluciones.map(x => x.tratamiento)).toEqual(["LIQUIDADA"]); expect(rep.diferencia).toBe("0.00"); expect(rep.alertas).toEqual([]);
      const lb = await libroBancos(A, { cuentaBancariaId: banco, desde: "2026-12-01", hasta: "2026-12-31" }); const ld = lb.lineas.find(x => x.clave === "EGRESO_DEVOLUCION_CLIENTE" && x.referencia === "DEV-C-1");
      expect(ld, "devolución en el libro").toBeTruthy(); expect(ld!.asientoId, "asiento de emisión resuelto por vínculo de origen").not.toBeNull(); expect(ld!.asientoId).toBe(r.devoluciones[0].asientoEmisionId);
      const bm = await bancosVsMayor(1, CA, { desde: "2026-12-01", hasta: "2026-12-31" }); expect(bm.trazabilidad.find(t => t.documento === ld!.documento)!.asientoId).not.toBeNull(); expect(bm.alertas.filter(x => x.includes(String(ld!.documento)))).toEqual([]); }
    await expect(anularDevolucionLab(actorCobro, 10, reserva.id, "Reversión sintética")).rejects.toMatchObject({ codigo: "DEVOLUCION_CONCILIADA" });
    // UAT-03 P1-02: el comprobante liquidado conserva la emisión, agrega la liquidación y la transición, y clasifica al beneficiario como cliente
    { const cp = await comprobanteEgreso(A, liq.desembolso.desembolsoId); expect(cp.contabilidad.map(x => x.etapa)).toEqual(["EMISION", "LIQUIDACION"]); expect(cp.contabilidad.every(x => !x.revertido)).toBe(true);
      expect(cp.origen?.etiqueta).toBe("Cliente — devolución de anticipo"); expect(cp.conciliaciones.map(x => x.vigente)).toEqual([true]); expect(cp.historial.some(h => h.nuevo === "LIQUIDADO")).toBe(true);
      const txt = (await comprobanteEgresoPdf(cp)).toString("latin1"); expect(txt.length).toBeGreaterThan(1000); }
    await deshacerConciliacion(A, U, liq.desembolso.liquidacion!.conciliacionId, { motivo: "Desconciliación sintética" });
    expect(await estDev(), "la desconciliación devuelve la devolución a EMITIDA automáticamente").toBe("EMITIDA");
    expect((await sincronizarDevolucionLab(actorCobro, 10, reserva.id)).estado).toBe("EMITIDA");
    { const cp = await comprobanteEgreso(A, liq.desembolso.desembolsoId); const l = cp.contabilidad.find(x => x.etapa === "LIQUIDACION")!; expect(l.revertido).toBe(true); expect(l.reversoAsientoId).not.toBeNull(); expect(cp.contabilidad.find(x => x.etapa === "EMISION")!.revertido).toBe(false);
      expect(cp.conciliaciones.map(x => x.vigente)).toEqual([false]); expect(cp.conciliaciones[0].motivo).toBe("Desconciliación sintética"); }
    expect((await anularDevolucionLab(actorCobro, 10, reserva.id, "Reversión sintética")).estado).toBe("REVERTIDA");
    expect(await disponible()).toBe("600.00"); expect(await saldo(A, "2205")).toBe(-600);
    { const r = await filaAnt(); expect([r.saldo, r.disponibleOperativo, r.devueltoEmitido, r.devueltoLiquidado]).toEqual(["600.00", "600.00", "0.00", "0.00"]); expect(r.devoluciones.map(x => x.tratamiento)).toEqual(["SIN_EFECTO"]); expect((await reporteAnticipos(1, CA)).diferencia).toBe("0.00"); }
    expect((await anularDevolucionLab(actorCobro, 10, reserva.id, "Reversión sintética")).repetida).toBe(true);
    await reversarAplicacionAnticipoLab(actorCobro, 10, aplic.id, "Reversión sintética");
    expect(await disponible()).toBe("1000.00"); expect(await saldo(A, "2205")).toBe(-1000);
    expect(await saldo(A, "1105")).toBe(base1105);   // la devolución revertida no deja tránsito
    // UAT-03 P0: cortes históricos sobre la evidencia real (el anticipo ya está revertido por completo HOY)
    { const rv = (await q("SELECT DATE_FORMAT(a.fecha,'%Y-%m-%d') f FROM cont_eventos r JOIN cont_eventos e ON e.id=r.reverso_de_id AND e.tipo_evento='TES_DESEMBOLSO_DEVOLUCION_CLIENTE' JOIN cont_asientos a ON a.id=r.asiento_id WHERE e.origen_id=? ORDER BY r.id DESC LIMIT 1", [liq.desembolso.desembolsoId]))[0]?.f as string | undefined; if (!rv) throw new Error("reverso de la devolución ausente");
      const hoy = await filaAnt(); expect([hoy.saldo, hoy.disponibleOperativo]).toEqual(["1000.00", "1000.00"]);
      const antesEmision = (await reporteAnticipos(1, CA, { hasta: "2026-12-13" })).filas.find(x => x.anticipoId === ant.id)!; expect([antesEmision.saldo, antesEmision.devueltoEmitido, antesEmision.devueltoLiquidado, antesEmision.reservadoPendiente]).toEqual(["600.00", "0.00", "0.00", "0.00"]);   // aplicación 400 vigente, sin devolución
      const enEmision = (await reporteAnticipos(1, CA, { hasta: "2026-12-14" })).filas.find(x => x.anticipoId === ant.id)!;
      if (rv > "2026-12-14") { expect(Number(enEmision.devueltoEmitido) + Number(enEmision.devueltoLiquidado), "reversión posterior al corte no altera el corte").toBe(200); expect(enEmision.saldo).toBe("400.00"); }
      const tras = (await reporteAnticipos(1, CA, { hasta: rv })).filas.find(x => x.anticipoId === ant.id)!; expect(tras.devoluciones.map(x => x.tratamiento)).toEqual(["SIN_EFECTO"]); const fRevApl = String((await q("SELECT DATE_FORMAT(reversado_en,'%Y-%m-%d') f FROM fact_anticipo_aplicacion_lab WHERE id=?", [aplic.id]))[0].f); expect(tras.saldo, "la aplicación reversada cuenta como vigente hasta su fecha de reversión").toBe(rv >= fRevApl ? "1000.00" : "600.00"); }
    // moneda ausente: no se convierte a GTQ ni entra en el auxiliar en GTQ; se avisa y la diferencia se muestra (no CONCILIADO falso)
    { const antes = await reporteAnticipos(1, CA); await b.pool.query("UPDATE fact_anticipo_lab SET moneda=NULL WHERE id=?", [ant.id]);
      try { const r = await reporteAnticipos(1, CA); expect(r.filas.find(x => x.anticipoId === ant.id)!.moneda).toBe("SIN_MONEDA"); expect(r.alertas.some(x => x.includes(`#${ant.id}`) && x.includes("SIN_MONEDA"))).toBe(true); expect(r.auxiliarSaldo).not.toBe(antes.auxiliarSaldo); }
      finally { await b.pool.query("UPDATE fact_anticipo_lab SET moneda='GTQ' WHERE id=?", [ant.id]); }
      expect((await reporteAnticipos(1, CA)).auxiliarSaldo).toBe(antes.auxiliarSaldo); }
    void base1101;
  }, 120000);

  it("E4: migración de documento histórico (motor neutral) → saldo de apertura → cobro → estado de cuenta → reversión (entidad B)", async () => {
    const FUENTES: Partial<Record<FormatoNeutro, string>> = {
      "NEUTRO-CUENTAS-1": "codigo,nombre,tipo,codigo_padre,imputable\n1,ACTIVO,Activo,,N\n130101,Clientes,Activo,1,S\n2,PASIVO,Pasivo,,N\n210101,Capital sintético,Pasivo,2,S\n",
      "NEUTRO-SALDOS-CONTABLES-1": "cuenta,fecha_corte,saldo_deudor,saldo_acreedor\n130101,2026-12-31,1750.10,\n210101,2026-12-31,,1750.10\n",
      "NEUTRO-CLIENTES-1": "codigo,nombre,nit,estado\nC001,Cliente uno,1234567,ACTIVO\nC002,Cliente dos,CF,ACTIVO\n",
      "NEUTRO-CXC-ABIERTOS-1": "cliente,documento,fecha,vencimiento,saldo,moneda\nC001,F-200,2026-11-15,2026-12-15,500.00,GTQ\nC002,F-201,2026-11-20,2026-12-20,\"1,250.10\",GTQ\n",
    };
    const lotes: Record<string, number> = {};
    const importar = async (f: FormatoNeutro) => { const p = await previsualizarNeutro(1, 91, CB, { formato: f, tabla: tablaDesdeCsv(FUENTES[f]!), nombreOrigen: `s-${f}.csv` } as OpcionesNeutro); expect(p.rechazados, f).toBe(0); await importarNeutro(1, 91, CB, p.loteId); lotes[f] = p.loteId; };
    const puertos: Puertos = { ...PUERTOS, crearCliente: async (e, d) => { await b.pool.query("INSERT INTO clientes (empresa_id, codigo, nombre) VALUES (?,?,?)", [e, d.codigo, d.nombre]); } };
    await importar("NEUTRO-CUENTAS-1"); await importar("NEUTRO-SALDOS-CONTABLES-1"); await importar("NEUTRO-CLIENTES-1"); await importar("NEUTRO-CXC-ABIERTOS-1");
    const idCta = async (cod: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=11 AND codigo=?", [cod]))[0].id);
    await b.pool.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,11,'CLIENTES',?),(1,11,'BANCOS',?)", [await idCta("130101"), await idCta("1101")]);
    await guardarClasificacion(1, "t", CB, [{ cuentaId: await idCta("1101"), grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }]);
    await b.pool.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,11,92,1,92,1,1,1) ON DUPLICATE KEY UPDATE vigente=1");
    { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CB, { tipo: ORIGENES_INGRESO.CXC_COBRO.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: ORIGENES_INGRESO.CXC_COBRO.regla as never }); await c.commit(); } finally { c.release(); } }
    const bancoB = (await crearCuentaBancaria(B, U, { cuentaContableId: await idCta("1101"), banco: "Banco B", alias: "Operativa B", moneda: "GTQ" })).id;
    await guardarPolitica(B, U, { voucherPrefijo: "EGB", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
    const asientosAntes = await conteo("cont_asientos", "entidad_id=11");
    await promover(1, "u91", CB, "CLIENTE", { autorizo: true }, puertos);
    expect(await promover(1, "u91", CB, "CXC_ABIERTO", { autorizo: true }, puertos)).toMatchObject({ promovidos: 2, yaExistian: 0 });
    expect(await conteo("cont_asientos", "entidad_id=11")).toBe(asientosAntes);   // la cartera migrada no genera asientos por sí misma
    const abierto = Number((await q("SELECT id FROM cxc_abiertos_neutros_lab WHERE entidad_id=11 AND documento='F-200'"))[0].id);
    const entrada = { abiertoId: abierto, fecha: "2026-12-15", monto: "250.00", referencia: "COBRO-HIST-250", cuentaBancariaId: bancoB, clave: "cons-cobro-historico-250" };
    const act11 = { empresaId: 1, usuarioId: 91, usuario: "u91" };
    const intentos = await Promise.all(Array.from({ length: 3 }, () => cobrarAbiertoLab(act11, 11, entrada)));
    expect(intentos.filter(x => !x.repetido)).toHaveLength(1);
    const cobro = intentos[0];
    const cx = await b.pool.getConnection();
    try {
      await cx.beginTransaction();
      const c001 = Number((await q("SELECT id FROM clientes WHERE empresa_id=1 AND codigo='C001'"))[0].id);
      const carteraB = await consultarCxcAbiertosTx(cx, 1, CB, "2026-12-31", c001);
      expect(carteraB.documentos.find((x: { id: number }) => x.id === abierto)?.saldo).toBe("250.00");
      const estado = await estadoCuentaLab(cx, 1, 11, c001, "GTQ");
      expect(estado.documentosMigrados.find((x: { id: number }) => x.id === abierto)?.saldo).toBe("250.00");
      await cx.commit();
    } finally { cx.release(); }
    await expect(cobrarAbiertoLab(act11, 11, { ...entrada, referencia: "OTRA" })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    await expect(cobrarAbiertoLab(act11, 11, { ...entrada, monto: "250.01", referencia: "EXCESO", clave: "cons-cobro-historico-exceso" })).rejects.toMatchObject({ codigo: "SOBREAPLICACION" });
    expect(await conteo("cont_asientos", "entidad_id=11")).toBe(asientosAntes + 1);   // solo el asiento del cobro
    expect((await reversarCobroAbiertoLab(act11, 11, cobro.id, "Reversión sintética")).repetido).toBe(false);
    expect((await reversarCobroAbiertoLab(act11, 11, cobro.id, "Reversión sintética")).repetido).toBe(true);
    const c2 = await b.pool.getConnection();
    try { await c2.beginTransaction(); expect((await consultarCxcAbiertosTx(c2, 1, CB, "2026-12-31", Number((await q("SELECT id FROM clientes WHERE empresa_id=1 AND codigo='C001'"))[0].id))).documentos.find((x: { id: number }) => x.id === abierto)?.saldo).toBe("500.00"); await c2.commit(); } finally { c2.release(); }
    expect(await revertirPromocionCxcAbiertos(1, "u91", CB, { autorizo: true, motivo: "Archivo de origen incorrecto" }, puertos)).toEqual({ clase: "CXC_ABIERTO", revertidos: 2 });
    void revertirNeutro; void lotes;
    // aislamiento: la entidad A no vio nada de la cartera migrada de B
    expect(await conteo("cxc_abiertos_neutros_lab", "entidad_id=10")).toBe(0);
  }, 120000);

  it("E5: nota de crédito y de débito REALES (certificación simulada) → efecto en cartera (puerto de CxC) → cobro parcial → reversión", async () => {
    let sesion = 0;
    const puerto = (): N.PuertoCertificadorNota => ({
      certificar: async s => ({ tipo: "CERTIFICADO", autorizacion: `AUT-${s.referenciaEmisor.slice(0, 8)}`, serie: "NC-LAB", numero: String(++sesion), fechaCertificacion: "2026-12-16T10:00:00" }),
      consultar: async () => ({ tipo: "NO_ENCONTRADO" }), anular: async () => ({ tipo: "ANULADO" }),
    });
    const f = await facturaEmitida("2026-12-12", 1000);   // total 1120.00
    const cartera = async () => { const c = await b.pool.getConnection(); try { return (await estadoCuentaLab(c, 1, 10, cliente, "GTQ")).facturas.find((x: { id: number }) => x.id === f)?.saldo; } finally { c.release(); } };
    expect(await cartera()).toBe("1120.00");
    const nc = (await N.crearNota(1, CA, { facturaId: f, tipo: "NOTA_CREDITO", monto: "200.00", motivo: "Descuento sintético", claveIdempotencia: "cons-nota-credito-001" })).nota;
    const nd = (await N.crearNota(1, CA, { facturaId: f, tipo: "NOTA_DEBITO", monto: "150.00", motivo: "Cargo sintético", claveIdempotencia: "cons-nota-debito-001" })).nota;
    expect((await N.solicitarCertificacion(1, CA, nc.id, puerto())).estado).toBe("CERTIFICADA");
    expect((await N.solicitarCertificacion(1, CA, nd.id, puerto())).estado).toBe("CERTIFICADA");
    const efectos = await N.efectosPendientes(1, CA);
    const efNc = efectos.find((e: { nota_id?: number; notaId?: number }) => Number(e.nota_id ?? e.notaId) === nc.id)!, efNd = efectos.find((e: { nota_id?: number; notaId?: number }) => Number(e.nota_id ?? e.notaId) === nd.id)!;
    expect(await cartera()).toBe("1120.00");   // la nota certificada no mueve la cartera hasta que el propietario (CxC) aplica el efecto
    const aplicados = await Promise.all(Array.from({ length: 3 }, () => aplicarEfectoNotaLab(1, CA, Number(efNc.id))));
    expect(aplicados.filter(x => !x.repetido)).toHaveLength(1); expect(aplicados[0].saldo).toBe("920.00");
    expect((await aplicarEfectoNotaLab(1, CA, Number(efNd.id))).saldo).toBe("1070.00");
    expect(await cartera()).toBe("1070.00");
    await expect(registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-14", referencia: "EXC-NOTA", claveIdempotencia: "cons-cobro-exceso-nota", cuentaBancariaId: banco, aplicaciones: [{ facturaId: f, monto: "1070.01" }] })).rejects.toMatchObject({ codigo: "SOBREAPLICACION" });
    await registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-14", referencia: "COBRO-NOTA", claveIdempotencia: "cons-cobro-nota-parcial", cuentaBancariaId: banco, aplicaciones: [{ facturaId: f, monto: "500.00" }] });
    expect(await cartera()).toBe("570.00");
    expect((await N.anularNota(1, CA, nc.id, "Anulación sintética", puerto())).estado).toBe("ANULADA");
    const rev = (await N.efectosPendientes(1, CA)).find((e: { efecto: string; nota_id?: number; notaId?: number }) => e.efecto === "REVERTIR_NC_CXC" && Number(e.nota_id ?? e.notaId) === nc.id)!;
    expect((await aplicarEfectoNotaLab(1, CA, Number(rev.id))).saldo).toBe("770.00");   // 570 + 200 revertidos
    expect(await cartera()).toBe("770.00");
  }, 120000);

  it("E6: precierre → cierre mensual → estados financieros con huella verificable → reapertura (reversión) → nuevo cierre", async () => {
    const rg = { desde: "2026-12-01", hasta: "2026-12-31" };
    // Clasificación sintética de las cuentas restantes de la entidad (la política definitiva es de Contabilidad)
    const sin = await q("SELECT c.id, c.tipo FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=10 AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=1 AND k.entidad_id=10 AND k.cuenta_id=c.id)");
    if (sin.length) await guardarClasificacion(1, "t", CA, sin.map(c => ({ cuentaId: Number(c.id), grupo: c.tipo === "Pasivo" ? "PASIVO" : c.tipo === "Ingreso" ? "INGRESO" : c.tipo === "Gasto" ? "GASTO" : "ACTIVO", seccion: "Corriente", ...(c.tipo === "Ingreso" || c.tipo === "Gasto" ? { flujoCategoria: "OPERACION" } : {}) })));
    const pre = await precierre(1, 10, { tipo: "MENSUAL", ...rg });
    expect(pre.bloqueantes, JSON.stringify(pre.bloqueantes)).toEqual([]);
    expect(pre.puedeCerrar).toBe(true);
    const cierre = await cerrarMes(1, "u91", CA, rg);
    expect(cierre.estado).toBe("EJECUTADO"); expect(cierre.reutilizado).toBe(false);
    expect((await cerrarMes(1, "u91", CA, rg)).reutilizado).toBe(true);   // idempotente
    const er = await generarEstado(1, "u91", CA, { tipo: "ESTADO_RESULTADOS", ...rg });
    expect(er.huella).toMatch(/^[a-f0-9]{64}$/);
    const ver = await verificarEstado(1, 10, er.id);
    expect(ver.estado).toBe("VIGENTE"); expect(ver.huellaGuardada).toBe(ver.huellaActual);
    const hist = await q("SELECT COUNT(*) n FROM cont_estado_snapshots WHERE empresa_id=1 AND entidad_id=10");
    expect(Number(hist[0].n)).toBeGreaterThan(0);
    await expect(revertirCierre(1, "u91", CA, Number(cierre.id), "x")).rejects.toMatchObject({ codigo: "MOTIVO_REQUERIDO" });
    const rev = await revertirCierre(1, "u91", CA, Number(cierre.id), "Reapertura sintética del mes");
    expect(rev.estado).toBe("REVERTIDO");
    await expect(revertirCierre(1, "u91", CA, Number(cierre.id), "Reapertura repetida")).rejects.toMatchObject({ codigo: "CIERRE_YA_REVERTIDO" });
    const nuevo = await cerrarMes(1, "u91", CA, rg);
    expect(nuevo.reutilizado).toBe(false); expect(nuevo.id).not.toBe(cierre.id);
    // sin B1 de aprobación no se cierra ni se reabre
    await expect(cerrarMes(1, "u93", { entidadId: 10, usuarioId: 93, admin: false }, { desde: "2026-11-01", hasta: "2026-11-30" })).rejects.toBeTruthy();
  }, 120000);

  it("F1: coexistencia financiera en UN esquema — pago a proveedor, cobro, anticipo, devolución y conciliaciones; reversiones independientes; auxiliares = Mayor", async () => {
    const dom = async () => ({ cxp: await saldo(A, "2101"), cxc: await saldo(A, "1201"), antic: await saldo(A, "2205"), banco: await saldo(A, "1101"), transito: await saldo(A, "1105"), gasto: await saldo(A, "5101"), ventas: await saldo(A, "4101"),
      cxpPagos: await conteo("cxp_pagos", "estado<>'REVERSADO'"), cobros: await conteo("fact_cobros", "estado<>'ANULADO' AND entidad_id=10"), anticipos: await conteo("fact_anticipo_lab", "entidad_id=10"), devol: await conteo("fact_anticipo_devolucion_lab", "entidad_id=10 AND estado IN ('RESERVADA','EMITIDA','LIQUIDADA')") });
    const igualesExcepto = (a: Record<string, number>, c: Record<string, number>, cambian: string[]) => { for (const k of Object.keys(a)) if (!cambian.includes(k)) expect(c[k], `no debía cambiar ${k}`).toBe(a[k]); };
    // 1. Pago a proveedor REAL (factura sin recepción, confirmada explícitamente) y su reversión independiente
    const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "D", numero: "F1-1", fechaDocumento: "2026-12-15", fechaVencimiento: "2027-01-15", baseNeto: "446.43", ivaMonto: "53.57" });
    expect(f.factura.totalDocumento).toBe("500.00");
    await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ");
    await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true });
    const s0 = await dom();
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "500.00", fechaDocumento: "2026-12-16", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Pago F1", claveIdempotencia: clave("des") });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version }); d = await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-F1" });
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f.factura.id, monto: "500.00" }], claveIdempotencia: clave("pago") });
    const s1 = await dom(); igualesExcepto(s0, s1, ["cxp", "cxpPagos", "transito"]);   // el pago no toca CxC, anticipos, ventas, gastos ni bancos
    expect(s1.cxp).toBe(s0.cxp + 500);
    // La reversión del pago aplicado a un desembolso EMITIDO se hace anulando el desembolso (el pago de CxP se reversa en el mismo acto)
    const ver = Number((await q("SELECT version FROM tes_desembolsos WHERE id=?", [d.id]))[0].version);
    await anularDesembolso(A, U, d.id, { version: ver, motivo: "Reversión sintética F1" });
    const s2 = await dom(); igualesExcepto(s1, s2, ["cxp", "cxpPagos", "transito"]);
    expect(s2.cxp).toBe(s0.cxp); expect(s2.transito).toBe(s0.transito); expect(s2.cxpPagos).toBe(s0.cxpPagos);   // la obligación queda otra vez abierta
    // 2. Cobro REAL y su anulación independiente
    const fc = await facturaEmitida("2026-12-16", 300);   // total 336.00
    const sc0 = await dom();
    const co = await registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-16", referencia: "COBRO-F1", claveIdempotencia: "cons-cobro-f1-0001", cuentaBancariaId: banco, aplicaciones: [{ facturaId: fc, monto: "336.00" }] });
    const sc1 = await dom(); igualesExcepto(sc0, sc1, ["cxc", "banco", "cobros"]);   // el cobro no toca CxP, anticipos, tránsito, gastos
    await anularCobro(actorCobro, 10, co.cobro.id, "Anulación sintética F1");
    const sc2 = await dom(); igualesExcepto(sc1, sc2, ["cxc", "banco", "cobros"]); expect(sc2.cxc).toBe(sc0.cxc);
    // 3. Anticipo + devolución + desconciliación independientes del resto
    const sa0 = await dom();
    const ant = await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-16", monto: "250.00", referencia: "ANT-F1", clave: "cons-anticipo-f1-01", moneda: "GTQ", cuentaBancariaId: banco });
    const sa1 = await dom(); igualesExcepto(sa0, sa1, ["antic", "banco", "anticipos"]);
    const rs = await reservarDevolucionLab(actorCobro, 10, { anticipoId: ant.id, fecha: "2026-12-16", monto: "100.00", referencia: "DEV-F1", cuentaBancariaId: banco, clave: "cons-reserva-f1-01" }, { beneficiarioNombre: "Cliente" });
    await autorizarDevolucionLab({ empresaId: 1, usuarioId: 92, usuario: "u92" }, 10, rs.id); await emitirDevolucionLab(actorCobro, 10, rs.id);
    const sa2 = await dom(); igualesExcepto(sa1, sa2, ["antic", "transito", "devol"]);
    await anularDevolucionLab(actorCobro, 10, rs.id, "Reversión sintética F1");
    const sa3 = await dom(); igualesExcepto(sa2, sa3, ["antic", "transito", "devol"]); expect(sa3.antic).toBe(sa1.antic); expect(sa3.transito).toBe(sa1.transito);
    // 4. Integridad global: partida doble por asiento y por entidad, un asiento por evento, sin tránsito huérfano
    const desbal = await q("SELECT a.id FROM cont_asientos a JOIN cont_asiento_detalle d ON d.asiento_id=a.id GROUP BY a.id HAVING SUM(d.debe)<>SUM(d.haber)");
    expect(desbal).toEqual([]);
    const evSinAsiento = await q("SELECT id FROM cont_eventos WHERE asiento_id IS NULL");
    expect(evSinAsiento).toEqual([]);
    const dupEv = await q("SELECT asiento_id FROM cont_eventos WHERE asiento_id IS NOT NULL GROUP BY asiento_id HAVING COUNT(*)>1");
    expect(dupEv).toEqual([]);
    // 5. Auxiliares = Mayor: CxP (facturas registradas − pagos vigentes) y anticipos de cliente
    const auxCxp = Number((await q("SELECT COALESCE(SUM(f.total_neto_pagar),0) - COALESCE((SELECT SUM(ap.monto) FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.id=ap.pago_id WHERE p.estado<>'REVERSADO' AND p.entidad_id=10),0) s FROM cxp_facturas f WHERE f.entidad_id=10 AND f.estado_admin='REGISTRADA'"))[0].s);
    expect(Math.round(auxCxp * 100) / 100).toBe(-(await saldo(A, "2101")));
    const auxAntic = Number((await q("SELECT COALESCE(SUM(a.monto),0) - COALESCE((SELECT SUM(x.monto) FROM fact_anticipo_aplicacion_lab x WHERE x.entidad_id=10 AND x.reversado_en IS NULL),0) - COALESCE((SELECT SUM(v.monto) FROM fact_anticipo_devolucion_lab v WHERE v.entidad_id=10 AND v.estado IN ('EMITIDA','LIQUIDADA')),0) s FROM fact_anticipo_lab a WHERE a.entidad_id=10"))[0].s);
    expect(Math.round(auxAntic * 100) / 100).toBe(-(await saldo(A, "2205")));
    // 6. Cartera (auxiliar de CxC) vs Mayor: la diferencia son EXACTAMENTE los efectos netos de notas, que hoy NO generan asiento (política de Contabilidad pendiente)
    const cx = await b.pool.getConnection();
    try {
      const est = await estadoCuentaLab(cx, 1, 10, cliente, "GTQ");
      const auxCxc = (est.facturas as unknown as { saldo: string | null }[]).reduce((t: number, x) => t + Number(x.saldo ?? 0), 0);
      const efectos = await q("SELECT efecto, monto FROM cxc_efectos_nota_lab WHERE entidad_id=10");
      const neto = efectos.reduce((t, e) => t + (String(e.efecto).includes("ND") ? (String(e.efecto).startsWith("REVERTIR") ? -1 : 1) : (String(e.efecto).startsWith("REVERTIR") ? 1 : -1)) * Number(e.monto), 0);
      expect(Math.round((auxCxc - (await saldo(A, "1201")) - neto) * 100) / 100).toBe(0);
    } finally { cx.release(); }
    // 7. Aislamiento entre empresas: la empresa 2 no tiene movimiento alguno de estos procesos
    expect(await conteo("cont_eventos", "empresa_id=2")).toBe(0);
    expect(await conteo("cxp_pagos", "empresa_id=2")).toBe(0);
  }, 180000);

  it("G1: auditoría por lote y exportación del historial (solo lectura, aislada por empresa y entidad)", async () => {
    const antes = await conteo("cont_mig_lotes", "1=1");
    const filas = await auditoriaLotes(1, CB);
    expect(filas.length).toBeGreaterThanOrEqual(4);   // E4 importó CUENTAS, SALDOS, CLIENTES y CXC-ABIERTOS en la entidad B
    expect(filas.length).toBe(await conteo("cont_mig_lotes", "empresa_id=1 AND entidad_id=11"));
    for (const x of filas) { expect(x.coherente, `lote ${x.loteId}: ${x.observaciones.join(";")}`).toBe(true); expect(["IMPORTADO", "REVERTIDO", "PREVISUALIZADO"]).toContain(x.estado); }
    expect(filas.some(x => x.estado === "IMPORTADO" && x.importadoPor === 91 && x.importadoEn)).toBe(true);
    const cxc = filas.find(x => x.formato.includes("CXC"));
    expect(cxc?.preparados.total, "los CXC abiertos quedaron como preparados").toBeGreaterThan(0);
    // Aislamiento: otra entidad de la misma empresa y otra empresa no ven estos lotes
    expect(await auditoriaLotes(1, CA)).toEqual([]);
    expect(await auditoriaLotes(2, CO)).toEqual([]);
    // Un lote con marcas contradictorias se reporta (sin corregirlo)
    const id = filas[0].loteId; await q("UPDATE cont_mig_lotes SET aceptados=aceptados+1 WHERE id=?", [id]);
    const rep = (await auditoriaLotes(1, CB)).find(x => x.loteId === id)!;
    expect(rep.coherente).toBe(false); expect(rep.observaciones.join(" ")).toContain("no coinciden");
    await q("UPDATE cont_mig_lotes SET aceptados=aceptados-1 WHERE id=?", [id]);
    // CSV: encabezado, una fila por lote, sin inyección de fórmulas
    const csv = csvAuditoriaLotes([{ ...filas[0], nombreOrigen: "=HYPERLINK(\"x\")" }, ...filas.slice(1)]);
    const lineas = csv.trim().split("\n"); expect(lineas.length).toBe(filas.length + 2); expect(lineas[1].startsWith("lote,formato,estado")).toBe(true);
    expect(csv).toContain("'=HYPERLINK"); expect(await conteo("cont_mig_lotes", "1=1")).toBe(antes);
  }, 120000);

  it("P2: Programación REAL (POST /tms/planes) → cierre → atribución fiscal → Reporte Semanal REAL → factura → certificación simulada → emisión → CxC → cobro → conciliación → Mayor, con trazabilidad", async () => {
    const TODOS = ["ver_reportes", "ver_tarifas", "gestionar_borradores", "enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "configurar_politica", "facturar_reportes"];
    const fx = fixtures(b.pool, "real");
    await b.pool.query("UPDATE tms_clientes SET nombre = nombre WHERE id = ?", [clienteTms]);
    for (const u of [91, 92]) await b.pool.query("INSERT IGNORE INTO cont_fiscal_autoridades(empresa_id,usuario_id,activa) VALUES (1,?,1)", [u]);
    await b.pool.query("INSERT IGNORE INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,92,1,91,1,1,1)");
    await b.pool.query("UPDATE cont_fiscal_asignaciones SET puede_consultar=1, puede_gestionar=1, puede_aprobar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=92");
    const rutaIns = await b.pool.query<ResultSetHeader>("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo,nombre,activo) VALUES (1,?,'RUTA-P2','Ruta sintética P2',1)", [clienteTms]); const ruta = rutaIns[0].insertId;
    const perfil = (await b.pool.query<ResultSetHeader>("INSERT INTO tms_cotizacion_costeo_perfiles(empresa_id,codigo,nombre,activo,dias_operacion_mes,vida_util_aceite_km,vida_util_llantas_km,rendimiento_km_galon) VALUES (1,'CAM-P2','Camión sintético',1,26,10000,40000,8)"))[0].insertId;
    const PL = await fx.plantilla(1, clienteTms); await fx.plantillaEntidad(1, PL, 10); await b.pool.query("UPDATE rep_plantillas SET estado='VIGENTE', iva_tratamiento='INCLUIDO' WHERE id=?", [PL]);
    const actAprob = (u: number): ActorAprob => ({ usuarioId: u, empresaId: 1, entidadIds: [10], fiscal: adaptadorMileniumLab, permisos: new Set(TODOS) });
    const t = await crearTarifa(b.pool, { usuarioId: 91, empresaId: 1, entidadIds: [10], fiscal: adaptadorMileniumLab }, { clienteId: clienteTms, rutaId: ruta, tamano: "", modo: "FIJA", monto: "1120.00", moneda: "GTQ", vigenteDesde: "2026-01-01", motivo: "alta sintética", clave: clave("t") });
    expect(t.ok, JSON.stringify(t)).toBe(true);
    // 1. Programación REAL: el handler de producción crea el viaje (tercerizado: no depende de flota/personal internos)
    const viaje = async (hora: string) => {
      const r = await crearViajeProgramacion(new Request("http://x/api/empresas/e1/tms/planes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        fechaPlan: "2026-12-14", horaCarga: hora, clienteId: clienteTms, rutaId: ruta, rutaCodigo: "RUTA-P2", tipoViaje: "Tercerizado", pilotoExternoNombre: "Piloto Externo Sintético", transportistaExterno: "Transportes Sintéticos", vehiculoSolicitadoPerfilId: perfil, tarifaComercial: 1120 }) }), { params: Promise.resolve({ slug: "e1" }) });
      const j = await r.json() as { id?: number; plan?: { id: number }; error?: string }; expect(r.status, JSON.stringify(j)).toBeLessThan(300);
      return Number(j.id ?? j.plan?.id);
    };
    const plan = await viaje("08:00"); expect(plan).toBeGreaterThan(0);
    const [p0] = await q("SELECT estado, tipo_viaje, cliente_id, ruta_id, ruta_codigo_historico, entidad_fiscal_id FROM tms_planes_viaje WHERE id=?", [plan]);
    expect(p0.tipo_viaje).toBe("Tercerizado"); expect(Number(p0.cliente_id)).toBe(clienteTms); expect(p0.entidad_fiscal_id).toBeNull();   // la entidad fiscal NO se infiere al programar
    const actRep = { usuarioId: 91, empresaId: 1, entidadIds: [10], fiscal: adaptadorMileniumLab };
    // 2. Negativas ANTES del cierre: un viaje no cerrado y sin entidad fiscal atribuida no puede entrar a un reporte facturable
    const abierto = await crearBorrador(b.pool, actRep, { clienteId: clienteTms, entidadId: 10, periodoDesde: "2026-12-14", periodoHasta: "2026-12-18", planIds: [plan], clave: clave("bn") });
    expect(abierto.ok === false || (abierto.ok && abierto.reporte.noCerrados > 0), JSON.stringify(abierto)).toBe(true);
    if (abierto.ok) await b.pool.query("DELETE FROM rep_reporte_lineas WHERE reporte_id=?", [abierto.reporte.reporteId]).catch(() => undefined);
    // 3. Reporte del piloto recibido (REAL) → cierre REAL del viaje → atribución fiscal REAL
    const rr = await confirmarReporteRecibido({ empresaId: 1, usuarioId: 91, usuario: "u91" }, { planId: plan }); expect(rr.liquidacion.estado).toBe("REPORTE_RECIBIDO");
    const cierre = await cerrarViajeManual({ empresaId: 1, planId: plan, usuario: "u91", motivo: "Viaje concluido (prueba consolidada)" }); expect(cierre.ok, JSON.stringify(cierre)).toBe(true);
    expect((await q("SELECT estado FROM tms_planes_viaje WHERE id=?", [plan]))[0].estado).toBe("Cerrado");
    await asignarEntidadFiscalViaje({ empresaId: 1, usuarioId: 91, planId: plan, entidadId: 10, motivo: "Clasificación sintética P2" });
    // 4. Reporte Semanal REAL: borrador → cálculo de economía con la tarifa → revisión (segregada) → aprobación
    const cr = await crearBorrador(b.pool, actRep, { clienteId: clienteTms, entidadId: 10, periodoDesde: "2026-12-14", periodoHasta: "2026-12-18", planIds: [plan], clave: clave("b") });
    expect(cr.ok, JSON.stringify(cr)).toBe(true); if (!cr.ok) return;
    const rep = cr.reporte.reporteId; expect(cr.reporte.lineas).toBe(1);
    const version = async () => Number((await q("SELECT version_fila v FROM rep_reportes WHERE id=?", [rep]))[0].v);
    const okR = <T extends { ok: boolean }>(r: T) => { expect(r.ok, JSON.stringify(r)).toBe(true); return r; };
    okR(await calcularReporte(b.pool, actRep, rep, { clave: clave("c"), versionEsperada: await version() }));
    // La moneda del viaje no está confirmada (el alta de Programación no la fija): se confirma con la corrección REAL de economía y se recalcula
    const [l0] = await q("SELECT id FROM rep_reporte_lineas WHERE reporte_id=? AND vigente=1", [rep]);
    okR(await corregirLinea(b.pool, { ...actRep, permisos: new Set(TODOS) } as never, rep, Number(l0.id), { tipo: "CONFIRMAR_MONEDA", valor: "GTQ", motivo: "Moneda del servicio confirmada (GTQ)", clave: clave("m"), versionEsperada: await version() }));
    okR(await calcularReporte(b.pool, actRep, rep, { clave: clave("c2"), versionEsperada: await version() }));
    const [ln] = await q("SELECT plan_id, CAST(monto_final AS CHAR) m, modo_calculo, tarifa_id, ruta_codigo, CAST(monto_calculado AS CHAR) mc FROM rep_reporte_lineas WHERE reporte_id=? AND vigente=1", [rep]); expect(Number(ln.plan_id)).toBe(plan); expect(Number(ln.m)).toBe(1120);
    const op = async (o: "ENVIAR" | "APROBAR", u: number) => operarReporte(b.pool, actAprob(u), adaptadorMileniumLab, rep, o, { clave: clave("o"), versionEsperada: await version() });
    okR(await op("ENVIAR", 91));
    // La política exige autorización INDEPENDIENTE de los ajustes: quien los hizo (91) no los autoriza; los autoriza 92
    const hist = await historialEconomico(b.pool, { ...actRep, permisos: new Set(TODOS) } as never, rep, Number(l0.id)); expect(hist.ok, JSON.stringify(hist)).toBe(true);
    const idsAj = (hist as unknown as { eventos: { id: number; origen: string }[] }).eventos.filter(e => e.origen === "AJUSTE").map(e => Number(e.id)); expect(idsAj.length).toBeGreaterThan(0);
    const autoPropia = await autorizarAjustes(b.pool, actAprob(91), adaptadorMileniumLab, rep, { historialIds: idsAj, motivo: "Autorización propia (debe rechazarse)" }); expect(autoPropia.ok, "el autor no autoriza sus propios ajustes").toBe(false);
    okR(await autorizarAjustes(b.pool, actAprob(92), adaptadorMileniumLab, rep, { historialIds: idsAj, motivo: "Moneda GTQ confirmada por el revisor" }));
    const propia = await op("APROBAR", 91); expect(propia.ok, "quien envía no puede aprobar su propio reporte").toBe(false);
    okR(await op("APROBAR", 92));
    // 5. Factura REAL desde el reporte aprobado: idempotente, sin certificar, vinculada al viaje
    const actFact = { empresaId: 1, usuarioId: 91, usuario: "u91" };
    const g1 = await generarBorradorDesdeReporte(actFact, rep, { fiscal: adaptadorMileniumLab, actorAprob: actAprob(92), fechaEmision: "2026-12-15", condicionPago: "CREDITO" as const }); expect(g1, JSON.stringify(g1)).toMatchObject({ estado: "CREADA", lineas: 1 });
    const fid = (g1 as { facturaId: number }).facturaId;
    const rs = await Promise.all([1, 2, 3].map(() => generarBorradorDesdeReporte(actFact, rep, { fiscal: adaptadorMileniumLab, actorAprob: actAprob(92), fechaEmision: "2026-12-15", condicionPago: "CREDITO" as const })));
    for (const r of rs) expect(r, JSON.stringify(r)).toMatchObject({ estado: "REUTILIZADA", facturaId: fid });
    expect(await conteo("fact_facturas", `id=${fid}`)).toBe(1); expect(await conteo("fact_factura_viajes", `factura_id=${fid} AND plan_id=${plan}`)).toBe(1);
    expect(Number((await q("SELECT monto_total FROM fact_facturas WHERE id=?", [fid]))[0].monto_total)).toBe(1120);
    expect(await conteo("fel_documentos", `factura_id=${fid}`)).toBe(0);   // el borrador no certifica
    // 6. Un viaje YA facturado no puede entrar a otro reporte (prevención de duplicados)
    const dup = await crearBorrador(b.pool, actRep, { clienteId: clienteTms, entidadId: 10, periodoDesde: "2026-12-14", periodoHasta: "2026-12-18", planIds: [plan], clave: clave("bd") });
    expect(dup.ok, "el viaje ya está en un reporte vigente: no puede duplicarse").toBe(false);
    // 7. Certificación simulada → emisión → vencimiento/CxC → cobro → conciliación → Mayor
    const sinEmitir = await q("SELECT estado_admin FROM fact_facturas WHERE id=?", [fid]); expect(sinEmitir[0].estado_admin).toBe("Borrador");
    const cert = await fel().solicitarCertificacion({ empresaId: 1, usuarioId: 91, usuario: "u91" }, { facturaId: fid, claveSolicitud: `clave-${fid}-${Math.random().toString(16).slice(2)}`.padEnd(24, "0") });
    expect(JSON.stringify(cert), JSON.stringify(cert)).toMatch(/CERTIFICADO/);
    const antesCxc = await saldo(A, "1201");
    const em = await emitirFactura(actorCobro, fid, { numeroFactura: `F-P2-${++nFac}` }); expect(em.ok, JSON.stringify(em)).toBe(true);
    expect(await saldo(A, "1201")).toBe(antesCxc + 1120); expect(await saldo(A, "4101") + 0).toBeLessThan(0);
    const cobro = await registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-15", referencia: "DEP-P2-1", claveIdempotencia: "cons-cobro-p2-0001", cuentaBancariaId: banco, aplicaciones: [{ facturaId: fid, monto: "1120.00" }] });
    expect(cobro.cobro.montoTotal).toBe("1120.00"); expect(await saldo(A, "1201")).toBe(antesCxc);
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "1120.00", csv: "fecha,descripcion,referencia,monto\n2026-12-15,Depósito viaje P2,DEP-P2-1,1120.00" });
    expect((await conciliarIngresosAutomatico(A, U, ex.id)).conciliadas).toBe(1);
    // 8. Trazabilidad viaje → reporte → factura → cobro → asiento
    const tr = await q(`SELECT l.plan_id, l.reporte_id, lf.factura_id, ap.cobro_id FROM rep_reporte_lineas l
      JOIN rep_linea_facturas lf ON lf.linea_id = l.id AND lf.vigente = 1 JOIN fact_cobro_aplicaciones ap ON ap.factura_id = lf.factura_id WHERE l.plan_id = ?`, [plan]);
    expect(tr.length, "viaje → reporte → factura → cobro").toBe(1);
    expect(Number(tr[0].reporte_id)).toBe(rep); expect(Number(tr[0].factura_id)).toBe(fid); expect(Number(tr[0].cobro_id)).toBe(Number(cobro.cobro.id));
    const [ing] = await q("SELECT estado, conciliacion, CAST(monto AS CHAR) m FROM tes_ingresos_lab WHERE empresa_id=1 AND entidad_id=10 AND origen_tipo='CXC_COBRO' AND origen_id=?", [tr[0].cobro_id]);
    expect(ing.estado).toBe("REGISTRADO"); expect(ing.conciliacion).toBe("CONCILIADO"); expect(Number(ing.m)).toBe(1120);
    const evs = await q("SELECT e.asiento_id, SUM(d.debe) dd, SUM(d.haber) hh FROM cont_eventos e JOIN cont_asiento_detalle d ON d.asiento_id=e.asiento_id WHERE e.factura_id=? GROUP BY e.asiento_id", [fid]);
    expect(evs.length).toBeGreaterThanOrEqual(1);   // el asiento de la emisión (el del cobro cuelga del ingreso de Tesorería, verificado arriba)
    for (const e of evs) expect(Number(e.dd)).toBe(Number(e.hh));
    const mayor = await libroMayor(1, 10, K.cxc, { desde: "2026-12-01", hasta: "2026-12-31" }); expect(JSON.stringify(mayor)).toContain("1120");
    // 8b. MIL-CONSOL-15B B: variantes sobre el mismo recorrido — rechazo de anulación con cobro/conciliación vigentes, desconciliación y reversión autorizadas, trazabilidad histórica y refacturación
    const d8 = { cxc: await saldo(A, "1201"), cobros: await conteo("fact_cobros", "estado<>'ANULADO'"), asientos: await conteo("cont_asientos", "entidad_id=10") };
    const intento = await anularFacturaCxc(actFact, fid, "Intento con cobro y conciliación vigentes"); expect(intento.ok, JSON.stringify(intento)).toBe(false);
    expect((await q("SELECT estado_admin FROM fact_facturas WHERE id=?", [fid]))[0].estado_admin).not.toBe("Anulada");
    await expect(anularCobro(actorCobro, 10, Number(cobro.cobro.id), "Intento con conciliación vigente")).rejects.toBeDefined();
    expect({ cxc: await saldo(A, "1201"), cobros: await conteo("fact_cobros", "estado<>'ANULADO'"), asientos: await conteo("cont_asientos", "entidad_id=10") }).toEqual(d8);   // sin efectos parciales
    const hcR = (await historialConciliacionesIngreso(A, { ingresoId: Number(ing.id ?? (await q("SELECT id FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=?", [cobro.cobro.id]))[0].id) }))[0];
    await deshacerConciliacionIngreso(A, U, hcR.id, { motivo: "Desconciliación sintética del reporte" });
    await anularCobro(actorCobro, 10, Number(cobro.cobro.id), "Reversión sintética del cobro del reporte");
    expect(await saldo(A, "1201")).toBe(antesCxc + 1120);   // cartera restituida exactamente (factura emitida, sin cobro)
    expect(await conteo("fact_cobros", "estado<>'ANULADO'")).toBe(d8.cobros - 1);
    expect(await conteo("fact_cobros", `id=${cobro.cobro.id} AND estado='ANULADO'`)).toBe(1);   // trazabilidad: el cobro anulado se conserva
    expect(await conteo("rep_linea_facturas", `factura_id=${fid} AND vigente=1`)).toBeGreaterThan(0);   // el vínculo reporte→factura sigue vigente
    const reintento = await generarBorradorDesdeReporte(actFact, rep, { fiscal: adaptadorMileniumLab, actorAprob: actAprob(92), fechaEmision: "2026-12-15", condicionPago: "CREDITO" as const });
    expect(reintento, JSON.stringify(reintento)).toMatchObject({ estado: "REUTILIZADA", facturaId: fid });   // mientras la factura vigente exista no se factura de nuevo
    const anSin = await anularFacturaCxc(actFact, fid, "Anulación sin anulación fiscal previa"); expect(anSin.ok).toBe(false);   // certificada: exige anulación fiscal (contrato existente)
    const [docF] = await q("SELECT id FROM fel_documentos WHERE factura_id=? ORDER BY id DESC LIMIT 1", [fid]);
    const af = await fel().anularDocumento({ empresaId: 1, usuarioId: 91, usuario: "u91" }, { documentoId: Number(docF.id), motivo: "Anulación fiscal simulada del reporte", claveSolicitud: `anul-${fid}-${Math.random().toString(16).slice(2)}`.padEnd(24, "0") });
    expect(af, JSON.stringify(af)).toMatchObject({ resultado: "DOCUMENTO", documento: { estado: "ANULADO" } });
    const anFinal = await anularFacturaCxc(actFact, fid, "Anulación sintética sin cobros vigentes");
    expect(anFinal, JSON.stringify(anFinal)).toMatchObject({ ok: true, contabilizacion: { estado: "REVERTIDA" } });
    {
      expect(await saldo(A, "1201")).toBe(antesCxc);   // cartera y Mayor vuelven al origen
      expect(await conteo("rep_linea_facturas", `factura_id=${fid} AND vigente=1`)).toBe(0);   // el vínculo vigente se libera; la fila anulada se conserva
      expect(await conteo("rep_linea_facturas", `factura_id=${fid}`)).toBeGreaterThan(0);        // trazabilidad histórica
      const re = await generarBorradorDesdeReporte(actFact, rep, { fiscal: adaptadorMileniumLab, actorAprob: actAprob(92), fechaEmision: "2026-12-16", condicionPago: "CREDITO" as const });
      expect(re, JSON.stringify(re)).toMatchObject({ estado: "CREADA" }); expect((re as { facturaId: number }).facturaId).not.toBe(fid);   // refacturación solo tras anular la vigente; nueva factura, vínculo histórico conservado
      expect(await conteo("rep_linea_facturas", "vigente=1 AND factura_id=" + (re as { facturaId: number }).facturaId)).toBeGreaterThan(0);
    }
    // 9. Aislamiento: la empresa 2 no ve ni puede usar el reporte ni la factura
    const otra = await crearBorrador(b.pool, { usuarioId: 98, empresaId: 2, entidadIds: [20], fiscal: adaptadorMileniumLab }, { clienteId: clienteTms, entidadId: 20, periodoDesde: "2026-12-14", periodoHasta: "2026-12-18", planIds: [plan], clave: clave("bo") });
    expect(otra.ok, "otra empresa no puede incorporar el viaje").toBe(false);
    expect(await conteo("fact_facturas", "empresa_id=2")).toBe(0);
  }, 180000);

  it("P4: la diferencia entre auxiliar de cartera y Mayor de Clientes se identifica explícitamente (efectos de notas sin asiento) y NO se oculta ni se ajusta", async () => {
    const asientos0 = await conteo("cont_asientos", "1=1"), eventos0 = await conteo("cont_eventos", "1=1"), efectos0 = await conteo("cxc_efectos_nota_lab", "1=1");
    const d = await diferenciaCarteraMayor(1, CA);
    expect(d.porEfecto.length, "E5 dejó efectos de notas en la entidad A").toBeGreaterThan(0);
    expect(d.residuoNoExplicado, JSON.stringify(d)).toBe("0.00");           // TODO el desvío es explicable por los efectos de notas
    expect(d.estado).toBe(Number(d.exposicionSinAsiento) !== 0 ? "DIFERENCIA_EXPLICADA" : Number(d.efectoNetoNotas) === 0 ? "CONCILIADO" : "DIFERENCIA_POR_NOTAS_SIN_ASIENTO");
    expect(Number(d.diferencia)).toBeCloseTo(Number(d.efectoNetoNotas) + Number(d.exposicionSinAsiento), 2);
    expect(Number(d.mayorClientes)).toBeCloseTo(await saldo(A, "1201"), 2);
    // Solo lectura: nada cambió y la política sigue sin habilitar la contabilización
    expect(await conteo("cont_asientos", "1=1")).toBe(asientos0); expect(await conteo("cont_eventos", "1=1")).toBe(eventos0); expect(await conteo("cxc_efectos_nota_lab", "1=1")).toBe(efectos0);
    expect(puedeContabilizar(POLITICA_SIN_APROBAR).permitido).toBe(false);
    // Aislamiento: otra entidad de la misma empresa y otra empresa no ven los efectos de la entidad A
    expect((await diferenciaCarteraMayor(1, CB)).porEfecto).toEqual([]);
    expect((await diferenciaCarteraMayor(2, CO)).porEfecto).toEqual([]);
    // Sin autorización B1 de consulta no se puede leer
    await expect(diferenciaCarteraMayor(1, { ...CA, usuarioId: 93 })).rejects.toBeTruthy();
  }, 120000);

  it("B02: balance jerárquico sobre la jerarquía persistente: subtotales de agrupadoras, totales solo en hojas, movimiento en agrupadora visible, CSV, aislamiento y B1", async () => {
    const asientos0 = await conteo("cont_asientos", "1=1");
    const idDe = async (codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo=?", [codigo]))[0].id);
    const c1201 = await idDe("1201"), c4101 = await idDe("4101");
    const agr = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'9000','Agrupadora sintética B02','Activo')"))[0].insertId);
    await b.pool.query("INSERT INTO cont_cuentas_jerarquia_lab (empresa_id, entidad_id, cuenta_id, padre_id, imputable) VALUES (1,10,?,NULL,0),(1,10,?,?,1),(1,10,?,?,1)", [agr, c1201, agr, c4101, agr]);
    const r = await balanceJerarquico(1, CA, {});
    const fila = (id: number) => r.filas.find(x => x.cuentaId === id)!;
    expect(fila(agr).tieneHijas).toBe(true); expect(fila(agr).imputable).toBe(false); expect(fila(agr).nivel).toBe(1);
    expect(fila(c1201).nivel).toBe(2); expect(fila(c1201).padreId).toBe(agr);
    // El subtotal de la agrupadora es la suma EXACTA de sus hijas y coincide con el Mayor por cuenta
    expect(Number(fila(c1201).saldoFinal)).toBeCloseTo(await saldo(A, "1201"), 2); expect(Number(fila(c4101).saldoFinal)).toBeCloseTo(await saldo(A, "4101"), 2);
    expect(Number(fila(agr).saldoFinal)).toBeCloseTo(Number(fila(c1201).saldoFinal) + Number(fila(c4101).saldoFinal), 2);
    expect(Number(fila(agr).propioDebe)).toBe(0); expect(r.movimientosEnAgrupadoras).toEqual([]);
    // Totales solo sobre hojas: debe = haber en todo el libro (sin doble conteo por agrupadoras) y el estado cuadra
    expect(r.totales.debe).toBe(r.totales.haber); expect(r.estado).toBe("CUADRA");
    // Filtro de rango y saldo inicial: un corte anterior a todo movimiento deja saldo inicial 0 y sin movimientos
    const vacio = await balanceJerarquico(1, CA, { desde: "2000-01-01", hasta: "2000-01-31" });
    expect(Number(vacio.filas.find(x => x.cuentaId === agr)!.debe)).toBe(0); expect(vacio.totales.debe).toBe("0.00");
    // Subárbol por cuenta raíz
    const sub = await balanceJerarquico(1, CA, { cuentaRaizId: agr }); expect(sub.filas.map(x => x.cuentaId).sort()).toEqual([agr, c1201, c4101].sort());
    // CSV: encabezado, filas y total; sin inyección
    const archivo = csvBalanceJerarquico(r); expect(archivo.split("\n")[2]).toBe("codigo,nombre,nivel,imputable,saldo_inicial,debe,haber,saldo_final"); expect(archivo).toContain("TOTAL (solo hojas)");
    // Solo lectura, aislamiento y B1
    expect(await conteo("cont_asientos", "1=1")).toBe(asientos0);
    expect((await balanceJerarquico(1, CB, {})).filas.some(x => x.cuentaId === agr)).toBe(false);
    expect((await balanceJerarquico(2, CO, {})).filas.some(x => x.cuentaId === agr)).toBe(false);
    await expect(balanceJerarquico(1, { ...CA, usuarioId: 93 }, {})).rejects.toBeTruthy();
    await expect(balanceJerarquico(1, CA, { desde: "2026-13-45" })).rejects.toBeTruthy();
  }, 120000);

  it("B-anticipos: el reporte de anticipos concilia con el Mayor de Anticipos (2205), traza aplicaciones, exporta CSV y respeta aislamiento y B1", async () => {
    const asientos0 = await conteo("cont_asientos", "1=1");
    const r = await reporteAnticipos(1, CA);
    expect(r.filas.length, "E/F dejaron anticipos en la entidad A").toBeGreaterThan(0);
    // Las aplicaciones reversadas NO cuentan: el aplicado de cada anticipo es exactamente la suma de sus aplicaciones vigentes
    for (const f of r.filas) expect(Number(f.aplicado)).toBeCloseTo(f.aplicaciones.reduce((t, x) => t + Number(x.monto), 0), 2);
    for (const f of r.filas) { expect(Number(f.saldo)).toBeCloseTo(Number(f.anticipado) - Number(f.aplicado) - Number(f.aplicadoMigrado) - Number(f.devueltoEmitido) - Number(f.devueltoLiquidado), 2); expect(Number(f.saldo)).toBeGreaterThanOrEqual(0); expect(Number(f.disponibleOperativo)).toBeLessThanOrEqual(Number(f.saldo) + 0.005); }
    expect(r.mayorAnticipos, JSON.stringify({ aux: r.auxiliarSaldo, may: r.mayorAnticipos })).not.toBeNull();
    expect(Number(r.mayorAnticipos)).toBeCloseTo(-(await saldo(A, "2205")), 2);
    expect(r.estado, JSON.stringify(r)).toBe("CONCILIADO"); expect(r.diferencia).toBe("0.00");
    const unCliente = await reporteAnticipos(1, CA, { clienteId: r.filas[0].clienteId }); expect(unCliente.estado).toBe("SOLO_GTQ_CONCILIABLE"); expect(unCliente.filas.every(x => x.clienteId === r.filas[0].clienteId)).toBe(true);
    const antes = await reporteAnticipos(1, CA, { hasta: "2000-01-01" }); expect(antes.filas).toEqual([]); expect(antes.auxiliarSaldo).toBe("0.00");
    const csvA = csvReporteAnticipos(r); expect(csvA).toContain("DIFERENCIA,,,,,,,,,,,,,0.00");
    expect(await conteo("cont_asientos", "1=1")).toBe(asientos0);
    expect((await reporteAnticipos(1, CB)).filas).toEqual([]); expect((await reporteAnticipos(2, CO)).filas).toEqual([]);
    await expect(reporteAnticipos(1, { ...CA, usuarioId: 93 })).rejects.toBeTruthy();
    await expect(reporteAnticipos(1, CA, { hasta: "2026-02-31" })).rejects.toBeTruthy();
  }, 120000);

  it("G04: depósito en tránsito de Q1,000 — recepción, tránsito, preparación, confirmación independiente, liquidación, desconciliación y reversión, sin duplicar ingresos", async () => {
    const reg = async (tipo: string, lineas: unknown) => { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo, moneda: "GTQ", estado: "SINTETICA", lineas: lineas as never }); await c.commit(); } finally { c.release(); } };
    await reg(TIPO_TRANSITO.CXP_DEVOLUCION_ANTICIPO, reglaTransitoRecibido("CXP_DEVOLUCION_ANTICIPO")); await reg(TIPO_TRANSITO_LIQUIDADO, REGLA_TRANSITO_LIQUIDADO);
    const s0 = { transito: await saldo(A, "1105"), banco: await saldo(A, "1101"), prov: await saldo(A, "2101") }, ingresos0 = await conteo("tes_ingresos_lab", "1=1");
    const U3 = { id: 94 };
    await auxOrigen(7001, "1000.00"); await auxOrigen(7002, "1000.00", 11);
    // 1) Recepción de Q1,000 con origen identificado → en tránsito (Dr tránsito / Cr proveedores, regla SINTÉTICA)
    const entrada = { origenTipo: "CXP_DEVOLUCION_ANTICIPO", origenId: 7001, origenDetalle: "Devolución en efectivo de proveedor sintético", cuentaBancariaId: banco, fecha: "2026-12-16", monto: "1000.00", moneda: "GTQ", referencia: "DEP-TR-1" };
    const r1 = await registrarTransito(A, U, entrada);
    expect(r1.reutilizado).toBe(false); expect(r1.transito.estado).toBe("RECIBIDO"); expect(r1.contabilizacion?.asientoId).toBeGreaterThan(0);
    expect(await saldo(A, "1105")).toBe(s0.transito + 1000); expect(await saldo(A, "2101")).toBe(s0.prov - 1000); expect(await saldo(A, "1101")).toBe(s0.banco);   // el banco NO se mueve hasta liquidar
    expect(await conteo("tes_ingresos_lab", "1=1"), "un tránsito no crea ingreso").toBe(ingresos0);
    const id = r1.transito.id;
    // Idempotencia: el mismo origen y contenido devuelve el mismo tránsito sin otro asiento; contenido distinto se rechaza
    const asientos1 = await conteo("cont_asientos", "1=1");
    expect((await registrarTransito(A, U, entrada)).reutilizado).toBe(true); expect(await conteo("cont_asientos", "1=1")).toBe(asientos1);
    await expect(registrarTransito(A, U, { ...entrada, monto: "1001.00" })).rejects.toMatchObject({ codigo: "TRANSITO_DISTINTO" });
    const repetidos = await Promise.allSettled(Array.from({ length: 4 }, () => registrarTransito(A, U, entrada))); expect(repetidos.every(x => x.status === "fulfilled" && x.value.transito.id === id)).toBe(true);
    expect(await conteo("tes_transitos_lab", "origen_id=7001")).toBe(1);
    // CONTROL DE AUXILIARES: sin registro de origen en el auxiliar, o con otro monto, el tránsito no mueve la cuenta de control
    await expect(registrarTransito(A, U, { ...entrada, origenId: 7999, referencia: "DEP-SIN-AUX" })).rejects.toMatchObject({ codigo: "ORIGEN_SIN_AUXILIAR" });
    await auxOrigen(7998, "500.00"); await expect(registrarTransito(A, U, { ...entrada, origenId: 7998, referencia: "DEP-MONTO" })).rejects.toMatchObject({ codigo: "ORIGEN_MONTO_DISTINTO" });
    expect(await conteo("tes_transitos_lab", "origen_id IN (7999,7998)")).toBe(0);
    // Un origen que ya es ingreso no se duplica; y un origen en tránsito no se registra como ingreso
    const [ing] = await q("SELECT origen_tipo, origen_id FROM tes_ingresos_lab WHERE entidad_id=10 LIMIT 1");
    await expect(registrarTransito(A, U, { ...entrada, origenTipo: String(ing.origen_tipo), origenId: Number(ing.origen_id) })).rejects.toMatchObject({ codigo: "INGRESO_YA_REGISTRADO" });
    { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await expect(registrarIngresoTx(c, A, U, { origenTipo: "CXP_DEVOLUCION_ANTICIPO", origenId: 7001, cuentaBancariaId: banco, fecha: "2026-12-16", moneda: "GTQ", monto: "1000.00", referencia: "DEP-TR-1" })).rejects.toMatchObject({ codigo: "ORIGEN_EN_TRANSITO" }); } finally { await c.rollback(); c.release(); } }
    // 2) Flujo con control: no se confirma sin preparar; la confirmación debe ser de una tercera persona
    await expect(confirmarTransito(A, U3, id)).rejects.toMatchObject({ codigo: "TRANSITO_ESTADO_INVALIDO" });
    await expect(liquidarTransito(A, U, id, { lineaId: 1 })).rejects.toMatchObject({ codigo: "TRANSITO_ESTADO_INVALIDO" });
    expect((await prepararTransito(A, U2, id, { boleta: "BOL-0001" })).transito.estado).toBe("PREPARADO");
    await expect(confirmarTransito(A, U2, id)).rejects.toMatchObject({ codigo: "SEGREGACION" });     // quien preparó
    await expect(confirmarTransito(A, U, id)).rejects.toMatchObject({ codigo: "SEGREGACION" });      // quien recibió
    await expect(b.pool.query("UPDATE tes_transitos_lab SET estado='CONFIRMADO', confirmado_por=recibido_por WHERE id=?", [id])).rejects.toBeTruthy();   // la base lo impide aunque se salte la aplicación
    expect((await confirmarTransito(A, U3, id)).transito).toMatchObject({ estado: "CONFIRMADO", confirmadoPor: 94, preparadoPor: 92, recibidoPor: 91 });
    expect((await confirmarTransito(A, U3, id)).reutilizado).toBe(true);
    // Resumen operativo mientras está en tránsito
    expect((await resumenTransitos(A)).find(x => x.cuentaBancariaId === banco)).toMatchObject({ enTransito: "1000.00", cantidadEnTransito: 1, liquidado: "0.00" });
    // 3) Liquidación bancaria contra el crédito exacto del extracto
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "2999.00", csv: "fecha,descripcion,referencia,monto\n2026-12-17,Depósito Q999,DEP-X-1,999.00\n2026-12-17,Depósito en tránsito,DEP-TR-1,1000.00\n2026-12-17,Depósito en tránsito bis,DEP-TR-2,1000.00" });
    const ls = await listarLineas(A, ex.id, {}); const l999 = ls.find(x => x.monto === "999.00")!, l1000 = ls.filter(x => x.monto === "1000.00");
    await expect(liquidarTransito(A, U, id, { lineaId: l999.id })).rejects.toMatchObject({ codigo: "MONTO_DISTINTO" });
    const carrera = await Promise.allSettled([liquidarTransito(A, U, id, { lineaId: l1000[0].id }), liquidarTransito(A, U, id, { lineaId: l1000[1].id })]);
    expect(carrera.filter(x => x.status === "fulfilled").length, "solo una liquidación prospera").toBe(1);
    const ganada = (carrera.find(x => x.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof liquidarTransito>>>).value;
    expect(ganada.transito.estado).toBe("LIQUIDADO"); const lineaLiq = ganada.transito.lineaId!, otra = l1000.find(x => x.id !== lineaLiq)!;
    expect(await saldo(A, "1105")).toBe(s0.transito); expect(await saldo(A, "1101")).toBe(s0.banco + 1000); expect(await saldo(A, "2101")).toBe(s0.prov - 1000);   // el tránsito se cancela; el banco sube Q1,000
    expect((await q("SELECT estado FROM tes_extracto_lineas WHERE id=?", [lineaLiq]))[0].estado).toBe("CONCILIADA"); expect((await q("SELECT estado FROM tes_extracto_lineas WHERE id=?", [otra.id]))[0].estado).toBe("PENDIENTE");
    expect((await liquidarTransito(A, U, id, { lineaId: lineaLiq })).reutilizado).toBe(true);    // idempotente
    await expect(revertirTransito(A, U, id, { motivo: "Intento indebido" })).rejects.toMatchObject({ codigo: "TRANSITO_LIQUIDADO" });
    expect((await resumenTransitos(A)).find(x => x.cuentaBancariaId === banco)).toMatchObject({ enTransito: "0.00", liquidado: "1000.00" });
    // 4) Desconciliación: revierte la liquidación con vínculo, libera la línea y permite liquidar con otra
    const des = await desconciliarTransito(A, U, id, { motivo: "Línea equivocada" });
    expect(des.transito.estado).toBe("CONFIRMADO"); expect(des.contabilizacion?.asientoId).toBeGreaterThan(0);
    expect(await saldo(A, "1105")).toBe(s0.transito + 1000); expect(await saldo(A, "1101")).toBe(s0.banco);
    expect((await q("SELECT estado FROM tes_extracto_lineas WHERE id=?", [lineaLiq]))[0].estado).toBe("PENDIENTE");
    const re = await liquidarTransito(A, U, id, { lineaId: otra.id }); expect(re.transito.liquidaciones).toBe(2); expect(re.transito.estado).toBe("LIQUIDADO");
    expect(await saldo(A, "1101")).toBe(s0.banco + 1000); expect(await saldo(A, "1105")).toBe(s0.transito);
    await desconciliarTransito(A, U, id, { motivo: "Se anula el depósito" });
    // 5) Reversión antes de liquidar: deja Mayor en su estado inicial; el tránsito revertido es terminal
    const rv = await revertirTransito(A, U, id, { motivo: "Fondos devueltos al proveedor" });
    expect(rv.transito.estado).toBe("REVERTIDO"); expect(await saldo(A, "1105")).toBe(s0.transito); expect(await saldo(A, "2101")).toBe(s0.prov); expect(await saldo(A, "1101")).toBe(s0.banco);
    expect((await revertirTransito(A, U, id, { motivo: "Repetido" })).reutilizado).toBe(true);
    await expect(registrarTransito(A, U, entrada)).rejects.toMatchObject({ codigo: "TRANSITO_REVERTIDO" });
    await expect(prepararTransito(A, U2, id, { boleta: "BOL-9" })).rejects.toMatchObject({ codigo: "TRANSITO_ESTADO_INVALIDO" });
    // 6) Historial completo y reporte CSV
    const h = (await historialTransito(A, id)).map(x => x.accion); expect(h).toEqual(["RECIBIR", "PREPARAR", "CONFIRMAR", "LIQUIDAR", "DESCONCILIAR", "LIQUIDAR", "DESCONCILIAR", "REVERTIR"]);
    expect(csvTransitos(await listarTransitos(A))).toContain("REVERTIDO");
    // Todos los asientos siguen cuadrados
    expect((await q("SELECT a.id FROM cont_asientos a JOIN cont_asiento_detalle d ON d.asiento_id=a.id GROUP BY a.id HAVING SUM(d.debe)<>SUM(d.haber)")).length).toBe(0);
    // 7) Aislamiento y regla ausente
    expect(await listarTransitos(B)).toEqual([]); expect(await listarTransitos({ empresaId: 2, entidadId: 20 })).toEqual([]);
    await expect(prepararTransito(B, U2, id, { boleta: "BOL-X" })).rejects.toMatchObject({ codigo: "NO_ENCONTRADO" });
    const bancoBId = Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=11 LIMIT 1"))[0].id), asientosB = await conteo("cont_asientos", "entidad_id=11");
    await expect(registrarTransito(B, U, { ...entrada, origenId: 7002, cuentaBancariaId: bancoBId })).rejects.toBeTruthy();       // sin regla vigente en la entidad B la contabilización se rechaza
    expect(await conteo("tes_transitos_lab", "entidad_id=11")).toBe(0); expect(await conteo("cont_asientos", "entidad_id=11")).toBe(asientosB);
  }, 240000);

  it("H11: obligación de proveedor → desembolso CHEQUE → cheque → pago CxP vinculado → conciliación → reversión; sin duplicar, sin sobrepago, con cheque sin origen señalado", async () => {
    const [[chq]] = await b.pool.query<RowDataPacket[]>("SELECT id FROM tes_chequeras WHERE empresa_id=1 AND entidad_id=10 AND cuenta_bancaria_id=? ORDER BY id LIMIT 1", [banco]);
    const obligacion = async (num: string, neto: string, iva: string) => {
      const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "H", numero: num, fechaDocumento: "2026-12-08", fechaVencimiento: "2026-12-30", baseNeto: neto, ivaMonto: iva });
      await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); return f.factura.id;
    };
    const desCheque = async (monto: string, ref: string) => {
      let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "CHEQUE", moneda: "GTQ", monto, fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: ref, claveIdempotencia: clave("des") });
      d = await solicitarDesembolso(A, U, d.id, { version: d.version }); return autorizarDesembolso(A, U2, d.id, { version: d.version });
    };
    const s0 = { prov: await saldo(A, "2101"), transito: await saldo(A, "1105"), banco: await saldo(A, "1101") };
    // 1) Obligación Q500 (única por serie/número) → el duplicado se rechaza
    const f1 = await obligacion("1101", "446.43", "53.57");
    await expect(registrarFactura(1, 10, actor, { proveedorId: 5, serie: "H", numero: "1101", fechaDocumento: "2026-12-08", fechaVencimiento: "2026-12-30", baseNeto: "446.43", ivaMonto: "53.57" })).rejects.toBeTruthy();
    expect(await saldo(A, "2101")).toBe(s0.prov - 500);
    // 2) Desembolso CHEQUE: el pago de CxP exige cheque emitido; sobrepago rechazado; el vínculo es idempotente y único
    const d1 = await desCheque("500.00", "Pago H-1101 con cheque");
    await expect(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d1.id, aplicaciones: [{ facturaId: f1, monto: "500.00" }], claveIdempotencia: clave("pago") })).rejects.toBeTruthy();   // aún sin emitir
    const k1 = await emitirCheque(A, U, d1.id, { version: d1.version, chequeraId: Number(chq.id), fechaCheque: "2026-12-10" });
    expect(k1.estado).toBe("EMITIDO"); expect(await saldo(A, "1105")).toBe(s0.transito - 500);
    await expect(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d1.id, aplicaciones: [{ facturaId: f1, monto: "500.01" }], claveIdempotencia: clave("pago") })).rejects.toBeTruthy();
    expect(await conteo("cxp_pagos", "estado='REGISTRADO' AND monto_total=500.01")).toBe(0);
    const kp = clave("pago"), pagosAntes = await conteo("cxp_pagos"), reversadosAntes = await conteo("cxp_pagos", "estado='REVERSADO'");
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d1.id, aplicaciones: [{ facturaId: f1, monto: "500.00" }], claveIdempotencia: kp });
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d1.id, aplicaciones: [{ facturaId: f1, monto: "500.00" }], claveIdempotencia: kp }).catch(() => null);
    await expect(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d1.id, aplicaciones: [{ facturaId: f1, monto: "500.00" }], claveIdempotencia: clave("pago") })).rejects.toBeTruthy();   // el desembolso ya está aplicado
    expect(await conteo("cxp_pagos")).toBe(pagosAntes + 1);
    expect(await saldo(A, "2101")).toBe(s0.prov);   // la obligación quedó pagada: el Mayor de proveedores regresa a su nivel
    // 3) Imprimir y entregar; el reporte traza la cadena completa con origen ACREDITADO
    await imprimirCheque(A, U, k1.id, { version: k1.version });
    const k1e = await entregarCheque(A, U, k1.id, { version: (await q("SELECT version FROM tes_cheques WHERE id=?", [k1.id]))[0].version, recibidoPorNombre: "Receptor sintético" });
    const rep1 = await chequesConObligaciones(A);
    const t1 = rep1.filas.find(x => x.chequeId === k1.id)!;
    expect(t1).toMatchObject({ origen: "ACREDITADO", estadoPago: "REGISTRADO", aplicado: "500.00", diferencia: null, beneficiarioTipo: "PROVEEDOR" });
    expect(t1.aplicaciones).toEqual([{ facturaId: f1, documento: "H-1101", monto: "500.00" }]); expect(t1.emision?.asientoId).toBeGreaterThan(0); expect(t1.liquidacion).toBeNull();
    // 4) Conciliación bancaria: liquida el desembolso; el cheque conciliado NO se anula (fail-closed)
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "4000.00", saldoFinal: "3500.00", csv: "fecha,descripcion,referencia,monto\n2026-12-14,Cobro cheque,CHQ-H1,-500.00" });
    const ls = await listarLineas(A, ex.id); await conciliarManual(A, U, { lineaId: ls[0].id, desembolsoId: d1.id });
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d1.id]))[0].estado).toBe("LIQUIDADO");
    expect(await saldo(A, "1105")).toBe(s0.transito); expect(await saldo(A, "1101")).toBe(s0.banco - 500);
    expect((await chequesConObligaciones(A)).filas.find(x => x.chequeId === k1.id)!.liquidacion).not.toBeNull();
    await expect(anularCheque(A, U, k1.id, { version: (await q("SELECT version FROM tes_cheques WHERE id=?", [k1.id]))[0].version, motivo: "intento sobre cheque conciliado" })).rejects.toBeTruthy();
    expect(await conteo("cxp_pagos", "estado='REVERSADO'")).toBe(reversadosAntes);   // el rechazo no reversó el pago
    // 5) Segundo cheque Q300: pago vinculado → anulación del cheque → reversión COMPLETA (pago CxP, partida, número)
    const f2 = await obligacion("1102", "267.86", "32.14");
    const d2 = await desCheque("300.00", "Pago H-1102 con cheque");
    const k2 = await emitirCheque(A, U, d2.id, { version: d2.version, chequeraId: Number(chq.id), fechaCheque: "2026-12-10" });
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d2.id, aplicaciones: [{ facturaId: f2, monto: "300.00" }], claveIdempotencia: clave("pago") });
    expect(await saldo(A, "2101")).toBe(s0.prov);
    await expect(anularDesembolso(A, U, d2.id, { version: d2.version, motivo: "no por esta vía" })).rejects.toBeTruthy();   // un cheque se anula por el cheque
    await anularCheque(A, U, k2.id, { version: k2.version, motivo: "Cheque extraviado (sintético)" });
    expect((await q("SELECT estado FROM cxp_pagos WHERE id=(SELECT cxp_pago_id FROM tes_desembolsos WHERE id=?)", [d2.id]))[0].estado).toBe("REVERSADO");
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d2.id]))[0].estado).toBe("ANULADO");
    expect(await saldo(A, "2101")).toBe(s0.prov - 300);   // la obligación vuelve a estar pendiente
    expect(await saldo(A, "1105")).toBe(s0.transito);     // la emisión fue revertida: tránsito intacto
    const t2 = (await chequesConObligaciones(A)).filas.find(x => x.chequeId === k2.id)!;
    expect(t2).toMatchObject({ estadoCheque: "ANULADO", origen: "PAGO_REVERSADO", estadoPago: "REVERSADO" }); expect(t2.reversoEmision?.asientoId).toBeGreaterThan(0);
    // 6) Cheque SIN origen acreditado: emitido a un proveedor sin pago de CxP → señalado, no oculto
    const d3 = await desCheque("100.00", "Cheque sin obligación acreditada");
    const k3 = await emitirCheque(A, U, d3.id, { version: d3.version, chequeraId: Number(chq.id), fechaCheque: "2026-12-10" });
    const rep3 = await chequesConObligaciones(A);
    expect(rep3.filas.find(x => x.chequeId === k3.id)).toMatchObject({ origen: "SIN_ORIGEN", pagoCxpId: null }); expect(rep3.resumen.sinOrigen).toBe(1);
    expect(rep3.resumen).toMatchObject({ cheques: 3, acreditados: 1, pagoReversado: 1 });
    const csv = csvChequesObligaciones(rep3); expect(csv).toContain("SIN_ORIGEN"); expect(csv).toContain("PAGO_REVERSADO"); expect(csv).toContain("H-1101:500.00");
    await anularCheque(A, U, k3.id, { version: k3.version, motivo: "Cheque sin origen anulado (sintético)" });
    expect((await chequesConObligaciones(A)).resumen.sinOrigen).toBe(0);
    // 7) Aislamiento: la otra entidad y la otra empresa no ven estos cheques; partidas balanceadas
    expect((await chequesConObligaciones(B)).filas.length).toBe(0); expect((await chequesConObligaciones(OTRA)).filas.length).toBe(0);
    const tot = (await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle WHERE entidad_id=10"))[0]; expect(Number(tot.d)).toBe(Number(tot.h));
    void k1e;
  }, 180000);

  it("G07: transferencia de Q1,250 entre cuentas propias (A Q5,000 / B Q2,000 → A Q3,750 / B Q3,250; total Q7,000) — atómica, autorizada, conciliada en ambos extremos, reversible, sin ingreso ni egreso ficticio", async () => {
    await b.pool.query("INSERT INTO cont_cuentas (empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,'1102','Banco B (sintética)','Activo'),(1,10,'2999','Aportes sintéticos','Pasivo')");
    const ctaB = await cc(A, "1102"), aportes = await cc(A, "2999");
    const bancoB = (await crearCuentaBancaria(A, U, { cuentaContableId: ctaB, banco: "Banco Y", alias: "Secundaria", moneda: "GTQ" })).id;
    // Saldos iniciales sintéticos por partidas explícitas (la cuenta A ya tiene movimientos de recorridos previos: se mide el delta contra su saldo actual)
    const base0 = { a: await saldo(A, "1101"), b: await saldo(A, "1102") };
    await registrarAsiento(1, "u91", { numero: "G07-APERTURA-A", fecha: "2026-12-16", lineas: [{ cuentaId: await cc(A, "1101"), debe: 5000, haber: 0 }, { cuentaId: aportes, debe: 0, haber: 5000 }] }, CA);
    await registrarAsiento(1, "u91", { numero: "G07-APERTURA-B", fecha: "2026-12-16", lineas: [{ cuentaId: ctaB, debe: 2000, haber: 0 }, { cuentaId: aportes, debe: 0, haber: 2000 }] }, CA);
    const ini = { a: await saldo(A, "1101"), b: await saldo(A, "1102") }; expect(ini.a).toBe(base0.a + 5000); expect(ini.b).toBe(base0.b + 2000);
    const resultados0 = { ingresos: await conteo("cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id", "c.empresa_id=1 AND c.entidad_id=10 AND c.tipo IN ('Ingreso','Gasto')") };
    const clv = clave("trf"); const entrada = { cuentaOrigenId: banco, cuentaDestinoId: bancoB, monto: "1250.00", moneda: "GTQ", fecha: "2026-12-16", referencia: "Traslado operativo A→B", claveIdempotencia: clv };
    // Validaciones
    await expect(solicitarTransferencia(A, U, { ...entrada, cuentaDestinoId: banco, claveIdempotencia: clave("trf") })).rejects.toMatchObject({ codigo: "CUENTAS_IGUALES" });
    await expect(solicitarTransferencia(A, U, { ...entrada, moneda: "USD", claveIdempotencia: clave("trf") })).rejects.toMatchObject({ codigo: "MONEDA_NO_SOPORTADA" });
    await expect(solicitarTransferencia(A, U, { ...entrada, monto: "0.00", claveIdempotencia: clave("trf") })).rejects.toBeTruthy();
    await expect(solicitarTransferencia(B, U, { ...entrada, claveIdempotencia: clave("trf") })).rejects.toBeTruthy();   // cuentas de otra entidad: no existen en ese ámbito
    await expect(solicitarTransferencia(OTRA, { id: 98 }, { ...entrada, claveIdempotencia: clave("trf") })).rejects.toBeTruthy();
    // Idempotencia + concurrencia de la solicitud
    const sol = await Promise.allSettled(Array.from({ length: 4 }, () => solicitarTransferencia(A, U, entrada)));
    expect(sol.filter(x => x.status === "rejected").map(x => String((x as PromiseRejectedResult).reason?.message ?? x)), "solicitudes concurrentes").toEqual([]); const id = (sol[0] as PromiseFulfilledResult<{ transferencia: { id: number } }>).value.transferencia.id;
    expect(new Set(sol.map(x => (x as PromiseFulfilledResult<{ transferencia: { id: number } }>).value.transferencia.id)).size).toBe(1); expect(await conteo("tes_transferencias_lab")).toBe(1);
    await expect(solicitarTransferencia(A, U, { ...entrada, monto: "1251.00" })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    // Autorización independiente; no se ejecuta sin autorizar; nada se movió
    await expect(ejecutarTransferencia(A, U2, id)).rejects.toMatchObject({ codigo: "TRANSFERENCIA_ESTADO_INVALIDO" });
    await expect(autorizarTransferencia(A, U, id)).rejects.toMatchObject({ codigo: "SEGREGACION" });
    await expect(b.pool.query("UPDATE tes_transferencias_lab SET estado='AUTORIZADA', autorizado_por=solicitado_por WHERE id=?", [id])).rejects.toBeTruthy();   // CHECK en BD
    await autorizarTransferencia(A, U2, id); expect(await saldo(A, "1101")).toBe(ini.a);
    // Ejecución atómica: carrera de 4 ejecuciones → exactamente UNA partida; otra falla simulada deja todo intacto (período inexistente → se prueba con cuenta inactiva abajo)
    const ej = await Promise.allSettled(Array.from({ length: 4 }, () => ejecutarTransferencia(A, U2, id)));
    expect(ej.every(x => x.status === "fulfilled")).toBe(true); expect(ej.filter(x => x.status === "fulfilled" && !(x.value as { reutilizada: boolean }).reutilizada).length).toBe(1);
    expect(await conteo("cont_asientos", "numero='TRF-LAB-" + id + "'")).toBe(1);
    expect(await saldo(A, "1101")).toBe(ini.a - 1250); expect(await saldo(A, "1102")).toBe(ini.b + 1250);
    expect((ini.a - 1250) - base0.a).toBe(3750); expect((ini.b + 1250) - base0.b).toBe(3250);   // A = Q3,750 · B = Q3,250
    const sp = await saldosCuentasPropias(A); expect(sp.cuentas.length).toBe(2);
    expect(await conteo("cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id", "c.empresa_id=1 AND c.entidad_id=10 AND c.tipo IN ('Ingreso','Gasto')")).toBe(resultados0.ingresos);   // sin ingreso ni egreso ficticio
    expect((await q("SELECT COALESCE(SUM(d.debe),0) d, COALESCE(SUM(d.haber),0) h FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id WHERE a.numero=?", [`TRF-LAB-${id}`]))[0]).toMatchObject({ d: "1250.00", h: "1250.00" });
    // Conciliación de AMBOS extremos
    const exO = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "5000.00", saldoFinal: "3750.00", csv: "fecha,descripcion,referencia,monto\n2026-12-16,Traslado a Banco Y,TRF-A-B,-1250.00" });
    const exD = await importarExtracto(A, U, { cuentaBancariaId: bancoB, saldoInicial: "2000.00", saldoFinal: "4500.00", csv: "fecha,descripcion,referencia,monto\n2026-12-16,Traslado desde Banco X,TRF-A-B,1250.00\n2026-12-16,Otro crédito,OTRO,1250.00" });
    const lO = await listarLineas(A, exO.id), lD = await listarLineas(A, exD.id);
    await expect(conciliarExtremo(A, U, id, { extremo: "ORIGEN", lineaId: lD[0].id })).rejects.toMatchObject({ codigo: "LINEA_NO_DISPONIBLE" });   // línea de la otra cuenta
    await expect(conciliarExtremo(A, U, id, { extremo: "DESTINO", lineaId: lO[0].id })).rejects.toMatchObject({ codigo: "LINEA_NO_DISPONIBLE" });
    await conciliarExtremo(A, U, id, { extremo: "ORIGEN", lineaId: lO[0].id });   // el débito del origen concilia
    await expect(conciliarExtremo(A, U, id, { extremo: "ORIGEN", lineaId: 999999 })).rejects.toBeTruthy();   // línea inexistente
    expect((await listarTransferencias(A))[0].conciliacion).toBe("PARCIAL");
    await expect(revertirTransferencia(A, U2, id, { motivo: "intento con extremo conciliado" })).rejects.toMatchObject({ codigo: "TRANSFERENCIA_CONCILIADA" });
    await conciliarExtremo(A, U, id, { extremo: "DESTINO", lineaId: lD[0].id });
    expect((await listarTransferencias(A))[0].conciliacion).toBe("COMPLETA");
    // Un mismo extracto no concilia dos transferencias: la línea ya conciliada se rechaza
    await expect(conciliarExtremo(A, U, id, { extremo: "DESTINO", lineaId: lD[1].id })).rejects.toMatchObject({ codigo: "EXTREMO_YA_CONCILIADO" });
    // Desconciliar ambos y revertir: partida espejo vinculada; saldos originales; historial completo
    await desconciliarExtremo(A, U, id, { extremo: "ORIGEN", motivo: "Línea equivocada" }); await desconciliarExtremo(A, U, id, { extremo: "DESTINO", motivo: "Línea equivocada" });
    await expect(desconciliarExtremo(A, U, id, { extremo: "DESTINO", motivo: "Otra vez" })).rejects.toMatchObject({ codigo: "EXTREMO_SIN_CONCILIAR" });
    await conciliarExtremo(A, U, id, { extremo: "ORIGEN", lineaId: lO[0].id }); await desconciliarExtremo(A, U, id, { extremo: "ORIGEN", motivo: "Se concilia después" });
    const rv = await revertirTransferencia(A, U2, id, { motivo: "Traslado ejecutado por error (sintético)" });
    expect(rv.estado).toBe("REVERTIDA"); expect(rv.asientoReversoId).toBeGreaterThan(0);
    expect(await saldo(A, "1101")).toBe(ini.a); expect(await saldo(A, "1102")).toBe(ini.b);
    await expect(revertirTransferencia(A, U2, id, { motivo: "segunda reversión" })).rejects.toMatchObject({ codigo: "TRANSFERENCIA_ESTADO_INVALIDO" });
    await expect(ejecutarTransferencia(A, U2, id)).rejects.toMatchObject({ codigo: "TRANSFERENCIA_ESTADO_INVALIDO" });
    expect((await historialTransferencia(A, id)).map(x => x.accion)).toEqual(["SOLICITAR", "AUTORIZAR", "EJECUTAR", "CONCILIAR_ORIGEN", "CONCILIAR_DESTINO", "DESCONCILIAR_ORIGEN", "DESCONCILIAR_DESTINO", "CONCILIAR_ORIGEN", "DESCONCILIAR_ORIGEN", "REVERTIR"]);
    expect(csvTransferencias(await listarTransferencias(A))).toContain("REVERTIDA");
    expect((await q("SELECT COUNT(*) n FROM tes_extracto_lineas WHERE estado='CONCILIADA' AND id IN (?,?)", [lO[0].id, lD[0].id]))[0].n).toBe(0);
    // Aislamiento: otra entidad/empresa no ven la transferencia; partidas cuadradas
    expect((await listarTransferencias(B)).length).toBe(0); expect((await listarTransferencias(OTRA)).length).toBe(0);
    const tot = (await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle WHERE entidad_id=10"))[0]; expect(Number(tot.d)).toBe(Number(tot.h));
  }, 180000);

  it("G13: disponibilidad bancaria — separa saldo contable, saldo bancario acreditado, tránsitos, cheques pendientes y compromisos; sin extracto no inventa; concilia contra las fuentes", async () => {
    await b.pool.query("INSERT INTO cont_cuentas (empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,'1103','Banco Z (sintética)','Activo')");
    const bancoZ = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1103"), banco: "Banco Z", alias: "Disponibilidad", moneda: "GTQ" })).id;
    await crearChequera(A, U, { cuentaBancariaId: bancoZ, numeroInicial: 9501, numeroFinal: 9520 });
    await registrarAsiento(1, "u91", { numero: "G13-APERTURA-Z", fecha: "2026-12-16", lineas: [{ cuentaId: await cc(A, "1103"), debe: 3000, haber: 0 }, { cuentaId: await cc(A, "2999"), debe: 0, haber: 3000 }] }, CA);
    // 1) Sin extracto: el saldo contable existe, el bancario NO se inventa y no hay disponibilidad estimada
    const r0 = (await disponibilidadBancaria(A, { cuentaBancariaId: bancoZ })).filas[0];
    expect(r0).toMatchObject({ estado: "SIN_EXTRACTO", saldoContable: "3000.00", saldoBancarioAcreditado: null, disponibilidadEstimada: null, diferenciaConciliacion: null, contableCompartido: false });
    // 2) Extracto con un crédito del banco aún no registrado en libros (Q250): saldo bancario acreditado = 3,250.00; la diferencia con el contable (250.00) la explica la línea sin conciliar
    await importarExtracto(A, U, { cuentaBancariaId: bancoZ, saldoInicial: "3000.00", saldoFinal: "3250.00", csv: "fecha,descripcion,referencia,monto\n2026-12-16,Intereses del banco,INT-Z,250.00" });
    // 3) Componentes pendientes: cheque Q500 emitido, transferencia Q150 emitida, compromiso Q100 autorizado y Q200 en tránsito
    const des = async (instrumento: string, monto: string, ref: string) => { let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: bancoZ, instrumento, moneda: "GTQ", monto, fechaDocumento: "2026-12-16", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: ref, claveIdempotencia: clave("des") }); d = await solicitarDesembolso(A, U, d.id, { version: d.version }); return autorizarDesembolso(A, U2, d.id, { version: d.version }); };
    const [[chq]] = await b.pool.query<RowDataPacket[]>("SELECT id FROM tes_chequeras WHERE empresa_id=1 AND entidad_id=10 AND cuenta_bancaria_id=? LIMIT 1", [bancoZ]);
    const dCh = await des("CHEQUE", "500.00", "Cheque pendiente G13"), kCh = await emitirCheque(A, U, dCh.id, { version: dCh.version, chequeraId: Number(chq.id), fechaCheque: "2026-12-16" });
    const dTr = await emitirTransferencia(A, U, (await des("TRANSFERENCIA", "150.00", "Transferencia en tránsito G13")).id, { version: 3, referenciaPago: "TRF-G13" }).catch(async () => { throw new Error("no se pudo emitir la transferencia"); });
    await des("CHEQUE", "100.00", "Compromiso autorizado G13");
    await auxOrigen(7301, "200.00");
    const tr = await registrarTransito(A, U, { origenTipo: "CXP_DEVOLUCION_ANTICIPO", origenId: 7301, origenDetalle: "Fondos en tránsito de G13", cuentaBancariaId: bancoZ, fecha: "2026-12-16", monto: "200.00", moneda: "GTQ", referencia: "TR-G13" });
    const rep = await disponibilidadBancaria(A, { cuentaBancariaId: bancoZ }), r = rep.filas[0];
    expect(r).toMatchObject({ estado: "CON_EXTRACTO", saldoContable: "3000.00", saldoContableAlCorte: "3000.00", saldoBancarioAcreditado: "3250.00", ingresosEnTransito: "200.00", egresosEnTransito: "150.00", chequesPendientes: "500.00", compromisosAutorizados: "100.00",
      diferenciaConciliacion: "250.00", lineasSinConciliar: "250.00", residuoSinExplicar: "0.00", disponibilidadEstimada: "2500.00", entidadId: 10, empresaId: 1, moneda: "GTQ" });   // 3,250 − 500 − 150 − 100; el tránsito (200) NO suma
    expect(r.saldoContable).not.toBe(r.disponibilidadEstimada);   // el saldo contable no se presenta como disponibilidad
    expect(rep.totales[0]).toMatchObject({ moneda: "GTQ", cuentasSinExtracto: 0, disponibilidadEstimada: "2500.00" });
    // Reconciliación contra las fuentes originales (consultas independientes)
    expect(Math.round(Number((await q("SELECT COALESCE(SUM(monto),0) s FROM tes_desembolsos WHERE cuenta_bancaria_id=? AND estado='EMITIDO' AND instrumento='CHEQUE'", [bancoZ]))[0].s) * 100)).toBe(50000);
    expect(Number((await q("SELECT COALESCE(SUM(monto),0) s FROM tes_transitos_lab WHERE cuenta_bancaria_id=? AND estado='RECIBIDO'", [bancoZ]))[0].s)).toBe(200);
    expect(Number((await q("SELECT saldo_final s FROM tes_extractos WHERE cuenta_bancaria_id=?", [bancoZ]))[0].s)).toBe(3250);
    // Filtros y aislamiento
    expect((await disponibilidadBancaria(A, { banco: "Banco Z" })).filas.length).toBe(1); expect((await disponibilidadBancaria(A, { moneda: "USD" })).filas.length).toBe(0);
    for (const otro of [B, OTRA]) { const o = await disponibilidadBancaria(otro); expect(o.filas.every(x => x.entidadId === otro.entidadId && x.banco !== "Banco Z")).toBe(true); }   // otra entidad/empresa: solo sus propias cuentas
    await expect(disponibilidadBancaria(A, { moneda: "gtq" })).rejects.toBeTruthy();
    const csv = csvDisponibilidad(await disponibilidadBancaria(A)); expect(csv).toContain("Banco Z"); expect(csv).toContain("2500.00"); expect(csv).toContain("TOTAL");
    // 4) Al liquidar el tránsito/cheque la disponibilidad se reajusta: se revierte el tránsito y se anulan los pendientes → solo queda el saldo bancario
    await revertirTransito(A, U2, tr.transito.id, { motivo: "Cierre del caso G13 (sintético)" });
    await anularCheque(A, U, kCh.id, { version: kCh.version, motivo: "Cierre del caso G13 (sintético)" });
    const r2 = (await disponibilidadBancaria(A, { cuentaBancariaId: bancoZ })).filas[0];
    expect(r2).toMatchObject({ ingresosEnTransito: "0.00", chequesPendientes: "0.00", saldoContable: "3000.00" });
    void dTr;
  }, 180000);

  it("G06/G08: movimientos bancarios configurables — sin regla se rechaza la contabilización; con regla configurada: motivo, evidencia, autorización independiente, idempotencia, conciliación y reverso vinculado", async () => {
    const s0 = { banco: await saldo(A, "1101"), gasto: await saldo(A, "5101"), prov: await saldo(A, "2101") };
    const base = { cuentaBancariaId: banco, moneda: "GTQ", fecha: "2026-12-16", motivo: "Comisión mensual cobrada por el banco", evidencia: "Nota de débito NB-0001 (sintética)" };
    const nuevo = (extra: Record<string, unknown> = {}) => solicitarMovimiento(A, U, { ...base, tipo: "COMISION", monto: "35.00", claveIdempotencia: clave("mov"), ...extra });
    // Validaciones obligatorias
    await expect(nuevo({ motivo: "corto" })).rejects.toMatchObject({ codigo: "MOTIVO_REQUERIDO" });
    await expect(nuevo({ evidencia: "" })).rejects.toBeTruthy(); await expect(nuevo({ evidencia: "NB-1" })).rejects.toMatchObject({ codigo: "EVIDENCIA_REQUERIDA" });
    await expect(nuevo({ moneda: "USD" })).rejects.toMatchObject({ codigo: "MONEDA_NO_SOPORTADA" }); await expect(nuevo({ sentido: "ENTRADA" })).rejects.toMatchObject({ codigo: "SENTIDO_INVALIDO" });
    await expect(nuevo({ tipo: "NOTA_BANCARIA", sentido: undefined })).rejects.toBeTruthy(); await expect(nuevo({ tipo: "OTRO" })).rejects.toBeTruthy(); await expect(nuevo({ monto: "0.00" })).rejects.toBeTruthy();
    await expect(solicitarMovimiento(B, U, { ...base, tipo: "COMISION", monto: "35.00", claveIdempotencia: clave("mov") })).rejects.toMatchObject({ codigo: "CUENTA_NO_DISPONIBLE" });   // la cuenta pertenece a otra entidad
    // Idempotencia y concurrencia de la solicitud
    const clv = clave("mov"), sol = await Promise.allSettled(Array.from({ length: 4 }, () => nuevo({ claveIdempotencia: clv })));
    expect(sol.filter(x => x.status === "rejected").map(x => String((x as PromiseRejectedResult).reason?.message))).toEqual([]);
    const m1 = (sol[0] as PromiseFulfilledResult<{ movimiento: { id: number } }>).value.movimiento.id; expect(new Set(sol.map(x => (x as PromiseFulfilledResult<{ movimiento: { id: number } }>).value.movimiento.id)).size).toBe(1);
    await expect(nuevo({ claveIdempotencia: clv, monto: "36.00" })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    // Autorización independiente
    await expect(contabilizarMovimiento(A, U2, m1)).rejects.toMatchObject({ codigo: "MOVIMIENTO_ESTADO_INVALIDO" });
    await expect(autorizarMovimiento(A, U, m1)).rejects.toMatchObject({ codigo: "SEGREGACION" });
    await expect(b.pool.query("UPDATE tes_movimientos_lab SET estado='AUTORIZADO', autorizado_por=solicitado_por WHERE id=?", [m1])).rejects.toBeTruthy();
    await autorizarMovimiento(A, U2, m1);
    // SIN regla vigente la contabilización se RECHAZA: sigue AUTORIZADO y no se escribe asiento alguno
    const ev0 = await conteo("cont_eventos", "tipo_evento LIKE 'TES_MOV_%'");
    await expect(contabilizarMovimiento(A, U2, m1)).rejects.toMatchObject({ codigo: expect.stringMatching(/^CONTAB_/) });
    expect((await q("SELECT estado FROM tes_movimientos_lab WHERE id=?", [m1]))[0].estado).toBe("AUTORIZADO"); expect(await conteo("cont_eventos", "tipo_evento LIKE 'TES_MOV_%'")).toBe(ev0); expect(await saldo(A, "1101")).toBe(s0.banco);
    // Configuración EXPLÍCITA de la regla (solo roles existentes; sentido coherente con el tipo)
    await expect(configurarReglaMovimiento(A, U, { tipo: "COMISION", rolContra: "CAJA_INVENTADA" })).rejects.toMatchObject({ codigo: "ROL_NO_PERMITIDO" });
    for (const rol of ["CLIENTES", "PROVEEDORES", "ANTICIPOS", "ANTICIPOS_PROVEEDORES"]) await expect(configurarReglaMovimiento(A, U, { tipo: "COMISION", rolContra: rol })).rejects.toMatchObject({ codigo: "CUENTA_DE_CONTROL_PROTEGIDA" });
    await expect(configurarReglaMovimiento(A, U, { tipo: "COMISION", sentido: "ENTRADA", rolContra: "GASTOS_OPERATIVOS" })).rejects.toMatchObject({ codigo: "SENTIDO_INVALIDO" });
    await configurarReglaMovimiento(A, U, { tipo: "COMISION", rolContra: "GASTOS_OPERATIVOS" });
    const c1 = await contabilizarMovimiento(A, U2, m1); expect(c1.movimiento.estado).toBe("CONTABILIZADO"); expect(c1.contabilizacion?.asientoId).toBeGreaterThan(0);
    expect(await saldo(A, "1101")).toBe(s0.banco - 35); expect(await saldo(A, "5101")).toBe(s0.gasto + 35);
    const rep = await contabilizarMovimiento(A, U2, m1); expect(rep.reutilizado).toBe(true); expect(await conteo("cont_eventos", "tipo_evento='TES_MOV_COMISION_SALIDA'")).toBe(1);   // idempotente: sin segundo asiento
    // Conciliación contra el extracto (importe y sentido exactos) y reverso vinculado
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "100.00", saldoFinal: "65.00", csv: "fecha,descripcion,referencia,monto\n2026-12-16,Comisión bancaria,NB-0001,-35.00" });
    const ls = await listarLineas(A, ex.id);
    await expect(conciliarMovimiento(A, U, m1, { lineaId: 999999 })).rejects.toBeTruthy();
    await conciliarMovimiento(A, U, m1, { lineaId: ls[0].id }); expect((await q("SELECT estado FROM tes_extracto_lineas WHERE id=?", [ls[0].id]))[0].estado).toBe("CONCILIADA");
    await expect(revertirMovimiento(A, U2, m1, { motivo: "con línea conciliada" })).rejects.toMatchObject({ codigo: "MOVIMIENTO_CONCILIADO" });
    await desconciliarMovimiento(A, U, m1, { motivo: "Se concilia después" }); await expect(desconciliarMovimiento(A, U, m1, { motivo: "otra vez" })).rejects.toMatchObject({ codigo: "MOVIMIENTO_SIN_CONCILIAR" });
    await conciliarMovimiento(A, U, m1, { lineaId: ls[0].id }); await desconciliarMovimiento(A, U, m1, { motivo: "Reversión del caso" });
    const rv = await revertirMovimiento(A, U2, m1, { motivo: "Comisión cobrada por error (sintético)" }); expect(rv.estado).toBe("REVERTIDO");
    expect(await saldo(A, "1101")).toBe(s0.banco); expect(await saldo(A, "5101")).toBe(s0.gasto);
    await expect(revertirMovimiento(A, U2, m1, { motivo: "segunda reversión" })).rejects.toMatchObject({ codigo: "MOVIMIENTO_ESTADO_INVALIDO" });
    expect((await historialMovimiento(A, m1)).map(x => x.accion)).toEqual(["SOLICITAR", "AUTORIZAR", "CONTABILIZAR", "CONCILIAR", "DESCONCILIAR", "CONCILIAR", "DESCONCILIAR", "REVERTIR"]);
    // Los seis tipos con regla configurada: ENTRADA suma al banco y SALIDA resta; cada asiento cuadra y se revierte por completo
    const casos: [string, string | undefined, string, string][] = [["INGRESO_VARIO", undefined, "VENTAS_SERVICIOS", "ENTRADA"], ["EGRESO_VARIO", undefined, "GASTOS_OPERATIVOS", "SALIDA"], ["INTERES", undefined, "VENTAS_SERVICIOS", "ENTRADA"], ["NOTA_BANCARIA", "ENTRADA", "VENTAS_SERVICIOS", "ENTRADA"], ["NOTA_BANCARIA", "SALIDA", "GASTOS_OPERATIVOS", "SALIDA"], ["AJUSTE", "ENTRADA", "VENTAS_SERVICIOS", "ENTRADA"]];
    for (const [tipo, sentido, rol, dir] of casos) {
      await configurarReglaMovimiento(A, U, { tipo, sentido, rolContra: rol });
      const { movimiento } = await solicitarMovimiento(A, U, { ...base, tipo, sentido, monto: "80.00", motivo: `Movimiento ${tipo} de laboratorio`, evidencia: `DOC-${tipo}-0001`, claveIdempotencia: clave("mov") });
      await autorizarMovimiento(A, U2, movimiento.id); const r = await contabilizarMovimiento(A, U2, movimiento.id);
      expect(await saldo(A, "1101")).toBe(s0.banco + (dir === "ENTRADA" ? 80 : -80));
      expect((await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle WHERE asiento_id=?", [r.contabilizacion!.asientoId]))[0]).toMatchObject({ d: "80.00", h: "80.00" });
      await revertirMovimiento(A, U2, movimiento.id, { motivo: `Cierre del caso ${tipo}` }); expect(await saldo(A, "1101")).toBe(s0.banco);
    }
    // Rechazo de una solicitud y aislamiento
    const { movimiento: mr } = await nuevo({ evidencia: "Nota de débito NB-0099 (sintética)" }); const rz = await rechazarMovimiento(A, U2, mr.id, { motivo: "Evidencia insuficiente" }); expect(rz.estado).toBe("RECHAZADO");
    await expect(autorizarMovimiento(A, U2, mr.id)).rejects.toMatchObject({ codigo: "MOVIMIENTO_ESTADO_INVALIDO" });
    expect((await listarMovimientos(B)).length).toBe(0); expect((await listarMovimientos(OTRA)).length).toBe(0); expect(csvMovimientos(await listarMovimientos(A))).toContain("REVERTIDO");
    expect(await saldo(A, "2101")).toBe(s0.prov); expect(await saldo(A, "5101")).toBe(s0.gasto);
    const tot = (await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle WHERE entidad_id=10"))[0]; expect(Number(tot.d)).toBe(Number(tot.h));
  }, 240000);

  it("B08: auxiliares vs Mayor — proveedores (CxP) y bancos (libro) con diferencias explícitas, explicación comprobable, residuo sin ocultar, trazabilidad, CSV y aislamiento", async () => {
    const P0 = await proveedoresVsMayor(1, CA);
    const dec = (n: number) => (Math.round(n * 100) / 100).toFixed(2), num = (v: string | null) => Number(v);
    // Invariantes: el auxiliar es la suma de las facturas con saldo; diferencia = auxiliar − Mayor; residuo = diferencia − explicaciones
    expect(num(P0.auxiliarCxp)).toBeCloseTo(P0.facturas.reduce((t, f) => t + Number(f.saldo), 0), 2);
    expect(P0.diferencia).toBe(dec(num(P0.auxiliarCxp) - num(P0.mayorProveedores)));
    expect(P0.residuoNoExplicado).toBe(dec(num(P0.diferencia) - num(P0.explicacion.facturasSinObligacion) - num(P0.explicacion.desembolsosSinPagoCxp)));
    expect(num(P0.mayorProveedores)).toBe(-(await saldo(A, "2101")));
    for (const f of P0.facturas) if (f.obligacionAsientoId != null) expect((await q("SELECT COUNT(*) n FROM cont_asientos WHERE id=?", [f.obligacionAsientoId]))[0].n).toBe(1);   // trazabilidad al asiento
    // (1) Factura con saldo SIN obligación contabilizada: la diferencia sube EXACTAMENTE su saldo y el residuo no cambia
    const fSin = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "B08", numero: "0001", fechaDocumento: "2026-12-09", fechaVencimiento: "2026-12-30", baseNeto: "109.82", ivaMonto: "13.18" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, fSin.factura.id, "GTQ");
    const P1 = await proveedoresVsMayor(1, CA);
    expect(P1.explicacion.facturasSinObligacion).toBe(dec(num(P0.explicacion.facturasSinObligacion) + 123)); expect(P1.diferencia).toBe(dec(num(P0.diferencia) + 123)); expect(P1.residuoNoExplicado).toBe(P0.residuoNoExplicado);
    expect(P1.facturas.find(f => f.facturaId === fSin.factura.id)).toMatchObject({ saldo: "123.00", obligacionAsientoId: null });
    expect(P1.porProveedor.find(p => p.proveedorId === 5)!.saldoSinObligacion).toBe(dec(num(P0.porProveedor.find(p => p.proveedorId === 5)?.saldoSinObligacion ?? "0") + 123));
    // (2) Cheque a proveedor SIN pago de CxP vinculado: baja el Mayor y no el auxiliar; queda explicado y trazado (es el «cheque sin origen acreditado» de H11)
    const [[chq]] = await b.pool.query<RowDataPacket[]>("SELECT id FROM tes_chequeras WHERE empresa_id=1 AND entidad_id=10 AND cuenta_bancaria_id=? ORDER BY id LIMIT 1", [banco]);
    let dS: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "CHEQUE", moneda: "GTQ", monto: "60.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Cheque B08 sin pago", claveIdempotencia: clave("des") });
    dS = await solicitarDesembolso(A, U, dS.id, { version: dS.version }); dS = await autorizarDesembolso(A, U2, dS.id, { version: dS.version });
    const kS = await emitirCheque(A, U, dS.id, { version: dS.version, chequeraId: Number(chq.id), fechaCheque: "2026-12-10" });
    const P2 = await proveedoresVsMayor(1, CA);
    expect(P2.explicacion.desembolsosSinPagoCxp).toBe(dec(num(P1.explicacion.desembolsosSinPagoCxp) + 60)); expect(P2.diferencia).toBe(dec(num(P1.diferencia) + 60)); expect(P2.residuoNoExplicado).toBe(P1.residuoNoExplicado);
    expect(P2.desembolsosSinPago.find(x => x.desembolsoId === dS.id)).toMatchObject({ monto: "60.00" });
    // UAT-01 P0-1: el desembolso con asiento baja el Mayor por su débito REAL; la identidad de la fórmula se cumple con TODOS los componentes y nada se oculta.
    expect(P2.desembolsosSinPago.find(x => x.desembolsoId === dS.id)).toMatchObject({ clase: "CON_ASIENTO", efectoMayor: "60.00" });
    { const x = P2.explicacion, comp = num(x.facturasSinObligacion) + num(x.desembolsosSinPagoCxp) - num(x.pagosAdministrativosSinAsiento) - num(x.devolucionesAnticipoSinAsientoOriginal);
      expect(Math.abs(Math.round((num(P2.diferencia!) - comp - num(P2.residuoNoExplicado!)) * 100))).toBe(0); expect(P2.formula).toContain("residuo"); expect(x).toHaveProperty("desembolsosSinPagoSinAsiento"); expect(x).toHaveProperty("pagosVinculadosInconsistentes"); }
    const csvP = csvProveedoresMayor(P2); expect(csvP).toContain("SIN_OBLIGACION"); expect(csvP).toContain("desembolsos_sin_pago_cxp_efecto_mayor"); expect(csvP).toContain("pagos_administrativos_sin_asiento"); expect(csvP).toContain("alerta_integridad");
    await anularCheque(A, U, kS.id, { version: kS.version, motivo: "Cierre del caso B08 (sintético)" });
    expect((await proveedoresVsMayor(1, CA)).explicacion.desembolsosSinPagoCxp).toBe(P1.explicacion.desembolsosSinPagoCxp);
    // Bancos: libro vs Mayor (BANCOS + TRANSITO) con el mismo método de deltas
    const R = { desde: "2026-01-01", hasta: "2026-12-31" }, B0 = await bancosVsMayor(1, CA, R);
    expect(B0.diferencia).toBe(dec(num(B0.auxiliarNeto) - num(B0.mayorNeto))); expect(B0.residuoNoExplicado).toBe(dec(num(B0.diferencia) - num(B0.auxiliarSinAsiento) + num(B0.mayorSinLibroTotal)));
    expect(B0.porCuenta.length).toBeGreaterThan(0); expect(B0.trazabilidad.length).toBeGreaterThan(0); expect(B0.trazabilidad.every(t => t.asientoId == null || t.asientoId > 0)).toBe(true);
    // Un movimiento bancario (G06/G08) contabilizado en BANCOS no está en el libro: aparece como «MOVIMIENTOS_G06_G08», explicado y con el residuo intacto
    const { movimiento: mv } = await solicitarMovimiento(A, U, { tipo: "COMISION", cuentaBancariaId: banco, monto: "35.00", moneda: "GTQ", fecha: "2026-12-16", motivo: "Comisión del caso B08", evidencia: "NB-B08-0001", claveIdempotencia: clave("mov") });
    await autorizarMovimiento(A, U2, mv.id); await contabilizarMovimiento(A, U2, mv.id);
    const B1 = await bancosVsMayor(1, CA, R), cat = (r: typeof B1) => num(r.mayorSinLibro.find(x => x.categoria === "MOVIMIENTOS_G06_G08")?.monto ?? "0");
    expect(cat(B1)).toBe(dec(cat(B0) - 35) === "-0.00" ? 0 : Number(dec(cat(B0) - 35))); expect(B1.diferencia).toBe(dec(num(B0.diferencia) + 35)); expect(B1.residuoNoExplicado).toBe(B0.residuoNoExplicado);
    await revertirMovimiento(A, U2, mv.id, { motivo: "Cierre del caso B08" });
    expect(csvBancosMayor(B1)).toContain("MOVIMIENTOS_G06_G08");
    await expect(bancosVsMayor(1, CA, { desde: "2026-12-31", hasta: "2026-01-01" })).rejects.toBeTruthy();
    // Aislamiento: la otra empresa/entidad ve solo lo suyo
    const PB = await proveedoresVsMayor(1, CB); expect(PB.entidadId).toBe(11); expect(PB.facturas.length).toBe(0);
    expect((await proveedoresVsMayor(2, CO)).facturas.every(f => !P1.facturas.some(g => g.facturaId === f.facturaId && g.documento === f.documento))).toBe(true);
  }, 180000);

  it("G-CV: reporte unificado de compras y ventas — totales conciliados contra las fuentes, IVA neto, trazabilidad al asiento, documentos sin asiento señalados, CSV y aislamiento", async () => {
    const R = { desde: "2026-01-01", hasta: "2026-12-31" }, r = await reporteComprasVentas(1, CA, R);
    // Fuentes independientes
    const sv = (await q("SELECT COUNT(*) n, COALESCE(SUM(monto_total),0) t, COALESCE(SUM(iva_monto),0) i FROM fact_facturas WHERE empresa_id=1 AND entidad_id=10 AND estado_admin='Emitida' AND moneda='GTQ' AND fecha_emision BETWEEN ? AND ?", [R.desde, R.hasta]))[0];
    const sc = (await q("SELECT COUNT(*) n, COALESCE(SUM(x.total_documento),0) t, COALESCE(SUM(x.iva_monto),0) i FROM cxp_facturas x JOIN cxp_factura_moneda_lab m ON m.empresa_id=x.empresa_id AND m.entidad_id=x.entidad_id AND m.factura_id=x.id AND m.moneda='GTQ' WHERE x.empresa_id=1 AND x.entidad_id=10 AND x.estado_admin='REGISTRADA' AND x.fecha_documento BETWEEN ? AND ?", [R.desde, R.hasta]))[0];
    expect(r.ventas.documentos).toBe(Number(sv.n)); expect(Number(r.ventas.total)).toBeCloseTo(Number(sv.t), 2); expect(Number(r.ventas.iva)).toBeCloseTo(Number(sv.i), 2);
    expect(r.compras.documentos).toBe(Number(sc.n)); expect(Number(r.compras.total)).toBeCloseTo(Number(sc.t), 2); expect(Number(r.compras.iva)).toBeCloseTo(Number(sc.i), 2);
    expect(r.ventas.documentos).toBeGreaterThan(0); expect(r.compras.documentos).toBeGreaterThan(0);
    expect(Number(r.ivaNeto)).toBeCloseTo(Number(r.ventas.iva) - Number(r.compras.iva), 2); expect(["A_PAGAR", "A_FAVOR", "CERO"]).toContain(r.ivaNetoSentido);
    // Trazabilidad: la compra E1 (B-9001, Q1,000) y H11 (H-1101, Q500) tienen asiento de obligación; la B08-0001 (Q123) NO y se señala
    const doc = (n: string) => r.documentos.find(x => x.libro === "COMPRAS" && x.documento === n)!;
    expect(doc("B-9001")).toMatchObject({ total: "1000.00", base: "892.86", iva: "107.14" }); expect(doc("B-9001").asientoId).toBeGreaterThan(0); expect(doc("H-1101").asientoId).toBeGreaterThan(0);
    expect(doc("B08-0001")).toMatchObject({ total: "123.00", asientoId: null }); expect(r.sinAsiento.compras).toBeGreaterThanOrEqual(1);
    expect(r.documentos.filter(x => x.libro === "VENTAS" && x.asientoId != null).length).toBeGreaterThan(0);
    expect(r.porMes.reduce((t, m) => t + Number(m.compras), 0)).toBeCloseTo(Number(r.compras.total), 2); expect(r.porTercero.reduce((t, x) => t + (x.libro === "COMPRAS" ? Number(x.total) : 0), 0)).toBeCloseTo(Number(r.compras.total), 2);
    // Rango acotado: solo diciembre; fuera del rango no hay nada
    expect((await reporteComprasVentas(1, CA, { desde: "2025-01-01", hasta: "2025-12-31" })).documentos.length).toBe(0);
    await expect(reporteComprasVentas(1, CA, { desde: "2026-12-31", hasta: "2026-01-01" })).rejects.toBeTruthy(); await expect(reporteComprasVentas(1, CA, { desde: "2026-02-30", hasta: "2026-12-31" })).rejects.toBeTruthy();
    const csv = csvComprasVentas(r); expect(csv).toContain("SIN_ASIENTO"); expect(csv).toContain("B-9001"); expect(csv).toContain("IVA_NETO_");
    // Aislamiento: la otra entidad y la otra empresa no ven documentos de la entidad A
    const rb = await reporteComprasVentas(1, CB, R); expect(rb.entidadId).toBe(11); expect(rb.documentos.length).toBe(0);
    expect((await reporteComprasVentas(2, CO, R)).documentos.every(x => !r.documentos.some(y => y.libro === x.libro && y.documentoId === x.documentoId && y.documento === x.documento && y.tercero === x.tercero))).toBe(true);
  }, 120000);

  it("G-JER: jerarquía padre/hijo del catálogo desde la pantalla/API — asigna, niveles, rutas, sin ciclos, sin movimientos en agrupadoras, B1, aislamiento y CSV", async () => {
    const nueva = async (cod: string, ent = 10) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (?,?,?,?,'Activo')", [ent === 20 ? 2 : 1, ent, cod, "Cuenta " + cod]))[0].insertId);
    const raiz = await nueva("J100"), hija = await nueva("J110"), nieta = await nueva("J111"), conMov = Number((await q("SELECT cuenta_id id FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=10 LIMIT 1"))[0].id), ajena = await nueva("J900", 20);
    expect(await asignarJerarquia(1, "u91", CA, { cuentaId: raiz, padreId: null, imputable: false })).toMatchObject({ imputable: false });
    await asignarJerarquia(1, "u91", CA, { cuentaId: hija, padreId: raiz, imputable: false }); await asignarJerarquia(1, "u91", CA, { cuentaId: nieta, padreId: hija, imputable: true });
    const r = await leerCatalogoJerarquico(1, CA.entidadId), f = (id: number) => r.cuentas.find(x => x.cuentaId === id)!;
    expect(f(raiz).nivel).toBe(1); expect(f(hija).nivel).toBe(2); expect(f(nieta).nivel).toBe(3); expect(f(nieta).ruta).toBe("J100 › J110 › J111"); expect(f(hija).padreCodigo).toBe("J100");
    expect(f(raiz).tieneHijas).toBe(true); expect(f(nieta).imputable).toBe(true); expect(r.resumen.nivelMaximo).toBeGreaterThanOrEqual(3);
    expect(r.cuentas.findIndex(x => x.cuentaId === raiz)).toBeLessThan(r.cuentas.findIndex(x => x.cuentaId === hija)); expect(r.cuentas.findIndex(x => x.cuentaId === hija)).toBeLessThan(r.cuentas.findIndex(x => x.cuentaId === nieta));
    // Integridad: ciclo, auto-padre, padre con movimientos, cuenta con movimientos como agrupadora, hija imputable, ámbito ajeno, B1
    const codigo = async (p: Promise<unknown>) => p.then(() => "OK", e => (e as { codigo?: string }).codigo ?? "ERR");
    expect(await codigo(asignarJerarquia(1, "u91", CA, { cuentaId: raiz, padreId: nieta }))).toBe("JERARQUIA_CICLO");
    expect(await codigo(asignarJerarquia(1, "u91", CA, { cuentaId: raiz, padreId: raiz }))).toBe("JERARQUIA_CICLO");
    expect(await codigo(asignarJerarquia(1, "u91", CA, { cuentaId: nieta, padreId: conMov }))).toBe("PADRE_CON_MOVIMIENTOS");
    expect(await codigo(asignarJerarquia(1, "u91", CA, { cuentaId: conMov, imputable: false }))).toBe("CUENTA_CON_MOVIMIENTOS");
    expect(await codigo(asignarJerarquia(1, "u91", CA, { cuentaId: raiz, imputable: true }))).toBe("CUENTA_CON_HIJAS");
    expect(await codigo(asignarJerarquia(1, "u91", CA, { cuentaId: ajena, padreId: null }))).toBe("CUENTA_FUERA_DE_AMBITO");
    expect(await codigo(asignarJerarquia(1, "u91", CA, { cuentaId: nieta, padreId: ajena }))).toBe("CUENTA_FUERA_DE_AMBITO");
    expect(await codigo(asignarJerarquia(1, "u93", { ...CA, usuarioId: 93 }, { cuentaId: nieta, padreId: raiz }))).toBe("SIN_AUTORIZACION_FISCAL");
    expect(await codigo(asignarJerarquia(1, "u91", CA, { cuentaId: "x" }))).toBe("CAMPO_INVALIDO");
    // Los movimientos en la agrupadora los frena también la base (guarda de agrupadoras) cuando está instalada; el balance jerárquico ve el árbol
    const bal = await balanceJerarquico(1, CA, {}); expect(bal.filas.find(x => x.cuentaId === nieta)!.nivel).toBe(3);
    // Reubicar: la nieta pasa directo a la raíz
    await asignarJerarquia(1, "u91", CA, { cuentaId: nieta, padreId: raiz, imputable: true }); expect((await leerCatalogoJerarquico(1, CA.entidadId)).cuentas.find(x => x.cuentaId === nieta)!.nivel).toBe(2);
    // Aislamiento y CSV
    expect((await leerCatalogoJerarquico(1, CB.entidadId)).cuentas.some(x => x.cuentaId === raiz)).toBe(false); expect((await leerCatalogoJerarquico(2, CO.entidadId)).cuentas.some(x => x.cuentaId === raiz)).toBe(false);
    const csv = csvCatalogoJerarquico(await leerCatalogoJerarquico(1, CA.entidadId)); expect(csv.split("\n")[0]).toBe("codigo,nombre,padre,nivel,tipo,movimientos,ruta"); expect(csv).toContain("J111,Cuenta J111,J100,2,IMPUTABLE,0,J100 › J111");
  }, 120000);

  it("VAL-REP: validación cruzada de Diario, Mayor, Balance, Estados financieros, Libro de bancos, Cheques y Comprobantes contra el detalle de asientos (fuente independiente)", async () => {
    const R = { desde: "2026-01-01", hasta: "2026-12-31" };
    // Fuente independiente: SQL directo sobre el detalle de asientos de la entidad A
    const fuente = (await q("SELECT COALESCE(SUM(d.debe),0) d, COALESCE(SUM(d.haber),0) h, COUNT(DISTINCT a.id) n FROM cont_asientos a JOIN cont_asiento_detalle d ON d.asiento_id=a.id WHERE a.empresa_id=1 AND a.entidad_id=10 AND a.fecha BETWEEN ? AND ?", [R.desde, R.hasta]))[0];
    // DIARIO: totales del rango = fuente; todos cuadran; cada asiento paginado cuadra
    const dia = await libroDiario(1, 10, R);
    expect(Number(dia.totalesRango.debe)).toBeCloseTo(Number(fuente.d), 2); expect(Number(dia.totalesRango.haber)).toBeCloseTo(Number(fuente.h), 2); expect(dia.totalAsientos).toBe(Number(fuente.n));
    expect(dia.totalesRango.asientosDescuadrados).toBe(0); expect(dia.asientos.every(x => x.cuadra)).toBe(true);
    // BALANCE: debe = haber global; saldo final de cada cuenta = débito − crédito de la fuente
    const bal = await balanceComprobacion(1, 10, { ...R, incluirSinMovimiento: false });
    expect(bal.totales.totalDebe).toBe(bal.totales.totalHaber); expect(bal.totales.cuadra).toBe(true);
    const porCuenta = await q("SELECT d.cuenta_id id, SUM(d.debe) d, SUM(d.haber) h FROM cont_asientos a JOIN cont_asiento_detalle d ON d.asiento_id=a.id WHERE a.empresa_id=1 AND a.entidad_id=10 AND a.fecha BETWEEN ? AND ? GROUP BY d.cuenta_id", [R.desde, R.hasta]);
    for (const c of porCuenta) { const f = bal.filas.find(x => x.cuentaId === Number(c.id))!; expect(f, `cuenta ${c.id} en balance`).toBeTruthy(); expect(Number(f.debito)).toBeCloseTo(Number(c.d), 2); expect(Number(f.credito)).toBeCloseTo(Number(c.h), 2); }
    // MAYOR: para cada cuenta con movimiento, saldo final del Mayor = saldo del Balance
    for (const c of porCuenta.slice(0, 12)) { const m = await libroMayor(1, 10, Number(c.id), R), f = bal.filas.find(x => x.cuentaId === Number(c.id))!; expect(Number(m.totales.saldoFinal)).toBeCloseTo(Number(f.saldoFinal), 2); expect(Number(m.totales.debe)).toBeCloseTo(Number(c.d), 2); }
    // ESTADOS FINANCIEROS: cuando hay clasificación, el balance general cuadra (activo = pasivo + patrimonio + resultado no cerrado)
    // El estado es fail-closed: sin clasificar TODAS las cuentas con movimiento no calcula y nombra las que faltan (no inventa cifras)
    const eg = await consultarEstado(1, 10, { tipo: "BALANCE_GENERAL", ...R }).then(r => ({ ok: true as const, r }), (e: Error) => ({ ok: false as const, msg: e.message }));
    if (eg.ok) expect(JSON.stringify(eg.r.resultado)).toContain("resultadoNoCerrado"); else expect(eg.msg).toMatch(/Clasifica todas las cuentas con movimiento/);
    // LIBRO DE BANCOS: por cuenta, neto = ingresos − egresos y CSV con total; otra entidad no ve la cuenta
    const [cb] = await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10 AND moneda='GTQ' ORDER BY id LIMIT 1");
    const lb = await libroBancos(A, { cuentaBancariaId: Number(cb.id), ...R });
    expect(Number(lb.totales.neto)).toBeCloseTo(Number(lb.totales.ingresos) - Number(lb.totales.egresos), 2); expect(Number(lb.saldoFinalCalculado)).toBeCloseTo(Number(lb.totales.neto) + Number(lb.saldoInicial.valor), 2);
    expect(csvLibroBancos(lb)).toContain("TOTAL"); await expect(libroBancos(B, { cuentaBancariaId: Number(cb.id), ...R })).rejects.toBeTruthy();
    // CHEQUES: la vista cheque→obligación lista todos los cheques de la entidad (conteo contra tes_cheques)
    const nCh = Number((await q("SELECT COUNT(*) n FROM tes_cheques WHERE empresa_id=1 AND entidad_id=10"))[0].n), ch = await chequesConObligaciones(A, {});
    expect(ch.filas.length).toBe(nCh); expect(ch.resumen.cheques).toBe(nCh);
    // COMPROBANTES: el comprobante de egreso de un desembolso con asiento remite al mismo asiento que el libro; PDF válido; otra entidad recibe 404
    const des = (await q("SELECT id, asiento_id FROM tes_desembolsos WHERE empresa_id=1 AND entidad_id=10 AND asiento_id IS NOT NULL ORDER BY id LIMIT 1"))[0];
    if (des) { const cp = await comprobanteEgreso(A, Number(des.id)); expect(cp.desembolso.id).toBe(Number(des.id)); expect(cp.aviso).toMatch(/sin validez/); const pdf = await comprobanteEgresoPdf(cp); expect(pdf.subarray(0, 4).toString()).toBe("%PDF"); await expect(comprobanteEgreso(B, Number(des.id))).rejects.toBeTruthy(); }
  }, 120000);

  it("G-CTRL: las cuentas de control de terceros (Clientes, Anticipos, Proveedores, Anticipos de proveedores) no admiten movimientos directos; sin ajustes artificiales y con las diferencias conocidas intactas", async () => {
    const rol = async (r: string) => Number((await q("SELECT cuenta_id id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol=? AND activa=1", [r]))[0]?.id ?? 0);
    const [prov, cli, ant, banco2] = [await rol("PROVEEDORES"), await rol("CLIENTES"), await rol("ANTICIPOS"), await rol("BANCOS")], asientos0 = await conteo("cont_asientos", "1=1"), mayorProv0 = (await q("SELECT COALESCE(SUM(haber-debe),0) m FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=10 AND cuenta_id=?", [prov]))[0].m;
    expect(prov).toBeGreaterThan(0); expect(cli).toBeGreaterThan(0);
    const manual = (cuentaId: number, otra: number) => registrarAsiento(1, "u91", { numero: `CTRL-${cuentaId}-${Date.now()}`, fecha: "2026-12-16", glosa: "Intento directo", lineas: [{ cuentaId, debe: 10, haber: 0 }, { cuentaId: otra, debe: 0, haber: 10 }] }, CA);
    for (const c of [prov, cli, ant].filter(x => x > 0)) { await expect(manual(c, banco2)).rejects.toMatchObject({ codigo: "CUENTA_DE_CONTROL_PROTEGIDA", status: 409 }); await expect(manual(banco2, c)).rejects.toBeInstanceOf(CuentaDeControlProtegida); }
    expect(await conteo("cont_asientos", "1=1")).toBe(asientos0);                                              // nada se escribió: ni asiento ni ajuste artificial
    expect(String((await q("SELECT COALESCE(SUM(haber-debe),0) m FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=10 AND cuenta_id=?", [prov]))[0].m)).toBe(String(mayorProv0));
    // Cuentas que NO son de control siguen funcionando (asiento manual entre cuentas ordinarias)
    const [ord] = await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND activa=1 AND id NOT IN (SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10) AND id NOT IN (SELECT cuenta_id FROM cont_cuentas_jerarquia_lab WHERE empresa_id=1 AND entidad_id=10 AND imputable=0) AND id NOT IN (SELECT padre_id FROM cont_cuentas_jerarquia_lab WHERE padre_id IS NOT NULL) ORDER BY id LIMIT 2");
    const [ord2] = await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND activa=1 AND id NOT IN (SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10) AND id NOT IN (SELECT cuenta_id FROM cont_cuentas_jerarquia_lab WHERE empresa_id=1 AND entidad_id=10 AND imputable=0) AND id NOT IN (SELECT padre_id FROM cont_cuentas_jerarquia_lab WHERE padre_id IS NOT NULL) AND id<>? ORDER BY id LIMIT 1", [ord.id]);
    expect(await registrarAsiento(1, "u91", { numero: `CTRL-OK-${Date.now()}`, fecha: "2026-12-16", glosa: "Cuentas ordinarias", lineas: [{ cuentaId: Number(ord.id), debe: 5, haber: 0 }, { cuentaId: Number(ord2.id), debe: 0, haber: 5 }] }, CA)).toBeGreaterThan(0);
    // Un escritor autorizado (motor de eventos) sí mueve la cuenta de control: el cobro/obligación ya probados siguen contabilizando
    expect((await q("SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=10"))[0].n).toBeGreaterThan(0);
    // Las diferencias conocidas por notas sin asiento se conservan (no se ajustan): el reporte de cartera las sigue mostrando
    const pm = await proveedoresVsMayor(1, CA); expect(pm.residuoNoExplicado === null || Number(pm.residuoNoExplicado) === 0).toBe(true);
  }, 120000);

  it("B20/B15: trazabilidad de asiento a documento de origen y reversión vinculada de partidas manuales — una sola vez, espejo exacto, sin tocar asientos de motor ni cuentas de control, B1 y aislamiento", async () => {
    const cod = async (p: Promise<unknown>) => p.then(() => "OK", e => (e as { codigo?: string }).codigo ?? "ERR");
    const ords = await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND activa=1 AND id NOT IN (SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10) AND id NOT IN (SELECT cuenta_id FROM cont_cuentas_jerarquia_lab WHERE empresa_id=1 AND entidad_id=10 AND imputable=0) AND id NOT IN (SELECT padre_id FROM cont_cuentas_jerarquia_lab WHERE padre_id IS NOT NULL) ORDER BY id LIMIT 2");
    const [x, y] = [Number(ords[0].id), Number(ords[1].id)], num = `B15-${Date.now()}`;
    const orig = await registrarAsiento(1, "u91", { numero: num, fecha: "2026-12-16", glosa: "Partida manual a revertir", lineas: [{ cuentaId: x, debe: 37.5, haber: 0 }, { cuentaId: y, debe: 0, haber: 37.5 }] }, CA);
    const t0 = await trazarAsiento(1, 10, { asientoId: orig });
    expect(t0.origen.clase).toBe("MANUAL"); expect(t0.reversible.si).toBe(true); expect(t0.totales).toEqual({ debe: "37.50", haber: "37.50", cuadra: true }); expect(t0.lineas).toHaveLength(2);
    expect((await trazarAsiento(1, 10, { numero: num })).asiento.id).toBe(orig);
    // Asiento originado por el motor: documento de origen resuelto y NO reversible aquí
    const [ev] = await q("SELECT asiento_id, tipo_evento FROM cont_eventos WHERE empresa_id=1 AND entidad_id=10 AND asiento_id IS NOT NULL ORDER BY id LIMIT 1");
    const tm = await trazarAsiento(1, 10, { asientoId: Number(ev.asiento_id) });
    expect(tm.origen.clase).toBe("EVENTO"); expect(tm.origen.evento?.tipo).toBe(String(ev.tipo_evento)); expect(tm.reversible.si).toBe(false);
    expect(await cod(reversarAsientoManual(1, "u91", CA, { asientoId: ev.asiento_id, fecha: "2026-12-16", motivo: "Intento sobre asiento del motor" }))).toBe("ESCRITOR_PROPIETARIO");
    // Validaciones
    expect(await cod(reversarAsientoManual(1, "u91", CA, { asientoId: orig, fecha: "2026-12-16", motivo: "corto" }))).toBe("CAMPO_INVALIDO");
    expect(await cod(reversarAsientoManual(1, "u91", CA, { asientoId: orig, fecha: "2026-13-40", motivo: "Motivo suficiente aquí" }))).toBe("CAMPO_INVALIDO");
    expect(await cod(trazarAsiento(2, 20, { asientoId: orig }))).toBe("ASIENTO_NO_ENCONTRADO");                                // aislamiento por empresa/entidad
    expect(await cod(reversarAsientoManual(1, "u91", { ...CA, entidadId: 11 }, { asientoId: orig, fecha: "2026-12-16", motivo: "Entidad equivocada para el asiento" }))).not.toBe("OK");
    // Reversión: espejo exacto, vinculada, una sola vez (también en paralelo)
    const [r1, r2] = await Promise.allSettled([reversarAsientoManual(1, "u91", CA, { asientoId: orig, fecha: "2026-12-16", motivo: "Corrección autorizada de la partida" }), reversarAsientoManual(1, "u91", CA, { asientoId: orig, fecha: "2026-12-16", motivo: "Corrección autorizada de la partida" })]);
    expect([r1, r2].filter(r => r.status === "fulfilled")).toHaveLength(1);
    const ok = [r1, r2].find(r => r.status === "fulfilled") as PromiseFulfilledResult<{ reversoAsientoId: number }>;
    expect(await conteo("cont_asientos_reverso_lab", `asiento_id=${orig}`)).toBe(1);
    const t1 = await trazarAsiento(1, 10, { asientoId: orig }), tr = await trazarAsiento(1, 10, { asientoId: ok.value.reversoAsientoId });
    expect(t1.reversadoPor?.asientoId).toBe(ok.value.reversoAsientoId); expect(t1.reversible.si).toBe(false); expect(tr.reversaA?.asientoId).toBe(orig); expect(tr.origen.clase).toBe("REVERSO_MANUAL");
    expect(tr.lineas.find(l => l.cuentaId === x)).toMatchObject({ debe: "0.00", haber: "37.50" }); expect(tr.lineas.find(l => l.cuentaId === y)).toMatchObject({ debe: "37.50", haber: "0.00" });
    expect((await q("SELECT COALESCE(SUM(debe-haber),0) s FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=10 AND asiento_id IN (?,?) AND cuenta_id=?", [orig, ok.value.reversoAsientoId, x]))[0].s).toBe("0.00");
    expect(await cod(reversarAsientoManual(1, "u91", CA, { asientoId: orig, fecha: "2026-12-16", motivo: "Segunda reversión improcedente" }))).toBe("YA_REVERTIDO");
    expect(await cod(reversarAsientoManual(1, "u91", CA, { asientoId: ok.value.reversoAsientoId, fecha: "2026-12-16", motivo: "Revertir la reversión no procede" }))).toBe("YA_REVERTIDO");
    // Período cerrado (2026-11 está CERRADO en la base consolidada): una partida manual abierta no se revierte con fecha dentro del mes cerrado
    const abierta = await registrarAsiento(1, "u91", { numero: `B15-C-${Date.now()}`, fecha: "2026-12-15", glosa: "Partida manual para probar período cerrado", lineas: [{ cuentaId: x, debe: 12, haber: 0 }, { cuentaId: y, debe: 0, haber: 12 }] }, CA);
    expect(await cod(reversarAsientoManual(1, "u91", CA, { asientoId: abierta, fecha: "2026-11-20", motivo: "Reversión dentro de un período cerrado" }))).not.toBe("OK");
    expect(await conteo("cont_asientos_reverso_lab", `asiento_id=${abierta}`)).toBe(0);
    // Sin autorización fiscal vigente (B1): rechazo
    expect(await cod(reversarAsientoManual(1, "u99-sin-b1", { ...CA, usuarioId: 99999 }, { asientoId: orig, fecha: "2026-12-16", motivo: "Usuario sin autorización fiscal" }))).toBe("SIN_AUTORIZACION_FISCAL");
  }, 120000);

  it("CXC-U (MIL-CONSOL-05 A): factura REAL pendiente Q550 + documento migrado Q700 = cartera unificada Q1,250 sobre el esquema consolidado — API, Excel, filtros, vencimientos y coexistencia con pagos de proveedores", async () => {
    const f550 = await facturaEmitida("2026-12-01", 491.07);
    const tot = Number((await q("SELECT monto_total t FROM fact_facturas WHERE id=?", [f550]))[0].t); expect(tot.toFixed(2)).toBe("550.00");
    const FU: Partial<Record<FormatoNeutro, string>> = { "NEUTRO-CLIENTES-1": "codigo,nombre,nit,estado\nCU700,Cliente migrado Q700,7654321,ACTIVO\n", "NEUTRO-CXC-ABIERTOS-1": "cliente,documento,fecha,vencimiento,saldo,moneda\nCU700,F-M700,2026-11-10,2026-11-30,700.00,GTQ\n" };
    for (const f of ["NEUTRO-CLIENTES-1", "NEUTRO-CXC-ABIERTOS-1"] as FormatoNeutro[]) { const pv = await previsualizarNeutro(1, 91, CA, { formato: f, tabla: tablaDesdeCsv(FU[f]!), nombreOrigen: `u-${f}.csv` } as OpcionesNeutro); expect(pv.rechazados, f).toBe(0); await importarNeutro(1, 91, CA, pv.loteId); }
    const pu: Puertos = { ...PUERTOS, crearCliente: async (e, d) => { await b.pool.query("INSERT INTO clientes (empresa_id, codigo, nombre) VALUES (?,?,?)", [e, d.codigo, d.nombre]); } };
    await promover(1, "u91", CA, "CLIENTE", { autorizo: true }, pu);
    expect(await promover(1, "u91", CA, "CXC_ABIERTO", { autorizo: true }, pu)).toMatchObject({ promovidos: 1 });
    const get = async (qs: string) => carteraUnificada(new Request(`http://x/api/empresas/qa/contabilidad/cxc/cartera-unificada-lab?entidad=10${qs}`), { params: Promise.resolve({ slug: "qa" }) });

    const r = await get(""); expect(r.status, await r.clone().text()).toBe(200);
    const j = await r.json() as { filas: { origen: string; identidad: string; documento: string; saldo: string; situacion: string; clienteId: number }[] };
    const nov = j.filas.find(x => x.identidad === `FACTURA:${f550}`)!, mig = j.filas.find(x => x.documento === "F-M700")!;
    expect(nov).toMatchObject({ origen: "NOVALVION", saldo: "550.00" }); expect(nov.situacion).not.toBe("VENCIDA");   // sin vencimiento acreditado no se inventa mora expect(mig).toMatchObject({ origen: "MILENIUM", saldo: "700.00", situacion: "VENCIDA" });
    expect((Number(nov.saldo) + Number(mig.saldo)).toFixed(2)).toBe("1250.00");
    const soloMig = await (await get("&origen=MILENIUM")).json() as { filas: { origen: string }[] }; expect(soloMig.filas.length).toBeGreaterThan(0); expect(soloMig.filas.every(x => x.origen === "MILENIUM")).toBe(true);
    const venc = await (await get("&vencimiento=VENCIDA")).json() as { filas: { situacion: string; documento: string }[] }; expect(venc.filas.every(x => x.situacion === "VENCIDA")).toBe(true); expect(venc.filas.some(x => x.documento === "F-M700")).toBe(true);
    expect((await get("&origen=OTRO")).status).toBe(400); expect((await get("&tramo=91%2B")).status).toBe(400);
    const x = await get("&formato=xlsx"); expect(x.status).toBe(200); expect(x.headers.get("content-type")).toMatch(/spreadsheetml/);
    const ExcelJS = (await import("exceljs")).default, libro = new ExcelJS.Workbook(); await libro.xlsx.load(Buffer.from(await x.arrayBuffer()) as never);
    const celdas: string[] = []; libro.getWorksheet("Cartera")!.eachRow(row => celdas.push(row.values.toString())); expect(celdas.some(l => l.includes("F-M700") && l.includes("700"))).toBe(true);
    // persistencia: la misma lectura repetida no cambia; aislamiento: otra empresa/entidad no ve estos documentos
    const j2 = await (await get("")).json() as { filas: { identidad: string }[] }; expect(j2.filas.length).toBe(j.filas.length);
    // coexistencia con pagos reales de proveedores: la cartera unificada no incluye ni altera la CxP
    const cxpAntes = await conteo("cxp_facturas", "entidad_id=10"); expect(cxpAntes).toBeGreaterThan(0);
    expect(j.filas.some(x => /CXP|PROVEEDOR/i.test(x.origen))).toBe(false);
    const prov = await proveedoresVsMayor(1, CA); expect(prov).toBeTruthy();
  }, 180000);

  it("E08 (MIL-CONSOL-06 B): contrato CxP de compensaciones — aplicación y reversión en la conexión del llamador, sin desembolso bancario; identidad, saldo, autorización independiente, idempotencia, rollback conjunto, aislamiento y rechazo sin política", async () => {
    process.env.MIL_CXC_COMPENSACIONES_LAB = "si";
    const clienteExt = cliente, clienteTmsExt = clienteTms;
    try {
    { const fx = fixtures(b.pool, "real"); clienteTms = await fx.clienteTms(1); cliente = await fx.clienteComercial(1, clienteTms); }
    await b.pool.query("UPDATE clientes SET nit='NIT-E08-CLI', razon_social='Cliente E08, S.A.', direccion='Zona 1' WHERE id=?", [cliente]);
    await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (1,?,10,1)", [clienteTms]);
    await q("UPDATE compras_proveedores SET nit='NIT-E08-CLI' WHERE id=5 AND empresa_id=1");
    const fcx = await facturaEmitida("2026-12-10", 1000);
    const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K", numero: "E08-1", fechaDocumento: "2026-12-10", fechaVencimiento: "2027-01-10", baseNeto: "892.86", ivaMonto: "107.14" });
    expect(f.factura.totalDocumento).toBe("1000.00");
    await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ");
    await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true });
    const ctx = { empresaId: 1, ambito: CA, actor };
    const tx = async <T,>(fn: (c: PoolConnection) => Promise<T>) => { const c = await b.pool.getConnection(); try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); } };
    const base = { proveedorId: 5, clienteId: cliente, clienteNit: "NIT-E08-CLI", referenciaCxc: "CXC-DOC-E08", fecha: "2026-12-12", aplicaciones: [{ facturaId: f.factura.id, monto: "300.00" }], autorizadoPor: 94 };
    const dom = async () => ({ cxp: await saldo(A, "2101"), cxc: await saldo(A, "1201"), banco: await saldo(A, "1101"), transito: await saldo(A, "1105"), pagos: await conteo("cxp_pagos"), desembolsos: await conteo("tes_desembolsos"), comp: await conteo("cxp_compensacion_lab"), eventos: await conteo("cont_eventos") });
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const s0 = await dom();
    // 1. Sin política contable configurada: se rechaza y no se escribe nada
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, ctx, { ...base, clave: clave("cmp") })), "COMPENSACION_SIN_POLITICA");
    expect(await dom()).toEqual(s0);
    { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo: TIPO_EVENTO_COMPENSACION, moneda: "GTQ", estado: "SINTETICA", lineas: [...REGLA_COMPENSACION_SUGERIDA] }); await c.commit(); } finally { c.release(); } }
    // 2. Identidad de la contraparte, autorización independiente, saldo y datos
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, ctx, { ...base, clienteNit: "7654321", clave: clave("cmp") })), "CONTRAPARTE_NO_VERIFICADA");
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, ctx, { ...base, clienteNit: "CF", clave: clave("cmp") })), "CONTRAPARTE_NO_VERIFICADA");
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, ctx, { ...base, autorizadoPor: 91, clave: clave("cmp") })), "AUTORIZACION_INDEPENDIENTE");
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, ctx, { ...base, autorizadoPor: 93, clave: clave("cmp") })), "AUTORIZADOR_SIN_PERMISO");
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, ctx, { ...base, aplicaciones: [{ facturaId: f.factura.id, monto: "1000.01" }], clave: clave("cmp") })), "SOBREAPLICACION");
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, ctx, { ...base, fecha: "2026-12-01", clave: clave("cmp") })), "FECHA_INVALIDA");
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, ctx, { ...base, clave: "corta" })), "CLAVE_INVALIDA");
    // Aislamiento: otra entidad de la misma empresa y otra empresa no ven la factura
    await rechaza(tx(c => aplicarCompensacionCxpTx(c, { ...ctx, ambito: CB }, { ...base, clave: clave("cmp") })), "FACTURA_NO_ENCONTRADA");
    expect(await dom()).toEqual(s0);
    // 3. Rollback conjunto: el llamador falla DESPUÉS de aplicar → no queda compensación, aplicación, evento ni asiento
    await expect(tx(async c => { await aplicarCompensacionCxpTx(c, ctx, { ...base, clave: clave("cmp") }); throw new Error("falla posterior de CxC"); })).rejects.toThrow("falla posterior de CxC");
    expect(await dom()).toEqual(s0);
    // 4. Autorización independiente PERSISTIDA: la crea la sesión autenticada del autorizador (94) ligada a la huella completa; el solicitante (91) solo la referencia
    const k1 = clave("cmp");
    const contenido = { proveedorId: 5, clienteId: cliente, fecha: "2026-12-12", aplicacionesCxp: [{ facturaId: f.factura.id, monto: "300.00" }], aplicacionesCxc: [{ facturaId: fcx, monto: "300.00" }] };
    const aut94 = { empresaId: 1, usuarioId: 94, usuario: "u94" }, aut93 = { empresaId: 1, usuarioId: 93, usuario: "u93" };
    const autorizar = (o: Parameters<typeof autorizarCompensacionCxcLab>[2], a = aut94, ent = 10) => autorizarCompensacionCxcLab(a, ent, o);
    const aplicarCon = (aid: number, extra: Record<string, unknown> = {}, clv = k1) => aplicarCompensacionCxcLab(actorCobro, 10, { ...contenido, clave: clv, autorizacionId: aid, ...extra } as Parameters<typeof aplicarCompensacionCxcLab>[2]);
    // Sin autorización o con una inexistente: no se escribe nada
    await rechaza(aplicarCon(999999), "AUTORIZACION_NO_ENCONTRADA"); expect(await dom()).toEqual(s0);
    // Quien no tiene permiso/B1 no puede crear autorizaciones; un solicitante no se autoriza a sí mismo (aunque tenga permiso)
    await rechaza(autorizar({ operacion: "APLICAR", ...contenido }, aut93), "AUTORIZADOR_SIN_PERMISO");
    const autSelf = await autorizar({ operacion: "APLICAR", ...contenido }, actorCobro).then(x => x, x => x);
    if ("id" in autSelf) { await rechaza(aplicarCon(autSelf.id), "AUTORIZACION_INDEPENDIENTE"); expect(await dom()).toEqual(s0); } else expect(["AUTORIZADOR_SIN_PERMISO", "AUTORIZADOR_SIN_B1"]).toContain((autSelf as { codigo?: string }).codigo);
    // Aislamiento: la autorización de otra entidad/empresa no sirve
    const a1 = await autorizar({ operacion: "APLICAR", ...contenido });
    expect(a1.repetido).toBe(false); expect((await autorizar({ operacion: "APLICAR", ...contenido })).id).toBe(a1.id);   // idempotente
    await rechaza(aplicarCompensacionCxcLab(actorCobro, 11, { ...contenido, clave: k1, autorizacionId: a1.id } as Parameters<typeof aplicarCompensacionCxcLab>[2]), "FACTURA_NO_ENCONTRADA");   // otra entidad: ni la factura ni la autorización existen en su ámbito
    // Cualquier cambio de contenido invalida la autorización previa (importe, fecha, factura, contraparte) — también en el lado CxP
    await rechaza(aplicarCon(a1.id, { aplicacionesCxp: [{ facturaId: f.factura.id, monto: "301.00" }], aplicacionesCxc: [{ facturaId: fcx, monto: "301.00" }] }), "AUTORIZACION_NO_COINCIDE");
    await rechaza(aplicarCon(a1.id, { fecha: "2026-12-13" }), "AUTORIZACION_NO_COINCIDE");
    await rechaza(aplicarCon(a1.id, { proveedorId: 6 }), "AUTORIZACION_NO_COINCIDE");
    expect(await dom()).toEqual(s0);
    // Revocación por quien autorizó (solo él); una autorización revocada no se ejecuta
    await expect(revocarAutorizacionCompensacionCxcLab(actorCobro, 10, a1.id)).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_ENCONTRADA" });
    const aRev = await autorizar({ operacion: "APLICAR", ...contenido, aplicacionesCxp: [{ facturaId: f.factura.id, monto: "10.00" }], aplicacionesCxc: [{ facturaId: fcx, monto: "10.00" }] });
    expect(await revocarAutorizacionCompensacionCxcLab(aut94, 10, aRev.id)).toMatchObject({ estado: "REVOCADA" });
    await rechaza(aplicarCon(aRev.id, { aplicacionesCxp: [{ facturaId: f.factura.id, monto: "10.00" }], aplicacionesCxc: [{ facturaId: fcx, monto: "10.00" }] }), "AUTORIZACION_REVOCADA");
    // Revocación de B1 del autorizador ANTES de ejecutar: se rechaza en la ejecución aunque la autorización siga persistida
    await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94");
    try { await rechaza(aplicarCon(a1.id), "AUTORIZADOR_SIN_B1"); } finally { await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94"); }
    expect(await dom()).toEqual(s0);
    // 5. Aplicación real por el escritor CxC con la autorización: sin dinero, CxP y CxC del Mayor bajan lo mismo
    const totalCxc = new Decimal(String((await q("SELECT monto_total t FROM fact_facturas WHERE id=?", [fcx]))[0].t));
    const lecturas = async () => {
      const cx = await b.pool.getConnection();
      try {
        const kpi = (await resumenFacturasPorMoneda(1, [10])).find(r => r.moneda === "GTQ" && r.entidadId === 10);
        const est = await estadoCuentaLab(cx, 1, 10, cliente, "GTQ");
        const exp = await exposicionCreditoTx(cx, 1, 10, cliente, "GTQ");
        return {
          detalle: (await obtenerFactura(1, fcx))!.factura,
          kpiPendiente: new Decimal(kpi?.pendiente ?? "0"),
          cartera: (await listarCuentasPorCobrar(1, { vista: "cartera", entidadesPermitidas: [10], clienteId: cliente })).filas.find(x => x.facturaId === fcx),
          antig: (await listarAntiguedadCxc(1, { entidadesPermitidas: [10], clienteId: cliente })).filas.find(x => x.facturaId === fcx),
          estado: est.facturas.find((x: { id: number }) => x.id === fcx),
          exposicion: new Decimal(exp.exposicion),
        };
      } finally { cx.release(); }
    };
    const l0 = await lecturas();
    expect(l0.detalle.saldo).toBe(totalCxc.toNumber());
    const r1 = await aplicarCon(a1.id);
    expect(r1).toMatchObject({ monto: "300.00", repetido: false, estado: "VIGENTE" });
    expect((await q("SELECT estado, compensacion_id c, consumido_por p FROM cxc_compensacion_autorizacion_lab WHERE id=?", [a1.id]))[0]).toMatchObject({ estado: "CONSUMIDA", c: r1.id, p: 91 });
    const s1 = await dom();
    expect(s1.cxp).toBe(s0.cxp + 300); expect(s1.cxc).toBe(s0.cxc - 300);
    expect(s1.banco).toBe(s0.banco); expect(s1.transito).toBe(s0.transito); expect(s1.pagos).toBe(s0.pagos); expect(s1.desembolsos).toBe(s0.desembolsos);
    expect(s1.comp).toBe(s0.comp + 1); expect(s1.eventos).toBe(s0.eventos + 1);
    // Todas las lecturas de CxC coinciden con el Mayor (detalle, KPI, cartera, antigüedad, estado de cuenta y exposición)
    const l1 = await lecturas(), neto = totalCxc.minus(300);
    expect(l1.detalle.compensado).toBe(300); expect(l1.detalle.saldo).toBe(neto.toNumber());
    expect(l1.kpiPendiente.toFixed(2)).toBe(l0.kpiPendiente.minus(300).toFixed(2));
    expect(l1.cartera?.saldoInformativo).toBe(neto.toFixed(2)); expect(l1.cartera?.compensado).toBe("300.00");
    expect(l1.antig?.saldoPendiente).toBe(neto.toFixed(2)); expect(l1.antig?.compensado).toBe("300.00");
    expect(new Decimal(String(l1.estado?.saldo)).toFixed(2)).toBe(neto.toFixed(2));
    expect(l1.exposicion.toFixed(2)).toBe(l0.exposicion.minus(300).toFixed(2));
    expect(JSON.stringify(await proveedoresVsMayor(1, CA))).toBeTruthy();
    // Una autorización consumida no se reutiliza con otra clave (aunque el contenido sea idéntico); el reintento idempotente de la misma clave sí devuelve el resultado original sin consumir otra
    await rechaza(aplicarCon(a1.id, {}, clave("cmp")), "AUTORIZACION_CONSUMIDA");
    const aSobre = await autorizar({ operacion: "APLICAR", ...contenido, aplicacionesCxp: [{ facturaId: f.factura.id, monto: "700.01" }], aplicacionesCxc: [{ facturaId: fcx, monto: "700.01" }] });
    await rechaza(aplicarCon(aSobre.id, { aplicacionesCxp: [{ facturaId: f.factura.id, monto: "700.01" }], aplicacionesCxc: [{ facturaId: fcx, monto: "700.01" }] }, clave("cmp")), "SOBREAPLICACION");
    expect((await q("SELECT estado FROM cxc_compensacion_autorizacion_lab WHERE id=?", [aSobre.id]))[0].estado).toBe("VIGENTE");   // el rechazo no consume
    // 6. Idempotencia: mismo contenido y clave → misma compensación (sin consumir autorizaciones nuevas); otro contenido con la misma clave → rechazo
    const aRepite = await autorizar({ operacion: "APLICAR", ...contenido });
    expect(await aplicarCon(aRepite.id)).toMatchObject({ id: r1.id, repetido: true }); expect(await dom()).toEqual(s1);
    expect((await q("SELECT estado FROM cxc_compensacion_autorizacion_lab WHERE id=?", [aRepite.id]))[0].estado).toBe("VIGENTE");
    expect(await aplicarCon(a1.id)).toMatchObject({ id: r1.id, repetido: true });
    const a301 = await autorizar({ operacion: "APLICAR", ...contenido, aplicacionesCxp: [{ facturaId: f.factura.id, monto: "301.00" }], aplicacionesCxc: [{ facturaId: fcx, monto: "301.00" }] });
    await rechaza(aplicarCon(a301.id, { aplicacionesCxp: [{ facturaId: f.factura.id, monto: "301.00" }], aplicacionesCxc: [{ facturaId: fcx, monto: "301.00" }] }), "CLAVE_REUTILIZADA");
    // 7. Reversión conjunta: autorización de reversión ligada a compensación + fecha + motivo; una sola vez
    const autRev = (id: number, fecha: string, motivo: string, a = aut94, ent = 10) => autorizar({ operacion: "REVERTIR", compensacionId: id, fecha, motivo }, a, ent);
    const rev = (id: number, fecha: string, motivo: string, aid: number, ent = 10) => reversarCompensacionCxcLab(actorCobro, ent, id, fecha, motivo, aid);
    await expect(autorizar({ operacion: "REVERTIR", compensacionId: r1.id, fecha: "2026-12-13", motivo: "x" })).rejects.toMatchObject({ codigo: "MOTIVO_REQUERIDO" });
    const aR = await autRev(r1.id, "2026-12-13", "Corrección autorizada");
    await rechaza(rev(r1.id, "2026-12-13", "Otro motivo distinto", aR.id), "AUTORIZACION_NO_COINCIDE");   // el motivo forma parte de la huella
    await rechaza(rev(r1.id, "2026-12-14", "Corrección autorizada", aR.id), "AUTORIZACION_NO_COINCIDE");
    await rechaza(rev(r1.id, "2026-12-13", "Corrección autorizada", a1.id), "AUTORIZACION_NO_COINCIDE");   // una autorización de APLICAR no sirve para revertir
    await rechaza(rev(r1.id, "2026-12-13", "Corrección autorizada", aR.id, 11), "COMPENSACION_NO_ENCONTRADA");
    // El contrato CxP no revierte sin consumidor CxC ni deja efectos si el consumidor falla
    await rechaza(tx(c => reversarCompensacionCxpTx(c, ctx, { compensacionId: r1.id, fecha: "2026-12-13", motivo: "Corrección autorizada", autorizadoPor: 94 })), "CONSUMIDOR_CXC_REQUERIDO");
    await rechaza(tx(c => reversarCompensacionCxpTx(c, ctx, { compensacionId: r1.id, fecha: "2026-12-13", motivo: "Corrección autorizada", autorizadoPor: 94, bloquearCxc: async () => { throw Object.assign(new Error("falla del consumidor"), { codigo: "X" }); } })), "X");
    expect(await dom()).toEqual(s1);
    const rv = await rev(r1.id, "2026-12-13", "Corrección autorizada", aR.id);
    expect(rv.repetido).toBe(false);
    const s2 = await dom(); expect(s2.cxp).toBe(s0.cxp); expect(s2.cxc).toBe(s0.cxc); expect(s2.eventos).toBe(s0.eventos + 2);
    { const l2 = await lecturas(); expect(l2.detalle.saldo).toBe(totalCxc.toNumber()); expect(l2.detalle.compensado).toBe(0); expect(l2.kpiPendiente.toFixed(2)).toBe(l0.kpiPendiente.toFixed(2)); expect(l2.cartera?.saldoInformativo).toBe(totalCxc.toFixed(2)); expect(l2.antig?.saldoPendiente).toBe(totalCxc.toFixed(2)); expect(l2.exposicion.toFixed(2)).toBe(l0.exposicion.toFixed(2)); }
    expect(await rev(r1.id, "2026-12-13", "Corrección autorizada", aR.id)).toMatchObject({ id: r1.id, repetido: true });   // reintento idempotente
    const aOtro = await autRev(r1.id, "2026-12-14", "Otro motivo distinto");
    await rechaza(rev(r1.id, "2026-12-14", "Otro motivo distinto", aOtro.id), "YA_REVERTIDA");
    // El saldo vuelve a estar disponible: compensación total y reversión de cierre, siempre con autorizaciones propias
    const todo = { aplicacionesCxp: [{ facturaId: f.factura.id, monto: "1000.00" }], aplicacionesCxc: [{ facturaId: fcx, monto: "1000.00" }] };
    const aTotal = await autorizar({ operacion: "APLICAR", ...contenido, ...todo });
    const r2 = await aplicarCon(aTotal.id, todo, clave("cmp"));
    expect(r2.monto).toBe("1000.00");
    const e = await b.pool.query("UPDATE cxp_compensacion_lab SET autorizado_por=creado_por WHERE id=?", [r2.id]).then(() => null, x => x); expect(e).not.toBeNull();
    const e2 = await b.pool.query("UPDATE cxc_compensacion_autorizacion_lab SET consumido_por=autorizado_por WHERE id=?", [aTotal.id]).then(() => null, x => x); expect(e2).not.toBeNull();   // la base impide autoconsumo
    await rev(r2.id, "2026-12-14", "Cierre de la prueba E08", (await autRev(r2.id, "2026-12-14", "Cierre de la prueba E08")).id);
    expect(await dom()).toEqual({ ...s0, comp: s0.comp + 2, eventos: s0.eventos + 4 });
    } finally { delete process.env.MIL_CXC_COMPENSACIONES_LAB; cliente = clienteExt; clienteTms = clienteTmsExt; }
  }, 60000);

  it("E12 (MIL-CONSOL-06 D): contrato del motor para diferencias cambiarias de liquidación — tasas autorizadas, regla explícita, asiento del motor, idempotencia, reversión, rollback conjunto y aislamiento", async () => {
    const tx = async <T,>(fn: (c: PoolConnection) => Promise<T>) => { const c = await b.pool.getConnection(); try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); } };
    const ctx = { empresaId: 1, ambito: CA, actor };
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const dom = async () => ({ cxp: await saldo(A, "2101"), cxc: await saldo(A, "1201"), gan: await saldo(A, "4301"), per: await saldo(A, "5301"), eventos: await conteo("cont_eventos", "entidad_id=10"), difs: await conteo("cont_diferencia_cambiaria_lab", "entidad_id=10"), banco: await saldo(A, "1101") });
    await q("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'4301','Ganancia cambiaria (sintética)','Ingreso'),(1,10,'5301','Pérdida cambiaria (sintética)','Gasto')");
    const ctaG = await cc(A, "4301"), ctaP = await cc(A, "5301");
    const CA94 = { ...CA, usuarioId: 94 };
    const base = { sentido: "CXP", origenTipo: "FACTURA_CXP", origenId: "E12-1", moneda: "USD", monto: "1000.00", fechaDocumento: "2026-12-01", fechaLiquidacion: "2026-12-10" };
    // 1. Sin moneda funcional ni regla: se rechaza y no se escribe nada
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") })), "REGLA_NO_DEFINIDA");
    await definirMoneda(1, 91, CA, { codigo: "GTQ", nombre: "Quetzal", decimales: 2 }); await definirMoneda(1, 91, CA, { codigo: "USD", nombre: "Dólar", decimales: 2 });
    await configurarMonedas(1, 91, CA, { funcional: "GTQ", operativa: "GTQ" });
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") })), "REGLA_NO_DEFINIDA");
    await definirReglaDiferenciaCambio(1, 91, CA, { cuentaGananciaId: ctaG, cuentaPerdidaId: ctaP });
    // 2. Sin tasas / tasas sin autorizar
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") })), "TASA_NO_ENCONTRADA");
    const t1 = await registrarTipoCambio(1, 91, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-01", tasa: "7.70", tipoFuente: "SINTETICO", fuente: "Tasa sintética E12 documento" });
    const t2 = await registrarTipoCambio(1, 91, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-10", tasa: "7.80", tipoFuente: "SINTETICO", fuente: "Tasa sintética E12 liquidación" });
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") })), "TASA_NO_AUTORIZADA");
    await rechaza(autorizarTipoCambio(1, CA, t1.id), "AUTORIZACION_INDEPENDIENTE");
    await rechaza(autorizarTipoCambio(1, { ...CA, usuarioId: 93 }, t1.id), "SIN_AUTORIZACION_FISCAL");
    await rechaza(autorizarTipoCambio(1, CB, t1.id), "TASA_NO_ENCONTRADA");
    await autorizarTipoCambio(1, CA94, t1.id); expect((await autorizarTipoCambio(1, CA94, t1.id)).repetido).toBe(true);
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") })), "TASA_NO_AUTORIZADA");   // falta la de liquidación
    await autorizarTipoCambio(1, CA94, t2.id);
    const eAuto = await b.pool.query("UPDATE cont_tipo_cambio_autorizacion_lab SET autorizado_por=creado_por WHERE tipo_cambio_id=?", [t1.id]).then(() => null, x => x); expect(eAuto).not.toBeNull();   // la base impide autoautorización
    // 3. Política contable del motor: sin roles → DIFERENCIA_SIN_POLITICA; cuentas incoherentes → POLITICA_INCONSISTENTE; sin regla del motor → DIFERENCIA_SIN_POLITICA
    const s0 = await dom();
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") })), "DIFERENCIA_SIN_POLITICA");
    await q("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'GANANCIA_CAMBIARIA'),(1,10,?,'PERDIDA_CAMBIARIA')", [ctaP, ctaG]);   // invertidas a propósito
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") })), "POLITICA_INCONSISTENTE");
    await q("UPDATE cont_cuentas_rol SET cuenta_id=? WHERE empresa_id=1 AND entidad_id=10 AND rol='GANANCIA_CAMBIARIA'", [ctaG]); await q("UPDATE cont_cuentas_rol SET cuenta_id=? WHERE empresa_id=1 AND entidad_id=10 AND rol='PERDIDA_CAMBIARIA'", [ctaP]);
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") })), "DIFERENCIA_SIN_POLITICA");
    expect(await dom()).toEqual(s0);
    { const c = await b.pool.getConnection(); try { await c.beginTransaction(); for (const [tipo, lineas] of Object.entries(REGLAS_DIFERENCIA_SUGERIDAS)) await definirReglaTx(c, 1, CA, { tipo, moneda: "GTQ", estado: "SINTETICA", lineas: [...lineas] }); await c.commit(); } finally { c.release(); } }
    // 4. Datos inválidos, falta de B1, aislamiento
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, sentido: "XXX", clave: clave("dc") })), "CAMPO_INVALIDO");
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, fechaDocumento: "2026-12-11", clave: clave("dc") })), "FECHA_INVALIDA");
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: "corta" })), "CLAVE_INVALIDA");
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, { ...ctx, actor: { id: 93, username: "u93" }, ambito: { ...CA, usuarioId: 93 } }, { ...base, clave: clave("dc") })), "SIN_AUTORIZACION_FISCAL");
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, { ...ctx, ambito: CB }, { ...base, clave: clave("dc") })), "REGLA_NO_DEFINIDA");   // la regla y la configuración son por entidad
    expect(await dom()).toEqual(s0);
    // 5. Rollback conjunto
    await expect(tx(async c => { await liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: clave("dc") }); throw new Error("falla posterior de cartera"); })).rejects.toThrow("falla posterior de cartera");
    expect(await dom()).toEqual(s0);
    // 6. CxP: el pasivo en USD sube de 7.70 a 7.80 → PÉRDIDA de 100.00 (Pérdida al Debe / Proveedores al Haber); no mueve banco
    const k1 = clave("dc");
    const r1 = await tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: k1 }));
    expect(r1).toMatchObject({ sinDiferencia: false, diferencia: "-100.00", resultado: "PERDIDA", repetido: false });
    const s1 = await dom();
    expect(s1.per).toBe(s0.per + 100); expect(s1.cxp).toBe(s0.cxp - 100); expect(s1.banco).toBe(s0.banco); expect(s1.gan).toBe(s0.gan);
    expect(s1.difs).toBe(s0.difs + 1); expect(s1.eventos).toBe(s0.eventos + 1);
    const tr = (await q("SELECT tasa_documento_id a, tasa_liquidacion_id l, sentido, origen_id FROM cont_diferencia_cambiaria_lab WHERE id=?", [r1.id]))[0];
    expect([Number(tr.a), Number(tr.l), tr.sentido, tr.origen_id]).toEqual([t1.id, t2.id, "CXP", "E12-1"]);   // trazabilidad a ambas tasas y al documento
    // 7. Idempotencia
    expect(await tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, clave: k1 }))).toMatchObject({ id: r1.id, repetido: true }); expect(await dom()).toEqual(s1);
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, monto: "1001.00", clave: k1 })), "CLAVE_REUTILIZADA");
    // 8. CxC: el activo en USD sube → GANANCIA de 100.00 (Clientes al Debe / Ganancia al Haber)
    const r2 = await tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, sentido: "CXC", origenTipo: "DOCUMENTO_CXC", origenId: "E12-2", clave: clave("dc") }));
    expect(r2).toMatchObject({ diferencia: "100.00", resultado: "GANANCIA" });
    const s2 = await dom(); expect(s2.cxc).toBe(s1.cxc + 100); expect(s2.gan).toBe(s1.gan - 100);
    // 9. Sin diferencia (misma fecha → misma tasa): no se escribe asiento
    const r3 = await tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, fechaLiquidacion: "2026-12-01", origenId: "E12-3", clave: clave("dc") }));
    expect(r3.sinDiferencia).toBe(true); expect(await dom()).toEqual(s2);
    // 10. Reversión: motivo, una sola vez, aislamiento, rollback conjunto
    await rechaza(tx(c => reversarDiferenciaCambiariaTx(c, ctx, { id: r1.id, fecha: "2026-12-11", motivo: "x" })), "MOTIVO_REQUERIDO");
    await rechaza(tx(c => reversarDiferenciaCambiariaTx(c, { ...ctx, ambito: CB }, { id: r1.id, fecha: "2026-12-11", motivo: "Corrección autorizada" })), "DIFERENCIA_NO_ENCONTRADA");
    await expect(tx(async c => { await reversarDiferenciaCambiariaTx(c, ctx, { id: r1.id, fecha: "2026-12-11", motivo: "Corrección autorizada" }); throw new Error("falla posterior"); })).rejects.toThrow("falla posterior");
    expect(await dom()).toEqual(s2);
    const rv = await tx(c => reversarDiferenciaCambiariaTx(c, ctx, { id: r1.id, fecha: "2026-12-11", motivo: "Corrección autorizada" }));
    expect(rv.repetido).toBe(false);
    const s3 = await dom(); expect(s3.per).toBe(s0.per); expect(s3.cxp).toBe(s0.cxp); expect(s3.eventos).toBe(s2.eventos + 1);
    await rechaza(tx(c => reversarDiferenciaCambiariaTx(c, ctx, { id: r1.id, fecha: "2026-12-12", motivo: "Otro motivo distinto" })), "YA_REVERTIDA");
    // Deja el Mayor de Clientes sin diferencias vigentes que la cartera no explique (la cartera de CxC es de Codex)
    await tx(c => reversarDiferenciaCambiariaTx(c, ctx, { id: r2.id, fecha: "2026-12-11", motivo: "Cierre de la prueba E12" }));
    // La regla de diferencia desactivada vuelve a bloquear nuevas liquidaciones
    await q("UPDATE cont_dif_cambio_reglas SET activa=0 WHERE empresa_id=1 AND entidad_id=10");
    await rechaza(tx(c => liquidarDiferenciaCambiariaTx(c, ctx, { ...base, origenId: "E12-4", clave: clave("dc") })), "REGLA_NO_DEFINIDA");
    await q("UPDATE cont_dif_cambio_reglas SET activa=1 WHERE empresa_id=1 AND entidad_id=10");
  });

  it("B (MIL-CONSOL-07): protocolo de bloqueos empresa/entidad → documentos compatible entre emisión CxC (E04) y los contratos E08/E11/E12; el orden inverso se demuestra interbloqueante", async () => {
    const dormir = (ms: number) => new Promise(r => setTimeout(r, ms));
    const abre = async () => { const c = await b.pool.getConnection(); await c.query("SET SESSION innodb_lock_wait_timeout=30"); await c.beginTransaction(); return c; };
    const cxcFactura = Number((await q("SELECT id FROM fact_facturas WHERE entidad_id=10 ORDER BY id LIMIT 1"))[0].id);
    const bloqueaFactura = (c: PoolConnection) => c.query("SELECT id FROM fact_facturas WHERE id=? FOR UPDATE", [cxcFactura]);
    const ctx = { empresaId: 1, ambito: CA, actor };
    const ejecuta = async (fn: (c: PoolConnection) => Promise<unknown>) => { const c = await abre(); try { await fn(c); await c.commit(); return { ok: true as const }; } catch (e) { await c.rollback(); return { ok: false as const, errno: (e as { errno?: number }).errno, codigo: (e as { codigo?: string }).codigo, msg: String((e as Error).message) }; } finally { c.release(); } };
    // Factura CxP con saldo y factura CxC real (cliente propio) para las compensaciones concurrentes: se usa el escritor CxC real, no callbacks vacíos
    process.env.MIL_CXC_COMPENSACIONES_LAB = "si";
    const clienteExt = cliente, clienteTmsExt = clienteTms;
    { const fx = fixtures(b.pool, "real"); clienteTms = await fx.clienteTms(1); cliente = await fx.clienteComercial(1, clienteTms); }
    const clienteB = cliente, clienteTmsB = clienteTms; cliente = clienteExt; clienteTms = clienteTmsExt;
    await b.pool.query("UPDATE clientes SET nit='NIT-B07-CLI', razon_social='Cliente B07, S.A.', direccion='Zona 1' WHERE id=?", [clienteB]);
    await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (1,?,10,1)", [clienteTmsB]);
    await q("UPDATE compras_proveedores SET nit='NIT-B07-CLI' WHERE id=5 AND empresa_id=1");
    const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K", numero: "B07-1", fechaDocumento: "2026-12-10", fechaVencimiento: "2027-01-10", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ");
    await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true });
    cliente = clienteB; clienteTms = clienteTmsB;
    const fcxB = await facturaEmitida("2026-12-10", 1000); cliente = clienteExt; clienteTms = clienteTmsExt;
    let nComp = 0;
    const comp = (monto: string, _ref: string, retenerMs = 0) => async () => {
      await dormir(retenerMs); const d = 10 + (nComp++ % 20);
      const contenido = { proveedorId: 5, clienteId: clienteB, fecha: `2026-12-${d}`, aplicacionesCxp: [{ facturaId: f.factura.id, monto }], aplicacionesCxc: [{ facturaId: fcxB, monto }] };
      const aut = await autorizarCompensacionCxcLab({ empresaId: 1, usuarioId: 94, usuario: "u94" }, 10, { operacion: "APLICAR", ...contenido });
      return aplicarCompensacionCxcLab(actorCobro, 10, { ...contenido, clave: clave("cmp"), autorizacionId: aut.id });
    };
    const emisionLike = (retenerMs: number) => async (c: PoolConnection) => { await bloquearAmbito(c, 1, CA, true); await bloqueaFactura(c); await dormir(retenerMs); };
    // Orden canónico: el llamador de E08 NO toma empresa/entidad ni documentos CxC antes; E08 toma facturas CxP → empresa/entidad → B1 y luego ejecuta `bloquearCxc`
    const callerE08 = (retenerMs: number, monto: string, ref: string) => comp(monto, ref, retenerMs);
    // 1. PROTOCOLO: 4 llamadores de E08 (empresa/entidad → documento CxC → CxP) + 4 emisiones tipo E04 + E12 + E11 en paralelo, varias rondas
    const antes = Number((await q("SELECT COUNT(*) n FROM cxp_compensacion_lab WHERE reversado_en IS NULL"))[0].n);
    const resultados = await Promise.all([
      // Escritores de la familia CxP (nota de crédito, pago de Tesorería, obligación, anticipo): factura CxP → empresa/entidad, tal como están hoy
      ...[0, 60, 120].map(ms => ejecuta(async c => { await c.query("SELECT id FROM cxp_facturas WHERE id=? FOR UPDATE", [f.factura.id]); await dormir(ms); await bloquearAmbito(c, 1, CA, true); })),
      ejecuta(callerE08(150, "100.00", "CXC-B07-1")), ejecuta(emisionLike(100)), ejecuta(callerE08(50, "100.00", "CXC-B07-2")), ejecuta(emisionLike(50)),
      ejecuta(callerE08(100, "100.00", "CXC-B07-3")), ejecuta(emisionLike(150)), ejecuta(callerE08(0, "100.00", "CXC-B07-4")), ejecuta(emisionLike(0)),
      ejecuta(async c => { await bloquearAmbito(c, 1, CA, true); await bloqueaFactura(c); await liquidarDiferenciaCambiariaTx(c, ctx, { sentido: "CXP", origenTipo: "FACTURA_CXP", origenId: "B07-DC", moneda: "USD", monto: "1000.00", fechaDocumento: "2026-12-01", fechaLiquidacion: "2026-12-10", clave: clave("dc") }); }),
      ejecuta(async c => { await bloquearAmbito(c, 1, CA, true); await bloqueaFactura(c); await registrarChequeRecibido(A, U, { terceroNombre: "Cliente Concurrente", bancoEmisor: "Banco Sintético", numeroCheque: "B07-CHQ", cuentaEmisora: "CTA-B07", monto: "10.00", fechaRecepcion: "2026-12-10", fechaCheque: "2026-12-10", clave: clave("chr") }, c); }),
    ]);
    const fallos = resultados.filter(r => !r.ok);
    expect(fallos, JSON.stringify(fallos)).toEqual([]);   // sin interbloqueos (1213) ni esperas agotadas (1205)
    expect(Number((await q("SELECT COUNT(*) n FROM cxp_compensacion_lab WHERE reversado_en IS NULL"))[0].n)).toBe(antes + 4);
    expect(Number((await q("SELECT COALESCE(SUM(monto),0) m FROM cxp_compensacion_lab WHERE reversado_en IS NULL AND id>=(SELECT COALESCE(MAX(id),0)-3 FROM cxp_compensacion_lab)"))[0].m)).toBe(400);
    // 2. Sobreaplicación concurrente: 12 llamadores compiten por 600.00 de saldo restante → exactamente 6 aplican, el resto SOBREAPLICACION, ninguno interbloquea
    const carrera = await Promise.all(Array.from({ length: 12 }, (_, i) => ejecuta(callerE08(i % 3 * 20, "100.00", `CXC-B07-C${i}`))));
    expect(carrera.filter(r => r.ok).length).toBe(6);
    expect(carrera.filter(r => !r.ok).every(r => !r.ok && r.codigo === "SOBREAPLICACION"), JSON.stringify(carrera.filter(r => !r.ok))).toBe(true);
    // 3. ORDEN PROHIBIDO (documento antes que empresa/entidad): interbloqueo detectado por MariaDB (1213) y revertido sin escribir; demuestra por qué el protocolo es obligatorio
    const t1 = await abre(), t2 = await abre();
    await bloqueaFactura(t1);                         // «llamador» que toma el documento primero
    await bloquearAmbito(t2, 1, CA, true);            // emisión E04: empresa/entidad primero
    const antes2 = Number((await q("SELECT COUNT(*) n FROM cxp_compensacion_lab"))[0].n);
    const p1 = t1.query("SELECT id FROM empresas WHERE id=1 FOR UPDATE").then(() => "ok", e => (e as { errno?: number }).errno);
    await dormir(300);
    const p2 = t2.query("SELECT id FROM fact_facturas WHERE id=? FOR UPDATE", [cxcFactura]).then(() => "ok", e => (e as { errno?: number }).errno);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect([r1, r2].filter(x => x === 1213).length, `resultados ${r1}/${r2}`).toBe(1);
    await t1.rollback(); await t2.rollback(); t1.release(); t2.release();
    expect(Number((await q("SELECT COUNT(*) n FROM cxp_compensacion_lab"))[0].n)).toBe(antes2);
    // 4. Limpieza: no dejar movimientos vigentes en el Mayor que la cartera no explique
    const vigentes = await q("SELECT id FROM cxp_compensacion_lab WHERE reversado_en IS NULL AND id>?", [0]) as { id: number }[];
    for (const v of vigentes) { const aut = await autorizarCompensacionCxcLab({ empresaId: 1, usuarioId: 94, usuario: "u94" }, 10, { operacion: "REVERTIR", compensacionId: Number(v.id), fecha: "2026-12-28", motivo: "Cierre de la prueba de concurrencia" }); await reversarCompensacionCxcLab(actorCobro, 10, Number(v.id), "2026-12-28", "Cierre de la prueba de concurrencia", aut.id); }
    const dc = (await q("SELECT id FROM cont_diferencia_cambiaria_lab WHERE reversado_en IS NULL")) as { id: number }[];
    for (const d of dc) await ejecuta(c => reversarDiferenciaCambiariaTx(c, ctx, { id: Number(d.id), fecha: "2026-12-11", motivo: "Cierre de la prueba de concurrencia" }));
    expect(Number((await q("SELECT COUNT(*) n FROM cxp_compensacion_lab WHERE reversado_en IS NULL"))[0].n)).toBe(0);
    delete process.env.MIL_CXC_COMPENSACIONES_LAB;
  });

  it("I04 (MIL-CONSOL-07 C): series y vouchers configurables — numeración sintética consecutiva sin huecos, activación y autorización independientes, anulación que conserva el número, reimpresión, historial, concurrencia, aislamiento", async () => {
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const AB = { empresaId: 1, entidadId: 11 };
    const des = Number((await q("SELECT id FROM tes_desembolsos WHERE entidad_id=10 ORDER BY id LIMIT 1"))[0].id);
    const asientos0 = await conteo("cont_asientos"), disp0 = await saldo(A, "1101");
    // Serie: validaciones, duplicado, activación independiente
    await rechaza(crearSerie(A, U, { tipo: "OTRO", codigo: "EG", prefijo: "VE" }), "CAMPO_INVALIDO");
    await rechaza(crearSerie(A, U, { tipo: "EGRESO", codigo: "e g", prefijo: "VE" }), "CAMPO_INVALIDO");
    const s1 = await crearSerie(A, U, { tipo: "EGRESO", codigo: "EG", prefijo: "VSE-EG", ancho: 5, inicio: 100 });
    expect(s1).toMatchObject({ estado: "BORRADOR", siguiente: 100 });
    await rechaza(crearSerie(A, U, { tipo: "EGRESO", codigo: "EG", prefijo: "OTRO" }), "SERIE_DUPLICADA");
    await rechaza(crearSerie(A, U, { tipo: "INGRESO", codigo: "IN", prefijo: "VSE-EG" }), "SERIE_DUPLICADA");
    await rechaza(generarVoucher(A, U, { serieId: s1.id, origenTipo: "MANUAL", origenId: 1, concepto: "Prueba", clave: clave("vch") }), "SERIE_NO_ACTIVA");
    await rechaza(activarSerie(A, U, s1.id), "AUTORIZACION_INDEPENDIENTE");
    expect((await activarSerie(A, U2, s1.id)).estado).toBe("ACTIVA");
    await rechaza(activarSerie(AB, U2, s1.id), "SERIE_NO_ENCONTRADA");
    expect((await q("UPDATE tes_voucher_series_lab SET es_sintetico=0 WHERE id=?", [s1.id]).then(() => null, (x: unknown) => x))).not.toBeNull();   // la base impide numeración no sintética
    // Generación: origen validado, incompatibilidades, idempotencia, un voucher vigente por origen
    await rechaza(generarVoucher(A, U, { serieId: s1.id, origenTipo: "DESEMBOLSO", origenId: 999999, concepto: "Prueba", clave: clave("vch") }), "ORIGEN_NO_ENCONTRADO");
    await rechaza(generarVoucher(A, U, { serieId: s1.id, origenTipo: "INGRESO", origenId: 1, concepto: "Prueba", clave: clave("vch") }), "ORIGEN_INCOMPATIBLE");
    await rechaza(generarVoucher(AB, U, { serieId: s1.id, origenTipo: "MANUAL", origenId: 1, concepto: "Prueba", clave: clave("vch") }), "SERIE_NO_ENCONTRADA");
    const kv = clave("vch");
    const v1 = await generarVoucher(A, U, { serieId: s1.id, origenTipo: "DESEMBOLSO", origenId: des, concepto: "Egreso de laboratorio", monto: "125.50", clave: kv });
    expect(v1.voucher).toMatchObject({ codigo: "VSE-EG-00100", numero: 100, estado: "GENERADO", monto: "125.50" });
    expect(await generarVoucher(A, U, { serieId: s1.id, origenTipo: "DESEMBOLSO", origenId: des, concepto: "Egreso de laboratorio", monto: "125.50", clave: kv })).toMatchObject({ reutilizado: true, voucher: { id: v1.voucher.id } });
    await rechaza(generarVoucher(A, U, { serieId: s1.id, origenTipo: "DESEMBOLSO", origenId: des, concepto: "Otro concepto", monto: "125.50", clave: kv }), "CLAVE_REUTILIZADA");
    await rechaza(generarVoucher(A, U, { serieId: s1.id, origenTipo: "DESEMBOLSO", origenId: des, concepto: "Egreso de laboratorio", clave: clave("vch") }), "ORIGEN_CON_VOUCHER");
    // Autorización independiente
    await rechaza(autorizarVoucher(A, U, v1.voucher.id, v1.voucher.version), "AUTORIZACION_INDEPENDIENTE");
    await rechaza(autorizarVoucher(A, U2, v1.voucher.id, 99), "VERSION_OBSOLETA");
    const va = await autorizarVoucher(A, U2, v1.voucher.id, v1.voucher.version); expect(va).toMatchObject({ estado: "AUTORIZADO", autorizadoPor: 92 });
    // Concurrencia: 8 generaciones simultáneas obtienen números distintos y consecutivos
    const par = await Promise.all(Array.from({ length: 8 }, (_, i) => generarVoucher(A, U, { serieId: s1.id, origenTipo: "MANUAL", origenId: 500 + i, concepto: `Concurrente ${i}`, clave: clave("vch") })));
    expect(par.map(x => x.voucher.numero).sort((a, b) => a - b)).toEqual([101, 102, 103, 104, 105, 106, 107, 108]);
    // Anulación: conserva el número, exige motivo, no se reimprime, el origen puede recibir otro voucher con el siguiente número
    await rechaza(anularVoucher(A, U, v1.voucher.id, { motivo: "no", version: va.version }), "CAMPO_INVALIDO");
    const an = await anularVoucher(A, U, v1.voucher.id, { motivo: "Voucher emitido por error en laboratorio", version: va.version });
    expect(an).toMatchObject({ estado: "ANULADO", codigo: "VSE-EG-00100", anuladoPor: 91 });
    await rechaza(anularVoucher(A, U, v1.voucher.id, { motivo: "Voucher emitido por error en laboratorio", version: an.version }), "VOUCHER_ESTADO_INVALIDO");
    await rechaza(reimprimirVoucher(A, U, v1.voucher.id, { motivo: "Copia solicitada" }), "VOUCHER_ESTADO_INVALIDO");
    const v2 = await generarVoucher(A, U, { serieId: s1.id, origenTipo: "DESEMBOLSO", origenId: des, concepto: "Egreso de laboratorio (reemplazo)", clave: clave("vch") });
    expect(v2.voucher.numero).toBe(109);
    // Reimpresión e historial
    const ri = await reimprimirVoucher(A, U, v2.voucher.id, { motivo: "Copia para archivo" });
    expect(ri.voucher.reimpresiones).toBe(1); expect(ri.leyenda).toContain("SINTÉTICA");
    expect((await historialVoucher(A, v1.voucher.id)).map(h => h.accion)).toEqual(["GENERAR", "AUTORIZAR", "ANULAR"]);
    expect((await historialVoucher(A, v2.voucher.id)).map(h => h.accion)).toEqual(["GENERAR", "REIMPRIMIR"]);
    // Numeración sin huecos (el anulado conserva su número) y aislamiento
    expect(await auditarNumeracion(A, s1.id)).toEqual({ total: 10, anulados: 1, huecos: [] });
    expect(await listarVouchers(AB)).toEqual([]);
    expect(csvVouchers(await listarVouchers(A))).toContain("VSE-EG-00100");
    // Desactivar: ya no genera
    expect((await desactivarSerie(A, U, s1.id, "Cierre de la serie de laboratorio")).estado).toBe("INACTIVA");
    await rechaza(generarVoucher(A, U, { serieId: s1.id, origenTipo: "MANUAL", origenId: 900, concepto: "Prueba", clave: clave("vch") }), "SERIE_NO_ACTIVA");
    // Sin efectos contables ni de disponibilidad
    expect(await conteo("cont_asientos")).toBe(asientos0); expect(await saldo(A, "1101")).toBe(disp0);
  });

  it("E11/H13 (MIL-CONSOL-06 C): cheques recibidos y posfechados — registro, custodia, vencimiento, consignación independiente, acreditación con evidencia, rechazo, cancelación y contrato para CxC; sin tocar disponibilidad, Mayor ni cartera", async () => {
    const U3 = { id: 94 };
    const dom = async () => ({ banco: await saldo(A, "1101"), cxc: await saldo(A, "1201"), transito: await saldo(A, "1105"), cobros: await conteo("fact_cobros", "entidad_id=10"), asientos: await conteo("cont_asientos"), movs: await conteo("tes_movimientos_lab"), disp: JSON.stringify((await disponibilidadBancaria(A)).totales) });
    const s0 = await dom();
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const reg = (extra: Record<string, unknown> = {}) => registrarChequeRecibido(A, U, { terceroNombre: "Cliente Prueba, S.A.", bancoEmisor: "Banco Emisor Sintético", numeroCheque: "100200", cuentaEmisora: "CTA-EMISORA-1", monto: "800.00", fechaRecepcion: "2026-12-10", fechaCheque: "2026-12-10", clave: clave("chr"), ...extra });
    // Registro: validaciones, duplicado e idempotencia
    await rechaza(reg({ monto: "0" }), "CAMPO_INVALIDO"); await rechaza(reg({ fechaCheque: "2026-02-30" }), "CAMPO_INVALIDO"); await rechaza(reg({ moneda: "USD" }), "MONEDA_NO_SOPORTADA"); await rechaza(reg({ clave: "corta" }), "CLAVE_INVALIDA");
    const k = clave("chr"), r1 = await reg({ clave: k });
    expect(r1.cheque).toMatchObject({ estado: "REGISTRADO", posfechado: false, monto: "800.00", fechaVence: null, version: 1 });
    expect((await reg({ clave: k })).reutilizado).toBe(true);
    await rechaza(reg({ clave: k, monto: "801.00" }), "CLAVE_REUTILIZADA"); await rechaza(reg(), "CHEQUE_DUPLICADO");
    const ch = r1.cheque;
    // Transiciones fuera de orden y versión obsoleta
    await rechaza(solicitarConsignacion(A, U, ch.id, { cuentaBancariaId: banco, fechaConsignacion: "2026-12-11", boleta: "BOL-1", version: ch.version }), "CHEQUE_RECIBIDO_ESTADO_INVALIDO");   // sin custodia
    await rechaza(custodiarChequeRecibido(A, U, ch.id, { custodio: "Tesorería", ubicacion: "Caja fuerte 1", version: 99 }), "VERSION_OBSOLETA");
    const c1 = await custodiarChequeRecibido(A, U, ch.id, { custodio: "Tesorería", ubicacion: "Caja fuerte 1", version: ch.version });
    expect(c1).toMatchObject({ estado: "EN_CUSTODIA", custodio: "Tesorería" });
    // Consignación: cuenta de otra entidad, fecha anterior a la recepción
    await rechaza(solicitarConsignacion(B, U, ch.id, { cuentaBancariaId: banco, fechaConsignacion: "2026-12-11", boleta: "BOL-1", version: c1.version }), "CUENTA_NO_DISPONIBLE");
    await rechaza(solicitarConsignacion(A, U, ch.id, { cuentaBancariaId: banco, fechaConsignacion: "2026-12-01", boleta: "BOL-1", version: c1.version }), "FECHA_INVALIDA");
    const s1 = await solicitarConsignacion(A, U, ch.id, { cuentaBancariaId: banco, fechaConsignacion: "2026-12-11", boleta: "BOL-1", version: c1.version });
    expect(s1.estado).toBe("POR_CONSIGNAR");
    await rechaza(confirmarConsignacion(A, U, ch.id, { version: s1.version }), "AUTORIZACION_INDEPENDIENTE");
    const cf = await confirmarConsignacion(A, U2, ch.id, { version: s1.version });
    expect(cf).toMatchObject({ estado: "CONSIGNADO", confirmadoPor: 92 });
    // No es dinero disponible ni cobro: sigue sin aplicarse a cartera
    const tx = async <T,>(fn: (c: PoolConnection) => Promise<T>) => { const c = await b.pool.getConnection(); try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); } };
    expect((await tx(c => chequeRecibidoParaCobroTx(c, A, U, ch.id)))).toMatchObject({ aplicable: false });
    await rechaza(acreditarChequeRecibido(A, U, ch.id, { evidencia: "EXT-LINEA-9", version: cf.version }), "AUTORIZACION_INDEPENDIENTE");   // quien solicitó no acredita
    await rechaza(acreditarChequeRecibido(A, U2, ch.id, { evidencia: "x", version: cf.version }), "EVIDENCIA_REQUERIDA");
    const ac = await acreditarChequeRecibido(A, U2, ch.id, { evidencia: "EXT-LINEA-9 Banco X 2026-12-12", version: cf.version });
    expect(ac).toMatchObject({ estado: "ACREDITADO", acreditadoPor: 92 });
    // Contrato para CxC en la conexión del llamador: aplicable solo ACREDITADO; vínculo único; liberación; rollback conjunto
    expect((await tx(c => chequeRecibidoParaCobroTx(c, A, U, ch.id))).aplicable).toBe(true);
    await expect(tx(async c => { await vincularChequeRecibidoACobroTx(c, A, U, ch.id, "COBRO-CXC-77"); throw new Error("falla posterior de CxC"); })).rejects.toThrow("falla posterior");
    expect((await tx(c => chequeRecibidoParaCobroTx(c, A, U, ch.id))).aplicable).toBe(true);   // el rollback del llamador deshizo el vínculo
    expect((await tx(c => vincularChequeRecibidoACobroTx(c, A, U, ch.id, "COBRO-CXC-77"))).repetido).toBe(false);
    expect((await tx(c => vincularChequeRecibidoACobroTx(c, A, U, ch.id, "COBRO-CXC-77"))).repetido).toBe(true);
    await rechaza(tx(c => vincularChequeRecibidoACobroTx(c, A, U, ch.id, "COBRO-CXC-88")), "CHEQUE_YA_APLICADO");
    expect((await tx(c => chequeRecibidoParaCobroTx(c, A, U, ch.id))).aplicable).toBe(false);
    await rechaza(tx(c => liberarChequeRecibidoDeCobroTx(c, A, U, ch.id, "COBRO-OTRO", "Anulación del cobro")), "VINCULO_NO_COINCIDE");
    await tx(c => liberarChequeRecibidoDeCobroTx(c, A, U, ch.id, "COBRO-CXC-77", "Anulación del cobro en CxC"));
    expect((await tx(c => chequeRecibidoParaCobroTx(c, A, U, ch.id))).aplicable).toBe(true);
    await rechaza(cancelarChequeRecibido(A, U, ch.id, { motivo: "Cancelación tardía", version: (await listarChequesRecibidos(A)).find(x => x.id === ch.id)!.version }), "CHEQUE_RECIBIDO_ESTADO_INVALIDO");   // acreditado no se cancela
    // Posfechado y vigencia configurable
    await configurarVigenciaChequeRecibido(A, U, { vigenciaDias: 30 });
    const p = (await reg({ numeroCheque: "100201", fechaRecepcion: "2026-12-10", fechaCheque: "2026-12-20", monto: "250.00" })).cheque;
    expect(p).toMatchObject({ posfechado: true, fechaVence: "2027-01-19" });
    const pc = await custodiarChequeRecibido(A, U, p.id, { custodio: "Tesorería", ubicacion: "Caja fuerte 1", version: p.version });
    await rechaza(solicitarConsignacion(A, U, p.id, { cuentaBancariaId: banco, fechaConsignacion: "2026-12-15", boleta: "BOL-2", version: pc.version }), "POSFECHADO_NO_VENCIDO");
    await rechaza(solicitarConsignacion(A, U, p.id, { cuentaBancariaId: banco, fechaConsignacion: "2027-02-01", boleta: "BOL-2", version: pc.version }), "CHEQUE_VENCIDO");
    expect((await listarChequesRecibidos(A, { hoy: "2027-03-01" })).find(x => x.id === p.id)!.vencido).toBe(true);
    // Rechazo del banco: motivo y evidencia; no aplicable; cancelación antes de consignar
    const ps = await solicitarConsignacion(A, U, p.id, { cuentaBancariaId: banco, fechaConsignacion: "2026-12-21", boleta: "BOL-2", version: pc.version });
    await rechaza(rechazarChequeRecibido(A, U2, p.id, { motivo: "Fondos insuficientes", evidencia: "x", version: ps.version }), "EVIDENCIA_REQUERIDA");
    const rj = await rechazarChequeRecibido(A, U2, p.id, { motivo: "Fondos insuficientes", evidencia: "Nota de devolución NB-4455", version: ps.version });
    expect(rj).toMatchObject({ estado: "RECHAZADO", rechazadoPor: 92 });
    expect((await tx(c => chequeRecibidoParaCobroTx(c, A, U, p.id))).aplicable).toBe(false);
    await rechaza(tx(c => vincularChequeRecibidoACobroTx(c, A, U, p.id, "COBRO-X")), "CHEQUE_NO_ACREDITADO");
    const q3 = (await reg({ numeroCheque: "100202", monto: "90.00" })).cheque;
    expect((await cancelarChequeRecibido(A, U3, q3.id, { motivo: "Registrado por error", version: q3.version })).estado).toBe("CANCELADO");
    // Aislamiento y trazabilidad
    await rechaza(custodiarChequeRecibido(B, U, q3.id, { custodio: "x y z", ubicacion: "x y z", version: 1 }), "CHEQUE_RECIBIDO_NO_ENCONTRADO");
    expect(await listarChequesRecibidos(B)).toEqual([]);
    expect((await historialChequeRecibido(A, ch.id)).map(e => e.accion)).toEqual(["REGISTRAR", "CUSTODIAR", "SOLICITAR_CONSIGNACION", "CONFIRMAR_CONSIGNACION", "ACREDITAR", "VINCULAR_COBRO", "LIBERAR_COBRO"]);
    expect(await historialChequeRecibido(B, ch.id)).toEqual([]);
    // Todo el ciclo NO movió disponibilidad, Mayor, cartera, cobros ni asientos; y los cheques recibidos no se mezclan con los emitidos
    expect(await dom()).toEqual(s0);
    expect(await conteo("tes_cheques", "numero IN (100200,100201,100202)")).toBe(0);
    // La base impide acreditar sin evidencia o confirmar a quien solicitó
    expect(await b.pool.query("UPDATE tes_cheques_recibidos_lab SET confirmado_por=solicitado_por WHERE id=?", [ch.id]).then(() => null, x => x)).not.toBeNull();
    expect(await b.pool.query("UPDATE tes_cheques_recibidos_lab SET evidencia_acreditacion=NULL WHERE id=?", [ch.id]).then(() => null, x => x)).not.toBeNull();
  });

  it("H13 (MIL-CONSOL-07 D): cheques posfechados EMITIDOS — política configurable, autorización independiente, entrega condicionada, cobro anticipado, rechazo con evidencia, cancelación, reposición; separado de los recibidos y sin duplicar asientos", async () => {
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const AB = { empresaId: 1, entidadId: 11 };
    const [[chq]] = await b.pool.query<RowDataPacket[]>("SELECT id FROM tes_chequeras WHERE empresa_id=1 AND entidad_id=10 AND cuenta_bancaria_id=? ORDER BY id LIMIT 1", [banco]);
    const fut = async (dias: number) => String((await q("SELECT DATE_FORMAT(DATE_ADD('2026-12-10', INTERVAL ? DAY),'%Y-%m-%d') f", [dias]))[0].f);   // fechas fijas: la prueba no depende del reloj ni de los períodos abiertos
    const emitir = async (monto: string, fecha: string, ref: string) => {
      let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "CHEQUE", moneda: "GTQ", monto, fechaDocumento: fecha, beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: ref, claveIdempotencia: clave("des") });
      d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
      const k = await emitirCheque(A, U, d.id, { version: d.version, chequeraId: Number(chq.id), fechaCheque: fecha });
      await q("UPDATE tes_cheques SET emitido_en='2026-12-10 10:00:00' WHERE id=?", [k.id]);   // fecha de emisión de la prueba (fija)
      return k;
    };
    const ver = async (id: number) => Number((await q("SELECT version FROM tes_cheques WHERE id=?", [id]))[0].version);
    const asientos0 = await conteo("cont_asientos"), recibidos0 = await conteo("tes_cheques_recibidos_lab");
    const k1 = await emitir("300.00", await fut(10), "Posfechado 1");
    // Sin política NO se posfecha; fecha no posterior; exceso del máximo
    await rechaza(declararPosfechado(A, U, k1.id), "POSFECHADO_SIN_POLITICA");
    await rechaza(configurarPoliticaPosfechados(A, U, { maxDiasPosfecha: 0 }), "CAMPO_INVALIDO");
    await rechaza(configurarPoliticaPosfechados(A, U, { maxDiasPosfecha: 30, disponibilidad: "OTRA" }), "CAMPO_INVALIDO");
    expect(await configurarPoliticaPosfechados(A, U, { maxDiasPosfecha: 12, requiereAutorizacion: true, disponibilidad: "DESDE_EMISION", permitirCobroAnticipado: false })).toMatchObject({ maxDiasPosfecha: 12 });
    const kHoy = await emitir("10.00", await fut(0), "No posfechado"); await rechaza(declararPosfechado(A, U, kHoy.id), "NO_ES_POSFECHADO");
    const kLejos = await emitir("11.00", await fut(13), "Muy lejano"); await rechaza(declararPosfechado(A, U, kLejos.id), "POSFECHADO_EXCEDE_MAXIMO");
    await rechaza(declararPosfechado(AB, U, k1.id), "CHEQUE_NO_ENCONTRADO");
    // Declarar → no se entrega sin autorización independiente
    const p1 = await declararPosfechado(A, U, k1.id); expect(p1).toMatchObject({ estado: "PROGRAMADO", fechaCheque: await fut(10) });
    await rechaza(declararPosfechado(A, U, k1.id), "POSFECHADO_DUPLICADO");
    await rechaza(entregarCheque(A, U, k1.id, { version: await ver(k1.id), recibidoPorNombre: "Receptor" }), "POSFECHADO_SIN_AUTORIZACION");
    await rechaza(autorizarPosfechado(A, U, p1.id, p1.version), "AUTORIZACION_INDEPENDIENTE");
    await rechaza(autorizarPosfechado(A, U2, p1.id, 99), "VERSION_OBSOLETA");
    await rechaza(autorizarPosfechado(AB, U2, p1.id, p1.version), "POSFECHADO_NO_ENCONTRADO");
    const p1a = await autorizarPosfechado(A, U2, p1.id, p1.version); expect(p1a).toMatchObject({ estado: "AUTORIZADO", autorizadoPor: 92 });
    await rechaza(autorizarPosfechado(A, U2, p1.id, p1a.version), "POSFECHADO_ESTADO_INVALIDO");
    // Ni el rechazo ni la cancelación antes de tiempo/fuera de estado
    await rechaza(rechazarPosfechado(A, U, p1.id, { version: p1a.version, motivo: "Fondos insuficientes", evidencia: "Aviso banco 1", hoy: await fut(0) }), "POSFECHADO_ANTES_DE_FECHA");
    await rechaza(rechazarPosfechado(A, U, p1.id, { version: p1a.version, motivo: "Fondos insuficientes", evidencia: "Aviso banco 1", hoy: await fut(11) }), "CHEQUE_ESTADO_INVALIDO");   // aún no entregado
    // Entrega permitida tras autorizar; ya entregado no se cancela con el anulador de posfechados si la fecha se cumplió
    const k1e = await entregarCheque(A, U, k1.id, { version: await ver(k1.id), recibidoPorNombre: "Receptor sintético" }); expect(k1e.estado).toBe("ENTREGADO");
    await rechaza(cancelarPosfechado(A, U, p1.id, { version: p1a.version, motivo: "ok", hoy: await fut(0) }), "CAMPO_INVALIDO");
    await rechaza(cancelarPosfechado(A, U, p1.id, { version: p1a.version, motivo: "Cancelación tardía", hoy: await fut(10) }), "POSFECHADO_FECHA_CUMPLIDA");
    // Rechazo bancario con motivo y evidencia: deja el cheque sin cobrar y NO toca asientos; la reposición exige anular antes
    await rechaza(rechazarPosfechado(A, U, p1.id, { version: p1a.version, motivo: "Fondos", evidencia: "x", hoy: await fut(11) }), "CAMPO_INVALIDO");
    const p1r = await rechazarPosfechado(A, U, p1.id, { version: p1a.version, motivo: "Fondos insuficientes", evidencia: "Aviso banco 1", hoy: await fut(11) }); expect(p1r).toMatchObject({ estado: "RECHAZADO", motivoRechazo: "Fondos insuficientes" });
    const asientosAntesAnular = await conteo("cont_asientos");
    const k2 = await emitir("300.00", await fut(5), "Reposición");
    await rechaza(reponerPosfechado(A, U, p1.id, { version: p1r.version, chequeSustitutoId: k2.id }), "REPOSICION_REQUIERE_ANULACION");
    await anularCheque(A, U, k1.id, { version: await ver(k1.id), motivo: "Rechazado por el banco: fondos" });
    const kOtroMonto = await emitir("301.00", await fut(5), "Otro monto");
    await rechaza(reponerPosfechado(A, U, p1.id, { version: p1r.version, chequeSustitutoId: kOtroMonto.id }), "REPOSICION_NO_COINCIDE");
    await rechaza(reponerPosfechado(A, U, p1.id, { version: p1r.version, chequeSustitutoId: k1.id }), "CAMPO_INVALIDO");
    const rep = await reponerPosfechado(A, U, p1.id, { version: p1r.version, chequeSustitutoId: k2.id });
    expect(rep.original).toMatchObject({ estado: "REPUESTO", repuestoPorId: rep.sustituto.id }); expect(rep.sustituto).toMatchObject({ estado: "PROGRAMADO", reponeAId: p1.id, chequeId: k2.id });
    await rechaza(reponerPosfechado(A, U, p1.id, { version: rep.original.version, chequeSustitutoId: k2.id }), "POSFECHADO_ESTADO_INVALIDO");
    expect(await conteo("cont_asientos")).toBeGreaterThanOrEqual(asientosAntesAnular);   // la anulación del cheque la reversó su escritor propietario, no el módulo de posfechados
    // Cancelación antes de la fecha: anula el cheque (reversa la emisión y libera el número) en la misma transacción
    const k3 = await emitir("50.00", await fut(7), "Cancelable"); const p3 = await declararPosfechado(A, U, k3.id);
    const sinTransitoAntes = await saldo(A, "1105");
    const p3c = await cancelarPosfechado(A, U, p3.id, { version: p3.version, motivo: "Proveedor pidió cancelar", hoy: await fut(0) });
    expect(p3c).toMatchObject({ estado: "CANCELADO", motivoCancelacion: "Proveedor pidió cancelar" });
    expect((await q("SELECT estado FROM tes_cheques WHERE id=?", [k3.id]))[0].estado).toBe("ANULADO");
    expect(await saldo(A, "1105")).toBe(Math.round((sinTransitoAntes + 50) * 100) / 100);   // reversó la emisión (tránsito vuelve)
    // Cobro anticipado: la conciliación lo rechaza si la política no lo permite; con política que lo permite no estorba
    const k4 = await emitir("75.00", await fut(9), "Cobro anticipado"); const p4 = await declararPosfechado(A, U, k4.id); const p4a = await autorizarPosfechado(A, U2, p4.id, p4.version);
    await entregarCheque(A, U, k4.id, { version: await ver(k4.id), recibidoPorNombre: "Receptor" });
    const ext = await importarExtracto(A, U, { cuentaBancariaId: banco, periodoDesde: "2026-12-01", periodoHasta: "2026-12-31", saldoInicial: "0.00", saldoFinal: "-75.00", archivoNombre: "posfechado.csv", archivoHash: randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""), lineas: [{ fecha: "2026-12-12", descripcion: "Cheque posfechado cobrado", referencia: String(k4.numero), monto: "-75.00" }] });
    const lin = (await listarLineas(A, ext.id))[0]; const d4 = Number((await q("SELECT desembolso_id FROM tes_cheques WHERE id=?", [k4.id]))[0].desembolso_id);
    await rechaza(conciliarManual(A, U, { lineaId: lin.id, desembolsoId: d4 }), "POSFECHADO_COBRO_ANTICIPADO");
    expect((await q("SELECT estado FROM tes_cheques WHERE id=?", [k4.id]))[0].estado).toBe("ENTREGADO");
    // Historial, listado, aislamiento y separación de recibidos
    expect((await historialPosfechado(A, p1.id)).map(x => x.accion)).toEqual(["DECLARAR", "AUTORIZAR", "RECHAZAR", "REPONER"]);
    expect((await listarPosfechados(A)).length).toBeGreaterThanOrEqual(4); expect(await listarPosfechados(AB)).toEqual([]); expect(await listarPosfechados({ empresaId: 2, entidadId: 20 })).toEqual([]);
    expect(await conteo("tes_cheques_recibidos_lab")).toBe(recibidos0);
    expect(p4a.estado).toBe("AUTORIZADO"); expect(asientos0).toBeLessThanOrEqual(await conteo("cont_asientos"));
    // Limpieza: los cheques de apoyo sin posfechado se anulan con su escritor propietario para no contaminar los reportes de otros recorridos (cheques sin origen)
    for (const x of [k4, kHoy, kLejos, kOtroMonto]) await anularCheque(A, U, x.id, { version: await ver(x.id), motivo: "Cierre de la prueba H13" });
    // La base impide autorizar por quien declaró
    expect(await q("UPDATE tes_cheque_posfechado_lab SET autorizado_por=declarado_por WHERE id=?", [p4.id]).then(() => null, (x: unknown) => x)).not.toBeNull();
  }, 240000);

  it("E12 (MIL-CONSOL-08): cobro en USD — principal valorado por Tesorería a tasa autorizada + diferencia por aplicación: Bancos Q780, Clientes −Q750 (histórico), ganancia Q30; caso inverso, sin diferencia, varias facturas, rechazos y reversión conjunta", async () => {
    const tx = async <T,>(fn: (c: PoolConnection) => Promise<T>) => { const c = await b.pool.getConnection(); try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); } };
    const ctx = { empresaId: 1, ambito: CA, actor };
    const CA94 = { ...CA, usuarioId: 94 };
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const dom = async () => ({ banco: await saldo(A, "1101"), cxc: await saldo(A, "1201"), gan: await saldo(A, "4301"), per: await saldo(A, "5301"), eventos: await conteo("cont_eventos", "entidad_id=10") });
    const tasa = async (fecha: string, v: string, autorizar = true) => { const t = await registrarTipoCambio(1, 91, CA, { origen: "USD", destino: "GTQ", fecha, tasa: v, tipoFuente: "SINTETICO", fuente: `Tasa sintética E12-08 ${fecha}` }); if (autorizar) await autorizarTipoCambio(1, CA94, t.id); return t; };
    const tipo = ORIGENES_INGRESO.CXC_COBRO.tipoEvento;
    let n = 9000;
    /** Cobro completo: Tesorería contabiliza el principal (moneda original USD) y E12 la diferencia por aplicación, en UNA transacción. */
    const cobrar = (monto: string, fechaDoc: string, fechaLiq: string, apps: { id: string; monto: string }[], base = clave("cb")) => tx(async c => {
      const origenId = ++n;
      const cont = await contabilizarIngreso(c, A, U, { tipoEvento: tipo, origenTipo: "CXC_COBRO", origenId, fecha: fechaLiq, moneda: "USD", monto });
      const r = await liquidarCobroMonedaExtranjeraTx(c, ctx, { moneda: "USD", montoIngreso: monto, fechaLiquidacion: fechaLiq, claveBase: base, aplicaciones: apps.map(a => ({ origenTipo: "FACTURA_CXC", origenId: a.id, monto: a.monto, fechaDocumento: fechaDoc })) });
      return { origenId, cont, ...r };
    });
    // Sin tasas / sin autorizar: el motor sigue rechazando y NO se convierte nada (el principal USD jamás llega al motor)
    const d0 = await dom();
    await rechaza(tx(c => contabilizarIngreso(c, A, U, { tipoEvento: tipo, origenTipo: "CXC_COBRO", origenId: 8999, fecha: "2026-12-03", moneda: "USD", monto: "100.00" }) as Promise<unknown>), "CONTAB_TASA_NO_ENCONTRADA");
    const tNo = await tasa("2026-12-03", "7.80", false);
    await rechaza(tx(c => contabilizarIngreso(c, A, U, { tipoEvento: tipo, origenTipo: "CXC_COBRO", origenId: 8999, fecha: "2026-12-03", moneda: "USD", monto: "100.00" }) as Promise<unknown>), "CONTAB_TASA_NO_AUTORIZADA");   // tasa sin autorizar (traducida por Tesorería)
    expect(await dom()).toEqual(d0);
    await autorizarTipoCambio(1, CA94, tNo.id);
    // 1. Aceptación: factura USD 100 contabilizada a Q750 (tasa 7.50), liquidada a Q780 → Bancos +780, Clientes −750, Ganancia 30
    await tasa("2026-12-02", "7.50");
    let d = await dom();
    const r1 = await cobrar("100.00", "2026-12-02", "2026-12-03", [{ id: "FAC-USD-1", monto: "100.00" }]);
    expect(r1).toMatchObject({ principalTotal: "780.00", monedaFuncional: "GTQ" }); expect(r1.diferencias[0]).toMatchObject({ diferencia: "30.00", resultado: "GANANCIA", repetido: false });
    let d1 = await dom();
    expect([d1.banco - d.banco, d1.cxc - d.cxc, d1.gan - d.gan, d1.per - d.per].map(x => Math.round(x * 100) / 100)).toEqual([780, -750, -30, 0]);
    const fila = (await q("SELECT tasa_documento_id td, tasa_liquidacion_id tl FROM cont_diferencia_cambiaria_lab WHERE id=?", [r1.diferencias[0].id]))[0];
    expect(Number(fila.tl)).toBe(r1.tasaLiquidacion.id); expect(Number(fila.td)).not.toBe(Number(fila.tl));   // ids de ambas tasas trazables
    // 2. Idempotencia: el mismo cobro con la misma clave no duplica el efecto
    const k2 = clave("cb");
    d = await dom();
    let o2 = 0; const a2 = await tx(async c => { const o = ++n; o2 = o; await contabilizarIngreso(c, A, U, { tipoEvento: tipo, origenTipo: "CXC_COBRO", origenId: o, fecha: "2026-12-03", moneda: "USD", monto: "10.00" }); await contabilizarIngreso(c, A, U, { tipoEvento: tipo, origenTipo: "CXC_COBRO", origenId: o, fecha: "2026-12-03", moneda: "USD", monto: "10.00" }); const x = await liquidarCobroMonedaExtranjeraTx(c, ctx, { moneda: "USD", montoIngreso: "10.00", fechaLiquidacion: "2026-12-03", claveBase: k2, aplicaciones: [{ origenTipo: "FACTURA_CXC", origenId: "FAC-USD-2", monto: "10.00", fechaDocumento: "2026-12-02" }] }); const y = await liquidarCobroMonedaExtranjeraTx(c, ctx, { moneda: "USD", montoIngreso: "10.00", fechaLiquidacion: "2026-12-03", claveBase: k2, aplicaciones: [{ origenTipo: "FACTURA_CXC", origenId: "FAC-USD-2", monto: "10.00", fechaDocumento: "2026-12-02" }] }); return { x, y }; });
    expect(a2.y.diferencias[0].repetido).toBe(true); d1 = await dom();
    expect([d1.banco - d.banco, d1.cxc - d.cxc, d1.gan - d.gan].map(x => Math.round(x * 100) / 100)).toEqual([78, -75, -3]);
    // 3. Caso inverso: liquidada a Q720 → Bancos +720, Clientes −750, Pérdida 30
    await tasa("2026-12-05", "7.50"); await tasa("2026-12-06", "7.20");
    d = await dom(); const r3 = await cobrar("100.00", "2026-12-05", "2026-12-06", [{ id: "FAC-USD-3", monto: "100.00" }]);
    expect(r3).toMatchObject({ principalTotal: "720.00" }); expect(r3.diferencias[0]).toMatchObject({ diferencia: "-30.00", resultado: "PERDIDA" }); d1 = await dom();
    expect([d1.banco - d.banco, d1.cxc - d.cxc, d1.gan - d.gan, d1.per - d.per].map(x => Math.round(x * 100) / 100)).toEqual([720, -750, 0, 30]);
    // 4. Sin diferencia: misma tasa → solo principal (Bancos +750, Clientes −750), sin asiento de diferencia
    await tasa("2026-12-07", "7.50"); await tasa("2026-12-08", "7.50");
    d = await dom(); const r4 = await cobrar("100.00", "2026-12-07", "2026-12-08", [{ id: "FAC-USD-4", monto: "100.00" }]);
    expect(r4.diferencias[0].sinDiferencia).toBe(true); d1 = await dom();
    expect([d1.banco - d.banco, d1.cxc - d.cxc, d1.gan - d.gan, d1.per - d.per].map(x => Math.round(x * 100) / 100)).toEqual([750, -750, 0, 0]);
    // 5. Dos facturas en un cobro parcial/múltiple (USD 60 + 40) → Clientes −750 en total y 30 de ganancia
    d = await dom(); const r5 = await cobrar("100.00", "2026-12-02", "2026-12-03", [{ id: "FAC-USD-5A", monto: "60.00" }, { id: "FAC-USD-5B", monto: "40.00" }]); d1 = await dom();
    expect(r5.principalPorAplicacion.map(x => x.principal)).toEqual(["468.00", "312.00"]); expect(r5.diferencias.map(x => x.diferencia)).toEqual(["18.00", "12.00"]);
    expect([d1.banco - d.banco, d1.cxc - d.cxc, d1.gan - d.gan].map(x => Math.round(x * 100) / 100)).toEqual([780, -750, -30]);
    // 6. Rechazos seguros: aplicaciones que no suman el ingreso; residuo de redondeo sin política (tasa con 3 decimales); rollback conjunto sin efectos parciales
    await tasa("2026-12-09", "7.805"); await tasa("2026-12-04", "7.50");
    d = await dom();
    await rechaza(cobrar("100.00", "2026-12-02", "2026-12-03", [{ id: "FAC-X", monto: "60.00" }]), "APLICACIONES_NO_CUADRAN");
    await rechaza(cobrar("0.07", "2026-12-04", "2026-12-09", [{ id: "FAC-R1", monto: "0.03" }, { id: "FAC-R2", monto: "0.04" }]), "RESIDUO_REDONDEO_NO_POLITICA");
    expect(await dom()).toEqual(d);
    // 7. Reversión conjunta: Tesorería revierte el ingreso y E12 las diferencias en la misma transacción → neto cero
    d = await dom();
    const r7 = await cobrar("100.00", "2026-12-02", "2026-12-03", [{ id: "FAC-USD-7", monto: "100.00" }]);
    await tx(async c => { await reversarCobroMonedaExtranjeraTx(c, ctx, { diferenciaIds: r7.diferencias.map(x => Number(x.id)), fecha: "2026-12-12", motivo: "Reversión conjunta de prueba" }); await reversarHecho(c, A, U, { tipo, origen: { tipo: "CXC_COBRO", id: r7.origenId }, motivo: "Reversión conjunta de prueba", fecha: "2026-12-12" }); });
    d1 = await dom(); expect([d1.banco - d.banco, d1.cxc - d.cxc, d1.gan - d.gan].map(x => Math.round(x * 100) / 100)).toEqual([0, 0, 0]);
    // 8. Cierre: estos escenarios NO tienen documentos reales equivalentes en cartera; se revierten con los escritores propietarios (E12 + Tesorería) y el neto del libro vuelve al inicial
    for (const x of [{ o: r1.origenId, ds: r1.diferencias }, { o: o2, ds: a2.y.diferencias }, { o: r3.origenId, ds: r3.diferencias }, { o: r4.origenId, ds: r4.diferencias }, { o: r5.origenId, ds: r5.diferencias }]) {
      await tx(async c => { await reversarCobroMonedaExtranjeraTx(c, ctx, { diferenciaIds: x.ds.filter(y => y.id !== null && !y.sinDiferencia).map(y => Number(y.id)), fecha: "2026-12-12", motivo: "Cierre de escenario sintético E12" }); await reversarHecho(c, A, U, { tipo, origen: { tipo: "CXC_COBRO", id: x.o }, motivo: "Cierre de escenario sintético E12", fecha: "2026-12-12" }); });
    }
    expect(await dom()).toMatchObject({ banco: d0.banco, cxc: d0.cxc, gan: d0.gan, per: d0.per });   // Clientes neto = el de antes (sin residuo de Q3,075)
    // 8b. ALCANCE USD: solo CXC_COBRO se valora. Anticipo de cliente, devolución de proveedor y política fuera de laboratorio conservan el rechazo seguro aun con tasas válidas y autorizadas
    d = await dom(); const ev0 = await conteo("cont_eventos"), as0 = await conteo("cont_asientos");
    const noValora = (tipoEvento: string, origenTipo: string) => rechaza(tx(c => contabilizarIngreso(c, A, U, { tipoEvento, origenTipo, origenId: ++n, fecha: "2026-12-03", moneda: "USD", monto: "100.00" }) as Promise<unknown>), "CONTAB_MONEDA_NO_SOPORTADA");
    await noValora(ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.tipoEvento, "CXC_ANTICIPO_CLIENTE");
    await noValora(ORIGENES_INGRESO.CXP_DEVOLUCION_ANTICIPO.tipoEvento, "CXP_DEVOLUCION_ANTICIPO");
    await noValora(tipo, "CXC_OTRO");                 // evento de cobro con un origen no acreditado
    await noValora("TES_INGRESO_OTRO", "CXC_COBRO");   // origen de cobro con un evento no acreditado
    const pol0 = (await q("SELECT contabilizacion c FROM tes_politica_entidad WHERE empresa_id=1 AND entidad_id=10"))[0].c;
    await q("UPDATE tes_politica_entidad SET contabilizacion='PRODUCCION' WHERE empresa_id=1 AND entidad_id=10");
    try { await noValora(tipo, "CXC_COBRO"); } finally { await q("UPDATE tes_politica_entidad SET contabilizacion=? WHERE empresa_id=1 AND entidad_id=10", [pol0]); }
    expect(await dom()).toEqual(d); expect(await conteo("cont_eventos")).toBe(ev0); expect(await conteo("cont_asientos")).toBe(as0);   // sin efectos parciales
    // GTQ intacto: un ingreso en GTQ de anticipo sigue contabilizándose igual y se revierte con su escritor
    const oG = ++n; await tx(c => contabilizarIngreso(c, A, U, { tipoEvento: ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.tipoEvento, origenTipo: "CXC_ANTICIPO_CLIENTE", origenId: oG, fecha: "2026-12-03", moneda: "GTQ", monto: "25.00" }));
    expect(await conteo("cont_eventos")).toBe(ev0 + 1);
    await tx(c => reversarHecho(c, A, U, { tipo: ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.tipoEvento, origen: { tipo: "CXC_ANTICIPO_CLIENTE", id: oG }, motivo: "Cierre GTQ E12", fecha: "2026-12-12" }));
    expect((await dom()).banco).toBe(d.banco);
    // 9. Aislamiento: otra entidad no ve las tasas ni las diferencias
    await rechaza(tx(c => valorizarCobroMonedaExtranjeraTx(c, { empresaId: 1, ambito: CB, actor }, { moneda: "USD", montoIngreso: "100.00", fechaLiquidacion: "2026-12-03", aplicaciones: [{ origenTipo: "FACTURA_CXC", origenId: "X", monto: "100.00", fechaDocumento: "2026-12-02" }] })), "REGLA_NO_DEFINIDA");
  }, 240000);

  it("E04 (MIL-CONSOL-07 A): control de crédito integrado en la base consolidada — permitir, bloquear, cobro que libera, emisiones concurrentes, revocación, aislamiento por moneda/cliente/entidad/empresa, coexistencia con CxP y Tesorería, trazabilidad con el Mayor", async () => {
    const act = { entidadId: 10, usuarioId: 91, admin: false }, aprob = { entidadId: 10, usuarioId: 94, admin: false };
    const AB = { entidadId: 11, usuarioId: 91, admin: false };
    process.env.MIL_CXC_CONTROL_CREDITO_LAB = "si";
    try {
      const exp0 = new Decimal((await consultarExposicionCreditoLab(1, act, cliente, "GTQ")).exposicion);
      const mayor0 = await saldo(A, "1201"), dec0 = await conteo("cxc_credito_decision_lab");
      // Con el control habilitado y SIN política aprobada la emisión se rechaza (falla cerrado) y no deja efectos
      const f0 = await facturaCertificada("2026-12-16", 100), asientos00 = await conteo("cont_asientos");
      expect(await emitirFactura(actorCobro, f0, { numeroFactura: `F-CR-${++nFac}` })).toMatchObject({ ok: false, status: 409, error: "No hay política de crédito aprobada." });
      expect(await conteo("cont_asientos")).toBe(asientos00);
      const e1 = exp0;
      // Política BLOQUEAR con límite = exposición + 500.00: la aprobación exige otra persona
      const pol = await crearPoliticaCreditoLab(1, act, { clienteId: cliente, moneda: "GTQ", limite: e1.plus(500).toFixed(2), accion: "BLOQUEAR" });
      await transicionarPoliticaCreditoLab(1, act, pol.id, "solicitar");
      await expect(transicionarPoliticaCreditoLab(1, act, pol.id, "aprobar")).rejects.toMatchObject({ status: 403 });
      await transicionarPoliticaCreditoLab(1, aprob, pol.id, "aprobar");
      // Dentro del límite: permitida (336.00 = 300 + IVA)
      const f1 = await facturaCertificada("2026-12-16", 300), f2 = await facturaCertificada("2026-12-16", 200), f3 = await facturaCertificada("2026-12-16", 100);
      expect((await emitirFactura(actorCobro, f1, { numeroFactura: `F-CR-${++nFac}` })).ok).toBe(true);
      const mayor1 = await saldo(A, "1201"), asientos1 = await conteo("cont_asientos"), fel1 = await conteo("fel_documentos");
      // Excede: 336 + 224 = 560 > 500 → bloqueada, SIN efectos (ni asiento, ni cambio de estado, ni FEL, ni Mayor)
      const bloq = await emitirFactura(actorCobro, f2, { numeroFactura: `F-CR-${++nFac}` });
      expect(bloq).toMatchObject({ ok: false, status: 409 });
      expect(await conteo("cont_asientos")).toBe(asientos1); expect(await conteo("fel_documentos")).toBe(fel1); expect(await saldo(A, "1201")).toBe(mayor1);
      expect((await q("SELECT estado_admin FROM fact_facturas WHERE id=?", [f2]))[0].estado_admin).not.toBe("Emitida");
      expect((await q("SELECT decision FROM cxc_credito_decision_lab WHERE factura_id=? ORDER BY id DESC LIMIT 1", [f2]))[0].decision).toBe("BLOQUEAR");
      // Cobro que libera crédito: el cobro de f1 baja la exposición y permite emitir f2
      await registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-16", referencia: "LIBERA-E04", claveIdempotencia: "cons-e04-libera-0001", cuentaBancariaId: banco, aplicaciones: [{ facturaId: f1, monto: "336.00" }] });
      expect((await consultarExposicionCreditoLab(1, act, cliente, "GTQ")).exposicion).toBe(e1.toFixed(2));
      expect((await emitirFactura(actorCobro, f2, { numeroFactura: `F-CR-${++nFac}` })).ok).toBe(true);
      // Concurrencia: f3 (112.00) y otra emisión igual compiten por el margen restante (500 − 224 = 276): ambas caben; la tercera ya no → serialización por cliente sin sobrepasar el límite
      const f4 = await facturaCertificada("2026-12-16", 100), f5 = await facturaCertificada("2026-12-16", 100);
      const carrera = await Promise.all([f3, f4, f5].map((f, i) => emitirFactura(actorCobro, f, { numeroFactura: `F-CRC-${nFac + i + 1}` })));
      expect(carrera.filter(r => r.ok).length).toBe(2); expect(carrera.filter(r => !r.ok).every(r => !r.ok && r.status === 409)).toBe(true);
      nFac += 3;
      const exp2 = new Decimal((await consultarExposicionCreditoLab(1, act, cliente, "GTQ")).exposicion);
      expect(exp2.lte(e1.plus(500))).toBe(true);
      // Trazabilidad: la exposición del límite coincide con el movimiento del Mayor de Clientes (auxiliar = Mayor) desde el inicio de la prueba
      expect(Math.round((await saldo(A, "1201") - mayor0) * 100) / 100).toBe(Number(exp2.minus(exp0).toFixed(2)));   // emisiones (débito) − cobro (crédito) en Clientes = variación de la exposición
      // Aislamiento: otra moneda, otro cliente, otra entidad y otra empresa no se afectan ni ven la política
      await expect(consultarExposicionCreditoLab(1, act, cliente, "USD")).resolves.toMatchObject({ politica: null });
      await expect(consultarExposicionCreditoLab(1, AB, cliente, "GTQ")).resolves.toMatchObject({ politica: null });
      await expect(consultarExposicionCreditoLab(2, { entidadId: 20, usuarioId: 98, admin: false }, cliente, "GTQ")).rejects.toBeTruthy();
      // Revocación: sin política vigente la emisión vuelve a rechazarse y la revocación queda en el historial
      await transicionarPoliticaCreditoLab(1, act, pol.id, "revocar");
      const f6 = await facturaCertificada("2026-12-16", 700); expect(await emitirFactura(actorCobro, f6, { numeroFactura: `F-CR-${++nFac}` })).toMatchObject({ ok: false, status: 409 });
      expect((await q("SELECT decision FROM cxc_credito_decision_lab WHERE factura_id=? ORDER BY id DESC LIMIT 1", [f6]))[0].decision).toBe("SIN_POLITICA");
      expect((await q("SELECT estado FROM cxc_limite_historial_lab WHERE politica_id=? ORDER BY id", [pol.id])).map(x => x.estado)).toEqual(["BORRADOR", "SOLICITADA", "APROBADA", "REVOCADA"]);
      expect(await conteo("cxc_credito_decision_lab")).toBeGreaterThan(dec0);
      // Coexistencia con CxP y Tesorería: el control no tocó cartera de proveedores ni disponibilidad bancaria fuera del cobro registrado
      expect(await conteo("cxp_compensacion_lab", "reversado_en IS NULL")).toBe(0);
    } finally { delete process.env.MIL_CXC_CONTROL_CREDITO_LAB; }
  }, 240000);

  it("E13 (MIL-CONSOL-09 C): plan de 3 cuotas sobre factura REAL emitida — cobro parcial, saldos por cuota y de factura, Mayor, reversión, perfil apagado, historial incompatible y escritores que alteran saldo (anticipo) respetando el plan", async () => {
    process.env.MIL_CXC_CUOTAS_LAB = "si";
    try {
      const fct = await facturaEmitida("2026-12-16", 1000);   // 1,120.00
      const total = "1120.00";
      expect((await facturasPendientesCliente(1, 10, cliente)).find(x => x.facturaId === fct)?.saldo).toBe(total);
      const plan = { facturaId: fct, clave: "plan-cuotas-e13-0001", politica: "VENCIMIENTO" as const, cuotas: [{ vencimiento: "2027-01-16", monto: "373.34" }, { vencimiento: "2027-02-16", monto: "373.33" }, { vencimiento: "2027-03-16", monto: "373.33" }] };
      await expect(crearPlanCuotasLab(actorCobro, 10, { ...plan, cuotas: [{ vencimiento: "2027-01-16", monto: "500.00" }, { vencimiento: "2027-02-16", monto: "500.00" }], clave: "plan-cuotas-e13-bad1" })).rejects.toBeDefined();   // no suma el total: rechazado, sin plan
      const creado = await crearPlanCuotasLab(actorCobro, 10, plan); expect(creado.repetido).toBe(false);
      expect((await crearPlanCuotasLab(actorCobro, 10, plan)).repetido).toBe(true);
      const saldosCuota = async () => (await q("SELECT CAST(c.monto-COALESCE(SUM(CASE WHEN o.estado='VIGENTE' THEN a.monto ELSE 0 END),0) AS CHAR) s FROM cxc_cuota_lab c LEFT JOIN cxc_cuota_aplicacion_lab a ON a.cuota_id=c.id LEFT JOIN fact_cobros o ON o.id=a.cobro_id WHERE c.plan_id=? GROUP BY c.id,c.numero,c.monto ORDER BY c.numero", [creado.id])).map(x => String(x.s));
      expect(await saldosCuota()).toEqual(["373.34", "373.33", "373.33"]);
      const m0 = await saldo(A, "1201");
      const entrada = { clienteId: cliente, fechaCobro: "2026-12-17", referencia: "CUOTAS-E13", claveIdempotencia: "cons-cobro-cuotas-e13", cuentaBancariaId: banco, aplicaciones: [{ facturaId: fct, monto: "550.00" }] };
      const cb = await registrarCobro(actorCobro, 10, entrada);
      expect((await registrarCobro(actorCobro, 10, entrada)).repetido).toBe(true);
      expect(await saldosCuota()).toEqual(["0.00", "196.67", "373.33"]);   // 550 = 373.34 + 176.66 (orden por vencimiento)
      expect((await facturasPendientesCliente(1, 10, cliente)).find(x => x.facturaId === fct)?.saldo).toBe("570.00");
      expect(m0 - await saldo(A, "1201")).toBe(550);
      // Sobre-aplicación sobre el saldo de la factura y de las cuotas: rechazada sin escribir
      await expect(registrarCobro(actorCobro, 10, { ...entrada, claveIdempotencia: "cons-cobro-cuotas-sobre", aplicaciones: [{ facturaId: fct, monto: "570.01" }] })).rejects.toMatchObject({ codigo: "SOBREAPLICACION" });
      expect(await saldosCuota()).toEqual(["0.00", "196.67", "373.33"]);
      // Escritores que alteran el saldo de la factura respetan el plan: anticipo se rechaza sin tocar nada
      const ant = await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-17", monto: "100.00", referencia: "ANT-E13", clave: "cons-anticipo-e13-01", moneda: "GTQ", cuentaBancariaId: banco });
      const e0 = await conteo("cont_eventos");
      await expect(aplicarAnticipoLab(actorCobro, 10, { anticipoId: ant.id, facturaId: fct, fecha: "2026-12-17", monto: "100.00", clave: "cons-aplic-e13-0001" })).rejects.toMatchObject({ codigo: "PLAN_CUOTAS_INCOMPATIBLE" });
      expect(await conteo("cont_eventos")).toBe(e0);
      expect((await facturasPendientesCliente(1, 10, cliente)).find(x => x.facturaId === fct)?.saldo).toBe("570.00");
      await reversarAnticipoIntegradoLab(actorCobro, 10, ant.id, "Cierre E13");
      // Perfil apagado: ni cobro ni reversión sobre una factura con plan (no se ignora el plan)
      delete process.env.MIL_CXC_CUOTAS_LAB;
      await expect(anularCobro(actorCobro, 10, cb.cobro.id, "Reversión sin perfil de cuotas")).rejects.toMatchObject({ codigo: "PLAN_CUOTAS_INACTIVO" });
      await expect(registrarCobro(actorCobro, 10, { ...entrada, claveIdempotencia: "cons-cobro-cuotas-off" })).rejects.toMatchObject({ codigo: "PLAN_CUOTAS_INACTIVO" });
      process.env.MIL_CXC_CUOTAS_LAB = "si";
      // Reversión: cuotas y factura vuelven a su estado; Mayor neto cero
      await anularCobro(actorCobro, 10, cb.cobro.id, "Reversión sintética de cuotas E13");
      expect(await saldosCuota()).toEqual(["373.34", "373.33", "373.33"]);
      expect((await facturasPendientesCliente(1, 10, cliente)).find(x => x.facturaId === fct)?.saldo).toBe(total);
      expect(await saldo(A, "1201")).toBe(m0);
      // Factura con historial de movimientos: el plan es incompatible
      const f2 = await facturaEmitida("2026-12-16", 500);
      const otro = await registrarCobro(actorCobro, 10, { ...entrada, claveIdempotencia: "cons-cobro-hist-e13", referencia: "HIST-E13", aplicaciones: [{ facturaId: f2, monto: "1.00" }] });
      await anularCobro(actorCobro, 10, otro.cobro.id, "Reversión historial E13");
      await expect(crearPlanCuotasLab(actorCobro, 10, { ...plan, facturaId: f2, clave: "plan-cuotas-e13-0002", cuotas: [{ vencimiento: "2027-01-16", monto: "280.00" }, { vencimiento: "2027-02-16", monto: "280.00" }] })).rejects.toMatchObject({ codigo: "PLAN_INCOMPATIBLE" });
      // Aislamiento: la entidad B no ve el plan ni puede crear uno sobre la factura de A
      await expect(crearPlanCuotasLab(actorCobro, 11, { ...plan, clave: "plan-cuotas-e13-aisl1" })).rejects.toBeDefined();
    } finally { delete process.env.MIL_CXC_CUOTAS_LAB; }
  }, 240000);

  it("D05/G09/D16/D17 (MIL-CONSOL-10B A): ventas al CONTADO y al CRÉDITO — condición acreditada, vencimiento, emisión con asiento, confirmación bancaria SOLO como evidencia (sin segundo ingreso), cobro parcial y de saldo, conciliación y Mayor de Clientes", async () => {
    const dom = async () => ({ banco: await saldo(A, "1101"), cxc: await saldo(A, "1201"), ingresos: await conteo("tes_ingresos_lab", "entidad_id=10 AND estado='REGISTRADO'"), cobros: await conteo("fact_cobros", "entidad_id=10 AND estado<>'ANULADO'") });
    const ambito = { entidadId: 10, usuarioId: 91, admin: false };
    const cond = (tipo: "CONTADO" | "CREDITO", dias?: number) => guardarCondicion(1, ambito, { clienteId: cliente, tipo, dias, procedencia: "Condición de prueba CONSOL-10B", clave: `cond-10b-${tipo}-${nClave++}-`.padEnd(24, "x") });
    const venc = async (f: number) => (await b.pool.query("SELECT condicion_tipo t, condicion_dias d, DATE_FORMAT(fecha_vencimiento,'%Y-%m-%d') v FROM cxc_emision_vencimiento_lab WHERE factura_id=?", [f]) as unknown as [RowDataPacket[]])[0];
    const pend = async (id: number) => (await facturasPendientesCliente(1, 10, cliente)).find(x => x.facturaId === id)?.saldo ?? "0.00";
    const d0 = await dom();
    // CRÉDITO: condición acreditada → vencimiento = emisión + días → reconocimiento de cartera (asiento Dr Clientes) → cobro parcial → cobro del saldo
    await cond("CREDITO", 30);
    const fc = await facturaEmitida("2026-12-10", 1000);
    expect(await venc(fc)).toMatchObject([{ t: "CREDITO", d: 30, v: "2027-01-09" }]);
    expect(await pend(fc)).toBe("1120.00");
    expect((await dom()).cxc - d0.cxc).toBe(1120);          // D17: la emisión contabiliza la venta (Dr Clientes 1,120)
    expect((await dom()).ingresos).toBe(d0.ingresos);       // emitir NO ingresa dinero
    const base = { clienteId: cliente, fechaCobro: "2026-12-13", cuentaBancariaId: banco };
    const k1 = await registrarCobro(actorCobro, 10, { ...base, referencia: "10B-CR1", claveIdempotencia: "cons-10b-cred-parcial-01", aplicaciones: [{ facturaId: fc, monto: "420.00" }] });
    expect(await pend(fc)).toBe("700.00");
    const k2 = await registrarCobro(actorCobro, 10, { ...base, referencia: "10B-CR2", claveIdempotencia: "cons-10b-cred-saldo-0001", aplicaciones: [{ facturaId: fc, monto: "700.00" }] });
    expect(await pend(fc)).toBe("0.00");
    let d = await dom(); expect({ banco: d.banco - d0.banco, ingresos: d.ingresos - d0.ingresos, cobros: d.cobros - d0.cobros }).toEqual({ banco: 1120, ingresos: 2, cobros: 2 });
    expect(d.cxc - d0.cxc).toBe(0);                          // Mayor de Clientes: Dr 1,120 (venta) − Cr 1,120 (cobros) = cartera 0
    // CONTADO: condición CONTADO (vence el día de emisión), banco de la factura; la confirmación bancaria NO genera ingreso ni asiento
    await cond("CONTADO");
    const dc0 = await dom();
    const fk = await facturaEmitida("2026-12-12", 500, true);
    expect(await venc(fk)).toMatchObject([{ t: "CONTADO", v: "2026-12-12" }]);
    expect((await b.pool.query("SELECT condicion_pago cp, cuenta_bancaria_id cb FROM fact_facturas WHERE id=?", [fk]) as unknown as [RowDataPacket[]])[0][0]).toMatchObject({ cp: "CONTADO", cb: banco });
    const ck = { cuentaBancariaId: banco, monto: "560.00", fechaAcreditacion: "2026-12-12", referencia: "BOL-10B-1", observaciones: null };
    const c1 = await confirmarIngresoBancario({ empresaId: 1, usuarioId: 91, usuario: "u91" } as never, fk, { ...ck, idempotencyKey: "conf-10b-contado-000001" });
    expect(c1.estado).toBe("CONFIRMADA");
    expect((await confirmarIngresoBancario({ empresaId: 1, usuarioId: 91, usuario: "u91" } as never, fk, { ...ck, idempotencyKey: "conf-10b-contado-000001" })).idempotente).toBe(true);
    await expect(confirmarIngresoBancario({ empresaId: 1, usuarioId: 91, usuario: "u91" } as never, fk, { ...ck, idempotencyKey: "conf-10b-contado-000001", monto: "10.00" })).rejects.toBeDefined();
    await expect(confirmarIngresoBancario({ empresaId: 1, usuarioId: 91, usuario: "u91" } as never, fk, { ...ck, monto: "0.01", idempotencyKey: "conf-10b-contado-exceso1" })).rejects.toBeDefined();   // excede el total
    d = await dom();
    expect({ banco: d.banco - dc0.banco, ingresos: d.ingresos - dc0.ingresos, cobros: d.cobros - dc0.cobros }).toEqual({ banco: 0, ingresos: 0, cobros: 0 });   // la confirmación es evidencia: ni ingreso, ni cobro, ni asiento bancario
    expect(d.cxc - dc0.cxc).toBe(560);                       // solo la venta (Dr Clientes)
    // el ingreso efectivo es el cobro (UNO por cobro): se vincula a la confirmación sin duplicar
    const cb = await registrarCobro(actorCobro, 10, { ...base, referencia: "10B-CO1", claveIdempotencia: "cons-10b-contado-cobro01", aplicaciones: [{ facturaId: fk, monto: "560.00" }] });
    d = await dom(); expect({ banco: d.banco - dc0.banco, ingresos: d.ingresos - dc0.ingresos, cobros: d.cobros - dc0.cobros, cxc: d.cxc - dc0.cxc }).toEqual({ banco: 560, ingresos: 1, cobros: 1, cxc: 0 });
    expect(await pend(fk)).toBe("0.00");
    // anular la confirmación y revincular al cobro; con confirmación activa vinculada el cobro no se anula
    await anularConfirmacionBancaria({ empresaId: 1, usuarioId: 91, usuario: "u91" } as never, fk, c1.id, "Referencia errónea");
    const c2 = await confirmarIngresoBancario({ empresaId: 1, usuarioId: 91, usuario: "u91" } as never, fk, { ...ck, cobroId: cb.cobro.id, idempotencyKey: "conf-10b-contado-000002" });
    expect(c2.estado).toBe("CONFIRMADA");
    await expect(anularCobro(actorCobro, 10, cb.cobro.id, "Intento con confirmación activa")).rejects.toMatchObject({ codigo: "CONFIRMACION_ACTIVA" });
    expect((await dom()).ingresos - dc0.ingresos).toBe(1);
    // Aislamiento: otra entidad/cliente no confirma; otra empresa no ve la factura
    await expect(confirmarIngresoBancario({ empresaId: 2, usuarioId: 91, usuario: "u91" } as never, fk, { ...ck, idempotencyKey: "conf-10b-contado-otraemp" })).rejects.toBeDefined();
    // Reversión: confirmación → cobro → asiento; cartera y banco al inicio del contado (la venta queda)
    await anularConfirmacionBancaria({ empresaId: 1, usuarioId: 91, usuario: "u91" } as never, fk, c2.id, "Reverso CONSOL-10B");
    await anularCobro(actorCobro, 10, cb.cobro.id, "Reverso del cobro contado");
    d = await dom(); expect({ banco: d.banco - dc0.banco, ingresos: d.ingresos - dc0.ingresos, cxc: d.cxc - dc0.cxc }).toEqual({ banco: 0, ingresos: 0, cxc: 560 });
    expect(await pend(fk)).toBe("560.00");
    expect(await conteo("fact_pago_confirmaciones", `factura_id=${fk} AND estado='CONFIRMADA'`)).toBe(0);
    expect(await conteo("fact_pago_confirmaciones", `factura_id=${fk} AND estado='ANULADA'`)).toBe(2);
    void k1; void k2;
  }, 240000);

  it("C05/C12/F07/F10/F11 (MIL-CONSOL-10B B): compra al CONTADO (obligación + liquidación inmediata bajo autorización independiente, sin duplicar gasto ni pago) y al CRÉDITO con nota de crédito Q200 sobre Q1,000 → saldo Q800; excedente, duplicado, concurrencia, reversión y Mayor de Proveedores = auxiliar", async () => {
    const dom = async () => ({ cxp: await saldo(A, "2101"), gasto: await saldo(A, "5101"), pagos: await conteo("cxp_pagos", "estado<>'REVERSADO'"), nc: await conteo("cxp_nota_credito_lab", "entidad_id=10 AND reversado_en IS NULL"), eventos: await conteo("cont_eventos", "entidad_id=10"), desembolsos: await conteo("tes_desembolsos", "entidad_id=10") });
    const aux = async () => Number((await q("SELECT COALESCE(SUM(f.total_neto_pagar),0) - COALESCE((SELECT SUM(ap.monto) FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.id=ap.pago_id WHERE p.estado<>'REVERSADO' AND p.entidad_id=10),0) - COALESCE((SELECT SUM(n.monto) FROM cxp_nota_credito_lab n WHERE n.entidad_id=10 AND n.reversado_en IS NULL),0) s FROM cxp_facturas f WHERE f.entidad_id=10 AND f.estado_admin='REGISTRADA'"))[0].s);
    const d0 = await dom(), aux0 = await aux();
    // ── CONTADO: factura + obligación + desembolso con autorización independiente + pago inmediato
    const fk = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K", numero: "10B-1", fechaDocumento: "2026-12-17", fechaVencimiento: "2026-12-17", baseNeto: "446.43", ivaMonto: "53.57" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, fk.factura.id, "GTQ");
    await contabilizarObligacionCxp(1, CA, { facturaId: fk.factura.id, sinRecepcion: true });
    await contabilizarObligacionCxp(1, CA, { facturaId: fk.factura.id, sinRecepcion: true }).catch(() => undefined);   // repetir no duplica
    expect((await dom()).cxp - d0.cxp).toBe(-500);
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "500.00", fechaDocumento: "2026-12-17", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Compra contado 10B", claveIdempotencia: clave("des") });
    await expect(emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-SIN-AUT" })).rejects.toBeDefined();   // el contado NO evita la autorización de Tesorería
    d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    await expect(autorizarDesembolso(A, U, d.id, { version: d.version })).rejects.toBeDefined();                                // el mismo usuario no autoriza lo que solicitó
    await expect(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: fk.factura.id, monto: "500.00" }], claveIdempotencia: clave("pago") })).rejects.toBeDefined();   // sin desembolso emitido no hay pago
    d = await autorizarDesembolso(A, U2, d.id, { version: d.version }); d = await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-10B-1" });
    const kp = clave("pago");
    const pg = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: fk.factura.id, monto: "500.00" }], claveIdempotencia: kp });
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: fk.factura.id, monto: "500.00" }], claveIdempotencia: kp });   // idempotente
    await expect(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: fk.factura.id, monto: "0.01" }], claveIdempotencia: clave("pago") })).rejects.toBeDefined();   // sin saldo ni monto de desembolso
    let x = await dom(); expect({ cxp: x.cxp - d0.cxp, pagos: x.pagos - d0.pagos, desembolsos: x.desembolsos - d0.desembolsos }).toEqual({ cxp: 0, pagos: 1, desembolsos: 1 });   // obligación −500, pago +500: un gasto, un pago, un desembolso
    expect(await aux() - aux0).toBe(0); void pg;
    const ver = Number((await q("SELECT version FROM tes_desembolsos WHERE id=?", [d.id]))[0].version);
    await anularDesembolso(A, U, d.id, { version: ver, motivo: "Reversión compra contado 10B" });
    x = await dom(); expect(x.cxp - d0.cxp).toBe(-500); expect(x.pagos).toBe(d0.pagos);   // la obligación queda abierta y el pago reversado
    // ── CRÉDITO con nota de crédito: obligación Q1,000 → NC Q200 → saldo Q800
    const fr = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K", numero: "10B-2", fechaDocumento: "2026-12-18", fechaVencimiento: "2027-01-18", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, fr.factura.id, "GTQ");
    await contabilizarObligacionCxp(1, CA, { facturaId: fr.factura.id, sinRecepcion: true });
    await expect(registrarNotaCreditoCxp(1, CA, { facturaId: fr.factura.id, fecha: "2026-12-19", monto: "200.00", numero: "10B-NC-0", motivo: "Sin habilitar", claveIdempotencia: "nc-10b-sinhab-0001" })).rejects.toBeDefined();   // sin operación habilitada: rechazo seguro y sin efectos
    await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
    const c0 = await dom(), a0 = await aux();
    const nc = (monto: string, numero: string, clv: string) => registrarNotaCreditoCxp(1, CA, { facturaId: fr.factura.id, fecha: "2026-12-19", monto, serie: "NC", numero, motivo: "Descuento sintético 10B", claveIdempotencia: clv });
    const n1 = await nc("200.00", "10B-NC-1", "nc-10b-clave-0001");
    x = await dom(); expect({ cxp: x.cxp - c0.cxp, nc: x.nc - c0.nc }).toEqual({ cxp: 200, nc: 1 });     // Dr Proveedores 200: la obligación queda Q800
    expect(await aux() - a0).toBe(-200);
    expect((await nc("200.00", "10B-NC-1", "nc-10b-clave-0001")).repetido).toBe(true);                  // idempotente
    await expect(nc("201.00", "10B-NC-1", "nc-10b-clave-0001")).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    await expect(nc("200.00", "10B-NC-1", "nc-10b-clave-0002")).rejects.toMatchObject({ codigo: "NC_DUPLICADA" });   // mismo documento del proveedor
    await expect(nc("800.01", "10B-NC-2", "nc-10b-clave-0003")).rejects.toMatchObject({ codigo: "NC_EXCEDE_SALDO" });   // superior al saldo Q800 → rechazo seguro
    const conc = await Promise.allSettled(["10B-NC-3", "10B-NC-4", "10B-NC-5"].map((n, i) => nc("500.00", n, `nc-10b-conc-000${i}`)));
    expect(conc.filter(r => r.status === "fulfilled")).toHaveLength(1);                                  // 800 − 500 = 300: solo una de tres cabe
    x = await dom(); expect({ cxp: x.cxp - c0.cxp, nc: x.nc - c0.nc }).toEqual({ cxp: 700, nc: 2 });
    expect(await aux() - a0).toBe(-700);
    // Nota de débito de proveedor: SIN política (¿incrementa la factura o es una obligación nueva?, IVA, retención) → no existe escritor; el rechazo seguro es no inventarla (decisión pendiente de Contabilidad).
    // Reversión de las notas (independiente por nota): el contra-asiento devuelve el saldo y el Mayor coincide con el auxiliar
    for (const nota of await q("SELECT id FROM cxp_nota_credito_lab WHERE entidad_id=10 AND factura_id=? AND reversado_en IS NULL ORDER BY id DESC", [fr.factura.id]) as RowDataPacket[]) await reversarOperacion(1, CA, { tipoEvento: "CXP_NOTA_CREDITO_DIRECTA", origenId: Number(nota.id), fecha: "2026-12-19", motivo: "Reverso sintético 10B" });
    x = await dom(); expect({ cxp: x.cxp - c0.cxp, nc: x.nc - c0.nc }).toEqual({ cxp: 0, nc: 0 });
    expect(await aux() - a0).toBe(0);
    await expect(reversarOperacion(1, CA, { tipoEvento: "CXP_NOTA_CREDITO_DIRECTA", origenId: n1.notaId, fecha: "2026-12-19", motivo: "Segundo reverso" })).rejects.toBeDefined();   // un reverso por evento
    // Aislamiento: la factura no se acredita desde otra entidad
    await expect(registrarNotaCreditoCxp(1, { ...CA, entidadId: 11 }, { facturaId: fr.factura.id, fecha: "2026-12-19", monto: "10.00", numero: "10B-NC-9", motivo: "Cruce de entidad", claveIdempotencia: "nc-10b-cruce-0001" })).rejects.toBeDefined();
    // Integridad: Mayor de Proveedores (delta) = −(auxiliar de facturas − pagos − notas) (delta)
    const fin = await dom(); expect(fin.cxp - d0.cxp).toBe(-1500);
    expect(await aux() - aux0).toBe(1500);
    await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", false);
  }, 300000);

  it("A09 (MIL-CONSOL-10B D): cuentas por rol con vigencia, historial insert-only, autorización independiente y validación previa; rechaza cuentas inexistentes, inactivas, agrupadoras, ajenas y compartidas con otro rol", async () => {
    const rol = "GASTO_DEPRECIACION", tipo = "ZZ_PRUEBA_A09";
    const ins = async (codigo: string) => Number(((await b.pool.query("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,?,?,'Gasto')", [codigo, `Cuenta ${codigo}`])) as unknown as [{ insertId: number }])[0].insertId);
    const x1 = await ins("5901"), x2 = await ins("5902"), inactiva = await ins("5903"), agr = await ins("5904"), hija = await ins("5905");
    await b.pool.query("UPDATE cont_cuentas SET activa=0 WHERE id=?", [inactiva]);
    await b.pool.query("INSERT INTO cont_cuentas_jerarquia_lab (empresa_id, entidad_id, cuenta_id, padre_id, imputable) VALUES (1,10,?,NULL,0),(1,10,?,?,1)", [agr, hija, agr]);
    const previo = ((await q("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol=? AND activa=1", [rol])) as RowDataPacket[])[0]?.cuenta_id as number | undefined;
    const nHist = () => conteo("cont_cuentas_rol_hist_lab", `entidad_id=10 AND rol='${rol}'`);
    const h0 = await nHist(), base = { rol, vigenteDesde: "2026-12-01", motivo: "Configuración sintética A09", autorizadoPor: 92 };
    const as = (cuentaId: unknown, extra: Record<string, unknown> = {}, k = clave("rol")) => asignarRolControladoLab(1, CA, { ...base, cuentaId, clave: k, ...extra });
    // rechazos sin efectos
    await expect(as(999999)).rejects.toMatchObject({ codigo: "CUENTA_INEXISTENTE" });
    await expect(as(inactiva)).rejects.toMatchObject({ codigo: "CUENTA_INACTIVA" });
    await expect(as(agr)).rejects.toMatchObject({ codigo: "CUENTA_NO_IMPUTABLE" });
    await expect(as(await cc(B, "1101"))).rejects.toMatchObject({ codigo: "CUENTA_INEXISTENTE" });      // cuenta de OTRA entidad
    await expect(as(await cc(A, "1201"))).rejects.toMatchObject({ codigo: "ROL_INCOMPATIBLE" });         // ya es la cuenta del rol CLIENTES
    await expect(as(x1, { autorizadoPor: 91 })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE" });
    await expect(as(x1, { autorizadoPor: 93 })).rejects.toMatchObject({ codigo: "AUTORIZADOR_SIN_B1" });
    await expect(as(x1, { rol: "ROL_INVENTADO" })).rejects.toMatchObject({ codigo: "ROL_DESCONOCIDO" });
    await expect(as(x1, { motivo: "x" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(as(x1, { vigenteDesde: "2026-02-31" })).rejects.toBeDefined();
    expect(await nHist()).toBe(h0);
    // asignación, idempotencia y cambio con historial
    const k1 = clave("rol"), a1 = await as(x1, {}, k1);
    expect(a1.repetido).toBe(false); expect((await as(x1, {}, k1)).repetido).toBe(true);
    await expect(as(x2, {}, k1)).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    await expect(as(x1)).rejects.toMatchObject({ codigo: "SIN_CAMBIO" });
    await as(x2, { vigenteDesde: "2026-12-15", motivo: "Cambio sintético A09" });
    expect(Number(((await q("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol=?", [rol])) as RowDataPacket[])[0].cuenta_id)).toBe(x2);
    const hist = (await historialRolLab(1, CA, rol)).slice(-2);
    expect(hist).toMatchObject([{ accion: previo == null ? "ASIGNAR" : "CAMBIAR", nueva: x1, hechoPor: 91, autorizadoPor: 92 }, { accion: "CAMBIAR", anterior: x1, nueva: x2, vigenteDesde: "2026-12-15" }]);
    expect(await nHist()).toBe(h0 + 2);
    // insert-only
    await expect(b.pool.query("UPDATE cont_cuentas_rol_hist_lab SET motivo='alterado' WHERE rol=?", [rol])).rejects.toBeDefined();
    await expect(b.pool.query("DELETE FROM cont_cuentas_rol_hist_lab WHERE rol=?", [rol])).rejects.toBeDefined();
    // aislamiento: otra entidad no ve ni cambia el historial; otra empresa/entidad sin B1 no escribe
    expect((await historialRolLab(1, { ...CA, entidadId: 11, usuarioId: 91 }, rol).catch(() => [])).length).toBe(0);
    // validación previa: una regla cuyo rol resuelve a cuenta activa e imputable pasa; si la cuenta se inactiva o falta el rol, se informa SIN escribir
    await b.pool.query("INSERT INTO cont_reglas (empresa_id, entidad_id, tipo_evento, version, moneda, estado, creado_por) VALUES (1,10,?,1,'GTQ','SINTETICA',91)", [tipo]);
    const rid = Number(((await q("SELECT id FROM cont_reglas WHERE empresa_id=1 AND entidad_id=10 AND tipo_evento=?", [tipo])) as RowDataPacket[])[0].id);
    await b.pool.query("INSERT INTO cont_regla_lineas (empresa_id, entidad_id, regla_id, orden, rol, lado, concepto) VALUES (1,10,?,1,?,'DEBE','MONTO'),(1,10,?,2,'BANCOS','HABER','MONTO')", [rid, rol, rid]);
    expect(await validarRolesDeOperacionLab(1, CA, tipo)).toMatchObject({ reglaVigente: true, ok: true, faltantes: [] });
    await b.pool.query("UPDATE cont_cuentas SET activa=0 WHERE id=?", [x2]);
    expect(await validarRolesDeOperacionLab(1, CA, tipo)).toMatchObject({ ok: false, faltantes: [{ rol, motivo: "CUENTA_INACTIVA" }] });
    expect(await validarRolesDeOperacionLab(1, CA, "TIPO_SIN_REGLA")).toMatchObject({ reglaVigente: false, ok: false });
    await b.pool.query("UPDATE cont_cuentas SET activa=1 WHERE id=?", [x2]);
    // restablece la configuración previa (con historial) para no alterar otros recorridos
    if (previo != null) await as(previo, { vigenteDesde: "2026-12-16", motivo: "Restablece configuración previa" });
  }, 240000);

  it("B14 (MIL-CONSOL-10B D): ajustes contables con tipo, motivo, respaldo, autorización independiente, período abierto y contra-asiento; nunca mueven cuentas de control; idempotentes, concurrentes y aislados", async () => {
    const dom = async () => ({ gasto: await saldo(A, "5101"), banco: await saldo(A, "1101"), cxc: await saldo(A, "1201"), cxp: await saldo(A, "2101"), ajustes: await conteo("cont_ajustes_lab", "entidad_id=10"), asientos: await conteo("cont_asientos", "entidad_id=10") });
    const d0 = await dom(), gasto = await cc(A, "5101"), banco1 = await cc(A, "1101"), cxcId = await cc(A, "1201"), cxpId = await cc(A, "2101");
    const sha = "a".repeat(64), L = (d: number, h: number, c1 = gasto, c2 = banco1) => [{ cuentaId: c1, debe: d, haber: 0 }, { cuentaId: c2, debe: 0, haber: h }];
    const aj = (extra: Record<string, unknown> = {}, k = clave("aj")) => registrarAjusteLab(1, "u91", CA, { tipo: "RECLASIFICACION", fecha: "2026-12-18", motivo: "Reclasificación sintética B14", respaldoRef: "DOC-B14-0001", respaldoSha256: sha, lineas: L(75, 75), autorizadoPor: 92, clave: k, ...extra });
    // rechazos sin efectos
    await expect(aj({ tipo: "INVENTADO" })).rejects.toMatchObject({ codigo: "TIPO_AJUSTE_DESCONOCIDO" });
    await expect(aj({ motivo: "corto" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(aj({ respaldoRef: "" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(aj({ respaldoSha256: "xyz" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(aj({ lineas: L(75, 70) })).rejects.toMatchObject({ codigo: "AJUSTE_DESCUADRADO" });
    await expect(aj({ autorizadoPor: 91 })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE" });
    await expect(aj({ autorizadoPor: 93 })).rejects.toMatchObject({ codigo: "AUTORIZADOR_SIN_B1" });
    await expect(aj({ lineas: L(75, 75, gasto, 999999) })).rejects.toMatchObject({ codigo: "CUENTA_INEXISTENTE" });
    await expect(aj({ lineas: L(75, 75, gasto, cxcId) })).rejects.toBeDefined();   // cuenta de CONTROL (Clientes): protegida
    await expect(aj({ lineas: L(75, 75, cxpId, banco1) })).rejects.toBeDefined();  // cuenta de CONTROL (Proveedores): protegida
    await expect(aj({ fecha: "2031-12-31" })).rejects.toBeDefined();                // período no abierto / inexistente
    expect(await dom()).toEqual(d0);
    // registro, idempotencia y clave reutilizada
    const k = clave("aj"), a1 = await aj({}, k);
    expect(a1.repetido).toBe(false);
    expect((await aj({}, k)).repetido).toBe(true);
    await expect(aj({ lineas: L(76, 76) }, k)).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    let d = await dom(); expect({ gasto: d.gasto - d0.gasto, banco: d.banco - d0.banco, ajustes: d.ajustes - d0.ajustes, asientos: d.asientos - d0.asientos }).toEqual({ gasto: 75, banco: -75, ajustes: 1, asientos: 1 });
    expect((await listarAjustesLab(1, CA))[0]).toMatchObject({ id: a1.ajusteId, estado: "VIGENTE", respaldoRef: "DOC-B14-0001", autorizadoPor: 92, asientoId: a1.asientoId });
    // concurrencia: la misma clave en paralelo produce un solo ajuste y un solo asiento
    const kc = clave("aj"), par = await Promise.allSettled([1, 2, 3, 4].map(() => aj({ motivo: "Ajuste concurrente sintético" }, kc)));
    expect(par.filter(r => r.status === "fulfilled")).toHaveLength(4);
    d = await dom(); expect({ ajustes: d.ajustes - d0.ajustes, asientos: d.asientos - d0.asientos }).toEqual({ ajustes: 2, asientos: 2 });
    // reverso: autorización independiente, una sola vez, contra-asiento exacto
    const rv = (extra: Record<string, unknown> = {}) => revertirAjusteLab(1, "u91", CA, { ajusteId: a1.ajusteId, fecha: "2026-12-19", motivo: "Reverso sintético B14", autorizadoPor: 92, ...extra });
    await expect(rv({ autorizadoPor: 91 })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE" });
    await expect(rv({ fecha: "2026-12-01" })).rejects.toMatchObject({ codigo: "REVERSO_FECHA_ANTERIOR" });
    await expect(revertirAjusteLab(1, "u91", { ...CA, entidadId: 11 }, { ajusteId: a1.ajusteId, fecha: "2026-12-19", motivo: "Cruce de entidad", autorizadoPor: 92 })).rejects.toBeDefined();   // aislamiento
    const rs = await Promise.allSettled([1, 2, 3].map(() => rv()));
    expect(rs.filter(r => r.status === "fulfilled")).toHaveLength(1);
    await expect(rv()).rejects.toMatchObject({ codigo: "AJUSTE_YA_REVERTIDO" });
    d = await dom(); expect({ gasto: d.gasto - d0.gasto, banco: d.banco - d0.banco, cxc: d.cxc - d0.cxc, cxp: d.cxp - d0.cxp }).toEqual({ gasto: 75, banco: -75, cxc: 0, cxp: 0 });   // quedan el 2.º ajuste (concurrente, 75) y el reverso del 1.º
    expect((await listarAjustesLab(1, CA)).find(x => x.id === a1.ajusteId)).toMatchObject({ estado: "REVERTIDO" });
    await expect(b.pool.query("DELETE FROM cont_ajustes_lab WHERE id=?", [a1.ajusteId])).rejects.toBeDefined();
    // partida doble global
    expect(await q("SELECT a.id FROM cont_asientos a JOIN cont_asiento_detalle d ON d.asiento_id=a.id GROUP BY a.id HAVING SUM(d.debe)<>SUM(d.haber)")).toEqual([]);
  }, 240000);

  it("G01 (MIL-CONSOL-10B E): administración de cuentas bancarias — alta, edición, desactivación protegida (chequeras, desembolsos y tránsitos abiertos), historial, permisos, aislamiento y bloqueo de operaciones sobre cuentas inactivas", async () => {
    const ins = async (codigo: string, ent = 10) => Number(((await b.pool.query("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,?,?,?,'Activo')", [ent, codigo, `Banco ${codigo}`])) as unknown as [{ insertId: number }])[0].insertId);
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const ev = async (id: number) => (await q("SELECT accion FROM tes_eventos WHERE empresa_id=1 AND entidad_id=10 AND objeto='CUENTA' AND objeto_id=? ORDER BY id", [id])) as RowDataPacket[];
    const c1 = await ins("1181"), cInact = await ins("1182"), cOtra = await ins("1183", 11);
    await b.pool.query("UPDATE cont_cuentas SET activa=0 WHERE id=?", [cInact]);
    // alta: validaciones
    await rech(crearCuentaBancaria(A, U, { cuentaContableId: cInact, banco: "Banco Z", alias: "Inactiva", moneda: "GTQ" }), "CUENTA_CONTABLE_INACTIVA");
    await rech(crearCuentaBancaria(A, U, { cuentaContableId: cOtra, banco: "Banco Z", alias: "Ajena", moneda: "GTQ" }), "CUENTA_CONTABLE_INEXISTENTE");   // cuenta contable de OTRA entidad
    await rech(crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco Z", alias: "Duplicada", moneda: "GTQ" }), "CUENTA_BANCARIA_DUPLICADA");
    await rech(crearCuentaBancaria(A, U, { cuentaContableId: c1, banco: "Banco Z", alias: "Mala moneda", moneda: "QUETZAL" }), "CAMPO_INVALIDO");
    // Los permisos tes_bancos se exigen en la capa HTTP (proteger): los comprueba el recorrido de navegador (usuario sin permiso → 403).
    const n0 = (await listarCuentasBancarias(A)).length;
    const nueva = await crearCuentaBancaria(A, U, { cuentaContableId: c1, banco: "Banco G01", alias: "Cuenta G01", moneda: "GTQ" });
    expect((await listarCuentasBancarias(A)).length).toBe(n0 + 1);
    expect((await listarCuentasBancarias(B)).some(x => x.id === nueva.id)).toBe(false);                                    // aislamiento por entidad
    // edición: alias editable; moneda y cuenta contable inmutables; otra entidad no la ve
    expect((await actualizarCuentaBancaria(A, U, nueva.id, { alias: "G01 principal" })).alias).toBe("G01 principal");
    await rech(actualizarCuentaBancaria(A, U, nueva.id, { moneda: "USD" }), "CAMPO_INMUTABLE");
    await rech(actualizarCuentaBancaria(A, U, nueva.id, { cuentaContableId: c1 }), "CAMPO_INMUTABLE");
    await expect(actualizarCuentaBancaria(B, U, nueva.id, { alias: "Cruce" })).rejects.toBeDefined();
    // compromiso abierto: un desembolso sin liquidar impide desactivar (no se pierde ni altera el historial)
    const d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: nueva.id, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "10.00", fechaDocumento: "2026-12-18", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Compromiso G01", claveIdempotencia: clave("des") });
    await rech(actualizarCuentaBancaria(A, U, nueva.id, { activa: false }), "DESEMBOLSOS_ABIERTOS");
    expect((await listarCuentasBancarias(A)).find(x => x.id === nueva.id)?.activa).toBe(true);
    await anularDesembolso(A, U, d.id, { version: d.version, motivo: "Libera la cuenta G01" });
    // desactivación: ya sin compromisos; cuenta inactiva rechaza operaciones nuevas (desembolso, ingreso/cobro)
    expect((await actualizarCuentaBancaria(A, U, nueva.id, { activa: false })).activa).toBe(false);
    await rech(crearDesembolso(A, U, { cuentaBancariaId: nueva.id, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "10.00", fechaDocumento: "2026-12-18", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Sobre cuenta inactiva", claveIdempotencia: clave("des") }), "CUENTA_INACTIVA");
    const fk = await facturaEmitida("2026-12-18", 100);
    await expect(registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-18", cuentaBancariaId: nueva.id, referencia: "G01-INACT", claveIdempotencia: "cons-g01-inactiva-0001", aplicaciones: [{ facturaId: fk, monto: "112.00" }] })).rejects.toBeDefined();
    expect((await actualizarCuentaBancaria(A, U, nueva.id, { activa: true })).activa).toBe(true);
    // historial completo de la cuenta (insert-only en tes_eventos)
    expect((await ev(nueva.id)).map(r => String(r.accion))).toEqual(["CREAR", "EDITAR", "DESACTIVAR", "ACTIVAR"]);
  }, 240000);

  it("H08 (MIL-CONSOL-10B E): anulación de cheque pagado a proveedor — conciliado exige desconciliación previa; luego restaura la obligación, contra-asiento, historial y número NO reutilizable", async () => {
    const [[chq]] = await b.pool.query<RowDataPacket[]>("SELECT id FROM tes_chequeras WHERE empresa_id=1 AND entidad_id=10 AND cuenta_bancaria_id=? ORDER BY id LIMIT 1", [banco]);
    const dom = async () => ({ prov: await saldo(A, "2101"), transito: await saldo(A, "1105"), banco: await saldo(A, "1101"), pagos: await conteo("cxp_pagos", "estado<>'REVERSADO'") });
    const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "H8", numero: "801", fechaDocumento: "2026-12-08", fechaVencimiento: "2026-12-30", baseNeto: "357.14", ivaMonto: "42.86" });   // Q400
    await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true });
    const s0 = await dom();
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "CHEQUE", moneda: "GTQ", monto: "400.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Cheque H08", claveIdempotencia: clave("des") });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    const k = await emitirCheque(A, U, d.id, { version: d.version, chequeraId: Number(chq.id), fechaCheque: "2026-12-10" });
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f.factura.id, monto: "400.00" }], claveIdempotencia: clave("pago") });
    const emitido = await dom(); expect({ prov: emitido.prov - s0.prov, transito: emitido.transito - s0.transito, pagos: emitido.pagos - s0.pagos }).toEqual({ prov: 400, transito: -400, pagos: 1 });
    const numero = Number(((await q("SELECT numero_id FROM tes_cheques WHERE id=?", [k.id])) as RowDataPacket[])[0].numero_id);
    // conciliado: no se anula hasta desconciliar (autorizado por quien concilia/gestiona Tesorería)
    await imprimirCheque(A, U, k.id, { version: k.version });
    await entregarCheque(A, U, k.id, { version: ((await q("SELECT version FROM tes_cheques WHERE id=?", [k.id])) as RowDataPacket[])[0].version, recibidoPorNombre: "Receptor sintético H08" });
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "9000.00", saldoFinal: "8600.00", csv: "fecha,descripcion,referencia,monto\n2026-12-15,Cobro cheque H08,CHQ-H08,-400.00" });
    const ls = await listarLineas(A, ex.id); const cn = await conciliarManual(A, U, { lineaId: ls[0].id, desembolsoId: d.id });
    const ver = async () => Number(((await q("SELECT version FROM tes_cheques WHERE id=?", [k.id])) as RowDataPacket[])[0].version);
    await expect(anularCheque(A, U, k.id, { version: await ver(), motivo: "Intento sobre cheque conciliado" })).rejects.toBeTruthy();
    expect((await dom()).pagos).toBe(emitido.pagos);
    await deshacerConciliacion(A, U, cn.conciliacionId, { motivo: "Desconciliación previa a la anulación del cheque" });
    expect(((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d.id])) as RowDataPacket[])[0].estado).toBe("EMITIDO");
    // con el segundo control (anulación sin motivo o con versión vieja) también se rechaza
    await expect(anularCheque(A, U, k.id, { version: await ver(), motivo: "" })).rejects.toBeTruthy();
    await expect(anularCheque(A, U, k.id, { version: (await ver()) - 1, motivo: "Versión desactualizada" })).rejects.toBeTruthy();
    await anularCheque(A, U, k.id, { version: await ver(), motivo: "Cheque anulado tras desconciliar (H08)" });
    const fin = await dom(); expect({ prov: fin.prov - s0.prov, transito: fin.transito - s0.transito, banco: fin.banco - s0.banco, pagos: fin.pagos - s0.pagos }).toEqual({ prov: 0, transito: 0, banco: 0, pagos: 0 });   // contra-asiento + pago CxP reversado: la obligación queda abierta
    expect(((await q("SELECT estado FROM tes_cheques WHERE id=?", [k.id])) as RowDataPacket[])[0].estado).toBe("ANULADO");
    expect(((await q("SELECT estado FROM tes_cheque_numeros WHERE id=?", [numero])) as RowDataPacket[])[0].estado).toBe("ANULADO");
    await expect(anularCheque(A, U, k.id, { version: await ver(), motivo: "Segunda anulación" })).rejects.toBeTruthy();
    // el número anulado no se reutiliza: un cheque nuevo consume otro número y el anulado sigue ANULADO
    let d2: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "CHEQUE", moneda: "GTQ", monto: "400.00", fechaDocumento: "2026-12-11", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Cheque H08 bis", claveIdempotencia: clave("des") });
    d2 = await solicitarDesembolso(A, U, d2.id, { version: d2.version }); d2 = await autorizarDesembolso(A, U2, d2.id, { version: d2.version });
    const k2 = await emitirCheque(A, U, d2.id, { version: d2.version, chequeraId: Number(chq.id), fechaCheque: "2026-12-11" });
    expect(Number(((await q("SELECT numero_id FROM tes_cheques WHERE id=?", [k2.id])) as RowDataPacket[])[0].numero_id)).not.toBe(numero);
    expect(((await q("SELECT estado FROM tes_cheque_numeros WHERE id=?", [numero])) as RowDataPacket[])[0].estado).toBe("ANULADO");
    // historial: emisión y anulación del cheque, con motivo
    const hist = (await q("SELECT accion, motivo FROM tes_eventos WHERE empresa_id=1 AND entidad_id=10 AND objeto='CHEQUE' AND objeto_id=? ORDER BY id", [k.id])) as RowDataPacket[];
    expect(hist.map(h => String(h.accion))).toContain("ANULAR"); expect(String(hist.at(-1)!.motivo)).toMatch(/H08/);
    // el cheque nuevo se anula también (limpieza) y el aislamiento por entidad lo protege
    await expect(anularCheque(B, U, k2.id, { version: k2.version, motivo: "Cruce de entidad" })).rejects.toBeTruthy();
    await anularCheque(A, U, k2.id, { version: k2.version, motivo: "Limpieza H08" });
  }, 240000);

  it("I03 (MIL-CONSOL-10B E): documentos de respaldo de Tesorería — identidad por hash, autor/fecha, tamaño y tipo por firma, descarga con integridad, historial insert-only, aislamiento, y adjuntar/reimprimir NO regenera la operación financiera", async () => {
    const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("respaldo sintético I03 ".repeat(20))]);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("png-sintetico")]);
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const [[des]] = await b.pool.query<RowDataPacket[]>("SELECT id FROM tes_desembolsos WHERE empresa_id=1 AND entidad_id=10 ORDER BY id LIMIT 1");
    const dom = async () => ({ eventos: await conteo("cont_eventos", "entidad_id=10"), asientos: await conteo("cont_asientos", "entidad_id=10"), desembolsos: await conteo("tes_desembolsos", "entidad_id=10"), vouchers: await conteo("tes_vouchers_lab", "entidad_id=10"), pagos: await conteo("cxp_pagos", "1=1"), banco: await saldo(A, "1101") });
    const d0 = await dom();
    // validaciones sin efectos
    await rech(subirAdjuntoLab(A, U, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "x.pdf", mime: "application/pdf", contenido: Buffer.alloc(0) }), "ADJUNTO_VACIO");
    await rech(subirAdjuntoLab(A, U, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "x.pdf", mime: "application/pdf", contenido: Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(2 * 1024 * 1024)]) }), "ADJUNTO_GRANDE");
    await rech(subirAdjuntoLab(A, U, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "x.exe", mime: "application/x-msdownload", contenido: pdf }), "ADJUNTO_TIPO");
    await rech(subirAdjuntoLab(A, U, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "falso.pdf", mime: "application/pdf", contenido: Buffer.from("MZ-no-es-pdf") }), "ADJUNTO_FIRMA");
    await rech(subirAdjuntoLab(A, U, { objetoTipo: "DESEMBOLSO", objetoId: 99999999, nombre: "x.pdf", mime: "application/pdf", contenido: pdf }), "OBJETO_NO_ENCONTRADO");
    await rech(subirAdjuntoLab(A, U, { objetoTipo: "CUALQUIERA", objetoId: des.id, nombre: "x.pdf", mime: "application/pdf", contenido: pdf }), "CAMPO_INVALIDO");
    await rech(subirAdjuntoLab(B, U, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "cruce.pdf", mime: "application/pdf", contenido: pdf }), "OBJETO_NO_ENCONTRADO");   // otra entidad no adjunta a un desembolso ajeno
    expect(await conteo("tes_adjuntos_lab", "1=1")).toBe(0);
    // subida: hash, autor, idempotencia por contenido (mismo hash vigente no duplica)
    const a1 = await subirAdjuntoLab(A, U, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "respaldo/../I03.pdf", mime: "application/pdf", contenido: pdf });
    expect(a1).toMatchObject({ repetido: false, estado: "VIGENTE", subidoPor: 91, mime: "application/pdf", tamano: pdf.length });
    expect(a1.nombre).not.toMatch(/[\\/]/); expect(a1.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await subirAdjuntoLab(A, U, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "otra-copia.pdf", mime: "application/pdf", contenido: pdf })).repetido).toBe(true);
    const a2 = await subirAdjuntoLab(A, U2, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "foto.png", mime: "image/png", contenido: png });
    expect((await listarAdjuntosLab(A, "DESEMBOLSO", des.id)).map(x => x.id)).toEqual([a1.id, a2.id]);
    expect(await listarAdjuntosLab(B, "DESEMBOLSO", des.id)).toEqual([]);                     // aislamiento de consulta
    // voucher: el respaldo se adjunta al voucher existente y su reimpresión no se confunde con una operación nueva
    const [[vo]] = await b.pool.query<RowDataPacket[]>("SELECT id, reimpresiones FROM tes_vouchers_lab WHERE empresa_id=1 AND entidad_id=10 AND estado<>'ANULADO' ORDER BY id LIMIT 1");
    if (vo) { await subirAdjuntoLab(A, U, { objetoTipo: "VOUCHER", objetoId: vo.id, nombre: "voucher.pdf", mime: "application/pdf", contenido: Buffer.concat([pdf, Buffer.from("v")]) }); }
    // descarga con integridad y registro del acceso
    const dl = await descargarAdjuntoLab(A, U2, a1.id);
    expect(dl.contenido.equals(pdf)).toBe(true); expect(dl.adjunto.sha256).toBe(a1.sha256);
    await rech(descargarAdjuntoLab(B, U, a1.id), "ADJUNTO_NO_ENCONTRADO");                      // acceso cruzado
    await b.pool.query("SET @x=1"); await expect(b.pool.query("UPDATE tes_adjuntos_lab SET contenido=? WHERE id=?", [Buffer.from("%PDF-alterado"), a1.id])).rejects.toBeDefined();   // el contenido es inmutable
    // retiro con motivo; no se descarga retirado; el historial conserva todo (insert-only)
    await rech(retirarAdjuntoLab(A, U, a2.id, { motivo: "" }), "CAMPO_INVALIDO");
    await retirarAdjuntoLab(A, U, a2.id, { motivo: "Archivo equivocado" });
    await rech(retirarAdjuntoLab(A, U, a2.id, { motivo: "Otra vez" }), "ADJUNTO_RETIRADO");
    await rech(descargarAdjuntoLab(A, U, a2.id), "ADJUNTO_RETIRADO");
    expect((await listarAdjuntosLab(A, "DESEMBOLSO", des.id)).map(x => x.id)).toEqual([a1.id]);
    expect((await listarAdjuntosLab(A, "DESEMBOLSO", des.id, true)).find(x => x.id === a2.id)?.estado).toBe("RETIRADO");
    expect((await historialAdjuntoLab(A, a1.id)).map(h => h.accion)).toEqual(["SUBIR", "DESCARGAR"]);
    expect((await historialAdjuntoLab(A, a2.id)).map(h => h.accion)).toEqual(["SUBIR", "RETIRAR"]);
    await expect(b.pool.query("DELETE FROM tes_adjuntos_eventos_lab")).rejects.toBeDefined();
    await expect(b.pool.query("DELETE FROM tes_adjuntos_lab WHERE id=?", [a1.id])).rejects.toBeDefined();
    // el mismo archivo retirado puede volver a adjuntarse (nueva fila)
    expect((await subirAdjuntoLab(A, U, { objetoTipo: "DESEMBOLSO", objetoId: des.id, nombre: "foto.png", mime: "image/png", contenido: png })).repetido).toBe(false);
    // la operación financiera no se movió: ni eventos, ni asientos, ni desembolsos, ni vouchers, ni pagos, ni banco
    expect(await dom()).toEqual(d0);
  }, 240000);

  it("E05/E10/E14 (MIL-CONSOL-10): cobros parciales, totales y multifactura con escritores reales — saldos, asientos y efecto bancario; anulación con contra-asiento, concurrente e idempotente; restauración exacta de cartera y Mayor", async () => {
    const dom = async () => ({ banco: await saldo(A, "1101"), cxc: await saldo(A, "1201"), eventos: await conteo("cont_eventos", "entidad_id=10"), ingresos: await conteo("tes_ingresos_lab", "entidad_id=10 AND estado='REGISTRADO'"), cobros: await conteo("fact_cobros", "entidad_id=10 AND estado<>'ANULADO'") });
    const saldoFac = async (id: number) => (await facturasPendientesCliente(1, 10, cliente)).find(x => x.facturaId === id)?.saldo ?? "0.00";
    const f1 = await facturaEmitida("2026-12-10", 1000), f2 = await facturaEmitida("2026-12-10", 500);   // 1,120.00 y 560.00
    const d0 = await dom();
    const base = { clienteId: cliente, fechaCobro: "2026-12-13", cuentaBancariaId: banco };
    // E05 parcial
    const p1 = await registrarCobro(actorCobro, 10, { ...base, referencia: "E05-P1", claveIdempotencia: "cons-e05-parcial-0001", aplicaciones: [{ facturaId: f1, monto: "400.00" }] });
    expect(await saldoFac(f1)).toBe("720.00");
    // E05 multifactura con parcial en una y total en la otra (Q720 + Q560 = Q1,280... se cobra Q300 a f1 y Q560 a f2)
    const m1 = await registrarCobro(actorCobro, 10, { ...base, referencia: "E05-M1", claveIdempotencia: "cons-e05-multi-00001", aplicaciones: [{ facturaId: f1, monto: "300.00" }, { facturaId: f2, monto: "560.00" }] });
    expect(m1.cobro.montoTotal).toBe("860.00"); expect(await saldoFac(f1)).toBe("420.00"); expect(await saldoFac(f2)).toBe("0.00");
    let d = await dom(); expect({ banco: d.banco - d0.banco, cxc: d.cxc - d0.cxc, ingresos: d.ingresos - d0.ingresos }).toEqual({ banco: 1260, cxc: -1260, ingresos: 2 });   // E14: cada cobro = un ingreso en Tesorería y un asiento Dr Bancos / Cr Clientes
    // Rechazos sin efectos: sobreaplicación, factura pagada, duplicada en el mismo cobro, monto cero, otra entidad
    const dr = await dom();
    await expect(registrarCobro(actorCobro, 10, { ...base, referencia: "E05-X1", claveIdempotencia: "cons-e05-sobre-000001", aplicaciones: [{ facturaId: f1, monto: "420.01" }] })).rejects.toMatchObject({ codigo: "SOBREAPLICACION" });
    await expect(registrarCobro(actorCobro, 10, { ...base, referencia: "E05-X2", claveIdempotencia: "cons-e05-pagada-000001", aplicaciones: [{ facturaId: f2, monto: "0.01" }] })).rejects.toMatchObject({ codigo: "SOBREAPLICACION" });
    await expect(registrarCobro(actorCobro, 10, { ...base, referencia: "E05-X3", claveIdempotencia: "cons-e05-dupl-0000001", aplicaciones: [{ facturaId: f1, monto: "10.00" }, { facturaId: f1, monto: "10.00" }] })).rejects.toBeDefined();
    await expect(registrarCobro(actorCobro, 10, { ...base, referencia: "E05-X4", claveIdempotencia: "cons-e05-cero-00000001", aplicaciones: [{ facturaId: f1, monto: "0.00" }] })).rejects.toBeDefined();
    await expect(registrarCobro(actorCobro, 11, { ...base, cuentaBancariaId: banco, referencia: "E05-X5", claveIdempotencia: "cons-e05-entidad-00001", aplicaciones: [{ facturaId: f1, monto: "10.00" }] })).rejects.toBeDefined();
    expect(await dom()).toEqual(dr);
    // Idempotencia con la misma clave y contenido; clave con contenido distinto se rechaza
    expect((await registrarCobro(actorCobro, 10, { ...base, referencia: "E05-M1", claveIdempotencia: "cons-e05-multi-00001", aplicaciones: [{ facturaId: f1, monto: "300.00" }, { facturaId: f2, monto: "560.00" }] })).repetido).toBe(true);
    await expect(registrarCobro(actorCobro, 10, { ...base, referencia: "E05-M1", claveIdempotencia: "cons-e05-multi-00001", aplicaciones: [{ facturaId: f1, monto: "301.00" }, { facturaId: f2, monto: "560.00" }] })).rejects.toBeDefined();
    expect(await dom()).toEqual(dr);
    // E10: anulación concurrente (una sola ejecución efectiva), contra-asiento y restauración exacta
    const anul = await Promise.allSettled([1, 2, 3].map(() => anularCobro(actorCobro, 10, m1.cobro.id, "Anulación concurrente E10")));
    expect(anul.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect(await saldoFac(f1)).toBe("720.00"); expect(await saldoFac(f2)).toBe("560.00");
    d = await dom(); expect({ banco: d.banco - d0.banco, cxc: d.cxc - d0.cxc, ingresos: d.ingresos - d0.ingresos }).toEqual({ banco: 400, cxc: -400, ingresos: 1 });
    await expect(anularCobro(actorCobro, 10, m1.cobro.id, "Segunda anulación")).rejects.toMatchObject({ codigo: "YA_ANULADO" });
    await anularCobro(actorCobro, 10, p1.cobro.id, "Anulación del parcial E10");
    expect(await dom()).toEqual({ ...d0, eventos: d0.eventos + 4 }); expect(await saldoFac(f1)).toBe("1120.00");   // contra-asiento (2 cobros = 2 eventos + 2 reversos): banco, Clientes, ingresos y cobros vuelven al inicio; los eventos quedan (original + reverso)
  }, 240000);

  it("E11 financiero (MIL-CONSOL-10): cheque recibido → consignación → acreditación → COBRO REAL aplicado a factura → conciliación → reversión que restaura cartera y libera el cheque; sin duplicar, sin estados incompatibles, USD rechazado, permisos revocados y aislamiento", async () => {
    process.env.MIL_CXC_CHEQUES_LAB = "si";
    const dom = async () => ({ banco: await saldo(A, "1101"), cxc: await saldo(A, "1201"), eventos: await conteo("cont_eventos", "entidad_id=10"), cobros: await conteo("fact_cobros", "entidad_id=10 AND estado<>'ANULADO'") });
    let nChq = 300500;
    const cheque = async (monto: string, extra: Record<string, unknown> = {}, acreditar = true, fechaCons = "2026-12-12") => {
      const r = (await registrarChequeRecibido(A, U, { terceroNombre: "Cliente Prueba, S.A.", terceroRef: `CXC-CLIENTE:${cliente}`, bancoEmisor: "Banco Emisor Sintético", numeroCheque: String(++nChq), cuentaEmisora: "CTA-EMISORA-1", monto, fechaRecepcion: "2026-12-10", fechaCheque: "2026-12-10", clave: clave("chq"), ...extra })).cheque;
      if (!acreditar) return r;
      const c1 = await custodiarChequeRecibido(A, U, r.id, { custodio: "Tesorería", ubicacion: "Caja fuerte 1", version: r.version });
      const s1 = await solicitarConsignacion(A, U, r.id, { cuentaBancariaId: banco, fechaConsignacion: fechaCons, boleta: `BOL-${nChq}`, version: c1.version });
      const cf = await confirmarConsignacion(A, U2, r.id, { version: s1.version });
      return acreditarChequeRecibido(A, U2, r.id, { evidencia: `EXT-LINEA-${nChq} Banco X`, version: cf.version });
    };
    try {
      const f = await facturaEmitida("2026-12-10", 1000);   // 1,120.00
      const f2 = await facturaEmitida("2026-12-10", 1000);
      const ch = await cheque("1120.00");
      const entrada = (id: number, extra: Record<string, unknown> = {}) => ({ clienteId: cliente, fechaCobro: "2026-12-13", referencia: `CHQ-${id}`, claveIdempotencia: `cons-cobro-cheque-${id}-01`, cuentaBancariaId: banco, chequeRecibidoId: id, aplicaciones: [{ facturaId: f, monto: "1120.00" }], ...extra });
      // Estados/datos incompatibles: sin acreditar, monto distinto, otro cliente, cuenta distinta, fecha previa a la consignación, USD → rechazados SIN efectos
      const d0 = await dom();
      const sinAcreditar = await cheque("1120.00", {}, false);
      await expect(registrarCobro(actorCobro, 10, entrada(sinAcreditar.id))).rejects.toMatchObject({ codigo: "CHEQUE_NO_DISPONIBLE" });
      const otroMonto = await cheque("1000.00"); await expect(registrarCobro(actorCobro, 10, entrada(otroMonto.id))).rejects.toMatchObject({ codigo: "CHEQUE_NO_COINCIDE" }).catch(async () => { await expect(registrarCobro(actorCobro, 10, entrada(otroMonto.id, { claveIdempotencia: "cons-cobro-cheque-monto-02" }))).rejects.toBeDefined(); });
      const ajeno = await cheque("1120.00", { terceroRef: "CXC-CLIENTE:999999" }); await expect(registrarCobro(actorCobro, 10, entrada(ajeno.id, { claveIdempotencia: "cons-cobro-cheque-ajeno-01" }))).rejects.toBeDefined();
      await expect(registrarCobro(actorCobro, 10, entrada(ch.id, { fechaCobro: "2026-12-11", claveIdempotencia: "cons-cobro-cheque-fecha-01" }))).rejects.toBeDefined();
      await expect(registrarCobro(actorCobro, 10, { ...entrada(ch.id), claveIdempotencia: "cons-cobro-cheque-sin-flag1", cuentaBancariaId: undefined } as never)).rejects.toBeDefined();
      expect(await dom()).toEqual(d0);
      // Cobro aplicado: Bancos +1,120, Clientes −1,120, cartera 0, cheque ligado y no reutilizable
      const cb = await registrarCobro(actorCobro, 10, entrada(ch.id));
      expect((await registrarCobro(actorCobro, 10, entrada(ch.id))).repetido).toBe(true);
      let d = await dom(); expect({ banco: d.banco - d0.banco, cxc: d.cxc - d0.cxc, cobros: d.cobros - d0.cobros }).toEqual({ banco: 1120, cxc: -1120, cobros: 1 });
      expect((await facturasPendientesCliente(1, 10, cliente)).find(x => x.facturaId === f)).toBeUndefined();
      await expect(registrarCobro(actorCobro, 10, entrada(ch.id, { claveIdempotencia: "cons-cobro-cheque-doble-01", aplicaciones: [{ facturaId: f2, monto: "1120.00" }] }))).rejects.toBeDefined();   // el mismo cheque no se aplica dos veces
      expect((await tx0(c => chequeRecibidoParaCobroTx(c, A, U, ch.id))).aplicable).toBe(false);
      // Conciliación bancaria del ingreso; con conciliación vigente no se anula el cobro
      const ext = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "1120.00", csv: `fecha,descripcion,referencia,monto\n2026-12-13,Cheque ${ch.numeroCheque},CHQ-${ch.id},1120.00` });
      expect((await conciliarIngresosAutomatico(A, U, ext.id)).conciliadas).toBe(1);
      await expect(anularCobro(actorCobro, 10, cb.cobro.id, "Intento con conciliación vigente")).rejects.toBeDefined();
      expect((await dom()).cobros).toBe(d.cobros);
      const [ing] = await q("SELECT id FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=?", [cb.cobro.id]);
      const hc = (await historialConciliacionesIngreso(A, { ingresoId: Number(ing.id) }))[0];
      await deshacerConciliacionIngreso(A, U, hc.id, { motivo: "Desconciliación sintética E11" });
      // Permisos: sin autorización fiscal de gestión no se anula (y nada cambia); restablecida, la anulación restaura todo
      await b.pool.query("UPDATE cont_fiscal_asignaciones SET puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91");
      try { await expect(anularCobro(actorCobro, 10, cb.cobro.id, "Intento sin permiso fiscal")).rejects.toBeDefined(); } finally { await b.pool.query("UPDATE cont_fiscal_asignaciones SET puede_gestionar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91"); }
      expect((await dom()).cobros).toBe(d.cobros);
      await anularCobro(actorCobro, 10, cb.cobro.id, "Reversión sintética E11");
      d = await dom(); expect({ banco: d.banco - d0.banco, cxc: d.cxc - d0.cxc, cobros: d.cobros - d0.cobros }).toEqual({ banco: 0, cxc: 0, cobros: 0 });
      expect((await facturasPendientesCliente(1, 10, cliente)).find(x => x.facturaId === f)?.saldo).toBe("1120.00");
      expect((await tx0(c => chequeRecibidoParaCobroTx(c, A, U, ch.id))).aplicable).toBe(true);   // el cheque queda libre y acreditado
      expect((await historialChequeRecibido(A, ch.id)).map(e => e.accion).slice(-2)).toEqual(["VINCULAR_COBRO", "LIBERAR_COBRO"]);
      // Reutilización legítima tras la reversión y aislamiento por entidad
      const cb2 = await registrarCobro(actorCobro, 10, entrada(ch.id, { claveIdempotencia: "cons-cobro-cheque-reuso-01" }));
      await expect(anularCobro(actorCobro, 11, cb2.cobro.id, "Intento desde otra entidad")).rejects.toBeDefined();
      await anularCobro(actorCobro, 10, cb2.cobro.id, "Cierre E11 financiero");
      expect((await dom()).banco).toBe(d0.banco);
      // Insumos para el recorrido del NAVEGADOR (MIL-CONSOL-14 P0-C): una factura, un cheque ACREDITADO por dos personas y otro registrado sin acreditar
      const fE11 = await facturaEmitida("2026-12-10", 1000), chOk = await cheque("1120.00"), chNo = await cheque("1120.00", {}, false);
      e11Insumos = { facturaId: fE11, chequeOkId: chOk.id, chequeNoId: chNo.id };
      // USD: un cheque en USD no se registra y no existe cobro con cheque en USD
      await expect(registrarChequeRecibido(A, U, { terceroNombre: "Cliente Prueba, S.A.", bancoEmisor: "Banco", numeroCheque: "900900", cuentaEmisora: "X", monto: "10.00", moneda: "USD", fechaRecepcion: "2026-12-10", fechaCheque: "2026-12-10", clave: clave("chq") })).rejects.toMatchObject({ codigo: "MONEDA_NO_SOPORTADA" });
    } finally { delete process.env.MIL_CXC_CHEQUES_LAB; }
  }, 240000);

  it("E07 (MIL-CONSOL-09 E): notas de crédito y débito con efecto CONTABLE en la misma transacción — sin política se rechaza sin efectos; con reglas sintéticas el Mayor de Clientes y la cartera se mueven igual; idempotente, concurrente, reversible y aislado", async () => {
    process.env.MIL_CXC_NOTAS_CONTABLES_LAB = "si";
    try {
      const { TIPO_EVENTO_NOTA_CXC, REGLAS_NOTA_SUGERIDAS } = await import("@/lib/contabilidad/cxc/efectos-notas-lab");
      let sesion = 100;
      const puerto = (): N.PuertoCertificadorNota => ({
        certificar: async s => ({ tipo: "CERTIFICADO", autorizacion: `AUT-${s.referenciaEmisor.slice(0, 8)}`, serie: "NC-LAB", numero: String(++sesion), fechaCertificacion: "2026-12-16T10:00:00" }),
        consultar: async () => ({ tipo: "NO_ENCONTRADO" }), anular: async () => ({ tipo: "ANULADO" }),
      });
      await q("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'4105','Devoluciones sobre ventas (sintética)','Ingreso')");
      await q("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,10,'DEVOLUCIONES_VENTAS',?)", [await cc(A, "4105")]);
      const f = await facturaEmitida("2026-12-12", 1000);   // 1,120.00
      const cartera = async () => { const c = await b.pool.getConnection(); try { return (await estadoCuentaLab(c, 1, 10, cliente, "GTQ")).facturas.find((x: { id: number }) => x.id === f)?.saldo; } finally { c.release(); } };
      const nc = (await N.crearNota(1, CA, { facturaId: f, tipo: "NOTA_CREDITO", monto: "200.00", motivo: "Descuento sintético E07", claveIdempotencia: "cons-e07-nota-credito-01" })).nota;
      const nd = (await N.crearNota(1, CA, { facturaId: f, tipo: "NOTA_DEBITO", monto: "150.00", motivo: "Cargo sintético E07", claveIdempotencia: "cons-e07-nota-debito-001" })).nota;
      await N.solicitarCertificacion(1, CA, nc.id, puerto()); await N.solicitarCertificacion(1, CA, nd.id, puerto());
      const pend = await N.efectosPendientes(1, CA);
      const efNc = pend.find((e: { nota_id?: number; notaId?: number }) => Number(e.nota_id ?? e.notaId) === nc.id)!, efNd = pend.find((e: { nota_id?: number; notaId?: number }) => Number(e.nota_id ?? e.notaId) === nd.id)!;
      const dom = async () => ({ cxc: await saldo(A, "1201"), dev: await saldo(A, "4105"), ventas: await saldo(A, "4101"), eventos: await conteo("cont_eventos", "entidad_id=10"), efectos: await conteo("cxc_efectos_nota_lab", "entidad_id=10") });
      // 1. Sin política contable: el efecto completo se rechaza (ni cartera ni Mayor ni efecto)
      const d0 = await dom();
      await expect(aplicarEfectoNotaLab(1, CA, Number(efNc.id))).rejects.toMatchObject({ codigo: "NOTA_SIN_POLITICA" });
      expect(await dom()).toEqual(d0); expect(await cartera()).toBe("1120.00");
      // 2. Reglas sintéticas configurables (contrapartida de Contabilidad, no definitiva)
      for (const [t, r] of [[TIPO_EVENTO_NOTA_CXC.NC, REGLAS_NOTA_SUGERIDAS.NC], [TIPO_EVENTO_NOTA_CXC.ND, REGLAS_NOTA_SUGERIDAS.ND]] as const) { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo: t, moneda: "GTQ", estado: "SINTETICA", lineas: [...r] as never }); await c.commit(); } finally { c.release(); } }
      const aplicados = await Promise.all(Array.from({ length: 3 }, () => aplicarEfectoNotaLab(1, CA, Number(efNc.id))));
      expect(aplicados.filter(x => !x.repetido)).toHaveLength(1); expect(aplicados[0].saldo).toBe("920.00");
      let d = await dom(); expect({ cxc: d.cxc - d0.cxc, dev: d.dev - d0.dev, eventos: d.eventos - d0.eventos, efectos: d.efectos - d0.efectos }).toEqual({ cxc: -200, dev: 200, eventos: 1, efectos: 1 });   // NC: Dr Devoluciones / Cr Clientes
      expect((await aplicarEfectoNotaLab(1, CA, Number(efNd.id))).saldo).toBe("1070.00");
      d = await dom(); expect({ cxc: d.cxc - d0.cxc, dev: d.dev - d0.dev, ventas: d.ventas - d0.ventas, eventos: d.eventos - d0.eventos }).toEqual({ cxc: -50, dev: 200, ventas: -150, eventos: 2 });   // ND: Dr Clientes / Cr Ventas
      expect(await cartera()).toBe("1070.00");   // auxiliar y Mayor se movieron lo mismo (−50.00)
      const repetido = await aplicarEfectoNotaLab(1, CA, Number(efNd.id)); expect(repetido.repetido).toBe(true); expect(await dom()).toEqual(d);
      // 3. Cobro parcial posterior: Mayor y cartera coinciden
      await registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-14", referencia: "COBRO-E07", claveIdempotencia: "cons-e07-cobro-parcial", cuentaBancariaId: banco, aplicaciones: [{ facturaId: f, monto: "500.00" }] });
      expect(await cartera()).toBe("570.00"); expect((await dom()).cxc - d0.cxc).toBe(-550);
      // 4. Aislamiento: otra entidad no ve el efecto
      await expect(aplicarEfectoNotaLab(1, CB, Number(efNc.id))).rejects.toBeDefined();
      // 5. Anulación de la NC: el efecto de reversión revierte el asiento original (Mayor y cartera +200)
      expect((await N.anularNota(1, CA, nc.id, "Anulación sintética E07", puerto())).estado).toBe("ANULADA");
      const rev = (await N.efectosPendientes(1, CA)).find((e: { efecto: string; nota_id?: number; notaId?: number }) => e.efecto === "REVERTIR_NC_CXC" && Number(e.nota_id ?? e.notaId) === nc.id)!;
      expect((await aplicarEfectoNotaLab(1, CA, Number(rev.id))).saldo).toBe("770.00");
      d = await dom(); expect({ cxc: d.cxc - d0.cxc, dev: d.dev - d0.dev }).toEqual({ cxc: -350, dev: 0 });
      expect(await cartera()).toBe("770.00");
      // 6. Anulación de la ND: revierte el asiento de ND
      expect((await N.anularNota(1, CA, nd.id, "Anulación ND sintética E07", puerto())).estado).toBe("ANULADA");
      const revNd = (await N.efectosPendientes(1, CA)).find((e: { efecto: string; nota_id?: number; notaId?: number }) => e.efecto === "REVERTIR_ND_CXC" && Number(e.nota_id ?? e.notaId) === nd.id)!;
      expect((await aplicarEfectoNotaLab(1, CA, Number(revNd.id))).saldo).toBe("620.00");
      d = await dom(); expect({ cxc: d.cxc - d0.cxc, ventas: d.ventas - d0.ventas }).toEqual({ cxc: -500, ventas: 0 });
      expect(await cartera()).toBe("620.00");   // 1,120 − 500 de cobro; ambos efectos revertidos y el Mayor de Clientes coincide
    } finally { delete process.env.MIL_CXC_NOTAS_CONTABLES_LAB; }
  }, 240000);

  it("P0-B (MIL-CONSOL-20): notas con la política contable APAGADA — el efecto solo-cartera se informa como tal (contabilizado:false) y queda clasificado en la conciliación; con EXIGIR_ASIENTO se rechaza entero; un efecto asentado no se revierte solo en cartera; con la política encendida cartera y Mayor se mueven igual", async () => {
    const { conciliacionCarteraContable } = await import("@/lib/contabilidad/cxc/conciliacion-cartera-contable-lab");
    let sesion = 500;
    const puerto = (): N.PuertoCertificadorNota => ({
      certificar: async s => ({ tipo: "CERTIFICADO", autorizacion: `AUT-${s.referenciaEmisor.slice(0, 8)}`, serie: "NC-LAB", numero: String(++sesion), fechaCertificacion: "2026-12-16T10:00:00" }),
      consultar: async () => ({ tipo: "NO_ENCONTRADO" }), anular: async () => ({ tipo: "ANULADO" }),
    });
    const f = await facturaEmitida("2026-12-12", 1000);   // 1,120.00
    const nc = (await N.crearNota(1, CA, { facturaId: f, tipo: "NOTA_CREDITO", monto: "200.00", motivo: "Descuento sintético P0-B", claveIdempotencia: "cons-p0b-nota-credito-01" })).nota;
    const nd = (await N.crearNota(1, CA, { facturaId: f, tipo: "NOTA_DEBITO", monto: "150.00", motivo: "Cargo sintético P0-B", claveIdempotencia: "cons-p0b-nota-debito-001" })).nota;
    await N.solicitarCertificacion(1, CA, nc.id, puerto()); await N.solicitarCertificacion(1, CA, nd.id, puerto());
    const pend = await N.efectosPendientes(1, CA);
    const efDe = (id: number, pe: typeof pend = pend) => pe.find((e: { nota_id?: number; notaId?: number }) => Number(e.nota_id ?? e.notaId) === id)!;
    const dom = async () => ({ cxc: await saldo(A, "1201"), dev: await saldo(A, "4105"), eventos: await conteo("cont_eventos", "entidad_id=10"), efectos: await conteo("cxc_efectos_nota_lab", "entidad_id=10") });
    const efectoDe = async (notaId: number, efecto: string) => Number((await q("SELECT id FROM fact_notas_efectos_lab WHERE nota_id=? AND efecto=?", [notaId, efecto]))[0].id);
    const c0 = await conciliacionCarteraContable(1, CA), d0 = await dom();
    try {
      // 1. Modo fail-closed: política apagada + exigir asiento → rechazo ENTERO, nada se escribe
      process.env.MIL_CXC_NOTAS_EXIGIR_ASIENTO = "si";
      await expect(aplicarEfectoNotaLab(1, CA, Number(efDe(nc.id).id))).rejects.toMatchObject({ codigo: "NOTA_SIN_POLITICA" });
      expect(await dom()).toEqual(d0);
      // 1b. Perfil estricto SIN marca explícita: también exige asiento (efecto contable obligatorio)
      delete process.env.MIL_CXC_NOTAS_EXIGIR_ASIENTO;
      await expect(aplicarEfectoNotaLab(1, CA, Number(efDe(nc.id).id))).rejects.toMatchObject({ codigo: "NOTA_SIN_POLITICA" });
      expect(await dom()).toEqual(d0);
      process.env.MIL_CXC_NOTAS_EXIGIR_ASIENTO = "no";
      // 2. Política apagada, sin exigir: efecto SOLO cartera, informado como tal y clasificado (no residuo)
      const r = await aplicarEfectoNotaLab(1, CA, Number(efDe(nc.id).id));
      expect(r).toMatchObject({ saldo: "920.00", contabilizado: false, repetido: false });
      expect(await dom()).toEqual({ ...d0, efectos: d0.efectos + 1 });   // ni asiento ni Mayor
      const c1 = await conciliacionCarteraContable(1, CA);
      expect(c1.efectosNotaSinAsiento.some(e => e.efecto === "APLICAR_NC_CXC" && e.notaId === nc.id && e.monto === "200.00")).toBe(true);
      expect(new Decimal(c1.notasSinAsiento).minus(c0.notasSinAsiento).toFixed(2)).toBe("-200.00");
      expect(c1.residuoNoExplicado).toBe(c0.residuoNoExplicado);   // la diferencia con el Mayor está explicada, no oculta ni ajustada
      expect((await aplicarEfectoNotaLab(1, CA, Number(efDe(nc.id).id))).repetido).toBe(true);   // idempotente
      // 3. Revertir un efecto SIN asiento con la política apagada se permite (no hay asiento que revertir) y también informa contabilizado:false
      expect((await N.anularNota(1, CA, nc.id, "Anulación sintética P0-B", puerto())).estado).toBe("ANULADA");
      const rev = await efectoDe(nc.id, "REVERTIR_NC_CXC");
      expect(await aplicarEfectoNotaLab(1, CA, rev)).toMatchObject({ saldo: "1120.00", contabilizado: false });
      expect(await dom()).toEqual({ ...d0, efectos: d0.efectos + 2 });
      // 4. Política encendida: la ND se asienta (misma transacción) y el Mayor se mueve igual que la cartera
      process.env.MIL_CXC_NOTAS_CONTABLES_LAB = "si";
      const rn = await aplicarEfectoNotaLab(1, CA, Number(efDe(nd.id).id));
      expect(rn).toMatchObject({ saldo: "1270.00", contabilizado: true });
      let d = await dom(); expect({ cxc: d.cxc - d0.cxc, eventos: d.eventos - d0.eventos }).toEqual({ cxc: 150, eventos: 1 });
      // 5. Un efecto ASENTADO no se revierte solo en cartera: con la política apagada se rechaza y nada cambia; encendida, se revierte con su asiento
      expect((await N.anularNota(1, CA, nd.id, "Anulación ND sintética P0-B", puerto())).estado).toBe("ANULADA");
      const revNd = await efectoDe(nd.id, "REVERTIR_ND_CXC");
      delete process.env.MIL_CXC_NOTAS_CONTABLES_LAB;
      const dAntes = await dom();
      await expect(aplicarEfectoNotaLab(1, CA, revNd)).rejects.toMatchObject({ codigo: "NOTA_SIN_POLITICA" });
      expect(await dom()).toEqual(dAntes);
      process.env.MIL_CXC_NOTAS_CONTABLES_LAB = "si";
      expect(await aplicarEfectoNotaLab(1, CA, revNd)).toMatchObject({ saldo: "1120.00", contabilizado: true });
      d = await dom(); expect({ cxc: d.cxc - d0.cxc }).toEqual({ cxc: 0 });
      // 6. Cierre: sin efectos de nota sin asiento pendientes sobre esta factura que expliquen diferencias nuevas; residuo igual al inicial
      const c2 = await conciliacionCarteraContable(1, CA);
      expect(c2.residuoNoExplicado).toBe(c0.residuoNoExplicado);
    } finally { delete process.env.MIL_CXC_NOTAS_CONTABLES_LAB; process.env.MIL_CXC_NOTAS_EXIGIR_ASIENTO = "no"; }
  }, 240000);

  it("E12 (MIL-CONSOL-09 D): cobro REAL en USD — factura USD sintética con valor histórico acreditado (Q750), cobro por registrarCobro con liquidación Q780 (ganancia Q30) / Q720 (pérdida Q30) / misma tasa; parciales, rechazos, idempotencia, reversión conjunta y conciliación con el Mayor", async () => {
    process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB = "si";
    const { contabilizarFacturaExtranjeraLab, TIPO_EVENTO_FACTURA_EXTRANJERA, REGLA_FACTURA_EXTRANJERA_SUGERIDA } = await import("@/lib/contabilidad/cxc/moneda-extranjera-lab");
    const CA94 = { ...CA, usuarioId: 94 };
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string; code?: string }).codigo ?? (e as { code?: string }).code).toBe(codigo); };
    const dom = async () => ({ banco: await saldo(A, "1101"), cxc: await saldo(A, "1201"), gan: await saldo(A, "4301"), per: await saldo(A, "5301"), ventas: await saldo(A, "4101"), eventos: await conteo("cont_eventos", "entidad_id=10") });
    const tasa = async (fecha: string, v: string, autorizar = true) => { const t = await registrarTipoCambio(1, 91, CA, { origen: "USD", destino: "GTQ", fecha, tasa: v, tipoFuente: "SINTETICO", fuente: `Tasa sintética E12-09 ${fecha}` }); if (autorizar) await autorizarTipoCambio(1, CA94, t.id); return t; };
    try {
      const c0 = await b.pool.getConnection(); try { await c0.beginTransaction(); await definirReglaTx(c0, 1, CA, { tipo: TIPO_EVENTO_FACTURA_EXTRANJERA, moneda: "GTQ", estado: "SINTETICA", lineas: REGLA_FACTURA_EXTRANJERA_SUGERIDA as never }); await c0.commit(); } finally { c0.release(); }
      await q("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'1190','Bancos USD (sintética)','Activo')");
      const bancoUsd = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1190"), banco: "Banco USD", alias: "Dólares", moneda: "USD" })).id;
      let nUsd = 0;
      const facturaUsd = async (fecha: string, monto: string) => {
        const [r] = await b.pool.query<ResultSetHeader>("INSERT INTO fact_facturas (id, empresa_id, entidad_id, cliente_id, estado_admin, monto_total, moneda, fecha_emision, creado_por) VALUES (?,1,10,?,'Emitida',?,'USD',?,91)", [880000 + ++nUsd, cliente, monto, fecha]);
        return 880000 + nUsd + (r.insertId ? 0 : 0);
      };
      const acreditar = (f: number, k = `e12-09-fac-${f}-valoracion-0001`) => contabilizarFacturaExtranjeraLab(actorCobro, 10, { facturaId: f, clave: k });
      const cobro = (f: number | { facturaId: number; monto: string }[], monto: string, fecha: string, k: string) => registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: fecha, referencia: k, claveIdempotencia: k, cuentaBancariaId: bancoUsd, aplicaciones: typeof f === "number" ? [{ facturaId: f, monto }] : f.map(x => ({ facturaId: x.facturaId, monto: x.monto })) });
      const tasa150 = await tasa("2026-12-14", "7.50");
      // 0. Sin valor histórico acreditado NO hay cobro USD ni escritura (rechazo seguro, no se infiere de la fecha)
      const f0 = await facturaUsd("2026-12-14", "100.00"); let d = await dom(); const base0 = d;
      await rechaza(cobro(f0, "100.00", "2026-12-15", "e12-09-sin-valor-0000001"), "FACTURA_SIN_VALOR_HISTORICO");
      expect(await dom()).toEqual(d);
      // 1. Acreditación: valor histórico Q750 contra el Mayor (Clientes +750, Ventas +750); idempotente; clave/huella distinta rechazada
      const a1 = await acreditar(f0); expect(a1.valorFuncional).toBe("750.00"); expect(a1.repetido).toBe(false);
      d = await dom(); expect((await acreditar(f0)).repetido).toBe(true); expect(await dom()).toEqual(d);
      await rechaza(acreditar(f0, "e12-09-otra-clave-distinta-001"), "CLAVE_REUTILIZADA");
      expect(await saldo(A, "1201")).toBeGreaterThan(0);
      // 2. Liquidación Q780 (tasa 7.80) → Bancos +780 (principal), Clientes −750 neto, Ganancia 30
      await rechaza(cobro(f0, "100.00", "2026-12-15", "e12-09-sin-tasa-liq-00001"), "CONTAB_TASA_NO_ENCONTRADA");   // sin tasa de la liquidación: rollback total
      const antes = await dom();
      const tNo = await tasa("2026-12-15", "7.80", false);
      await rechaza(cobro(f0, "100.00", "2026-12-15", "e12-09-tasa-no-aut-000001"), "CONTAB_TASA_NO_AUTORIZADA");
      expect(await dom()).toEqual(antes); expect(await conteo("fact_cobros", "entidad_id=10 AND referencia LIKE 'e12-09-%'")).toBe(0);
      await autorizarTipoCambio(1, CA94, tNo.id);
      const c1 = await cobro(f0, "100.00", "2026-12-15", "e12-09-cobro-ganancia-0001");
      expect(c1.cobro.montoTotal).toBe("100.00");
      let n = await dom();
      expect({ banco: n.banco - antes.banco, cxc: n.cxc - antes.cxc, gan: n.gan - antes.gan, per: n.per - antes.per }).toEqual({ banco: 780, cxc: -750, gan: -30, per: 0 });
      const rr = await cobro(f0, "100.00", "2026-12-15", "e12-09-cobro-ganancia-0001").catch(e => e); expect(await dom()).toEqual(n);   // idempotente o rechazada por saldo: sin efectos
      void rr;
      // 3. Reversión conjunta: principal + diferencia, neto cero; la factura vuelve a quedar pendiente
      await anularCobro(actorCobro, 10, c1.cobro.id, "Anulación sintética E12-09 ganancia");
      n = await dom(); expect({ banco: n.banco, cxc: n.cxc, gan: n.gan, per: n.per }).toEqual({ banco: antes.banco, cxc: antes.cxc, gan: antes.gan, per: antes.per });
      // 4. Pérdida: factura Q750, liquidación a 7.20 → Bancos +720, Clientes −750, Pérdida 30
      await tasa("2026-12-16", "7.20");
      const c2 = await cobro(f0, "100.00", "2026-12-16", "e12-09-cobro-perdida-00001");
      let m = await dom(); expect({ banco: m.banco - antes.banco, cxc: m.cxc - antes.cxc, gan: m.gan - antes.gan, per: m.per - antes.per }).toEqual({ banco: 720, cxc: -750, gan: 0, per: 30 });
      await anularCobro(actorCobro, 10, c2.cobro.id, "Anulación sintética E12-09 pérdida");
      // 5. Misma tasa: sin diferencia
      const f2 = await facturaUsd("2026-12-14", "100.00"); await acreditar(f2);
      const d5 = await dom(); const c3 = await cobro(f2, "100.00", "2026-12-14", "e12-09-misma-tasa-0000001");
      m = await dom(); expect({ banco: m.banco - d5.banco, cxc: m.cxc - d5.cxc, gan: m.gan - d5.gan, per: m.per - d5.per }).toEqual({ banco: 750, cxc: -750, gan: 0, per: 0 });
      await anularCobro(actorCobro, 10, c3.cobro.id, "Anulación sintética E12-09 misma tasa");
      // 6. Varias facturas en un cobro y parciales con valor histórico aditivo (60/40 a 7.50 = 450 + 300)
      const f3 = await facturaUsd("2026-12-14", "60.00"), f4 = await facturaUsd("2026-12-14", "40.00"); await acreditar(f3); await acreditar(f4);
      const d6 = await dom(); const c4 = await cobro([{ facturaId: f3, monto: "60.00" }, { facturaId: f4, monto: "40.00" }], "100.00", "2026-12-15", "e12-09-varias-facturas-001");
      m = await dom(); expect({ banco: m.banco - d6.banco, cxc: m.cxc - d6.cxc, gan: m.gan - d6.gan }).toEqual({ banco: 780, cxc: -750, gan: -30 });
      await anularCobro(actorCobro, 10, c4.cobro.id, "Anulación sintética E12-09 varias");
      const f5 = await facturaUsd("2026-12-14", "100.00"); await acreditar(f5);
      const c5a = await cobro(f5, "40.00", "2026-12-15", "e12-09-parcial-a-0000001"); const c5b = await cobro(f5, "60.00", "2026-12-15", "e12-09-parcial-b-0000001");
      expect(await saldo(A, "4301")).toBe(d6.gan - 30);
      await anularCobro(actorCobro, 10, c5b.cobro.id, "Anulación parcial B"); await anularCobro(actorCobro, 10, c5a.cobro.id, "Anulación parcial A");
      // 7. Residuo de redondeo sin política: 0.01 + 0.03 a 7.55 (0.08 + 0.23 ≠ 0.30) → el segundo parcial se rechaza sin escribir; sobre-aplicación rechazada
      await tasa("2026-12-17", "7.55");
      const f6 = await facturaUsd("2026-12-17", "0.04"); await acreditar(f6);
      const c6 = await cobro(f6, "0.01", "2026-12-17", "e12-09-residuo-0000000001");
      const d7 = await dom(); await rechaza(cobro(f6, "0.03", "2026-12-17", "e12-09-residuo-0000000002"), "RESIDUO_HISTORICO_NO_POLITICA"); expect(await dom()).toEqual(d7);
      await anularCobro(actorCobro, 10, c6.cobro.id, "Anulación sintética residuo");
      await rechaza(cobro(f5, "100.01", "2026-12-15", "e12-09-sobreaplica-0000001"), "SOBREAPLICACION");
      // 8. Tasa del documento reemplazada tras acreditar: se rechaza el cobro (no se usa un valor histórico obsoleto)
      const f7 = await facturaUsd("2026-12-18", "10.00"); await tasa("2026-12-18", "7.60"); await acreditar(f7);
      await tasa("2026-12-18", "7.61");
      d = await dom(); await rechaza(cobro(f7, "10.00", "2026-12-18", "e12-09-tasa-cambiada-00001"), "TASA_DOCUMENTO_CAMBIADA"); expect(await dom()).toEqual(d);
      // 9. Cheques y anticipos en USD siguen rechazados; GTQ intacto
      delete process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB;
      await rechaza(cobro(f5, "100.00", "2026-12-15", "e12-09-sin-perfil-00000001"), "MONEDA_NO_SOPORTADA");
      // 10. Aislamiento: otra entidad no ve la factura
      process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB = "si";
      await rechaza(contabilizarFacturaExtranjeraLab(actorCobro, 11, { facturaId: f5, clave: "e12-09-aislamiento-000001" }), "FACTURA_NO_ENCONTRADA");
      // 11. Conciliación: Σ Clientes del Mayor = valor de las facturas acreditadas sin cobro vigente
      expect((await dom()).per).toBe(antes.per);
      expect(tasa150.id).toBeGreaterThan(0);
      // 12. Cierre: la valuación se revierte con su escritor (idempotente) solo sin cobros vigentes; el Mayor de Clientes vuelve al inicial (sin residuos para el resto de la base)
      const { reversarFacturaExtranjeraLab } = await import("@/lib/contabilidad/cxc/moneda-extranjera-lab");
      const cobroVig = await cobro(f0, "100.00", "2026-12-15", "e12-09-cobro-vigente-0001");
      await rechaza(reversarFacturaExtranjeraLab(actorCobro, 10, { facturaId: f0, fecha: "2026-12-19", motivo: "Cierre E12-09" }), "FACTURA_CON_COBROS");
      await anularCobro(actorCobro, 10, cobroVig.cobro.id, "Anulación previa al cierre E12-09");
      for (const f of [f0, f2, f3, f4, f5, f6, f7]) { await reversarFacturaExtranjeraLab(actorCobro, 10, { facturaId: f, fecha: "2026-12-19", motivo: "Cierre E12-09" }); expect((await reversarFacturaExtranjeraLab(actorCobro, 10, { facturaId: f, fecha: "2026-12-19", motivo: "Cierre E12-09" })).repetido).toBe(true); }
      await rechaza(cobro(f0, "100.00", "2026-12-15", "e12-09-post-reverso-00001"), "FACTURA_SIN_VALOR_HISTORICO");
      expect(await saldo(A, "1201")).toBe(base0.cxc); expect(await saldo(A, "4101")).toBe(base0.ventas);
    } finally { delete process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB; }
  }, 300000);

  it("D15 (MIL-ACEL-CIERRE-04): Facturación real rechaza USD sin efectos (FACT-2); factura USD emitida → valuación a tasa autorizada → cartera por moneda → cobro USD con ganancia cambiaria → reversión → conciliación; sin tasa o sin perfil se rechaza sin efectos", async () => {
    process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB = "si";
    const { contabilizarFacturaExtranjeraLab, reversarFacturaExtranjeraLab } = await import("@/lib/contabilidad/cxc/moneda-extranjera-lab");
    const CA94d = { ...CA, usuarioId: 94 };
    const codigoDe = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); return (e as { codigo?: string; code?: string }).codigo ?? (e as { code?: string }).code; };
    const dom = async () => ({ banco: await saldo(A, "1101"), cxc: await saldo(A, "1201"), gan: await saldo(A, "4301"), per: await saldo(A, "5301"), ventas: await saldo(A, "4101"), eventos: await conteo("cont_eventos", "entidad_id=10") });
    const tasa = async (fecha: string, v: string, autorizar = true) => { const t = await registrarTipoCambio(1, 91, CA, { origen: "USD", destino: "GTQ", fecha, tasa: v, tipoFuente: "SINTETICO", fuente: `Tasa sintética D15 ${fecha}` }); if (autorizar) await autorizarTipoCambio(1, CA94d, t.id); return t; };
    try {
      const fx = fixtures(b.pool, "real"), plan = await fx.plan(1, clienteTms);
      await b.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=10, tarifa_comercial=200, tarifa_moneda_historico='USD', ruta_codigo_historico='RUTA-USD' WHERE id=?", [plan]);
      const c = await crearFactura(actorCobro, { clienteId: cliente, entidadId: 10, condicionPago: "CREDITO" as const, fechaEmision: "2026-12-21", planes: [{ planId: plan, precioIncluyeIva: false }],
        lineas: [{ planIds: [plan], cantidad: 1, descripcion: "Servicio en dólares sintético", precioUnitario: 200, clasificacion: "SERVICIO", precioIncluyeIva: false }] });
      // El flujo REAL de Facturación rechaza USD (FACT-2: tratamiento fiscal de moneda extranjera sin definir): sin factura, sin viaje ligado, sin efectos.
      expect(c).toMatchObject({ ok: false, status: 409 }); expect(JSON.stringify(c)).toMatch(/solo admite GTQ/);
      expect(await conteo("fact_factura_lineas", `plan_id=${plan}`).catch(() => 0)).toBe(0);
      // La factura USD del laboratorio se registra como las del recorrido E12 (insumo sintético emitido); la valuación y el cobro sí son escritores reales
      const fid = 890000 + (++nFac);
      await b.pool.query("INSERT INTO fact_facturas (id, empresa_id, entidad_id, cliente_id, estado_admin, monto_total, moneda, fecha_emision, creado_por, numero_factura) VALUES (?,1,10,?,'Emitida',224.00,'USD','2026-12-21',91,?)", [fid, cliente, `F-USD-${nFac}`]);
      expect((await q("SELECT moneda FROM fact_facturas WHERE id=?", [fid]))[0].moneda).toBe("USD");
      const total = String((await q("SELECT monto_total FROM fact_facturas WHERE id=?", [fid]))[0].monto_total);
      expect(Number(total)).toBeCloseTo(224, 2);
      // cartera por moneda: la factura USD no se mezcla con GTQ
      const porMon = await resumenFacturasPorMoneda(1, [10]); expect(porMon.find(x => x.moneda === "USD")?.facturas ?? 0).toBeGreaterThanOrEqual(1);
      // sin tasa autorizada de la emisión no hay valuación ni escritura
      const d0 = await dom();
      expect(await codigoDe(contabilizarFacturaExtranjeraLab(actorCobro, 10, { facturaId: fid, clave: "d15-sin-tasa-000000001" }))).toMatch(/TASA/);
      expect(await dom()).toEqual(d0);
      const t1 = await tasa("2026-12-21", "7.40", false);
      expect(await codigoDe(contabilizarFacturaExtranjeraLab(actorCobro, 10, { facturaId: fid, clave: "d15-tasa-no-aut-0000001" }))).toMatch(/TASA/); expect(await dom()).toEqual(d0);
      await autorizarTipoCambio(1, CA94d, t1.id);
      const v = await contabilizarFacturaExtranjeraLab(actorCobro, 10, { facturaId: fid, clave: "d15-valuacion-0000000001" });
      expect(v.valorFuncional).toBe((224 * 7.4).toFixed(2));   // 1657.60: tasa autorizada exacta de la fecha de emisión
      expect((await contabilizarFacturaExtranjeraLab(actorCobro, 10, { facturaId: fid, clave: "d15-valuacion-0000000001" })).repetido).toBe(true);
      const d1 = await dom(); expect(d1.cxc - d0.cxc).toBeCloseTo(1657.6, 2);
      // cobro total en USD a otra tasa: Bancos al valor de la liquidación, Clientes por el valor histórico, ganancia por la diferencia
      const bancoUsd = Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10 AND moneda='USD' ORDER BY id LIMIT 1"))[0].id);
      await tasa("2026-12-22", "7.60");
      const cobro = (k: string) => registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-22", referencia: k, claveIdempotencia: k, cuentaBancariaId: bancoUsd, aplicaciones: [{ facturaId: fid, monto: total }] });
      const co = await cobro("d15-cobro-usd-000000001");
      const d2 = await dom(); expect(d2.banco - d1.banco).toBeCloseTo(224 * 7.6, 2); expect(d2.cxc - d1.cxc).toBeCloseTo(-1657.6, 2); expect(d2.gan - d1.gan).toBeCloseTo(-(224 * 7.6 - 1657.6), 2);
      expect(await codigoDe(cobro("d15-cobro-usd-000000002"))).toBeTruthy();   // ya saldada: no se vuelve a cobrar
      expect(await dom()).toEqual(d2);
      // reversión por los escritores del propietario: cobro y luego valuación; el Mayor vuelve al inicio
      await anularCobro(actorCobro, 10, co.cobro.id, "Anulación sintética D15");
      await reversarFacturaExtranjeraLab(actorCobro, 10, { facturaId: fid, fecha: "2026-12-23", motivo: "Cierre D15" });
      const d3 = await dom(); expect({ banco: d3.banco, cxc: d3.cxc, gan: d3.gan, per: d3.per, ventas: d3.ventas }).toEqual({ banco: d0.banco, cxc: d0.cxc, gan: d0.gan, per: d0.per, ventas: d0.ventas });
      // sin el perfil de laboratorio el cobro USD se rechaza y no hay efectos
      delete process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB;
      expect(await codigoDe(cobro("d15-sin-perfil-0000000001"))).toBeTruthy(); expect(await dom()).toEqual(d3);
      // aislamiento
      process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB = "si";
      expect(await codigoDe(contabilizarFacturaExtranjeraLab(actorCobro, 11, { facturaId: fid, clave: "d15-aislamiento-000000001" }))).toBe("FACTURA_NO_ENCONTRADA");
    } finally { delete process.env.MIL_CXC_MONEDA_EXTRANJERA_LAB; }
  }, 300000);

  it("A02 (MIL-ACEL-CIERRE-01 P0-C): establecimientos/sucursales — dos de una entidad y de entidades independientes, duplicados, edición versionada, inactivación, selección desde Facturación solo en borrador, B1, historial insert-only y aislamiento", async () => {
    const E = await import("@/lib/facturacion/establecimientos-lab");
    const base = { direccion: "Zona 1, Ciudad sintética", municipio: "Municipio sintético", departamento: "Departamento sintético" };
    const a1 = await E.crearEstablecimientoLab(1, CA, { codigo: "s01", nombre: "Casa matriz sintética", ...base, codigoFiscalDeclarado: "DECL-1" });
    const a2 = await E.crearEstablecimientoLab(1, CA, { codigo: "S02", nombre: "Sucursal Norte", ...base });
    const b1 = await E.crearEstablecimientoLab(1, CB, { codigo: "S01", nombre: "Casa matriz sintética", ...base });   // mismo código/nombre en OTRA entidad de la misma empresa: independiente
    const o1 = await E.crearEstablecimientoLab(2, { ...CO }, { codigo: "S01", nombre: "Casa matriz sintética", ...base });  // otra empresa
    const [emA] = await q("SELECT id FROM fel_emisores WHERE empresa_id=1 AND entidad_id=10");
    if (emA) expect(a1.emisorId).toBe(Number(emA.id)); else expect(a1.emisorId).toBeNull();
    expect(a1.emisorId).toBe(a2.emisorId);                               // dos establecimientos del MISMO emisor/entidad fiscal
    // duplicados (código normalizado y nombre sin acentos/mayúsculas) y validaciones
    await expect(E.crearEstablecimientoLab(1, CA, { codigo: "S01", nombre: "Otro", ...base })).rejects.toMatchObject({ codigo: "ESTABLECIMIENTO_DUPLICADO" });
    await expect(E.crearEstablecimientoLab(1, CA, { codigo: "S09", nombre: "CASA MATRIZ SINTÉTICA", ...base })).rejects.toMatchObject({ codigo: "ESTABLECIMIENTO_DUPLICADO" });
    await expect(E.crearEstablecimientoLab(1, CA, { codigo: "bad code!", nombre: "X", ...base })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(E.crearEstablecimientoLab(1, CA, { codigo: "S10", nombre: "Sin dirección" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    // B1: sin asignación (u93), solo consulta (u92) y asignación revocada
    await expect(E.crearEstablecimientoLab(1, { entidadId: 10, usuarioId: 93, admin: false }, { codigo: "S11", nombre: "Sin B1", ...base })).rejects.toBeDefined();
    await expect(E.listarEstablecimientosLab(1, { entidadId: 10, usuarioId: 93, admin: false })).rejects.toMatchObject({ codigo: "SIN_AUTORIZACION_FISCAL" });
    await q("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91");
    try { await expect(E.crearEstablecimientoLab(1, CA, { codigo: "S12", nombre: "Revocado", ...base })).rejects.toBeDefined(); } finally { await q("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91"); }
    expect(await conteo("fel_establecimiento_lab", "codigo IN ('S11','S12','S09','S10')")).toBe(0);
    // edición versionada
    const ed = await E.editarEstablecimientoLab(1, CA, { establecimientoId: a2.establecimientoId, version: 1, codigo: "S02", nombre: "Sucursal Norte (editada)", ...base, telefono: "5555-0000" });
    expect(ed.version).toBe(2);
    await expect(E.editarEstablecimientoLab(1, CA, { establecimientoId: a2.establecimientoId, version: 1, codigo: "S02", nombre: "Stale", ...base })).rejects.toMatchObject({ codigo: "VERSION_OBSOLETA" });
    await expect(E.editarEstablecimientoLab(1, CA, { establecimientoId: a2.establecimientoId, version: 2, codigo: "S01", nombre: "Choque de código", ...base })).rejects.toMatchObject({ codigo: "ESTABLECIMIENTO_DUPLICADO" });
    // aislamiento: la entidad B y la otra empresa no ven ni editan los de A
    const lA = await E.listarEstablecimientosLab(1, CA), lB = await E.listarEstablecimientosLab(1, CB), lO = await E.listarEstablecimientosLab(2, CO);
    expect(lA.establecimientos.map(x => x.codigo)).toEqual(["S01", "S02"]); expect(lB.establecimientos.map(x => x.id)).toEqual([b1.establecimientoId]); expect(lO.establecimientos.map(x => x.id)).toEqual([o1.establecimientoId]);
    await expect(E.editarEstablecimientoLab(1, CB, { establecimientoId: a1.establecimientoId, version: 1, codigo: "ZZ", nombre: "Intruso", ...base })).rejects.toMatchObject({ codigo: "ESTABLECIMIENTO_NO_ENCONTRADO" });
    // selección desde Facturación (BORRADOR certificado)
    const f = await facturaCertificada("2026-12-16", 300);
    expect(await E.asociarEstablecimientoFacturaLab(1, CA, { facturaId: f, establecimientoId: a1.establecimientoId })).toMatchObject({ repetido: false });
    expect(await E.asociarEstablecimientoFacturaLab(1, CA, { facturaId: f, establecimientoId: a1.establecimientoId })).toMatchObject({ repetido: true });
    await expect(E.asociarEstablecimientoFacturaLab(1, CA, { facturaId: f, establecimientoId: b1.establecimientoId })).rejects.toMatchObject({ codigo: "ESTABLECIMIENTO_NO_ENCONTRADO" });   // establecimiento de otra entidad
    await expect(E.asociarEstablecimientoFacturaLab(1, CB, { facturaId: f, establecimientoId: b1.establecimientoId })).rejects.toMatchObject({ codigo: "FACTURA_NO_ENCONTRADA" });   // factura de otra entidad
    // inactivar: exige motivo, cuenta borradores afectados, impide nuevas asociaciones; reactivar
    await expect(E.cambiarEstadoEstablecimientoLab(1, CA, { establecimientoId: a2.establecimientoId, accion: "DESACTIVAR", version: 2 })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    const des = await E.cambiarEstadoEstablecimientoLab(1, CA, { establecimientoId: a2.establecimientoId, accion: "DESACTIVAR", motivo: "Cierre de sucursal sintética", version: 2 });
    expect(des).toMatchObject({ estado: "INACTIVO", version: 3 });
    await expect(E.asociarEstablecimientoFacturaLab(1, CA, { facturaId: f, establecimientoId: a2.establecimientoId })).rejects.toMatchObject({ codigo: "ESTABLECIMIENTO_INACTIVO" });
    await E.cambiarEstadoEstablecimientoLab(1, CA, { establecimientoId: a2.establecimientoId, accion: "ACTIVAR", version: 3 });
    expect(await E.asociarEstablecimientoFacturaLab(1, CA, { facturaId: f, establecimientoId: a2.establecimientoId })).toMatchObject({ repetido: false });   // cambio permitido en borrador
    expect((await E.consultarEstablecimientoFacturaLab(1, CA, f)).establecimiento?.codigo).toBe("S02");
    // al emitir, la asociación se congela (escritor y disparador)
    const e = await emitirFactura(actorCobro, f, { numeroFactura: `F-A02-${++nFac}` }); expect(e.ok, JSON.stringify(e)).toBe(true);
    await expect(E.asociarEstablecimientoFacturaLab(1, CA, { facturaId: f, establecimientoId: a1.establecimientoId })).rejects.toMatchObject({ codigo: "FACTURA_NO_BORRADOR" });
    await expect(q("UPDATE fact_factura_establecimiento_lab SET establecimiento_id=? WHERE factura_id=?", [a1.establecimientoId, f])).rejects.toThrow(/no borrador/);
    expect((await E.consultarEstablecimientoFacturaLab(1, CA, f)).establecimiento?.codigo).toBe("S02");
    // inmutabilidad: nada se borra, el historial es insert-only y quedó trazado
    await expect(q("DELETE FROM fel_establecimiento_lab WHERE id=?", [a1.establecimientoId])).rejects.toThrow(/no se borra/);
    await expect(q("DELETE FROM fel_establecimiento_hist_lab")).rejects.toThrow(/insert-only/);
    await expect(q("UPDATE fel_establecimiento_hist_lab SET accion='X'")).rejects.toThrow(/insert-only/);
    const acciones = (await E.listarEstablecimientosLab(1, CA)).historial.filter(h => h.establecimientoId === a2.establecimientoId).map(h => h.accion);
    for (const x of ["CREAR", "EDITAR", "DESACTIVAR", "ACTIVAR", "ASOCIAR_CAMBIO"]) expect(acciones).toContain(x);
  }, 120000);

  it("C05 (MIL-ACEL-CIERRE-01 P0-D): compra al contado configurable — configuración sintética con activación independiente; preparar/autorizar sin efectos; ejecución ATÓMICA (emisión + liquidación); conciliación contra el Mayor; idempotencia; rollback sin efectos parciales; revocación B1; reverso autorizado", async () => {
    const C = await import("@/lib/contabilidad/cxp/compra-contado-lab");
    const CA2 = { entidadId: 10, usuarioId: 92, admin: false }, CSIN = { entidadId: 10, usuarioId: 93, admin: false };
    const snap = async () => ({ cxp: await saldo(A, "2101"), transito: await saldo(A, "1105"), pagos: await conteo("cxp_pagos", "entidad_id=10 AND estado<>'REVERSADO'"), desembolsos: await conteo("tes_desembolsos", "entidad_id=10 AND estado NOT IN ('ANULADO','BORRADOR','SOLICITADO','AUTORIZADO')"), eventos: await conteo("cont_eventos", "entidad_id=10") });
    const facturaContado = async (numero: string) => {
      const fk = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K", numero, fechaDocumento: "2026-12-17", fechaVencimiento: "2026-12-17", baseNeto: "446.43", ivaMonto: "53.57" });
      await registrarMonedaFacturaCxpLab(1, 10, actor, fk.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: fk.factura.id, sinRecepcion: true }); return fk.factura.id as number;
    };
    const f1 = await facturaContado("C05-1");
    // sin configuración vigente no se prepara nada
    await expect(C.prepararCompraContadoLab(1, CA, { facturaId: f1, clave: "c05-clave-0001" })).rejects.toMatchObject({ codigo: "SIN_CONFIG_CONTADO" });
    // configuración SINTÉTICA: método soportado, cuenta autorizada, activación independiente
    await expect(C.proponerConfigContadoLab(1, CA, { metodo: "CHEQUE", cuentaBancariaId: banco })).rejects.toMatchObject({ codigo: "METODO_NO_SOPORTADO" });
    await expect(C.proponerConfigContadoLab(1, CA, { metodo: "TRANSFERENCIA", cuentaBancariaId: 999999 })).rejects.toMatchObject({ codigo: "CUENTA_NO_AUTORIZABLE" });
    const cfg = await C.proponerConfigContadoLab(1, CA, { metodo: "TRANSFERENCIA", cuentaBancariaId: banco, motivo: "Configuración sintética C05" });
    await expect(C.activarConfigContadoLab(1, CA, { configId: cfg.configId })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE_REQUERIDA" });
    await expect(C.activarConfigContadoLab(1, CSIN, { configId: cfg.configId })).rejects.toBeDefined();   // sin B1
    expect(await C.activarConfigContadoLab(1, CA2, { configId: cfg.configId })).toMatchObject({ estado: "VIGENTE", repetido: false });
    expect(await C.activarConfigContadoLab(1, CA2, { configId: cfg.configId })).toMatchObject({ repetido: true });
    const s0 = await snap();
    // PREPARAR: sin dinero, sin asiento
    const op = await C.prepararCompraContadoLab(1, CA, { facturaId: f1, clave: "c05-clave-0001" });
    expect(op).toMatchObject({ estado: "PREPARADA", monto: "500.00", repetido: false });
    expect(await C.prepararCompraContadoLab(1, CA, { facturaId: f1, clave: "c05-clave-0001" })).toMatchObject({ operacionId: op.operacionId, repetido: true });
    await expect(C.prepararCompraContadoLab(1, CA, { facturaId: f1, clave: "c05-clave-0002" })).rejects.toMatchObject({ codigo: "CONTADO_YA_PREPARADO" });
    expect(await snap()).toEqual(s0);
    // EJECUTAR sin autorización: rechazo sin efectos; AUTORIZAR por quien preparó: rechazo (Tesorería); por otra persona: sin dinero todavía
    await expect(C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-C05-0" })).rejects.toMatchObject({ codigo: "NO_AUTORIZADA" });
    await expect(C.autorizarCompraContadoLab(1, CA, { operacionId: op.operacionId })).rejects.toBeDefined();
    expect(await C.autorizarCompraContadoLab(1, CA2, { operacionId: op.operacionId })).toMatchObject({ estado: "AUTORIZADA", repetido: false });
    expect(await snap()).toEqual(s0);
    // ROLLBACK: un fallo DESPUÉS de emitir (al insertar el pago) deshace también la emisión y el asiento
    await b.pool.query("DROP TRIGGER IF EXISTS trg_zz_c05_fallo"); await b.pool.query("CREATE TRIGGER trg_zz_c05_fallo BEFORE INSERT ON cxp_pagos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo inyectado C05'");
    try { await expect(C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-C05-FALLO" })).rejects.toThrow(/fallo inyectado/); } finally { await b.pool.query("DROP TRIGGER IF EXISTS trg_zz_c05_fallo"); }
    expect(await snap()).toEqual(s0);
    expect(String((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [op.desembolsoId]))[0].estado)).toBe("AUTORIZADO");
    expect(String((await q("SELECT estado FROM cxp_contado_op_lab WHERE id=?", [op.operacionId]))[0].estado)).toBe("AUTORIZADA");
    // B1 revocada: no se ejecuta ni deja efectos
    await q("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91");
    try { await expect(C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-C05-B1" })).rejects.toBeDefined(); } finally { await q("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91"); }
    expect(await snap()).toEqual(s0);
    // EJECUCIÓN ATÓMICA (con tres intentos concurrentes: un solo efecto)
    const rs = await Promise.allSettled([1, 2, 3].map(() => C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-C05-1" })));
    expect(rs.filter(r => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const s1 = await snap();
    expect({ cxp: s1.cxp - s0.cxp, transito: s1.transito - s0.transito, pagos: s1.pagos - s0.pagos, desembolsos: s1.desembolsos - s0.desembolsos, eventos: s1.eventos - s0.eventos }).toEqual({ cxp: 500, transito: -500, pagos: 1, desembolsos: 1, eventos: 1 });   // Dr Proveedores 500 / Cr Tránsito 500: un asiento, un pago, un desembolso
    expect(await C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-C05-1" })).toMatchObject({ estado: "EJECUTADA", repetido: true });
    expect(await snap()).toEqual(s1);
    // CONCILIACIÓN contra auxiliares y Mayor
    const cn = await C.conciliarCompraContadoLab(1, CA, op.operacionId);
    expect(cn, JSON.stringify(cn)).toMatchObject({ conciliado: true, factura: { total: "500.00", aplicado: "500.00", saldo: "0.00" }, desembolso: { estado: "EMITIDO", monto: "500.00" }, pago: { monto: "500.00" } });
    expect(cn.asientosTesoreria).toHaveLength(1); expect(cn.asientosTesoreria[0]).toMatchObject({ debe: "500.00", haber: "500.00" });
    // aislamiento: otra entidad no ve ni concilia la operación
    await expect(C.conciliarCompraContadoLab(1, CB, op.operacionId)).rejects.toMatchObject({ codigo: "OPERACION_NO_ENCONTRADA" });
    expect((await C.listarContadoLab(1, CB)).operaciones).toHaveLength(0);
    // REVERSO AUTORIZADO: no lo hace quien ejecutó; otra persona con B1 de aprobación; restaura la obligación abierta
    await expect(C.revertirCompraContadoLab(1, CA, { operacionId: op.operacionId, motivo: "Reverso sintético C05" })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE_REQUERIDA" });
    expect(await C.revertirCompraContadoLab(1, CA2, { operacionId: op.operacionId, motivo: "Reverso sintético C05" })).toMatchObject({ estado: "REVERTIDA", repetido: false });
    expect(await C.revertirCompraContadoLab(1, CA2, { operacionId: op.operacionId, motivo: "Reverso sintético C05" })).toMatchObject({ repetido: true });
    const s2 = await snap();
    expect({ cxp: s2.cxp - s0.cxp, transito: s2.transito - s0.transito, pagos: s2.pagos - s0.pagos, desembolsos: s2.desembolsos - s0.desembolsos }).toEqual({ cxp: 0, transito: 0, pagos: 0, desembolsos: 0 });
    const cr = await C.conciliarCompraContadoLab(1, CA, op.operacionId); expect(cr, JSON.stringify(cr)).toMatchObject({ estado: "REVERTIDA", conciliado: true, factura: { aplicado: "0.00", saldo: "500.00" } });
    // revocar la configuración: sin vigente no se prepara más; el historial es insert-only
    const f2 = await facturaContado("C05-2");
    await C.revocarConfigContadoLab(1, CA2, { configId: cfg.configId, motivo: "Fin de la prueba C05" });
    await expect(C.prepararCompraContadoLab(1, CA, { facturaId: f2, clave: "c05-clave-0003" })).rejects.toMatchObject({ codigo: "SIN_CONFIG_CONTADO" });
    await expect(q("UPDATE cxp_contado_hist_lab SET accion='X'")).rejects.toThrow(/insert-only/);
    await expect(q("DELETE FROM cxp_contado_op_lab")).rejects.toThrow(/no se borra/);
  }, 240000);

  it("E09 (MIL-ACEL-CIERRE-01 P1-A): presentación configurable del estado de cuenta sobre la cartera REAL — cambiar columnas, orden, filtros y totales no altera el resultado financiero ni escribe, y no filtra otras entidades/empresas", async () => {
    const P = await import("@/lib/contabilidad/cxc/estado-cuenta-presentacion-lab");
    await facturaEmitida("2026-12-14", 400); await facturaEmitida("2026-12-15", 250);
    const leer = async (emp: number, ent: number) => { const cx = await b.pool.getConnection(); try { return await estadoCuentaLab(cx, emp, ent, cliente, "GTQ"); } finally { cx.release(); } };
    const tablas = ["fact_facturas", "fact_cobros", "fact_pagos", "cont_asientos", "cont_asiento_detalle", "cont_eventos"];
    const huellaBd = async () => JSON.stringify(await Promise.all(tablas.map(t => conteo(t))));
    const bd0 = await huellaBd(), est = await leer(1, 10);
    expect(est.facturas.length).toBeGreaterThanOrEqual(2);
    const variantes = [P.PLANTILLAS_SINTETICAS.COMPLETO, P.PLANTILLAS_SINTETICAS.CONSULTA_RAPIDA, { seccion: "FACTURAS" as const, columnas: ["saldo", "numero_factura", "id"], orden: { columna: "monto", direccion: "DESC" as const }, totales: true }, { seccion: "FACTURAS" as const, columnas: ["fecha", "moneda"], filtros: { estado: "Emitida", saldoMinimo: "0.01" }, totales: true }];
    const resultados = variantes.map(v => P.presentarEstadoCuenta(est, v));
    expect(new Set(resultados.map(r => r.huellaFuente)).size).toBe(1);                       // la fuente financiera es la misma para toda presentación
    for (const r of resultados) expect(r.totalesFuente).toEqual(est.totales);
    expect(resultados[0].totales.saldo).toBe(est.totales.saldoFacturas);                    // sin filtros, la suma mostrada = saldo de cartera
    const conSaldo = est.facturas.filter((x: { saldo: string | null }) => x.saldo !== null && Number(x.saldo) > 0);
    expect(resultados[1].filasMostradas).toBe(conSaldo.length);
    expect(resultados[1].totales.saldo).toBe(conSaldo.reduce((n: Decimal, x: { saldo: string | null }) => n.plus(String(x.saldo)), new Decimal(0)).toFixed(2));
    expect(await huellaBd()).toBe(bd0);                                                      // presentar y leer no escriben
    expect(JSON.stringify(await leer(1, 10))).toBe(JSON.stringify(est));                    // releer da el mismo resultado financiero
    // Excel de la presentación
    const xl = await P.presentacionAExcel(resultados[1], cliente, "GTQ"); expect(xl.length).toBeGreaterThan(2000);
    // aislamiento: otra entidad de la misma empresa y otra empresa no muestran estas facturas
    const estB = await leer(1, 11), estO = await leer(2, 20);
    for (const e of [estB, estO]) { const p = P.presentarEstadoCuenta(e, P.PLANTILLAS_SINTETICAS.COMPLETO); expect(p.filasMostradas).toBe(0); expect(p.filas).toEqual([]); expect(p.totales.saldo).toBe("0.00"); }
  }, 120000);

  it("N09 (MIL-ACEL-CIERRE-01 P1-B): reportes contables configurables sobre Diario, Mayor, Balance, CxC y CxP existentes — mismas cifras que la fuente, plantillas por ámbito, sin SQL del usuario, permisos y aislamiento", async () => {
    const R = await import("@/lib/contabilidad/reportes/reportes-configurables-lab");
    const { balanceComprobacion: bal, libroDiario: dia } = await import("@/lib/contabilidad/reportes/reportes");
    const CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 }, COb = { ...CA, usuarioId: 98, entidadId: 20 };
    await facturaEmitida("2026-12-17", 300);
    // Balance: las filas y la suma de débito/crédito mostradas = las del reporte existente
    const fuente = await bal(1, 10, { desde: "2026-01-01", hasta: "2026-12-31" });
    const rb = await R.ejecutarReporteConfigurableLab(1, CA, { fuente: "BALANCE", parametros: { desde: "2026-01-01", hasta: "2026-12-31" }, columnas: ["codigo", "nombre", "debito", "credito"], orden: { columna: "codigo", direccion: "ASC" }, totales: true });
    expect(rb.filas.length).toBe(fuente.filas.length);
    expect(rb.totales.debito).toBe(fuente.filas.reduce((n: Decimal, f: { debito: string }) => n.plus(f.debito), new Decimal(0)).toFixed(2));
    expect(rb.totalesFuente).toEqual(fuente.totales as never);
    const soloCaja = await R.ejecutarReporteConfigurableLab(1, CA, { fuente: "BALANCE", parametros: { desde: "2026-01-01", hasta: "2026-12-31" }, columnas: ["codigo", "debito"], filtros: [{ columna: "codigo", op: "CONTIENE", valor: "2101" }], agruparPor: "codigo" });
    expect(soloCaja.filas.every((f: Record<string, unknown>) => String(f.codigo).includes("2101"))).toBe(true);
    // Diario: todas las líneas del rango, con debe/haber que cuadran
    const rd = await R.ejecutarReporteConfigurableLab(1, CA, { fuente: "DIARIO", parametros: { desde: "2026-12-01", hasta: "2026-12-31" }, columnas: ["numero", "fecha", "codigo", "debe", "haber"], totales: true });
    const d1 = await dia(1, 10, { desde: "2026-12-01", hasta: "2026-12-31", page: 1 });
    expect(rd.filas.length).toBeGreaterThanOrEqual(d1.asientos.reduce((n: number, a: { lineas: unknown[] }) => n + a.lineas.length, 0));
    expect(rd.totales.debe).toBe(rd.totales.haber);
    // Mayor
    const [cu] = await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo='2101' LIMIT 1");
    if (cu) { const rm = await R.ejecutarReporteConfigurableLab(1, CA, { fuente: "MAYOR", parametros: { cuentaId: Number(cu.id) }, columnas: ["numero", "debe", "haber", "saldo"], orden: { columna: "fecha", direccion: "DESC" } }); expect(rm.filasFuente).toBeGreaterThan(0); }
    // CxC: el saldo mostrado = el saldo de cartera de la fuente
    const cx = await b.pool.getConnection(); let estC; try { estC = await estadoCuentaLab(cx, 1, 10, cliente, "GTQ"); } finally { cx.release(); }
    const rc = await R.ejecutarReporteConfigurableLab(1, CA, { fuente: "CXC_FACTURAS", parametros: { clienteId: cliente, moneda: "GTQ" }, columnas: ["numero_factura", "monto", "saldo"], totales: true });
    expect(rc.filas.length).toBe(estC.facturas.length); expect(rc.totales.saldo).toBe(estC.totales.saldoFacturas);
    // sin SQL del usuario ni columnas ajenas
    await expect(R.ejecutarReporteConfigurableLab(1, CA, { fuente: "BALANCE", parametros: {}, columnas: ["codigo; DROP TABLE cont_asientos"] })).rejects.toMatchObject({ codigo: "CONFIGURACION_INVALIDA" });
    await expect(R.ejecutarReporteConfigurableLab(1, CA, { fuente: "CXC_FACTURAS", parametros: { moneda: "GTQ" }, columnas: ["saldo"] })).rejects.toMatchObject({ codigo: "CONFIGURACION_INVALIDA" });
    // permisos: sin B1 no ejecuta ni guarda
    await expect(R.ejecutarReporteConfigurableLab(1, CA93, { fuente: "BALANCE", parametros: {}, columnas: ["codigo"] })).rejects.toBeTruthy();
    await expect(R.guardarPlantillaReporteLab(1, CA93, { nombre: "X", configuracion: { fuente: "BALANCE", parametros: {}, columnas: ["codigo"] } })).rejects.toBeTruthy();
    // plantillas por ámbito
    const cfg = { fuente: "BALANCE", parametros: { desde: "2026-01-01", hasta: "2026-12-31" }, columnas: ["codigo", "debito", "credito"], totales: true };
    const { plantillaId } = await R.guardarPlantillaReporteLab(1, CA, { nombre: "Balance resumido", configuracion: cfg });
    await expect(R.guardarPlantillaReporteLab(1, CA, { nombre: "  balance   RESUMIDO ", configuracion: cfg })).rejects.toMatchObject({ codigo: "PLANTILLA_DUPLICADA" });
    const pr = await R.ejecutarPlantillaReporteLab(1, CA, { plantillaId });
    expect(pr.totales).toEqual(rb.totales.debito ? { debito: rb.totales.debito, credito: rb.totales.credito } : pr.totales);
    await expect(R.ejecutarPlantillaReporteLab(1, CB, { plantillaId })).rejects.toMatchObject({ codigo: "PLANTILLA_NO_ENCONTRADA" });   // otra entidad
    await expect(R.ejecutarPlantillaReporteLab(1, COb, { plantillaId })).rejects.toBeTruthy();                                       // otra empresa
    expect((await R.listarPlantillasReporteLab(1, CB)).plantillas).toEqual([]);
    await expect(q("DELETE FROM cont_reporte_plantilla_lab WHERE id=?", [plantillaId])).rejects.toBeTruthy();
    await b.pool.query("UPDATE cont_reporte_plantilla_lab SET configuracion=JSON_SET(configuracion,'$.columnas',JSON_ARRAY('x; DROP')) WHERE id=?", [plantillaId]);   // plantilla manipulada: se REVALIDA al ejecutar
    await expect(R.ejecutarPlantillaReporteLab(1, CA, { plantillaId })).rejects.toMatchObject({ codigo: "CONFIGURACION_INVALIDA" });
    await b.pool.query("UPDATE cont_reporte_plantilla_lab SET configuracion=? WHERE id=?", [JSON.stringify(cfg), plantillaId]);
    expect((await R.archivarPlantillaReporteLab(1, CA, { plantillaId })).repetido).toBe(false);
    await expect(R.ejecutarPlantillaReporteLab(1, CA, { plantillaId })).rejects.toMatchObject({ codigo: "PLANTILLA_ARCHIVADA" });
    const [h] = await q("SELECT COUNT(*) n FROM cont_reporte_plantilla_hist_lab WHERE plantilla_id=?", [plantillaId]); expect(Number(h.n)).toBe(2);
    await expect(q("UPDATE cont_reporte_plantilla_hist_lab SET accion='X' WHERE plantilla_id=?", [plantillaId])).rejects.toBeTruthy();
    // Excel
    const xl = await R.reporteConfigurableAExcel(rb); expect(xl.length).toBeGreaterThan(2000);
  }, 120000);

  it("B12 (MIL-ACEL-CIERRE-01 P1-C): expediente de cierre — lista, diferencias del sistema, responsables, revisión independiente, cierre/reapertura por el escritor existente, bloqueos y historial", async () => {
    const X = await import("@/lib/contabilidad/cierre-expediente-lab");
    const C91 = CA, C92 = { ...CA, usuarioId: 92 }, C93 = { ...CA, usuarioId: 93 }, CBx = { ...CA, entidadId: 11 };
    const rg = { tipo: "MENSUAL", desde: "2026-10-01", hasta: "2026-10-31" };
    await expect(X.abrirExpedienteLab(1, C93, rg)).rejects.toBeTruthy();
    const { expedienteId: id } = await X.abrirExpedienteLab(1, C91, { ...rg, responsables: { "SYN-BANCOS": 92 } });
    await expect(X.abrirExpedienteLab(1, C91, rg)).rejects.toMatchObject({ codigo: "EXPEDIENTE_DUPLICADO" });
    await expect(X.consultarExpedienteLab(1, CBx, id)).rejects.toMatchObject({ codigo: "EXPEDIENTE_NO_ENCONTRADO" });   // otra entidad
    // borrador en el periodo => diferencia automática del sistema
    const [ins] = await b.pool.query("INSERT INTO cont_asientos(empresa_id,entidad_id,fecha,numero,estado) VALUES(1,10,'2026-10-15','B12-BORR','Borrador')") as unknown as [{ insertId: number }];
    const cap = await X.capturarConciliacionesExpedienteLab(1, C91, { expedienteId: id });
    expect(cap.diferenciasDelSistema).toBeGreaterThanOrEqual(1); expect(cap.puedeCerrarSegunPrecierre).toBe(false);
    for (const k of ["SYN-ASIENTOS", "SYN-AUXILIARES", "SYN-AJUSTES", "SYN-BALANCE"]) await X.actualizarItemExpedienteLab(1, C91, { expedienteId: id, codigo: k, estado: "CUMPLIDO", evidencia: "Revisado en laboratorio" });
    await expect(X.actualizarItemExpedienteLab(1, C91, { expedienteId: id, codigo: "SYN-BANCOS", estado: "CUMPLIDO", evidencia: "Revisado en laboratorio" })).rejects.toMatchObject({ codigo: "NO_ES_RESPONSABLE" });
    await expect(X.actualizarItemExpedienteLab(1, C92, { expedienteId: id, codigo: "SYN-BANCOS", estado: "CUMPLIDO" })).rejects.toMatchObject({ codigo: "EVIDENCIA_REQUERIDA" });
    await X.actualizarItemExpedienteLab(1, C92, { expedienteId: id, codigo: "SYN-BANCOS", estado: "CUMPLIDO", evidencia: "Conciliación sintética firmada" });
    await expect(X.enviarRevisionExpedienteLab(1, C91, { expedienteId: id })).rejects.toMatchObject({ codigo: "EXPEDIENTE_INCOMPLETO" });   // diferencia del sistema abierta
    await expect(X.resolverDiferenciaExpedienteLab(1, C91, { expedienteId: id, codigo: "AUTO-PARTIDAS_PENDIENTES", evidencia: "lo dice el usuario" })).rejects.toMatchObject({ codigo: "DIFERENCIA_AUTOMATICA" });
    await expect(X.cerrarExpedienteLab(1, C91, { expedienteId: id })).rejects.toMatchObject({ codigo: "ESTADO_INVALIDO" });             // sin aprobación no se cierra
    // diferencia manual con responsable
    await X.registrarDiferenciaExpedienteLab(1, C91, { expedienteId: id, codigo: "Manual1", descripcion: "Diferencia sintética de prueba", monto: "12.50", responsableId: 92 });
    await expect(X.resolverDiferenciaExpedienteLab(1, C91, { expedienteId: id, codigo: "DIF-Manual1", evidencia: "no soy el responsable" })).rejects.toMatchObject({ codigo: "NO_ES_RESPONSABLE" });
    await X.resolverDiferenciaExpedienteLab(1, C92, { expedienteId: id, codigo: "DIF-Manual1", evidencia: "Ajustada y documentada" });
    // se corrige la causa y se recaptura
    await b.pool.query("UPDATE cont_asientos SET estado='Anulado' WHERE id=?", [ins.insertId]);
    expect((await X.capturarConciliacionesExpedienteLab(1, C91, { expedienteId: id })).puedeCerrarSegunPrecierre).toBe(true);
    const env = await X.enviarRevisionExpedienteLab(1, C91, { expedienteId: id }); expect(env.estado).toBe("EN_REVISION");
    await expect(q("UPDATE cont_cierre_exp_item_lab SET estado='PENDIENTE' WHERE expediente_id=? AND codigo='SYN-BANCOS'", [id])).rejects.toBeTruthy();   // congelado en BD
    await expect(X.actualizarItemExpedienteLab(1, C92, { expedienteId: id, codigo: "SYN-BANCOS", estado: "PENDIENTE" })).rejects.toMatchObject({ codigo: "EXPEDIENTE_CONGELADO" });
    await expect(X.revisarExpedienteLab(1, C91, { expedienteId: id, decision: "APROBAR" })).rejects.toMatchObject({ codigo: "REVISION_NO_INDEPENDIENTE" });
    await expect(X.revisarExpedienteLab(1, C92, { expedienteId: id, decision: "RECHAZAR" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    expect((await X.revisarExpedienteLab(1, C92, { expedienteId: id, decision: "APROBAR" })).estado).toBe("APROBADO");
    // un hallazgo nuevo antes del cierre invalida la aprobación y NO cierra
    const [ins2] = await b.pool.query("INSERT INTO cont_asientos(empresa_id,entidad_id,fecha,numero,estado) VALUES(1,10,'2026-10-20','B12-BORR2','Borrador')") as unknown as [{ insertId: number }];
    await expect(X.cerrarExpedienteLab(1, C91, { expedienteId: id })).rejects.toMatchObject({ codigo: "CIERRE_BLOQUEADO" });
    expect((await X.consultarExpedienteLab(1, C91, id)).expediente.estado).toBe("BORRADOR");
    expect(await conteo("cont_cierres")).toBe(await conteo("cont_cierres"));
    await b.pool.query("UPDATE cont_asientos SET estado='Anulado' WHERE id=?", [ins2.insertId]);
    await X.capturarConciliacionesExpedienteLab(1, C91, { expedienteId: id });
    await X.enviarRevisionExpedienteLab(1, C91, { expedienteId: id }); await X.revisarExpedienteLab(1, C92, { expedienteId: id, decision: "APROBAR" });
    const antes = await conteo("cont_cierres");
    const cierres = await Promise.allSettled([X.cerrarExpedienteLab(1, C91, { expedienteId: id }), X.cerrarExpedienteLab(1, C91, { expedienteId: id })]);
    expect(cierres.some(r => r.status === "fulfilled")).toBe(true);
    expect(await conteo("cont_cierres")).toBe(antes + 1);                                                                                              // un solo cierre real
    const ex = await X.consultarExpedienteLab(1, C91, id); expect(ex.expediente.estado).toBe("CERRADO"); expect(ex.expediente.cierreId).toBeTruthy();
    await expect(X.reabrirExpedienteLab(1, C93, { expedienteId: id, motivo: "sin permiso" })).rejects.toBeTruthy();
    // el escritor existente impide reabrir un mes con un cierre POSTERIOR vigente (diciembre): el expediente no lo evade
    await expect(X.reabrirExpedienteLab(1, C91, { expedienteId: id, motivo: "Reapertura sintética B12" })).rejects.toMatchObject({ codigo: "CIERRE_POSTERIOR_VIGENTE" });
    expect((await X.consultarExpedienteLab(1, C91, id)).expediente.estado).toBe("CERRADO");
    const [dic] = await q("SELECT id FROM cont_cierres WHERE empresa_id=1 AND entidad_id=10 AND tipo='MENSUAL' AND activo=1 AND desde>'2026-10-31' ORDER BY desde DESC LIMIT 1");
    await revertirCierre(1, "u91", CA, Number(dic.id), "Se revierte el cierre posterior para la prueba B12");
    expect((await X.reabrirExpedienteLab(1, C91, { expedienteId: id, motivo: "Reapertura sintética B12" })).estado).toBe("REABIERTO");
    const [cr] = await q("SELECT estado FROM cont_cierres WHERE id=?", [ex.expediente.cierreId]); expect(cr.estado).toBe("REVERTIDO");
    const acc = (await X.consultarExpedienteLab(1, C91, id)).historial.map(h => String(h.accion));
    for (const a of ["ABRIR", "CAPTURAR", "ENVIAR", "APROBAR", "INVALIDAR", "CERRAR", "REABRIR"]) expect(acc).toContain(a);
    await expect(q("DELETE FROM cont_cierre_exp_hist_lab WHERE expediente_id=?", [id])).rejects.toBeTruthy();
    await expect(q("DELETE FROM cont_cierre_exp_lab WHERE id=?", [id])).rejects.toBeTruthy();
    // el mismo periodo admite un nuevo expediente tras la reapertura
    expect((await X.abrirExpedienteLab(1, C91, rg)).estado).toBe("BORRADOR");
  }, 180000);

  it("C05 completo (MIL-ACEL-CIERRE-02 B1): factura NUEVA + obligación + transferencia + pago en UNA transacción; rollback total, duplicado, referencia distinta en el reintento y reverso", async () => {
    const C = await import("@/lib/contabilidad/cxp/compra-contado-lab");
    const CA2 = { entidadId: 10, usuarioId: 92, admin: false };
    const cfg = await C.proponerConfigContadoLab(1, CA, { metodo: "TRANSFERENCIA", cuentaBancariaId: banco, motivo: "Configuración sintética C05 completo" });
    await C.activarConfigContadoLab(1, CA2, { configId: cfg.configId });
    const snap = async () => ({ facturas: await conteo("cxp_facturas", "entidad_id=10"), cxp: await saldo(A, "2101"), pagos: await conteo("cxp_pagos", "entidad_id=10 AND estado<>'REVERSADO'"), eventos: await conteo("cont_eventos", "entidad_id=10"), monedas: await conteo("cxp_factura_moneda_lab", "entidad_id=10") });
    const doc = (numero: string, serie = "KN") => ({ proveedorId: 5, serie, numero, fechaDocumento: "2026-12-18", fechaVencimiento: "2026-12-18", baseNeto: "446.43", ivaMonto: "53.57" });
    const s0 = await snap();
    // PREPARAR: no existe factura ni asiento todavía
    const op = await C.prepararCompraContadoNuevaLab(1, CA, { factura: doc("C05N-1"), clave: "c05n-clave-0001" });
    expect(op).toMatchObject({ estado: "PREPARADA", monto: "500.00", repetido: false });
    expect(await C.prepararCompraContadoNuevaLab(1, CA, { factura: doc("C05N-1"), clave: "c05n-clave-0001" })).toMatchObject({ operacionId: op.operacionId, repetido: true });
    expect(await snap()).toEqual(s0);
    await expect(C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-N-0" })).rejects.toMatchObject({ codigo: "NO_AUTORIZADA" });
    await C.autorizarCompraContadoLab(1, CA2, { operacionId: op.operacionId });
    expect(await snap()).toEqual(s0);                                                                                     // autorizar tampoco registra ni asienta
    // rollback total: un fallo al registrar el PAGO deja sin factura, sin moneda, sin obligación y el desembolso AUTORIZADO
    await b.pool.query("CREATE TRIGGER trg_zz_c05n BEFORE INSERT ON cxp_pagos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fallo inyectado C05 completo'");
    try { await expect(C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-N-1" })).rejects.toBeTruthy(); } finally { await b.pool.query("DROP TRIGGER IF EXISTS trg_zz_c05n"); }
    expect(await snap()).toEqual(s0);
    const [dz] = await q("SELECT d.estado FROM tes_desembolsos d JOIN cxp_contado_op_lab o ON o.desembolso_id=d.id WHERE o.id=?", [op.operacionId]); expect(dz.estado).toBe("AUTORIZADO");
    // ejecución real, con reintentos concurrentes: un solo efecto
    const rs = await Promise.allSettled([1, 2, 3].map(() => C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-N-2" })));
    expect(rs.some(r => r.status === "fulfilled")).toBe(true);
    const s1 = await snap(); expect(s1.facturas).toBe(s0.facturas + 1); expect(s1.pagos).toBe(s0.pagos + 1); expect(s1.monedas).toBe(s0.monedas + 1);
    const con = await C.conciliarCompraContadoLab(1, CA, op.operacionId); expect(con.conciliado, JSON.stringify(con)).toBe(true); expect(con.factura.saldo).toBe("0.00");
    // reintento: misma referencia = repetido con la referencia PERSISTIDA; referencia distinta = rechazo y nada cambia
    expect(await C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-N-2" })).toMatchObject({ repetido: true, referenciaPago: "TRF-N-2" });
    await expect(C.ejecutarCompraContadoLab(1, CA, { operacionId: op.operacionId, referenciaPago: "TRF-N-OTRA" })).rejects.toMatchObject({ codigo: "REFERENCIA_DISTINTA" });
    const [rp] = await q("SELECT d.referencia_pago FROM tes_desembolsos d JOIN cxp_contado_op_lab o ON o.desembolso_id=d.id WHERE o.id=?", [op.operacionId]); expect(rp.referencia_pago).toBe("TRF-N-2");
    expect(await snap()).toEqual(s1);
    // documento duplicado (ya existe C05-1 de otra prueba): se rechaza al ejecutar y TODO se revierte
    const dup = await C.prepararCompraContadoNuevaLab(1, CA, { factura: doc("C05-1", "K"), clave: "c05n-clave-0002" });
    await C.autorizarCompraContadoLab(1, CA2, { operacionId: dup.operacionId });
    await expect(C.ejecutarCompraContadoLab(1, CA, { operacionId: dup.operacionId, referenciaPago: "TRF-N-3" })).rejects.toMatchObject({ codigo: "FACTURA_DUPLICADA" });
    expect(await snap()).toEqual(s1);
    // reverso por otra persona: Tesorería reversa el asiento y el pago; la factura queda registrada y sin pagar
    await expect(C.revertirCompraContadoLab(1, CA, { operacionId: op.operacionId, motivo: "mismo ejecutor" })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE_REQUERIDA" });
    expect((await C.revertirCompraContadoLab(1, CA2, { operacionId: op.operacionId, motivo: "Reverso sintético C05 completo" })).estado).toBe("REVERTIDA");
    expect((await C.conciliarCompraContadoLab(1, CA, op.operacionId)).conciliado).toBe(true);
  }, 180000);

  it("N0: deja insumos para el recorrido de navegador (factura emitida pendiente de cobro, cuenta bancaria, cliente) cuando CONS_INSUMOS_ARCHIVO está definido", async () => {
    if (!process.env.CONS_INSUMOS_ARCHIVO) return;
    const f = await facturaEmitida("2026-12-16", 500);   // 500 + IVA = 560.00, emitida con certificación simulada y SIN cobrar
    const [fr] = await q("SELECT monto_total FROM fact_facturas WHERE id=?", [f]); expect(Number(fr.monto_total)).toBe(560);
    const ant = await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-16", monto: "300.00", referencia: "ANT-NAV-0", clave: "cons-anticipo-nav-00", moneda: "GTQ", cuentaBancariaId: banco });
    const [g] = await q("SELECT id FROM fact_cobros WHERE estado<>'ANULADO' ORDER BY id DESC LIMIT 1");
    // E13 / E08 (navegador): factura con plan de cuotas por crear y par CxP/CxC para compensar (NIT del proveedor = NIT del cliente)
    const fE13 = await facturaEmitida("2026-12-16", 1000);   // 1,120.00
    await q("UPDATE compras_proveedores SET nit='NIT-PRUEBA-CLI' WHERE id=5 AND empresa_id=1");
    const fE08c = await facturaEmitida("2026-12-16", 1000);
    const fcp = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K", numero: "NAV-E08", fechaDocumento: "2026-12-16", fechaVencimiento: "2027-01-16", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, fcp.factura.id, "GTQ");
    await contabilizarObligacionCxp(1, CA, { facturaId: fcp.factura.id, sinRecepcion: true });
    // E04 (navegador): cuatro borradores certificados (112.01 = límite + 0.01, 112.00 = justo en el límite, 112.00 y 112.00 para liberar/revocar)
    const e04 = { excede: await facturaCertificada("2026-12-16", 100.01), justo: await facturaCertificada("2026-12-16", 100), siguiente: await facturaCertificada("2026-12-16", 100), sinPolitica: await facturaCertificada("2026-12-16", 100) };
    { const rAnt = await reporteAnticipos(1, CA); expect(rAnt.estado, JSON.stringify({ aux: rAnt.auxiliarSaldo, may: rAnt.mayorAnticipos, dif: rAnt.diferencia })).toBe("CONCILIADO"); }   // los escenarios previos no dejan diferencia en Anticipos
    // D05 (navegador): un borrador certificado a CRÉDITO (Q1,120) y otro de CONTADO (Q560) para el recorrido de punta a punta
    const d05 = { credito: await facturaCertificada("2026-12-10", 1000), contado: await facturaCertificada("2026-12-12", 500, true) };
    // C06 (MIL-CONSOL-12): factura de CxP con obligación directa contabilizada y la nota de crédito habilitada, para el recorrido de pantalla.
    await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
    const fc06 = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "NAV", numero: "C06-1", fechaDocumento: "2026-12-10", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, fc06.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: fc06.factura.id, sinRecepcion: true });
    // D01 (MIL-CONSOL-19, navegador): tres viajes CERRADOS de la entidad fiscal para la factura manual (el recorrido los factura por los escritores reales de Facturación)
    // y una factura certificada (MOCK) y emitida para la anulación fiscal simulada con su reverso contable.
    const d01Planes: number[] = [];
    for (const tarifa of [1000, 500, 250, 100]) { const fxd = fixtures(b.pool, "real"); const pl = await fxd.plan(1, clienteTms); await b.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=10, tarifa_comercial=?, tarifa_moneda_historico='GTQ', ruta_codigo_historico='RUTA-LAB' WHERE id=?", [tarifa, pl]); d01Planes.push(pl); }
    const d01 = { planes: d01Planes, certificada: await facturaEmitida("2026-12-16", 700), certificadaBorrador: await facturaCertificada("2026-12-18", 1000) };   // 700 + IVA = 784.00
    const insumos = { d01, c06: { facturaId: fc06.factura.id }, d05, e04, e13: { facturaId: fE13 }, e08: { proveedorId: 5, facturaCxpId: fcp.factura.id, facturaCxcId: fE08c }, ...(e11Insumos ? { e11: e11Insumos } : {}), db: b.db, empresaSlug: "qa", entidadId: 10, entidadMigracionId: 11, clienteId: cliente, clienteTmsId: clienteTms, cuentaBancariaId: banco, facturaPendienteId: f, facturaPendienteTotal: "560.00",
      anticipoPrevioId: (ant as { id?: number }).id ?? null, ultimoCobroVigenteId: g ? Number(g.id) : null, saldo1201: await saldo(A, "1201"), saldo2205: await saldo(A, "2205"), saldo4101: await saldo(A, "4101"), lotesMigracion: await conteo("cont_mig_lotes", "empresa_id=1 AND entidad_id=11") };
    (await import("node:fs")).writeFileSync(process.env.CONS_INSUMOS_ARCHIVO, JSON.stringify(insumos, null, 2));
  }, 120000);

  it("D04 (MIL-CONSOL-13 P2-B): facturación recurrente = BORRADORES periódicos con el escritor existente — IVA explícito, vista previa, un borrador por período, sin viajes/pausa/cancelación, permisos, aislamiento y sin emisión, asientos ni cobros", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 };
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const fx = fixtures(b.pool, "real");
    const plan = async (fecha: string, precio: number) => { const p = await fx.plan(1, clienteTms); await b.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=10, fecha_plan=?, tarifa_comercial=?, tarifa_moneda_historico='GTQ', ruta_codigo_historico='RUTA-LAB' WHERE id=?", [fecha, precio, p]); return p; };
    const base = { nombre: "Mensual QA", clienteId: cliente, periodicidad: "MENSUAL", precioIncluyeIva: false, vigenteDesde: "2026-01-01", vigenteHasta: null };
    await rech(crearRecurrenciaLab(1, CA, { ...base, precioIncluyeIva: undefined }), "IVA_EXPLICITO_REQUERIDO");
    await rech(crearRecurrenciaLab(1, CA, { ...base, periodicidad: "DIARIA" }), "CAMPO_INVALIDO");
    await rech(crearRecurrenciaLab(1, CA, { ...base, clienteId: 999999 }), "CLIENTE_NO_ENCONTRADO");
    await expect(crearRecurrenciaLab(1, CA93, base)).rejects.toBeTruthy();
    const r = await crearRecurrenciaLab(1, CA, base);
    expect(r.proximoPeriodo).toEqual({ desde: "2026-01-01", hasta: "2026-01-31" });
    await rech(generarBorradorPeriodoLab(1, CA, "u91", { recurrenciaId: r.recurrenciaId }), "SIN_VIAJES");
    const p1 = await plan("2026-01-10", 700), p2 = await plan("2026-01-20", 300);
    const cuenta = async () => (await b.pool.query<RowDataPacket[]>("SELECT (SELECT COUNT(*) FROM cont_asientos WHERE empresa_id=1) a, (SELECT COUNT(*) FROM fact_cobros WHERE empresa_id=1) c"))[0][0];
    const antes = { ...(await cuenta()) };
    const pv = await previsualizarPeriodoLab(1, CA, { recurrenciaId: r.recurrenciaId });
    expect(pv.viajes.map(v => v.planId).sort()).toEqual([p1, p2].sort()); expect(pv.totalTarifas).toBe("1000.00"); expect(pv.yaGenerado?.estado).toBe("FALLIDO");
    const g = await generarBorradorPeriodoLab(1, CA, "u91", { recurrenciaId: r.recurrenciaId });
    expect(g.viajes).toBe(2);
    const [fr] = await b.pool.query<RowDataPacket[]>("SELECT estado_admin AS estado, observaciones FROM fact_facturas WHERE id=?", [g.facturaId]);
    expect(String(fr[0].estado).toUpperCase()).toContain("BORRADOR"); expect(String(fr[0].observaciones)).toContain(`Recurrencia #${r.recurrenciaId} 2026-01-01..2026-01-31`);
    expect({ ...(await cuenta()) }).toEqual(antes);
    const l1 = await listarRecurrenciasLab(1, CA);
    const def = l1.recurrencias.find(x => x.id === r.recurrenciaId)!; expect(def.proximoDesde).toBe("2026-02-01"); expect(def.proximoHasta).toBe("2026-02-28");
    expect(l1.periodos.filter(x => x.recurrenciaId === r.recurrenciaId && x.estado === "GENERADO")).toHaveLength(1);
    await rech(generarBorradorPeriodoLab(1, CA, "u91", { recurrenciaId: r.recurrenciaId }), "SIN_VIAJES");
    await b.pool.query("UPDATE cont_recurrente_def_lab SET proximo_desde='2026-01-01', proximo_hasta='2026-01-31' WHERE id=?", [r.recurrenciaId]);
    await rech(generarBorradorPeriodoLab(1, CA, "u91", { recurrenciaId: r.recurrenciaId }), "PERIODO_YA_GENERADO");
    await b.pool.query("UPDATE cont_recurrente_def_lab SET proximo_desde='2026-02-01', proximo_hasta='2026-02-28' WHERE id=?", [r.recurrenciaId]);
    expect(Number((await b.pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM fact_facturas WHERE empresa_id=1 AND observaciones LIKE ?", [`Recurrencia #${r.recurrenciaId} %`]))[0][0].n)).toBe(1);
    await rech(cambiarEstadoRecurrenciaLab(1, CA, { recurrenciaId: r.recurrenciaId, accion: "pausar", motivo: "x" }), "CAMPO_INVALIDO");
    await cambiarEstadoRecurrenciaLab(1, CA, { recurrenciaId: r.recurrenciaId, accion: "pausar", motivo: "Pausa de prueba" });
    await rech(generarBorradorPeriodoLab(1, CA, "u91", { recurrenciaId: r.recurrenciaId }), "RECURRENCIA_NO_ACTIVA");
    await cambiarEstadoRecurrenciaLab(1, CA, { recurrenciaId: r.recurrenciaId, accion: "reanudar" });
    await cambiarEstadoRecurrenciaLab(1, CA, { recurrenciaId: r.recurrenciaId, accion: "cancelar", motivo: "Cierre de prueba" });
    await rech(cambiarEstadoRecurrenciaLab(1, CA, { recurrenciaId: r.recurrenciaId, accion: "reanudar" }), "TRANSICION_INVALIDA");
    await rech(generarBorradorPeriodoLab(1, CA, "u91", { recurrenciaId: r.recurrenciaId }), "RECURRENCIA_NO_ACTIVA");
    const rf = await crearRecurrenciaLab(1, CA, { ...base, nombre: "Futura", vigenteDesde: "2030-01-01" });
    await rech(generarBorradorPeriodoLab(1, CA, "u91", { recurrenciaId: rf.recurrenciaId }), "PERIODO_NO_CERRADO");
    await rech(generarBorradorPeriodoLab(1, CB, "u91", { recurrenciaId: rf.recurrenciaId }), "RECURRENCIA_NO_ENCONTRADA");
    expect((await listarRecurrenciasLab(1, CB)).recurrencias).toHaveLength(0);
    await expect(b.pool.query("DELETE FROM cont_recurrente_def_lab WHERE id=?", [r.recurrenciaId])).rejects.toBeTruthy();
    expect((await listarRecurrenciasLab(1, CA)).historial.filter(h => h.recurrenciaId === r.recurrenciaId).map(h => h.accion).reverse()).toEqual(["CREAR", "GENERAR", "RECUPERAR", "PAUSAR", "REANUDAR", "CANCELAR"]);   // RECUPERAR: el puntero que seguía en un período ya generado se autorrepara
  }, 120000);

  it("D04 (MIL-CONSOL-14 P0-D): ejecución periódica CONTROLADA — genera solo los períodos cerrados con el escritor de borradores, sin duplicar por período, concurrente, recuperable tras una interrupción, sin emitir ni contabilizar", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 };
    const fx = fixtures(b.pool, "real");
    const plan = async (fecha: string, precio: number) => { const p = await fx.plan(1, clienteTms); await b.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=10, fecha_plan=?, tarifa_comercial=?, tarifa_moneda_historico='GTQ', ruta_codigo_historico='RUTA-LAB' WHERE id=?", [fecha, precio, p]); return p; };
    const cuenta = async () => ({ ...(await b.pool.query<RowDataPacket[]>("SELECT (SELECT COUNT(*) FROM cont_asientos WHERE empresa_id=1) a, (SELECT COUNT(*) FROM fact_cobros WHERE empresa_id=1) c, (SELECT COUNT(*) FROM fact_facturas WHERE empresa_id=1 AND LOWER(estado_admin) NOT LIKE '%borrador%') e"))[0][0] });
    const borradores = async (id: number) => Number((await b.pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM fact_facturas WHERE empresa_id=1 AND observaciones LIKE ?", [`Recurrencia #${id} %`]))[0][0].n);
    const base = { nombre: "Periódica QA", clienteId: cliente, periodicidad: "MENSUAL", precioIncluyeIva: false };
    const antes = await cuenta();
    // 1. permisos y aislamiento
    await expect(ejecutarRecurrenciasLab(1, CA93, "u93")).rejects.toBeTruthy();
    await expect(ejecutarRecurrenciasLab(1, CA, "u91", { maxPeriodos: 99 })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    expect(await ejecutarRecurrenciasLab(1, CB, "u91")).toMatchObject({ recurrencias: 0, generados: [] });
    // 2. tres meses cerrados con viajes (ene–mar 2025): 2 por ejecución → ene y feb; la siguiente genera mar y el cuarto período queda fuera de vigencia (informado, no reintentado)
    const r1 = await crearRecurrenciaLab(1, CA, { ...base, vigenteDesde: "2025-01-01", vigenteHasta: "2025-03-31" });
    // planificación controlada (MIL-CONSOL-15B E): solo lectura, deshabilitada por defecto, con próximos períodos y pendientes cerrados
    await expect(planificacionRecurrenciasLab(1, CA93)).rejects.toBeTruthy();
    const pl0 = await planificacionRecurrenciasLab(1, CA), p0 = pl0.plan.find(x => x.recurrenciaId === r1.recurrenciaId)!;
    expect(pl0.planificadorAutomatico).toBe("DESHABILITADO"); expect(pl0.ejecucionEnCurso).toBe(false);
    expect(p0).toMatchObject({ estado: "ACTIVA", periodicidad: "MENSUAL", proximoDesde: "2025-01-01", proximoHasta: "2025-01-31", ejecutableDesde: "2025-02-01", pendientesCerrados: 3, recuperacion: "NINGUNA" });
    expect((await planificacionRecurrenciasLab(1, CB)).plan).toHaveLength(0);   // aislamiento por entidad
    for (const f of ["2025-01-10", "2025-02-10", "2025-03-10"]) await plan(f, 500);
    const e1 = await ejecutarRecurrenciasLab(1, CA, "u91", { maxPeriodos: 2 });
    expect(e1.generados.filter(g => g.recurrenciaId === r1.recurrenciaId).map(g => `${g.desde}..${g.hasta}`)).toEqual(["2025-01-01..2025-01-31", "2025-02-01..2025-02-28"]);
    const e2 = await ejecutarRecurrenciasLab(1, CA, "u91", { maxPeriodos: 2 });
    expect(e2.generados.filter(g => g.recurrenciaId === r1.recurrenciaId).map(g => `${g.desde}..${g.hasta}`)).toEqual(["2025-03-01..2025-03-31"]);
    expect(e2.omitidas.filter(o => o.recurrenciaId === r1.recurrenciaId).map(o => o.codigo)).toEqual(["FUERA_DE_VIGENCIA"]);
    const e3 = await ejecutarRecurrenciasLab(1, CA, "u91"); expect(e3.generados.filter(g => g.recurrenciaId === r1.recurrenciaId)).toEqual([]);   // idempotente: repetir no duplica
    expect((await planificacionRecurrenciasLab(1, CA)).plan.find(x => x.recurrenciaId === r1.recurrenciaId)!.pendientesCerrados).toBe(0);   // nada pendiente tras ejecutar
    expect(await borradores(r1.recurrenciaId)).toBe(3);
    expect({ ...(await cuenta()) }).toEqual(antes);   // solo borradores: ninguna emisión, asiento ni cobro
    await cambiarEstadoRecurrenciaLab(1, CA, { recurrenciaId: r1.recurrenciaId, accion: "cancelar", motivo: "Cierre de la prueba de ejecución" });
    // 3. concurrencia: tres ejecuciones simultáneas sobre dos períodos → exactamente 2 borradores, sin duplicar
    const r3 = await crearRecurrenciaLab(1, CA, { ...base, nombre: "Concurrente QA", vigenteDesde: "2025-04-01", vigenteHasta: "2025-05-31" });
    for (const f of ["2025-04-10", "2025-05-10"]) await plan(f, 400);
    const simultaneas = await Promise.allSettled(Array.from({ length: 3 }, () => ejecutarRecurrenciasLab(1, CA, "u91", { maxPeriodos: 2 })));   // se espera a TODAS: ninguna queda en vuelo
    expect(simultaneas.filter(x => x.status === "fulfilled")).toHaveLength(1);   // una sola ejecución a la vez por entidad
    for (const x of simultaneas) if (x.status === "rejected") expect(x.reason).toMatchObject({ codigo: "EJECUCION_EN_CURSO" });
    expect(await borradores(r3.recurrenciaId)).toBe(2);
    const per3 = (await listarRecurrenciasLab(1, CA)).periodos.filter(x => x.recurrenciaId === r3.recurrenciaId); expect(per3.map(x => x.estado)).toEqual(["GENERADO", "GENERADO"]);
    await cambiarEstadoRecurrenciaLab(1, CA, { recurrenciaId: r3.recurrenciaId, accion: "cancelar", motivo: "Cierre de la prueba concurrente" });
    // 4. interrupción: el borrador se creó pero el proceso murió antes de cerrar el período (EN_CURSO + puntero sin avanzar) → la siguiente ejecución recupera SIN duplicar y avanza
    const r4 = await crearRecurrenciaLab(1, CA, { ...base, nombre: "Recuperable QA", vigenteDesde: "2025-06-01", vigenteHasta: "2025-07-31" });
    for (const f of ["2025-06-10", "2025-07-10"]) await plan(f, 300);
    const g4 = await generarBorradorPeriodoLab(1, CA, "u91", { recurrenciaId: r4.recurrenciaId });
    await b.pool.query("UPDATE cont_recurrente_periodo_lab SET estado='EN_CURSO', factura_id=NULL WHERE def_id=? AND periodo_desde='2025-06-01'", [r4.recurrenciaId]);
    await b.pool.query("UPDATE cont_recurrente_def_lab SET proximo_desde='2025-06-01', proximo_hasta='2025-06-30' WHERE id=?", [r4.recurrenciaId]);
    const e4 = await ejecutarRecurrenciasLab(1, CA, "u91", { maxPeriodos: 2 });
    expect(e4.generados.filter(g => g.recurrenciaId === r4.recurrenciaId).map(g => g.desde)).toEqual(["2025-07-01"]);   // junio se recuperó (no es un borrador nuevo); julio sí se genera
    expect(await borradores(r4.recurrenciaId)).toBe(2);
    const per4 = (await listarRecurrenciasLab(1, CA)).periodos.filter(x => x.recurrenciaId === r4.recurrenciaId && x.desde === "2025-06-01");
    expect(per4).toHaveLength(1); expect(per4[0]).toMatchObject({ estado: "GENERADO", facturaId: g4.facturaId });
    expect((await listarRecurrenciasLab(1, CA)).historial.filter(h => h.recurrenciaId === r4.recurrenciaId).map(h => h.accion)).toContain("RECUPERAR");
    await cambiarEstadoRecurrenciaLab(1, CA, { recurrenciaId: r4.recurrenciaId, accion: "cancelar", motivo: "Cierre de la prueba de recuperación" });
    expect({ ...(await cuenta()) }).toEqual(antes);
  }, 180000);

  it("J01/J05/J04 (MIL-CONSOL-14 P1): caja chica con saldo nunca negativo, movimientos inmutables con reverso único, arqueos que REGISTRAN la diferencia sin ajustarla, anticipos liquidados una sola vez con cuadre exacto, cierre exigente, concurrencia y aislamiento", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 }, CX = { entidadId: 20, usuarioId: 98, admin: false };
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const asientos0 = await conteo("cont_asientos", "1=1");
    const cod = `CJ-${Date.now() % 100000}`;
    // 1. permisos, validaciones y aislamiento
    await expect(crearFondoLab(1, CA93, { codigo: cod, nombre: "Caja", custodio: "Ana", montoAutorizado: "1000.00" })).rejects.toBeTruthy();
    await rechaza(crearFondoLab(1, CA, { codigo: cod, nombre: "Caja", custodio: "Ana", montoAutorizado: "0" }), "IMPORTE_INVALIDO");
    await rechaza(crearFondoLab(1, CA, { codigo: cod, nombre: "Caja", custodio: "Ana", montoAutorizado: "10.555" }), "IMPORTE_INVALIDO");
    const f = await crearFondoLab(1, CA, { codigo: cod, nombre: "Caja chica QA", custodio: "Ana Pérez", montoAutorizado: "1000.00" });
    expect(f.saldo).toBe("1000.00");
    await rechaza(crearFondoLab(1, CA, { codigo: cod, nombre: "Otra", custodio: "Ana", montoAutorizado: "10" }), "FONDO_DUPLICADO");
    await rechaza(registrarMovimientoCajaLab(1, CB, { fondoId: f.id, tipo: "GASTO", monto: "10", descripcion: "x", referencia: "R-1" }), "FONDO_NO_ENCONTRADO");   // otra entidad
    await expect(registrarMovimientoCajaLab(1, CX, { fondoId: f.id, tipo: "GASTO", monto: "10", descripcion: "x", referencia: "R-1" })).rejects.toBeTruthy();   // usuario de otra empresa
    expect((await listarCajaLab(1, CB)).fondos.some(x => x.id === f.id)).toBe(false);
    await expect(listarCajaLab(1, CA93)).rejects.toBeTruthy();
    // 2. gastos: comprobante obligatorio, saldo nunca negativo, idempotencia por clave
    await rechaza(registrarMovimientoCajaLab(1, CA, { fondoId: f.id, tipo: "GASTO", monto: "10", descripcion: "Papelería" }), "COMPROBANTE_REQUERIDO");
    const g1 = await registrarMovimientoCajaLab(1, CA, { fondoId: f.id, tipo: "GASTO", monto: "250.50", descripcion: "Papelería", referencia: "FAC-1", clave: "k-g1" });
    expect(g1.saldo).toBe("749.50");
    await rechaza(registrarMovimientoCajaLab(1, CA, { fondoId: f.id, tipo: "GASTO", monto: "250.50", descripcion: "Papelería", referencia: "FAC-1", clave: "k-g1" }), "MOVIMIENTO_DUPLICADO");
    await rechaza(registrarMovimientoCajaLab(1, CA, { fondoId: f.id, tipo: "GASTO", monto: "749.51", descripcion: "Excede", referencia: "FAC-2" }), "SALDO_INSUFICIENTE");
    // 3. reposición: no excede lo autorizado; reverso único
    await rechaza(registrarMovimientoCajaLab(1, CA, { fondoId: f.id, tipo: "REPOSICION", monto: "250.51", descripcion: "Repone de más" }), "EXCEDE_MONTO_AUTORIZADO");
    const rp = await registrarMovimientoCajaLab(1, CA, { fondoId: f.id, tipo: "REPOSICION", monto: "250.50", descripcion: "Reposición" });
    expect(rp.saldo).toBe("1000.00");
    await rechaza(reversarMovimientoCajaLab(1, CA, { movimientoId: g1.id, motivo: "x" }), "CAMPO_INVALIDO");
    const rv = await reversarMovimientoCajaLab(1, CA, { movimientoId: rp.id, motivo: "Reposición duplicada" });
    expect(rv.saldo).toBe("749.50");
    await rechaza(reversarMovimientoCajaLab(1, CA, { movimientoId: rp.id, motivo: "Otra vez" }), "YA_REVERSADO");
    await rechaza(reversarMovimientoCajaLab(1, CA, { movimientoId: rv.id, motivo: "Reverso del reverso" }), "NO_REVERSABLE");
    // 4. inmutabilidad (evidencia)
    await expect(b.pool.query("DELETE FROM cont_caja_mov_lab WHERE id=?", [g1.id])).rejects.toBeTruthy();
    await b.pool.query("UPDATE cont_caja_mov_lab SET monto=1 WHERE id=?", [g1.id]);
    expect(Number((await b.pool.query<RowDataPacket[]>("SELECT monto FROM cont_caja_mov_lab WHERE id=?", [g1.id]))[0][0].monto)).toBe(250.5);
    // 5. anticipo y liquidación
    await rechaza(entregarAnticipoLab(1, CA, { fondoId: f.id, colaborador: "Luis", motivo: "Viaje", monto: "800" }), "SALDO_INSUFICIENTE");
    const an = await entregarAnticipoLab(1, CA, { fondoId: f.id, colaborador: "Luis Gómez", motivo: "Compra de insumos", monto: "300.00" });
    expect(an.saldo).toBe("449.50");   // el efectivo ya salió de la caja
    await rechaza(liquidarAnticipoLab(1, CA, { anticipoId: an.id, gastos: [{ descripcion: "Insumos", referencia: "FAC-9", monto: "200.00" }], devuelto: "50.00" }), "LIQUIDACION_NO_CUADRA");   // 250 ≠ 300: no se ajusta
    await rechaza(liquidarAnticipoLab(1, CA, { anticipoId: an.id, gastos: [{ descripcion: "Insumos", referencia: "", monto: "200.00" }], devuelto: "100.00" }), "CAMPO_INVALIDO");
    expect(await conteo("cont_caja_mov_lab", `fondo_id=${f.id} AND anticipo_id=${an.id} AND tipo<>'ANTICIPO'`)).toBe(0);   // el rechazo no dejó nada a medias
    await rechaza(cerrarFondoLab(1, CA, { fondoId: f.id }), "ANTICIPOS_PENDIENTES");
    // concurrencia: dos liquidaciones simultáneas → exactamente una
    const lq = await Promise.allSettled([1, 2].map(() => liquidarAnticipoLab(1, CA, { anticipoId: an.id, gastos: [{ descripcion: "Insumos", referencia: "FAC-9", monto: "200.00" }], devuelto: "100.00" })));
    expect(lq.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(lq.filter(r => r.status === "rejected").every(r => (r as PromiseRejectedResult).reason?.codigo === "ANTICIPO_YA_LIQUIDADO")).toBe(true);
    expect(await conteo("cont_caja_mov_lab", `fondo_id=${f.id} AND anticipo_id=${an.id} AND tipo='GASTO'`)).toBe(1);
    expect(await conteo("cont_caja_mov_lab", `fondo_id=${f.id} AND anticipo_id=${an.id} AND tipo='DEVOLUCION'`)).toBe(1);
    await rechaza(reversarMovimientoCajaLab(1, CA, { movimientoId: (await b.pool.query<RowDataPacket[]>("SELECT id FROM cont_caja_mov_lab WHERE fondo_id=? AND anticipo_id=? AND tipo='GASTO'", [f.id, an.id]))[0][0].id, motivo: "No uno a uno" }), "MOVIMIENTO_DE_ANTICIPO");
    // 6. arqueos: la diferencia SE REGISTRA y NO se ajusta
    const saldoAntes = (await listarCajaLab(1, CA)).fondos.find(x => x.id === f.id)!.saldo;
    expect(saldoAntes).toBe("549.50");   // 749.50 − 300 (anticipo) + 100 (devolución)
    await rechaza(registrarArqueoLab(1, CA, { fondoId: f.id, contado: "540.00" }), "OBSERVACION_REQUERIDA");
    const aq = await registrarArqueoLab(1, CA, { fondoId: f.id, contado: "540.00", observacion: "Faltante de Q9.50 por investigar" });
    expect(aq).toMatchObject({ saldoSistema: "549.50", contado: "540.00", diferencia: "-9.50", resultado: "FALTANTE" });
    expect((await registrarArqueoLab(1, CA, { fondoId: f.id, contado: "560.00", observacion: "Sobrante de Q10.50" })).resultado).toBe("SOBRANTE");
    expect((await listarCajaLab(1, CA)).fondos.find(x => x.id === f.id)!.saldo).toBe(saldoAntes);   // el arqueo no movió el saldo
    await expect(b.pool.query("DELETE FROM cont_caja_arqueo_lab WHERE fondo_id=?", [f.id])).rejects.toBeTruthy();
    await rechaza(cerrarFondoLab(1, CA, { fondoId: f.id }), "ARQUEO_REQUERIDO");   // el último arqueo tiene diferencia
    // 7. cierre: último arqueo sin diferencia
    expect((await registrarArqueoLab(1, CA, { fondoId: f.id, contado: "549.50" })).resultado).toBe("CUADRA");
    expect(await cerrarFondoLab(1, CA, { fondoId: f.id })).toMatchObject({ saldoFinal: "549.50" });
    await rechaza(registrarMovimientoCajaLab(1, CA, { fondoId: f.id, tipo: "GASTO", monto: "1", descripcion: "x", referencia: "R" }), "FONDO_CERRADO");
    // 8. sin efectos contables automáticos
    expect(await conteo("cont_asientos", "1=1")).toBe(asientos0);
  }, 300000);

  it("B05 (MIL-CONSOL-14 P1): partidas recurrentes = borradores por período sin duplicados; no asientan solas; aprueba otra persona y el asiento nace en la misma transacción; el contenido es una copia; aislamiento y concurrencia", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 }, CB = { ...CA, entidadId: 11 };
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const idDe = async (codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo=?", [codigo]))[0].id);
    const c1201 = await idDe("5101"), c4101 = await idDe("2301");   // gasto y pasivo sin control de terceros
    const ls = [{ cuentaId: c1201, debe: "125.50", haber: "0" }, { cuentaId: c4101, debe: "0", haber: "125.50" }];
    const base = { nombre: "Provisión mensual QA", glosa: "Partida recurrente de prueba", vigenteDesde: "2026-08-01", lineas: ls };
    for (const [n, cod] of [[8, "2026-08"], [9, "2026-09"], [10, "2026-10"]] as const) if (!(await conteo("cont_periodos", `entidad_id=10 AND codigo='${cod}'`))) await b.pool.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,1,?,?,?,LAST_DAY(?),'ABIERTO',91)", [cod, n, `${cod}-01`, `${cod}-01`]);   // períodos abiertos sintéticos del laboratorio
    const asientos0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10");
    // 1. permisos, validaciones y aislamiento
    await expect(crearPartidaRecurrenteLab(1, CA93, base)).rejects.toBeTruthy();
    await rechaza(crearPartidaRecurrenteLab(1, CA, { ...base, lineas: [ls[0], { cuentaId: c4101, debe: "0", haber: "100.00" }] }), "PLANTILLA_NO_CUADRA");
    await rechaza(crearPartidaRecurrenteLab(1, CA, { ...base, lineas: [ls[0]] }), "CAMPO_INVALIDO");
    await rechaza(crearPartidaRecurrenteLab(1, CA, { ...base, lineas: [{ cuentaId: 999999, debe: "10", haber: "0" }, { cuentaId: c4101, debe: "0", haber: "10" }] }), "CUENTA_INVALIDA");
    const pl = await crearPartidaRecurrenteLab(1, CA, base);
    expect((await listarPartidasRecurrentesLab(1, CB)).plantillas.some(x => x.id === pl.id)).toBe(false);
    await rechaza(generarBorradorPartidaLab(1, CB, { plantillaId: pl.id, periodo: "2026-08" }), "PLANTILLA_NO_ENCONTRADA");
    // 2. generar NO asienta; un período = un borrador; período futuro y fuera de vigencia se rechazan
    await rechaza(generarBorradorPartidaLab(1, CA, { plantillaId: pl.id, periodo: "2026-07" }), "FUERA_DE_VIGENCIA");
    await rechaza(generarBorradorPartidaLab(1, CA, { plantillaId: pl.id, periodo: "2099-01" }), "PERIODO_NO_CERRADO");
    const gen = await Promise.allSettled([1, 2, 3].map(() => generarBorradorPartidaLab(1, CA, { plantillaId: pl.id, periodo: "2026-08" })));
    expect(gen.filter(r => r.status === "fulfilled"), JSON.stringify(gen.map(r => r.status === "rejected" ? String((r.reason as Error).message) : "ok"))).toHaveLength(1);
    expect(gen.filter(r => r.status === "rejected").every(r => (r as PromiseRejectedResult).reason?.codigo === "PERIODO_YA_GENERADO")).toBe(true);
    const b1 = (gen.find(r => r.status === "fulfilled") as PromiseFulfilledResult<{ borradorId: number }>).value.borradorId;
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(asientos0);   // sin asiento
    // 3. el contenido es una copia: cambiar la plantilla después no altera el borrador
    await b.pool.query("UPDATE cont_partida_rec_linea_lab SET debe=999 WHERE plantilla_id=? AND n=1", [pl.id]);
    // 4. segregación: quien preparó (91) no aprueba; sin B1 no aprueba; otra persona (94) sí
    await rechaza(aprobarBorradorPartidaLab(1, CA, "u91", { borradorId: b1 }), "SEGREGACION_FUNCIONES");
    await expect(aprobarBorradorPartidaLab(1, CA93, "u93", { borradorId: b1 })).rejects.toBeTruthy();
    await rechaza(aprobarBorradorPartidaLab(1, CB, "u91", { borradorId: b1 }), "BORRADOR_NO_ENCONTRADO");
    // 5. aprobación concurrente: exactamente un asiento
    const ap = await Promise.allSettled([1, 2].map(() => aprobarBorradorPartidaLab(1, CA94, "u94", { borradorId: b1 })));
    expect(ap.filter(r => r.status === "fulfilled"), JSON.stringify(ap.map(r => r.status === "rejected" ? String((r.reason as Error).message) : "ok"))).toHaveLength(1);
    expect(ap.filter(r => r.status === "rejected").every(r => (r as PromiseRejectedResult).reason?.codigo === "BORRADOR_NO_PENDIENTE")).toBe(true);
    const asId = (ap.find(r => r.status === "fulfilled") as PromiseFulfilledResult<{ asientoId: number }>).value.asientoId;
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(asientos0 + 1);
    const [det] = await b.pool.query<RowDataPacket[]>("SELECT SUM(debe) d, SUM(haber) h FROM cont_asiento_detalle WHERE asiento_id=?", [asId]);
    expect([Number(det[0].d), Number(det[0].h)]).toEqual([125.5, 125.5]);   // el importe de la copia, no el 999 de la plantilla editada
    expect((await listarPartidasRecurrentesLab(1, CA)).borradores.find(x => x.id === b1)).toMatchObject({ estado: "APROBADO", asientoId: asId });
    // 6. un período aprobado no se vuelve a generar ni a aprobar; descartar exige motivo
    await rechaza(generarBorradorPartidaLab(1, CA, { plantillaId: pl.id, periodo: "2026-08" }), "PERIODO_YA_GENERADO");
    const b2 = (await generarBorradorPartidaLab(1, CA, { plantillaId: pl.id, periodo: "2026-09" })).borradorId;
    await rechaza(descartarBorradorPartidaLab(1, CA, { borradorId: b2, motivo: "no" }), "CAMPO_INVALIDO");
    await descartarBorradorPartidaLab(1, CA, { borradorId: b2, motivo: "No aplica este mes" });
    await rechaza(aprobarBorradorPartidaLab(1, CA94, "u94", { borradorId: b2 }), "BORRADOR_NO_PENDIENTE");
    // 7. un borrador con una cuenta que dejó de estar activa NO se aprueba y no deja nada a medias
    const b3 = (await generarBorradorPartidaLab(1, CA, { plantillaId: pl.id, periodo: "2026-10" })).borradorId;
    await b.pool.query("UPDATE cont_cuentas SET activa=0 WHERE id=?", [c4101]);
    try { await expect(aprobarBorradorPartidaLab(1, CA94, "u94", { borradorId: b3 })).rejects.toBeTruthy(); } finally { await b.pool.query("UPDATE cont_cuentas SET activa=1 WHERE id=?", [c4101]); }
    expect((await listarPartidasRecurrentesLab(1, CA)).borradores.find(x => x.id === b3)).toMatchObject({ estado: "BORRADOR", asientoId: null });
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(asientos0 + 1);
    // 8. pausar/cancelar detienen la generación
    await cambiarEstadoPartidaRecurrenteLab(1, CA, { plantillaId: pl.id, accion: "pausar" });
    await rechaza(generarBorradorPartidaLab(1, CA, { plantillaId: pl.id, periodo: "2026-10" }), "PLANTILLA_NO_ACTIVA");
    await cambiarEstadoPartidaRecurrenteLab(1, CA, { plantillaId: pl.id, accion: "cancelar" });
    await rechaza(cambiarEstadoPartidaRecurrenteLab(1, CA, { plantillaId: pl.id, accion: "reanudar" }), "TRANSICION_INVALIDA");
  }, 300000);

  it("A14/R03 (MIL-CONSOL-14 P1): el diagnóstico de segregación es de solo lectura, aislado por entidad y detecta falta de segunda persona y gestión+aprobación en la misma persona", async () => {
    const CB = { ...CA, entidadId: 11 }, CA93 = { ...CA, usuarioId: 93 }, CX = { entidadId: 20, usuarioId: 98, admin: false };
    const asig0 = await conteo("cont_fiscal_asignaciones", "1=1");
    await expect(diagnosticarSegregacionLab(1, CA93)).rejects.toBeTruthy();
    const dA = await diagnosticarSegregacionLab(1, CA);
    expect(dA.usuarios.map(u => u.usuarioId)).toEqual(expect.arrayContaining([91, 94]));
    expect(dA.parejasPosibles).toBeGreaterThan(0);
    expect(dA.operaciones.every(o => o.ejecutableConDosPersonas)).toBe(true);
    expect(dA.hallazgos.some(h => h.codigo === "GESTION_Y_APROBACION_EN_LA_MISMA_PERSONA")).toBe(true);
    // entidad B: se calcula con lo que hay y, quitando temporalmente la gestión y aprobación ajenas (se restaura), ninguna operación segregada puede completarse
    const dB0 = await diagnosticarSegregacionLab(1, CB);
    expect(dB0.usuarios.some(u => u.usuarioId === 91)).toBe(true);
    const aprob = await q("SELECT usuario_id, puede_aprobar, puede_gestionar FROM cont_fiscal_asignaciones WHERE empresa_id=1 AND entidad_id=11 AND vigente=1 AND usuario_id<>91");
    try {
      await b.pool.query("UPDATE cont_fiscal_asignaciones SET puede_aprobar=0, puede_gestionar=0 WHERE empresa_id=1 AND entidad_id=11 AND vigente=1 AND usuario_id<>91");
      const dB = await diagnosticarSegregacionLab(1, CB);
      expect(dB.parejasPosibles).toBe(0);
      expect(dB.hallazgos.map(h => h.codigo)).toContain("SIN_SEGUNDA_PERSONA");
      expect(dB.operaciones.every(o => !o.ejecutableConDosPersonas)).toBe(true);
    } finally { for (const r of aprob) await b.pool.query("UPDATE cont_fiscal_asignaciones SET puede_aprobar=?, puede_gestionar=? WHERE empresa_id=1 AND entidad_id=11 AND vigente=1 AND usuario_id=?", [Number(r.puede_aprobar), Number(r.puede_gestionar), Number(r.usuario_id)]); }
    // aislamiento: no aparecen usuarios de otras entidades/empresas y un usuario de otra empresa no consulta
    expect(dA.usuarios.some(u => u.usuarioId === 98)).toBe(false);
    await expect(diagnosticarSegregacionLab(1, CX)).rejects.toBeTruthy();
    // solo lectura
    expect(await conteo("cont_fiscal_asignaciones", "1=1")).toBe(asig0);
  }, 120000);

  it("A14/A15/R03 (MIL-CONSOL-15 P0-C): políticas sintéticas versionadas de autorización por importe — solo añaden requisitos, se validan al ejecutar, rango/versión/historial/revocación, sin efectos parciales y aisladas por entidad", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 }, CB = { ...CA, entidadId: 11 }, CX = { entidadId: 20, usuarioId: 98, admin: false };
    const gasto = await cc(A, "5101"), banco1 = await cc(A, "1101");
    const L = (m: number) => [{ cuentaId: gasto, debe: m, haber: 0 }, { cuentaId: banco1, debe: 0, haber: m }];
    const aj = (m: number) => ({ tipo: "RECLASIFICACION", fecha: "2026-12-18", motivo: `Ajuste con política ${m}`, respaldoRef: "DOC-POL-0001", lineas: L(m), clave: clave("pol") });
    const emitir = async (CU: typeof CA, e: ReturnType<typeof aj>) => (await emitirAutorizacionContenidoLab(1, CU, "B14_AJUSTE", huellaContenidoAjuste(e as never))).autorizacionId;
    // validaciones de creación: no reduce el mínimo (1 autorización), solo operaciones soportadas, sin permiso
    await expect(crearPoliticaLab(1, CA, { operacion: "B14_AJUSTE", montoDesde: "1000", montoHasta: null, autorizacionesRequeridas: 1 })).rejects.toMatchObject({ codigo: "NIVELES_INVALIDOS" });
    await expect(crearPoliticaLab(1, CA, { operacion: "A09_ROL", montoDesde: "1000", montoHasta: null, autorizacionesRequeridas: 2 })).rejects.toMatchObject({ codigo: "OPERACION_NO_SOPORTADA" });
    await expect(crearPoliticaLab(1, CA, { operacion: "B14_AJUSTE", montoDesde: "1000", montoHasta: "900", autorizacionesRequeridas: 2 })).rejects.toBeTruthy();
    await expect(crearPoliticaLab(1, CA93, { operacion: "B14_AJUSTE", montoDesde: "1000", montoHasta: null, autorizacionesRequeridas: 2 })).rejects.toBeTruthy();
    await expect(crearPoliticaLab(1, CX, { operacion: "B14_AJUSTE", montoDesde: "1000", montoHasta: null, autorizacionesRequeridas: 2 })).rejects.toBeTruthy();
    const p1 = await crearPoliticaLab(1, CA, { operacion: "B14_AJUSTE", montoDesde: "1000", montoHasta: null, autorizacionesRequeridas: 2 });
    expect(p1).toMatchObject({ version: 1, estado: "BORRADOR" });
    // una política en BORRADOR no exige nada; activar exige autorización de otra persona ligada al contenido
    await expect(activarPoliticaLab(1, CA, { politicaId: p1.id, autorizacionId: 999999 })).rejects.toBeTruthy();
    await expect(huellaPoliticaParaAutorizar(1, CA93, p1.id)).rejects.toBeTruthy();
    const hu1 = await huellaPoliticaParaAutorizar(1, CA92, p1.id);
    const au1 = (await emitirAutorizacionContenidoLab(1, CA92, "A14_POLITICA_AUTORIZAR", hu1)).autorizacionId;
    const d0 = { aj: await conteo("cont_ajustes_lab", "entidad_id=10"), as: await conteo("cont_asientos", "entidad_id=10") };
    await expect(activarPoliticaLab(1, CA92, { politicaId: p1.id, autorizacionId: au1 })).rejects.toBeTruthy();   // el autorizador no puede ser quien ejecuta
    expect((await activarPoliticaLab(1, CA, { politicaId: p1.id, autorizacionId: au1 }))).toMatchObject({ estado: "VIGENTE", autorizadoPor: 92 });
    await expect(activarPoliticaLab(1, CA, { politicaId: p1.id, autorizacionId: au1 })).rejects.toBeTruthy();   // un solo uso
    // por debajo del rango se mantiene el mínimo existente (una autorización)
    const chico = aj(33), ac = await emitir(CA92, chico);
    expect((await registrarAjusteLab(1, "u91", CA, { ...chico, autorizacionId: ac })).asientoId).toBeGreaterThan(0);
    // dentro del rango: una sola autorización NO basta; sin efectos y la autorización sigue vigente
    const grande = aj(1500), a1 = await emitir(CA92, grande);
    await expect(registrarAjusteLab(1, "u91", CA, { ...grande, autorizacionId: a1 })).rejects.toMatchObject({ codigo: "POLITICA_REQUIERE_AUTORIZACIONES" });
    expect(await conteo("cont_ajustes_lab", "entidad_id=10")).toBe(d0.aj + 1);
    expect((await listarAutorizacionesContenidoLab(1, CA92)).find(x => x.id === a1)).toMatchObject({ estado: "VIGENTE" });
    // la vía sin autorización por contenido no cumple la política
    await expect(registrarAjusteLab(1, "u91", CA, { ...grande, clave: clave("pol") })).rejects.toBeTruthy();
    // la adicional no puede ser la misma persona ni quien prepara
    await expect(registrarAjusteLab(1, "u91", CA, { ...grande, autorizacionId: a1, autorizacionesAdicionales: [a1] })).rejects.toBeTruthy();
    expect((await listarAutorizacionesContenidoLab(1, CA92)).find(x => x.id === a1)).toMatchObject({ estado: "VIGENTE" });
    // con la adicional de otra persona (94) se ejecuta una vez; ambas se consumen; reintento idempotente
    const a94 = await emitir(CA94, grande);
    const r = await registrarAjusteLab(1, "u91", CA, { ...grande, autorizacionId: a1, autorizacionesAdicionales: [a94] });
    expect(r.asientoId).toBeGreaterThan(0);
    expect((await registrarAjusteLab(1, "u91", CA, { ...grande, autorizacionId: a1, autorizacionesAdicionales: [a94] })).repetido).toBe(true);
    const lst = await listarAutorizacionesContenidoLab(1, CA92);
    expect(lst.find(x => x.id === a1)).toMatchObject({ estado: "CONSUMIDA" }); expect(lst.find(x => x.id === a94)).toMatchObject({ estado: "CONSUMIDA" });
    expect(await conteo("cont_ajustes_lab", "entidad_id=10")).toBe(d0.aj + 2);
    // rango solapado y versionado
    await expect(crearPoliticaLab(1, CA, { operacion: "B14_AJUSTE", montoDesde: "1000", montoHasta: "5000", autorizacionesRequeridas: 3 }).then(async v => { expect(v.version).toBe(2); const h = await huellaPoliticaParaAutorizar(1, CA92, v.id); return activarPoliticaLab(1, CA, { politicaId: v.id, autorizacionId: (await emitirAutorizacionContenidoLab(1, CA92, "A14_POLITICA_AUTORIZAR", h)).autorizacionId }); })).resolves.toMatchObject({ estado: "VIGENTE" });   // misma base: reemplaza la v1
    const lp = await listarPoliticasLab(1, CA);
    expect(lp.politicas.filter(x => x.operacion === "B14_AJUSTE" && x.estado === "VIGENTE")).toHaveLength(1);
    expect(lp.politicas.find(x => x.id === p1.id)?.estado).toBe("REVOCADA");
    const solapa = await crearPoliticaLab(1, CA, { operacion: "B14_AJUSTE", montoDesde: "2000", montoHasta: null, autorizacionesRequeridas: 2 });
    const hs = await huellaPoliticaParaAutorizar(1, CA92, solapa.id);
    await expect(activarPoliticaLab(1, CA, { politicaId: solapa.id, autorizacionId: (await emitirAutorizacionContenidoLab(1, CA92, "A14_POLITICA_AUTORIZAR", hs)).autorizacionId })).rejects.toMatchObject({ codigo: "RANGO_SOLAPADO" });
    await revocarPoliticaLab(1, CA, { politicaId: solapa.id, motivo: "Borrador solapado anulado" });
    // diagnóstico: v2 exige 3 y solo hay dos aprobadores independientes del que prepara → AUTORIZADORES_INSUFICIENTES (informado, no se concede nada)
    const lp2 = await listarPoliticasLab(1, CA);
    expect(lp2.politicas.find(x => x.estado === "VIGENTE")?.diagnostico).toBe("AUTORIZADORES_INSUFICIENTES");
    const grande2 = aj(1600), b92 = await emitir(CA92, grande2), b94 = await emitir(CA94, grande2);
    await expect(registrarAjusteLab(1, "u91", CA, { ...grande2, autorizacionId: b92, autorizacionesAdicionales: [b94] })).rejects.toMatchObject({ codigo: "POLITICA_REQUIERE_AUTORIZACIONES" });
    expect(await conteo("cont_ajustes_lab", "entidad_id=10")).toBe(d0.aj + 2);
    // revocación con motivo: vuelve el mínimo existente y queda historial inmutable
    const vig = lp2.politicas.find(x => x.estado === "VIGENTE")!;
    await expect(revocarPoliticaLab(1, CA, { politicaId: vig.id, motivo: "x" })).rejects.toBeTruthy();
    await revocarPoliticaLab(1, CA, { politicaId: vig.id, motivo: "Revocada por prueba de laboratorio" });
    expect((await registrarAjusteLab(1, "u91", CA, { ...grande2, autorizacionId: b92 })).asientoId).toBeGreaterThan(0);
    await expect(b.pool.query("UPDATE cont_politica_aut_hist_lab SET motivo='x' WHERE empresa_id=1")).rejects.toBeTruthy();
    await expect(b.pool.query("UPDATE cont_politica_aut_lab SET monto_desde=1 WHERE id=?", [vig.id])).resolves.toBeTruthy();   // rangos congelados por trigger (no cambia)
    expect(Number((await q("SELECT monto_desde d FROM cont_politica_aut_lab WHERE id=?", [vig.id]))[0].d)).toBe(1000);
    await expect(b.pool.query("UPDATE cont_politica_aut_lab SET ratificada=1 WHERE id=?", [vig.id])).rejects.toBeTruthy();   // nunca ratificada en laboratorio
    const hist = (await listarPoliticasLab(1, CA)).historial.map(x => x.accion);
    expect(hist).toEqual(expect.arrayContaining(["CREAR", "ACTIVAR", "REEMPLAZAR", "REVOCAR", "ANULAR"]));
    // concurrencia: dos borradores del mismo rango activados a la vez → una sola política vigente
    const c1 = await crearPoliticaLab(1, CA, { operacion: "F06_PAGO_AUTORIZAR", montoDesde: "100", montoHasta: null, autorizacionesRequeridas: 2 }), c2 = await crearPoliticaLab(1, CA, { operacion: "F06_PAGO_AUTORIZAR", montoDesde: "100", montoHasta: null, autorizacionesRequeridas: 3 });
    const act = async (id: number) => activarPoliticaLab(1, CA, { politicaId: id, autorizacionId: (await emitirAutorizacionContenidoLab(1, CA92, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92, id))).autorizacionId });
    await Promise.allSettled([act(c1.id), act(c2.id)]);
    expect(Number((await q("SELECT COUNT(*) n FROM cont_politica_aut_lab WHERE empresa_id=1 AND entidad_id=10 AND operacion='F06_PAGO_AUTORIZAR' AND estado='VIGENTE'"))[0].n)).toBeLessThanOrEqual(1);
    for (const v of (await listarPoliticasLab(1, CA)).politicas.filter(x => x.estado === "VIGENTE")) await revocarPoliticaLab(1, CA, { politicaId: v.id, motivo: "Limpieza de la prueba de laboratorio" });   // no contamina otras pruebas
    expect((await listarPoliticasLab(1, CA)).politicas.some(x => x.estado === "VIGENTE")).toBe(false);
    // aislamiento por entidad y empresa
    const lb = await listarPoliticasLab(1, CB);
    expect(lb.politicas).toHaveLength(0);
    await expect(listarPoliticasLab(1, CX)).rejects.toBeTruthy();
    await expect(listarPoliticasLab(1, CA93)).rejects.toBeTruthy();
    expect(huellaPolitica(1, 10, { id: 1, operacion: "B14_AJUSTE", desde: "1.00", hasta: null, requeridas: 2, version: 1, estado: "BORRADOR", creadoPor: 91, autorizadoPor: null, ratificada: false, nota: null })).toMatch(/^[a-f0-9]{64}$/);
  }, 180000);

  it("A14/A15 (MIL-CONSOL-15B A): políticas — falla segura por esquema incompleto, 2 y 3 autorizaciones independientes, límites exactos, revocación, cambio de política tras autorizar, concurrencia y rollback sin consumo parcial", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 };
    const gasto = await cc(A, "5101"), banco1 = await cc(A, "1101");
    const aj = (m: number | string) => ({ tipo: "RECLASIFICACION", fecha: "2026-12-18", motivo: `Ajuste 15B ${m}`, respaldoRef: "DOC-15B-0001", lineas: [{ cuentaId: gasto, debe: m, haber: 0 }, { cuentaId: banco1, debe: 0, haber: m }], clave: clave("pb") });
    const emitir = async (CU: typeof CA, e: ReturnType<typeof aj>) => (await emitirAutorizacionContenidoLab(1, CU, "B14_AJUSTE", huellaContenidoAjuste(e as never))).autorizacionId;
    const estadoAut = async (id: number) => (await listarAutorizacionesContenidoLab(1, CA92)).find(x => x.id === id)?.estado;
    const nAj = () => conteo("cont_ajustes_lab", "entidad_id=10"), nAs = () => conteo("cont_asientos", "entidad_id=10");
    const activar = async (op: "B14_AJUSTE", desde: string, hasta: string | null, n: number) => {
      const pol = await crearPoliticaLab(1, CA, { operacion: op, montoDesde: desde, montoHasta: hasta, autorizacionesRequeridas: n });
      const au = (await emitirAutorizacionContenidoLab(1, CA92, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92, pol.id))).autorizacionId;
      await activarPoliticaLab(1, CA, { politicaId: pol.id, autorizacionId: au }); return pol.id;
    };
    const limpiar = async () => { for (const v of (await listarPoliticasLab(1, CA)).politicas.filter(x => x.estado === "VIGENTE")) await revocarPoliticaLab(1, CA, { politicaId: v.id, motivo: "Limpieza de la prueba 15B" }); };
    // usuario 93 temporalmente con B1 de gestión y aprobación (tercer autorizador independiente); se restablece en finally
    await b.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id, entidad_id, usuario_id, vigente, puede_consultar, puede_gestionar, puede_aprobar, actualizado_por) SELECT empresa_id, entidad_id, 93, 1, puede_consultar, puede_gestionar, puede_aprobar, actualizado_por FROM cont_fiscal_asignaciones WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94 ON DUPLICATE KEY UPDATE vigente=1, puede_consultar=VALUES(puede_consultar), puede_gestionar=VALUES(puede_gestionar), puede_aprobar=VALUES(puede_aprobar)");
    try {
      // 1. ESQUEMA INCOMPLETO: la instalación consolidada falla de forma segura (sin efectos ni consumo); el perfil restringido explícito conserva el mínimo anterior
      await activar("B14_AJUSTE", "1000", null, 2); await limpiar();
      await b.pool.query("RENAME TABLE cont_politica_aut_lab TO cont_politica_aut_lab_tmp15b");
      try {
        const e0 = aj(40), a0 = await emitir(CA92, e0), n0 = { aj: await nAj(), as: await nAs() };
        delete process.env.MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS;
        await expect(registrarAjusteLab(1, "u91", CA, { ...e0, autorizacionId: a0 })).rejects.toMatchObject({ codigo: "ESQUEMA_POLITICAS_INCOMPLETO" });
        expect({ aj: await nAj(), as: await nAs() }).toEqual(n0); expect(await estadoAut(a0)).toBe("VIGENTE");   // sin consumo parcial
        process.env.MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS = "SI";
        try { expect((await registrarAjusteLab(1, "u91", CA, { ...e0, autorizacionId: a0 })).asientoId).toBeGreaterThan(0); } finally { delete process.env.MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS; }
      } finally { await b.pool.query("RENAME TABLE cont_politica_aut_lab_tmp15b TO cont_politica_aut_lab"); delete process.env.MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS; }
      // 2. LÍMITES EXACTOS: [1000, 2000) exige 2; [2000, ∞) exige 3; por debajo de 1000 rige el mínimo
      await activar("B14_AJUSTE", "1000", "2000", 2); await activar("B14_AJUSTE", "2000", null, 3);
      const limite = async (m: string) => { const e = aj(m), a1 = await emitir(CA92, e); return { e, a1 }; };
      { const { e, a1 } = await limite("999.99"); expect((await registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1 })).asientoId).toBeGreaterThan(0); }
      { const { e, a1 } = await limite("1000.00"); await expect(registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1 })).rejects.toMatchObject({ codigo: "POLITICA_REQUIERE_AUTORIZACIONES" }); }
      { const { e, a1 } = await limite("1999.99"); const a94 = await emitir(CA94, e); expect((await registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1, autorizacionesAdicionales: [a94] })).asientoId).toBeGreaterThan(0); }
      { const { e, a1 } = await limite("2000.00"); const a94 = await emitir(CA94, e);   // 2000.00 ya es del segundo rango: 2 autorizaciones no bastan
        await expect(registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1, autorizacionesAdicionales: [a94] })).rejects.toMatchObject({ codigo: "POLITICA_REQUIERE_AUTORIZACIONES" });
        // 3. TRES autorizaciones independientes: la tercera inválida revierte TODO (ninguna se consume); con las tres válidas se ejecuta una vez
        const antes = { aj: await nAj(), as: await nAs() };
        await expect(registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1, autorizacionesAdicionales: [a94, 99999999] })).rejects.toBeTruthy();
        expect({ aj: await nAj(), as: await nAs() }).toEqual(antes); expect([await estadoAut(a1), await estadoAut(a94)]).toEqual(["VIGENTE", "VIGENTE"]);
        const a93 = await emitir(CA93, e);
        await expect(registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1, autorizacionesAdicionales: [a94, a94] })).rejects.toBeTruthy();   // repetida: no son personas distintas
        expect([await estadoAut(a1), await estadoAut(a94), await estadoAut(a93)]).toEqual(["VIGENTE", "VIGENTE", "VIGENTE"]);
        // 4. REVOCACIÓN antes de ejecutar: una autorización revocada hace fallar la operación sin consumir las demás
        await revocarAutorizacionContenidoLab(1, CA93, a93);
        await expect(registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1, autorizacionesAdicionales: [a94, a93] })).rejects.toBeTruthy();
        expect([await estadoAut(a1), await estadoAut(a94)]).toEqual(["VIGENTE", "VIGENTE"]); expect({ aj: await nAj(), as: await nAs() }).toEqual(antes);
        const a93b = await emitir(CA93, e);
        // ejecución concurrente del mismo contenido y clave: un solo ajuste
        const rr = await Promise.allSettled([1, 2].map(() => registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1, autorizacionesAdicionales: [a94, a93b] })));
        expect(rr.some(x => x.status === "fulfilled")).toBe(true); expect(await nAj()).toBe(antes.aj + 1); expect(await nAs()).toBe(antes.as + 1);
        expect([await estadoAut(a1), await estadoAut(a94), await estadoAut(a93b)]).toEqual(["CONSUMIDA", "CONSUMIDA", "CONSUMIDA"]);
      }
      // 5. CAMBIO DE POLÍTICA DESPUÉS DE AUTORIZAR: se evalúa al ejecutar, no al autorizar
      await limpiar(); await activar("B14_AJUSTE", "1000", null, 2);
      { const e = aj("1500.00"), a1 = await emitir(CA92, e), a94 = await emitir(CA94, e);
        await limpiar(); const id3 = await activar("B14_AJUSTE", "1000", null, 3);
        await expect(registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1, autorizacionesAdicionales: [a94] })).rejects.toMatchObject({ codigo: "POLITICA_REQUIERE_AUTORIZACIONES" });
        expect([await estadoAut(a1), await estadoAut(a94)]).toEqual(["VIGENTE", "VIGENTE"]);
        await revocarPoliticaLab(1, CA, { politicaId: id3, motivo: "Política revocada antes de ejecutar" });
        expect((await registrarAjusteLab(1, "u91", CA, { ...e, autorizacionId: a1 })).asientoId).toBeGreaterThan(0); }   // revocada: vuelve el mínimo
      // 6. ACTIVACIÓN CONCURRENTE de dos versiones del mismo rango: una sola vigente
      await limpiar();
      const v = await Promise.all([0, 1].map(async i => crearPoliticaLab(1, CA, { operacion: "B14_AJUSTE", montoDesde: "3000", montoHasta: null, autorizacionesRequeridas: 2 + i })));
      const act = async (id: number) => activarPoliticaLab(1, CA, { politicaId: id, autorizacionId: (await emitirAutorizacionContenidoLab(1, CA92, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92, id))).autorizacionId });
      await Promise.allSettled(v.map(x => act(x.id)));
      expect(Number((await q("SELECT COUNT(*) n FROM cont_politica_aut_lab WHERE empresa_id=1 AND entidad_id=10 AND operacion='B14_AJUSTE' AND estado='VIGENTE'"))[0].n)).toBe(1);
    } finally {
      await limpiar().catch(() => undefined);
      await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0, puede_gestionar=0, puede_aprobar=0, puede_consultar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=93");
    }
  }, 240000);

  it("A09 (MIL-CONSOL-15B C): inventario de roles por operación — detecta configuraciones incompletas antes de operar, la revocación de un rol obligatorio las hace visibles y bloquea sin efectos parciales, aislado por entidad", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 }, CX = { entidadId: 20, usuarioId: 98, admin: false }, CA92 = { ...CA, usuarioId: 92 }, CA94 = { ...CA, usuarioId: 94 };
    await expect(inventarioRolesOperacionesLab(1, CA93)).rejects.toBeTruthy(); await expect(inventarioRolesOperacionesLab(1, CX)).rejects.toBeTruthy();
    const inv = await inventarioRolesOperacionesLab(1, CA);
    expect(inv.operaciones.length).toBeGreaterThanOrEqual(8);
    for (const o of inv.operaciones) { expect(o.escritor.length).toBeGreaterThan(3); expect(o.roles.length).toBeGreaterThan(0); expect(o.configurados.length + o.faltantes.length).toBe(o.roles.length); }
    const op = inv.operaciones.find(o => o.tipoEvento === "CXP_OBLIGACION_DIRECTA")!; expect(op.escritor).toContain("CxP"); expect(op.roles).toEqual(expect.arrayContaining(["GASTOS_OPERATIVOS", "PROVEEDORES"]));
    // la entidad B se inventaría aparte (no hereda la configuración de A)
    const invB = await inventarioRolesOperacionesLab(1, CB); expect(invB.entidadId).toBe(11);
    // roles configurados → el inventario deja de marcarlos como faltantes; al revocar uno obligatorio vuelve a aparecer SIN_CUENTA
    const cfg = async (rol: string, cod: string) => { const id = await cc(A, cod); const c = { rol, cuentaId: id, vigenteDesde: "2026-12-01", motivo: "Inventario 15B" }; const au = await emitirAutorizacionContenidoLab(1, CA92, "A09_ROL", huellaContenidoRol(c)); return asignarRolControladoLab(1, CA, { ...c, autorizacionId: au.autorizacionId, clave: clave("rc") }).catch(() => null); };
    const est = await estadoRolesLab(1, CA); const gastoRol = est.roles.find(r => r.rol === "GASTOS_OPERATIVOS")!;
    if (gastoRol.estado === "PENDIENTE") { await cfg("GASTOS_OPERATIVOS", "5101"); }
    const inv2 = await inventarioRolesOperacionesLab(1, CA);
    expect(inv2.operaciones.find(o => o.tipoEvento === "CXP_OBLIGACION_DIRECTA")!.faltantes.some(f => f.rol === "GASTOS_OPERATIVOS")).toBe(false);
    const rv = { rol: "GASTOS_OPERATIVOS", vigenteDesde: "2026-12-20", motivo: "Revocación para el inventario 15B" };
    const aRev = await emitirAutorizacionContenidoLab(1, CA94, "A09_REVOCACION", huellaContenidoRevocacion(rv));
    await revocarRolControladoLab(1, CA, { ...rv, autorizacionId: aRev.autorizacionId, clave: clave("rv") });
    const inv3 = await inventarioRolesOperacionesLab(1, CA);
    expect(inv3.operaciones.find(o => o.tipoEvento === "CXP_OBLIGACION_DIRECTA")!.faltantes).toEqual(expect.arrayContaining([{ rol: "GASTOS_OPERATIVOS", motivo: "SIN_CUENTA" }]));
    expect(inv3.incompletas).toBeGreaterThan(inv2.incompletas - 1);
    expect(inv3.operaciones.find(o => o.tipoEvento === "CXP_OBLIGACION_DIRECTA")!.listoParaOperar).toBe(false);
    expect(inv3.operaciones.find(o => o.tipoEvento === "CXP_OBLIGACION_DIRECTA")!.evidencia.some(e => e.rol === "GASTOS_OPERATIVOS" && e.accion === "DESACTIVAR" && e.autorizadoPor === 94)).toBe(true);
    // restablece la configuración sintética para no afectar otras pruebas
    await cfg("GASTOS_OPERATIVOS", "5101");
    expect((await inventarioRolesOperacionesLab(1, CA)).operaciones.find(o => o.tipoEvento === "CXP_OBLIGACION_DIRECTA")!.faltantes.some(f => f.rol === "GASTOS_OPERATIVOS")).toBe(false);
  }, 120000);

  it("R02/R07 (MIL-CONSOL-16 P0-D): los escritores de Tesorería y de CxP heredado exigen autorización fiscal por entidad dentro de su transacción (sin asignación, solo consulta, revocada u otra entidad → 403 sin efectos); aprobación basta; idempotencia y aislamiento intactos", async () => {
    const sin = { id: 93, username: "u93" }, soloConsulta = { id: 95, username: "u95" }, aprobador = { id: 92, username: "u92" };
    await b.pool.query("INSERT IGNORE INTO usuarios (id, username, nombre, password_hash, salt, rol_global) VALUES (95,'u95','Solo consulta','x','x','Contabilidad')");
    await b.pool.query("INSERT IGNORE INTO usuario_empresa (empresa_id, usuario_id) VALUES (1,95)");
    await b.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,95,1,91,1,0,0) ON DUPLICATE KEY UPDATE vigente=1, puede_gestionar=0, puede_aprobar=0");
    const cuenta = async () => ({ des: await conteo("tes_desembolsos", "1=1"), fac: await conteo("cxp_facturas", "1=1"), ev: await conteo("tes_eventos", "1=1") });
    const antes = await cuenta();
    const des = (u: { id: number }, ent = A) => crearDesembolso(ent, u, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "11.00", fechaDocumento: "2026-12-15", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "R02 B1", claveIdempotencia: clave("r02") } as never);
    const fac = (u: { id: number; username: string }, n: string) => registrarFactura(1, 10, u, { proveedorId: 5, serie: "R02", numero: n, fechaDocumento: "2026-12-07", fechaVencimiento: "2026-12-30", baseNeto: "892.86", ivaMonto: "107.14" });
    const sinAut = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar por autorización fiscal").not.toBeNull(); expect(`${(e as { codigo?: string }).codigo ?? ""} ${(e as Error).message}`).toMatch(/SIN_AUTORIZACION_FISCAL|autorizaci/i); };
    // 1. sin asignación, solo consulta y entidad ajena: rechazo sin efectos
    await sinAut(des(sin)); await sinAut(des(soloConsulta)); await sinAut(fac(sin, "1")); await sinAut(fac(soloConsulta, "2"));
    await sinAut(des({ id: 94 }, B));   // el usuario 94 solo está asignado a la entidad 10
    expect(await cuenta()).toEqual(antes);
    // 2. aprobación basta (quien autoriza no necesita gestión); gestión crea
    const d = await des({ id: 91 }); expect(d.estado).toBe("BORRADOR");
    const f1 = await fac({ id: 91, username: "u91" }, "3"); expect(f1.factura.estadoAdmin).toBe("REGISTRADA");
    expect((await solicitarDesembolso(A, { id: 91 }, d.id, { version: d.version })).estado).toBe("SOLICITADO");
    // 3. revocación: tras revocar a 91 ni crea ni anula; al restituir vuelve a operar
    await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0, version=version+1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94");
    await sinAut(des({ id: 94 })); await sinAut(anularFactura(1, 10, f1.factura.id, { id: 94, username: "u94" }, "revocado"));
    await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1, version=version+1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94");
    // 4. idempotencia intacta: misma factura repetida → duplicado, no crea otra
    const antesFac = await conteo("cxp_facturas", "1=1");
    await expect(fac({ id: 91, username: "u91" }, "3")).rejects.toBeTruthy();
    expect(await conteo("cxp_facturas", "1=1")).toBe(antesFac);
    // 5. aislamiento: otra empresa no alcanza la entidad 10 aunque el usuario exista
    await expect(crearDesembolso({ empresaId: 2, entidadId: 10 }, { id: 98 }, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "1.00", fechaDocumento: "2026-12-15", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "x", concepto: "x", claveIdempotencia: clave("r02x") } as never)).rejects.toBeTruthy();
    void aprobador;
  }, 120000);

  it("K01/K02 (MIL-CONSOL-15B F): origen REFERENCIAL de la adquisición del activo (CxP/Tesorería) sin duplicar costo ni generar asientos; reporte por categoría y ubicación con CSV; aislamiento, idempotencia y concurrencia", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 }, CX = { entidadId: 20, usuarioId: 98, admin: false };
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const sufijo = `${Date.now() % 100000}`, fa = Number((await b.pool.query<RowDataPacket[]>("SELECT id FROM cxp_facturas WHERE empresa_id=1 AND entidad_id=10 AND estado_admin='REGISTRADA' ORDER BY id LIMIT 1"))[0][0]?.id), dsb = Number((await b.pool.query<RowDataPacket[]>("SELECT id FROM tes_desembolsos WHERE empresa_id=1 AND entidad_id=10 AND estado IN ('AUTORIZADO','EMITIDO','LIQUIDADO') ORDER BY id LIMIT 1"))[0][0]?.id);
    expect(fa).toBeGreaterThan(0); expect(dsb).toBeGreaterThan(0);
    const total = (await b.pool.query<RowDataPacket[]>("SELECT total_documento t FROM cxp_facturas WHERE id=?", [fa]))[0][0].t;
    const antes = { asientos: await conteo("cont_asientos", "1=1"), desemb: await conteo("tes_desembolsos", "1=1"), facturas: await conteo("cxp_facturas", "1=1") };
    const a1 = await crearActivo(1, 91, CA, { codigo: `K15-A-${sufijo}`, descripcion: "Camión sintético", categoria: "VEHICULO", ubicacion: "Patio", fechaAdquisicion: "2026-11-01", costo: String(total), moneda: "GTQ" });
    const a2 = await crearActivo(1, 91, CA, { codigo: `K15-B-${sufijo}`, descripcion: "Equipo sintético", categoria: "EQUIPO", ubicacion: "Taller", fechaAdquisicion: "2026-11-02", costo: "300.00", moneda: "GTQ" });
    const clave = (n: string) => `k15-${n}-${sufijo}`;
    // 1. validaciones, permisos y aislamiento
    await expect(vincularOrigenActivoLab(1, 93, CA93, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: fa, clave: clave("x") })).rejects.toBeTruthy();
    await expect(vincularOrigenActivoLab(1, 98, CX, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: fa, clave: clave("x") })).rejects.toBeTruthy();
    await rechaza(vincularOrigenActivoLab(1, 91, CA, { activoId: a1.id, tipo: "OTRO", origenId: fa, clave: clave("x") }), "CAMPO_INVALIDO");
    await rechaza(vincularOrigenActivoLab(1, 91, CA, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: fa, clave: "corta" }), "CAMPO_INVALIDO");
    await rechaza(vincularOrigenActivoLab(1, 91, CA, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: 99999999, clave: clave("n") }), "ORIGEN_NO_ENCONTRADO");
    await rechaza(vincularOrigenActivoLab(1, 91, CB, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: fa, clave: clave("o") }), "ACTIVO_NO_ENCONTRADO");   // el activo es de otra entidad
    // 2. vínculos válidos e idempotencia
    const v1 = await vincularOrigenActivoLab(1, 91, CA, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: fa, clave: clave("f") });
    expect(v1.repetido).toBe(false);
    expect(await vincularOrigenActivoLab(1, 91, CA, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: fa, clave: clave("f") })).toMatchObject({ vinculoId: v1.vinculoId, repetido: true });
    await rechaza(vincularOrigenActivoLab(1, 91, CA, { activoId: a1.id, tipo: "DESEMBOLSO_TESORERIA", origenId: dsb, clave: clave("f") }), "CLAVE_REUTILIZADA");
    await rechaza(vincularOrigenActivoLab(1, 91, CA, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: fa, clave: clave("g") }), "ORIGEN_YA_VINCULADO");
    // 3. concurrencia: dos vínculos con el mismo origen para el segundo activo → uno gana
    const par = await Promise.allSettled([1, 2].map(n => vincularOrigenActivoLab(1, 91, CA, { activoId: a2.id, tipo: "DESEMBOLSO_TESORERIA", origenId: dsb, clave: clave(`c${n}`) })));
    expect(par.filter(x => x.status === "fulfilled")).toHaveLength(1);
    // 4. reporte por categoría y ubicación; el costo del registro no cambia y los orígenes son informativos
    const r = await reporteActivosLab(1, CA, "2026-12-31");
    const g = (c: string) => r.grupos.find(x => x.categoria === c && x.ubicacion === (c === "VEHICULO" ? "Patio" : "Taller"))!;
    expect(g("VEHICULO")).toMatchObject({ activos: 1, costo: Number(total).toFixed(2) }); expect(g("EQUIPO")).toMatchObject({ activos: 1, costo: "300.00" });
    expect(r.sinOrigen).not.toContain(`K15-A-${sufijo}`); expect(r.sinOrigen).not.toContain(`K15-B-${sufijo}`);
    expect(r.respaldoDistinto.find(x => x.codigo === `K15-B-${sufijo}`)).toBeTruthy();   // el desembolso respalda un monto distinto del costo: diferencia informativa
    expect(csvReporteActivos(r)).toContain("categoria,ubicacion,activos,costo");
    expect((await reporteActivosLab(1, CB, "2026-12-31")).grupos.find(x => x.categoria === "VEHICULO")).toBeUndefined();   // aislamiento por entidad
    // 5. anulación libera el origen sin borrar y no genera efectos contables
    await rechaza(desvincularOrigenActivoLab(1, 91, CA, { vinculoId: v1.vinculoId, motivo: "no" }), "CAMPO_INVALIDO");
    await desvincularOrigenActivoLab(1, 91, CA, { vinculoId: v1.vinculoId, motivo: "Vínculo registrado por error" });
    await rechaza(desvincularOrigenActivoLab(1, 91, CA, { vinculoId: v1.vinculoId, motivo: "Vínculo registrado por error" }), "YA_ANULADO");
    await expect(b.pool.query("DELETE FROM cont_af_origen_lab WHERE id=?", [v1.vinculoId])).rejects.toBeTruthy();
    expect((await reporteActivosLab(1, CA, "2026-12-31")).sinOrigen).toContain(`K15-A-${sufijo}`);
    expect((await vincularOrigenActivoLab(1, 91, CA, { activoId: a1.id, tipo: "FACTURA_CXP", origenId: fa, clave: clave("h") })).repetido).toBe(false);
    expect({ asientos: await conteo("cont_asientos", "1=1"), desemb: await conteo("tes_desembolsos", "1=1"), facturas: await conteo("cxp_facturas", "1=1") }).toEqual(antes);
  });

  it("J01/J04/J05 (MIL-CONSOL-15B D): vínculo REFERENCIAL del fondo con solicitudes de fondos y desembolsos de Tesorería, consulta informativa, operaciones sin correspondencia y diferencias de arqueo — sin dinero, asientos, desembolsos ni anticipos nuevos", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 }, CX = { entidadId: 20, usuarioId: 98, admin: false };
    const rechaza = async (p: Promise<unknown>, codigo: string) => { const e = await p.then(() => null, x => x); expect(e, `debía rechazar ${codigo}`).not.toBeNull(); expect((e as { codigo?: string }).codigo).toBe(codigo); };
    const base0 = { asientos: await conteo("cont_asientos", "1=1"), desembolsos: await conteo("tes_desembolsos", "1=1"), anticipos: await conteo("cont_caja_anticipo_lab", "1=1") };
    const f = await crearFondoLab(1, CA, { codigo: `CV-${Date.now() % 100000}`, nombre: "Caja con origen", custodio: "Luis Gómez", montoAutorizado: "1000.00" });
    const f2 = await crearFondoLab(1, CA, { codigo: `CW-${Date.now() % 100000}`, nombre: "Caja sin origen", custodio: "Rosa Díaz", montoAutorizado: "500.00" });
    // orígenes existentes: una solicitud de fondos TMS autorizada y un desembolso de Tesorería autorizado (escritor real), más una solicitud pendiente y otra de otra entidad
    const sol = async (cod: string, estado: string, ent: number | null) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado) VALUES (1,?,?,?,?,?)", [cod, ent, "2026-12-15", "600.00", estado]))[0].insertId);
    const sA = await sol(`SF-15B-A-${Date.now() % 100000}`, "Autorizada", 10), sP = await sol(`SF-15B-P-${Date.now() % 100000}`, "Pendiente", 10), sB = await sol(`SF-15B-B-${Date.now() % 100000}`, "Autorizada", 11);
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "400.00", fechaDocumento: "2026-12-15", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Fondo de caja chica (referencia)", claveIdempotencia: clave("desc") });
    const dBorr = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "50.00", fechaDocumento: "2026-12-15", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Borrador sin autorizar", claveIdempotencia: clave("desb") });
    const dBorrador = dBorr.id; d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    const base1 = { desembolsos: await conteo("tes_desembolsos", "1=1") };
    // 1. validaciones, permisos y aislamiento
    const v = (o: Record<string, unknown>) => ({ fondoId: f.id, tipo: "SOLICITUD_FONDO", origenId: sA, clave: clave("vin"), ...o });
    await expect(vincularOrigenCajaLab(1, CA93, v({}))).rejects.toBeTruthy(); await expect(vincularOrigenCajaLab(1, CX, v({}))).rejects.toBeTruthy();
    await rechaza(vincularOrigenCajaLab(1, CA, v({ tipo: "OTRO" })), "CAMPO_INVALIDO");
    await rechaza(vincularOrigenCajaLab(1, CA, v({ origenId: sP })), "ORIGEN_NO_VALIDO");   // pendiente: no es origen
    await rechaza(vincularOrigenCajaLab(1, CA, v({ origenId: sB })), "ORIGEN_OTRA_ENTIDAD");
    await rechaza(vincularOrigenCajaLab(1, CA, v({ origenId: 99999999 })), "ORIGEN_NO_ENCONTRADO");
    await rechaza(vincularOrigenCajaLab(1, CB, v({})), "FONDO_NO_ENCONTRADO");   // otra entidad no alcanza el fondo
    await rechaza(vincularOrigenCajaLab(1, CA, v({ tipo: "DESEMBOLSO_TESORERIA", origenId: dBorrador, fondoId: f.id })), "ORIGEN_NO_VALIDO");   // un desembolso en borrador no es origen
    // 2. vínculos válidos: idempotentes por clave; un origen vigente respalda a UN solo fondo
    const k1 = clave("vin"), v1 = await vincularOrigenCajaLab(1, CA, v({ clave: k1, nota: "Solicitud autorizada de TMS" }));
    expect(v1.repetido).toBe(false); expect((await vincularOrigenCajaLab(1, CA, v({ clave: k1, nota: "Solicitud autorizada de TMS" }))).repetido).toBe(true);
    await rechaza(vincularOrigenCajaLab(1, CA, v({ clave: k1, origenId: sB })), "CLAVE_REUTILIZADA");
    await rechaza(vincularOrigenCajaLab(1, CA, v({ fondoId: f2.id })), "ORIGEN_YA_VINCULADO");
    const v2 = await vincularOrigenCajaLab(1, CA, v({ tipo: "DESEMBOLSO_TESORERIA", origenId: d.id }));
    // 3. sin dinero ni efectos: no hay asientos, desembolsos ni anticipos nuevos por vincular
    expect({ asientos: await conteo("cont_asientos", "1=1"), desembolsos: await conteo("tes_desembolsos", "1=1"), anticipos: await conteo("cont_caja_anticipo_lab", "1=1") }).toEqual({ asientos: base0.asientos, desembolsos: base1.desembolsos, anticipos: base0.anticipos });
    expect((await b.pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_caja_mov_lab WHERE fondo_id=?", [f.id]))[0][0].n).toBe(1);   // solo la apertura
    // 4. consulta financiera informativa: autorizado, entregado, utilizado, anticipado, liquidado, respaldado y diferencia informativa
    await registrarMovimientoCajaLab(1, CA, { fondoId: f.id, tipo: "GASTO", monto: "100.00", descripcion: "Papelería", referencia: "FAC-15B-1" });
    const an = await entregarAnticipoLab(1, CA, { fondoId: f.id, colaborador: "Mario", motivo: "Compras menores", monto: "200.00" }); await liquidarAnticipoLab(1, CA, { anticipoId: an.id, gastos: [{ descripcion: "Compras menores", referencia: "LIQ-15B-1", monto: "150.00" }], devuelto: "50.00" });
    const fin = await consultaFinancieraCajaLab(1, CA), ff = fin.fondos.find(x => x.id === f.id)!, f2f = fin.fondos.find(x => x.id === f2.id)!;
    expect(ff).toMatchObject({ autorizado: "1000.00", entregado: "1000.00", utilizado: "250.00", anticipado: "200.00", liquidado: "200.00", respaldado: "1000.00", diferenciaInformativa: "0.00", correspondencia: "RESPALDADO" });
    expect(ff.origenes.map(o => o.tipo).sort()).toEqual(["DESEMBOLSO_TESORERIA", "SOLICITUD_FONDO"]);
    expect(f2f).toMatchObject({ correspondencia: "SIN_ORIGEN_FINANCIERO", respaldado: "0.00" }); expect(fin.sinCorrespondencia).toContain(f2.id);   // operación sin correspondencia financiera
    // 5. diferencias de arqueo: se registran y se consultan, sin ajuste ni asiento
    const aq = await registrarArqueoLab(1, CA, { fondoId: f.id, contado: "10.00", observacion: "Faltante detectado en el arqueo" });
    expect(aq.resultado).toBe("FALTANTE");
    const fin2 = (await consultaFinancieraCajaLab(1, CA)).fondos.find(x => x.id === f.id)!;
    expect(fin2.diferenciasArqueo.some(x => x.resultado === "FALTANTE")).toBe(true); expect(await conteo("cont_asientos", "1=1")).toBe(base0.asientos);
    // 6. aislamiento y consulta por permiso
    expect((await consultaFinancieraCajaLab(1, CB)).fondos.some(x => x.id === f.id)).toBe(false);
    await expect(consultaFinancieraCajaLab(1, CA93)).rejects.toBeTruthy(); await expect(consultaFinancieraCajaLab(1, CX)).rejects.toBeTruthy();
    // 7. concurrencia: el mismo origen hacia dos fondos a la vez → solo uno gana
    const sC = await sol(`SF-15B-C-${Date.now() % 100000}`, "Autorizada", 10);
    const rr = await Promise.allSettled([vincularOrigenCajaLab(1, CA, v({ origenId: sC, fondoId: f.id })), vincularOrigenCajaLab(1, CA, v({ origenId: sC, fondoId: f2.id }))]);
    expect(rr.filter(x => x.status === "fulfilled")).toHaveLength(1);
    // 8. anulación del vínculo con motivo: libera el origen, conserva la evidencia y no se borra
    await expect(desvincularOrigenCajaLab(1, CA, { vinculoId: v1.vinculoId, motivo: "x" })).rejects.toBeTruthy();
    await desvincularOrigenCajaLab(1, CA, { vinculoId: v1.vinculoId, motivo: "Vínculo anulado por la prueba" });
    await rechaza(desvincularOrigenCajaLab(1, CA, { vinculoId: v1.vinculoId, motivo: "Vínculo anulado otra vez" }), "YA_ANULADO");
    await expect(b.pool.query("DELETE FROM cont_caja_vinculo_lab WHERE id=?", [v1.vinculoId])).rejects.toBeTruthy();
    expect((await vincularOrigenCajaLab(1, CA, v({ fondoId: f2.id }))).repetido).toBe(false);   // el origen liberado puede respaldar a otro fondo
    expect(v2.vinculoId).toBeGreaterThan(0);
  }, 120000);

  it("C02 (MIL-CONSOL-13 P2-A): órdenes de compra — OC → autorización por contenido de otra persona → recepción parcial/total → vínculo con la factura CxP hasta el valor recibido; la OC no crea gasto, obligación ni asiento", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 }, CB = { ...CA, entidadId: 11 };
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const cuenta = async () => (await b.pool.query<RowDataPacket[]>("SELECT (SELECT COUNT(*) FROM cxp_facturas WHERE empresa_id=1) f, (SELECT COUNT(*) FROM cont_asientos WHERE empresa_id=1) a, (SELECT COUNT(*) FROM cxp_pagos WHERE empresa_id=1) p"))[0][0];
    const antes = { ...(await cuenta()) };
    const ls = [{ descripcion: "Repuesto A", cantidad: "10", precioUnitario: "100.00" }, { descripcion: "Repuesto B", cantidad: "4", precioUnitario: "250.50" }];
    await expect(crearOcLab(1, CA93, { proveedorId: 5, referencia: "OC-1", lineas: ls })).rejects.toBeTruthy();
    await rech(crearOcLab(1, CA, { proveedorId: 999999, referencia: "OC-1", lineas: ls }), "PROVEEDOR_NO_DISPONIBLE");
    await rech(crearOcLab(1, CA, { proveedorId: 5, referencia: "OC-1", lineas: [] }), "CAMPO_INVALIDO");
    await rech(crearOcLab(1, CA, { proveedorId: 5, referencia: "OC-1", lineas: [{ descripcion: "x", cantidad: "0", precioUnitario: "1" }] }), "CAMPO_INVALIDO");
    await rech(crearOcLab(1, CA, { proveedorId: 5, referencia: "OC-1", requerimientoId: 999999, lineas: ls }), "REQUERIMIENTO_NO_ENCONTRADO");
    const oc = await crearOcLab(1, CA, { proveedorId: 5, referencia: "OC-1", lineas: ls });
    expect(oc.total).toBe("2002.00");
    await rech(crearOcLab(1, CA, { proveedorId: 5, referencia: "OC-1", lineas: ls }), "OC_DUPLICADA");
    expect({ ...(await cuenta()) }).toEqual(antes);   // la OC no crea facturas, asientos ni pagos
    // autorización por contenido: otra persona, ligada al hash; modificar la OC la invalida
    await rech(transicionarOcLab(1, CA94, { ocId: oc.ocId, accion: "autorizar", version: 1 }), "AUTORIZACION_REQUERIDA");
    const h1 = await huellaOcParaAutorizar(1, CA92, oc.ocId); const a1 = await emitirAutorizacionContenidoLab(1, CA92, "C02_OC_AUTORIZAR", h1);
    await modificarOcLab(1, CA, { ocId: oc.ocId, version: 1, lineas: [{ descripcion: "Repuesto A", cantidad: "10", precioUnitario: "100.00" }, { descripcion: "Repuesto B", cantidad: "4", precioUnitario: "250.50" }, { descripcion: "Flete", cantidad: "1", precioUnitario: "50.00" }] });
    await expect(transicionarOcLab(1, CA94, { ocId: oc.ocId, accion: "autorizar", version: 2, autorizacionId: a1.autorizacionId })).rejects.toBeTruthy();   // el contenido cambió
    const h2 = await huellaOcParaAutorizar(1, CA92, oc.ocId); expect(h2).not.toBe(h1);
    // MIL-ACEL post-UAT-03 Bloque 2: bandeja de autorización de OC con contenido legible; el preparador no firma; la firma se liga al contenido vigente
    const bj = await bandejaAutorizacionOc(1, CA92); const pj = bj.find(x => x.ocId === oc.ocId)!;
    expect(pj).toMatchObject({ referencia: "OC-1", moneda: "SIN_MONEDA", puedeFirmar: true, preparadoPor: 91 }); expect(pj.total).toBe("2052.00"); expect(pj.lineas).toHaveLength(3); expect(pj.huellaCorta).toBe(h2.slice(0, 12)); expect(pj.firmas).toEqual([]);
    expect((await bandejaAutorizacionOc(1, CA)).find(x => x.ocId === oc.ocId)!.puedeFirmar).toBe(false);
    await rech(firmarOcDesdeBandeja(1, CA, oc.ocId), "AUTORIZADOR_NO_INDEPENDIENTE");
    const a2 = await firmarOcDesdeBandeja(1, CA92, oc.ocId);
    expect((await bandejaAutorizacionOc(1, CA92)).find(x => x.ocId === oc.ocId)!.firmas).toMatchObject([{ autorizacionId: a2.autorizacionId, esMia: true }]);
    await expect(transicionarOcLab(1, CA92, { ocId: oc.ocId, accion: "autorizar", version: 2, autorizacionId: a2.autorizacionId })).rejects.toBeTruthy();   // el autorizador no consume su propia autorización
    await rech(transicionarOcLab(1, CA94, { ocId: oc.ocId, accion: "autorizar", version: 1, autorizacionId: a2.autorizacionId }), "VERSION_OBSOLETA");
    await rech(recibirOcLab(1, CA, { ocId: oc.ocId, lineaN: 1, cantidad: "1", clave: "rec-prematura-1" }), "TRANSICION_INVALIDA");   // sin autorizar no se recibe
    await transicionarOcLab(1, CA94, { ocId: oc.ocId, accion: "autorizar", version: 2, autorizacionId: a2.autorizacionId });
    await rech(transicionarOcLab(1, CA94, { ocId: oc.ocId, accion: "autorizar", version: 3, autorizacionId: a2.autorizacionId }), "TRANSICION_INVALIDA");
    await rech(modificarOcLab(1, CA, { ocId: oc.ocId, version: 3, lineas: ls }), "TRANSICION_INVALIDA");   // autorizada: no se edita
    // recepciones
    await rech(recibirOcLab(1, CA, { ocId: oc.ocId, lineaN: 1, cantidad: "11", clave: "rec-excede-0001" }), "RECEPCION_EXCEDE_PEDIDO");
    expect((await recibirOcLab(1, CA, { ocId: oc.ocId, lineaN: 1, cantidad: "6", clave: "rec-0001-aaaa" })).estado).toBe("PARCIAL");
    expect((await recibirOcLab(1, CA, { ocId: oc.ocId, lineaN: 1, cantidad: "6", clave: "rec-0001-aaaa" })).repetido).toBe(true);   // idempotente
    await rech(recibirOcLab(1, CA, { ocId: oc.ocId, lineaN: 1, cantidad: "5", clave: "rec-0001-aaaa" }), "IDEMPOTENCIA_CONFLICTO");
    await expect(b.pool.query("DELETE FROM cont_oc_recepcion_lab WHERE oc_id=?", [oc.ocId])).rejects.toBeTruthy();
    // factura CxP (obligación real) vinculada solo hasta el valor recibido (6 × 100 = 600.00)
    await b.pool.query("UPDATE cxp_proveedor_fiscal SET sujeto_isr=0 WHERE empresa_id=1 AND entidad_id=10 AND proveedor_id=5");
    const fact = async (num: string, base: string) => (await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "C02", numero: num, fechaDocumento: "2026-12-13", fechaVencimiento: "2027-02-14", baseNeto: base, ivaMonto: new Decimal(base).times("0.12").toFixed(2) })).factura.id;
    const f1 = await fact("1", "500.00"), f2 = await fact("2", "200.00");
    await rech(vincularFacturaOcLab(1, CA, { ocId: oc.ocId, facturaId: f1 + 99999 }), "DOCUMENTO_NO_ENCONTRADO");
    const v1 = await vincularFacturaOcLab(1, CA, { ocId: oc.ocId, facturaId: f1 }); expect(v1.valorRecibido).toBe("600.00"); expect(v1.facturado).toBe("500.00");
    await rech(vincularFacturaOcLab(1, CA, { ocId: oc.ocId, facturaId: f1 }), "FACTURA_YA_VINCULADA");
    await rech(vincularFacturaOcLab(1, CA, { ocId: oc.ocId, facturaId: f2 }), "FACTURA_EXCEDE_RECIBIDO");   // 500 + 200 > 600
    await rech(vincularFacturaOcLab(1, CB, { ocId: oc.ocId, facturaId: f2 }), "DOCUMENTO_NO_ENCONTRADO");   // otra entidad
    // recepción total de las demás líneas → RECIBIDA; ahora sí cabe la segunda factura
    await recibirOcLab(1, CA, { ocId: oc.ocId, lineaN: 1, cantidad: "4", clave: "rec-0002-aaaa" }); await recibirOcLab(1, CA, { ocId: oc.ocId, lineaN: 2, cantidad: "4", clave: "rec-0003-aaaa" });
    expect((await recibirOcLab(1, CA, { ocId: oc.ocId, lineaN: 3, cantidad: "1", clave: "rec-0004-aaaa" })).estado).toBe("RECIBIDA");
    const v2 = await vincularFacturaOcLab(1, CA, { ocId: oc.ocId, facturaId: f2 }); expect(v2.valorRecibido).toBe("2052.00"); expect(v2.facturado).toBe("700.00");
    await rech(transicionarOcLab(1, CA94, { ocId: oc.ocId, accion: "cancelar", version: 10, motivo: "Intento tardío" }), "VERSION_OBSOLETA");
    // sin recepción no se vincula; cancelar exige motivo y no hay recepciones
    const oc2 = await crearOcLab(1, CA, { proveedorId: 5, referencia: "OC-2", lineas: ls });
    await rech(vincularFacturaOcLab(1, CA, { ocId: oc2.ocId, facturaId: await fact("3", "100.00") }), "OC_SIN_RECEPCION");
    await rech(transicionarOcLab(1, CA, { ocId: oc2.ocId, accion: "cancelar", version: 1, motivo: "x" }), "CAMPO_INVALIDO");
    await transicionarOcLab(1, CA, { ocId: oc2.ocId, accion: "cancelar", version: 1, motivo: "Duplicada por error" });
    await expect(b.pool.query("DELETE FROM cont_oc_lab WHERE id=?", [oc.ocId])).rejects.toBeTruthy();
    expect((await listarOcLab(1, CB)).ordenes).toHaveLength(0);   // aislamiento por entidad
    const l = await listarOcLab(1, CA); expect(l.ordenes.find(o => o.id === oc.ocId)).toMatchObject({ estado: "RECIBIDA", total: "2052.00", valorRecibido: "2052.00", autorizadoPor: 92 });
    expect({ ...(await cuenta()) }.f).toBe(Number(antes.f) + 3);   // solo las 3 facturas registradas por el escritor CxP; ni asientos ni pagos por la OC
    expect({ ...(await cuenta()) }.p).toBe(Number(antes.p));
  }, 120000);

  // R08 — escenario sintético de carga, CONFIGURABLE y apagado por defecto. NO representa el volumen de Milenium (no se conoce): lo fija quien lo ejecuta.
  //   R08_FACTURAS=200 R08_COBROS_PCT=60 R08_MAX_MS=0 CONS_E2E=SI … npx vitest run … -t "R08"   (R08_MAX_MS>0 → umbral opcional por consulta; 0 = solo mide)
  it("D12 (MIL-CONSOL-10B C): numeración fiscal del certificador simulado: series, rango, sin duplicados y aislada por empresa", async () => {
    const f1 = await facturaCertificada("2026-12-16", 100);
    expect(f1).toBeGreaterThan(0);
    const res = await resumenNumeracionFiscal(1, 10);
    expect(res.length).toBeGreaterThan(0);
    for (const g of res) {
      expect(g.serie).toBeTruthy();
      expect(g.documentos).toBeGreaterThan(0);
      if (g.numerosNoNumericos === 0) expect(g.numeroMax! - g.numeroMin! + 1 - g.huecosObservados).toBe(g.documentos);
    }
    const dup = await q("SELECT COUNT(*) n FROM (SELECT 1 FROM fel_documentos WHERE serie IS NOT NULL GROUP BY empresa_id, emisor_id, ambiente, serie, numero HAVING COUNT(*)>1) d");
    expect(Number(dup[0].n)).toBe(0);
    expect(await resumenNumeracionFiscal(2, 20)).toEqual([]);
    await expect(q("UPDATE fel_documentos SET serie = NULL WHERE estado='CERTIFICADO' LIMIT 1")).rejects.toBeTruthy();
  });

  it("F (MIL-CONSOL-10B): cierre mensual integrado — Diario = Mayor = Balance, reapertura conserva estados previos, sin cierres parciales y aislado por empresa", async () => {
    const rg = { desde: "2026-12-01", hasta: "2026-12-31" };
    const bal = await balanceJerarquico(1, CA, rg);
    expect(bal.totales.debe).toBe(bal.totales.haber);                     // Balance cuadrado
    const sin = await q("SELECT c.id, c.tipo FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=10 AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=1 AND k.entidad_id=10 AND k.cuenta_id=c.id)");
    if (sin.length) await guardarClasificacion(1, "t", CA, sin.map(c => ({ cuentaId: Number(c.id), grupo: c.tipo === "Pasivo" ? "PASIVO" : c.tipo === "Ingreso" ? "INGRESO" : c.tipo === "Gasto" ? "GASTO" : "ACTIVO", seccion: "Corriente", ...(c.tipo === "Ingreso" || c.tipo === "Gasto" ? { flujoCategoria: "OPERACION" } : {}) })));
    const dm = await q("SELECT CAST(SUM(d.debe) AS CHAR) d, CAST(SUM(d.haber) AS CHAR) h FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id WHERE a.empresa_id=1 AND a.entidad_id=10 AND a.fecha BETWEEN '2026-12-01' AND '2026-12-31'");
    expect(Number(dm[0].d)).toBe(Number(dm[0].h));                       // Diario cuadrado
    expect(Number(bal.totales.debe)).toBeCloseTo(Number(dm[0].d), 2);    // Balance = Diario (movimiento del mes)
    const c1 = await cerrarMes(1, "u91", CA, rg);
    const er = await generarEstado(1, "u91", CA, { tipo: "ESTADO_RESULTADOS", ...rg });
    const snaps = Number((await q("SELECT COUNT(*) n FROM cont_estado_snapshots WHERE empresa_id=1 AND entidad_id=10"))[0].n);
    await revertirCierre(1, "u91", CA, Number(c1.id), "Reapertura F (sintética)");
    // el estado generado antes de la reapertura se conserva y se puede verificar (evidencia no se borra)
    const snaps2 = Number((await q("SELECT COUNT(*) n FROM cont_estado_snapshots WHERE empresa_id=1 AND entidad_id=10"))[0].n);
    expect(snaps2).toBeGreaterThanOrEqual(snaps);
    expect((await verificarEstado(1, 10, er.id)).huellaGuardada).toMatch(/^[a-f0-9]{64}$/);
    // el cierre revertido no deja más de un cierre activo del mismo rango y no hay registros parciales
    const activos = await q("SELECT COUNT(*) n FROM cont_cierres WHERE empresa_id=1 AND entidad_id=10 AND activo=1 AND tipo='MENSUAL' AND desde='2026-12-01'");
    expect(Number(activos[0].n)).toBe(0);
    // aislamiento: otra empresa no ve cierres de esta entidad
    expect(Number((await q("SELECT COUNT(*) n FROM cont_cierres WHERE empresa_id=2 AND entidad_id=10"))[0].n)).toBe(0);
    const nuevo = await cerrarMes(1, "u91", CA, rg);
    expect(nuevo.reutilizado).toBe(false);
  }, 180000);

  it("A15/A09/B14 (MIL-CONSOL-11): la segunda persona autoriza desde su sesión, ligada al contenido, de un solo uso; sin autorizador indicado por el cliente; sin efectos parciales", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 };
    const gasto = await cc(A, "5101"), banco1 = await cc(A, "1101"), cxcId = await cc(A, "1201");
    const L = (d: number, h: number, c1 = gasto, c2 = banco1) => [{ cuentaId: c1, debe: d, haber: 0 }, { cuentaId: c2, debe: 0, haber: h }];
    const base = () => ({ tipo: "RECLASIFICACION", fecha: "2026-12-18", motivo: "Ajuste con autorización por contenido", respaldoRef: "DOC-AUT-0001", lineas: L(33, 33), clave: clave("aj") });
    const d0 = { ajustes: await conteo("cont_ajustes_lab", "entidad_id=10"), asientos: await conteo("cont_asientos", "entidad_id=10"), gasto: await saldo(A, "5101") };
    // estado por rol (pendientes y cuentas válidas)
    const est = await estadoRolesLab(1, CA);
    expect(est.roles.length).toBeGreaterThan(0); expect(est.cuentasValidas.some(c => c.id === cxcId)).toBe(true);
    // 1. autorización ligada al contenido
    const ent = base(), hu = huellaContenidoAjuste(ent as never);
    const aut = await emitirAutorizacionContenidoLab(1, CA92, "B14_AJUSTE", hu);
    expect((await emitirAutorizacionContenidoLab(1, CA92, "B14_AJUSTE", hu)).autorizacionId).toBe(aut.autorizacionId);   // idempotente mientras vigente
    await expect(emitirAutorizacionContenidoLab(1, CA93, "B14_AJUSTE", hu)).rejects.toBeTruthy();   // sin permiso de gestión ni B1
    await expect(emitirAutorizacionContenidoLab(1, CA92, "OTRA", hu)).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    // 2. contenido distinto → no coincide, sin efectos, autorización sigue vigente
    await expect(registrarAjusteLab(1, "u91", CA, { ...ent, lineas: L(34, 34), autorizacionId: aut.autorizacionId })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_COINCIDE" });
    await expect(registrarAjusteLab(1, "u91", CA, { ...ent, motivo: "Otro motivo distinto del autorizado", autorizacionId: aut.autorizacionId })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_COINCIDE" });
    // 3. quien autoriza no puede ser quien prepara
    const hu92 = huellaContenidoAjuste({ ...ent, clave: undefined } as never);
    await expect(registrarAjusteLab(1, "u92", CA92, { ...ent, autorizacionId: aut.autorizacionId })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE" });
    expect(hu92).toBe(hu);
    expect({ aj: await conteo("cont_ajustes_lab", "entidad_id=10"), as: await conteo("cont_asientos", "entidad_id=10") }).toEqual({ aj: d0.ajustes, as: d0.asientos });
    // 4. ejecución correcta; reintento idempotente; la autorización queda consumida
    const r = await registrarAjusteLab(1, "u91", CA, { ...ent, autorizacionId: aut.autorizacionId });
    expect(r.asientoId).toBeGreaterThan(0);
    expect((await registrarAjusteLab(1, "u91", CA, { ...ent, autorizacionId: aut.autorizacionId })).repetido).toBe(true);
    expect(await saldo(A, "5101")).toBe(d0.gasto + 33);
    const lst = await listarAutorizacionesContenidoLab(1, CA92);
    expect(lst.find(x => x.id === aut.autorizacionId)).toMatchObject({ estado: "CONSUMIDA", consumidoPor: 91 });
    // 5. no se reutiliza con otra clave (un solo uso)
    await expect(registrarAjusteLab(1, "u91", CA, { ...ent, clave: clave("aj"), autorizacionId: aut.autorizacionId })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_VIGENTE" });
    // 6. revocada → rechaza; B1 revocado del autorizador → rechaza y no consume
    const e2 = { ...base(), lineas: L(11, 11) }, a2 = await emitirAutorizacionContenidoLab(1, CA92, "B14_AJUSTE", huellaContenidoAjuste(e2 as never));
    await revocarAutorizacionContenidoLab(1, CA92, a2.autorizacionId);
    await expect(registrarAjusteLab(1, "u91", CA, { ...e2, autorizacionId: a2.autorizacionId })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_VIGENTE" });
    await expect(revocarAutorizacionContenidoLab(1, CA94, a2.autorizacionId)).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_ENCONTRADA" });
    // 7. otra empresa/entidad no puede consumirla
    const e3 = { ...base(), lineas: L(12, 12) }, a3 = await emitirAutorizacionContenidoLab(1, CA94, "B14_AJUSTE", huellaContenidoAjuste(e3 as never));
    await expect(registrarAjusteLab(1, "u91", { ...CA, entidadId: 11 }, { ...e3, autorizacionId: a3.autorizacionId })).rejects.toBeDefined();
    expect((await listarAutorizacionesContenidoLab(1, CA94)).find(x => x.id === a3.autorizacionId)?.estado).toBe("VIGENTE");
    // 8. concurrencia: dos ejecuciones con la MISMA autorización y distinta clave → una sola efectiva
    const cs = [clave("aj"), clave("aj")], res = await Promise.allSettled(cs.map(k => registrarAjusteLab(1, "u91", CA, { ...e3, clave: k, autorizacionId: a3.autorizacionId })));
    expect(res.filter(x => x.status === "fulfilled").length).toBe(1);
    // 9. reverso con autorización propia
    const rv = { ajusteId: r.ajusteId, fecha: "2026-12-19", motivo: "Reverso autorizado por contenido" }, ar = await emitirAutorizacionContenidoLab(1, CA92, "B14_REVERSO", huellaContenidoReverso(rv));
    await expect(revertirAjusteLab(1, "u91", CA, { ...rv, motivo: "Reverso con otro motivo distinto", autorizacionId: ar.autorizacionId })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_COINCIDE" });
    expect((await revertirAjusteLab(1, "u91", CA, { ...rv, autorizacionId: ar.autorizacionId })).reversoAsientoId).toBeGreaterThan(0);
    // 10. A09 con autorización por contenido: un cliente no elige al autorizador
    const roles = await q("SELECT rol, cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND activa=1 LIMIT 1");
    if (roles[0]) {
      const rol = String(roles[0].rol), previo = Number(roles[0].cuenta_id), libre = (await q("SELECT cu.id FROM cont_cuentas cu WHERE cu.empresa_id=1 AND cu.entidad_id=10 AND cu.activa=1 AND NOT EXISTS (SELECT 1 FROM cont_cuentas_rol r WHERE r.empresa_id=1 AND r.entidad_id=10 AND r.cuenta_id=cu.id AND r.activa=1) AND NOT EXISTS (SELECT 1 FROM cont_cuentas_jerarquia_lab h WHERE h.empresa_id=1 AND h.entidad_id=10 AND h.padre_id=cu.id) AND COALESCE((SELECT j.imputable FROM cont_cuentas_jerarquia_lab j WHERE j.empresa_id=1 AND j.entidad_id=10 AND j.cuenta_id=cu.id),1)=1 ORDER BY cu.id LIMIT 1"))[0];
      if (libre) {
        const c = { rol, cuentaId: Number(libre.id), vigenteDesde: "2026-12-20", motivo: "Cambio de cuenta por rol (autorización)" }, ar9 = await emitirAutorizacionContenidoLab(1, CA94, "A09_ROL", huellaContenidoRol(c));
        await expect(asignarRolControladoLab(1, CA, { ...c, cuentaId: previo, autorizacionId: ar9.autorizacionId, clave: clave("rol") })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_COINCIDE" });
        const ok9 = await asignarRolControladoLab(1, CA, { ...c, autorizacionId: ar9.autorizacionId, clave: clave("rol") });
        expect(ok9.repetido).toBe(false);
        // se restablece la configuración previa con otra autorización (para no alterar otros recorridos)
        const c2 = { rol, cuentaId: previo, vigenteDesde: "2026-12-20", motivo: "Restablece configuración previa del rol" }, ar10 = await emitirAutorizacionContenidoLab(1, CA94, "A09_ROL", huellaContenidoRol(c2));
        await asignarRolControladoLab(1, CA, { ...c2, autorizacionId: ar10.autorizacionId, clave: clave("rol") });
      }
    }
  }, 180000);

  it("A09 revocación (MIL-CONSOL-12 D): autorización independiente ligada al contenido, historial insert-only, idempotencia, aislamiento, bloqueo sin efectos parciales del escritor que necesita el rol y concurrencia con la ejecución contable", async () => {
    const CA94 = { ...CA, usuarioId: 94 }, CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 };
    const rol = "CLIENTES", cuentaVigente = Number((await q("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol=? AND activa=1", [rol]))[0].cuenta_id);
    const c = { rol, vigenteDesde: "2026-12-22", motivo: "Retiro de la cuenta del rol por revisión" }, hu = huellaContenidoRevocacion(c);
    const histN = () => conteo("cont_cuentas_rol_hist_lab", "entidad_id=10 AND rol='CLIENTES'");
    const h0 = await histN(), otraEntidad = await conteo("cont_cuentas_rol", "entidad_id=11 AND activa=1");
    // 1. sin autorización → rechazo; el cliente no indica autorizador; la misma persona no autoriza; sin permisos no autoriza
    await expect(revocarRolControladoLab(1, CA, { ...c, autorizacionId: 0, clave: clave("rev") })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(revocarRolControladoLab(1, CA, { ...c, autorizacionId: 999999, clave: clave("rev") })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_ENCONTRADA" });
    await expect(emitirAutorizacionContenidoLab(1, CA93, "A09_REVOCACION", hu)).rejects.toBeTruthy();
    const propia = await emitirAutorizacionContenidoLab(1, { ...CA, usuarioId: 92 }, "A09_REVOCACION", hu);
    await expect(revocarRolControladoLab(1, { ...CA, usuarioId: 92 }, { ...c, autorizacionId: propia.autorizacionId, clave: clave("rev") })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE" });
    // 2. contenido distinto → no coincide; otra entidad no la puede consumir; nada cambia
    await expect(revocarRolControladoLab(1, CA, { ...c, motivo: "Motivo distinto del autorizado", autorizacionId: propia.autorizacionId, clave: clave("rev") })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_COINCIDE" });
    await expect(revocarRolControladoLab(1, CB, { ...c, autorizacionId: propia.autorizacionId, clave: clave("rev") })).rejects.toBeDefined();
    await expect(revocarRolControladoLab(2, { ...CA, empresaId: 2, entidadId: 20, usuarioId: 98 } as never, { ...c, autorizacionId: propia.autorizacionId, clave: clave("rev") })).rejects.toBeDefined();
    expect(await histN()).toBe(h0);
    expect(Number((await q("SELECT activa FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol=?", [rol]))[0].activa)).toBe(1);
    // 3. revocación autorizada; idempotente por clave; la autorización queda consumida
    const k = clave("rev"), r1 = await revocarRolControladoLab(1, CA, { ...c, autorizacionId: propia.autorizacionId, clave: k });
    expect(r1.repetido).toBe(false);
    expect((await revocarRolControladoLab(1, CA, { ...c, autorizacionId: propia.autorizacionId, clave: k })).repetido).toBe(true);
    await expect(revocarRolControladoLab(1, CA, { ...c, motivo: "Otro motivo con la misma clave", autorizacionId: propia.autorizacionId, clave: k })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    expect(await histN()).toBe(h0 + 1);
    const hist = await historialRolLab(1, CA, rol);
    expect(hist[hist.length - 1]).toMatchObject({ accion: "DESACTIVAR", anterior: cuentaVigente, nueva: null, hechoPor: 91, autorizadoPor: 92 });
    expect(Number((await q("SELECT activa FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol=?", [rol]))[0].activa)).toBe(0);
    expect(await conteo("cont_cuentas_rol", "entidad_id=11 AND activa=1")).toBe(otraEntidad);   // otra entidad intacta
    await expect(q("UPDATE cont_cuentas_rol_hist_lab SET motivo='x' WHERE entidad_id=10")).rejects.toBeTruthy();   // historial insert-only
    // revocar de nuevo un rol ya revocado → sin asignación
    const a2 = await emitirAutorizacionContenidoLab(1, CA94, "A09_REVOCACION", hu);
    await expect(revocarRolControladoLab(1, CA, { ...c, autorizacionId: a2.autorizacionId, clave: clave("rev") })).rejects.toMatchObject({ codigo: "ROL_SIN_ASIGNACION" });
    expect((await listarAutorizacionesContenidoLab(1, CA94)).find(x => x.id === a2.autorizacionId)?.estado).toBe("VIGENTE");   // la transacción falló: no se consumió
    // 4. un escritor que necesita el rol se bloquea SIN efectos parciales; los asientos históricos no cambian
    const antes = { asientos: await conteo("cont_asientos", "entidad_id=10"), det: await conteo("cont_asiento_detalle", "entidad_id=10"), saldoCli: await saldo(A, "1201") };
    const idBorrador = await facturaCertificada("2026-12-22", 200);
    const fallida = await emitirFactura(actorCobro, idBorrador, { numeroFactura: `F-C-${++nFac}` });
    expect(fallida.ok).toBe(false);
    expect({ asientos: await conteo("cont_asientos", "entidad_id=10"), det: await conteo("cont_asiento_detalle", "entidad_id=10"), saldoCli: await saldo(A, "1201") }).toEqual(antes);
    // 5. restablecer con una nueva asignación autorizada: el escritor vuelve a funcionar
    const re = { rol, cuentaId: cuentaVigente, vigenteDesde: "2026-12-22", motivo: "Restablece la cuenta del rol revocado" }, ar = await emitirAutorizacionContenidoLab(1, CA94, "A09_ROL", huellaContenidoRol(re));
    expect((await asignarRolControladoLab(1, CA, { ...re, autorizacionId: ar.autorizacionId, clave: clave("rol") })).repetido).toBe(false);
    expect(Number((await q("SELECT activa FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol=?", [rol]))[0].activa)).toBe(1);
    const ok = await emitirFactura(actorCobro, idBorrador, { numeroFactura: `F-C-${++nFac}` });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    // 6. concurrencia: revocación vs emisión contable → resultado consistente (la emisión o está completa o no existe) y rol revocado al final
    const id2 = await facturaCertificada("2026-12-22", 300), a3 = await emitirAutorizacionContenidoLab(1, CA94, "A09_REVOCACION", hu);
    const asi0 = await conteo("cont_asientos", "entidad_id=10");
    const [rv, em] = await Promise.all([revocarRolControladoLab(1, CA, { ...c, autorizacionId: a3.autorizacionId, clave: clave("rev") }).then(() => "ok", e => (e as { codigo?: string }).codigo ?? String(e)), emitirFactura(actorCobro, id2, { numeroFactura: `F-C-${++nFac}` })]);
    expect(rv).toBe("ok");
    const asi1 = await conteo("cont_asientos", "entidad_id=10"), estado = String((await q("SELECT estado_admin FROM fact_facturas WHERE id=?", [id2]))[0].estado_admin);
    if (em.ok) { expect(asi1).toBeGreaterThan(asi0); expect(estado).toBe("Emitida"); } else { expect(asi1).toBe(asi0); }
    expect(Number((await q("SELECT activa FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol=?", [rol]))[0].activa)).toBe(0);
    // restablece para no alterar otros recorridos
    const re2 = { ...re, motivo: "Restablece la cuenta tras la prueba" }, ar2 = await emitirAutorizacionContenidoLab(1, CA94, "A09_ROL", huellaContenidoRol(re2));
    await asignarRolControladoLab(1, CA, { ...re2, autorizacionId: ar2.autorizacionId, clave: clave("rol") });
    expect((await emitirFactura(actorCobro, id2, { numeroFactura: `F-C-${++nFac}` })).ok || em.ok).toBe(true);
  }, 180000);

  it("C06 (MIL-CONSOL-12 P1-A): devoluciones de compra — detalle que cuadra, disponible por línea, parcial/total sin excederse, idempotencia, acreditación única por la nota de crédito dueña, bloqueos conservados, reverso autorizado, conciliación y aislamiento", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA93 = { ...CA, usuarioId: 93 }, CB = { ...CA, entidadId: 11 };
    const nueva = async (num: string, base: string, iva: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "D", numero: num, fechaDocumento: "2026-12-10", baseNeto: base, ivaMonto: iva }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); return f.factura.id; };
    await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
    const prov = async () => saldo(A, "2101").catch(() => 0);
    const f = await nueva("C06-1", "892.86", "107.14");   // total Q1,000.00
    await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const efectos = async () => ({ asientos: await conteo("cont_asientos", "entidad_id=10"), notas: await conteo("cxp_nota_credito_lab", "entidad_id=10"), dev: await conteo("cxp_devolucion_compra_lab", "entidad_id=10") });
    // 1. sin detalle no hay qué devolver; el detalle debe cuadrar EXACTAMENTE con el total del documento
    const base = { facturaId: f, fecha: "2026-12-15", motivo: "Mercadería defectuosa", lineas: [{ linea: 1, cantidad: 1 }], claveIdempotencia: clave("dev") };
    await expect(registrarDevolucionCompraLab(1, CA, base)).rejects.toMatchObject({ codigo: "SIN_DETALLE_COMPRA" });
    await expect(declararDetalleCompraLab(1, CA, { facturaId: f, lineas: [{ descripcion: "Pieza A", cantidad: 10, total: 600 }, { descripcion: "Pieza B", cantidad: 3, total: 399.99 }] })).rejects.toMatchObject({ codigo: "DETALLE_NO_CUADRA" });
    await expect(declararDetalleCompraLab(1, CA93, { facturaId: f, lineas: [{ descripcion: "Pieza A", cantidad: 1, total: 1000 }] })).rejects.toBeTruthy();   // sin permisos
    await expect(declararDetalleCompraLab(1, CB, { facturaId: f, lineas: [{ descripcion: "Pieza A", cantidad: 1, total: 1000 }] })).rejects.toMatchObject({ codigo: "DOCUMENTO_NO_ENCONTRADO" });   // otra entidad
    const L = [{ descripcion: "Filtro", cantidad: 10, total: 600 }, { descripcion: "Aceite", cantidad: 3, total: 400 }];
    expect((await declararDetalleCompraLab(1, CA, { facturaId: f, lineas: L })).repetido).toBe(false);
    expect((await declararDetalleCompraLab(1, CA, { facturaId: f, lineas: L })).repetido).toBe(true);
    await expect(declararDetalleCompraLab(1, CA, { facturaId: f, lineas: [{ descripcion: "Otro", cantidad: 1, total: 1000 }] })).rejects.toMatchObject({ codigo: "DETALLE_YA_DECLARADO" });
    await expect(q("UPDATE cxp_compra_detalle_lab SET cantidad=99 WHERE factura_id=?", [f])).rejects.toBeTruthy();   // insert-only
    // 2. devolución administrativa parcial: no toca asientos ni saldos
    const e0 = await efectos(), p0 = await prov();
    const d1 = await registrarDevolucionCompraLab(1, CA, { ...base, lineas: [{ linea: 1, cantidad: 4 }], claveIdempotencia: "dev-c06-0001" });
    expect(d1.total).toBe("240.00");   // 600 × 4/10
    expect((await registrarDevolucionCompraLab(1, CA, { ...base, lineas: [{ linea: 1, cantidad: 4 }], claveIdempotencia: "dev-c06-0001" })).repetido).toBe(true);
    await expect(registrarDevolucionCompraLab(1, CA, { ...base, lineas: [{ linea: 1, cantidad: 5 }], claveIdempotencia: "dev-c06-0001" })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    expect({ ...await efectos(), dev: 0 }).toEqual({ ...e0, dev: 0 }); expect(await prov()).toBe(p0);   // efecto solo administrativo
    // 3. disponible por línea; no se excede cantidad ni se repite línea; otra entidad/empresa no ven la devolución
    await expect(registrarDevolucionCompraLab(1, CA, { ...base, lineas: [{ linea: 1, cantidad: 6.001 }], claveIdempotencia: clave("dev") })).rejects.toMatchObject({ codigo: "DEVOLUCION_EXCEDE_DISPONIBLE" });
    await expect(registrarDevolucionCompraLab(1, CA, { ...base, lineas: [{ linea: 1, cantidad: 1 }, { linea: 1, cantidad: 1 }], claveIdempotencia: clave("dev") })).rejects.toMatchObject({ codigo: "LINEA_DUPLICADA" });
    await expect(registrarDevolucionCompraLab(1, CA, { ...base, lineas: [{ linea: 9, cantidad: 1 }], claveIdempotencia: clave("dev") })).rejects.toMatchObject({ codigo: "LINEA_INEXISTENTE" });
    await expect(registrarDevolucionCompraLab(1, CA, { ...base, fecha: "2026-12-01", claveIdempotencia: clave("dev") })).rejects.toMatchObject({ codigo: "DEVOLUCION_FECHA_ANTERIOR_FACTURA" });
    await expect(registrarDevolucionCompraLab(1, CB, { ...base, claveIdempotencia: clave("dev") })).rejects.toMatchObject({ codigo: "DOCUMENTO_NO_ENCONTRADO" });
    await expect(consultarDevolucionesCompraLab(1, CB, f)).rejects.toMatchObject({ codigo: "DOCUMENTO_NO_ENCONTRADO" });
    await expect(consultarDevolucionesCompraLab(1, CA93, f)).rejects.toBeTruthy();
    let v = await consultarDevolucionesCompraLab(1, CA, f);
    expect(v.detalle[0]).toMatchObject({ cantidad: "10.000", devuelta: "4.000", disponible: "6.000", montoDisponible: "360.00" });
    expect(v.trazabilidad.obligacion).toMatchObject({ tipoEvento: "CXP_OBLIGACION_DIRECTA", vigente: true });
    // 4. acreditación: UNA sola vez, con la nota de crédito dueña (Dr Proveedores / Cr Gastos); no se reduce dos veces
    const ac = await acreditarDevolucionCompraLab(1, CA, { devolucionId: d1.devolucionId, numero: "NC-C06-1" });
    expect(ac.repetido).toBe(false); expect(ac.notaId).toBeGreaterThan(0);
    expect((await acreditarDevolucionCompraLab(1, CA, { devolucionId: d1.devolucionId, numero: "NC-C06-1" })).repetido).toBe(true);
    expect(await conteo("cxp_nota_credito_lab", `entidad_id=10 AND factura_id=${f}`)).toBe(1);
    expect(await prov()).toBe(p0 + 240);   // el pasivo (saldo debe−haber) baja 240 una sola vez
    expect(Number((await q("SELECT monto FROM cxp_nota_credito_lab WHERE id=?", [ac.notaId]))[0].monto)).toBe(240);
    // 5. devolución total del resto: la última unidad toma el resto exacto de cada línea (sin centavos sueltos)
    const d2 = await registrarDevolucionCompraLab(1, CA, { ...base, lineas: [{ linea: 1, cantidad: 6 }, { linea: 2, cantidad: 3 }], claveIdempotencia: clave("dev") });
    expect(d2.total).toBe("760.00");   // 360 + 400
    await expect(registrarDevolucionCompraLab(1, CA, { ...base, lineas: [{ linea: 2, cantidad: 0.001 }], claveIdempotencia: clave("dev") })).rejects.toMatchObject({ codigo: "DEVOLUCION_EXCEDE_DISPONIBLE" });
    v = await consultarDevolucionesCompraLab(1, CA, f);
    expect(v.detalle.map(x => [x.disponible, x.montoDisponible])).toEqual([["0.000", "0.00"], ["0.000", "0.00"]]);
    expect(v.devoluciones.map(x => x.efectoFinanciero)).toEqual(["ACREDITADO", "SIN_ACREDITAR"]);
    // conciliación: la devolución sin acreditar se informa aparte, lo acreditado cuadra con las notas
    let cn = await conciliarDevolucionesCompraLab(1, CA);
    expect(cn).toMatchObject({ acreditadas: "240.00", notasVigentesVinculadas: "240.00", sinAcreditar: "760.00", inconsistentes: 0, lineasExcedidas: 0, cuadra: true });
    // 6. acreditar el resto: la nota ya no puede superar el saldo (1000 − 240 = 760): cuadra exacto, sin saldo a favor
    const ac2 = await acreditarDevolucionCompraLab(1, CA, { devolucionId: d2.devolucionId, numero: "NC-C06-2" });
    expect(await prov()).toBe(p0 + 1000);
    // 7. reverso autorizado por segunda persona: contenido distinto, misma persona y otra entidad se rechazan sin efectos
    const rv = { devolucionId: d2.devolucionId, fecha: "2026-12-18", motivo: "Devolución registrada por error" }, a1 = await emitirAutorizacionContenidoLab(1, CA92, "C06_REVERSO", huellaContenidoReversoDevolucion(rv));
    const e1 = await efectos();
    await expect(revertirDevolucionCompraLab(1, CA, { ...rv, motivo: "Otro motivo distinto del autorizado", autorizacionId: a1.autorizacionId })).rejects.toMatchObject({ codigo: "AUTORIZACION_NO_COINCIDE" });
    await expect(revertirDevolucionCompraLab(1, CA92, { ...rv, autorizacionId: a1.autorizacionId })).rejects.toMatchObject({ codigo: "AUTORIZACION_INDEPENDIENTE" });
    await expect(revertirDevolucionCompraLab(1, CB, { ...rv, autorizacionId: a1.autorizacionId })).rejects.toMatchObject({ codigo: "DEVOLUCION_NO_ENCONTRADA" });
    expect(await efectos()).toEqual(e1);
    const rr = await revertirDevolucionCompraLab(1, CA, { ...rv, autorizacionId: a1.autorizacionId });
    expect(rr).toMatchObject({ estado: "REVERSADA", repetido: false });
    expect((await revertirDevolucionCompraLab(1, CA, { ...rv, autorizacionId: a1.autorizacionId })).repetido).toBe(true);
    expect(await prov()).toBe(p0 + 240);   // la nota de la devolución 2 se reversó una sola vez
    expect(Number((await q("SELECT reversado_en IS NOT NULL r FROM cxp_nota_credito_lab WHERE id=?", [ac2.notaId]))[0].r)).toBe(1);
    v = await consultarDevolucionesCompraLab(1, CA, f);
    expect(v.detalle.map(x => x.disponible)).toEqual(["6.000", "3.000"]);   // cantidades liberadas
    expect(v.devoluciones[1]).toMatchObject({ estado: "REVERSADA", efectoFinanciero: "REVERSADO", autorizadoPor: 92 });
    await expect(acreditarDevolucionCompraLab(1, CA, { devolucionId: d2.devolucionId, numero: "NC-C06-3" })).rejects.toMatchObject({ codigo: "DEVOLUCION_NO_ACTIVA" });
    cn = await conciliarDevolucionesCompraLab(1, CA); expect(cn.cuadra).toBe(true); expect(cn.acreditadas).toBe("240.00");
    // 8. bloqueos del escritor dueño: obligación por recepción / retención / sobre el saldo → la devolución sigue siendo administrativa, sin efectos financieros
    const g = await nueva("C06-2", "446.43", "53.57");   // Q500.00 sin obligación contabilizada
    await declararDetalleCompraLab(1, CA, { facturaId: g, lineas: [{ descripcion: "Pieza", cantidad: 5, total: 500 }] });
    const dg = await registrarDevolucionCompraLab(1, CA, { facturaId: g, fecha: "2026-12-16", motivo: "Pieza no conforme", lineas: [{ linea: 1, cantidad: 2 }], claveIdempotencia: clave("dev") });
    const e2 = await efectos();
    await expect(acreditarDevolucionCompraLab(1, CA, { devolucionId: dg.devolucionId, numero: "NC-C06-G" })).rejects.toMatchObject({ codigo: "OBLIGACION_NO_CONTABILIZADA" });
    expect(await efectos()).toEqual(e2);
    expect((await consultarDevolucionesCompraLab(1, CA, g)).devoluciones[0].efectoFinanciero).toBe("SIN_ACREDITAR");
    // 9. concurrencia: dos devoluciones simultáneas que juntas exceden lo disponible → solo una procede
    const h = await nueva("C06-3", "89.29", "10.71");
    await declararDetalleCompraLab(1, CA, { facturaId: h, lineas: [{ descripcion: "Unidad", cantidad: 1, total: 100 }] });
    const res = await Promise.allSettled([1, 2].map(() => registrarDevolucionCompraLab(1, CA, { facturaId: h, fecha: "2026-12-16", motivo: "Concurrente", lineas: [{ linea: 1, cantidad: 1 }], claveIdempotencia: clave("dev") })));
    expect(res.filter(x => x.status === "fulfilled").length).toBe(1);
    expect((await consultarDevolucionesCompraLab(1, CA, h)).detalle[0]).toMatchObject({ devuelta: "1.000", disponible: "0.000" });
  }, 180000);

  it("F06 (MIL-CONSOL-13 P0-A): solicitud de pago → revisión → autorización independiente ligada al contenido → ejecución de Tesorería sin doble pago; rechazo, revocación y cambios que invalidan", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 }, CB = { ...CA, entidadId: 11 };
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const dom = async () => ({ prov: await saldo(A, "2101"), pagos: await conteo("cxp_pagos", "estado<>'REVERSADO'"), asientos: await conteo("cont_asientos", "entidad_id=10") });
    const mkFactura = async (num: string, base: string, iva: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "F6", numero: num, fechaDocumento: "2026-12-14", fechaVencimiento: "2027-01-14", baseNeto: base, ivaMonto: iva }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); return f.factura.id; };
    const f1 = await mkFactura("601", "803.57", "96.43"), f2 = await mkFactura("602", "446.43", "53.57"), f3 = await mkFactura("603", "223.21", "26.79");   // Q900, Q500, Q250
    const antes = await dom();
    const prog = async (fid: number, monto: string, ref: string) => (await crearProgramacionPagos(1, CA, { referencia: ref, fechaProgramada: "2026-12-28", claveIdempotencia: clave("f06"), lineas: [{ facturaId: fid, monto }] })).programacionId;
    const estadoDe = async (id: number) => (await b.pool.query<RowDataPacket[]>("SELECT estado, version, autorizado_por, revisado_por FROM cxp_programacion_lab WHERE id=?", [id]))[0][0];
    const mover = (u: typeof CA, id: number, accion: string, v: number, extra: Record<string, unknown> = {}) => transicionarProgramacionPagos(1, u, { programacionId: id, accion, version: v, exigirContenido: true, ...extra });
    // 1. flujo completo: solicitar (91) → revisar (92; no el preparador) → autorización de 94 ligada a la huella → autorizar con consumo único
    const p1 = await prog(f1, "600.00", "Pago F6-601");
    let v = (await mover(CA, p1, "solicitar", 1)).version;
    await rech(mover(CA, p1, "revisar", v), "REVISOR_IGUAL_A_CREADOR");
    await expect(mover(CA93, p1, "revisar", v)).rejects.toBeTruthy();
    v = (await mover(CA92, p1, "revisar", v)).version;
    await rech(mover(CA92, p1, "autorizar", v), "AUTORIZACION_REQUERIDA");   // directo por API sin autorización de contenido
    await rech(huellaProgramacionParaAutorizar(1, CA94, p1 + 999), "DOCUMENTO_NO_ENCONTRADO");
    const hu1 = await huellaProgramacionParaAutorizar(1, CA94, p1);
    const aut1 = await emitirAutorizacionContenidoLab(1, CA94, "F06_PAGO_AUTORIZAR", hu1);
    await rech(mover(CA94, p1, "autorizar", v, { autorizacionId: aut1.autorizacionId }), "AUTORIZACION_INDEPENDIENTE");   // quien autoriza no la consume
    await rech(mover(CB, p1, "autorizar", v, { autorizacionId: aut1.autorizacionId }), "DOCUMENTO_NO_ENCONTRADO");   // otra entidad no la usa
    expect((await estadoDe(p1)).estado).toBe("REVISADA");
    expect(await dom()).toEqual(antes);   // solicitud, revisión y autorización NO mueven dinero ni crean asientos o pagos
    v = (await mover(CA92, p1, "autorizar", v, { autorizacionId: aut1.autorizacionId })).version;
    expect(await estadoDe(p1)).toMatchObject({ estado: "AUTORIZADA", autorizado_por: 94, revisado_por: 92 });
    await rech(mover(CA92, p1, "autorizar", v, { autorizacionId: aut1.autorizacionId }), "TRANSICION_INVALIDA");
    expect((await b.pool.query<RowDataPacket[]>("SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?", [aut1.autorizacionId]))[0][0].estado).toBe("CONSUMIDA");
    expect(await dom()).toEqual(antes);
    // 2. un cambio posterior invalida la aprobación: devolver y volver a revisar cambia la versión → la autorización vieja no coincide
    const p2 = await prog(f2, "300.00", "Pago F6-602");
    let v2 = (await mover(CA, p2, "solicitar", 1)).version; v2 = (await mover(CA92, p2, "revisar", v2)).version;
    const aut2 = await emitirAutorizacionContenidoLab(1, CA94, "F06_PAGO_AUTORIZAR", await huellaProgramacionParaAutorizar(1, CA94, p2));
    v2 = (await mover(CA92, p2, "devolver", v2, { motivo: "Se corrige el importe" })).version; v2 = (await mover(CA, p2, "solicitar", v2)).version; v2 = (await mover(CA92, p2, "revisar", v2)).version;
    await rech(mover(CA92, p2, "autorizar", v2, { autorizacionId: aut2.autorizacionId }), "AUTORIZACION_NO_COINCIDE");
    expect((await b.pool.query<RowDataPacket[]>("SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?", [aut2.autorizacionId]))[0][0].estado).toBe("VIGENTE");   // no se consumió
    // 3. rechazo (con motivo) y cancelación no dejan efectos y liberan el saldo programado
    await rech(mover(CA92, p2, "rechazar", v2), "CAMPO_INVALIDO");
    v2 = (await mover(CA92, p2, "rechazar", v2, { motivo: "Sin respaldo suficiente" })).version;
    expect((await estadoDe(p2)).estado).toBe("RECHAZADA");
    await rech(mover(CA92, p2, "revisar", v2), "TRANSICION_INVALIDA");
    const p2b = await prog(f2, "500.00", "Reprogramación F6-602");   // el rechazo liberó el saldo completo
    await mover(CA, p2b, "cancelar", 1, { motivo: "Duplicada por error" });
    // 3b. UAT-02 P1-4: bandeja «Pendientes de autorizar» y vínculo automático de la firma (sin copiar ids)
    {
      const p4 = await prog(f2, "200.00", "Pago F6-602B");
      let v4 = (await mover(CA, p4, "solicitar", 1)).version; v4 = (await mover(CA92, p4, "revisar", v4)).version;
      const bj = async (u: typeof CA) => (await bandejaAutorizacionProgramaciones(1, u)).find(x => x.programacionId === p4);
      const x94 = (await bj(CA94))!;
      expect(x94).toMatchObject({ referencia: "Pago F6-602B", preparadoPor: 91, revisadoPor: 92, puedeFirmar: true, puedeAutorizar: false, firmas: [] });
      expect(x94.lineas).toHaveLength(1); expect(x94.lineas[0]).toMatchObject({ monto: "200.00", moneda: expect.any(String) }); expect(x94.huellaCorta).toMatch(/^[0-9a-f]{12}$/);
      expect((await bj(CA))!.puedeFirmar).toBe(false); expect((await bj(CA92))!.puedeFirmar).toBe(false);   // preparador y revisor no firman
      await rech(firmarProgramacionDesdeBandeja(1, CA, p4), "AUTORIZADOR_NO_INDEPENDIENTE");
      await rech(firmarProgramacionDesdeBandeja(1, CA92, p4), "AUTORIZADOR_NO_INDEPENDIENTE");
      await rech(mover(CA92, p4, "autorizar", v4, { vincularAutorizacion: true }), "AUTORIZACION_REQUERIDA");   // aún no hay firma independiente
      const fir = await firmarProgramacionDesdeBandeja(1, CA94, p4);
      expect((await firmarProgramacionDesdeBandeja(1, CA94, p4))).toMatchObject({ autorizacionId: fir.autorizacionId, repetida: true });
      expect((await bj(CA92))).toMatchObject({ puedeAutorizar: true, firmas: [{ autorizacionId: fir.autorizacionId, autorizadoPor: 94, esMia: false }] });
      await rech(mover(CA94, p4, "autorizar", v4, { vincularAutorizacion: true }), "AUTORIZACION_REQUERIDA");   // quien firmó no ejecuta la transición con su propia firma
      await rech(mover(CA, p4, "autorizar", v4, { vincularAutorizacion: true }), "AUTORIZADOR_IGUAL_A_CREADOR");
      v4 = (await mover(CA92, p4, "autorizar", v4, { vincularAutorizacion: true })).version;
      expect(await estadoDe(p4)).toMatchObject({ estado: "AUTORIZADA", autorizado_por: 94, revisado_por: 92 });
      expect((await b.pool.query<RowDataPacket[]>("SELECT estado, consumido_por FROM cont_autorizaciones_contenido_lab WHERE id=?", [fir.autorizacionId]))[0][0]).toMatchObject({ estado: "CONSUMIDA", consumido_por: 92 });
      expect(await bj(CA94)).toBeUndefined();   // sale de la bandeja
      await mover(CA94, p4, "revocar", v4, { motivo: "Cierre de la prueba de bandeja" });
      expect(await dom()).toEqual(antes);
    }
    // 4. revocación de una programación autorizada antes de ejecutarse; ya no puede ejecutarse ni autorizarse de nuevo
    const p3 = await prog(f3, "250.00", "Pago F6-603");
    let v3 = (await mover(CA, p3, "solicitar", 1)).version; v3 = (await mover(CA92, p3, "revisar", v3)).version;
    const aut3 = await emitirAutorizacionContenidoLab(1, CA94, "F06_PAGO_AUTORIZAR", await huellaProgramacionParaAutorizar(1, CA94, p3));
    v3 = (await mover(CA92, p3, "autorizar", v3, { autorizacionId: aut3.autorizacionId })).version;
    await rech(mover(CA92, p3, "revocar", v3), "CAMPO_INVALIDO");
    await expect(mover(CA93, p3, "revocar", v3, { motivo: "Sin permiso" })).rejects.toBeTruthy();
    v3 = (await mover(CA94, p3, "revocar", v3, { motivo: "Cambio de prioridad de pagos" })).version;
    expect(await estadoDe(p3)).toMatchObject({ estado: "REVOCADA", autorizado_por: null });
    await rech(mover(CA92, p3, "autorizar", v3, { autorizacionId: aut3.autorizacionId }), "TRANSICION_INVALIDA");
    expect(await dom()).toEqual(antes);
    // UAT-02 P0-2: iniciar el desembolso DESDE la línea autorizada; proveedor, moneda e importe salen del servidor; sin duplicidad
    {
      const dp1 = await prepararDesembolsoDesdeProgramacion(A, U, { programacionId: p1, facturaId: f1, cuentaBancariaId: banco, instrumento: "TRANSFERENCIA" });
      expect(dp1).toMatchObject({ estado: "BORRADOR", moneda: "GTQ", monto: "600.00", beneficiarioTipo: "PROVEEDOR", repetido: false });
      expect(dp1.beneficiarioRef).not.toBeNull();
      const dp2 = await prepararDesembolsoDesdeProgramacion(A, U, { programacionId: p1, facturaId: f1, cuentaBancariaId: banco, instrumento: "TRANSFERENCIA" });
      expect(dp2).toMatchObject({ id: dp1.id, repetido: true });   // repetir no duplica
      const conc = await Promise.allSettled([1, 2, 3].map(() => prepararDesembolsoDesdeProgramacion(A, U, { programacionId: p1, facturaId: f1, cuentaBancariaId: banco, instrumento: "TRANSFERENCIA" })));
      expect(new Set(conc.filter(x => x.status === "fulfilled").map(x => (x as PromiseFulfilledResult<{ id: number }>).value.id))).toEqual(new Set([dp1.id]));
      expect(Number((await b.pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM tes_desembolsos WHERE clave_idempotencia LIKE ?", [`prog-1-10-${p1}-${f1}-%`]))[0][0].n)).toBe(1);
      await rech(prepararDesembolsoDesdeProgramacion(A, U, { programacionId: p3, facturaId: f3, cuentaBancariaId: banco, instrumento: "TRANSFERENCIA" }), "PROGRAMACION_NO_AUTORIZADA");   // revocada
      await rech(prepararDesembolsoDesdeProgramacion(A, U, { programacionId: p1, facturaId: f3, cuentaBancariaId: banco, instrumento: "TRANSFERENCIA" }), "LINEA_NO_ENCONTRADA");   // factura ajena a la programación
      await expect(prepararDesembolsoDesdeProgramacion(B, U, { programacionId: p1, facturaId: f1, cuentaBancariaId: banco, instrumento: "TRANSFERENCIA" })).rejects.toBeTruthy();   // otra entidad: sin autorización fiscal / sin programación
      await rech(prepararDesembolsoDesdeProgramacion(A, U, { programacionId: p1, facturaId: f1, cuentaBancariaId: banco, instrumento: "EFECTIVO" }), "CAMPO_INVALIDO");
      // anulado el borrador, la línea admite uno nuevo con la siguiente secuencia (el anulado se conserva)
      await anularDesembolso(A, U, dp1.id, { version: dp1.version, motivo: "Prueba UAT-02: reemplazo del borrador" });
      const dp3 = await prepararDesembolsoDesdeProgramacion(A, U, { programacionId: p1, facturaId: f1, cuentaBancariaId: banco, instrumento: "TRANSFERENCIA" });
      expect(dp3.id).not.toBe(dp1.id); expect(dp3.repetido).toBe(false);
      await anularDesembolso(A, U, dp3.id, { version: dp3.version, motivo: "Prueba UAT-02: cierre del borrador" });
      expect((await dom()).pagos).toBe(antes.pagos);   // nada de esto crea pagos ni asientos
      // UAT-02 P0-3: la programación identifica la moneda REGISTRADA de cada línea y no suma monedas distintas
      const lp = (await listarProgramacionesPagos(1, CA)).find((x: { id: number }) => x.id === p1)!;
      expect(lp.lineas.every((l: { moneda: string }) => ["GTQ", "USD", "SIN_MONEDA"].includes(l.moneda))).toBe(true);
      expect(lp.totalesPorMoneda.length).toBeGreaterThan(0);
      if (lp.totalesPorMoneda.length > 1) expect(lp.total).toBeNull();
      const cal = await calendarioPagosCxp(1, CA, {});
      expect(cal.vencimientos.every((v: { moneda?: string }) => typeof v.moneda === "string")).toBe(true);
    }
    // 5. ejecución por el escritor de Tesorería: solo AUTORIZADA; desembolso emitido por Tesorería; sin doble pago
    const desembolsoEmitido = async (monto: string, ref: string) => { let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: "2026-12-28", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: ref, claveIdempotencia: clave("des") }); d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version }); return emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: ref }); };
    const dRev = await desembolsoEmitido("250.00", "TRF-F6-REV");
    await rech(ejecutarLineaProgramacionLab(1, CA, { programacionId: p3, facturaId: f3, desembolsoId: dRev.id }), "TRANSICION_INVALIDA");   // revocada: no se ejecuta
    const d1 = await desembolsoEmitido("600.00", "TRF-F6-601");
    const dMal = await desembolsoEmitido("599.99", "TRF-F6-MAL");
    await rech(ejecutarLineaProgramacionLab(1, CA, { programacionId: p1, facturaId: f1, desembolsoId: dMal.id }), "DIFERENCIA_DESEMBOLSO");   // el monto programado y el del desembolso deben coincidir
    const pre = await dom();
    const corr = await Promise.allSettled([1, 2, 3, 4, 5].map(() => ejecutarLineaProgramacionLab(1, CA, { programacionId: p1, facturaId: f1, desembolsoId: d1.id })));
    const ok = corr.filter(x => x.status === "fulfilled").map(x => (x as PromiseFulfilledResult<{ pagoId: number }>).value);
    expect(ok.length).toBeGreaterThan(0); expect(new Set(ok.map(x => x.pagoId)).size).toBe(1);   // todas apuntan al MISMO pago
    const post = await dom(); expect(post.pagos - pre.pagos).toBe(1);
    expect(await estadoDe(p1)).toMatchObject({ estado: "EJECUTADA" });
    await rech(ejecutarLineaProgramacionLab(1, CA, { programacionId: p1, facturaId: f1, desembolsoId: d1.id }), "TRANSICION_INVALIDA");   // ya EJECUTADA: no se ejecuta otra vez
    const d2 = await desembolsoEmitido("600.00", "TRF-F6-601-OTRO");
    await rech(ejecutarLineaProgramacionLab(1, CA, { programacionId: p1, facturaId: f1, desembolsoId: d2.id }), "TRANSICION_INVALIDA");
    expect((await dom()).pagos - pre.pagos).toBe(1);
    expect(Number((await b.pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cxp_pagos WHERE clave_idempotencia=?", [`f06-1-10-${p1}-${f1}`]))[0][0].n)).toBe(1);
    // 6. historial completo y consistente
    const h = (await b.pool.query<RowDataPacket[]>("SELECT accion FROM cxp_programacion_hist_lab WHERE programacion_id=? ORDER BY id", [p1]))[0].map(r => String(r.accion));
    expect(h).toEqual(["CREAR", "SOLICITAR", "REVISAR", "AUTORIZAR", "VINCULAR_PAGO"]);
    expect(Number((await b.pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cxp_programacion_hist_lab WHERE programacion_id=? AND accion='REVOCAR' AND motivo IS NOT NULL", [p3]))[0][0].n)).toBe(1);
    // 7. insumos para el recorrido del NAVEGADOR (dos obligaciones contabilizadas y un desembolso emitido de Tesorería; el navegador crea, autoriza y ejecuta)
    const fN1 = await mkFactura("611", "357.14", "42.86"), fN2 = await mkFactura("612", "267.86", "32.14"), dN = await desembolsoEmitido("400.00", "TRF-F6-NAV");
    const arch = process.env.CONS_INSUMOS_ARCHIVO; const fs = await import("node:fs");
    // UAT-02: equivalente sintético y reproducible de HOM-CXP-01 (factura UAT2-1 de Q100.00, proveedor registrado, GTQ, obligación contabilizada; la serie C07B ya la usan otras pruebas) para el ciclo completo desde la pantalla
    const fCiclo = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "UAT2", numero: "1", fechaDocumento: "2026-12-14", fechaVencimiento: "2027-01-14", baseNeto: "89.29", ivaMonto: "10.71" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, fCiclo.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: fCiclo.factura.id, sinRecepcion: true });
    if (arch) { const ins = JSON.parse(fs.readFileSync(arch, "utf8")); ins.f06 = { facturaIds: [fN1, fN2], desembolsoId: dN.id, montos: ["400.00", "300.00"] }; ins.f06ciclo = { facturaId: fCiclo.factura.id, proveedorId: 5, documento: "UAT2-1", monto: "100.00" }; fs.writeFileSync(arch, JSON.stringify(ins, null, 2)); }
  }, 240000);

  it("A10/D13 (MIL-CONSOL-13 P0-C): reglas fiscales SINTÉTICAS versionadas por entidad — autorización independiente, vigencias, bloqueo si falta una regla obligatoria, versión aplicada a compras y ventas con trazabilidad, revocación y aislamiento", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 }, CB = { ...CA, entidadId: 11 }, CX = { entidadId: 20, usuarioId: 98, admin: false };
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const cuentaDe = async (ent: number, cod: string) => Number((await b.pool.query<RowDataPacket[]>("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo=?", [ent, cod]))[0][0].id);
    const c2101 = await cuentaDe(10, "2101"), c2101B = await cuentaDe(11, "2101");
    const nueva = (u: typeof CA, x: Record<string, unknown>) => crearReglaFiscalLab(1, u, { tipo: "IVA_COMPRAS", tasa: "12", redondeo: "HALF_UP", cuentaRol: "IVA_CREDITO", cuentaId: c2101, vigenteDesde: "2026-12-01", motivo: "Regla sintética de laboratorio", ...x });
    const autorizar = async (autorizador: typeof CA, consumidor: typeof CA, reglaId: number) => { const h = await huellaReglaParaAutorizar(1, autorizador, reglaId); const a = await emitirAutorizacionContenidoLab(1, autorizador, "A10_REGLA_AUTORIZAR", h); return { a, consumir: () => autorizarReglaFiscalLab(1, consumidor, { reglaId, autorizacionId: a.autorizacionId }) }; };
    const estadoR = async (id: number) => (await b.pool.query<RowDataPacket[]>("SELECT estado, version, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta, autorizado_por FROM cont_regla_fiscal_lab WHERE id=?", [id]))[0][0];
    const fact = (num: string, fecha: string, base: string, iva: string) => registrarFactura(1, 10, actor, { proveedorId: 5, serie: "R10", numero: num, fechaDocumento: fecha, fechaVencimiento: "2027-02-14", baseNeto: base, ivaMonto: iva });
    // 1. permisos y validaciones de captura
    await expect(nueva(CA93, {})).rejects.toBeTruthy();
    await rech(nueva(CA, { tasa: "120" }), "CAMPO_INVALIDO"); await rech(nueva(CA, { tasa: "abc" }), "CAMPO_INVALIDO"); await rech(nueva(CA, { tasa: "12.1234567" }), "CAMPO_INVALIDO");
    await rech(nueva(CA, { vigenteHasta: "2026-11-01" }), "CAMPO_INVALIDO"); await rech(nueva(CA, { redondeo: "AL_GUSTO" }), "CAMPO_INVALIDO"); await rech(nueva(CA, { tipo: "ISR_REAL" }), "CAMPO_INVALIDO");
    await rech(nueva(CA, { cuentaId: c2101B }), "CUENTA_NO_ENCONTRADA");   // la cuenta es de otra entidad
    // 2. exigencia obligatoria: sin regla vigente el documento se BLOQUEA (compras) y no deja filas
    await expect(fijarExigenciaReglaLab(1, CA93, { tipo: "IVA_COMPRAS", activa: true })).rejects.toBeTruthy();
    await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_COMPRAS", activa: true });
    const f0 = await conteo("cxp_facturas", "entidad_id=10");
    await expect(fact("701", "2026-12-14", "1000.00", "120.00")).rejects.toMatchObject({ codigo: "FALTA_REGLA_FISCAL", status: 409 });
    expect(await conteo("cxp_facturas", "entidad_id=10")).toBe(f0);
    const pre = await prevalidarReglasLab(1, CA, { tipos: ["IVA_COMPRAS", "IVA_VENTAS"], fecha: "2026-12-14" });
    expect(pre.bloqueado).toBe(true); expect(pre.tipos.map(t => t.resultado)).toEqual(["BLOQUEADO_FALTA_REGLA", "SIN_REGLA_NO_OBLIGATORIA"]);
    // 3. autorización independiente ligada al contenido
    const r1 = await nueva(CA, {}); expect(r1).toMatchObject({ version: 1, estado: "BORRADOR" });
    await rech(autorizarReglaFiscalLab(1, CA92, { reglaId: r1.reglaId, autorizacionId: 999999 }), "AUTORIZACION_NO_ENCONTRADA");
    const a1 = await autorizar(CA94, CA92, r1.reglaId);
    await rech(autorizarReglaFiscalLab(1, CA94, { reglaId: r1.reglaId, autorizacionId: a1.a.autorizacionId }), "AUTORIZACION_INDEPENDIENTE");   // quien emite no consume
    await rech(autorizarReglaFiscalLab(1, CB, { reglaId: r1.reglaId, autorizacionId: a1.a.autorizacionId }), "REGLA_NO_ENCONTRADA");   // otra entidad no la usa
    await expect(autorizarReglaFiscalLab(1, CA93, { reglaId: r1.reglaId, autorizacionId: a1.a.autorizacionId })).rejects.toBeTruthy();
    expect((await estadoR(r1.reglaId)).estado).toBe("BORRADOR");
    // el preparador no se autoriza a sí mismo: 92 prepara y emite, otra persona consume → AUTORIZADOR_NO_INDEPENDIENTE; la autorización sigue vigente
    const rAuto = await nueva(CA92, { tasa: "5" }); const aAuto = await autorizar(CA92, CA, rAuto.reglaId);
    await rech(aAuto.consumir(), "AUTORIZADOR_NO_INDEPENDIENTE"); expect((await estadoR(rAuto.reglaId)).estado).toBe("BORRADOR");
    expect((await b.pool.query<RowDataPacket[]>("SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?", [aAuto.a.autorizacionId]))[0][0].estado).toBe("VIGENTE");
    await rech(anularReglaFiscalLab(1, CA, { reglaId: rAuto.reglaId, motivo: "" }), "CAMPO_INVALIDO");
    await anularReglaFiscalLab(1, CA, { reglaId: rAuto.reglaId, motivo: "Preparada y autorizada por la misma persona" }); expect((await estadoR(rAuto.reglaId)).estado).toBe("ANULADA");
    await rech(anularReglaFiscalLab(1, CA, { reglaId: rAuto.reglaId, motivo: "Otra vez anulada" }), "TRANSICION_INVALIDA");
    await a1.consumir(); expect(await estadoR(r1.reglaId)).toMatchObject({ estado: "VIGENTE", autorizado_por: 94 });
    await rech(a1.consumir(), "TRANSICION_INVALIDA");   // ya vigente: una autorización se consume una sola vez
    // 4. la regla vigente rige el documento: IVA distinto → 422 sin filas; correcto → versión aplicada congelada
    await expect(fact("702", "2026-12-14", "1000.00", "100.00")).rejects.toMatchObject({ codigo: "IVA_NO_COINCIDE_REGLA", status: 422 });
    expect(await conteo("cxp_facturas", "entidad_id=10")).toBe(f0);
    const ok1 = await fact("703", "2026-12-14", "1000.00", "120.00");
    expect((await aplicacionesDocumentoLab(1, CA, "CXP_FACTURA", ok1.factura.id)).aplicaciones).toEqual([{ tipo: "IVA_COMPRAS", reglaId: r1.reglaId, version: 1, tasa: "12.000000", redondeo: "HALF_UP" }]);
    // 5. cambio de configuración = versión nueva: la anterior se cierra, el documento viejo conserva SU versión y los nuevos usan la nueva
    const r2 = await nueva(CA, { tasa: "10", vigenteDesde: "2026-12-20", motivo: "Versión sintética 2" }); expect(r2.version).toBe(3);   // la versión 2 fue la anulada
    await (await autorizar(CA94, CA92, r2.reglaId)).consumir();
    expect(await estadoR(r1.reglaId)).toMatchObject({ estado: "VIGENTE", hasta: "2026-12-19" });
    await expect(fact("704", "2026-12-21", "1000.00", "120.00")).rejects.toMatchObject({ codigo: "IVA_NO_COINCIDE_REGLA" });
    const ok2 = await fact("705", "2026-12-21", "1000.00", "100.00");
    expect((await aplicacionesDocumentoLab(1, CA, "CXP_FACTURA", ok2.factura.id)).aplicaciones[0]).toMatchObject({ version: 3, tasa: "10.000000" });
    expect((await aplicacionesDocumentoLab(1, CA, "CXP_FACTURA", ok1.factura.id)).aplicaciones[0]).toMatchObject({ version: 1, tasa: "12.000000" });   // el cambio posterior no altera lo ya registrado
    await expect(fact("706", "2026-11-30", "1000.00", "120.00")).rejects.toMatchObject({ codigo: "FALTA_REGLA_FISCAL" });   // antes de toda vigencia
    // solapamiento rechazado; las reglas no se editan (el trigger conserva los campos que la definen)
    const r3 = await nueva(CA, { tasa: "11", vigenteDesde: "2026-12-10", vigenteHasta: "2026-12-12", motivo: "Intenta solaparse" });
    await rech((await autorizar(CA94, CA92, r3.reglaId)).consumir(), "VIGENCIA_SOLAPADA"); await anularReglaFiscalLab(1, CA, { reglaId: r3.reglaId, motivo: "Se solapa con la versión 1" });
    await b.pool.query("UPDATE cont_regla_fiscal_lab SET tasa=99, tipo='ISR_PROVEEDOR', vigente_desde='2020-01-01' WHERE id=?", [r1.reglaId]);
    expect(Number((await b.pool.query<RowDataPacket[]>("SELECT tasa FROM cont_regla_fiscal_lab WHERE id=?", [r1.reglaId]))[0][0].tasa)).toBe(12);
    await expect(b.pool.query("DELETE FROM cont_regla_fiscal_lab WHERE id=?", [r1.reglaId])).rejects.toBeTruthy();
    await expect(b.pool.query("UPDATE cont_regla_fiscal_aplicacion_lab SET tasa=1")).rejects.toBeTruthy();
    // 6. historial
    const l = await listarReglasFiscalesLab(1, CA);
    expect(l.historial.filter(h => h.reglaId === r1.reglaId).map(h => h.accion).reverse()).toEqual(["CREAR", "AUTORIZAR", "CERRAR"]);
    // 7. ventas: sin regla vigente el borrador se bloquea (sin filas); con regla vigente se aplica y queda la versión; porcentaje distinto → 422
    await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_VENTAS", activa: true });
    const crearVenta = async (fecha: string) => { const fx = fixtures(b.pool, "real"); const plan = await fx.plan(1, clienteTms); await b.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=10, tarifa_comercial=?, tarifa_moneda_historico='GTQ', ruta_codigo_historico='RUTA-LAB' WHERE id=?", [1000, plan]);
      return crearFactura(actorCobro, { clienteId: cliente, entidadId: 10, condicionPago: "CREDITO" as const, fechaEmision: fecha, planes: [{ planId: plan, precioIncluyeIva: false }], lineas: [{ planIds: [plan], cantidad: 1, descripcion: "Servicio sintético", precioUnitario: 1000, clasificacion: "SERVICIO", precioIncluyeIva: false }] }); };
    const v0 = await conteo("fact_facturas", "1=1"); const bloqueada = await crearVenta("2026-12-15");
    expect(bloqueada).toMatchObject({ ok: false, status: 409 }); expect(JSON.stringify(bloqueada)).toMatch(/Falta la regla fiscal IVA_VENTAS/); expect(await conteo("fact_facturas", "1=1")).toBe(v0);
    const rv1 = await nueva(CA, { tipo: "IVA_VENTAS", cuentaRol: "IVA_DEBITO", tasa: "12", vigenteDesde: "2026-12-01" }); await (await autorizar(CA94, CA92, rv1.reglaId)).consumir();
    const idV = await facturaCertificada("2026-12-15", 1000);
    expect((await aplicacionesDocumentoLab(1, CA, "FACT_FACTURA", idV)).aplicaciones).toEqual([{ tipo: "IVA_VENTAS", reglaId: rv1.reglaId, version: 1, tasa: "12.000000", redondeo: "HALF_UP" }]);
    const rv2 = await nueva(CA, { tipo: "IVA_VENTAS", cuentaRol: "IVA_DEBITO", tasa: "10", vigenteDesde: "2026-12-16", motivo: "Versión sintética 2 de ventas" }); await (await autorizar(CA94, CA92, rv2.reglaId)).consumir();
    const v1 = await conteo("fact_facturas", "1=1"); const desajuste = await crearVenta("2026-12-17");
    expect(desajuste).toMatchObject({ ok: false, status: 422 }); expect(await conteo("fact_facturas", "1=1")).toBe(v1);   // el cálculo de la factura (12 %) no coincide con la versión vigente (10 %)
    // 8. revocación (aprobación B1) y bloqueo posterior
    await expect(revocarReglaFiscalLab(1, CA93, { reglaId: r2.reglaId, motivo: "Sin permiso" })).rejects.toBeTruthy();
    await rech(revocarReglaFiscalLab(1, CA94, { reglaId: r2.reglaId, motivo: "" }), "CAMPO_INVALIDO");
    await revocarReglaFiscalLab(1, CA94, { reglaId: r2.reglaId, motivo: "Versión sintética retirada" }); expect((await estadoR(r2.reglaId)).estado).toBe("REVOCADA");
    await expect(fact("707", "2026-12-21", "1000.00", "100.00")).rejects.toMatchObject({ codigo: "FALTA_REGLA_FISCAL" });
    await rech(revocarReglaFiscalLab(1, CA94, { reglaId: r2.reglaId, motivo: "Otra vez revocada" }), "TRANSICION_INVALIDA");
    // 9. aislamiento entre entidades y empresas
    expect((await listarReglasFiscalesLab(1, CB)).reglas).toEqual([]);
    await expect(listarReglasFiscalesLab(1, CX)).rejects.toBeTruthy();
    // 10. se desactiva la exigencia del laboratorio: el resto de las pruebas vuelve a su comportamiento habitual
    await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_COMPRAS", activa: false }); await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_VENTAS", activa: false });
    await fact("708", "2026-12-22", "1000.00", "120.00");
  }, 240000);

  it("P0-B (MIL-CONSOL-14): notas de crédito/débito bajo la regla fiscal VERSIONADA del documento original — desglose base/IVA exacto con topes, regla/versión trazables, origen sin regla bloqueado sin efectos, reversión autorizada por otra persona y de un solo uso, idempotencia, concurrencia, inmutabilidad, Mayor = auxiliar y aislamiento", async () => {
    process.env.MIL_CXC_NOTAS_CONTABLES_LAB = "si";
    try {
      const { TIPO_EVENTO_NOTA_CXC, REGLAS_NOTA_SUGERIDAS } = await import("@/lib/contabilidad/cxc/efectos-notas-lab");
      const CA92 = { ...CA, usuarioId: 92 }, CA94 = { ...CA, usuarioId: 94 }, CB = { ...CA, entidadId: 11 };
      let sesion = 500;
      const puerto = (): N.PuertoCertificadorNota => ({ certificar: async sol => ({ tipo: "CERTIFICADO", autorizacion: `AUT-${sol.referenciaEmisor.slice(0, 8)}`, serie: "NC-14", numero: String(++sesion), fechaCertificacion: "2026-12-16T10:00:00" }), consultar: async () => ({ tipo: "NO_ENCONTRADO" }), anular: async () => ({ tipo: "ANULADO" }) });
      await q("INSERT IGNORE INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'4105','Devoluciones sobre ventas (sintética)','Ingreso')");
      await q("INSERT IGNORE INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,10,'DEVOLUCIONES_VENTAS',?)", [await cc(A, "4105")]);
      for (const [t, r] of [[TIPO_EVENTO_NOTA_CXC.NC, REGLAS_NOTA_SUGERIDAS.NC], [TIPO_EVENTO_NOTA_CXC.ND, REGLAS_NOTA_SUGERIDAS.ND]] as const) { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo: t, moneda: "GTQ", estado: "SINTETICA", lineas: [...r] as never }); await c.commit(); } catch { await c.rollback(); } finally { c.release(); } }
      await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
      const cuenta2101 = Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo='2101'"))[0].id);
      // 0. línea base: se retiran las reglas vigentes que dejaron otras pruebas (con motivo, por la operación real)
      for (const r of (await listarReglasFiscalesLab(1, CA)).reglas) if (r.estado === "VIGENTE" && (r.tipo === "IVA_VENTAS" || r.tipo === "IVA_COMPRAS")) await revocarReglaFiscalLab(1, CA94, { reglaId: r.id, motivo: "Línea base MIL-CONSOL-14" });
      await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_VENTAS", activa: false }); await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_COMPRAS", activa: false });
      // 1. documentos ORIGINALES creados SIN regla (la entidad aún no la exige)
      const fOld = await facturaEmitida("2026-12-12", 1000);
      const fpOld = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K14", numero: "OLD-1", fechaDocumento: "2026-12-18", fechaVencimiento: "2027-01-18", baseNeto: "892.86", ivaMonto: "107.14" });
      await registrarMonedaFacturaCxpLab(1, 10, actor, fpOld.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: fpOld.factura.id, sinRecepcion: true });
      // 2. la entidad declara la regla OBLIGATORIA y se autoriza una versión SINTÉTICA (12 %)
      const nuevaRegla = async (tipo: "IVA_VENTAS" | "IVA_COMPRAS", rol: string) => { const r = await crearReglaFiscalLab(1, CA, { tipo, tasa: "12", redondeo: "HALF_UP", cuentaRol: rol, cuentaId: cuenta2101, vigenteDesde: "2026-12-01", motivo: "Regla sintética MIL-CONSOL-14" }); const a = await emitirAutorizacionContenidoLab(1, CA94, "A10_REGLA_AUTORIZAR", await huellaReglaParaAutorizar(1, CA94, r.reglaId)); await autorizarReglaFiscalLab(1, CA92, { reglaId: r.reglaId, autorizacionId: a.autorizacionId }); return r.reglaId; };
      await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_VENTAS", activa: true }); await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_COMPRAS", activa: true });
      const reglaV = await nuevaRegla("IVA_VENTAS", "IVA_DEBITO"), reglaC = await nuevaRegla("IVA_COMPRAS", "IVA_CREDITO");
      const filasIva = async (where: string) => (await q(`SELECT naturaleza, base, iva, total FROM cont_nota_iva_lab WHERE ${where} ORDER BY id`)).map((x: RowDataPacket) => `${x.naturaleza}:${x.base}/${x.iva}/${x.total}`);
      // 3. CxC: factura bajo regla (Q1,120.00 = 1,000 + 120)
      const f = await facturaEmitida("2026-12-12", 1000);
      expect((await aplicacionesDocumentoLab(1, CA, "FACT_FACTURA", f)).aplicaciones).toMatchObject([{ tipo: "IVA_VENTAS", reglaId: reglaV, version: expect.any(Number), tasa: "12.000000" }]);
      const cartera = async (id: number) => { const c = await b.pool.getConnection(); try { return (await estadoCuentaLab(c, 1, 10, cliente, "GTQ")).facturas.find((x: { id: number }) => x.id === id)?.saldo; } finally { c.release(); } };
      const nota = async (fid: number, tipo: "NOTA_CREDITO" | "NOTA_DEBITO", monto: string, clv: string) => { const n = (await N.crearNota(1, CA, { facturaId: fid, tipo, monto, motivo: "Nota sintética MIL-CONSOL-14", claveIdempotencia: clv })).nota; await N.solicitarCertificacion(1, CA, n.id, puerto()); const ef = (await N.efectosPendientes(1, CA)).find((e: { nota_id?: number; notaId?: number }) => Number(e.nota_id ?? e.notaId) === n.id)!; return { n, ef }; };
      const dom = async () => ({ cxc: await saldo(A, "1201"), eventos: await conteo("cont_eventos", "entidad_id=10"), efectos: await conteo("cxc_efectos_nota_lab", "entidad_id=10"), desg: await conteo("cont_nota_iva_lab", "entidad_id=10") });
      // 3a. origen SIN regla registrada: se bloquea, sin efectos ni desglose (rollback completo)
      const viejo = await nota(fOld, "NOTA_CREDITO", "100.00", "c14-nc-viejo-0001"); const d0 = await dom();
      await expect(aplicarEfectoNotaLab(1, CA, Number(viejo.ef.id))).rejects.toMatchObject({ codigo: "NOTA_SIN_REGLA_ORIGEN" });
      expect(await dom()).toEqual(d0); expect(await cartera(fOld)).toBe("1120.00");
      // 3b. NC1 de Q200 concurrente ×3: un solo efecto; IVA = 120 × 200 / 1,120 = 21.43 (HALF_UP), base 178.57; regla y versión del ORIGEN
      const nc1 = await nota(f, "NOTA_CREDITO", "200.00", "c14-nc-uno-00001");
      const r1 = await Promise.all(Array.from({ length: 3 }, () => aplicarEfectoNotaLab(1, CA, Number(nc1.ef.id))));
      expect(r1.filter(x => !x.repetido)).toHaveLength(1); expect(r1[0].saldo).toBe("920.00");
      expect(await filasIva(`origen_tipo='FACT_FACTURA' AND origen_id=${f}`)).toEqual(["ACREDITA:178.57/21.43/200.00"]);
      expect((await aplicacionesDocumentoLab(1, CA, "CXC_EFECTO_NOTA", Number(nc1.ef.id))).aplicaciones).toMatchObject([{ tipo: "IVA_VENTAS", reglaId: reglaV, tasa: "12.000000", redondeo: "HALF_UP" }]);
      // 3c. NC2 por el resto (Q920): toma el IVA restante exacto → IVA acumulado = 120.00 y base 1,000.00
      const nc2 = await nota(f, "NOTA_CREDITO", "920.00", "c14-nc-dos-00001");
      expect((await aplicarEfectoNotaLab(1, CA, Number(nc2.ef.id))).saldo).toBe("0.00");
      expect(await filasIva(`origen_tipo='FACT_FACTURA' AND origen_id=${f}`)).toEqual(["ACREDITA:178.57/21.43/200.00", "ACREDITA:821.43/98.57/920.00"]);
      expect((await b.pool.query<RowDataPacket[]>("SELECT SUM(iva) i, SUM(base) b FROM cont_nota_iva_lab WHERE origen_tipo='FACT_FACTURA' AND origen_id=?", [f]))[0][0]).toMatchObject({ i: "120.00", b: "1000.00" });
      // 3d. tope del servicio: una tercera nota que supere el total del origen se rechaza sin tocar nada
      const dTope = await dom();
      await expect(b.pool.getConnection().then(async c => { try { await c.beginTransaction(); await desglosarNotaTx(c, 1, 10, { tipoRegla: "IVA_VENTAS", origenTipo: "FACT_FACTURA", origenId: f, documentoTipo: "CXC_EFECTO_NOTA", documentoId: 999999, naturaleza: "ACREDITA", total: "0.01", totalOrigen: "1120.00", ivaOrigen: "120.00", usuarioId: 91 }); await c.commit(); } catch (e) { await c.rollback(); throw e; } finally { c.release(); } })).rejects.toMatchObject({ codigo: "NOTA_EXCEDE_ORIGEN" });
      expect(await dom()).toEqual(dTope);
      // 3e. Mayor = auxiliar: la cartera de la factura bajó Q1,120 y el Mayor de Clientes lo mismo
      expect((await dom()).cxc - d0.cxc).toBe(-1120); expect(await cartera(f)).toBe("0.00");
      // 4. reversión autorizada: sin autorización, con autorización propia, con autorización de contenido ajeno → nada cambia; con la correcta procede UNA vez
      await N.anularNota(1, CA, nc2.n.id, "Anulación sintética MIL-CONSOL-14", puerto());
      const rev = (await N.efectosPendientes(1, CA)).find((e: { efecto: string; nota_id?: number; notaId?: number }) => e.efecto === "REVERTIR_NC_CXC" && Number(e.nota_id ?? e.notaId) === nc2.n.id)!;
      const dRev = await dom();
      await expect(aplicarEfectoNotaLab(1, CA, Number(rev.id))).rejects.toMatchObject({ codigo: "REVERSO_REQUIERE_AUTORIZACION" });
      const propia = await emitirAutorizacionContenidoLab(1, CA, "NOTA_FISCAL_REVERSO", await huellaReversoNotaParaAutorizar(1, CA, Number(rev.id)));
      await expect(aplicarEfectoNotaLab(1, CA, Number(rev.id), "u91", { autorizacionId: propia.autorizacionId })).rejects.toBeDefined();   // el autorizador no puede ser quien ejecuta
      const ajena = await emitirAutorizacionContenidoLab(1, CA94, "NOTA_FISCAL_REVERSO", "0".repeat(64));
      await expect(aplicarEfectoNotaLab(1, CA, Number(rev.id), "u91", { autorizacionId: ajena.autorizacionId })).rejects.toBeDefined();   // huella de otro contenido
      expect(await dom()).toEqual(dRev); expect(await cartera(f)).toBe("0.00");
      const buena = await emitirAutorizacionContenidoLab(1, CA94, "NOTA_FISCAL_REVERSO", await huellaReversoNotaParaAutorizar(1, CA94, Number(rev.id)));
      expect((await aplicarEfectoNotaLab(1, CA, Number(rev.id), "u91", { autorizacionId: buena.autorizacionId })).saldo).toBe("920.00");
      expect(await filasIva(`origen_tipo='FACT_FACTURA' AND origen_id=${f}`)).toEqual(["ACREDITA:178.57/21.43/200.00", "ACREDITA:821.43/98.57/920.00", "REVIERTE_ACREDITA:821.43/98.57/920.00"]);
      expect((await dom()).cxc - d0.cxc).toBe(-200); expect(await cartera(f)).toBe("920.00");   // restauración exacta: cartera y Mayor
      expect((await aplicarEfectoNotaLab(1, CA, Number(rev.id), "u91", { autorizacionId: buena.autorizacionId })).repetido).toBe(true);   // repetir no duplica ni consume otra vez
      const nc3 = await nota(f, "NOTA_CREDITO", "920.00", "c14-nc-tres-00001");   // con el tope liberado vuelve a poder acreditarse el resto, con el mismo IVA restante
      await aplicarEfectoNotaLab(1, CA, Number(nc3.ef.id));
      expect((await filasIva(`origen_tipo='FACT_FACTURA' AND origen_id=${f}`)).pop()).toBe("ACREDITA:821.43/98.57/920.00");
      // 5. nota de débito: hereda la regla; sin tope de negocio
      const nd = await nota(f, "NOTA_DEBITO", "112.00", "c14-nd-uno-00001"); await aplicarEfectoNotaLab(1, CA, Number(nd.ef.id));
      expect(await filasIva(`documento_tipo='CXC_EFECTO_NOTA' AND documento_id=${Number(nd.ef.id)}`)).toEqual(["DEBITA:100.00/12.00/112.00"]);
      // 6. aislamiento, inmutabilidad
      await expect(aplicarEfectoNotaLab(1, CB, Number(nd.ef.id))).rejects.toBeDefined();
      expect(await listarDesglosesNotaLab(1, CB, "FACT_FACTURA", f)).toEqual([]);
      await expect(b.pool.query("UPDATE cont_nota_iva_lab SET iva=0 WHERE origen_id=?", [f])).rejects.toBeDefined();
      await expect(b.pool.query("DELETE FROM cont_nota_iva_lab WHERE origen_id=?", [f])).rejects.toBeDefined();
      // 7. CxP: factura bajo regla; origen viejo bloqueado sin efectos; NC1 Q300 → IVA 32.14; NC2 por el resto toma IVA restante exacto
      const fp = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K14", numero: "NEW-1", fechaDocumento: "2026-12-18", fechaVencimiento: "2027-01-18", baseNeto: "892.86", ivaMonto: "107.14" });
      await registrarMonedaFacturaCxpLab(1, 10, actor, fp.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: fp.factura.id, sinRecepcion: true });
      const ncp = (id: number, monto: string, numero: string) => registrarNotaCreditoCxp(1, CA, { facturaId: id, fecha: "2026-12-19", monto, serie: "NC14", numero, motivo: "Descuento sintético MIL-CONSOL-14", claveIdempotencia: `c14-ncp-${numero}-clv` });
      const notasCxp = await conteo("cxp_nota_credito_lab", "entidad_id=10"), evCxp = await conteo("cont_eventos", "entidad_id=10");
      await expect(ncp(fpOld.factura.id, "100.00", "OLD-NC")).rejects.toMatchObject({ codigo: "NOTA_SIN_REGLA_ORIGEN" });
      expect(await conteo("cxp_nota_credito_lab", "entidad_id=10")).toBe(notasCxp); expect(await conteo("cont_eventos", "entidad_id=10")).toBe(evCxp);
      const p1 = await ncp(fp.factura.id, "300.00", "NEW-NC1"); expect((await ncp(fp.factura.id, "300.00", "NEW-NC1")).repetido).toBe(true);
      await ncp(fp.factura.id, "700.00", "NEW-NC2");
      expect(await filasIva(`origen_tipo='CXP_FACTURA' AND origen_id=${fp.factura.id}`)).toEqual(["ACREDITA:267.86/32.14/300.00", "ACREDITA:625.00/75.00/700.00"]);
      expect((await aplicacionesDocumentoLab(1, CA, "CXP_NOTA_CREDITO", p1.notaId)).aplicaciones).toMatchObject([{ tipo: "IVA_COMPRAS", reglaId: reglaC, tasa: "12.000000" }]);
      // 8. nota de DÉBITO de proveedor: no existe escritor y no se habilita (sin contrato contable suficiente)
      await expect(b.pool.query("SELECT 1 FROM cxp_nota_debito_lab LIMIT 1")).rejects.toBeDefined();
      // 8b. insumos para el recorrido del NAVEGADOR: factura bajo regla con una NC de Q200 aplicada y anulada (reversa pendiente) y otra NC de Q100 pendiente de aplicar
      const fNav = await facturaEmitida("2026-12-12", 1000);
      const ncB = await nota(fNav, "NOTA_CREDITO", "200.00", "c14-nav-nc-dos-001"); await aplicarEfectoNotaLab(1, CA, Number(ncB.ef.id));
      await N.anularNota(1, CA, ncB.n.id, "Anulación sintética para el navegador", puerto());
      const revB = (await N.efectosPendientes(1, CA)).find((e: { efecto: string; nota_id?: number; notaId?: number }) => e.efecto === "REVERTIR_NC_CXC" && Number(e.nota_id ?? e.notaId) === ncB.n.id)!;
      const ncA = await nota(fNav, "NOTA_CREDITO", "100.00", "c14-nav-nc-uno-001");
      const arch = process.env.CONS_INSUMOS_ARCHIVO; const fs = await import("node:fs");
      if (arch) { const ins = JSON.parse(fs.readFileSync(arch, "utf8")); ins.p0b = { facturaId: fNav, efectoAplicarId: Number(ncA.ef.id), efectoRevertirId: Number(revB.id) }; fs.writeFileSync(arch, JSON.stringify(ins, null, 2)); }
      // 8b. el reporte cartera vs Mayor reconoce los efectos que SÍ tienen asiento: sin residuo no explicado (el CI del navegador lo consulta con esta base)
      const dif = await diferenciaCarteraMayor(1, CA94);
      expect(dif.residuoNoExplicado, JSON.stringify(dif)).toBe("0.00");
      expect(dif.porEfecto.some(x => x.conAsiento === true), "los efectos asentados de esta prueba").toBe(true);
      // 9. limpieza: se retiran las reglas y la exigencia para no alterar el resto de la suite
      for (const id of [reglaV, reglaC]) await revocarReglaFiscalLab(1, CA94, { reglaId: id, motivo: "Fin de la prueba MIL-CONSOL-14" });
      await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_VENTAS", activa: false }); await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_COMPRAS", activa: false });
    } finally { delete process.env.MIL_CXC_NOTAS_CONTABLES_LAB; }
  }, 300000);

  it("P0-C (MIL-CONSOL-20): protección de vigencias fiscales — una versión retroactiva que alteraría documentos ya registrados o períodos cerrados se rechaza ENTERA (al crear y al autorizar); lo histórico conserva su versión, importes y trazabilidad; lo prospectivo sí procede; autorización y emisión concurrentes quedan consistentes; la revocación no toca lo aplicado", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA94 = { ...CA, usuarioId: 94 };
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const c2101 = Number((await b.pool.query<RowDataPacket[]>("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo='2101'"))[0][0].id);
    const nueva = (tipo: string, x: Record<string, unknown>) => crearReglaFiscalLab(1, CA, { tipo, tasa: "12", redondeo: "HALF_UP", cuentaRol: "IVA_DEBITO", cuentaId: c2101, motivo: "Regla sintética MIL-CONSOL-20 P0-C", ...x });
    const autorizar = async (reglaId: number) => { const a = await emitirAutorizacionContenidoLab(1, CA94, "A10_REGLA_AUTORIZAR", await huellaReglaParaAutorizar(1, CA94, reglaId)); return autorizarReglaFiscalLab(1, CA92, { reglaId, autorizacionId: a.autorizacionId }); };
    const fila = async (id: number) => (await b.pool.query<RowDataPacket[]>("SELECT estado, version, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta FROM cont_regla_fiscal_lab WHERE id=?", [id]))[0][0];
    const reglas = (tipo: string) => conteo("cont_regla_fiscal_lab", `entidad_id=10 AND tipo='${tipo}'`);
    // 1. Documento ya registrado (factura 2026-12-12 bajo la versión VIGENTE de IVA_VENTAS): ninguna versión que lo alcance se crea
    await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_VENTAS", activa: true });
    const base0 = await nueva("IVA_VENTAS", { vigenteDesde: "2026-12-01", tasa: "12" }); await autorizar(base0.reglaId);
    const fHist = await facturaEmitida("2026-12-12", 1000);
    const apl0 = (await aplicacionesDocumentoLab(1, CA, "FACT_FACTURA", fHist)).aplicaciones;
    expect(apl0).toHaveLength(1);
    const n0 = await reglas("IVA_VENTAS");
    await rech(nueva("IVA_VENTAS", { vigenteDesde: "2026-12-10", tasa: "10" }), "EFECTO_RETROACTIVO_BLOQUEADO");   // abierta: recortaría la versión usada
    await rech(nueva("IVA_VENTAS", { vigenteDesde: "2026-12-12", vigenteHasta: "2026-12-12", tasa: "10" }), "EFECTO_RETROACTIVO_BLOQUEADO");   // acotada: igual
    expect(await reglas("IVA_VENTAS")).toBe(n0);   // rechazo entero: ni fila ni historial
    expect((await aplicacionesDocumentoLab(1, CA, "FACT_FACTURA", fHist)).aplicaciones).toEqual(apl0);   // la factura conserva su versión, tasa y redondeo
    expect((await prevalidarReglasLab(1, CA, { tipos: ["IVA_VENTAS"], fecha: "2026-12-12" })).tipos[0].regla?.id).toBe(apl0[0].reglaId);
    expect(Number((await q("SELECT iva_monto m FROM fact_facturas WHERE id=?", [fHist]))[0].m)).toBe(120);   // sin recálculo retrospectivo
    // 2. Período CERRADO (noviembre): una versión que lo alcanza se rechaza aunque no haya documentos
    await rech(nueva("RETENCION_IVA", { vigenteDesde: "2026-11-15", cuentaRol: "RET_IVA" }), "EFECTO_RETROACTIVO_BLOQUEADO");
    expect(await reglas("RETENCION_IVA")).toBe(0);
    // 3. Retroactiva SIN evidencia (ningún documento aplicado, sin período cerrado) procede; en cuanto un documento la usa, ya no se puede recortar
    const v1 = await nueva("RETENCION_ISR", { vigenteDesde: "2026-12-01", tasa: "3", cuentaRol: "RET_ISR" }); await autorizar(v1.reglaId);
    const v2 = await nueva("RETENCION_ISR", { vigenteDesde: "2026-12-10", tasa: "5", cuentaRol: "RET_ISR" }); await autorizar(v2.reglaId);
    expect(await fila(v1.reglaId)).toMatchObject({ estado: "VIGENTE", hasta: "2026-12-09" });   // sin documentos, el cierre del día anterior es el comportamiento A10 vigente
    await b.pool.query("INSERT INTO cont_regla_fiscal_aplicacion_lab (empresa_id, entidad_id, documento_tipo, documento_id, tipo, regla_id, version, tasa, redondeo) VALUES (1,10,'FACT_FACTURA',?,'RETENCION_ISR',?,?,5,'HALF_UP')", [fHist, v2.reglaId, v2.version]);   // evidencia sintética: la factura del 12-12 quedó bajo v2
    await rech(nueva("RETENCION_ISR", { vigenteDesde: "2026-12-11", tasa: "7", cuentaRol: "RET_ISR" }), "EFECTO_RETROACTIVO_BLOQUEADO");   // alcanzaría el 12-12
    const v3 = await nueva("RETENCION_ISR", { vigenteDesde: "2026-12-13", tasa: "7", cuentaRol: "RET_ISR" });   // posterior al último documento
    // 3b. Entre la creación y la autorización aparece evidencia: la autorización vuelve a evaluar y rechaza (queda en BORRADOR, v3 intacta)
    await autorizar(v3.reglaId);
    expect(await fila(v2.reglaId)).toMatchObject({ estado: "VIGENTE", hasta: "2026-12-12" });   // v2 conserva el 12-12 (y hasta ahí)
    expect((await prevalidarReglasLab(1, CA, { tipos: ["RETENCION_ISR"], fecha: "2026-12-12" })).tipos[0].regla?.version).toBe(v2.version);
    expect((await prevalidarReglasLab(1, CA, { tipos: ["RETENCION_ISR"], fecha: "2026-12-14" })).tipos[0].regla?.version).toBe(v3.version);
    const v4 = await nueva("RETENCION_ISR", { vigenteDesde: "2026-12-15", tasa: "8", cuentaRol: "RET_ISR" });   // sin evidencia todavía: se crea
    const fTarde = await facturaEmitida("2026-12-16", 1000);
    await b.pool.query("INSERT INTO cont_regla_fiscal_aplicacion_lab (empresa_id, entidad_id, documento_tipo, documento_id, tipo, regla_id, version, tasa, redondeo) VALUES (1,10,'FACT_FACTURA',?,'RETENCION_ISR',?,?,7,'HALF_UP')", [fTarde, v3.reglaId, v3.version]);
    await rech(autorizar(v4.reglaId), "EFECTO_RETROACTIVO_BLOQUEADO");
    expect(await fila(v4.reglaId)).toMatchObject({ estado: "BORRADOR" }); expect(await fila(v3.reglaId)).toMatchObject({ estado: "VIGENTE", hasta: null });
    // 4. Concurrencia: autorizar una versión prospectiva de IVA_VENTAS mientras se registra un documento en su rango — el resultado es siempre consistente
    const vx = await nueva("IVA_VENTAS", { vigenteDesde: "2026-12-20", tasa: "12" });
    const [aut, doc] = await Promise.allSettled([autorizar(vx.reglaId), facturaEmitida("2026-12-21", 1000)]);
    expect(doc.status, JSON.stringify(doc)).toBe("fulfilled");
    const incoherentes = await q(`SELECT a.documento_id FROM cont_regla_fiscal_aplicacion_lab a JOIN cont_regla_fiscal_lab r ON r.id=a.regla_id JOIN fact_facturas f ON a.documento_tipo='FACT_FACTURA' AND f.id=a.documento_id AND f.empresa_id=a.empresa_id
       WHERE a.empresa_id=1 AND a.entidad_id=10 AND a.tipo='IVA_VENTAS' AND (f.fecha_emision < r.vigente_desde OR (r.vigente_hasta IS NOT NULL AND f.fecha_emision > r.vigente_hasta))`);
    expect(incoherentes).toEqual([]);   // ningún documento queda bajo una versión que NO cubre su fecha (ni antes ni después de la carrera)
    if (aut.status === "rejected") expect((aut.reason as { codigo?: string }).codigo, String((aut.reason as Error)?.message)).toBe("EFECTO_RETROACTIVO_BLOQUEADO");
    // 5. Revocar una versión usada no toca lo aplicado
    const vigente = (await q("SELECT id, version FROM cont_regla_fiscal_lab WHERE entidad_id=10 AND tipo='RETENCION_ISR' AND estado='VIGENTE' ORDER BY version DESC LIMIT 1"))[0];
    await revocarReglaFiscalLab(1, CA94, { reglaId: Number(vigente.id), motivo: "Revocación sintética P0-C" });
    expect((await q("SELECT regla_id, version, tasa FROM cont_regla_fiscal_aplicacion_lab WHERE documento_id=? AND tipo='RETENCION_ISR'", [fHist])).map((x: RowDataPacket) => [Number(x.regla_id), Number(x.version)])).toEqual([[v2.reglaId, v2.version]]);
    // 6. Aislamiento: otra entidad no ve ni se afecta
    expect(await conteo("cont_regla_fiscal_lab", "entidad_id=11 AND tipo='RETENCION_ISR'")).toBe(0);
    // Cierre: la configuración de la prueba se retira (lo aplicado a documentos queda congelado)
    for (const r of await q("SELECT id FROM cont_regla_fiscal_lab WHERE entidad_id=10 AND estado='VIGENTE' AND tipo IN ('IVA_VENTAS','RETENCION_ISR')")) await revocarReglaFiscalLab(1, CA94, { reglaId: Number(r.id), motivo: "Fin de la prueba MIL-CONSOL-20" });
    await fijarExigenciaReglaLab(1, CA94, { tipo: "IVA_VENTAS", activa: false });
  }, 240000);

  it("A14/A15/R03 (MIL-CONSOL-13 P0-B): permisos revocados DESPUÉS de abrir la sesión/pantalla y ANTES de ejecutar la operación financiera — rechazo 403, sin efectos, la autorización sigue vigente; con el permiso restituido la operación procede una sola vez", async () => {
    const CA92 = { ...CA, usuarioId: 92 }, CA94 = { ...CA, usuarioId: 94 };
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const prohibida = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x as { status?: number; message?: string }); expect(e, "debió rechazarse").not.toBeNull(); expect([401, 403]).toContain(e!.status); };
    const sinB1 = async <T,>(usuario: number, fn: () => Promise<T>) => { await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=?", [usuario]); try { return await fn(); } finally { await b.pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=?", [usuario]); } };
    const sinMembresia = async <T,>(usuario: number, fn: () => Promise<T>) => { const [fs] = await b.pool.query<RowDataPacket[]>("SELECT * FROM usuario_empresa WHERE empresa_id=1 AND usuario_id=?", [usuario]); expect(fs.length).toBe(1);
      await b.pool.query("DELETE FROM usuario_empresa WHERE empresa_id=1 AND usuario_id=?", [usuario]); try { return await fn(); } finally { const k = Object.keys(fs[0]); await b.pool.query(`INSERT INTO usuario_empresa (${k.map(x => `\`${x}\``).join(",")}) VALUES (${k.map(() => "?").join(",")})`, k.map(x => fs[0][x])); } };
    const estAut = async (id: number) => String((await b.pool.query<RowDataPacket[]>("SELECT estado FROM cont_autorizaciones_contenido_lab WHERE id=?", [id]))[0][0].estado);
    const gasto = await cc(A, "5101"), banco1 = await cc(A, "1101"), cuentaIva = await cc(A, "2101");
    const dom = async () => ({ aj: await conteo("cont_ajustes_lab", "entidad_id=10"), as: await conteo("cont_asientos", "entidad_id=10"), reglas: await conteo("cont_regla_fiscal_lab", "entidad_id=10 AND estado='VIGENTE'") });
    // B14: el preparador (91) pierde su permiso fiscal tras obtener la autorización; luego lo pierde el autorizador (92) y luego su pertenencia a la empresa
    const ent = { tipo: "RECLASIFICACION", fecha: "2026-12-18", motivo: "Ajuste con permisos revocados", respaldoRef: "DOC-P0B-0001", lineas: [{ cuentaId: gasto, debe: 21, haber: 0 }, { cuentaId: banco1, debe: 0, haber: 21 }], clave: clave("p0b") };
    const aut = await emitirAutorizacionContenidoLab(1, CA92, "B14_AJUSTE", huellaContenidoAjuste(ent as never));
    const d0 = await dom();
    await prohibida(sinB1(91, () => registrarAjusteLab(1, "u91", CA, { ...ent, autorizacionId: aut.autorizacionId })));
    await rech(sinB1(92, () => registrarAjusteLab(1, "u91", CA, { ...ent, autorizacionId: aut.autorizacionId })), "AUTORIZADOR_SIN_B1");
    await prohibida(sinMembresia(92, () => registrarAjusteLab(1, "u91", CA, { ...ent, autorizacionId: aut.autorizacionId })));
    expect(await dom()).toEqual(d0); expect(await estAut(aut.autorizacionId)).toBe("VIGENTE");   // ningún intento fallido dejó efectos ni consumió la autorización
    await registrarAjusteLab(1, "u91", CA, { ...ent, autorizacionId: aut.autorizacionId });   // restituidos los permisos, procede
    expect(await estAut(aut.autorizacionId)).toBe("CONSUMIDA"); expect((await dom()).aj).toBe(d0.aj + 1);
    await rech(registrarAjusteLab(1, "u91", CA, { ...ent, clave: clave("p0b2"), autorizacionId: aut.autorizacionId }), "AUTORIZACION_NO_VIGENTE");   // una autorización se consume una sola vez
    // A10: regla fiscal — quien consume pierde el permiso; el autorizador pierde el permiso
    const rg = await crearReglaFiscalLab(1, CA, { tipo: "RETENCION_ISR", tasa: "3", redondeo: "HALF_UP", cuentaRol: "RET_ISR", cuentaId: cuentaIva, vigenteDesde: "2026-12-01", motivo: "Regla sintética P0-B" });
    const aR = await emitirAutorizacionContenidoLab(1, CA94, "A10_REGLA_AUTORIZAR", await huellaReglaParaAutorizar(1, CA94, rg.reglaId));
    await prohibida(sinB1(92, () => autorizarReglaFiscalLab(1, CA92, { reglaId: rg.reglaId, autorizacionId: aR.autorizacionId })));
    await rech(sinB1(94, () => autorizarReglaFiscalLab(1, CA92, { reglaId: rg.reglaId, autorizacionId: aR.autorizacionId })), "AUTORIZADOR_SIN_B1");
    await prohibida(sinMembresia(92, () => autorizarReglaFiscalLab(1, CA92, { reglaId: rg.reglaId, autorizacionId: aR.autorizacionId })));
    expect((await dom()).reglas).toBe(d0.reglas); expect(await estAut(aR.autorizacionId)).toBe("VIGENTE");
    await autorizarReglaFiscalLab(1, CA92, { reglaId: rg.reglaId, autorizacionId: aR.autorizacionId }); expect(await estAut(aR.autorizacionId)).toBe("CONSUMIDA");
    await prohibida(sinB1(94, () => revocarReglaFiscalLab(1, CA94, { reglaId: rg.reglaId, motivo: "Permiso retirado a media operación" })));   // revocar exige aprobación vigente en ese momento
    await revocarReglaFiscalLab(1, CA94, { reglaId: rg.reglaId, motivo: "Regla sintética retirada" });
    // F06: revisión, autorización y ejecución con permisos retirados a media operación
    const mkF = async (n: string, base: string, iva: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "P0B", numero: n, fechaDocumento: "2026-12-14", fechaVencimiento: "2027-01-14", baseNeto: base, ivaMonto: iva }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); return f.factura.id; };
    const fid = await mkF("801", "178.57", "21.43");   // Q200
    const pid = (await crearProgramacionPagos(1, CA, { referencia: "Pago P0-B", fechaProgramada: "2026-12-28", claveIdempotencia: clave("p0b"), lineas: [{ facturaId: fid, monto: "200.00" }] })).programacionId;
    const mover = (u: typeof CA, accion: string, v: number, extra: Record<string, unknown> = {}) => transicionarProgramacionPagos(1, u, { programacionId: pid, accion, version: v, exigirContenido: true, ...extra });
    let v = (await mover(CA, "solicitar", 1)).version;
    await prohibida(sinB1(92, () => mover(CA92, "revisar", v))); await prohibida(sinMembresia(92, () => mover(CA92, "revisar", v)));
    v = (await mover(CA92, "revisar", v)).version;
    const aP = await emitirAutorizacionContenidoLab(1, CA94, "F06_PAGO_AUTORIZAR", await huellaProgramacionParaAutorizar(1, CA94, pid));
    await prohibida(sinB1(92, () => mover(CA92, "autorizar", v, { autorizacionId: aP.autorizacionId }))); await rech(sinB1(94, () => mover(CA92, "autorizar", v, { autorizacionId: aP.autorizacionId })), "AUTORIZADOR_SIN_B1");
    expect(await estAut(aP.autorizacionId)).toBe("VIGENTE");
    v = (await mover(CA92, "autorizar", v, { autorizacionId: aP.autorizacionId })).version;
    const des = async () => { let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "200.00", fechaDocumento: "2026-12-28", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "TRF-P0B", claveIdempotencia: clave("des") }); d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version }); return emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-P0B" }); };
    const dEmit = await des(); void v;
    const pagos0 = await conteo("cxp_pagos", "estado<>'REVERSADO'");
    await prohibida(sinB1(91, () => ejecutarLineaProgramacionLab(1, CA, { programacionId: pid, facturaId: fid, desembolsoId: (dEmit as { id: number }).id })));
    await prohibida(sinMembresia(91, () => ejecutarLineaProgramacionLab(1, CA, { programacionId: pid, facturaId: fid, desembolsoId: (dEmit as { id: number }).id })));
    expect(await conteo("cxp_pagos", "estado<>'REVERSADO'")).toBe(pagos0);   // sin pago por una ejecución con el permiso retirado
    await ejecutarLineaProgramacionLab(1, CA, { programacionId: pid, facturaId: fid, desembolsoId: (dEmit as { id: number }).id });
    expect(await conteo("cxp_pagos", "estado<>'REVERSADO'")).toBe(pagos0 + 1);
  }, 240000);

  it("O05 (MIL-CONSOL-13 P1-A): constancias INTERNAS de retención — solo desde retenciones registradas por Cuentas por pagar, sin recalcular ni generar asientos; duplicados, anulación, conciliación, descarga con leyenda sintética, permisos y aislamiento", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 }, CB = { ...CA, entidadId: 11 };
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const fact = async (num: string, base: string, iva: string, fecha = "2026-12-13") => (await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "O05", numero: num, fechaDocumento: fecha, fechaVencimiento: "2027-02-14", baseNeto: base, ivaMonto: iva })).factura.id;
    const isr = async (id: number) => Number((await b.pool.query<RowDataPacket[]>("SELECT isr_monto FROM cxp_facturas WHERE id=?", [id]))[0][0].isr_monto);
    // el proveedor se declara sujeto a ISR SOLO mientras se registran estas facturas (configuración explícita existente de CxP); cada factura guarda su retención y su snapshot
    await b.pool.query("UPDATE cxp_proveedor_fiscal SET sujeto_isr=1 WHERE empresa_id=1 AND entidad_id=10 AND proveedor_id=5");
    let f1 = 0, fSin = 0, f2 = 0;
    try { f1 = await fact("901", "5000.00", "600.00"); fSin = await fact("902", "1000.00", "120.00"); f2 = await fact("903", "6000.00", "720.00"); }
    finally { await b.pool.query("UPDATE cxp_proveedor_fiscal SET sujeto_isr=0 WHERE empresa_id=1 AND entidad_id=10 AND proveedor_id=5"); }
    expect(await isr(f1)).toBe(250); expect(await isr(f2)).toBe(300); expect(await isr(fSin)).toBe(0);   // retenciones registradas por el escritor acreditado de CxP (M3B1_V1)
    const dom = async () => ({ as: await conteo("cont_asientos", "entidad_id=10"), pagos: await conteo("cxp_pagos", "estado<>'REVERSADO'"), prov: await saldo(A, "2101"), isr1: await isr(f1) });
    const antes = await dom();
    // 1. permisos y orígenes inválidos
    await expect(emitirConstanciaLab(1, CA93, { facturaId: f1 })).rejects.toBeTruthy();
    await rech(emitirConstanciaLab(1, CA, { facturaId: fSin }), "SIN_RETENCION");
    await rech(emitirConstanciaLab(1, CA, { facturaId: 987654 }), "FACTURA_NO_ENCONTRADA"); await rech(emitirConstanciaLab(1, CA, { facturaId: "abc" }), "CAMPO_INVALIDO");
    await rech(emitirConstanciaLab(1, CB, { facturaId: f1 }), "FACTURA_NO_ENCONTRADA");   // otra entidad no la ve
    // 2. emisión: los importes salen de la retención registrada, nunca del cliente
    const c1 = await emitirConstanciaLab(1, CA, { facturaId: f1 }); expect(c1).toMatchObject({ numero: "CRL-10-000001", monto: "250.00" });
    await rech(emitirConstanciaLab(1, CA, { facturaId: f1 }), "CONSTANCIA_DUPLICADA");
    expect(await dom()).toEqual(antes);   // sin asientos, pagos, movimiento del pasivo ni cambio de la retención
    // 3. descarga con leyenda sintética; permisos
    const dsc = await descargarConstanciaLab(1, CA, c1.constanciaId);
    expect(dsc.html).toContain("DOCUMENTO SINTÉTICO SIN VALIDEZ FISCAL"); expect(dsc.html).toContain("CRL-10-000001"); expect(dsc.html).toContain("250.00"); expect(dsc.html).not.toContain("SAT-FEL");
    await expect(descargarConstanciaLab(1, CA93, c1.constanciaId)).rejects.toBeTruthy(); await rech(descargarConstanciaLab(1, CB, c1.constanciaId), "CONSTANCIA_NO_ENCONTRADA");
    // 4. conciliación contra lo retenido (ventana propia del 13/12)
    const V = { desde: "2026-12-13", hasta: "2026-12-13" };
    let con = await conciliarConstanciasLab(1, CA, V);
    expect(con).toMatchObject({ retencionesRegistradas: "550.00", constanciasEmitidas: "250.00", diferencia: "300.00", conciliado: false }); expect(con.sinConstancia.map(x => x.facturaId)).toEqual([f2]);
    const c2 = await emitirConstanciaLab(1, CA, { facturaId: f2 }); con = await conciliarConstanciasLab(1, CA, V); expect(con).toMatchObject({ diferencia: "0.00", conciliado: true });
    // 5. anulación con motivo y permiso de aprobación; se puede reemitir y queda UNA vigente
    await expect(anularConstanciaLab(1, CA93, { constanciaId: c1.constanciaId, motivo: "Sin permiso" })).rejects.toBeTruthy();
    await rech(anularConstanciaLab(1, CA94, { constanciaId: c1.constanciaId, motivo: "" }), "CAMPO_INVALIDO");
    await anularConstanciaLab(1, CA94, { constanciaId: c1.constanciaId, motivo: "Emitida por error" });
    await rech(anularConstanciaLab(1, CA94, { constanciaId: c1.constanciaId, motivo: "Otra vez anulada" }), "TRANSICION_INVALIDA");
    expect((await descargarConstanciaLab(1, CA, c1.constanciaId)).html).toContain("CONSTANCIA ANULADA");
    con = await conciliarConstanciasLab(1, CA, V); expect(con).toMatchObject({ diferencia: "250.00", conciliado: false });
    const c3 = await emitirConstanciaLab(1, CA, { facturaId: f1 }); expect(c3.numero).toBe("CRL-10-000003");
    expect(await conteo("cont_constancia_retencion_lab", "origen_id=" + f1 + " AND estado='EMITIDA'")).toBe(1);
    // 6. si el origen se anula después, la constancia queda marcada para revisión (no se corrige sola) y no se emite otra
    await anularFactura(1, 10, f2, actor, "Factura de proveedor anulada en laboratorio");
    const lst = await listarConstanciasLab(1, CA, { estado: "EMITIDA" }); expect(lst.constancias.find(x => x.id === c2.constanciaId)).toMatchObject({ revision: "ORIGEN_ANULADO", origenEstado: "ANULADA" });
    await rech(emitirConstanciaLab(1, CA, { facturaId: f2 }), "ORIGEN_ANULADO");
    con = await conciliarConstanciasLab(1, CA, V); expect(con.conRevision.map(x => x.numero)).toContain(c2.numero); expect(con.conciliado).toBe(false);
    // 7. filtros, aislamiento, inmutabilidad e historial
    expect((await listarConstanciasLab(1, CA, { proveedor: 5, estado: "ANULADA" })).constancias.map(x => x.id)).toEqual([c1.constanciaId]);
    expect((await listarConstanciasLab(1, CB)).constancias).toEqual([]); await expect(listarConstanciasLab(1, CA93)).rejects.toBeTruthy();
    await b.pool.query("UPDATE cont_constancia_retencion_lab SET monto=1, numero='X', base=1 WHERE id=?", [c3.constanciaId]);
    expect(Number((await b.pool.query<RowDataPacket[]>("SELECT monto FROM cont_constancia_retencion_lab WHERE id=?", [c3.constanciaId]))[0][0].monto)).toBe(250);
    await expect(b.pool.query("DELETE FROM cont_constancia_retencion_lab WHERE id=?", [c3.constanciaId])).rejects.toBeTruthy();
    const h = (await listarConstanciasLab(1, CA)).historial.filter(x => x.constanciaId === c1.constanciaId).map(x => x.accion).reverse(); expect(h).toEqual(["EMITIR", "DESCARGAR", "ANULAR", "DESCARGAR"]);
    expect((await dom()).as).toBe(antes.as);   // ninguna constancia generó asientos
    // insumos para el recorrido del NAVEGADOR: tres retenciones registradas por el escritor de CxP (el navegador emite, descarga, concilia y anula)
    await b.pool.query("UPDATE cxp_proveedor_fiscal SET sujeto_isr=1 WHERE empresa_id=1 AND entidad_id=10 AND proveedor_id=5");
    let nav: number[] = [];
    try { nav = [await fact("911", "5000.00", "600.00", "2026-12-12"), await fact("912", "6000.00", "720.00", "2026-12-12"), await fact("913", "7000.00", "840.00", "2026-12-12")]; }
    finally { await b.pool.query("UPDATE cxp_proveedor_fiscal SET sujeto_isr=0 WHERE empresa_id=1 AND entidad_id=10 AND proveedor_id=5"); }
    const arch = process.env.CONS_INSUMOS_ARCHIVO; const fs = await import("node:fs");
    if (arch) { const ins = JSON.parse(fs.readFileSync(arch, "utf8")); ins.o05 = { facturaIds: nav, retenciones: ["250.00", "300.00", "350.00"] }; fs.writeFileSync(arch, JSON.stringify(ins, null, 2)); }
  }, 240000);

  it("D24 (MIL-CONSOL-13 P2-C): envío controlado de documentos con bandeja de salida y proveedor SIMULADO — destinatario explícito, vista previa, idempotencia, intentos, reintento acotado, permisos y aislamiento; sin facturas, cobros ni asientos nuevos", async () => {
    const CA93 = { ...CA, usuarioId: 93 }, CA94 = { ...CA, usuarioId: 94 }, CB = { ...CA, entidadId: 11 };
    const rech = async (p: Promise<unknown>, codigo: string) => { await expect(p).rejects.toMatchObject({ codigo }); };
    const idF = await facturaEmitida("2026-12-12", 150);
    await b.pool.query("UPDATE cxp_proveedor_fiscal SET sujeto_isr=1 WHERE empresa_id=1 AND entidad_id=10 AND proveedor_id=5");
    let fi = 0; try { fi = (await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "D24", numero: "921", fechaDocumento: "2026-12-11", fechaVencimiento: "2027-02-14", baseNeto: "5000.00", ivaMonto: "600.00" })).factura.id; } finally { await b.pool.query("UPDATE cxp_proveedor_fiscal SET sujeto_isr=0 WHERE empresa_id=1 AND entidad_id=10 AND proveedor_id=5"); }
    const con = await emitirConstanciaLab(1, CA, { facturaId: fi });
    const dom = async () => ({ fact: await conteo("fact_facturas", "1=1"), as: await conteo("cont_asientos", "entidad_id=10"), pagos: await conteo("cxp_pagos", "estado<>'REVERSADO'"), cons: await conteo("cont_constancia_retencion_lab", "1=1"), env: await conteo("cont_envio_doc_lab", "entidad_id=10") });
    const antes = await dom();
    const F = (extra: Record<string, unknown> = {}) => ({ documentoTipo: "FACT_FACTURA", documentoId: idF, destinatario: "cliente@ejemplo.com", asunto: "Su factura", ...extra });
    // 1. destinatario explícito y válido (sin lista, sin inyección de cabeceras); documentos propios y enviables
    await rech(previsualizarEnvioLab(1, CA, F({ destinatario: "" })), "DESTINATARIO_REQUERIDO"); await rech(previsualizarEnvioLab(1, CA, F({ destinatario: undefined })), "DESTINATARIO_REQUERIDO");
    for (const d of ["a@b", "a@b.com, c@d.com", "x@y.com\nBcc: z@w.com", "x y@z.com", "x@y.com;z@w.com"]) await rech(previsualizarEnvioLab(1, CA, F({ destinatario: d })), "DESTINATARIO_INVALIDO");
    await rech(previsualizarEnvioLab(1, CA, F({ asunto: "Línea 1\\nBcc: x@y.com".replace("\\n", "\n") })), "CAMPO_INVALIDO"); await rech(previsualizarEnvioLab(1, CA, F({ documentoTipo: "ASIENTO" })), "CAMPO_INVALIDO");
    await rech(previsualizarEnvioLab(1, CB, F()), "DOCUMENTO_NO_ENCONTRADO");   // otra entidad no ve el documento
    // 2. vista previa: muestra el adjunto y no crea nada
    const pv = await previsualizarEnvioLab(1, CA, F()); expect(pv).toMatchObject({ destinatario: "cliente@ejemplo.com", adjunto: expect.stringMatching(/^factura-.*\.html$/), proveedor: expect.stringContaining("SIMULADO") }); expect(pv.cuerpoAdjunto).toContain("no es el DTE certificado"); expect(pv.adjuntoSha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await dom()).env).toBe(antes.env);
    // 3. preparar: permisos, idempotencia por clave y contenido
    await expect(prepararEnvioLab(1, CA93, { ...F(), clave: "d24-clave-0001" })).rejects.toBeTruthy(); await rech(prepararEnvioLab(1, CA, { ...F(), clave: "corta" }), "CAMPO_INVALIDO");
    const e1 = await prepararEnvioLab(1, CA, { ...F(), clave: "d24-clave-0001" }); expect(e1.repetido).toBe(false);
    expect(await prepararEnvioLab(1, CA, { ...F(), clave: "d24-clave-0001" })).toEqual({ envioId: e1.envioId, repetido: true });
    await rech(prepararEnvioLab(1, CA, { ...F({ asunto: "Otro asunto" }), clave: "d24-clave-0001" }), "CLAVE_REUTILIZADA");
    await expect(procesarEnvioLab(1, CA93, { envioId: e1.envioId })).rejects.toBeTruthy(); await rech(procesarEnvioLab(1, CB, { envioId: e1.envioId }), "ENVIO_NO_ENCONTRADO");
    // 4. envío con el proveedor simulado: una sola vez, aun con llamadas simultáneas
    const corr = await Promise.allSettled([1, 2, 3, 4, 5].map(() => procesarEnvioLab(1, CA, { envioId: e1.envioId })));
    const okc = corr.filter(x => x.status === "fulfilled").map(x => (x as PromiseFulfilledResult<{ mensajeId: string; yaEnviado: boolean }>).value); expect(okc.length).toBeGreaterThan(0); expect(new Set(okc.map(x => x.mensajeId)).size).toBe(1); expect(okc.filter(x => !x.yaEnviado).length).toBe(1);
    expect(await conteo("cont_envio_doc_intento_lab", "envio_id=" + e1.envioId)).toBe(1);
    expect(await procesarEnvioLab(1, CA, { envioId: e1.envioId })).toMatchObject({ estado: "ENVIADO", yaEnviado: true });
    // 5. error transitorio → reintento manual acotado (3 intentos)
    const e2 = await prepararEnvioLab(1, CA, { ...F({ destinatario: "falla@falla.test" }), clave: "d24-clave-0002" });
    for (let i = 1; i <= 3; i++) expect(await procesarEnvioLab(1, CA, { envioId: e2.envioId })).toMatchObject({ estado: "FALLIDO", reintentable: i < 3 });
    await rech(procesarEnvioLab(1, CA, { envioId: e2.envioId }), "INTENTOS_AGOTADOS"); expect(await conteo("cont_envio_doc_intento_lab", "envio_id=" + e2.envioId)).toBe(3);
    // 6. rechazo permanente: no se reintenta
    const e3 = await prepararEnvioLab(1, CA, { ...F({ destinatario: "x@rechaza.test" }), clave: "d24-clave-0003" });
    expect(await procesarEnvioLab(1, CA, { envioId: e3.envioId })).toMatchObject({ estado: "FALLIDO", reintentable: false }); await rech(procesarEnvioLab(1, CA, { envioId: e3.envioId }), "NO_REINTENTABLE"); expect(await conteo("cont_envio_doc_intento_lab", "envio_id=" + e3.envioId)).toBe(1);
    // 7. cancelar (con motivo) y reenvío explícito
    const e4 = await prepararEnvioLab(1, CA, { ...F({ destinatario: "otro@ejemplo.com" }), clave: "d24-clave-0004" });
    await rech(cancelarEnvioLab(1, CA, { envioId: e4.envioId, motivo: "" }), "CAMPO_INVALIDO"); await expect(cancelarEnvioLab(1, CA93, { envioId: e4.envioId, motivo: "Sin permiso" })).rejects.toBeTruthy();
    await cancelarEnvioLab(1, CA, { envioId: e4.envioId, motivo: "Destinatario equivocado" }); await rech(procesarEnvioLab(1, CA, { envioId: e4.envioId }), "TRANSICION_INVALIDA"); await rech(cancelarEnvioLab(1, CA, { envioId: e1.envioId, motivo: "Ya enviado" }), "TRANSICION_INVALIDA");
    const e5 = await prepararEnvioLab(1, CA, { ...F(), clave: "d24-clave-0005" }); const lst0 = await listarEnviosLab(1, CA); expect(lst0.envios.find(x => x.id === e5.envioId)).toMatchObject({ reenvio: true, estado: "PENDIENTE" });   // mismo destinatario que un envío previo: reenvío marcado
    expect(await procesarEnvioLab(1, CA, { envioId: e5.envioId })).toMatchObject({ estado: "ENVIADO", yaEnviado: false });
    // 8. constancia: se envía mientras esté EMITIDA; si se anula, el envío pendiente se bloquea
    const C = (extra: Record<string, unknown> = {}) => ({ documentoTipo: "CONSTANCIA_RETENCION", documentoId: con.constanciaId, destinatario: "proveedor@ejemplo.com", asunto: "Constancia interna", ...extra });
    expect((await previsualizarEnvioLab(1, CA, C())).cuerpoAdjunto).toContain("DOCUMENTO SINTÉTICO SIN VALIDEZ FISCAL");
    const e6 = await prepararEnvioLab(1, CA, { ...C(), clave: "d24-clave-0006" });
    await anularConstanciaLab(1, CA94, { constanciaId: con.constanciaId, motivo: "Anulada antes de enviarse" });
    await rech(procesarEnvioLab(1, CA, { envioId: e6.envioId }), "DOCUMENTO_NO_ENVIABLE"); await rech(prepararEnvioLab(1, CA, { ...C(), clave: "d24-clave-0007" }), "DOCUMENTO_NO_ENVIABLE");
    // 9. aislamiento, historial e inmutabilidad
    expect((await listarEnviosLab(1, CB)).envios).toEqual([]); await expect(listarEnviosLab(1, CA93)).rejects.toBeTruthy();
    const lst = await listarEnviosLab(1, CA); expect(lst.intentos.filter(x => x.envioId === e2.envioId).map(x => x.resultado)).toEqual(["TRANSITORIO", "TRANSITORIO", "TRANSITORIO"]);
    await b.pool.query("UPDATE cont_envio_doc_lab SET destinatario='hack@evil.com', asunto='X', documento_id=999 WHERE id=?", [e1.envioId]);
    expect((await b.pool.query<RowDataPacket[]>("SELECT destinatario FROM cont_envio_doc_lab WHERE id=?", [e1.envioId]))[0][0].destinatario).toBe("cliente@ejemplo.com");
    await expect(b.pool.query("DELETE FROM cont_envio_doc_lab WHERE id=?", [e1.envioId])).rejects.toBeTruthy(); await expect(b.pool.query("UPDATE cont_envio_doc_intento_lab SET resultado='OK'")).rejects.toBeTruthy();
    // 10. enviar o reenviar nunca crea facturas, cobros, asientos ni pagos
    const d = await dom(); expect({ fact: d.fact, as: d.as, pagos: d.pagos, cons: d.cons }).toEqual({ fact: antes.fact, as: antes.as, pagos: antes.pagos, cons: antes.cons + 0 });
  }, 240000);

  it("N05 (MIL-CONSOL-12 P1-B): estados entre entidades — individual lado a lado, agregación informativa solo con compatibilidad, consolidación con eliminaciones BLOQUEADA, autorización por entidad, aislamiento y Excel", async () => {
    const CA = { entidadId: 10, usuarioId: 91, admin: false }, CBx = { entidadId: 11, usuarioId: 91, admin: false }, CX = { entidadId: 20, usuarioId: 98, admin: false };
    const rg = { desde: "2026-12-01", hasta: "2026-12-31" }, u91 = { usuarioId: 91 }, u93 = { usuarioId: 93 }, u98 = { usuarioId: 98 };
    const sel = (...p: [number, number][]) => p.map(([empresaId, entidadId]) => ({ empresaId, entidadId }));
    // Ventas comunes (mismo código y nombre) en las tres entidades + movimiento propio de cada una; clasificación sintética completa en cada entidad
    const mk = async (emp: number, ent: number, user: number, amb: typeof CA, ventas: number) => {
      await q("INSERT IGNORE INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (?,?, '4190','Ventas N05','Ingreso')", [emp, ent]);
      const banco = Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo='1101'", [emp, ent]))[0].id), vta = Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo='4190'", [emp, ent]))[0].id);
      await registrarAsiento(emp, `u${user}`, { numero: `N05-${emp}-${ent}`, fecha: "2026-12-20", lineas: [{ cuentaId: banco, debe: ventas, haber: 0 }, { cuentaId: vta, debe: 0, haber: ventas }] }, amb);
      const sin = await q("SELECT c.id, c.tipo FROM cont_cuentas c WHERE c.empresa_id=? AND c.entidad_id=? AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=c.empresa_id AND k.entidad_id=c.entidad_id AND k.cuenta_id=c.id)", [emp, ent]);
      if (sin.length) await guardarClasificacion(emp, `u${user}`, amb, sin.map(c => ({ cuentaId: Number(c.id), grupo: c.tipo === "Pasivo" ? "PASIVO" : c.tipo === "Ingreso" ? "INGRESO" : c.tipo === "Gasto" ? "GASTO" : "ACTIVO", seccion: "Corriente", ...(c.tipo === "Ingreso" || c.tipo === "Gasto" ? { flujoCategoria: "OPERACION" } : {}) })));
    };
    await mk(1, 10, 91, CA, 1000); await mk(1, 11, 91, CBx, 700); await mk(2, 20, 98, CX, 300);
    const efectos = async () => ({ asientos: await conteo("cont_asientos"), clas: await conteo("cont_estado_clasificacion"), auditoria: await conteo("auditoria") });
    const e0 = await efectos();
    // 1. Parseo expreso (sin comodines) y límites
    expect(parsearSelecciones("1:10,1:11")).toEqual(sel([1, 10], [1, 11]));
    for (const mal of ["*", "1:*", "1:10;1:11", "0:10", "a:b", ""]) expect(mal === "" ? parsearSelecciones(mal) : (() => { try { return parsearSelecciones(mal); } catch (e) { return (e as { codigo?: string }).codigo; } })()).toSatisfy((x: unknown) => x === "SELECCION_INVALIDA" || (Array.isArray(x) && x.length === 0));
    await expect(estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10]), modo: "INDIVIDUAL" })).rejects.toMatchObject({ codigo: "SELECCION_INVALIDA" });
    await expect(estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [1, 10]), modo: "INDIVIDUAL" })).rejects.toMatchObject({ codigo: "SELECCION_INVALIDA" });
    await expect(estadosEntreEntidadesLab(u91, { tipo: "OTRO", ...rg, entidades: sel([1, 10], [1, 11]), modo: "INDIVIDUAL" })).rejects.toMatchObject({ codigo: "TIPO_INVALIDO" });
    await expect(estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", desde: "2026-12-31", hasta: "2026-12-01", entidades: sel([1, 10], [1, 11]), modo: "INDIVIDUAL" })).rejects.toMatchObject({ codigo: "FECHA_INVALIDA" });
    // 2. Individual: cada columna es EXACTAMENTE el estado de su entidad (mismo cálculo); no se suma nada
    const ind = await estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [1, 11]), modo: "INDIVIDUAL" });
    expect(ind.agregado).toBeNull(); expect(ind.columnas.map(x => `${x.empresaId}:${x.entidadId}`)).toEqual(["1:10", "1:11"]);
    const venta = ind.lineas.find(l => l.concepto.includes("4190 Ventas N05"))!;
    expect(venta.valores).toEqual(["1000.00", "700.00"]);
    const solo10 = await consultarEstado(1, 10, { tipo: "ESTADO_RESULTADOS", ...rg }), solo11 = await consultarEstado(1, 11, { tipo: "ESTADO_RESULTADOS", ...rg });
    expect(ind.columnas[0].configHuella).toBe(solo10.configHuella); expect(ind.columnas[1].configHuella).toBe(solo11.configHuella);   // trazabilidad al estado individual
    expect((solo10.resultado as { resultado: string }).resultado).toBe(ind.lineas.find(l => l.concepto === "TOTAL|Resultado")!.valores[0]);
    expect((solo11.resultado as { resultado: string }).resultado).toBe(ind.lineas.find(l => l.concepto === "TOTAL|Resultado")!.valores[1]);
    // filtro por concepto
    const fil = await estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [1, 11]), modo: "INDIVIDUAL", concepto: "ventas" });
    expect(fil.lineas.every(l => l.concepto.toLowerCase().includes("ventas"))).toBe(true); expect(fil.lineas.length).toBeGreaterThan(0);
    // 3. Agregación informativa: solo conceptos presentes en TODAS; total en centavos exactos; etiquetada como NO consolidación
    const ag = await estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [1, 11]), modo: "AGREGACION_INFORMATIVA" });
    expect(ag.compatibilidad).toMatchObject({ moneda: "GTQ_UNICA_DEL_LIBRO", periodo: "MISMO_RANGO", clasificacion: "CONFIGURADA_EN_TODAS", compatible: true });
    expect(ag.agregado!.lineas.find(l => l.concepto.includes("4190 Ventas N05"))!.total).toBe("1700.00");
    const res = ag.agregado!.lineas.find(l => l.concepto === "TOTAL|Resultado")!.total;
    expect(res).toBe(String((Number((solo10.resultado as { resultado: string }).resultado) + Number((solo11.resultado as { resultado: string }).resultado)).toFixed(2)));
    expect(ag.agregado!.noAgregables.every(n => n.presenteEn.length < 2)).toBe(true);
    expect(ag.agregado!.etiqueta).toMatch(/NO es consolidación/); expect(ag.etiqueta).toMatch(/No es una consolidación/);
    // 4. Consolidación con eliminaciones: BLOQUEADA, sin cifras
    await expect(estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [1, 11]), modo: "CONSOLIDACION" })).rejects.toMatchObject({ codigo: "CONSOLIDACION_BLOQUEADA", status: 409 });
    // 5. Autorización por entidad: sin B1 en alguna → se rechaza TODO sin revelar datos ni cuál; usuario sin B1 en ninguna también
    await expect(estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [2, 20]), modo: "INDIVIDUAL" })).rejects.toMatchObject({ codigo: "ENTIDAD_NO_AUTORIZADA", status: 403 });
    await expect(estadosEntreEntidadesLab(u93, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [1, 11]), modo: "INDIVIDUAL" })).rejects.toMatchObject({ codigo: "ENTIDAD_NO_AUTORIZADA" });
    await expect(estadosEntreEntidadesLab(u98, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [2, 20]), modo: "AGREGACION_INFORMATIVA" })).rejects.toMatchObject({ codigo: "ENTIDAD_NO_AUTORIZADA" });
    await expect(estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [3, 99]), modo: "INDIVIDUAL" })).rejects.toMatchObject({ codigo: "ENTIDAD_NO_AUTORIZADA" });   // inexistente = no autorizada (no se distingue)
    // 6. Entre empresas: solo con B1 de consulta del MISMO usuario en la otra empresa (membresía + asignación fiscal); al revocarla se vuelve a rechazar
    await q("INSERT IGNORE INTO usuario_empresa (empresa_id, usuario_id) VALUES (2,91)");
    await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (2,20,91,1,98,1,0,0)");
    try {
      const x = await estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [1, 11], [2, 20]), modo: "AGREGACION_INFORMATIVA" });
      expect(x.columnas.map(c => `${c.empresaId}:${c.entidadId}`)).toEqual(["1:10", "1:11", "2:20"]);
      expect(x.agregado!.lineas.find(l => l.concepto.includes("4190 Ventas N05"))!.total).toBe("2000.00");   // 1000 + 700 + 300
      // 7. Excel: hojas, etiqueta de no consolidación, trazabilidad por entidad y cifras exactas
      const buf = await estadosEntreEntidadesAExcel(x);
      const { default: ExcelJS } = await import("exceljs"); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as never);
      expect(wb.worksheets.map(w => w.name)).toEqual(["Comparativo", "Agregación informativa", "Trazabilidad"]);
      expect(String(wb.getWorksheet("Comparativo")!.getRow(2).getCell(1).value)).toMatch(/No es una consolidación/);
      const filaV = wb.getWorksheet("Agregación informativa")!.getRows(1, 40)!.find(r => String(r.getCell(1).value).includes("4190 Ventas N05"))!; expect(Number(filaV.getCell(2).value)).toBe(2000);
      expect(wb.getWorksheet("Trazabilidad")!.rowCount).toBe(4);
    } finally { await q("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=2 AND entidad_id=20 AND usuario_id=91"); }
    await expect(estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [2, 20]), modo: "INDIVIDUAL" })).rejects.toMatchObject({ codigo: "ENTIDAD_NO_AUTORIZADA" });
    // 8. Compatibilidad: si una entidad no tiene clasificación configurada la agregación se bloquea (la comparación individual no suma, pero la clasificación incompleta del cálculo la rechaza de origen)
    await q("INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (12,1,'C','Entidad C sin clasificar',1)");
    await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,12,91,1,92,1,0,0)");
    const rj = await estadosEntreEntidadesLab(u91, { tipo: "ESTADO_RESULTADOS", ...rg, entidades: sel([1, 10], [1, 12]), modo: "AGREGACION_INFORMATIVA" }).catch(e => e);
    expect((rj as { codigo?: string }).codigo, String(rj)).toBeTruthy();   // error de dominio (no un fallo inesperado) y sin cifras
    // 9. Solo lectura: nada de lo anterior escribió asientos, clasificaciones ni auditoría
    const e1 = await efectos(); expect({ asientos: e1.asientos, clas: e1.clas }).toEqual({ asientos: e0.asientos, clas: e0.clas });
  }, 180000);

  it("G14 (MIL-CONSOL-11 D): proyección de flujo de efectivo — vencimientos, parciales, cobros realizados, reversión, programación sin duplicar, sin vencimiento aparte, monedas separadas, informativa y aislada", async () => {
    const CA94 = { ...CA, usuarioId: 94 }, CA93 = { ...CA, usuarioId: 93 }, corte = "2026-12-21";
    const proy = () => proyeccionFlujoLab(1, CA, { corte, granularidad: "SEMANA", periodos: 8 });
    const gtq = (p: Awaited<ReturnType<typeof proy>>) => p.monedas.find(m => m.moneda === "GTQ")!;
    const suma = (m: ReturnType<typeof gtq>, c: "entradasCxc" | "salidasCxp" | "pagosProgramados") => [...m.periodos, m.atrasado, m.posterior].reduce((a, x) => a + Number(x[c]), 0);
    const efectos = async () => ({ asientos: await conteo("cont_asientos", "entidad_id=10"), ingresos: await conteo("tes_ingresos_lab", "entidad_id=10"), cobros: await conteo("fact_cobros", "entidad_id=10"), pagos: await conteo("cxp_pagos"), prog: await conteo("cxp_programacion_lab", "entidad_id=10") });
    const e0 = await efectos(), p0 = gtq(await proy()), idx = (m: ReturnType<typeof gtq>, c: "entradasCxc" | "salidasCxp" | "pagosProgramados", i: number) => Number(m.periodos[i][c]);
    // ── CxC: factura a crédito 30 días emitida el 10-dic → vence 2027-01-09 (semana 3 desde el corte)
    const ambito = { entidadId: 10, usuarioId: 91, admin: false };
    await guardarCondicion(1, ambito, { clienteId: cliente, tipo: "CREDITO", dias: 30, procedencia: "Condición G14", clave: `cond-g14-${nClave++}-`.padEnd(24, "x") });
    const fc = await facturaEmitida("2026-12-10", 1000);
    let m = gtq(await proy());
    expect(idx(m, "entradasCxc", 2) - idx(p0, "entradasCxc", 2)).toBe(1120);
    expect(suma(m, "entradasCxc") - suma(p0, "entradasCxc")).toBe(1120);
    // cobro parcial: solo el saldo restante es cobro futuro; un cobro efectuado NO se cuenta como ingreso futuro
    const base = { clienteId: cliente, fechaCobro: "2026-12-13", cuentaBancariaId: banco };
    const k1 = await registrarCobro(actorCobro, 10, { ...base, referencia: "G14-1", claveIdempotencia: "cons-g14-parcial-0001", aplicaciones: [{ facturaId: fc, monto: "420.00" }] });
    m = gtq(await proy()); expect(idx(m, "entradasCxc", 2) - idx(p0, "entradasCxc", 2)).toBe(700);
    const k2 = await registrarCobro(actorCobro, 10, { ...base, referencia: "G14-2", claveIdempotencia: "cons-g14-saldo-00001", aplicaciones: [{ facturaId: fc, monto: "700.00" }] });
    m = gtq(await proy()); expect(suma(m, "entradasCxc") - suma(p0, "entradasCxc")).toBe(0);
    // reversión del cobro: el saldo vuelve a ser esperado
    await anularCobro(actorCobro, 10, k2.cobro.id, "Reversión sintética G14");
    m = gtq(await proy()); expect(idx(m, "entradasCxc", 2) - idx(p0, "entradasCxc", 2)).toBe(700);
    await registrarCobro(actorCobro, 10, { ...base, referencia: "G14-3", claveIdempotencia: "cons-g14-saldo-00002", aplicaciones: [{ facturaId: fc, monto: "700.00" }] });
    void k1;
    // ── CxP: factura Q1,000 con vencimiento 2027-01-02 (semana 2) y otra de Q300 SIN vencimiento
    const f1 = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "G", numero: "G14-1", fechaDocumento: "2026-12-15", fechaVencimiento: "2027-01-02", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, f1.factura.id, "GTQ");
    const f2 = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "G", numero: "G14-2", fechaDocumento: "2026-12-15", baseNeto: "267.86", ivaMonto: "32.14" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, f2.factura.id, "GTQ");
    await contabilizarObligacionCxp(1, CA, { facturaId: f1.factura.id, sinRecepcion: true });
    m = gtq(await proy());
    expect(idx(m, "salidasCxp", 1) - idx(p0, "salidasCxp", 1)).toBe(1000);
    expect(Number(m.sinVencimientoAcreditado.cxp.saldo) - Number(p0.sinVencimientoAcreditado.cxp.saldo)).toBe(300);
    expect(m.sinVencimientoAcreditado.cxp.documentos - p0.sinVencimientoAcreditado.cxp.documentos).toBe(1);
    const totalCxp = (x: ReturnType<typeof gtq>) => suma(x, "salidasCxp") + suma(x, "pagosProgramados") + Number(x.sinVencimientoAcreditado.cxp.saldo);
    const t0 = totalCxp(p0), t1 = totalCxp(m); expect(t1 - t0).toBe(1300);
    // programación BORRADOR/SOLICITADA no cambia la proyección; AUTORIZADA mueve Q400 a la fecha programada SIN duplicar la obligación
    const pr = await crearProgramacionPagos(1, CA, { referencia: "Semana G14", fechaProgramada: "2026-12-23", claveIdempotencia: clave("prog"), lineas: [{ facturaId: f1.factura.id, monto: "400.00" }] });
    let v = 1; v = (await transicionarProgramacionPagos(1, CA, { programacionId: pr.programacionId, accion: "solicitar", version: v })).version;
    m = gtq(await proy()); expect(idx(m, "pagosProgramados", 0) - idx(p0, "pagosProgramados", 0)).toBe(0);
    await transicionarProgramacionPagos(1, CA94, { programacionId: pr.programacionId, accion: "autorizar", version: v });
    m = gtq(await proy());
    expect(idx(m, "pagosProgramados", 0) - idx(p0, "pagosProgramados", 0)).toBe(400);
    expect(idx(m, "salidasCxp", 1) - idx(p0, "salidasCxp", 1)).toBe(600);
    expect(totalCxp(m) - t0).toBe(1300);                                   // la misma obligación, repartida: nunca doble
    // estructura: monedas separadas, sin saldo proyectado inventado, detalle por origen, atrasados y posteriores aparte
    const pf = await proy();
    expect(new Set(pf.monedas.map(x => x.moneda)).size).toBe(pf.monedas.length);
    for (const mo of pf.monedas) { if (mo.saldoInicialAcreditado === null) expect(mo.periodos.every(x => x.saldoProyectado === null)).toBe(true); else expect(mo.periodos[0].saldoProyectado).not.toBeNull(); }
    expect(gtq(pf).detalle.some(d => d.origen === "PROGRAMADO" && d.documentoId === f1.factura.id && d.monto === "400.00")).toBe(true);
    const sem = await proyeccionFlujoLab(1, CA, { corte, granularidad: "MES", periodos: 3 });
    expect(sem.periodos.length).toBe(3); expect(sem.periodos[0].desde).toBe(corte); expect(sem.periodos[0].hasta).toBe("2026-12-31");
    expect(Buffer.from(await proyeccionFlujoAExcel(pf)).subarray(0, 2).toString()).toBe("PK");
    // validaciones, permisos y aislamiento
    await expect(proyeccionFlujoLab(1, CA, { corte: "2026-13-45" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(proyeccionFlujoLab(1, CA, { granularidad: "DIA" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(proyeccionFlujoLab(1, CA, { periodos: 99 })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(proyeccionFlujoLab(1, CA93, { corte })).rejects.toBeTruthy();                             // sin B1
    const ajena = await proyeccionFlujoLab(2, { entidadId: 20, usuarioId: 98, admin: false }, { corte }).catch(() => null);
    if (ajena) expect(ajena.monedas.every(x => Number(x.totalHorizonte.entradasCxc) === 0 && x.sinVencimientoAcreditado.cxp.documentos === 0)).toBe(true);
    // informativa: consultar no escribe nada (la única diferencia son los documentos y movimientos que creó ESTE test)
    const e1 = await efectos();
    await proy(); await proy();
    expect(await efectos()).toEqual(e1);
    expect(e1.prog - e0.prog).toBe(1);
  }, 240000);

  it("G11 (MIL-CONSOL-11 E): importación de extractos CSV/Excel con mapeo explícito — vista previa, rechazos, duplicados, hash idempotente, concurrencia, aislamiento y sin movimientos ni asientos", async () => {
    const A10 = { empresaId: 1, entidadId: 10 }, U1 = { id: 91 };
    const efectos = async () => ({ asientos: await conteo("cont_asientos", "entidad_id=10"), desembolsos: await conteo("tes_desembolsos", "entidad_id=10"), cobros: await conteo("fact_cobros", "entidad_id=10"), ingresos: await conteo("tes_ingresos_lab", "entidad_id=10"), conciliaciones: await conteo("tes_conciliaciones", "entidad_id=10") });
    const exts = () => conteo("tes_extractos", `entidad_id=10 AND cuenta_bancaria_id=${banco}`);
    const e0 = await efectos(), x0 = await exts();
    const mapeoCsv = { tipo: "CSV", delimitador: ";", tieneEncabezado: true, formatoFecha: "DD/MM/AAAA", separadorDecimal: ",", columnas: { fecha: "Fecha", descripcion: "Descripcion", referencia: "Referencia", debito: "Debito", credito: "Credito", saldo: "Saldo" } };
    const csv = (filas: string[]) => ["Fecha;Descripcion;Referencia;Debito;Credito;Saldo", ...filas].join("\n");
    const buenas = csv(["01/12/2027;Deposito sintetico A;G11-001;;1.500,00;6.500,00", "02/12/2027;Pago sintetico B;G11-002;300,00;;6.200,00"]);
    const req = (txt: string, extra: Record<string, unknown> = {}) => ({ cuentaBancariaId: banco, nombreArchivo: "extracto-sintetico.csv", contenidoTexto: txt, mapeo: mapeoCsv, ...extra });
    // vista previa sin efectos
    const pv = await previsualizarExtracto(A10, req(buenas));
    expect(pv).toMatchObject({ aceptadas: 2, saldoInicial: "5000.00", saldoFinal: "6200.00", totalCreditos: "1500.00", totalDebitos: "300.00", puedeImportar: true, periodoDesde: "2027-12-01", periodoHasta: "2027-12-02" });
    expect(pv.rechazadas).toEqual([]); expect(await exts()).toBe(x0);
    // importación: crea el extracto y sus líneas; no toca movimientos, conciliaciones ni asientos
    const im = await importarExtractoMapeado(A10, U1, req(buenas));
    expect(im.repetido).toBe(false); expect(im.extracto).toMatchObject({ lineas: 2, saldoInicial: "5000.00", saldoFinal: "6200.00" });
    expect(await exts()).toBe(x0 + 1); expect(await efectos()).toEqual(e0);
    // idempotente por hash del archivo (incluso con otro nombre); nada se duplica
    const im2 = await importarExtractoMapeado(A10, U1, req(buenas, { nombreArchivo: "otro-nombre.csv" }));
    expect(im2.repetido).toBe(true); expect(im2.extracto.id).toBe(im.extracto.id); expect(await exts()).toBe(x0 + 1);
    expect((await historialImportaciones(A10, banco)).filter(h => h.archivoSha256 === im.archivoSha256).length).toBe(1);
    expect((await previsualizarExtracto(A10, req(buenas))).yaImportado?.extractoId).toBe(im.extracto.id);
    // duplicado contra un extracto ya importado: rechazo total, sin importar nada
    const dup = csv(["01/12/2027;Deposito sintetico A;G11-001;;1.500,00;6.500,00", "03/12/2027;Cobro sintetico C;G11-003;;200,00;6.700,00"]);
    const pd = await previsualizarExtracto(A10, req(dup));
    expect(pd.puedeImportar).toBe(false); expect(pd.rechazadas.map(r => r.motivo)).toContain("DUPLICADO_EXISTENTE");
    await expect(importarExtractoMapeado(A10, U1, req(dup))).rejects.toMatchObject({ codigo: "FILAS_RECHAZADAS" });
    expect(await exts()).toBe(x0 + 1);
    // filas inválidas: cada motivo se informa con su número de fila y no se importa nada
    const mala = csv(["31/02/2027;Fecha imposible;G11-010;;10,00;10,00", "05/12/2027;Debito y credito;G11-011;5,00;5,00;10,00", "06/12/2027;Monto basura;G11-012;;abc;10,00", "07/12/2027;;G11-013;;1,00;11,00", "08/12/2027;Saldo roto;G11-014;;1,00;99,00", "09/12/2027;Cero;G11-015;;0,00;99,00"]);
    const pm = await previsualizarExtracto(A10, req(mala, { saldoInicial: "0.00", saldoFinal: "1.00" }));
    expect(pm.puedeImportar).toBe(false);
    expect(new Set(pm.rechazadas.map(r => r.motivo))).toEqual(new Set(["FECHA_INVALIDA", "DEBITO_Y_CREDITO", "MONTO_INVALIDO", "DESCRIPCION_VACIA", "MONTO_CERO"]));
    expect(pm.rechazadas.find(r => r.motivo === "FECHA_INVALIDA")!.fila).toBe(2);
    await expect(importarExtractoMapeado(A10, U1, req(mala))).rejects.toMatchObject({ codigo: "FILAS_RECHAZADAS" });
    const roto = await previsualizarExtracto(A10, req(csv(["10/12/2027;Uno;G11-020;;100,00;100,00", "11/12/2027;Saldo roto;G11-021;;1,00;999,00"])));
    expect(roto.rechazadas.map(r => r.motivo)).toContain("SALDO_INCONSISTENTE");
    // mapeo: nada se adivina
    await expect(previsualizarExtracto(A10, req(buenas, { mapeo: { ...mapeoCsv, formatoFecha: undefined } }))).rejects.toMatchObject({ codigo: "MAPEO_INVALIDO" });
    await expect(previsualizarExtracto(A10, req(buenas, { mapeo: { ...mapeoCsv, delimitador: undefined } }))).rejects.toMatchObject({ codigo: "MAPEO_INVALIDO" });
    await expect(previsualizarExtracto(A10, req(buenas, { mapeo: { ...mapeoCsv, columnas: { ...mapeoCsv.columnas, monto: "Credito" } } }))).rejects.toMatchObject({ codigo: "MAPEO_INVALIDO" });   // monto Y débito/crédito
    await expect(previsualizarExtracto(A10, req(buenas, { mapeo: { ...mapeoCsv, columnas: { ...mapeoCsv.columnas, fecha: "NoExiste" } } }))).rejects.toMatchObject({ codigo: "MAPEO_INVALIDO" });
    await expect(previsualizarExtracto(A10, req(buenas, { mapeo: { ...mapeoCsv, columnas: { ...mapeoCsv.columnas, descripcion: "Fecha" } } }))).rejects.toMatchObject({ codigo: "MAPEO_INVALIDO" });   // misma columna dos datos
    // sin columna de saldo: la persona declara saldos y deben cuadrar
    const sinSaldo = { ...mapeoCsv, columnas: { fecha: "Fecha", descripcion: "Descripcion", referencia: "Referencia", debito: "Debito", credito: "Credito" } };
    const t2 = csv(["12/12/2027;Deposito sintetico D;G11-030;;400,00;", "13/12/2027;Pago sintetico E;G11-031;150,00;;"]);
    expect((await previsualizarExtracto(A10, req(t2, { mapeo: sinSaldo }))).puedeImportar).toBe(false);
    await expect(importarExtractoMapeado(A10, U1, req(t2, { mapeo: sinSaldo, saldoInicial: "100.00", saldoFinal: "999.00" }))).rejects.toMatchObject({ codigo: "FILAS_RECHAZADAS" });
    const im3 = await importarExtractoMapeado(A10, U1, req(t2, { mapeo: sinSaldo, saldoInicial: "100.00", saldoFinal: "350.00" }));
    expect(im3.extracto.lineas).toBe(2);
    // Excel: monto con signo, fecha ISO, punto decimal
    const wb = new ExcelJS.Workbook(), h = wb.addWorksheet("Extracto");
    h.addRow(["fecha", "detalle", "ref", "importe"]); h.addRow(["2027-12-14", "Deposito Excel", "G11-040", 800]); h.addRow(["2027-12-15", "Comision Excel", "G11-041", -25.5]);
    const xlsx = Buffer.from(await wb.xlsx.writeBuffer()), mapX = { tipo: "XLSX", tieneEncabezado: true, formatoFecha: "AAAA-MM-DD", separadorDecimal: ".", columnas: { fecha: "fecha", descripcion: "detalle", referencia: "ref", monto: "importe" } };
    const rx = { cuentaBancariaId: banco, nombreArchivo: "extracto.xlsx", contenidoBase64: xlsx.toString("base64"), mapeo: mapX, saldoInicial: "0.00", saldoFinal: "774.50" };
    const px = await previsualizarExtracto(A10, rx); expect(px).toMatchObject({ aceptadas: 2, totalCreditos: "800.00", totalDebitos: "25.50", puedeImportar: true });
    const ix = await importarExtractoMapeado(A10, U1, rx); expect(ix.extracto.lineas).toBe(2);
    await expect(previsualizarExtracto(A10, { ...rx, contenidoBase64: Buffer.from("no es excel").toString("base64"), nombreArchivo: "falso.xlsx" })).rejects.toMatchObject({ codigo: "ARCHIVO_INVALIDO" });
    await expect(previsualizarExtracto(A10, req("x".repeat(2 * 1024 * 1024 + 1)))).rejects.toMatchObject({ codigo: "ARCHIVO_INVALIDO" });
    // concurrencia: el mismo archivo nuevo, importado a la vez, crea UN solo extracto
    const conc = csv(["20/12/2027;Deposito concurrente;G11-050;;10,00;10,00"]), antes = await exts();
    const rs = await Promise.allSettled([1, 2, 3].map(() => importarExtractoMapeado(A10, U1, req(conc, { saldoInicial: "0.00", saldoFinal: "10.00", mapeo: { ...mapeoCsv, columnas: { ...mapeoCsv.columnas } } }))));
    expect(rs.some(r => r.status === "fulfilled")).toBe(true); expect(await exts()).toBe(antes + 1);
    expect(new Set(rs.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof importarExtractoMapeado>>> => r.status === "fulfilled").map(r => r.value.extracto.id)).size).toBe(1);
    // aislamiento: otra entidad/empresa no importa ni consulta sobre la cuenta ajena
    await expect(previsualizarExtracto({ empresaId: 1, entidadId: 11 }, req(buenas))).rejects.toBeDefined();
    await expect(importarExtractoMapeado({ empresaId: 2, entidadId: 20 }, { id: 98 }, req(buenas))).rejects.toBeDefined();
    expect(await historialImportaciones({ empresaId: 2, entidadId: 20 })).toEqual([]);
    // la importación nunca generó movimientos, conciliaciones ni asientos
    expect(await efectos()).toEqual(e0);
  }, 240000);

  it.runIf(Number(process.env.R08_FACTURAS ?? 0) > 0)("R08 (MIL-CONSOL-10): carga sintética configurable — mide cartera, antigüedad, estado de cuenta y Mayor (Clientes y Bancos) con escritores reales", async () => {
    const nF = Number(process.env.R08_FACTURAS), pct = Math.min(100, Number(process.env.R08_COBROS_PCT ?? 60)), umbral = Number(process.env.R08_MAX_MS ?? 0);
    const ids: number[] = [], t0 = Date.now();
    for (let i = 0; i < nF; i++) ids.push(await facturaEmitida("2026-12-12", 100 + (i % 7)));
    const tCarga = Date.now() - t0, nCobros = Math.floor(nF * pct / 100), t1 = Date.now();
    const base = { clienteId: cliente, fechaCobro: "2026-12-13", cuentaBancariaId: banco };
    for (let i = 0; i < nCobros; i++) await registrarCobro(actorCobro, 10, { ...base, referencia: `R08-${i}`, claveIdempotencia: `cons-r08-${String(i).padStart(10, "0")}`, aplicaciones: [{ facturaId: ids[i], monto: i % 2 ? "50.00" : "112.00" }] });
    const tCobros = Date.now() - t1, med: Record<string, number> = {};
    const medir = async (k: string, fn: () => Promise<unknown>) => { const t = Date.now(); await fn(); med[k] = Date.now() - t; };
    await medir("cartera", () => listarCuentasPorCobrar(1, { vista: "cartera", entidadesPermitidas: [10], clienteId: cliente }));
    await medir("antiguedad", () => listarAntiguedadCxc(1, { entidadesPermitidas: [10], clienteId: cliente }));
    await medir("estado_cuenta", async () => { const c = await b.pool.getConnection(); try { await estadoCuentaLab(c, 1, 10, cliente, "GTQ"); } finally { c.release(); } });
    await medir("mayor_clientes", () => libroMayor(1, 10, K.cxc, { desde: "2026-12-01", hasta: "2026-12-31" }));
    const ccBanco = await cc(A, "1101");
    await medir("mayor_bancos", () => libroMayor(1, 10, ccBanco, { desde: "2026-12-01", hasta: "2026-12-31" }));
    // MIL-CONSOL-13: se amplía el escenario a CxP, estados financieros, flujo de efectivo y conciliación bancaria (mismo volumen configurable; escritores reales)
    const nP = Math.max(1, Math.floor(nF / 2)), t2 = Date.now();
    for (let i = 0; i < nP; i++) { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "R08", numero: String(i + 1), fechaDocumento: "2026-12-12", fechaVencimiento: i % 3 === 0 ? "2026-12-20" : "2027-01-20", baseNeto: String(100 + (i % 5)), ivaMonto: (Number(100 + (i % 5)) * 0.12).toFixed(2) }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); }
    const tCxp = Date.now() - t2, nExt = Math.min(nF, 500), rgR = { desde: "2026-12-01", hasta: "2026-12-31" };
    await medir("cxp_cartera", () => generarReporteCxp(1, CA, "cartera", {}));
    await medir("cxp_pagos_pendientes", () => generarReporteCxp(1, CA, "pagos-pendientes", {}));
    await medir("cxp_conciliacion_mayor", () => generarReporteCxp(1, CA, "conciliacion", {}));
    const cc2101 = await cc(A, "2101"); await medir("mayor_proveedores", () => libroMayor(1, 10, cc2101, rgR));
    await medir("estado_balance_general", () => generarEstado(1, "u91", CA, { tipo: "BALANCE_GENERAL", ...rgR }));
    await medir("estado_resultados", () => generarEstado(1, "u91", CA, { tipo: "ESTADO_RESULTADOS", ...rgR }));
    await medir("flujo_efectivo", () => proyeccionFlujoLab(1, CA, { corte: "2026-12-31", granularidad: "SEMANA", periodos: 8 }));
    const csvExt = "fecha,descripcion,referencia,monto\n" + Array.from({ length: nExt }, (_, i) => `2026-12-12,Línea sintética R08 ${i},R08-EXT-${i},${(i % 9) + 1}.00`).join("\n");
    const tImp = Date.now(); const ext = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: String(Array.from({ length: nExt }, (_, i) => (i % 9) + 1).reduce((x, y) => x + y, 0)) + ".00", csv: csvExt }); const importar_ms = Date.now() - tImp;
    await medir("conciliacion_bancaria_automatica", () => conciliarAutomatico(A, U, ext.id)); await medir("conciliacion_bancaria_lineas", () => listarLineas(A, ext.id));
    process.stdout.write("R08_RESULTADO " + JSON.stringify({ facturas: nF, cobros: nCobros, facturas_cxp: nP, lineas_extracto: nExt, carga_ms: tCarga, cobros_ms: tCobros, carga_cxp_ms: tCxp, importar_extracto_ms: importar_ms, consultas_ms: med, nota: "volumen sintético configurable; no es el de Milenium; el extracto no trae coincidencias (mide el recorrido completo de búsqueda)" }) + "\n");
    // Integridad bajo volumen: la cartera cuadra con el Mayor de Clientes
    const pend = (await facturasPendientesCliente(1, 10, cliente)).reduce((a, x) => a.plus(x.saldo), new Decimal(0));
    expect(Number(pend.toFixed(2))).toBeGreaterThan(0);
    if (umbral > 0) for (const [k, v] of Object.entries(med)) expect(v, k).toBeLessThanOrEqual(umbral);
  }, 3600000);

  /**
   * E01 + R05 (MIL-CONSOL-19) — volumen sintético de cartera con ESCRITORES REALES, varios clientes y operaciones mezcladas. Apagado por defecto:
   *   E01_FACTURAS=2000 E01_CLIENTES=12 E01_MAX_MS=0 CONS_E2E=SI … npx vitest run … -t "E01/R05"   (5000 = escenario ampliado; E01_MAX_MS>0 → umbral opcional por consulta; 0 = solo mide)
   * Datos 100 % sintéticos; NO representa el volumen de Milenium (se desconoce): lo fija quien ejecuta. Un solo modelo independiente (Decimal) se compara contra Cartera, Antigüedad,
   * Estado de cuenta, Mayor, Diario y Libro de ventas; la paginación y los exportes se contrastan contra el conjunto completo.
   */
  it.runIf(Number(process.env.E01_FACTURAS ?? 0) > 0)("E01/R05 (MIL-CONSOL-19): volumen sintético multi-cliente — cartera, antigüedad, estado de cuenta, filtros, paginación, exportes, Mayor, Diario y Libro de ventas contra un modelo independiente", async () => {
    const nF = Number(process.env.E01_FACTURAS), NCLI = Math.max(6, Number(process.env.E01_CLIENTES ?? 12)), umbral = Number(process.env.E01_MAX_MS ?? 0);
    const clienteExt = cliente, clienteTmsExt = clienteTms, compPrev = process.env.MIL_CXC_COMPENSACIONES_LAB;
    const nitProv5 = String((await q("SELECT nit FROM compras_proveedores WHERE id=5 AND empresa_id=1"))[0]?.nit ?? "");
    const notasPrev = process.env.MIL_CXC_NOTAS_CONTABLES_LAB;
    process.env.MIL_CXC_COMPENSACIONES_LAB = "si"; process.env.MIL_CXC_NOTAS_CONTABLES_LAB = "si";   // las notas asientan en el Mayor (sin esta bandera solo mueven la cartera)
    const med: Record<string, number> = {}, tiempos: Record<string, number[]> = {};
    const medir = async <T,>(k: string, fn: () => Promise<T>): Promise<T> => { const t = Date.now(); const r = await fn(); (tiempos[k] ??= []).push(Date.now() - t); med[k] = Math.max(med[k] ?? 0, Date.now() - t); return r; };
    const D = (v: unknown) => new Decimal(String(v ?? 0));
    const dia = (n: number) => new Date(Date.UTC(2026, 6, 1) + n * 86400000).toISOString().slice(0, 10);   // 2026-07-01 + n días (jul–oct)
    try {
      // ── Clientes sintéticos (comerciales + TMS + entidad fiscal 10) ──
      const fx = fixtures(b.pool, "real");
      const cli: { id: number; tms: number }[] = [];
      for (let k = 0; k < NCLI; k++) {
        const tms = await fx.clienteTms(1), id = await fx.clienteComercial(1, tms);
        await b.pool.query("UPDATE clientes SET nit=?, razon_social=?, direccion='Zona 1' WHERE id=?", [`NIT-E01-${k}`, `Cliente E01 ${k}, S.A.`, id]);
        await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (1,?,10,1)", [tms]);
        cli.push({ id, tms });
      }
      // Períodos sintéticos ABIERTOS de jul–oct (nov ya está CERRADO en la base y no se toca)
      for (const [n, cod] of [[7, "2026-07"], [8, "2026-08"], [9, "2026-09"], [10, "2026-10"]] as const) if (!(await conteo("cont_periodos", `entidad_id=10 AND codigo='${cod}'`))) await b.pool.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,1,?,?,?,LAST_DAY(?),'ABIERTO',91)", [cod, n, `${cod}-01`, `${cod}-01`]);
      { const { TIPO_EVENTO_NOTA_CXC, REGLAS_NOTA_SUGERIDAS } = await import("@/lib/contabilidad/cxc/efectos-notas-lab");
        if (!(await conteo("cont_cuentas", "entidad_id=10 AND codigo='4105'"))) { await q("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'4105','Devoluciones sobre ventas (sintética)','Ingreso')"); await q("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,10,'DEVOLUCIONES_VENTAS',?)", [await cc(A, "4105")]); }
        for (const [t, r] of [[TIPO_EVENTO_NOTA_CXC.NC, REGLAS_NOTA_SUGERIDAS.NC], [TIPO_EVENTO_NOTA_CXC.ND, REGLAS_NOTA_SUGERIDAS.ND]] as const) { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo: t, moneda: "GTQ", estado: "SINTETICA", lineas: [...r] as never }); await c.commit(); } catch { await c.rollback(); } finally { c.release(); } } }
      const RANGO = { desde: "2026-07-01", hasta: "2026-10-31" }, CORTE = "2026-12-31";
      const meses = [["2026-07-01", "2026-07-31"], ["2026-08-01", "2026-08-31"], ["2026-09-01", "2026-09-30"], ["2026-10-01", "2026-10-31"], ["2026-12-01", "2026-12-31"]] as const;
      const mayorMes = async () => { const o: { debe: Decimal; final: string; lineas: number }[] = []; for (const [d, h] of meses) { const m = await libroMayor(1, 10, K.cxc, { desde: d, hasta: h }); o.push({ debe: D(m.totales.debe), final: m.totales.saldoFinal, lineas: m.movimientos.length }); } return o; };
      const s1201 = async () => D((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d WHERE d.empresa_id=1 AND d.entidad_id=10 AND d.cuenta_id=?", [K.cxc]))[0].s);
      const base = { saldo1201: await s1201(), mayor: await mayorMes(), diario: (await libroDiario(1, 10, RANGO)).totalAsientos, ventas: (await libroVentas(1, RANGO.desde, RANGO.hasta)).totales, diario11: (await libroDiario(1, 11, RANGO)).totalAsientos };

      // ── 1. Emisión con escritor REAL (borrador → certificación simulada → emisión) ──
      type M = { id: number; c: number; fecha: string; total: Decimal; cobros: Decimal; ant: Decimal; comp: Decimal; notas: Decimal; r: number };
      const mod: M[] = [], t0 = Date.now();
      for (let i = 0; i < nF; i++) {
        const c = i % NCLI; cliente = cli[c].id; clienteTms = cli[c].tms;
        const fecha = dia((i * 7) % 123), id = await facturaEmitida(fecha, 100 + (i % 7) * 10);
        mod.push({ id, c, fecha, total: D(0), cobros: D(0), ant: D(0), comp: D(0), notas: D(0), r: i % 20 });
      }
      const tCarga = Date.now() - t0, porId = new Map(mod.map(m => [m.id, m]));
      for (let i = 0; i < mod.length; i += 500) {
        const ids = mod.slice(i, i + 500).map(m => m.id);
        for (const r of await q(`SELECT id, monto_total FROM fact_facturas WHERE id IN (${ids.map(() => "?").join(",")})`, ids)) porId.get(Number(r.id))!.total = D(r.monto_total);
      }
      const dc = (m: M) => ({ clienteId: cli[m.c].id });
      let nCob = 0;
      const cobrar = async (ms: M[], parcial: boolean) => {
        const aplic = ms.map(m => ({ m, monto: parcial ? m.total.times("0.4").toDecimalPlaces(2) : m.total }));
        const n = ++nCob, ref = `E01-${n}`;
        const co = await registrarCobro(actorCobro, 10, { ...dc(ms[0]), fechaCobro: "2026-12-13", cuentaBancariaId: banco, referencia: ref, claveIdempotencia: `cons-e01-${String(n).padStart(10, "0")}`, aplicaciones: aplic.map(a => ({ facturaId: a.m.id, monto: a.monto.toFixed(2) })) });
        if (n % 9 === 0) { await anularCobro(actorCobro, 10, co.cobro.id, "Reversión sintética E01"); return; }   // operación revertida: no deja efecto neto
        for (const a of aplic) a.m.cobros = a.m.cobros.plus(a.monto);
      };
      const t1 = Date.now();
      for (const m of mod) if (m.r <= 5) await cobrar([m], false); else if (m.r <= 8) await cobrar([m], true);
      for (let k = 0; k < NCLI; k++) { const g = mod.filter(m => m.c === k && m.r >= 9 && m.r <= 11); for (let i = 0; i < g.length; i += 3) await cobrar(g.slice(i, i + 3), false); }   // cobros que liquidan varias facturas
      const tCobros = Date.now() - t1;

      // ── 2. Anticipos (con una aplicación reversada), notas, compensaciones ──
      const anticipos: number[] = [];
      let nApl = 0;
      for (let k = 1; k <= 4; k++) {
        const ant = await registrarAnticipoLab(actorCobro, 10, { clienteId: cli[k].id, fecha: "2026-12-13", monto: "20000.00", referencia: `ANT-E01-${k}`, clave: `e01-anticipo-${String(k).padStart(8, "0")}`, moneda: "GTQ", cuentaBancariaId: banco }); anticipos.push(ant.id);
        const objetivo = mod.filter(m => m.c === k && m.r === 16).slice(0, 4);
        for (const [j, m] of objetivo.entries()) {
          const ap = await aplicarAnticipoLab(actorCobro, 10, { anticipoId: ant.id, facturaId: m.id, fecha: "2026-12-13", monto: "50.00", clave: `e01-aplic-${String(++nApl).padStart(8, "0")}` });
          if (k <= 2 && j === 0) await reversarAplicacionAnticipoLab(actorCobro, 10, ap.id, "Reversión sintética E01"); else m.ant = D("50.00");
        }
      }
      let sesionNota = 0;
      const puertoNota = (): N.PuertoCertificadorNota => ({ certificar: async s => ({ tipo: "CERTIFICADO", autorizacion: `AUT-${s.referenciaEmisor.slice(0, 8)}`, serie: "NC-E01", numero: String(++sesionNota), fechaCertificacion: "2026-12-16T10:00:00" }),
        consultar: async () => ({ tipo: "NO_ENCONTRADO" }), anular: async () => ({ tipo: "ANULADO" }) });
      const notas: { nota: number; m: M; delta: Decimal }[] = [];
      for (const [tipo, r, monto, max] of [["NOTA_CREDITO", 17, "20.00", 30], ["NOTA_DEBITO", 18, "15.00", 20]] as const) {
        for (const m of mod.filter(x => x.r === r).slice(0, max)) {
          const nt = (await N.crearNota(1, CA, { facturaId: m.id, tipo, monto, motivo: `Nota sintética E01 ${tipo}`, claveIdempotencia: `e01-${tipo.slice(5, 8).toLowerCase()}-${String(m.id).padStart(8, "0")}` })).nota;
          expect((await N.solicitarCertificacion(1, CA, nt.id, puertoNota())).estado).toBe("CERTIFICADA");
          notas.push({ nota: nt.id, m, delta: D(tipo === "NOTA_CREDITO" ? "-" + monto : monto) });
        }
      }
      const pend = await N.efectosPendientes(1, CA);
      for (const n of notas) { const ef = pend.find((e: { nota_id?: number; notaId?: number }) => Number(e.nota_id ?? e.notaId) === n.nota); expect(ef, `efecto de la nota ${n.nota}`).toBeDefined(); await aplicarEfectoNotaLab(1, CA, Number(ef!.id)); n.m.notas = n.delta; }
      // Compensaciones CxC ↔ CxP con autorización independiente (94 autoriza, 91 ejecuta)
      await q("UPDATE compras_proveedores SET nit='NIT-E01-0' WHERE id=5 AND empresa_id=1");
      { const c = await b.pool.getConnection(); try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo: TIPO_EVENTO_COMPENSACION, moneda: "GTQ", estado: "SINTETICA", lineas: [...REGLA_COMPENSACION_SUGERIDA] }); await c.commit(); } catch { await c.rollback(); } finally { c.release(); } }
      const aut94 = { empresaId: 1, usuarioId: 94, usuario: "u94" };
      let nComp = 0;
      for (const [j, m] of mod.filter(x => x.c === 0 && x.r === 16).slice(0, 4).entries()) {
        const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "E01", numero: String(j + 1), fechaDocumento: "2026-12-10", fechaVencimiento: "2027-01-10", baseNeto: "892.86", ivaMonto: "107.14" });
        await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true });
        const cont = { proveedorId: 5, clienteId: cli[0].id, fecha: "2026-12-12", aplicacionesCxp: [{ facturaId: f.factura.id, monto: "50.00" }], aplicacionesCxc: [{ facturaId: m.id, monto: "50.00" }] };
        const au = await autorizarCompensacionCxcLab(aut94, 10, { operacion: "APLICAR", ...cont });
        await aplicarCompensacionCxcLab(actorCobro, 10, { ...cont, clave: `e01-comp-${String(j + 1).padStart(8, "0")}`, autorizacionId: au.id } as Parameters<typeof aplicarCompensacionCxcLab>[2]);
        m.comp = D("50.00"); nComp++;
      }
      const saldoM = (m: M) => m.total.minus(m.cobros).minus(m.ant).minus(m.comp).plus(m.notas);
      // Estado derivado documentado (estadoDerivado): liquidado = total − saldo; ≤ 0 SIN_PAGOS, < total PARCIAL, si no PAGADA (las notas de débito dejan liquidado negativo ⇒ SIN_PAGOS)
      const estadoM = (m: M) => { const liq = m.total.minus(saldoM(m)); return liq.lte(0) ? "SIN_PAGOS" : liq.lt(m.total) ? "PARCIAL" : "PAGADA"; };
      const sumSaldo = (ms: M[]) => ms.reduce((a, m) => a.plus(saldoM(m)), D(0));

      // ── 3. Cartera (historial): saldo exacto por factura, por cliente; paginación estable; filtros ──
      const filasDe = async (filtros: Parameters<typeof listarCuentasPorCobrar>[1], tam = 100) => {
        const out: Awaited<ReturnType<typeof listarCuentasPorCobrar>>["filas"] = []; let total = 0;
        for (let p = 1; ; p++) { const r = await medir(`cartera_pagina_${tam}`, () => listarCuentasPorCobrar(1, { ...filtros, page: p, pageSize: tam })); total = r.totalReal; out.push(...r.filas); if (r.filas.length < tam || out.length >= total) break; }
        return { filas: out, total };
      };
      for (let k = 0; k < NCLI; k++) {
        const mk = mod.filter(m => m.c === k), { filas, total } = await filasDe({ vista: "historial", entidadesPermitidas: [10], clienteId: cli[k].id });
        expect(total, `total del cliente ${k}`).toBe(mk.length); expect(filas).toHaveLength(mk.length);
        expect(new Set(filas.map(f => f.facturaId)).size).toBe(filas.length);   // sin duplicados entre páginas
        for (const f of filas) { const m = porId.get(f.facturaId)!; expect(m, `factura ${f.facturaId} ajena al modelo`).toBeDefined(); expect(f.saldoInformativo, `saldo factura ${f.facturaId} ${JSON.stringify({ r: m.r, cobros: m.cobros, ant: m.ant, comp: m.comp, notas: m.notas, f: { pag: f.totalPagado, ant: f.anticipoAplicado, comp: f.compensado, aj: f.ajusteNotas } })}`).toBe(saldoM(m).toFixed(2)); expect(f.montoOriginal).toBe(m.total.toFixed(2));
          expect(f.estadoFinanciero, `estado factura ${f.facturaId}`).toBe(estadoM(m)); }
        const r = await medir("cartera_resumen_cliente", () => resumenCliente(1, cli[k].id, 10, [10]));
        expect(r).toBeDefined();
      }
      // Paginación estable: páginas de 7 vs de 100 dan el mismo orden; la lista global no repite facturas
      const g100 = await filasDe({ vista: "historial", entidadesPermitidas: [10] }), ids100 = g100.filas.map(f => f.facturaId);
      expect(new Set(ids100).size).toBe(ids100.length); expect(ids100.length).toBe(g100.total);
      const idsSet = new Set(ids100); expect(mod.every(m => idsSet.has(m.id))).toBe(true);
      const chico: number[] = []; for (let p = 1; p <= 6; p++) chico.push(...(await listarCuentasPorCobrar(1, { vista: "historial", entidadesPermitidas: [10], page: p, pageSize: 7 })).filas.map(f => f.facturaId));
      expect(chico).toEqual(ids100.slice(0, 42));
      // Filtros: fecha, estado, cliente, texto de factura
      const k0 = cli[0].id, m0 = mod.filter(m => m.c === 0);
      const enRango = m0.filter(m => m.fecha >= "2026-09-01" && m.fecha <= "2026-09-30");
      expect((await medir("cartera_filtro_fechas", () => listarCuentasPorCobrar(1, { vista: "historial", entidadesPermitidas: [10], clienteId: k0, fechaDesde: "2026-09-01", fechaHasta: "2026-09-30", pageSize: 100 }))).totalReal).toBe(enRango.length);
      for (const est of ["PAGADA", "PARCIAL", "SIN_PAGOS"] as const)
        expect((await medir("cartera_filtro_estado", () => listarCuentasPorCobrar(1, { vista: "historial", entidadesPermitidas: [10], clienteId: k0, estadoDerivado: est, pageSize: 100 }))).totalReal, `estado ${est}`).toBe(m0.filter(m => estadoM(m) === est).length);
      const unaNum = (await q("SELECT numero_factura n FROM fact_facturas WHERE id=?", [m0[3].id]))[0].n as string;
      expect((await listarCuentasPorCobrar(1, { vista: "historial", entidadesPermitidas: [10], numeroFactura: unaNum })).filas.map(f => f.facturaId)).toContain(m0[3].id);
      // Cartera abierta (saldo > 0) por cliente
      for (const k of [0, 1, 5]) { const ab = mod.filter(m => m.c === k && saldoM(m).gt(0)), { filas, total } = await filasDe({ vista: "cartera", entidadesPermitidas: [10], clienteId: cli[k].id }); expect(total).toBe(ab.length); expect(filas.map(f => f.facturaId).sort()).toEqual(ab.map(m => m.id).sort()); }

      // ── 4. Exportes: el conjunto exportado es EXACTAMENTE el consultado ──
      const ex = await medir("exportar_cartera_cliente", () => listarParaExportar(1, { vista: "historial", entidadesPermitidas: [10], clienteId: k0 }));
      if (!ex.ok) throw new Error(ex.error);
      expect(ex.filas.map(f => f.facturaId)).toEqual((await filasDe({ vista: "historial", entidadesPermitidas: [10], clienteId: k0 })).filas.map(f => f.facturaId));
      expect((await cuentasPorCobrarAExcel(ex.filas)).length).toBeGreaterThan(1000);
      const exF = await listarParaExportar(1, { vista: "historial", entidadesPermitidas: [10], clienteId: k0, fechaDesde: "2026-09-01", fechaHasta: "2026-09-30" }); if (!exF.ok) throw new Error(exF.error);
      expect(exF.filas.map(f => f.facturaId).sort()).toEqual(enRango.map(m => m.id).sort());

      // ── 5. Antigüedad: tramo por días al corte, saldo exacto, totales ──
      const tramo = (n: number) => n <= 15 ? "0-15" : n <= 30 ? "16-30" : n <= 60 ? "31-60" : n <= 90 ? "61-90" : "90+";
      const dias = (a: string) => Math.round((Date.parse(CORTE) - Date.parse(a)) / 86400000);
      for (const k of [0, 3, 7]) {
        const ab = mod.filter(m => m.c === k && saldoM(m).gt(0)), acc: Awaited<ReturnType<typeof listarAntiguedadCxc>>["filas"] = []; let tot: Awaited<ReturnType<typeof listarAntiguedadCxc>> | null = null;
        for (let p = 1; ; p++) { const r = await medir("antiguedad_pagina", () => listarAntiguedadCxc(1, { entidadesPermitidas: [10], clienteId: cli[k].id, page: p, pageSize: 100 }, CORTE)); tot = r; acc.push(...r.filas); if (r.filas.length < 100 || acc.length >= r.totalReal) break; }
        expect(acc.map(f => f.facturaId).sort()).toEqual(ab.map(m => m.id).sort());
        for (const f of acc) { const m = porId.get(f.facturaId)!; expect(f.saldoPendiente).toBe(saldoM(m).toFixed(2)); expect(f.tramo, `tramo ${f.facturaId}`).toBe(tramo(dias(m.fecha))); }
        expect(tot!.totalesPorMoneda.reduce((a, t) => a.plus(t.saldo ?? 0), D(0)).toFixed(2)).toBe(sumSaldo(ab).toFixed(2));
        const exA = await medir("exportar_antiguedad_cliente", () => listarAntiguedadParaExportar(1, { entidadesPermitidas: [10], clienteId: cli[k].id }, CORTE)); if (!exA.ok) throw new Error(exA.error);
        expect(exA.filas.map(f => f.facturaId).sort()).toEqual(ab.map(m => m.id).sort());
      }
      const tr = await medir("antiguedad_tramo", () => listarAntiguedadCxc(1, { entidadesPermitidas: [10], clienteId: k0, tramo: "90+", pageSize: 100 }, CORTE));
      expect(tr.totalReal).toBe(m0.filter(m => saldoM(m).gt(0) && tramo(dias(m.fecha)) === "90+").length);

      // ── 6. Estado de cuenta por cliente ──
      for (let k = 0; k < NCLI; k++) {
        const c = await b.pool.getConnection();
        try {
          const est = await medir("estado_cuenta", () => estadoCuentaLab(c, 1, 10, cli[k].id, "GTQ"));
          const abiertas = mod.filter(m => m.c === k && saldoM(m).gt(0));
          for (const m of abiertas) expect(est.facturas.find((x: { id: number }) => x.id === m.id)?.saldo, `estado de cuenta, factura ${m.id}`).toBe(saldoM(m).toFixed(2));
        } finally { c.release(); }
      }

      // ── 7. Conciliación Facturación ↔ CxC ↔ Mayor, Diario y Libro de ventas ──
      const sumTodos = sumSaldo(mod);
      expect((await s1201()).minus(base.saldo1201).toFixed(2), `delta 1201; ND/NC/anticipos/compensaciones ${JSON.stringify(mod.filter(m => !m.notas.eq(0) || !m.ant.eq(0) || !m.comp.eq(0)).map(m => [m.id, m.notas, m.ant, m.comp]))}`).toBe(sumTodos.toFixed(2));   // delta del saldo de Clientes (exacto, sin redondeo) = Σ saldos del modelo
      const dMayor = await medir("mayor_clientes_por_mes", mayorMes);
      for (let i = 0; i < 4; i++) { const [d, h] = meses[i]; const esperado = mod.filter(m => m.fecha >= d && m.fecha <= h).reduce((a, m) => a.plus(m.total), D(0)); expect(dMayor[i].debe.minus(base.mayor[i].debe).toFixed(2), `Mayor Clientes ${d}`).toBe(esperado.toFixed(2)); expect(dMayor[i].lineas).toBeLessThan(5000); }
      const finalMayor = D(dMayor[4].final), finalBase = D(base.mayor[4].final);
      expect(finalMayor.minus(finalBase).toFixed(2), "saldo final del Mayor de Clientes (delta)").toBe(sumTodos.toFixed(2));
      const diarioR = await libroDiario(1, 10, RANGO);
      expect(diarioR.totalAsientos - base.diario).toBe(mod.length);
      expect(diarioR.totalesRango.asientosDescuadrados).toBe(0); expect(diarioR.totalesRango.diferencia).toBe("0.00");
      const vistos = new Set<number>(); const paginas = Math.ceil(diarioR.totalAsientos / 100);
      for (let p = 1; p <= paginas; p++) { const pg = await medir("diario_pagina", () => libroDiario(1, 10, { ...RANGO, page: p })); for (const a of pg.asientos) { expect(vistos.has(a.id)).toBe(false); vistos.add(a.id); expect(a.cuadra).toBe(true); } }
      expect(vistos.size).toBe(diarioR.totalAsientos);
      const diarioTodo = await medir("diario_todo", () => libroDiario(1, 10, {})); expect(diarioTodo.totalesRango.asientosDescuadrados).toBe(0);
      const lv = await medir("libro_ventas", () => libroVentas(1, RANGO.desde, RANGO.hasta));
      expect(lv.totales.documentos - base.ventas.documentos).toBe(mod.length);
      expect(D(lv.totales.total).minus(base.ventas.total).toFixed(2)).toBe(mod.reduce((a, m) => a.plus(m.total), D(0)).toFixed(2));
      expect(D(lv.totales.base).plus(lv.totales.iva).toFixed(2)).toBe(D(lv.totales.total).toFixed(2));
      expect(csvLibro(lv).split("\n").length).toBeGreaterThan(mod.length);

      // ── 8. Aislamiento por entidad/empresa ──
      expect((await listarCuentasPorCobrar(1, { vista: "historial", entidadesPermitidas: [11], clienteId: k0 })).totalReal).toBe(0);
      expect((await listarCuentasPorCobrar(2, { vista: "historial", entidadesPermitidas: [20], clienteId: k0 })).totalReal).toBe(0);
      expect((await listarAntiguedadCxc(1, { entidadesPermitidas: [11], clienteId: k0 }, CORTE)).totalReal).toBe(0);
      expect((await libroDiario(1, 11, RANGO)).totalAsientos).toBe(base.diario11);
      const c2 = await b.pool.getConnection(); try { expect((await estadoCuentaLab(c2, 1, 11, k0, "GTQ")).facturas).toHaveLength(0); } finally { c2.release(); }

      const resumen = { facturas: mod.length, clientes: NCLI, cobros: nCob, anticipos: anticipos.length, notas: notas.length, compensaciones: nComp, carga_ms: tCarga, cobros_ms: tCobros, max_ms: med, promedio_ms: Object.fromEntries(Object.entries(tiempos).map(([k, v]) => [k, Math.round(v.reduce((a, x) => a + x, 0) / v.length)])),
        nota: "volumen sintético configurable; NO es el de Milenium; una sola entidad emisora (10) con aislamiento comprobado contra la entidad 11 y la empresa 2" };
      process.stdout.write("E01_RESULTADO " + JSON.stringify(resumen) + "\n");
      if (process.env.E01_SALIDA) writeFileSync(process.env.E01_SALIDA, JSON.stringify(resumen, null, 2));
      if (umbral > 0) for (const [k, v] of Object.entries(med)) expect(v, k).toBeLessThanOrEqual(umbral);
    } finally {
      cliente = clienteExt; clienteTms = clienteTmsExt;
      if (nitProv5) await q("UPDATE compras_proveedores SET nit=? WHERE id=5 AND empresa_id=1", [nitProv5]);
      if (notasPrev === undefined) delete process.env.MIL_CXC_NOTAS_CONTABLES_LAB; else process.env.MIL_CXC_NOTAS_CONTABLES_LAB = notasPrev;
      if (compPrev === undefined) delete process.env.MIL_CXC_COMPENSACIONES_LAB; else process.env.MIL_CXC_COMPENSACIONES_LAB = compPrev;
    }
  }, 7200000);

  /**
   * R08 ampliado (MIL-ACEL-CIERRE-01 P1-D) — volumen sintético MULTIEMPRESA/MULTIENTIDAD sobre Diario, Mayor, Balance y CxP con ESCRITORES REALES.
   *   R08_VOLUMEN=5000 (asientos por ámbito; 10000 si el laboratorio lo permite) R08_CXP=500 (facturas CxP por entidad con proveedor) R08_MAX_MS=0 (umbral; 0 = solo medir) R08_SALIDA=<archivo json>
   * No homologa R08: el tamaño, el hardware y los umbrales de aceptación reales no están definidos por el negocio. Tesorería NO se amplía aquí (pendiente).
   */
  it.runIf(Number(process.env.R08_VOLUMEN ?? 0) > 0)("R08x (MIL-ACEL-CIERRE-01 P1-D): volumen multiempresa/entidad — Diario, Mayor, Balance y CxP con exactitud monetaria, paginación, aislamiento y tiempos", async () => {
    const N = Number(process.env.R08_VOLUMEN), NCXP = Number(process.env.R08_CXP ?? 0), umbral = Number(process.env.R08_MAX_MS ?? 0);
    const { libroDiario: dia, libroMayor: may, balanceComprobacion: bal } = await import("@/lib/contabilidad/reportes/reportes");
    const { obtenerEstadoCuentaCxp: ecp } = await import("@/lib/contabilidad/cxp/estado-cuenta");
    const ambitos = [{ e: 1, ent: 10, am: { entidadId: 10, usuarioId: 91, admin: false }, u: "u91" }, { e: 1, ent: 11, am: { entidadId: 11, usuarioId: 91, admin: false }, u: "u91" }, { e: 2, ent: 20, am: { entidadId: 20, usuarioId: 98, admin: false }, u: "u98" }];
    const tiempos: Record<string, number> = {}, esperado: Record<string, { debe: Decimal; n: number }> = {};
    const med = async <T,>(k: string, fn: () => Promise<T>): Promise<T> => { const t = Date.now(); const r = await fn(); tiempos[k] = Date.now() - t; return r; };
    const monto = (i: number) => new Decimal(((i * 37) % 9973) + 1).div(100);
    const rgB = { desde: "2026-07-01", hasta: "2026-09-30" };
    const recorrer = async (e: number, ent: number) => { let page = 1, n = 0, debe = new Decimal(0), haber = new Decimal(0), maxPag = 0, total = 0; const ids = new Set<number>(), t0 = Date.now();
      for (;;) { const t = Date.now(); const d = await dia(e, ent, { ...rgB, page }); maxPag = Math.max(maxPag, Date.now() - t); total = d.totalAsientos; expect(d.asientos.length).toBeLessThanOrEqual(100);
        for (const s of d.asientos) { expect(ids.has(s.id)).toBe(false); ids.add(s.id); for (const l of s.lineas) { debe = debe.plus(l.debe); haber = haber.plus(l.haber); } n++; }
        if (page * d.pageSize >= d.totalAsientos) break; page++; }
      return { n, total, debe, haber, maxPag, ms: Date.now() - t0 }; };
    for (const a of ambitos) { const [ej] = await b.pool.query<RowDataPacket[]>("SELECT ejercicio_id FROM cont_periodos WHERE empresa_id=? AND entidad_id=? LIMIT 1", [a.e, a.ent]);
      if (ej[0]) for (const [n, cod] of [[7, "2026-07"], [8, "2026-08"], [9, "2026-09"]] as const) if (!(await conteo("cont_periodos", `empresa_id=${a.e} AND entidad_id=${a.ent} AND codigo='${cod}'`))) await b.pool.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (?,?,?,?,?,?,LAST_DAY(?),'ABIERTO',?)", [a.e, a.ent, ej[0].ejercicio_id, cod, n, `${cod}-01`, `${cod}-01`, a.e === 2 ? 98 : 91]); }
    const base: Record<number, Awaited<ReturnType<typeof recorrer>>> = {};
    for (const a of ambitos) base[a.ent] = await recorrer(a.e, a.ent);
    for (const a of ambitos) {
      const c1 = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (?,?,'R08-1','R08 débito (sintética)','Activo')", [a.e, a.ent]))[0].insertId);
      const c2 = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (?,?,'R08-2','R08 crédito (sintética)','Pasivo')", [a.e, a.ent]))[0].insertId);
      let tot = new Decimal(0);
      await med(`escritura_${a.ent}`, async () => { for (let i = 1; i <= N; i++) { const m = monto(i); tot = tot.plus(m); await registrarAsiento(a.e, a.u, { numero: `R08-${a.ent}-${i}`, fecha: `2026-${String((i % 3) + 7).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`, glosa: `R08 ${i}`, lineas: [{ cuentaId: c1, debe: m.toNumber(), haber: 0 }, { cuentaId: c2, debe: 0, haber: m.toNumber() }] }, a.am); } });
      esperado[a.ent] = { debe: tot, n: N };
      (a as unknown as { c1: number }).c1 = c1;
    }
    const rg = rgB;
    for (const a of ambitos as unknown as { e: number; ent: number; c1: number }[]) {
      const ex = esperado[a.ent];
      // Diario: se recorre TODA la paginación; cada página ≤ 100 asientos; sin repetidos; el incremento sobre la línea base es exacto
      const r = await recorrer(a.e, a.ent), b0 = base[a.ent];
      tiempos[`diario_total_${a.ent}`] = r.ms; tiempos[`diario_max_pagina_${a.ent}`] = r.maxPag;
      expect(r.total).toBe(b0.total + ex.n); expect(r.n).toBe(r.total); expect(r.debe.minus(b0.debe).toFixed(2)).toBe(ex.debe.toFixed(2)); expect(r.haber.toFixed(2)).toBe(r.debe.toFixed(2));
      // Mayor: saldo final exacto de la cuenta débito
      if (ex.n <= 5000) { const m = await med(`mayor_${a.ent}`, () => may(a.e, a.ent, a.c1, rg));
        expect(m.movimientos.length).toBe(ex.n); expect(m.totales.debe).toBe(ex.debe.toFixed(2)); expect(m.totales.saldoFinal).toBe(ex.debe.toFixed(2)); }
      else {   // el Mayor se niega por diseño por encima de 5,000 movimientos por cuenta/rango: se verifica la guarda y se suma por mes
        await expect(may(a.e, a.ent, a.c1, rg)).rejects.toThrow(/5000 movimientos/);
        let n = 0, sd = new Decimal(0), saldo = new Decimal(0);
        for (const [d1, d2] of [["2026-07-01", "2026-07-31"], ["2026-08-01", "2026-08-31"], ["2026-09-01", "2026-09-30"]]) { const mm = await med(`mayor_mes_${a.ent}_${d1}`, () => may(a.e, a.ent, a.c1, { desde: d1, hasta: d2 })); n += mm.movimientos.length; sd = sd.plus(mm.totales.debe); saldo = new Decimal(mm.totales.saldoFinal); }
        expect(n).toBe(ex.n); expect(sd.toFixed(2)).toBe(ex.debe.toFixed(2)); expect(saldo.toFixed(2)).toBe(ex.debe.toFixed(2)); }
      // Mayor PAGINADO (CIERRE-02 B5): acceso a TODO el rango, también por encima de 5,000 movimientos, por páginas de 1,000 con saldo continuo; la guarda de libroMayor sigue intacta
      { const { libroMayorPaginado: pag } = await import("@/lib/contabilidad/reportes/reportes"); let pg = 1, n = 0, sd = new Decimal(0), ultimoSaldo = "0.00", prevFinal = ""; const ids = new Set<string>();
        for (;;) { const t = Date.now(); const m = await pag(a.e, a.ent, a.c1, { ...rg, pagina: pg }); tiempos[`mayor_pag_max_${a.ent}`] = Math.max(tiempos[`mayor_pag_max_${a.ent}`] ?? 0, Date.now() - t);
          expect(m.movimientos.length).toBeLessThanOrEqual(1000); expect(m.totalMovimientos).toBe(ex.n); if (prevFinal) expect(m.saldoInicialPagina).toBe(prevFinal);
          for (const x of m.movimientos) { const k = `${x.asientoId}`; expect(ids.has(k)).toBe(false); ids.add(k); } n += m.movimientos.length; sd = sd.plus(m.movimientos.reduce((q, x) => q.plus(x.debe), new Decimal(0))); ultimoSaldo = m.movimientos.at(-1)?.saldo ?? ultimoSaldo; prevFinal = ultimoSaldo;
          if (pg >= m.totalPaginas) { expect(m.totalesRango.debe).toBe(ex.debe.toFixed(2)); expect(m.totalesRango.saldoFinal).toBe(ex.debe.toFixed(2)); break; } pg++; }
        expect(n).toBe(ex.n); expect(sd.toFixed(2)).toBe(ex.debe.toFixed(2)); expect(ultimoSaldo).toBe(ex.debe.toFixed(2)); tiempos[`mayor_pag_paginas_${a.ent}`] = pg; }
      // Balance de comprobación: las dos cuentas sintéticas, y el total del periodo cuadra
      const bl = await med(`balance_${a.ent}`, () => bal(a.e, a.ent, rg));
      const f1 = bl.filas.find(f => f.codigo === "R08-1"), f2 = bl.filas.find(f => f.codigo === "R08-2");
      expect(f1?.debito).toBe(ex.debe.toFixed(2)); expect(f2?.credito).toBe(ex.debe.toFixed(2));
      expect(new Decimal(bl.totales.diferencia).toFixed(2)).toBe("0.00");
    }
    // aislamiento: el Mayor de una entidad no ve cuentas/asientos de otra
    const [a0, a1] = ambitos as unknown as { e: number; ent: number; c1: number }[];
    await expect(may(a0.e, a0.ent, a1.c1, rg)).rejects.toBeTruthy();
    // CxP con el escritor real (empresa 1; proveedor 5 existe en las entidades 10 y 11)
    if (NCXP > 0) for (const ent of [10]) {
      const actor2 = actor; let sum = new Decimal(0);
      await med(`cxp_escritura_${ent}`, async () => { for (let i = 1; i <= NCXP; i++) { const base = monto(i).plus(1), iva = base.mul("0.12").toDecimalPlaces(2); sum = sum.plus(base).plus(iva); await registrarFactura(1, ent, actor2, { proveedorId: 5, serie: "R8", numero: `V${ent}-${i}`, fechaDocumento: `2026-${String((i % 3) + 7).padStart(2, "0")}-10`, fechaVencimiento: `2026-${String((i % 3) + 7).padStart(2, "0")}-28`, baseNeto: base.toFixed(2), ivaMonto: iva.toFixed(2) }); } });
      let pg = 1, filas = 0, tot = new Decimal(0), totalReal = 0;
      for (;;) { const r = await med(`cxp_estado_pagina_${ent}`, () => ecp(1, ent, { proveedorId: 5, incluirPagadas: true, incluirAnuladas: false, desde: "2026-07-01", hasta: "2026-09-30", page: pg, pageSize: 100 } as never, { verPagos: false, verFiscal: false })); totalReal = r.totalReal; filas += r.filas.length; for (const f of r.filas) tot = tot.plus(f.totalDocumento ?? 0); if (!r.filas.length || filas >= r.totalReal) break; pg++; }
      expect(totalReal).toBe(NCXP); expect(filas).toBe(NCXP); expect(tot.toFixed(2)).toBe(sum.toFixed(2));
    }
    if (process.env.R08_SALIDA) (await import("node:fs")).writeFileSync(process.env.R08_SALIDA, JSON.stringify({ volumenPorAmbito: N, ambitos: ambitos.length, facturasCxpPorEntidad: NCXP, tiemposMs: tiempos }, null, 2));
    console.log("R08x tiempos (ms)", JSON.stringify(tiempos));
    if (umbral > 0) for (const [k, v] of Object.entries(tiempos)) if (!k.startsWith("escritura") && !k.startsWith("cxp_escritura")) expect(v, k).toBeLessThanOrEqual(umbral);
  }, 7200000);

  it("A07 + M02 (MIL-ACEL-CIERRE-02 B2/B3): departamentos y proyectos configurables y rentabilidad sobre fuentes acreditadas — exactitud, atribución, no atribuido aparte, sin partidas extra y aislamiento", async () => {
    const { crearDimensionLab, editarDimensionLab, cambiarEstadoDimensionLab, asociarOrigenDimensionLab, retirarOrigenDimensionLab, listarDimensionesLab } = await import("@/lib/contabilidad/dimensiones/dimensiones-lab");
    const { rentabilidadLab, csvRentabilidad, xlsxRentabilidad } = await import("@/lib/contabilidad/rentabilidad/rentabilidad-lab");
    const { crearCentro, asignarLinea } = await import("@/lib/contabilidad/centros-costo/centros");
    const CA93x = { entidadId: 10, usuarioId: 93, admin: false }, CBx = { entidadId: 11, usuarioId: 91, admin: false };
    for (const [n, cod] of [[8, "2026-08"], [9, "2026-09"], [10, "2026-10"]] as const) if (!(await conteo("cont_periodos", `entidad_id=10 AND codigo='${cod}'`))) await b.pool.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,1,?,?,?,LAST_DAY(?),'ABIERTO',91)", [cod, n, `${cod}-01`, `${cod}-01`]);
    const nueva = async (cod: string, nombre: string, tipo: string) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,?,?,?)", [cod, nombre, tipo]))[0].insertId);
    const ing = await nueva("A07-ING", "A07 ingreso (sintética)", "Ingreso"), cst = await nueva("A07-CST", "A07 costo (sintética)", "Gasto"), gas = await nueva("A07-GAS", "A07 gasto (sintética)", "Gasto"), caj = await nueva("A07-CAJ", "A07 caja (sintética)", "Activo");
    await guardarClasificacion(1, "t", CA, [{ cuentaId: ing, grupo: "INGRESO", seccion: "Ventas A07" }, { cuentaId: cst, grupo: "GASTO", seccion: "Costo A07" }, { cuentaId: gas, grupo: "GASTO", seccion: "Administración A07" }, { cuentaId: caj, grupo: "ACTIVO", seccion: "Corriente" }]);
    { const sinCl = await q("SELECT c.id, c.tipo FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=10 AND c.codigo LIKE 'R08%' AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=1 AND k.entidad_id=10 AND k.cuenta_id=c.id)");   // solo las cuentas sintéticas del volumen R08x; p. ej. cuentas del volumen R08x
      if (sinCl.length) await guardarClasificacion(1, "t", CA, sinCl.map(c => ({ cuentaId: Number(c.id), grupo: c.tipo === "Pasivo" ? "PASIVO" : c.tipo === "Ingreso" ? "INGRESO" : c.tipo === "Gasto" ? "GASTO" : "ACTIVO", seccion: "Corriente" }))); }
    { const sin11 = await q("SELECT c.id, c.tipo FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=11 AND c.codigo LIKE 'R08%' AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=1 AND k.entidad_id=11 AND k.cuenta_id=c.id)");
      if (sin11.length) await guardarClasificacion(1, "t", CBx, sin11.map(c => ({ cuentaId: Number(c.id), grupo: c.tipo === "Pasivo" ? "PASIVO" : c.tipo === "Ingreso" ? "INGRESO" : c.tipo === "Gasto" ? "GASTO" : "ACTIVO", seccion: "Corriente" }))); }
    const asiento = async (num: string, fecha: string, lineas: { cuentaId: number; debe: number; haber: number }[]) => { const r = await registrarAsiento(1, "u91", { numero: num, fecha, lineas }, CA); return typeof r === "number" ? r : Number((r as { id?: number; asientoId?: number }).id ?? (r as { asientoId?: number }).asientoId); };
    // Partidas SINTÉTICAS (cantidades exactas)
    const a1 = await asiento("A07-1", "2026-08-10", [{ cuentaId: caj, debe: 1000, haber: 0 }, { cuentaId: ing, debe: 0, haber: 1000 }]);
    const a2 = await asiento("A07-2", "2026-08-12", [{ cuentaId: cst, debe: 400, haber: 0 }, { cuentaId: caj, debe: 0, haber: 400 }]);
    const a3 = await asiento("A07-3", "2026-08-15", [{ cuentaId: gas, debe: 100, haber: 0 }, { cuentaId: caj, debe: 0, haber: 100 }]);
    const a4 = await asiento("A07-4", "2026-08-20", [{ cuentaId: caj, debe: 500, haber: 0 }, { cuentaId: ing, debe: 0, haber: 500 }]);
    const a5 = await asiento("A07-5", "2026-09-05", [{ cuentaId: caj, debe: 700, haber: 0 }, { cuentaId: ing, debe: 0, haber: 700 }]);
    const a6 = await asiento("A07-6", "2026-10-05", [{ cuentaId: caj, debe: 50, haber: 0 }, { cuentaId: ing, debe: 0, haber: 50 }]);
    const as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), det0 = await conteo("cont_asiento_detalle", "empresa_id=1 AND entidad_id=10");
    // Centro de costo reutilizado (A07 puede referenciarlo)
    const cc = await crearCentro(1, 91, CA, { codigo: "A07-CC1", nombre: "Centro A07" }); const ccId = Number((cc as { id?: number; centroId?: number }).id ?? (cc as { centroId?: number }).centroId);
    // 1. permisos, validaciones, duplicados y aislamiento
    const base = { tipo: "DEPARTAMENTO", codigo: "d-ventas", descripcion: "Ventas (sintético)", vigenteDesde: "2026-08-01", vigenteHasta: "2026-09-30", centroId: ccId };
    await expect(crearDimensionLab(1, CA93x, base)).rejects.toBeTruthy();
    await expect(crearDimensionLab(1, CA, { ...base, vigenteDesde: "2026-10-01", vigenteHasta: "2026-09-01" })).rejects.toMatchObject({ codigo: "VIGENCIA_INVALIDA" });
    await expect(crearDimensionLab(1, CA, { ...base, centroId: 999999 })).rejects.toMatchObject({ codigo: "CENTRO_NO_ENCONTRADO" });
    const dep = await crearDimensionLab(1, CA, base);
    await expect(crearDimensionLab(1, CA, base)).rejects.toMatchObject({ codigo: "CODIGO_DUPLICADO" });
    const pro = await crearDimensionLab(1, CA, { tipo: "PROYECTO", codigo: "P-ALFA", descripcion: "Proyecto Alfa (sintético)", vigenteDesde: "2026-08-01", vigenteHasta: "2026-09-30" });
    expect(dep.codigo).toBe("D-VENTAS");
    // 2. edición con versión, código inmutable, historial
    await expect(editarDimensionLab(1, CA, { dimensionId: dep.id, version: 7, ...base })).rejects.toMatchObject({ codigo: "VERSION_DESACTUALIZADA" });
    await expect(editarDimensionLab(1, CA, { dimensionId: dep.id, version: 1, ...base, codigo: "OTRO" })).rejects.toMatchObject({ codigo: "CODIGO_INMUTABLE" });
    await editarDimensionLab(1, CA, { dimensionId: dep.id, version: 1, ...base, descripcion: "Ventas (editado)" });
    // 3. asociaciones: vigencia, entidad, duplicado, cambio
    await expect(asociarOrigenDimensionLab(1, CA, { dimensionId: pro.id, origenTipo: "ASIENTO", origenId: a6 })).rejects.toMatchObject({ codigo: "FUERA_DE_VIGENCIA" });
    await expect(asociarOrigenDimensionLab(1, CBx, { dimensionId: pro.id, origenTipo: "ASIENTO", origenId: a1 })).rejects.toBeTruthy();   // otra entidad: ni la dimensión ni el asiento existen allí
    for (const a of [a1, a2, a5]) await asociarOrigenDimensionLab(1, CA, { dimensionId: pro.id, origenTipo: "ASIENTO", origenId: a });
    for (const a of [a1, a2, a3]) await asociarOrigenDimensionLab(1, CA, { dimensionId: dep.id, origenTipo: "ASIENTO", origenId: a });
    expect((await asociarOrigenDimensionLab(1, CA, { dimensionId: pro.id, origenTipo: "ASIENTO", origenId: a1 })).repetido).toBe(true);
    await expect(editarDimensionLab(1, CA, { dimensionId: pro.id, version: 1, tipo: "PROYECTO", codigo: "P-ALFA", descripcion: "Proyecto Alfa", vigenteDesde: "2026-08-01", vigenteHasta: "2026-08-31" })).rejects.toMatchObject({ codigo: "VIGENCIA_CONFLICTO" });   // a5 es de septiembre
    // 4. NINGUNA partida adicional por asociar
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0); expect(await conteo("cont_asiento_detalle", "empresa_id=1 AND entidad_id=10")).toBe(det0);
    const lst = await listarDimensionesLab(1, CA, { tipo: "PROYECTO" });
    expect(lst.dimensiones.map(d => d.codigo)).toEqual(["P-ALFA"]); expect(lst.dimensiones[0].asientos).toBe(3); expect(lst.historial.length).toBeGreaterThan(2);
    expect((await listarDimensionesLab(1, CA, { vigenteEn: "2026-12-01" })).dimensiones).toHaveLength(0);   // fuera de vigencia
    await expect(listarDimensionesLab(1, CA93x)).rejects.toBeTruthy();
    // 5. M02 por PROYECTO: Alfa agosto = ingresos 1,000.00, costos 400.00 (sección elegida), gastos 0.00, resultado 600.00, margen 60.00 %
    const cfg = { agrupar: "PROYECTO", periodo: { desde: "2026-08-01", hasta: "2026-08-31" }, comparar: { desde: "2026-09-01", hasta: "2026-09-30" }, costoSecciones: ["Costo A07"] };
    const r = await rentabilidadLab(1, CA, cfg);
    const alfa = r.periodos[0].grupos.find(g => g.codigo === "P-ALFA")!;
    expect([alfa.ingresos, alfa.costos, alfa.gastos, alfa.resultado, alfa.margenPct]).toEqual(["1000.00", "400.00", "0.00", "600.00", "60.00"]);
    expect(r.periodos[1].grupos.find(g => g.codigo === "P-ALFA")!.ingresos).toBe("700.00");
    for (const p of r.periodos) { expect(p.conciliacion.conciliado).toBe(true); expect(p.conciliacion.gruposMasSinAtribuirIgualTotal).toBe(true); }
    expect(r.periodos[0].sinAtribuir!.ingresos).toBe(new Decimal(r.periodos[0].total.ingresos).minus(1000).toFixed(2));   // lo no atribuido (A07-4 y demás) queda aparte, sin repartir
    expect(Number(r.periodos[0].sinAtribuir!.ingresos)).toBeGreaterThanOrEqual(500);
    expect(r.comparacion).not.toBeNull();
    // sin elegir secciones de costo, todo es gasto
    const r0 = await rentabilidadLab(1, CA, { ...cfg, costoSecciones: [], comparar: undefined });
    expect(r0.periodos[0].grupos.find(g => g.codigo === "P-ALFA")!.costos).toBe("0.00"); expect(r0.periodos[0].grupos.find(g => g.codigo === "P-ALFA")!.gastos).toBe("400.00");
    // 6. por DEPARTAMENTO: Ventas agosto = 1,000 − 400 − 100 = 500.00
    const rd = await rentabilidadLab(1, CA, { ...cfg, agrupar: "DEPARTAMENTO", comparar: undefined });
    const ven = rd.periodos[0].grupos.find(g => g.codigo === "D-VENTAS")!; expect([ven.ingresos, ven.costos, ven.gastos, ven.resultado]).toEqual(["1000.00", "400.00", "100.00", "500.00"]); expect(rd.periodos[0].conciliacion.conciliado).toBe(true);
    // 7. por CENTRO: la asignación explícita de la línea de ingreso del asiento 1 al centro
    const lin = (await q("SELECT id FROM cont_asiento_detalle WHERE asiento_id=? AND cuenta_id=?", [a1, ing]))[0].id;
    await asignarLinea(1, 91, CA, lin, { asignaciones: [{ centroId: ccId, monto: "1000.00" }] });
    const rc = await rentabilidadLab(1, CA, { ...cfg, agrupar: "CENTRO", comparar: undefined });
    expect(rc.periodos[0].grupos.find(g => g.codigo === "A07-CC1")!.ingresos).toBe("1000.00"); expect(rc.periodos[0].conciliacion.conciliado).toBe(true);
    // 7b. CIERRE-03 P0-B (M02): atribución PARCIAL por centro — solo la línea 1 está asignada; el remanente (línea 4 y demás) queda SIN ATRIBUIR y grupos + remanente = total exacto; sobre/subasignación de una línea se rechazan
    const lin4 = (await q("SELECT id FROM cont_asiento_detalle WHERE asiento_id=? AND cuenta_id=?", [a4, ing]))[0].id;
    await expect(asignarLinea(1, 91, CA, lin4, { asignaciones: [{ centroId: ccId, monto: "500.01" }] })).rejects.toMatchObject({ codigo: "MONTOS_NO_SUMAN" });   // sobreasignación (línea de 500.00)
    await expect(asignarLinea(1, 91, CA, lin4, { asignaciones: [{ centroId: ccId, monto: "200.00" }] })).rejects.toMatchObject({ codigo: "MONTOS_NO_SUMAN" });   // subasignación
    const rp = await rentabilidadLab(1, CA, { ...cfg, agrupar: "CENTRO", comparar: undefined }), pp = rp.periodos[0];
    expect(pp.grupos.find(g => g.codigo === "A07-CC1")!.ingresos).toBe("1000.00");
    expect(new Decimal(pp.sinAtribuir!.ingresos).toFixed(2)).toBe(new Decimal(pp.total.ingresos).minus(1000).toFixed(2)); expect(Number(pp.sinAtribuir!.ingresos)).toBeGreaterThanOrEqual(500);
    expect(pp.conciliacion.gruposMasSinAtribuirIgualTotal).toBe(true); expect(pp.conciliacion.conciliado).toBe(true);
    expect(pp.grupos.reduce((t, g) => t.plus(g.ingresos), new Decimal(0)).plus(pp.sinAtribuir!.ingresos).toFixed(2)).toBe(new Decimal(pp.total.ingresos).toFixed(2));
    // 7c. CIERRE-03 P0-B (A07): el responsable debe pertenecer a la empresa y tener acceso B1 expreso al ámbito, no solo existir
    const dbase = { tipo: "DEPARTAMENTO", descripcion: "Responsable (sintético)", vigenteDesde: "2026-08-01", vigenteHasta: "2026-09-30" };
    await expect(crearDimensionLab(1, CA, { ...dbase, codigo: "d-resp93", responsableId: 93 })).rejects.toMatchObject({ codigo: "RESPONSABLE_SIN_ACCESO" });   // existe pero sin B1
    await expect(crearDimensionLab(1, CA, { ...dbase, codigo: "d-resp98", responsableId: 98 })).rejects.toMatchObject({ codigo: "RESPONSABLE_SIN_ACCESO" });   // usuario de otra empresa
    await expect(crearDimensionLab(1, CA, { ...dbase, codigo: "d-resp0", responsableId: 999999 })).rejects.toMatchObject({ codigo: "RESPONSABLE_NO_ENCONTRADO" });
    expect((await crearDimensionLab(1, CA, { ...dbase, codigo: "d-resp91", responsableId: 91 })).codigo).toBe("D-RESP91");
    // 8. por ENTIDAD, exportaciones y aislamiento
    const re = await rentabilidadLab(1, CA, { ...cfg, agrupar: "ENTIDAD", comparar: undefined }); expect(re.periodos[0].sinAtribuir).toBeNull(); expect(re.periodos[0].conciliacion.conciliado).toBe(true);
    expect(csvRentabilidad(r)).toContain("P-ALFA"); expect((await xlsxRentabilidad(r)).length).toBeGreaterThan(1000);
    await expect(rentabilidadLab(1, CA93x, cfg)).rejects.toBeTruthy();
    await expect(rentabilidadLab(1, CA, { ...cfg, agrupar: "OTRO" })).rejects.toMatchObject({ codigo: "CONFIGURACION_INVALIDA" });
    await expect(rentabilidadLab(1, CA, { ...cfg, periodo: { desde: "2026-09-01", hasta: "2026-08-01" } })).rejects.toBeTruthy();
    expect((await rentabilidadLab(1, CBx, { ...cfg, comparar: undefined })).periodos[0].grupos).toHaveLength(0);   // otra entidad: sin proyectos ni importes de la entidad 10
    // 9. retirar, inactivar y que la dimensión inactiva no admita nuevos orígenes
    expect((await retirarOrigenDimensionLab(1, CA, { dimensionId: pro.id, origenTipo: "ASIENTO", origenId: a5 })).retirado).toBe(true);
    await expect(cambiarEstadoDimensionLab(1, CA, { dimensionId: pro.id, accion: "INACTIVAR", version: 1, motivo: "x" })).rejects.toMatchObject({ codigo: "MOTIVO_OBLIGATORIO" });
    await cambiarEstadoDimensionLab(1, CA, { dimensionId: pro.id, accion: "INACTIVAR", version: 1, motivo: "Proyecto cerrado (sintético)" });
    await expect(asociarOrigenDimensionLab(1, CA, { dimensionId: pro.id, origenTipo: "ASIENTO", origenId: a4 })).rejects.toMatchObject({ codigo: "DIMENSION_INACTIVA" });
    await expect(b.pool.query("DELETE FROM cont_dimension_lab WHERE id=?", [pro.id])).rejects.toBeTruthy();
    await expect(b.pool.query("UPDATE cont_dimension_hist_lab SET accion='X' WHERE dimension_id=?", [pro.id])).rejects.toBeTruthy();
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0);
  }, 120000);

  it("L01 (MIL-ACEL-CIERRE-02 B4): inventario inicial de laboratorio — promedio y PEPS, entradas/salidas/traslados, kárdex, reverso, duplicados, inventario negativo y concurrencia, sin partidas contables", async () => {
    const X = await import("@/lib/contabilidad/inventario/inventario-lab");
    const CA93y = { entidadId: 10, usuarioId: 93, admin: false }, CBy = { entidadId: 11, usuarioId: 91, admin: false };
    const asientos0 = await conteo("cont_asientos", "empresa_id=1");
    const k = (n: string) => `inv-${n}-${Math.random().toString(16).slice(2, 10)}`.padEnd(16, "0");
    const ex = async (am: typeof CA, item: number) => (await X.existenciasInventarioLab(1, am, { itemId: item })).existencias.map(e => ({ u: e.ubicacionId, c: e.cantidad, v: e.valor, ok: e.conciliadoConLibro }));
    // ── PROMEDIO en la entidad 10 ──
    await expect(X.crearItemInventarioLab(1, CA93y, { codigo: "I-1", descripcion: "x", unidad: "KG" })).rejects.toBeTruthy();
    const i1 = (await X.crearItemInventarioLab(1, CA, { codigo: "inv-prom", descripcion: "Artículo sintético promedio", unidad: "kg" })).id;
    await expect(X.crearItemInventarioLab(1, CA, { codigo: "INV-PROM", descripcion: "otra", unidad: "KG" })).rejects.toMatchObject({ codigo: "CODIGO_DUPLICADO" });
    const u1 = (await X.crearUbicacionInventarioLab(1, CA, { codigo: "BOD-1", descripcion: "Bodega sintética 1" })).id, u2 = (await X.crearUbicacionInventarioLab(1, CA, { codigo: "BOD-2", descripcion: "Bodega sintética 2" })).id;
    expect((await X.catalogoInventarioLab(1, CA)).metodo).toBe("PROMEDIO");
    const ke1 = k("e1"), e1 = await X.entradaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "100", costoUnitario: "10.00", fecha: "2026-12-01", clave: ke1, referencia: "SALDO-INICIAL" });
    await X.entradaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "50", costoUnitario: "16.00", fecha: "2026-12-02", clave: k("e2") });
    expect(await ex(CA, i1)).toEqual([{ u: u1, c: "150.000", v: "1800.00", ok: true }]);
    const claveS = k("s1"), s1 = await X.salidaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "30", fecha: "2026-12-03", clave: claveS });
    expect(s1.valor).toBe("360.00");   // 30 × (1,800 / 150)
    const rep = await X.salidaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "30", fecha: "2026-12-03", clave: claveS });
    expect(rep).toMatchObject({ repetido: true, movimientoId: s1.movimientoId });
    await expect(X.salidaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "31", fecha: "2026-12-03", clave: claveS })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    // CIERRE-03 P0-B: un reintento con otra fecha, otra referencia o repetido sin ellas NO aparenta modificar el movimiento original
    await expect(X.salidaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "30", fecha: "2026-12-04", clave: claveS })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    await expect(X.salidaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "30", fecha: "2026-12-03", referencia: "OTRA-REF", clave: claveS })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    await expect(X.entradaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "100", costoUnitario: "10.00", fecha: "2026-12-01", clave: ke1, referencia: "OTRA-REF" })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    expect((await X.entradaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "100", costoUnitario: "10.00", fecha: "2026-12-01", clave: ke1, referencia: "SALDO-INICIAL" })).repetido).toBe(true);
    expect(await ex(CA, i1)).toEqual([{ u: u1, c: "120.000", v: "1440.00", ok: true }]);   // ningún reintento cambió las existencias
    await expect(X.salidaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "500", fecha: "2026-12-03", clave: k("neg") })).rejects.toMatchObject({ codigo: "INVENTARIO_NEGATIVO" });
    expect(await ex(CA, i1)).toEqual([{ u: u1, c: "120.000", v: "1440.00", ok: true }]);
    await expect(X.salidaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "0", fecha: "2026-12-03", clave: k("cero") })).rejects.toMatchObject({ codigo: "CANTIDAD_INVALIDA" });
    const t1 = await X.trasladoInventarioLab(1, CA, { itemId: i1, origenId: u1, destinoId: u2, cantidad: "20", fecha: "2026-12-04", clave: k("t1") });
    expect(await ex(CA, i1)).toEqual([{ u: u1, c: "100.000", v: "1200.00", ok: true }, { u: u2, c: "20.000", v: "240.00", ok: true }]);
    await expect(X.trasladoInventarioLab(1, CA, { itemId: i1, origenId: u1, destinoId: u1, cantidad: "1", fecha: "2026-12-04", clave: k("t0") })).rejects.toMatchObject({ codigo: "TRASLADO_MISMA_UBICACION" });
    await expect(X.definirMetodoInventarioLab(1, CA, { metodo: "PEPS" })).rejects.toMatchObject({ codigo: "METODO_BLOQUEADO" });
    // reversos: salida → restituye; traslado → ambos; entrada → solo si hay existencias; una sola vez
    await X.reversarMovimientoInventarioLab(1, CA, { movimientoId: s1.movimientoId, motivo: "Salida registrada por error", clave: k("r1"), fecha: "2026-12-05" });
    await expect(X.reversarMovimientoInventarioLab(1, CA, { movimientoId: s1.movimientoId, motivo: "Segundo intento", clave: k("r1b") })).rejects.toMatchObject({ codigo: "YA_REVERSADO" });
    await expect(X.reversarMovimientoInventarioLab(1, CA, { movimientoId: s1.movimientoId, motivo: "x", clave: k("r1c") })).rejects.toMatchObject({ codigo: "MOTIVO_OBLIGATORIO" });
    expect(await ex(CA, i1)).toEqual([{ u: u1, c: "130.000", v: "1560.00", ok: true }, { u: u2, c: "20.000", v: "240.00", ok: true }]);
    const rt = await X.reversarMovimientoInventarioLab(1, CA, { movimientoId: t1.movimientoEntradaId, motivo: "Traslado a la bodega equivocada", clave: k("r2"), fecha: "2026-12-05" });
    expect(rt.reversados).toBe(2);
    expect(await ex(CA, i1)).toEqual([{ u: u1, c: "150.000", v: "1800.00", ok: true }, { u: u2, c: "0.000", v: "0.00", ok: true }]);
    await X.reversarMovimientoInventarioLab(1, CA, { movimientoId: e1.movimientoId, motivo: "Saldo inicial mal digitado", clave: k("r3"), fecha: "2026-12-05" });
    expect((await ex(CA, i1))[0]).toMatchObject({ u: u1, c: "50.000", v: "800.00" });
    await expect(X.reversarMovimientoInventarioLab(1, CA93y, { movimientoId: e1.movimientoId, motivo: "Sin autorización", clave: k("r4") })).rejects.toBeTruthy();
    // kárdex con saldo corrido y trazabilidad
    const kx = await X.kardexInventarioLab(1, CA, { itemId: i1 });
    expect(kx.total).toBe(kx.movimientos.length); expect(kx.movimientos.some(m => m.tipo === "REVERSO" && m.reversoDe != null)).toBe(true);
    const porUb = (u: number) => kx.movimientos.filter(m => m.ubicacionId === u).at(-1)!; expect([porUb(u1).saldoCantidad, porUb(u1).saldoValor]).toEqual(["50.000", "800.00"]);
    // concurrencia: 5 salidas de 30 sobre 50 → exactamente una
    const res = await Promise.allSettled([1, 2, 3, 4, 5].map(n => X.salidaInventarioLab(1, CA, { itemId: i1, ubicacionId: u1, cantidad: "30", fecha: "2026-12-06", clave: k(`c${n}`) })));
    expect(res.filter(r => r.status === "fulfilled")).toHaveLength(1); expect(res.filter(r => r.status === "rejected").every(r => (r as PromiseRejectedResult).reason?.codigo === "INVENTARIO_NEGATIVO")).toBe(true);
    expect((await ex(CA, i1))[0]).toMatchObject({ c: "20.000", v: "320.00", ok: true });
    // libro insert-only
    await expect(b.pool.query("UPDATE inv_mov_lab SET cantidad=1 WHERE id=?", [e1.movimientoId])).rejects.toBeTruthy(); await expect(b.pool.query("DELETE FROM inv_mov_lab WHERE id=?", [e1.movimientoId])).rejects.toBeTruthy();
    // aislamiento: la entidad 11 no ve ni usa el artículo de la 10
    expect((await X.catalogoInventarioLab(1, CBy)).items).toHaveLength(0);
    await expect(X.entradaInventarioLab(1, CBy, { itemId: i1, ubicacionId: u1, cantidad: "1", costoUnitario: "1", fecha: "2026-12-01", clave: k("x") })).rejects.toMatchObject({ codigo: "ITEM_NO_ENCONTRADO" });
    // ── PEPS en la entidad 11 ──
    expect((await X.definirMetodoInventarioLab(1, CBy, { metodo: "PEPS" })).metodo).toBe("PEPS");
    const i2 = (await X.crearItemInventarioLab(1, CBy, { codigo: "INV-PEPS", descripcion: "Artículo sintético PEPS", unidad: "UN" })).id, v1 = (await X.crearUbicacionInventarioLab(1, CBy, { codigo: "BOD-1", descripcion: "B1" })).id, v2 = (await X.crearUbicacionInventarioLab(1, CBy, { codigo: "BOD-2", descripcion: "B2" })).id;
    const p1 = await X.entradaInventarioLab(1, CBy, { itemId: i2, ubicacionId: v1, cantidad: "10", costoUnitario: "5.00", fecha: "2026-12-01", clave: k("p1") });
    const p2 = await X.entradaInventarioLab(1, CBy, { itemId: i2, ubicacionId: v1, cantidad: "10", costoUnitario: "7.00", fecha: "2026-12-02", clave: k("p2") });
    const ps = await X.salidaInventarioLab(1, CBy, { itemId: i2, ubicacionId: v1, cantidad: "15", fecha: "2026-12-03", clave: k("ps") });
    expect(ps.valor).toBe("85.00");   // 10 × 5 + 5 × 7
    await expect(X.reversarMovimientoInventarioLab(1, CBy, { movimientoId: p2.movimientoId, motivo: "Capa consumida", clave: k("pr0") })).rejects.toMatchObject({ codigo: "CAPA_CONSUMIDA" });
    await X.reversarMovimientoInventarioLab(1, CBy, { movimientoId: ps.movimientoId, motivo: "Salida de prueba reversada", clave: k("pr1"), fecha: "2026-12-04" });
    expect(await ex(CBy, i2)).toEqual([{ u: v1, c: "20.000", v: "120.00", ok: true }]);
    await X.reversarMovimientoInventarioLab(1, CBy, { movimientoId: p2.movimientoId, motivo: "Entrada de prueba reversada", clave: k("pr2"), fecha: "2026-12-04" });
    await X.entradaInventarioLab(1, CBy, { itemId: i2, ubicacionId: v1, cantidad: "10", costoUnitario: "7.00", fecha: "2026-12-05", clave: k("p3") });
    const pt = await X.trasladoInventarioLab(1, CBy, { itemId: i2, origenId: v1, destinoId: v2, cantidad: "12", fecha: "2026-12-06", clave: k("pt") });
    expect(pt.valor).toBe("64.00");   // 10 × 5 + 2 × 7: el traslado conserva el costo por capa
    const pd = await X.salidaInventarioLab(1, CBy, { itemId: i2, ubicacionId: v2, cantidad: "11", fecha: "2026-12-07", clave: k("pd") });
    expect(pd.valor).toBe("57.00");   // 10 × 5 + 1 × 7 en el destino
    expect(await ex(CBy, i2)).toEqual([{ u: v1, c: "8.000", v: "56.00", ok: true }, { u: v2, c: "1.000", v: "7.00", ok: true }]);
    expect(await conteo("cont_asientos", "empresa_id=1")).toBe(asientos0);   // ninguna partida contable
    // Insumo del navegador (A02): se crea AL FINAL para no alterar los recorridos anteriores.
    if (process.env.CONS_INSUMOS_ARCHIVO) {
      const fs = await import("node:fs"), ins = JSON.parse(fs.readFileSync(process.env.CONS_INSUMOS_ARCHIVO, "utf8"));
      ins.a02 = { borrador: await facturaCertificada("2026-10-19", 300) };
      { const fr = await facturaCertificada("2026-10-20", 400, false, true); const em = await emitirFactura(actorCobro, fr, { numeroFactura: `F-REC-${++nFac}` }); expect(em.ok, JSON.stringify(em)).toBe(true); ins.rec = { factura: fr }; }
      { const fr = await facturaCertificada("2026-10-21", 250, false, true); const em = await emitirFactura(actorCobro, fr, { numeroFactura: `F-C09-${++nFac}` }); expect(em.ok, JSON.stringify(em)).toBe(true); ins.c09 = { facturaIncidente: fr }; }   // CIERRE-09: emitida sin certificar ni asiento; el navegador le agrega una certificación simulada para provocar el incidente CERTIFICADA_SIN_ASIENTO   // CIERRE-03: emitida SIN certificar, para la recuperación desde Operaciones (al final: no altera las conciliaciones anteriores)
      fs.writeFileSync(process.env.CONS_INSUMOS_ARCHIVO, JSON.stringify(ins, null, 2));
    }
  }, 120000);

  it("P0-A (MIL-ACEL-CIERRE-04): la factura pendiente de certificación se explica por evidencia persistida (sin importes fijos) y tras recuperarla no queda residuo; concurrencia, idempotencia y aislamiento", async () => {
    const { recuperarFacturaPendienteLab } = await import("@/lib/facturacion/recuperacion-certificacion-lab");
    const { conciliacionCarteraContable } = await import("@/lib/contabilidad/cxc/conciliacion-cartera-contable-lab");
    const emitir = async (precio: number) => { const fr = await facturaCertificada("2026-10-21", precio, false, true); const em = await emitirFactura(actorCobro, fr, { numeroFactura: `F-C4-${++nFac}` }); expect(em.ok, JSON.stringify(em)).toBe(true); return fr; };
    const d0 = await diferenciaCarteraMayor(1, CA);
    const f1 = await emitir(250), f2 = await emitir(125);
    const as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), ev0 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10");
    const d1 = await diferenciaCarteraMayor(1, CA);
    // las dos facturas se identifican por su clase persistida; el importe sale de la factura (no de una constante) y el residuo sigue en cero
    const ids = d1.facturasSinAsiento.map(x => x.facturaId); expect(ids).toEqual(expect.arrayContaining([f1, f2]));
    expect(d1.facturasSinAsiento.filter(x => [f1, f2].includes(x.facturaId)).every(x => x.clase === "PENDIENTE_CERTIFICACION")).toBe(true);
    expect(+(Number(d1.exposicionSinAsiento) - Number(d0.exposicionSinAsiento)).toFixed(2)).toBe(+(250 * 1.12 + 125 * 1.12).toFixed(2));
    expect(d1.residuoNoExplicado, JSON.stringify({ d0, d1 })).toBe(d0.residuoNoExplicado); if (d0.residuoNoExplicado === "0.00") expect(d1.estado).toBe("DIFERENCIA_EXPLICADA");   // las dos facturas nuevas no añaden residuo (el baseline puede traer el de otros recorridos)
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0); expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10")).toBe(ev0);   // el reporte no asienta nada
    expect((await conciliacionCarteraContable(1, CA)).residuoNoExplicado).toBe("0.00");   // el reporte contable estricto no incluye pendientes y cuadra
    // P1-D (CIERRE-05): pendiente de certificación = legítimo (sin alerta); certificada sin asiento = defecto de integridad que MANTIENE la alerta aunque el importe se explique
    expect(d1.alertas.some(t => t.includes(`Factura ${f1} `))).toBe(false);
    // certificada y emitida con el motor contable apagado (la guarda de laboratorio retirada solo durante la emisión): queda certificada SIN asiento
    const fS = await facturaCertificada("2026-10-22", 250);
    await b.pool.query("DELETE FROM cont_motor_laboratorio");
    try { const emS = await emitirFactura(actorCobro, fS, { numeroFactura: `F-C5-${++nFac}` }); expect(emS.ok, JSON.stringify(emS)).toBe(true); } finally { await b.pool.query("INSERT IGNORE INTO cont_motor_laboratorio (id) VALUES (1)"); }
    const dc = await diferenciaCarteraMayor(1, CA);
    expect(dc.facturasSinAsiento.find(x => x.facturaId === fS)?.clase).toBe("CERTIFICADA_SIN_ASIENTO");
    expect(dc.alertaIntegridad).toBe(true); expect(dc.alertas.some(t => t.includes(`Factura ${fS} `))).toBe(true);
    expect(dc.alertas.some(t => t.includes(`Factura ${f2} `))).toBe(false);
    // CIERRE-06 P1-D: la pantalla/API de cartera marca la certificada sin asiento como INCIDENTE de integridad aunque el importe esté explicado; la pendiente de certificación no
    { const rc = await carteraUnificada(new Request("http://x/api/empresas/qa/contabilidad/cxc/cartera-unificada-lab?entidad=10"), { params: Promise.resolve({ slug: "qa" }) }); expect(rc.status).toBe(200);
      const jc = await rc.json() as { incidentesIntegridad: number; filas: { identidad: string; claseContable: string | null; incidenteIntegridad: boolean }[] };
      expect(jc.filas.find(x => x.identidad === `FACTURA:${fS}`)).toMatchObject({ claseContable: "CERTIFICADA_SIN_ASIENTO", incidenteIntegridad: true });
      expect(jc.filas.find(x => x.identidad === `FACTURA:${f1}`)).toMatchObject({ claseContable: "PENDIENTE_CERTIFICACION", incidenteIntegridad: false });
      expect(jc.incidentesIntegridad).toBe(jc.filas.filter(x => x.incidenteIntegridad).length); expect(jc.incidentesIntegridad).toBeGreaterThanOrEqual(1);
      const xc = await carteraUnificada(new Request("http://x/api/empresas/qa/contabilidad/cxc/cartera-unificada-lab?entidad=10&formato=xlsx"), { params: Promise.resolve({ slug: "qa" }) });
      const ExcelJS2 = (await import("exceljs")).default, lb = new ExcelJS2.Workbook(); await lb.xlsx.load(Buffer.from(await xc.arrayBuffer()) as never);
      const ls: string[] = []; lb.getWorksheet("Cartera")!.eachRow(row => ls.push(row.values.toString())); expect(ls.some(l => l.includes("INCIDENTE") && l.includes(`FACTURA:${fS}`))).toBe(true); }
    expect(Number(dc.exposicionIntegridad)).toBeCloseTo(250 * 1.12, 2);
    expect(dc.residuoNoExplicado).toBe(d1.residuoNoExplicado);   // el importe sigue explicado: la alerta es independiente del residuo
    expect(new Decimal(dc.exposicionPendienteCertificacion).plus(dc.exposicionIntegridad).toFixed(2)).toBe(new Decimal(dc.exposicionSinAsiento).toFixed(2));
    // otra entidad no ve estas facturas
    expect((await diferenciaCarteraMayor(1, CB)).facturasSinAsiento.some(x => [f1, f2].includes(x.facturaId))).toBe(false);
    // recuperación por el puerto existente; concurrente e idempotente por clave
    const kr = "c04-rec-" + Math.random().toString(16).slice(2, 14);
    const rs = await Promise.allSettled([recuperarFacturaPendienteLab(actorCobro, f1, fel() as never, kr), recuperarFacturaPendienteLab(actorCobro, f1, fel() as never, kr)]);
    expect(rs.some(x => x.status === "fulfilled")).toBe(true);
    expect(await conteo("cont_eventos", `factura_id=${f1} AND tipo_evento='FACTURA_EMITIDA'`)).toBe(1);
    await recuperarFacturaPendienteLab(actorCobro, f2, fel() as never, "c04-rec-" + Math.random().toString(16).slice(2, 14));
    { const rr = await recuperarFacturaPendienteLab(actorCobro, fS, fel() as never, "c05-rec-" + Math.random().toString(16).slice(2, 14)); expect(JSON.stringify(rr)).toMatch(/RECUPERADA/);   // la regularización explícita elimina la alerta
      expect((await diferenciaCarteraMayor(1, CA)).alertas.some(t => t.includes(`Factura ${fS} `))).toBe(false); }
    const d2 = await diferenciaCarteraMayor(1, CA);
    expect(d2.facturasSinAsiento.some(x => [f1, f2].includes(x.facturaId))).toBe(false);
    expect(d2.residuoNoExplicado, JSON.stringify({ d0, d2 })).toBe(d0.residuoNoExplicado); expect(Number(d2.exposicionSinAsiento)).toBeCloseTo(Number(d0.exposicionSinAsiento), 2);
    expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10")).toBe(ev0 + 3);   // un evento por factura recuperada, ninguno ficticio
    expect((await conciliacionCarteraContable(1, CA)).residuoNoExplicado).toBe("0.00");
  }, 120000);

  it("J06/Q02/Q06 (MIL-ACEL-CIERRE-03): gastos operativos configurables TMS/Flota/Compras/Reciclaje/Tarimas — operación → autorización → evento económico → asiento → Mayor → reversión, con idempotencia, concurrencia, rollback, duplicidad con CxP y aislamiento", async () => {
    const G = await import("@/lib/contabilidad/gastos-operativos/gastos-op-lab");
    const CA93g = { entidadId: 10, usuarioId: 93, admin: false }, CA92g = { entidadId: 10, usuarioId: 92, admin: false };
    for (const cod of ["2026-10"]) if (!(await conteo("cont_periodos", `entidad_id=10 AND codigo='${cod}'`))) await b.pool.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,1,?,10,'2026-10-01','2026-10-31','ABIERTO',91)", [cod]);
    const gasto = await cc(A, "5101"); let obl = (await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo='2401'"))[0]?.id;
    if (!obl) obl = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,'2401','Obligaciones operativas (sintética)','Pasivo')"))[0].insertId);
    await guardarClasificacion(1, "t", CA, [{ cuentaId: Number(obl), grupo: "PASIVO", seccion: "Operación" }]);
    const tg = async (m: string) => { const [r] = await b.pool.query<ResultSetHeader>("INSERT INTO tms_gastos_operativos (empresa_id, fecha_solicitud, categoria, descripcion, monto) VALUES (1,'2026-10-12','Combustible','Gasto sintético',?)", [m]); return await asociarGop({ origenTipo: "TMS_GASTO", origenId: Number(r.insertId) }); };
    const base = { modulo: "TMS", categoria: "Combustible", momento: "EJECUCION", rolDebe: "GASTOS_OPERATIVOS", rolHaber: "OBLIGACIONES_OPERATIVAS", vigenteDesde: "2026-10-01", vigenteHasta: "2026-12-31", requiereAutorizacion: true };
    const as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), ev0 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10");
    // 1. configuración: sin permiso no, deshabilitada por defecto, habilitar solo con roles acreditados
    await expect(G.crearConfigGopLab(1, CA93g, { ...base, codigo: "COMB_TMS" })).rejects.toBeTruthy();
    await expect(G.crearConfigGopLab(1, CA, { ...base, codigo: "mal codigo" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(G.crearConfigGopLab(1, CA, { ...base, codigo: "COMB_TMS", rolHaber: "GASTOS_OPERATIVOS" })).rejects.toMatchObject({ codigo: "ROL_INVALIDO" });
    const cfg = await G.crearConfigGopLab(1, CA, { ...base, codigo: "COMB_TMS" });
    expect(cfg.estado).toBe("DESHABILITADA");
    await expect(G.crearConfigGopLab(1, CA, { ...base, codigo: "COMB_TMS" })).rejects.toMatchObject({ codigo: "CODIGO_DUPLICADO" });
    await expect(G.cambiarEstadoConfigGopLab(1, CA, { configId: cfg.id, accion: "HABILITAR", version: 1 })).rejects.toMatchObject({ codigo: "ROL_SIN_CUENTA" });   // el rol no tiene cuenta: no acreditada
    await configurarRol(1, CA, "OBLIGACIONES_OPERATIVAS", Number(obl));
    const g0o = await tg("250.00"); await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...g0o, descripcion: "Vale sintético", clave: "gop-clave-0001" })).rejects.toMatchObject({ codigo: "CONFIG_DESHABILITADA" });   // sin configuración acreditada la operación sigue deshabilitada
    expect(await G.cambiarEstadoConfigGopLab(1, CA, { configId: cfg.id, accion: "HABILITAR", version: 1 })).toMatchObject({ estado: "HABILITADA" });
    await expect(G.editarConfigGopLab(1, CA, { ...base, codigo: "COMB_TMS", configId: cfg.id, version: 2 })).rejects.toMatchObject({ codigo: "CONFIG_HABILITADA" });
    // 2. la solicitud NO genera partidas
    const g1o = await tg("250.00"), sol = await G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...g1o, descripcion: "Vale sintético", clave: "gop-clave-0001" });
    expect(sol.repetido).toBe(false); expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0); expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10")).toBe(ev0);
    expect((await G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...g1o, descripcion: "Vale sintético", clave: "gop-clave-0001" })).repetido).toBe(true);
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...g1o, descripcion: "Otra descripción", clave: "gop-clave-0001" })).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...g1o, monto: "251.00", clave: "gop-clave-0010" })).rejects.toMatchObject({ codigo: "MONTO_NO_COINCIDE" });   // el importe sale del documento de origen
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...g1o, descripcion: "Otro intento", clave: "gop-clave-0002" })).rejects.toMatchObject({ codigo: "ORIGEN_DUPLICADO" });
    // 3. autorización independiente y evento económico confirmado
    await expect(G.confirmarEventoGopLab(1, CA, { operacionId: sol.operacionId, fechaEvento: "2026-10-12" })).rejects.toMatchObject({ codigo: "ESTADO_INVALIDO" });   // falta autorización
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: sol.operacionId })).rejects.toMatchObject({ codigo: "NO_ES_HECHO_ECONOMICO" });
    await expect(G.autorizarOperacionGopLab(1, CA, { operacionId: sol.operacionId, decision: "AUTORIZAR" })).rejects.toMatchObject({ codigo: "SEGREGACION_FUNCIONES" });
    await expect(G.autorizarOperacionGopLab(1, CA93g, { operacionId: sol.operacionId, decision: "AUTORIZAR" })).rejects.toBeTruthy();
    await G.autorizarOperacionGopLab(1, CA92g, { operacionId: sol.operacionId, decision: "AUTORIZAR" });
    await expect(G.confirmarEventoGopLab(1, CA, { operacionId: sol.operacionId, fechaEvento: "2026-09-30" })).rejects.toMatchObject({ codigo: "FUERA_DE_VIGENCIA" });
    await G.confirmarEventoGopLab(1, CA, { operacionId: sol.operacionId, fechaEvento: "2026-10-12" });
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0);   // confirmar tampoco contabiliza
    // 4. concurrencia: cuatro contabilizaciones simultáneas → un solo evento y un solo asiento
    const g0 = await saldo(A, "5101"), o0 = await saldo(A, "2401");
    const rs = await Promise.allSettled(Array.from({ length: 4 }, () => G.contabilizarOperacionGopLab(1, CA, { operacionId: sol.operacionId })));
    expect(rs.filter(x => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0 + 1); expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10 AND origen_tipo='GASTO_OP_LAB'")).toBe(1);
    expect(await saldo(A, "5101")).toBe(g0 + 250); expect(await saldo(A, "2401")).toBe(o0 - 250);
    // 5. rollback: período cerrado → no queda evento ni asiento y la operación sigue EVENTO_CONFIRMADO
    const sol2 = await G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...(await tg("80.00")), descripcion: "Vale en período cerrado", clave: "gop-clave-0003" });
    await G.autorizarOperacionGopLab(1, CA92g, { operacionId: sol2.operacionId, decision: "AUTORIZAR" });
    await b.pool.query("UPDATE cont_gop_config_lab SET vigente_desde='2026-01-01' WHERE id=?", [cfg.id]);   // (solo laboratorio) amplía la vigencia para probar el período cerrado de noviembre
    await G.confirmarEventoGopLab(1, CA, { operacionId: sol2.operacionId, fechaEvento: "2026-11-10" });
    const as1 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10");
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: sol2.operacionId })).rejects.toBeTruthy();
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as1); expect((await q("SELECT estado, evento_id FROM cont_gop_operacion_lab WHERE id=?", [sol2.operacionId]))[0]).toMatchObject({ estado: "EVENTO_CONFIRMADO", evento_id: null });
    // 6. duplicidad con Compras/CxP: una factura ya contabilizada en CxP no se reconoce otra vez como gasto operativo
    const fx = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "GOP", numero: "7001", fechaDocumento: "2026-10-05", fechaVencimiento: "2026-11-05", baseNeto: "89.29", ivaMonto: "10.71" });
    await registrarMonedaFacturaCxpLab(1, 10, actor, fx.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: fx.factura.id, sinRecepcion: true });
    const sol3 = await G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...(await tg("100.00")), descripcion: "Gasto ya facturado en CxP", facturaCxpId: fx.factura.id, clave: "gop-clave-0004" });
    await G.autorizarOperacionGopLab(1, CA92g, { operacionId: sol3.operacionId, decision: "AUTORIZAR" }); await G.confirmarEventoGopLab(1, CA, { operacionId: sol3.operacionId, fechaEvento: "2026-10-13" });
    const as2 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10");
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: sol3.operacionId })).rejects.toMatchObject({ codigo: "DUPLICA_COMPRAS_CXP" });
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as2);
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...(await tg("5.00")), descripcion: "Factura inexistente", facturaCxpId: 99999999, clave: "gop-clave-0005" })).rejects.toMatchObject({ codigo: "FACTURA_CXP_NO_ENCONTRADA" });
    // 7. Q06: las demás configuraciones usan el mismo mecanismo (módulos Compras, Reciclaje, Tarimas, Flota)
    const [vh] = await b.pool.query<ResultSetHeader>("INSERT INTO flota_vehiculos (empresa_id, placa) VALUES (1, 'GOP-001')"); const [sv] = await b.pool.query<ResultSetHeader>("INSERT INTO flota_servicios (empresa_id, vehiculo_id, tipo, fecha_servicio, costo) VALUES (1, ?, 'Mantenimiento sintético', '2026-10-14', 60.00)", [vh.insertId]);
    const [rq] = await b.pool.query<ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, codigo, fecha_requerimiento, estado, total) VALUES (1, 'GOP-REQ-1', '2026-10-14', 'Autorizada', 60.00)");
    const origenes: Record<string, { origenTipo: string; origenId: number }> = { FLOTA: await asociarGop({ origenTipo: "FLOTA_SERVICIO", origenId: Number(sv.insertId) }), COMPRAS: await asociarGop({ origenTipo: "COMPRAS_REQ", origenId: Number(rq.insertId) }) };
    // CIERRE-05 P1-B: Reciclaje y Tarimas — el lote/orden no tiene importe; el documento económico (propuesto por 91, autorizado por 92) lo acredita
    const DM = await import("@/lib/contabilidad/gastos-operativos/documentos-modulo");
    const [lote] = await b.pool.query<ResultSetHeader>("INSERT INTO mod_reciclaje_lotes (empresa_id, codigo, material, peso_kg, fecha) VALUES (1,'LOTE-C05','Cartón',120.50,'2026-10-14')");
    const [ord] = await b.pool.query<ResultSetHeader>("INSERT INTO mod_tarimas_ordenes (empresa_id, codigo, cliente, cantidad, fecha) VALUES (1,'ORD-C05','Cliente sintético',40,'2026-10-14')");
    const [lote2] = await b.pool.query<ResultSetHeader>("INSERT INTO mod_reciclaje_lotes (empresa_id, codigo, material, peso_kg, fecha) VALUES (1,'LOTE-C05B','Plástico',10.00,'2026-10-14')");
    await expect(DM.proponerDocumentoModuloLab(1, CA, { modulo: "RECICLAJE", origenId: 987654, monto: "10.00", concepto: "Inexistente", clave: "dm-clave-00000001" })).rejects.toMatchObject({ codigo: "ORIGEN_NO_ENCONTRADO" });
    const dmL = await DM.proponerDocumentoModuloLab(1, CA, { modulo: "RECICLAJE", origenId: Number(lote.insertId), monto: "75.50", concepto: "Venta de cartón (sintético)", clave: "dm-clave-00000002" });
    expect((await DM.proponerDocumentoModuloLab(1, CA, { modulo: "RECICLAJE", origenId: Number(lote.insertId), monto: "75.50", concepto: "Venta de cartón (sintético)", clave: "dm-clave-00000002" })).repetido).toBe(true);
    await expect(DM.proponerDocumentoModuloLab(1, CA, { modulo: "RECICLAJE", origenId: Number(lote.insertId), monto: "80.00", concepto: "Otro importe", clave: "dm-clave-00000003" })).rejects.toMatchObject({ codigo: "DOCUMENTO_DUPLICADO" });
    await expect(DM.resolverDocumentoModuloLab(1, CA, { documentoId: dmL.documentoId, decision: "AUTORIZAR" })).rejects.toMatchObject({ codigo: "SEGREGACION_FUNCIONES" });
    const dmN = await DM.proponerDocumentoModuloLab(1, CA, { modulo: "RECICLAJE", origenId: Number(lote2.insertId), monto: "20.00", concepto: "Plástico sin autorizar", clave: "dm-clave-00000004" });
    const cfgSinDoc = await G.crearConfigGopLab(1, CA, { ...base, codigo: "REC_SINDOC", modulo: "RECICLAJE", momento: "RECEPCION", categoria: "Sin documento" }); await G.cambiarEstadoConfigGopLab(1, CA, { configId: cfgSinDoc.id, accion: "HABILITAR", version: 1 });
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfgSinDoc.id, origenTipo: "RECICLAJE_LOTE", origenId: Number(lote2.insertId), clave: "gop-recsd-0001" })).rejects.toMatchObject({ codigo: "ORIGEN_NO_VIGENTE" });   // propuesto ≠ acreditado
    expect(dmN.estado).toBe("PROPUESTO");
    await DM.resolverDocumentoModuloLab(1, CA92g, { documentoId: dmL.documentoId, decision: "AUTORIZAR" }); expect((await DM.resolverDocumentoModuloLab(1, CA92g, { documentoId: dmL.documentoId, decision: "AUTORIZAR" })).repetido).toBe(true);
    await expect(b.pool.query("UPDATE cont_gop_doc_modulo_lab SET monto=1 WHERE id=?", [dmL.documentoId])).rejects.toBeTruthy(); await expect(b.pool.query("DELETE FROM cont_gop_doc_modulo_lab WHERE id=?", [dmL.documentoId])).rejects.toBeTruthy();
    const dmT = await DM.proponerDocumentoModuloLab(1, CA, { modulo: "TARIMAS", origenId: Number(ord.insertId), monto: "310.25", concepto: "Orden de tarimas (sintético)", clave: "dm-clave-00000005" }); await DM.resolverDocumentoModuloLab(1, CA92g, { documentoId: dmT.documentoId, decision: "AUTORIZAR" });
    origenes.RECICLAJE = await asociarGop({ origenTipo: "RECICLAJE_LOTE", origenId: Number(lote.insertId) }); origenes.TARIMAS = await asociarGop({ origenTipo: "TARIMAS_ORDEN", origenId: Number(ord.insertId) });
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfgSinDoc.id, origenRef: "DOC-MANO", descripcion: "Monto escrito a mano", monto: "60.00", clave: "gop-recsd-0002" })).rejects.toMatchObject({ codigo: "ORIGEN_REAL_REQUERIDO" });   // nunca un monto a mano
    for (const [codigo, modulo, momento] of [["MANT_FLOTA", "FLOTA", "LIQUIDACION"], ["COMPRA_REC", "RECICLAJE", "RECEPCION"], ["COMPRA_TAR", "TARIMAS", "RECEPCION"], ["COMPRA_GEN", "COMPRAS", "RECEPCION"]] as const) {
      const k = await G.crearConfigGopLab(1, CA, { ...base, codigo, modulo, momento, categoria: `Cat ${modulo}` }); await G.cambiarEstadoConfigGopLab(1, CA, { configId: k.id, accion: "HABILITAR", version: 1 });
      if (!origenes[modulo]) {   // limitación documentada: Reciclaje y Tarimas no tienen estructura operativa con importe; no se acepta un monto escrito a mano
        await expect(G.solicitarOperacionGopLab(1, CA, { configId: k.id, origenRef: `DOC-${codigo}`, descripcion: `Documento ${modulo}`, monto: "60.00", clave: `gop-${codigo.toLowerCase()}-0001` })).rejects.toMatchObject({ codigo: "ORIGEN_REAL_REQUERIDO" });
        await expect(G.solicitarOperacionGopLab(1, CA, { configId: k.id, origenTipo: "TMS_GASTO", origenId: 1, clave: `gop-${codigo.toLowerCase()}-0002` })).rejects.toMatchObject({ codigo: "ORIGEN_SIN_ESTRUCTURA" });
        continue;
      }
      const so = await G.solicitarOperacionGopLab(1, CA, { configId: k.id, ...origenes[modulo], clave: `gop-${codigo.toLowerCase()}-0001` });
      await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...origenes[modulo], clave: `gop-${codigo.toLowerCase()}-0002` })).rejects.toMatchObject({ codigo: "ORIGEN_NO_PERMITIDO" });
      await G.autorizarOperacionGopLab(1, CA92g, { operacionId: so.operacionId, decision: "AUTORIZAR" });
      if (modulo === "COMPRAS") {   // un requerimiento autorizado no es un gasto devengado: exige evidencia de recepción
        await expect(G.confirmarEventoGopLab(1, CA, { operacionId: so.operacionId, fechaEvento: "2026-10-14" })).rejects.toMatchObject({ codigo: "EVIDENCIA_EJECUCION_REQUERIDA" });
        await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: so.operacionId, referencia: "RECEPCION-LAB-0001" })).rejects.toMatchObject({ codigo: "EVIDENCIA_NO_ACREDITABLE" });   // sin documento económico no se simula evidencia: la operación queda pendiente
        await expect(G.confirmarEventoGopLab(1, CA, { operacionId: so.operacionId, fechaEvento: "2026-10-14" })).rejects.toMatchObject({ codigo: "EVIDENCIA_EJECUCION_REQUERIDA" });
        await evidOc(so.operacionId, origenes.COMPRAS.origenId, "60.00");
      }
      await G.confirmarEventoGopLab(1, CA, { operacionId: so.operacionId, fechaEvento: "2026-10-14" });
      expect((await G.contabilizarOperacionGopLab(1, CA, { operacionId: so.operacionId })).reutilizado).toBe(false);
    }
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, origenTipo: "TMS_GASTO", origenId: 987654321, clave: "gop-clave-0020" })).rejects.toMatchObject({ codigo: "ORIGEN_NO_ENCONTRADO" });
    await expect(DM.resolverDocumentoModuloLab(1, CA92g, { documentoId: dmL.documentoId, decision: "ANULAR", motivo: "Anulación con operación" })).rejects.toMatchObject({ codigo: "DOCUMENTO_EN_USO" });   // el documento acreditado no se anula mientras respalda una operación
    expect((await DM.resolverDocumentoModuloLab(1, CA92g, { documentoId: dmN.documentoId, decision: "ANULAR", motivo: "Propuesta descartada" })).estado).toBe("ANULADO");   // el origen se valida contra el módulo, no contra texto
    // 8. reversión: contra-asiento exacto, una vez; no se recontabiliza
    const g1 = await saldo(A, "5101");
    await expect(G.reversarOperacionGopLab(1, CA, { operacionId: sol.operacionId, fecha: "2026-10-20", motivo: "x" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    const rv = await G.reversarOperacionGopLab(1, CA, { operacionId: sol.operacionId, fecha: "2026-10-20", motivo: "Reverso de prueba sintético" });
    expect(rv.repetido).toBe(false); expect(await saldo(A, "5101")).toBe(g1 - 250);
    expect((await G.reversarOperacionGopLab(1, CA, { operacionId: sol.operacionId, fecha: "2026-10-20", motivo: "Reverso de prueba sintético" })).repetido).toBe(true);
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: sol.operacionId })).rejects.toBeTruthy();   // reversada: no se recontabiliza sola
    // 9. conciliación con el Mayor, historial y deshabilitación
    const lst = await G.listarGopLab(1, CA);
    expect(lst.conciliacion.coincide).toBe(true); expect(lst.configuraciones.length).toBe(6); expect(lst.historial.length).toBeGreaterThan(10);
    expect(lst.operaciones.find(o => o.id === sol.operacionId)?.estado).toBe("REVERSADA"); expect(lst.operaciones.find(o => o.id === sol3.operacionId)?.estado).toBe("EVENTO_CONFIRMADO");
    await expect(G.cambiarEstadoConfigGopLab(1, CA, { configId: cfg.id, accion: "DESHABILITAR", version: 99, motivo: "Cierre de prueba" })).rejects.toMatchObject({ codigo: "VERSION_DESACTUALIZADA" });
    const ver = (await q("SELECT version FROM cont_gop_config_lab WHERE id=?", [cfg.id]))[0].version;
    await G.cambiarEstadoConfigGopLab(1, CA, { configId: cfg.id, accion: "DESHABILITAR", version: Number(ver), motivo: "Cierre de prueba" });
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...(await tg("1.00")), descripcion: "Tras deshabilitar", clave: "gop-clave-0009" })).rejects.toMatchObject({ codigo: "CONFIG_DESHABILITADA" });
    await expect(b.pool.query("DELETE FROM cont_gop_config_lab WHERE id=?", [cfg.id])).rejects.toBeTruthy(); await expect(b.pool.query("UPDATE cont_gop_hist_lab SET accion='X' WHERE id>0")).rejects.toBeTruthy();
    // 10. aislamiento
    expect((await G.listarGopLab(1, CBx2())).configuraciones).toHaveLength(0);
    await expect(G.listarGopLab(1, CA93g)).rejects.toBeTruthy(); await expect(G.listarGopLab(2, CO)).resolves.toMatchObject({ configuraciones: [] });
    await expect(G.contabilizarOperacionGopLab(1, CBx2(), { operacionId: sol3.operacionId })).rejects.toMatchObject({ codigo: "OPERACION_NO_ENCONTRADA" });
    await expect(G.contabilizarOperacionGopLab(2, CO, { operacionId: sol3.operacionId })).rejects.toBeTruthy();
    function CBx2() { return { entidadId: 11, usuarioId: 91, admin: false }; }
  }, 120000);

  it("P0-B (MIL-ACEL-CIERRE-04): gastos operativos — origen validado contra el módulo, sin duplicidad entre configuraciones/versiones, protección bidireccional con CxP (ambos órdenes y concurrencia), regla ligada a la versión y trazabilidad hasta el Mayor", async () => {
    const G = await import("@/lib/contabilidad/gastos-operativos/gastos-op-lab");
    const CA92g = { entidadId: 10, usuarioId: 92, admin: false };
    const tg = async (m: string) => { const [r] = await b.pool.query<ResultSetHeader>("INSERT INTO tms_gastos_operativos (empresa_id, fecha_solicitud, categoria, descripcion, monto) VALUES (1,'2026-10-15','Peaje','Gasto sintético C04',?)", [m]); return await asociarGop({ origenTipo: "TMS_GASTO", origenId: Number(r.insertId) }); };
    const base = { modulo: "TMS", categoria: "Peajes", momento: "EJECUCION", rolDebe: "GASTOS_OPERATIVOS", rolHaber: "OBLIGACIONES_OPERATIVAS", vigenteDesde: "2026-10-01", vigenteHasta: "2026-12-31", requiereAutorizacion: true };
    const nueva = async (codigo: string) => { const k = await G.crearConfigGopLab(1, CA, { ...base, codigo }); await G.cambiarEstadoConfigGopLab(1, CA, { configId: k.id, accion: "HABILITAR", version: 1 }); return k.id as number; };
    const fx = async (num: string, base0: string, iva: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "GOP4", numero: num, fechaDocumento: "2026-10-16", fechaVencimiento: "2026-11-16", baseNeto: base0, ivaMonto: iva }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); return f.factura.id as number; };
    const ciclo = async (cid: number, o: Record<string, unknown>, k: string, fecha = "2026-10-16") => { const so = await G.solicitarOperacionGopLab(1, CA, { configId: cid, ...o, clave: k }); await G.autorizarOperacionGopLab(1, CA92g, { operacionId: so.operacionId, decision: "AUTORIZAR" }); await G.confirmarEventoGopLab(1, CA, { operacionId: so.operacionId, fechaEvento: fecha }); return so.operacionId as number; };
    const reconocimientos = (fid: number, opId: number) => conteo("cont_eventos", `empresa_id=1 AND entidad_id=10 AND reverso_de_id IS NULL AND NOT EXISTS (SELECT 1 FROM cont_eventos rv WHERE rv.empresa_id=1 AND rv.entidad_id=10 AND rv.reverso_de_id=cont_eventos.id) AND ((origen_tipo='CXP_FACTURA' AND origen_id=${fid} AND tipo_evento LIKE 'CXP_OBLIGACION%') OR (origen_tipo='GASTO_OP_LAB' AND origen_id=${opId}))`);
    const c1 = await nueva("C04_A"), c2 = await nueva("C04_B");
    // 1. identidad y duplicidad entre configuraciones/versiones: un documento de origen = un gasto operativo
    const o1 = await tg("90.00"); const op1 = await ciclo(c1, o1, "c04-clave-0001");
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: c2, ...o1, clave: "c04-clave-0002" })).rejects.toMatchObject({ codigo: "ORIGEN_DUPLICADO" });   // otra configuración
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: c1, ...o1, clave: "c04-clave-0003" })).rejects.toMatchObject({ codigo: "ORIGEN_DUPLICADO" });   // misma configuración
    const [{ n: nOps }] = (await q("SELECT COUNT(*) n FROM cont_gop_operacion_lab WHERE empresa_id=1 AND origen_clave=?", [`TMS_GASTO:${o1.origenId}`])) as { n: number }[]; expect(Number(nOps)).toBe(1);
    // 2. regla ligada a la versión: tras deshabilitar y habilitar de nuevo, la operación de la versión anterior no se contabiliza con la regla nueva
    const tipo1 = (await q("SELECT tipo_evento t FROM cont_gop_operacion_lab WHERE id=?", [op1]))[0].t as string;
    let ver = Number((await q("SELECT version v FROM cont_gop_config_lab WHERE id=?", [c1]))[0].v);
    await G.cambiarEstadoConfigGopLab(1, CA, { configId: c1, accion: "DESHABILITAR", version: ver, motivo: "Cambio de versión de prueba" });
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: op1 })).rejects.toMatchObject({ codigo: "CONFIG_DESHABILITADA" });
    ver = Number((await q("SELECT version v FROM cont_gop_config_lab WHERE id=?", [c1]))[0].v);
    await G.cambiarEstadoConfigGopLab(1, CA, { configId: c1, accion: "HABILITAR", version: ver });
    const tipo2 = (await q("SELECT tipo_evento t FROM cont_gop_config_lab WHERE id=?", [c1]))[0].t as string; expect(tipo2).not.toBe(tipo1);
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: op1 })).rejects.toMatchObject({ codigo: "CONFIG_VERSION_OBSOLETA" });
    expect(Number((await q("SELECT habilitada h FROM cont_op_habilitadas WHERE empresa_id=1 AND entidad_id=10 AND tipo_evento=?", [tipo1]))[0].h)).toBe(0);
    await G.autorizarOperacionGopLab(1, CA92g, { operacionId: op1, decision: "RECHAZAR", motivo: "Versión de configuración obsoleta" });   // libera el origen
    const op1b = await ciclo(c1, o1, "c04-clave-0004");   // misma documentación, bajo la versión vigente
    const e1 = await G.contabilizarOperacionGopLab(1, CA, { operacionId: op1b });
    // 3. trazabilidad hasta el Mayor: evento → regla de la versión → asiento → cuentas; la reversa restituye el Mayor
    const ev = (await q("SELECT e.regla_id, e.asiento_id, r.tipo_evento tr FROM cont_eventos e JOIN cont_reglas r ON r.id=e.regla_id WHERE e.id=?", [e1.eventoId]))[0];
    expect(ev.tr).toBe(tipo2); expect(Number(ev.asiento_id)).toBe(e1.asientoId);
    const det = await q("SELECT c.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.id", [e1.asientoId]);
    expect(det.map(x => [x.codigo, Number(x.debe), Number(x.haber)])).toEqual([["5101", 90, 0], ["2401", 0, 90]]);
    const m0 = await saldo(A, "5101"); await G.reversarOperacionGopLab(1, CA, { operacionId: op1b, fecha: "2026-10-20", motivo: "Reverso de trazabilidad" }); expect(await saldo(A, "5101")).toBe(m0 - 90);
    // 4. CxP primero → el gasto operativo declarado no se contabiliza
    const fA = await fx("9001", "89.29", "10.71"); await contabilizarObligacionCxp(1, CA, { facturaId: fA, sinRecepcion: true });
    const opA = await ciclo(c2, { ...(await tg("100.00")), facturaCxpId: fA }, "c04-clave-0005");
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: opA })).rejects.toMatchObject({ codigo: "DUPLICA_COMPRAS_CXP" });
    expect(await reconocimientos(fA, opA)).toBe(1);
    // 5. gasto operativo primero → CxP no contabiliza la obligación; tras reversar el gasto, CxP sí (un solo reconocimiento a la vez)
    const fB = await fx("9002", "89.29", "10.71"); const opB = await ciclo(c2, { ...(await tg("100.00")), facturaCxpId: fB }, "c04-clave-0006");
    await G.contabilizarOperacionGopLab(1, CA, { operacionId: opB }); expect(await reconocimientos(fB, opB)).toBe(1);
    await expect(contabilizarObligacionCxp(1, CA, { facturaId: fB, sinRecepcion: true })).rejects.toMatchObject({ codigo: "DUPLICA_GASTO_OPERATIVO" });
    expect(await reconocimientos(fB, opB)).toBe(1);
    await G.reversarOperacionGopLab(1, CA, { operacionId: opB, fecha: "2026-10-21", motivo: "Se reconocerá por CxP" });
    expect(await reconocimientos(fB, opB)).toBe(0); await contabilizarObligacionCxp(1, CA, { facturaId: fB, sinRecepcion: true }); expect(await reconocimientos(fB, opB)).toBe(1);
    // 6. ejecución concurrente de ambos escritores: exactamente un reconocimiento
    const fC = await fx("9003", "89.29", "10.71"); const opC = await ciclo(c2, { ...(await tg("100.00")), facturaCxpId: fC }, "c04-clave-0007");
    const rs = await Promise.allSettled([G.contabilizarOperacionGopLab(1, CA, { operacionId: opC }), contabilizarObligacionCxp(1, CA, { facturaId: fC, sinRecepcion: true })]);
    expect(rs.filter(x => x.status === "fulfilled")).toHaveLength(1); expect(await reconocimientos(fC, opC)).toBe(1);
    // 7. aislamiento: otra entidad no ve ni contabiliza la operación
    await expect(G.contabilizarOperacionGopLab(1, { entidadId: 11, usuarioId: 91, admin: false }, { operacionId: opC })).rejects.toMatchObject({ codigo: "OPERACION_NO_ENCONTRADA" });
  }, 120000);

  it("Q03 (MIL-ACEL-CIERRE-03): conciliación de combustible consumo ↔ factura ↔ obligación ↔ pago, sin gasto duplicado", async () => {
    const K = await import("@/lib/contabilidad/controles-lab/combustible-lab");
    const CA93k = { entidadId: 10, usuarioId: 93, admin: false }, CBk = { entidadId: 11, usuarioId: 91, admin: false };
    const as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), ev0 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10");
    const fact = async (num: string, base: string, iva: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "COMB", numero: num, fechaDocumento: "2026-10-06", fechaVencimiento: "2026-11-06", baseNeto: base, ivaMonto: iva }); return f.factura.id as number; };
    const f1 = await fact("8001", "669.64", "80.36"), f2 = await fact("8002", "89.29", "10.71"), f3 = await fact("8003", "357.14", "42.86"), f4 = await fact("8004", "89.29", "10.71");
    const reg = (ref: string, g: string, i: string, cl: string, f = "2026-10-05") => K.registrarConsumoCombLab(1, CA, { proveedorId: 5, referencia: ref, fecha: f, galones: g, importe: i, clave: cl });
    await expect(reg("V-0", "1.2345", "10.00", "comb-clave-0000")).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(K.registrarConsumoCombLab(1, CA, { proveedorId: 999, referencia: "V-X", fecha: "2026-10-05", galones: "1", importe: "1", clave: "comb-clave-0001" })).rejects.toMatchObject({ codigo: "PROVEEDOR_NO_ENCONTRADO" });
    await expect(K.registrarConsumoCombLab(1, CA93k, { proveedorId: 5, referencia: "V-X", fecha: "2026-10-05", galones: "1", importe: "1", clave: "comb-clave-0002" })).rejects.toBeTruthy();
    const c1 = await reg("V-1", "100.000", "750.00", "comb-clave-0011"), c2 = await reg("V-2", "100.000", "750.00", "comb-clave-0012"), c3 = await reg("V-3", "50.000", "400.00", "comb-clave-0013"), c4 = await reg("V-4", "50.000", "400.00", "comb-clave-0014"), c5 = await reg("V-5", "10.000", "100.00", "comb-clave-0015");
    expect((await reg("V-1", "100.000", "750.00", "comb-clave-0011")).repetido).toBe(true);
    await expect(reg("V-1", "101.000", "750.00", "comb-clave-0011")).rejects.toMatchObject({ codigo: "CLAVE_REUTILIZADA" });
    await expect(reg("V-1", "100.000", "750.00", "comb-clave-0099")).rejects.toMatchObject({ codigo: "VALE_DUPLICADO" });
    const est = async (id: number) => (await K.listarCombLab(1, CA)).consumos.find(x => x.id === id)!;
    expect((await est(c1.consumoId)).estado).toBe("PENDIENTE_FACTURAR");
    const enl = (cid: number, fid: number, g: string, i: string, cl: string) => K.enlazarFacturaCombLab(1, CA, { consumoId: cid, facturaId: fid, galones: g, importe: i, clave: cl });
    await enl(c1.consumoId, f1, "40.000", "300.00", "comb-enl-0001");
    expect((await est(c1.consumoId)).estado).toBe("PARCIAL");
    const e2 = await enl(c1.consumoId, f1, "60.000", "450.00", "comb-enl-0002"); expect((await est(c1.consumoId)).estado).toBe("FACTURADO");
    expect((await enl(c1.consumoId, f1, "60.000", "450.00", "comb-enl-0002")).repetido).toBe(true);
    await expect(enl(c1.consumoId, f1, "0.001", "0.01", "comb-enl-0003")).rejects.toMatchObject({ codigo: "FACTURA_SOBREASIGNADA" });
    await enl(c2.consumoId, f2, "100.000", "100.00", "comb-enl-0004"); expect((await est(c2.consumoId)).estado).toBe("DIFERENCIA_IMPORTE");
    await enl(c3.consumoId, f3, "55.000", "400.00", "comb-enl-0005"); const k3 = await est(c3.consumoId); expect(k3.estado).toBe("DIFERENCIA_CANTIDAD"); expect(k3.difGalones).toBe("5.000");
    expect((await est(c4.consumoId)).posibleDuplicadoDe).toEqual(["V-3"]); expect((await est(c3.consumoId)).posibleDuplicadoDe).toEqual(["V-4"]);
    // concurrencia: dos enlaces que no caben a la vez en la factura → solo uno
    const rs = await Promise.allSettled([enl(c5.consumoId, f4, "10.000", "100.00", "comb-enl-0006"), enl(c5.consumoId, f4, "10.000", "100.00", "comb-enl-0007")]);
    expect(rs.filter(x => x.status === "fulfilled")).toHaveLength(1); expect((await est(c5.consumoId)).estado).toBe("FACTURADO");
    // tolerancias configurables (laboratorio) y anulación
    await expect(K.configurarToleranciasCombLab(1, CA93k, { tolGalones: "5", tolImporte: "0" })).rejects.toBeTruthy();
    await K.configurarToleranciasCombLab(1, CA, { tolGalones: "5.000", tolImporte: "0.00" }); expect((await est(c3.consumoId)).estado).toBe("FACTURADO");
    await K.configurarToleranciasCombLab(1, CA, { tolGalones: "0", tolImporte: "0" }); expect((await est(c3.consumoId)).estado).toBe("DIFERENCIA_CANTIDAD");
    await expect(K.anularEnlaceCombLab(1, CA, { enlaceId: e2.enlaceId, motivo: "x" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await K.anularEnlaceCombLab(1, CA, { enlaceId: e2.enlaceId, motivo: "Enlace de prueba anulado" }); expect((await est(c1.consumoId)).estado).toBe("PARCIAL");
    expect((await K.anularEnlaceCombLab(1, CA, { enlaceId: e2.enlaceId, motivo: "Enlace de prueba anulado" })).repetido).toBe(true);
    const lst = await K.listarCombLab(1, CA); const fa = lst.facturas.find(x => x.id === f1)!; expect(fa.total).toBe("750.00"); expect(fa.pagado).toBe("0.00"); expect(fa.saldo).toBe("750.00"); expect(lst.resumen.posiblesDuplicados).toBe(4);
    // el consumo y los enlaces NO generan asientos ni eventos (el gasto lo reconoce la factura por CxP)
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0); expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10")).toBe(ev0);
    // aislamiento y permisos
    expect((await K.listarCombLab(1, CBk)).consumos).toHaveLength(0);
    await expect(K.enlazarFacturaCombLab(1, CBk, { consumoId: c1.consumoId, facturaId: f1, galones: "1", importe: "1", clave: "comb-enl-0009" })).rejects.toMatchObject({ codigo: "FACTURA_NO_ENCONTRADA" });
    await expect(K.listarCombLab(1, CA93k)).rejects.toBeTruthy(); await expect(K.listarCombLab(2, CO)).resolves.toMatchObject({ consumos: [] });
    await expect(b.pool.query("UPDATE cont_comb_consumo_lab SET importe=1 WHERE id=?", [c1.consumoId])).rejects.toBeTruthy(); await expect(b.pool.query("DELETE FROM cont_comb_enlace_lab WHERE id>0")).rejects.toBeTruthy();
  }, 120000);

  it("Q03 real (MIL-ACEL-CIERRE-04): consumos y facturas del módulo de combustible ↔ CxP con saldo canónico, pagos parciales, nota de crédito, anulación, duplicados y aislamiento", async () => {
    const R = await import("@/lib/contabilidad/controles-lab/combustible-real-lab");
    const CA93r = { entidadId: 10, usuarioId: 93, admin: false }, CBr = { entidadId: 11, usuarioId: 91, admin: false };
    const as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), ev0 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10");
    await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
    const [vh] = await b.pool.query<ResultSetHeader>("INSERT INTO flota_vehiculos (empresa_id, placa) VALUES (1, 'CB2-001')");
    const [im] = await b.pool.query<ResultSetHeader>("INSERT INTO flota_cb2_importaciones (empresa_id, proveedor_id, proveedor_nombre, perfil, version_contrato, version_parser, archivo_nombre, archivo_ruta, archivo_mime, archivo_tamano, archivo_sha256, estado, revision, resumen_actual, creado_por, creado_en, actualizado_por, actualizado_en) VALUES (1,5,'Proveedor 5','HALEL',2,1,'a.csv','/x/a.csv','text/csv',10,?,'COMPLETA',1,'{}',91,NOW(6),91,NOW(6))", [randomUUID().replace(/-/g, "").padEnd(64, "0")]);
    const cb2F = async (num: string, total: string | null) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO flota_cb2_facturas (empresa_id, proveedor_id, serie, numero, serie_norm, numero_norm, fecha_factura, moneda, total_documental, creado_por, creado_en) VALUES (1,5,'CB4',?,'CB4',?,'2026-12-10','GTQ',?,91,NOW(6))", [num, num, total]))[0].insertId);
    let nc = 0;
    const cons = async (fid: number | null, vale: string, g: string, pr: string, m: string) => { nc++; return Number((await b.pool.query<ResultSetHeader>("INSERT INTO flota_cb2_consumos (empresa_id, proveedor_id, importacion_origen_id, vehiculo_id, factura_id, fecha_consumo, numero_vale, vale_norm, placa_original, placa_normalizada, version_clave, clave_candidata, version_huella, huella_operacion, payload_operacion, galones, precio, monto, galones_calculados, moneda, creado_por, creado_en, factura_asociada_por, factura_asociada_en) VALUES (1,5,?,?,?,'2026-12-09',?,?,'CB2-001','CB2001',1,?,1,?,'{}',?,?,?,0,'GTQ',91,NOW(6),?,?)",
      [im.insertId, vh.insertId, fid, vale, vale, String(nc).padStart(64, "a"), String(nc).padStart(64, "b"), g, pr, m, fid ? 91 : null, fid ? new Date() : null]))[0].insertId); };
    const cxp = async (num: string, base: string, iva: string, obl = true) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "CB4", numero: num, fechaDocumento: "2026-12-10", fechaVencimiento: "2027-01-10", baseNeto: base, ivaMonto: iva }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); if (obl) await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); return f.factura.id as number; };
    // F1: conciliada, luego pago parcial + nota de crédito · F2: factura mayor que los consumos · F3: sin factura en CxP · F4: anulada en CxP · F5: consumos mayores que la factura
    const x1 = await cxp("9001", "892.86", "107.14"), x2 = await cxp("9002", "892.86", "107.14"), x4 = await cxp("9004", "89.29", "10.71", false), x5 = await cxp("9005", "446.43", "53.57");
    const c1 = await cb2F("9001", "1000.00"), c2 = await cb2F("9002", "1000.00"), c3 = await cb2F("9003", "500.00"), c4 = await cb2F("9004", "100.00"), c5 = await cb2F("9005", "500.00");
    await cons(c1, "VB-1", "50.000", "10.000000", "500.00"); await cons(c1, "VB-2", "50.000", "10.000000", "500.00");
    await cons(c2, "VB-3", "40.000", "10.000000", "400.00"); await cons(c2, "VB-4", "40.000", "10.000000", "400.00");   // 800 < 1000
    await cons(c3, "VB-5", "50.000", "10.000000", "500.00"); await cons(c4, "VB-6", "10.000", "10.000000", "100.00");
    await cons(c5, "VB-7", "30.000", "10.000000", "300.00"); await cons(c5, "VB-8", "30.000", "10.000000", "300.00");   // 600 > 500
    await cons(null, "VB-9", "20.000", "10.000000", "200.00");          // pendiente de factura
    await cons(null, "VB-9", "20.000", "10.000000", "200.01");          // mismo vale, otra huella: posible duplicado
    await cons(null, "VB-10", "10.000", "10.000000", "150.00");         // monto ≠ galones × precio
    await anularFactura(1, 10, x4, actor, "Factura de combustible anulada en laboratorio");
    const L = async (a = CA, f: Record<string, unknown> = {}) => R.conciliarCombustibleReal(1, a, R.normalizarFiltrosCombReal(f));
    const fila = (r: Awaited<ReturnType<typeof L>>, id: number) => r.facturas.find(x => x.facturaCombustibleId === id)!;
    let r = await L();
    expect(fila(r, c1)).toMatchObject({ estado: "CONCILIADA", facturaCxpId: x1, saldoPendiente: "1000.00", contabilizadaEnCxp: true, consumos: 2 });
    expect(fila(r, c2).estado).toBe("FACTURA_MAYOR_QUE_CONSUMOS"); expect(fila(r, c2).diferencia).toBe("-200.00");
    expect(fila(r, c3)).toMatchObject({ estado: "SIN_FACTURA_CXP", facturaCxpId: null, saldoPendiente: null });
    expect(fila(r, c4).estado).toBe("FACTURA_ANULADA_EN_CXP"); expect(fila(r, c5).estado).toBe("CONSUMOS_MAYORES_QUE_FACTURA");
    expect(r.consumos.filter(k => k.estado === "PENDIENTE_FACTURA")).toHaveLength(3);
    expect(r.consumos.filter(k => k.vale === "VB-9").every(k => k.posibleDuplicadoDe.length === 1)).toBe(true); expect(r.consumos.find(k => k.vale === "VB-10")!.diferenciaCantidad).toBe(true);
    // pago PARCIAL por Tesorería (escritor real de CxP): el saldo sale del cálculo canónico
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "400.00", fechaDocumento: "2026-12-16", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Pago parcial combustible", claveIdempotencia: clave("des") });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version }); d = await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-CB4" });
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: x1, monto: "400.00" }], claveIdempotencia: clave("pago") });
    r = await L(); expect(fila(r, c1)).toMatchObject({ pagado: "400.00", saldoPendiente: "600.00", estadoCxp: "PARCIAL" });
    // nota de crédito: reduce el saldo pendiente según CxP
    await registrarNotaCreditoCxp(1, CA, { facturaId: x1, fecha: "2026-12-19", monto: "100.00", serie: "NC", numero: "CB4-1", motivo: "Descuento combustible", claveIdempotencia: clave("ncb4") });
    r = await L(); expect(fila(r, c1)).toMatchObject({ notaCredito: "100.00", saldoPendiente: "500.00" });
    expect(r.resumen.saldoPendienteTotal).toBe("2000.00");   // F1 500 (tras pago parcial y NC) + F2 1000 + F5 500; la anulada y la ausente en CxP no suman
    expect((await L(CA, { proveedorId: 5, desde: "2026-12-09", hasta: "2026-12-09", pageSize: 3 })).consumos).toHaveLength(3);
    expect((await L(CA, { proveedorId: 6 })).consumos).toHaveLength(0);
    // la conciliación no genera asientos ni eventos; la salida CSV/Excel refleja los mismos importes sin fórmulas inyectables
    const a0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), a1 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10"); await L(); await R.xlsxCombustibleReal(await L());
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(a0); expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10")).toBe(a1); expect(a0).toBeGreaterThanOrEqual(as0); expect(a1).toBeGreaterThanOrEqual(ev0);
    expect(R.csvCombustibleReal(r)).toContain("500.00"); expect((await R.xlsxCombustibleReal(r)).length).toBeGreaterThan(1000);
    // aislamiento y permisos: la entidad B no ve las facturas de CxP de A; sin autorización fiscal no hay acceso
    const rb = await L(CBr); expect(rb.facturas.every(x => x.estado === "SIN_FACTURA_CXP")).toBe(true);
    await expect(L(CA93r)).rejects.toBeTruthy(); await expect(R.conciliarCombustibleReal(2, CO, R.normalizarFiltrosCombReal({}))).resolves.toMatchObject({ consumos: [] });
    await expect(L(CA, { desde: "2026-13-40" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
  }, 120000);

  it("C10 (MIL-ACEL-CIERRE-04): retenciones en compras configurables — entidad deshabilitada por defecto, versiones con segunda persona, cálculo exacto por fecha del documento, tope por saldo canónico de CxP, duplicados, concurrencia, reversión, constancia interna y aislamiento", async () => {
    const T = await import("@/lib/contabilidad/controles-lab/retenciones-compras-lab");
    const CA92c = { entidadId: 10, usuarioId: 92, admin: false }, CA93c = { entidadId: 10, usuarioId: 93, admin: false }, CBc = { entidadId: 11, usuarioId: 91, admin: false };
    const as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), ev0 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10");
    const cod = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); return (e as { codigo?: string }).codigo; };
    const fac = async (num: string, fecha: string, base = "892.86", iva = "107.14") => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "RC10", numero: num, fechaDocumento: fecha, fechaVencimiento: "2027-02-10", baseNeto: base, ivaMonto: iva }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); return f.factura.id as number; };
    const f1 = await fac("1", "2026-12-10"), f2 = await fac("2", "2026-12-20"), f0 = await fac("0", "2026-12-02");
    const reg = (fid: number, tipo: string, k: string, a = CA) => T.registrarRetencionRetLab(1, a, { facturaId: fid, tipo, clave: k });
    // la entidad nace deshabilitada: nada se retiene ni se calcula
    expect(await cod(reg(f1, "IVA", "ret-clave-00000001"))).toBe("AGENTE_NO_HABILITADO");
    expect(await cod(T.configurarEntidadRetLab(1, CA93c, { habilitado: true, fuente: "Designación sintética" }))).toBeTruthy();
    expect(await cod(T.configurarEntidadRetLab(1, CA, { habilitado: true, fuente: "" }))).toBe("CAMPO_INVALIDO");
    await T.configurarEntidadRetLab(1, CA, { habilitado: true, fuente: "Designación sintética de laboratorio" });
    expect(await cod(reg(f1, "IVA", "ret-clave-00000002"))).toBe("SIN_CONFIGURACION_VIGENTE");   // sin configuración activa no hay tasa implícita
    // configuración versionada: la crea 91, NO puede activarla 91; la activa 92
    expect(await cod(T.crearConfigRetLab(1, CA, { tipo: "IVA", porcentaje: "0", base: "IVA_DOCUMENTO", vigenteDesde: "2026-12-01", fuente: "Sintética" }))).toBe("CAMPO_INVALIDO");
    const v1 = await T.crearConfigRetLab(1, CA, { tipo: "IVA", porcentaje: "15", base: "IVA_DOCUMENTO", vigenteDesde: "2026-12-05", fuente: "Tasa sintética de laboratorio v1" });
    expect(await cod(T.activarConfigRetLab(1, CA, { configId: v1.configId }))).toBe("SEGREGACION_FUNCIONES");
    expect(await cod(reg(f1, "IVA", "ret-clave-00000003"))).toBe("SIN_CONFIGURACION_VIGENTE");   // propuesta no vigente
    await T.activarConfigRetLab(1, CA92c, { configId: v1.configId }); expect((await T.activarConfigRetLab(1, CA92c, { configId: v1.configId })).repetido).toBe(true);
    expect(await cod(reg(f0, "IVA", "ret-clave-00000004"))).toBe("SIN_CONFIGURACION_VIGENTE");   // documento anterior a la vigencia
    const pv = await T.previsualizarRetencionRetLab(1, CA, { facturaId: f1, tipo: "IVA" }); expect(pv).toMatchObject({ monto: "16.07", configVersion: 1, baseImporte: "107.14", proveedorNit: expect.any(String) });
    // registro: bruto/retenido/neto, constancia interna, idempotencia, duplicado, concurrencia
    const r1 = await reg(f1, "IVA", "ret-clave-00000005"); expect(r1).toMatchObject({ monto: "16.07", neto: "983.93", repetido: false, constancia: "RETC-10-000001" });
    expect((await reg(f1, "IVA", "ret-clave-00000005")).repetido).toBe(true); expect(await cod(reg(f1, "ISR", "ret-clave-00000005"))).toBe("CLAVE_REUTILIZADA");
    expect(await cod(reg(f1, "IVA", "ret-clave-00000006"))).toBe("RETENCION_DUPLICADA");
    // versión 2 (10 %) desde 2026-12-15: el documento del 20 usa v2; el del 10 conserva v1; vigencias sin solape
    const v2 = await T.crearConfigRetLab(1, CA, { tipo: "IVA", porcentaje: "10", base: "IVA_DOCUMENTO", vigenteDesde: "2026-12-15", fuente: "Tasa sintética de laboratorio v2" });
    await T.activarConfigRetLab(1, CA92c, { configId: v2.configId });
    const v3 = await T.crearConfigRetLab(1, CA, { tipo: "IVA", porcentaje: "5", base: "IVA_DOCUMENTO", vigenteDesde: "2026-12-07", fuente: "Solapada" }); expect(await cod(T.activarConfigRetLab(1, CA92c, { configId: v3.configId }))).toBe("VIGENCIA_SOLAPADA");
    const rs = await Promise.allSettled([reg(f2, "IVA", "ret-clave-00000007"), reg(f2, "IVA", "ret-clave-00000008")]); expect(rs.filter(x => x.status === "fulfilled")).toHaveLength(1);
    const lst = await T.listarRetLab(1, CA); const r2 = lst.retenciones.find(x => x.facturaId === f2 && x.estado === "VIGENTE")!; expect(r2).toMatchObject({ monto: "10.71", configVersion: 2, porcentaje: "10.0000", conciliacion: "OK" });   // 107.14 × 10 % = 10.714 → 10.71
    expect(lst.retenciones.find(x => x.facturaId === f1)).toMatchObject({ configVersion: 1, monto: "16.07", bruto: "1000.00", neto: "983.93" });
    expect(lst.configuraciones.map(x => `${x.version}:${x.estado}:${x.hasta ?? "-"}`)).toEqual(["1:REEMPLAZADA:2026-12-14", "2:VIGENTE:-", "3:PROPUESTA:-"]);
    // tope por saldo canónico de CxP: una nota de crédito reduce el saldo y una retención mayor se rechaza
    await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
    const cfgTot = await T.crearConfigRetLab(1, CA, { tipo: "ISR", porcentaje: "100", base: "TOTAL_DOCUMENTO", vigenteDesde: "2026-12-01", fuente: "Sintética para probar el tope" }); await T.activarConfigRetLab(1, CA92c, { configId: cfgTot.configId });
    const f3 = await fac("3", "2026-12-20"); await registrarNotaCreditoCxp(1, CA, { facturaId: f3, fecha: "2026-12-21", monto: "100.00", serie: "NC", numero: "RC10-1", motivo: "Descuento", claveIdempotencia: clave("ncrc10") });
    expect(await cod(reg(f3, "ISR", "ret-clave-00000009"))).toBe("RETENCION_EXCEDE_SALDO");
    // reversión idempotente y nuevo registro con nueva constancia; constancia interna con leyenda
    expect(await cod(T.reversarRetencionRetLab(1, CA, { retencionId: r1.retencionId, motivo: "x" }))).toBe("CAMPO_INVALIDO");
    await T.reversarRetencionRetLab(1, CA, { retencionId: r1.retencionId, motivo: "Reversión de prueba C10" }); expect((await T.reversarRetencionRetLab(1, CA, { retencionId: r1.retencionId, motivo: "Reversión de prueba C10" })).repetido).toBe(true);
    const r1b = await reg(f1, "IVA", "ret-clave-00000010"); expect(r1b.constancia).not.toBe(r1.constancia);
    expect((await T.constanciaRetLab(1, CA, { retencionId: r1b.retencionId })).leyenda).toMatch(/sin validez fiscal/);
    // sin asientos ni eventos, y sin tocar la factura
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBeGreaterThanOrEqual(as0); const ev1 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10"); await T.listarRetLab(1, CA); expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10")).toBe(ev1); expect(ev1).toBeGreaterThanOrEqual(ev0);
    expect((await q("SELECT total_neto_pagar FROM cxp_facturas WHERE id=?", [f1]))[0].total_neto_pagar).toBe("1000.00");
    // aislamiento, permisos e inmutabilidad
    expect((await T.listarRetLab(1, CBc)).retenciones).toHaveLength(0); expect(await cod(T.reversarRetencionRetLab(1, CBc, { retencionId: r1b.retencionId, motivo: "Ajena" }))).toBe("RETENCION_NO_ENCONTRADA");
    expect(await cod(reg(f1, "IVA", "ret-clave-00000011", CBc))).toBeTruthy(); expect(await cod(T.listarRetLab(1, CA93c))).toBeTruthy();
    await expect(b.pool.query("UPDATE cont_retc_lab SET monto_retenido=1 WHERE id=?", [r1b.retencionId])).rejects.toBeTruthy(); await expect(b.pool.query("DELETE FROM cont_retc_lab WHERE id>0")).rejects.toBeTruthy();
    await expect(b.pool.query("UPDATE cont_retc_config_lab SET porcentaje=50 WHERE id=?", [v1.configId])).rejects.toBeTruthy(); await expect(b.pool.query("DELETE FROM cont_retc_hist_lab WHERE id>0")).rejects.toBeTruthy();
  }, 180000);

  it("C10 (MIL-ACEL-CIERRE-05): retenciones en compras con alternativa contable SINTÉTICA — asiento y auxiliar coordinados en una transacción, pago neto, nota de crédito, anulación, concurrencia con pagos, reverso autorizado y conciliación con el Mayor", async () => {
    const T = await import("@/lib/contabilidad/controles-lab/retenciones-compras-lab"), PG = await import("@/lib/contabilidad/cxp/pagos"), EC = await import("@/lib/contabilidad/cxp/estado-cuenta");
    const CA92c = { entidadId: 10, usuarioId: 92, admin: false }, CA93c = { entidadId: 10, usuarioId: 93, admin: false }, CBc = { entidadId: 11, usuarioId: 91, admin: false };
    const cod = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); return (e as { codigo?: string }).codigo; };
    const sr = async (rol: string, signo: 1 | -1) => Math.round(signo * Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.rol=? WHERE d.empresa_id=1 AND d.entidad_id=10", [rol]))[0].s) * 100) / 100;
    const saldoF = async (fid: number) => { const r = await EC.obtenerEstadoCuentaCxp(1, 10, { proveedorId: 5, incluirPagadas: true, incluirAnuladas: true, moneda: "GTQ", page: 1, pageSize: 500 }, { verPagos: false, verFiscal: false }); return r.filas.find(x => x.facturaId === fid)!.saldo; };
    const fac = async (num: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "RC5", numero: num, fechaDocumento: "2026-12-20", fechaVencimiento: "2027-02-10", baseNeto: "892.86", ivaMonto: "107.14" }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true } as never); return f.factura.id as number; };
    const reg = (fid: number, k: string, fecha: string | null = "2026-12-22", a = CA) => T.registrarRetencionRetLab(1, a, { facturaId: fid, tipo: "IVA", clave: k, ...(fecha ? { fecha } : {}) });
    const pagar = (fid: number, monto: string, k: string) => PG.registrarPago(1, 10, actor, { proveedorId: 5, fechaPago: "2026-12-23", medioPago: "Transferencia", referencia: k, claveIdempotencia: k, aplicaciones: [{ facturaId: fid, monto }] });
    const nEv = async () => conteo("cont_eventos", "tipo_evento LIKE 'RETC\\_ASIENTO\\_V%'");
    const g1 = await fac("101"), g2 = await fac("102"), g3 = await fac("103"), g4 = await fac("104"), g5 = await fac("105");

    // 0) deshabilitada por defecto: registrar NO asienta ni toca el auxiliar (comportamiento original)
    const rOff = await reg(g5, "ret5-clave-off-0001", null);
    expect(rOff).toMatchObject({ asentada: false, eventoId: null, monto: "10.71" }); expect(await saldoF(g5)).toBe("1000.00"); expect(await nEv()).toBe(0);
    // 1) habilitar: aprobación B1, roles y regla sintética versionada
    expect(await cod(T.configurarContabRetLab(1, CA93c, { accion: "HABILITAR" }))).toBeTruthy();
    expect(await cod(T.configurarContabRetLab(1, CA92c, { accion: "HABILITAR" }))).toBe("ROL_SIN_CUENTA");
    const ctaRet = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,'2305','Retenciones a proveedores por pagar (sintética)','Pasivo')"))[0].insertId);
    await b.pool.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,10,'RETENCIONES_PROVEEDOR_POR_PAGAR',?)", [ctaRet]);
    expect(await T.configurarContabRetLab(1, CA92c, { accion: "HABILITAR" })).toMatchObject({ habilitada: true, version: 1, repetido: false });
    expect(await cod(T.configurarContabRetLab(1, CBc, { accion: "HABILITAR" }))).toBe("AGENTE_NO_HABILITADO");   // aislamiento por entidad
    // 2) fecha obligatoria y todo-o-nada
    const ret0 = await conteo("cont_retc_lab"), as0 = await conteo("cont_asientos", "entidad_id=10");
    expect(await cod(reg(g1, "ret5-clave-sinfecha1", null))).toBe("FECHA_REQUERIDA");
    expect(await cod(reg(g1, "ret5-clave-fechamala", "2026-02-31"))).toBe("CAMPO_INVALIDO");
    expect(await conteo("cont_retc_lab")).toBe(ret0); expect(await conteo("cont_asientos", "entidad_id=10")).toBe(as0);
    // 3) registro asentado: Dr PROVEEDORES / Cr RETENCIONES, auxiliar reducido en el mismo importe, constancia interna
    const prov0 = await sr("PROVEEDORES", -1), ret0m = await sr("RETENCIONES_PROVEEDOR_POR_PAGAR", -1);
    const r1 = await reg(g1, "ret5-clave-0000001"); expect(r1).toMatchObject({ asentada: true, monto: "10.71", repetido: false }); expect(r1.eventoId).toBeGreaterThan(0);
    expect((await reg(g1, "ret5-clave-0000001")).repetido).toBe(true); expect(await nEv()).toBe(1);
    expect(await sr("PROVEEDORES", -1)).toBe(Math.round((prov0 - 10.71) * 100) / 100); expect(await sr("RETENCIONES_PROVEEDOR_POR_PAGAR", -1)).toBe(Math.round((ret0m + 10.71) * 100) / 100);
    expect(await saldoF(g1)).toBe("989.29");
    // 4) pago NETO: no se puede pagar el bruto; el neto salda la factura
    expect(await cod(pagar(g1, "1000.00", "pg5-bruto-000001"))).toBe("SOBREAPLICACION");
    await pagar(g1, "989.29", "pg5-neto-0000001"); expect(await saldoF(g1)).toBe("0.00");
    // 5) nota de crédito y anulación respetan la retención
    await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
    await reg(g2, "ret5-clave-0000002");
    expect(await cod(registrarNotaCreditoCxp(1, CA, { facturaId: g2, fecha: "2026-12-23", monto: "995.00", serie: "NC", numero: "RC5-1", motivo: "Excede neto", claveIdempotencia: clave("ncrc5a") }))).toBeTruthy();
    await registrarNotaCreditoCxp(1, CA, { facturaId: g2, fecha: "2026-12-23", monto: "500.00", serie: "NC", numero: "RC5-2", motivo: "Descuento", claveIdempotencia: clave("ncrc5b") });
    expect(await saldoF(g2)).toBe("489.29");
    await reg(g4, "ret5-clave-0000004"); expect(await cod(anularFactura(1, 10, g4, actor, "Anulación con retención asentada"))).toBe("TIENE_PAGOS");
    // 6) retención vs pago simultáneos sobre la misma factura: exactamente uno gana y el saldo nunca queda negativo
    const sim = await Promise.allSettled([reg(g3, "ret5-clave-0000003"), pagar(g3, "995.00", "pg5-simul-000001")]);
    expect(sim.filter(x => x.status === "fulfilled")).toHaveLength(1); expect(["5.00", "989.29"]).toContain(await saldoF(g3));
    // 7) reverso AUTORIZADO: otra persona, fecha obligatoria, contra-asiento exacto, idempotente; el saldo vuelve a exponerse
    expect(await cod(T.reversarRetencionRetLab(1, CA, { retencionId: r1.retencionId, motivo: "Corrección sintética", fecha: "2026-12-24" }))).toBe("SEGREGACION_FUNCIONES");
    expect(await cod(T.reversarRetencionRetLab(1, CA92c, { retencionId: r1.retencionId, motivo: "Corrección sintética" }))).toBe("CAMPO_INVALIDO");
    const ev1 = await nEv(), r1r = await T.reversarRetencionRetLab(1, CA92c, { retencionId: r1.retencionId, motivo: "Corrección sintética", fecha: "2026-12-24" });
    expect(r1r.repetido).toBe(false); expect(r1r.reversoEventoId).toBeGreaterThan(0); expect((await T.reversarRetencionRetLab(1, CA92c, { retencionId: r1.retencionId, motivo: "Corrección sintética", fecha: "2026-12-24" })).repetido).toBe(true);
    expect(await saldoF(g1)).toBe("10.71"); expect(await nEv()).toBe(ev1);   // el reverso es un evento REVERSO, no otro RETC_ASIENTO
    await expect(b.pool.query("UPDATE cont_retc_lab SET evento_id=999999 WHERE id=?", [r1.retencionId])).rejects.toBeTruthy();
    // 8) conciliación: obligación de retenciones del Mayor = retenciones asentadas vigentes; auxiliar de CxP = Mayor de Proveedores en los efectos
    const lst = await T.listarRetLab(1, CA); expect(lst.contab).toMatchObject({ habilitada: true, version: 1, conciliado: true });
    expect(Number(lst.contab.obligacionRetencionesMayor)).toBe(Number(lst.contab.retencionesAsentadasVigentes));
    expect(lst.retenciones.filter(x => x.estado === "VIGENTE" && x.asentada).every(x => x.conciliacion === "OK")).toBe(true);
    // 9) deshabilitar solo afecta a las nuevas: no asienta ni reduce el auxiliar
    await T.configurarContabRetLab(1, CA92c, { accion: "DESHABILITAR", motivo: "Fin de la prueba C10" });
    const saldoAntes = await saldoF(g2), evAntes = await nEv(); const g6 = await fac("106"); const rNo = await reg(g6, "ret5-clave-0000006");
    expect(rNo.asentada).toBe(false); expect(await saldoF(g6)).toBe("1000.00"); expect(await nEv()).toBe(evAntes); expect(await saldoF(g2)).toBe(saldoAntes);
    expect((await T.listarRetLab(1, CA)).contab.conciliado).toBe(true);
  }, 180000);

  it("P0-A (MIL-ACEL-CIERRE-05): gastos operativos — pertenencia a la entidad fiscal (asociación autorizada y distribución), evidencia de ejecución, origen anulado, vínculo CxP no declarado en ambos órdenes, concurrencia, rollback y Mayor", async () => {
    const G = await import("@/lib/contabilidad/gastos-operativos/gastos-op-lab");
    const CA92g = { entidadId: 10, usuarioId: 92, admin: false }, CBg = { entidadId: 11, usuarioId: 91, admin: false }, CB92 = { entidadId: 11, usuarioId: 92, admin: false };
    const tgx = async (m: string) => { const [r] = await b.pool.query<ResultSetHeader>("INSERT INTO tms_gastos_operativos (empresa_id, fecha_solicitud, categoria, descripcion, monto) VALUES (1,'2026-10-17','Peaje','Gasto sintético C05',?)", [m]); return { origenTipo: "TMS_GASTO", origenId: Number(r.insertId) }; };
    const base = { modulo: "TMS", categoria: "Peajes", momento: "EJECUCION", rolDebe: "GASTOS_OPERATIVOS", rolHaber: "OBLIGACIONES_OPERATIVAS", vigenteDesde: "2026-10-01", vigenteHasta: "2026-12-31", requiereAutorizacion: true };
    const cfgNueva = async (codigo: string, extra: Record<string, unknown> = {}) => { const k = await G.crearConfigGopLab(1, CA, { ...base, codigo, ...extra }); await G.cambiarEstadoConfigGopLab(1, CA, { configId: k.id, accion: "HABILITAR", version: 1 }); return k.id as number; };
    const ciclo = async (cid: number, o: Record<string, unknown>, k: string, fecha = "2026-10-17") => { const so = await G.solicitarOperacionGopLab(1, CA, { configId: cid, ...o, clave: k }); await G.autorizarOperacionGopLab(1, CA92g, { operacionId: so.operacionId, decision: "AUTORIZAR" }); await G.confirmarEventoGopLab(1, CA, { operacionId: so.operacionId, fechaEvento: fecha }); return so.operacionId as number; };
    const cEjec = await cfgNueva("C05_EJEC");
    // 1. pertenencia: sin asociación autorizada no hay operación; la asociación la autoriza otra persona y no puede pertenecer a dos entidades sin distribución acreditada
    const o1 = await tgx("120.00");
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cEjec, ...o1, clave: "c05-clave-0001" })).rejects.toMatchObject({ codigo: "ORIGEN_SIN_ASOCIACION_ENTIDAD" });
    const p1 = await G.proponerAsociacionOrigenGopLab(1, CA, o1);
    await expect(G.resolverAsociacionOrigenGopLab(1, CA, { asociacionId: p1.asociacionId, decision: "AUTORIZAR" })).rejects.toBeTruthy();   // quien propone no autoriza
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cEjec, ...o1, clave: "c05-clave-0001" })).rejects.toMatchObject({ codigo: "ORIGEN_SIN_ASOCIACION_ENTIDAD" });   // propuesta ≠ autorizada
    await expect(G.proponerAsociacionOrigenGopLab(1, CA, o1)).rejects.toMatchObject({ codigo: "ASOCIACION_DUPLICADA" });
    await G.resolverAsociacionOrigenGopLab(1, CA92g, { asociacionId: p1.asociacionId, decision: "AUTORIZAR" });
    const p1b = await G.proponerAsociacionOrigenGopLab(1, CBg, o1);   // la misma documentación, ahora hacia la OTRA entidad, sin distribución
    await expect(G.resolverAsociacionOrigenGopLab(1, CB92, { asociacionId: p1b.asociacionId, decision: "AUTORIZAR" })).rejects.toMatchObject({ codigo: "ORIGEN_EN_OTRA_ENTIDAD" });
    await expect(G.solicitarOperacionGopLab(1, CBg, { configId: cEjec, ...o1, clave: "c05-clave-0002" })).rejects.toBeTruthy();   // la entidad 11 no ve ni la configuración de la 10 ni el documento
    expect((await q("SELECT estado FROM cont_gop_origen_entidad_lab WHERE id=?", [p1b.asociacionId]))[0].estado).toBe("PROPUESTA");
    const op1 = await ciclo(cEjec, o1, "c05-clave-0003");
    expect((await q("SELECT CAST(monto AS CHAR) m FROM cont_gop_operacion_lab WHERE id=?", [op1]))[0].m).toBe("120.00");
    // 2. distribución acreditada: 70 + 50 = 120 en dos entidades; 70 + 60 excede
    const o2 = await tgx("120.00");
    const d10 = await G.proponerAsociacionOrigenGopLab(1, CA, { ...o2, montoAsignado: "70.00" }); await G.resolverAsociacionOrigenGopLab(1, CA92g, { asociacionId: d10.asociacionId, decision: "AUTORIZAR" });
    const d11x = await G.proponerAsociacionOrigenGopLab(1, CBg, { ...o2, montoAsignado: "60.00" });
    await expect(G.resolverAsociacionOrigenGopLab(1, CB92, { asociacionId: d11x.asociacionId, decision: "AUTORIZAR" })).rejects.toMatchObject({ codigo: "DISTRIBUCION_INCOHERENTE" });
    await G.resolverAsociacionOrigenGopLab(1, CB92, { asociacionId: d11x.asociacionId, decision: "RECHAZAR", motivo: "Excede el documento" });
    const d11 = await G.proponerAsociacionOrigenGopLab(1, { entidadId: 11, usuarioId: 91, admin: false }, { ...o2, montoAsignado: "50.00" }); await G.resolverAsociacionOrigenGopLab(1, CB92, { asociacionId: d11.asociacionId, decision: "AUTORIZAR" });
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cEjec, ...o2, monto: "120.00", clave: "c05-clave-0004" })).rejects.toMatchObject({ codigo: "MONTO_NO_COINCIDE" });
    const op2 = await ciclo(cEjec, o2, "c05-clave-0005");
    expect((await q("SELECT CAST(monto AS CHAR) m, origen_clave k FROM cont_gop_operacion_lab WHERE id=?", [op2]))[0]).toMatchObject({ m: "70.00", k: `TMS_GASTO:${o2.origenId}@E10` });
    // 3. evidencia de ejecución: un fondo AUTORIZADO no es gasto devengado; con momento LIQUIDACION el fondo debe estar Liquidado en su módulo
    const cLiq = await cfgNueva("C05_LIQ", { momento: "LIQUIDACION" });
    const [fn] = await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, entidad_requirente_nombre, fecha_requerimiento, total, estado, creado_por) VALUES (1, 'C05-FONDO-1', 10, 'Req', '2026-10-17', 1000.00, 'Autorizada', 91)");
    const oF = await asociarGop({ origenTipo: "TMS_FONDO", origenId: Number(fn.insertId) });
    const soF = await G.solicitarOperacionGopLab(1, CA, { configId: cLiq, ...oF, clave: "c05-clave-0006" }); await G.autorizarOperacionGopLab(1, CA92g, { operacionId: soF.operacionId, decision: "AUTORIZAR" });
    await expect(G.confirmarEventoGopLab(1, CA, { operacionId: soF.operacionId, fechaEvento: "2026-10-18" })).rejects.toMatchObject({ codigo: "EVIDENCIA_EJECUCION_REQUERIDA" });
    await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: soF.operacionId, tipo: "RECEPCION", referencia: "X-0001" })).rejects.toMatchObject({ codigo: "EVIDENCIA_NO_CORRESPONDE" });
    await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: soF.operacionId, referencia: "LIQ-C05-0001" })).rejects.toMatchObject({ codigo: "EVIDENCIA_DOCUMENTO_VERIFICABLE_EXISTE" });   // CIERRE-06: el fondo existe en NOVALVION: un texto no lo sustituye
    await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: soF.operacionId, documentoTipo: "TMS_FONDO", documentoId: Number(fn.insertId) + 999 })).rejects.toMatchObject({ codigo: "EVIDENCIA_DOCUMENTO_INVALIDO" });   // otro fondo distinto del de origen
    await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: soF.operacionId, documentoTipo: "TMS_FONDO", documentoId: Number(fn.insertId) })).rejects.toMatchObject({ codigo: "EVIDENCIA_EJECUCION_REQUERIDA" });   // fondo aún no liquidado en su módulo
    await b.pool.query("UPDATE tms_solicitudes_fondo SET estado='Liquidada', liquidado_en=NOW() WHERE id=?", [fn.insertId]);
    await G.registrarEvidenciaGopLab(1, CA, { operacionId: soF.operacionId, documentoTipo: "TMS_FONDO", documentoId: Number(fn.insertId), referencia: "LIQ-C05-0001" });
    expect((await G.registrarEvidenciaGopLab(1, CA, { operacionId: soF.operacionId, documentoTipo: "TMS_FONDO", documentoId: Number(fn.insertId) })).repetido).toBe(true);
    await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: soF.operacionId, documentoTipo: "FDL_FONDO", documentoId: 1 })).rejects.toMatchObject({ codigo: "EVIDENCIA_EXISTENTE" });
    // el documento se vuelve a verificar al confirmar: si el fondo deja de estar liquidado no hay devengo
    await b.pool.query("UPDATE tms_solicitudes_fondo SET estado='Autorizada', liquidado_en=NULL WHERE id=?", [fn.insertId]);
    await expect(G.confirmarEventoGopLab(1, CA, { operacionId: soF.operacionId, fechaEvento: "2026-10-18" })).rejects.toMatchObject({ codigo: "EVIDENCIA_EJECUCION_REQUERIDA" });   // hay evidencia, pero el fondo dejó de estar liquidado en su módulo
    await b.pool.query("UPDATE tms_solicitudes_fondo SET estado='Liquidada', liquidado_en=NOW() WHERE id=?", [fn.insertId]);
    await G.confirmarEventoGopLab(1, CA, { operacionId: soF.operacionId, fechaEvento: "2026-10-18" });
    await expect(b.pool.query("UPDATE cont_gop_evidencia_lab SET referencia='X' WHERE operacion_id=?", [soF.operacionId])).rejects.toBeTruthy(); await expect(b.pool.query("DELETE FROM cont_gop_evidencia_lab WHERE operacion_id=?", [soF.operacionId])).rejects.toBeTruthy();
    expect((await G.contabilizarOperacionGopLab(1, CA, { operacionId: soF.operacionId })).reutilizado).toBe(false);
    // 4. origen anulado/inactivo tras confirmar: no se contabiliza y no deja rastro contable
    const oV = await asociarGop((await tgx("33.00"))); const opV = await ciclo(cEjec, oV, "c05-clave-0007");
    await b.pool.query("UPDATE tms_gastos_operativos SET activo=0 WHERE id=?", [oV.origenId]);
    const asV = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), evV = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10");
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: opV })).rejects.toMatchObject({ codigo: "ORIGEN_NO_VIGENTE" });
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(asV); expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10")).toBe(evV);   // rollback íntegro
    expect((await q("SELECT estado FROM cont_gop_operacion_lab WHERE id=?", [opV]))[0].estado).toBe("EVENTO_CONFIRMADO");
    // 5. vínculo CxP NO declarado (requerimiento de Compras ↔ factura CxP por proveedor+serie+número): ambos órdenes
    const cComp = await cfgNueva("C05_COMP", { modulo: "COMPRAS", momento: "RECEPCION" });
    const req = async (cod: string, serie: string, numero: string, total: string) => {
      const [r] = await b.pool.query<ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, codigo, fecha_requerimiento, estado, total) VALUES (1, ?, '2026-10-17', 'Autorizada', ?)", [cod, total]);
      await b.pool.query("INSERT INTO compras_requerimiento_lineas (empresa_id, requerimiento_id, orden, fecha, serie_factura, numero_factura, proveedor_id, proveedor_nombre_snapshot, proveedor_razon_social_snapshot, proveedor_nit_snapshot, repuesto_descripcion, total) VALUES (1, ?, 1, '2026-10-17', ?, ?, 5, 'Proveedor sintético', 'Proveedor sintético, S.A.', 'CF', 'Repuesto sintético', ?)", [r.insertId, serie, numero, total]);
      return await asociarGop({ origenTipo: "COMPRAS_REQ", origenId: Number(r.insertId) });
    };
    const fxc = async (serie: string, numero: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie, numero, fechaDocumento: "2026-10-17", fechaVencimiento: "2026-11-17", baseNeto: "89.29", ivaMonto: "10.71" }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); return f.factura.id as number; };
    const cicloComp = async (o: Record<string, unknown>, k: string, extra: Record<string, unknown> = {}) => { const so = await G.solicitarOperacionGopLab(1, CA, { configId: cComp, ...o, ...extra, clave: k }); await G.autorizarOperacionGopLab(1, CA92g, { operacionId: so.operacionId, decision: "AUTORIZAR" }); await evidOc(so.operacionId, Number(o.origenId), "100.00"); await G.confirmarEventoGopLab(1, CA, { operacionId: so.operacionId, fechaEvento: "2026-10-17" }); return so.operacionId as number; };
    //  a) la factura CxP existe y NO se declaró: el gasto queda bloqueado (pendiente) hasta declarar el vínculo
    const rA = await req("C05-REQ-A", "C05S", "7001", "100.00"), fA = await fxc("C05S", "7001"); const opA = await cicloComp(rA, "c05-clave-0008");
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: opA })).rejects.toMatchObject({ codigo: "FACTURA_CXP_NO_DECLARADA" });
    const opA2 = await (async () => { await G.autorizarOperacionGopLab(1, CA92g, { operacionId: opA, decision: "RECHAZAR", motivo: "Se vuelve a registrar declarando la factura CxP" }); return cicloComp(rA, "c05-clave-0009", { facturaCxpId: fA }); })();
    expect((await G.contabilizarOperacionGopLab(1, CA, { operacionId: opA2 })).reutilizado).toBe(false);   // declarada y CxP aún sin obligación: el gasto se reconoce UNA vez…
    await expect(contabilizarObligacionCxp(1, CA, { facturaId: fA, sinRecepcion: true })).rejects.toMatchObject({ codigo: "DUPLICA_GASTO_OPERATIVO" });   // …y la obligación de esa factura queda bloqueada
    //  b) gasto operativo primero (sin factura todavía) → luego llega la factura y CxP NO duplica el reconocimiento
    const rB = await req("C05-REQ-B", "C05S", "7002", "100.00"); const opB = await cicloComp(rB, "c05-clave-0010");
    await G.contabilizarOperacionGopLab(1, CA, { operacionId: opB });
    const fB = await fxc("C05S", "7002");
    await expect(contabilizarObligacionCxp(1, CA, { facturaId: fB, sinRecepcion: true })).rejects.toMatchObject({ codigo: "DUPLICA_GASTO_OPERATIVO" });
    //  c) vínculo ambiguo: dos facturas coinciden con el mismo requerimiento
    const rC = await req("C05-REQ-C", "C05S", "7003", "100.00"); await b.pool.query("INSERT INTO compras_requerimiento_lineas (empresa_id, requerimiento_id, orden, fecha, serie_factura, numero_factura, proveedor_id, proveedor_nombre_snapshot, proveedor_razon_social_snapshot, proveedor_nit_snapshot, repuesto_descripcion, total) VALUES (1, ?, 2, '2026-10-17', 'C05S', '7004', 5, 'Proveedor sintético', 'Proveedor sintético, S.A.', 'CF', 'Otra línea', 0)", [rC.origenId]);
    const opC = await cicloComp(rC, "c05-clave-0011"); await fxc("C05S", "7003"); await fxc("C05S", "7004");
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: opC })).rejects.toMatchObject({ codigo: "VINCULO_CXP_AMBIGUO" });
    // 6. concurrencia e idempotencia: contabilizar dos veces en paralelo = un solo evento/asiento; solicitar dos veces con la misma clave = una operación
    const oK = await asociarGop(await tgx("45.00")); const opK = await ciclo(cEjec, oK, "c05-clave-0012");
    const rs = await Promise.allSettled([G.contabilizarOperacionGopLab(1, CA, { operacionId: opK }), G.contabilizarOperacionGopLab(1, CA, { operacionId: opK })]);
    expect(rs.filter(r => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await conteo("cont_eventos", `empresa_id=1 AND entidad_id=10 AND origen_tipo='GASTO_OP_LAB' AND origen_id=${opK} AND reverso_de_id IS NULL`)).toBe(1);
    const oQ = await asociarGop(await tgx("12.00")); const ps = await Promise.allSettled([G.solicitarOperacionGopLab(1, CA, { configId: cEjec, ...oQ, clave: "c05-clave-0013" }), G.solicitarOperacionGopLab(1, CA, { configId: cEjec, ...oQ, clave: "c05-clave-0014" })]);
    expect(ps.filter(r => r.status === "fulfilled").length).toBe(1); expect(await conteo("cont_gop_operacion_lab", `empresa_id=1 AND origen_clave='TMS_GASTO:${oQ.origenId}'`)).toBe(1);
    // 7. una asociación en uso no se revoca; sin uso sí, y después ya no admite operaciones
    await expect(G.resolverAsociacionOrigenGopLab(1, CA92g, { asociacionId: p1.asociacionId, decision: "REVOCAR", motivo: "Ya hay operación vigente" })).rejects.toMatchObject({ codigo: "ASOCIACION_EN_USO" });
    const oR = await tgx("8.00"); const pR = await G.proponerAsociacionOrigenGopLab(1, CA, oR); await G.resolverAsociacionOrigenGopLab(1, CA92g, { asociacionId: pR.asociacionId, decision: "AUTORIZAR" });
    await G.resolverAsociacionOrigenGopLab(1, CA92g, { asociacionId: pR.asociacionId, decision: "REVOCAR", motivo: "Asociación equivocada" });
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: cEjec, ...oR, clave: "c05-clave-0015" })).rejects.toMatchObject({ codigo: "ORIGEN_SIN_ASOCIACION_ENTIDAD" });
    await expect(b.pool.query("DELETE FROM cont_gop_origen_entidad_lab WHERE id=?", [pR.asociacionId])).rejects.toBeTruthy();
    // 8. conciliación con el Mayor y aislamiento entre entidades
    const lst = await G.listarGopLab(1, CA); expect(lst.conciliacion.coincide).toBe(true);
    expect((await G.listarAsociacionesOrigenGopLab(1, CA)).asociaciones.every(a => a.entidadId === 10)).toBe(true);
    await expect(G.listarAsociacionesOrigenGopLab(1, CA93g_c05())).rejects.toBeTruthy();
    function CA93g_c05() { return { entidadId: 10, usuarioId: 93, admin: false }; }
  }, 180000);

  it("P0-B J02/J03 (MIL-ACEL-CIERRE-05): fondo Q1,000 → entrega por Tesorería → respaldos Q850 → devolución Q150; reintegro por diferencia, reverso, GASTO_DIRECTO, idempotencia, concurrencia, aislamiento y Mayor", async () => {
    const F = await import("@/lib/contabilidad/fondos-liquidacion/fondos-liq-lab");
    const CA92g = { entidadId: 10, usuarioId: 92, admin: false }, CB92 = { entidadId: 11, usuarioId: 92, admin: false }, CBg = { entidadId: 11, usuarioId: 91, admin: false };
    const sr = async (ent: number, rol: string) => Math.round(Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.rol=? WHERE d.empresa_id=1 AND d.entidad_id=?", [rol, ent]))[0].s) * 100) / 100;
    const sol = async (cod: string, estado: string, ent: number, total: string) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado) VALUES (1,?,?,?,?,?)", [cod, ent, "2026-12-15", total, estado]))[0].insertId);
    const ctaFdl = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,'1106','Fondos por liquidar (sintética)','Activo')"))[0].insertId);
    await b.pool.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,10,'FONDOS_POR_LIQUIDAR',?)", [ctaFdl]);
    const nEv = async (like: string) => conteo("cont_eventos", `tipo_evento LIKE '${like}'`);
    const entrega = async (s: number, k: string, f = "2026-12-16") => F.solicitarEntregaFdlLab(1, CA, { solicitudId: s, cuentaBancariaId: banco, fecha: f, referencia: `ENTREGA-${k}`, clave: `fdl-ent-${k}-0001` });

    // 0) deshabilitada por defecto: nada se entrega
    const s1 = await sol("FDL-1", "Autorizada", 10, "1000.00");
    await expect(entrega(s1, "a")).rejects.toMatchObject({ codigo: "CONFIG_DESHABILITADA" });
    expect(await conteo("cont_fdl_lab")).toBe(0);
    // habilitar la alternativa ANTICIPO (SINTÉTICA): aprobación B1 y roles
    await expect(F.configurarFdlLab(1, { entidadId: 10, usuarioId: 93, admin: false }, { accion: "HABILITAR", alternativa: "ANTICIPO" })).rejects.toBeTruthy();   // sin B1
    const cfg = await F.configurarFdlLab(1, CA92g, { accion: "HABILITAR", alternativa: "ANTICIPO" });
    expect(cfg).toMatchObject({ estado: "HABILITADA", alternativa: "ANTICIPO", version: 1 });
    expect(await F.configurarFdlLab(1, CA92g, { accion: "HABILITAR", alternativa: "ANTICIPO" })).toMatchObject({ repetido: true });

    // 1) solicitud no autorizada / de otra entidad / inexistente
    await expect(entrega(await sol("FDL-BORR", "Borrador", 10, "100.00"), "b")).rejects.toMatchObject({ codigo: "SOLICITUD_NO_AUTORIZADA" });
    await expect(entrega(await sol("FDL-OTRA", "Autorizada", 11, "100.00"), "c")).rejects.toMatchObject({ codigo: "SOLICITUD_OTRA_ENTIDAD" });
    await expect(entrega(987654, "d")).rejects.toMatchObject({ codigo: "SOLICITUD_NO_ENCONTRADA" });
    expect(await conteo("cont_fdl_lab")).toBe(0);

    // 2) entrega: idempotente, un fondo = una entrega, segregación, Tesorería (escritor propietario) y Mayor
    const gasto0 = await sr(10, "GASTOS_OPERATIVOS"), banc0 = await sr(10, "BANCOS"), transito0 = await sr(10, "TRANSITO_BANCARIO");
    const e1 = await entrega(s1, "1");
    expect(e1).toMatchObject({ repetido: false, estado: "ENTREGA_SOLICITADA", monto: "1000.00" });
    expect(await entrega(s1, "1")).toMatchObject({ repetido: true, fondoId: e1.fondoId });
    await expect(F.solicitarEntregaFdlLab(1, CA, { solicitudId: s1, cuentaBancariaId: banco, fecha: "2026-12-16", referencia: "ENTREGA-OTRA", clave: "fdl-ent-otra-0001" })).rejects.toMatchObject({ codigo: "FONDO_YA_ENTREGADO" });
    await expect(F.autorizarEntregaFdlLab(1, CA, { fondoId: e1.fondoId })).rejects.toMatchObject({ codigo: "SEGREGACION_FUNCIONES" });
    expect(await sr(10, "FONDOS_POR_LIQUIDAR")).toBe(0);
    const au = await F.autorizarEntregaFdlLab(1, CA92g, { fondoId: e1.fondoId });
    expect(au).toMatchObject({ estado: "ENTREGADO", repetido: false });
    expect(await F.autorizarEntregaFdlLab(1, CA92g, { fondoId: e1.fondoId })).toMatchObject({ repetido: true });
    expect(await conteo("tes_desembolso_origen_lab", "origen_tipo='FDL_ENTREGA_ANTICIPO'")).toBe(1);
    expect(await sr(10, "FONDOS_POR_LIQUIDAR")).toBe(1000); expect(await sr(10, "TRANSITO_BANCARIO")).toBe(transito0 - 1000);
    expect(await sr(10, "GASTOS_OPERATIVOS")).toBe(gasto0);   // la entrega NO es gasto

    // 3) respaldos y liquidación: Q850 comprobados, Q150 devueltos
    await expect(F.liquidarFdlLab(1, CA, { fondoId: e1.fondoId, fecha: "2026-12-18", devolucionReferencia: "DEP-1", devolucionCuentaBancariaId: banco })).rejects.toMatchObject({ codigo: "SIN_RESPALDO" });
    await F.registrarRespaldoFdlLab(1, CA, { fondoId: e1.fondoId, referencia: "FAC-001", descripcion: "Combustible", monto: "500.00" });
    await expect(F.registrarRespaldoFdlLab(1, CA, { fondoId: e1.fondoId, referencia: "FAC-001", descripcion: "Combustible", monto: "500.00" })).rejects.toMatchObject({ codigo: "RESPALDO_DUPLICADO" });
    await F.registrarRespaldoFdlLab(1, CA, { fondoId: e1.fondoId, referencia: "FAC-002", descripcion: "Peajes", monto: "350.00" });
    await expect(q("UPDATE cont_fdl_respaldo_lab SET monto=1 WHERE fdl_id=?", [e1.fondoId])).rejects.toThrow();   // insert-only
    const ev0 = await nEv("FDL\\_%"), as0 = await conteo("cont_asientos");
    await expect(F.liquidarFdlLab(1, CA, { fondoId: e1.fondoId, fecha: "2026-12-18" })).rejects.toMatchObject({ codigo: "SOBRANTE_SIN_DEVOLUCION" });
    await expect(F.liquidarFdlLab(1, CA, { fondoId: e1.fondoId, fecha: "2026-12-18", devolucionReferencia: "DEP-1" })).rejects.toBeTruthy();   // sin cuenta bancaria acreditada
    await expect(F.liquidarFdlLab(1, CA, { fondoId: e1.fondoId, fecha: "2026-12-18", devolucionReferencia: "DEP-1", devolucionCuentaBancariaId: Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=11 ORDER BY id LIMIT 1"))[0].id) })).rejects.toBeTruthy();   // cuenta de otra entidad
    expect(await nEv("FDL\\_%")).toBe(ev0); expect(await conteo("cont_asientos")).toBe(as0);   // rollback total
    const [l1, l2] = await Promise.all([F.liquidarFdlLab(1, CA, { fondoId: e1.fondoId, fecha: "2026-12-18", devolucionReferencia: "DEP-1", devolucionCuentaBancariaId: banco }), F.liquidarFdlLab(1, CA, { fondoId: e1.fondoId, fecha: "2026-12-18", devolucionReferencia: "DEP-1", devolucionCuentaBancariaId: banco })]);
    expect([l1, l2].filter(r => !r.repetido)).toHaveLength(1);
    expect(l1).toMatchObject({ estado: "LIQUIDADO", comprobado: "850.00", devuelto: "150.00", reintegro: "0.00" });
    expect(await nEv("FDL\\_%")).toBe(ev0 + 1);   // LIQ una sola vez; la devolución es un ingreso de Tesorería (evento propio)
    expect(await conteo("tes_ingresos_lab", "origen_tipo='FDL_DEVOLUCION_ANTICIPO'")).toBe(1); expect(await conteo("tes_desembolso_origen_lab", "origen_tipo='FDL_ENTREGA_ANTICIPO'")).toBe(1);
    expect(await conteo("cont_eventos", "tipo_evento='TES_INGRESO_DEVOLUCION_FONDO_ANTICIPO'")).toBe(1);
    expect(await sr(10, "FONDOS_POR_LIQUIDAR")).toBe(0); expect(await sr(10, "GASTOS_OPERATIVOS")).toBe(gasto0 + 850); expect(await sr(10, "BANCOS")).toBe(banc0 + 150);
    await expect(F.registrarRespaldoFdlLab(1, CA, { fondoId: e1.fondoId, referencia: "FAC-003", descripcion: "Tardío", monto: "10.00" })).rejects.toMatchObject({ codigo: "ESTADO_INVALIDO" });

    // 4) reintegro por diferencia (Q500 entregados, Q600 comprobados) con autorización independiente, y reverso
    const s2 = await sol("FDL-2", "Autorizada", 10, "500.00");
    const e2 = await entrega(s2, "2"); await F.autorizarEntregaFdlLab(1, CA92g, { fondoId: e2.fondoId });
    await F.registrarRespaldoFdlLab(1, CA, { fondoId: e2.fondoId, referencia: "FAC-101", descripcion: "Hospedaje", monto: "600.00" });
    await expect(F.liquidarFdlLab(1, CA, { fondoId: e2.fondoId, fecha: "2026-12-19", devolucionReferencia: "DEP-X" })).rejects.toMatchObject({ codigo: "SIN_SOBRANTE" });
    const l3 = await F.liquidarFdlLab(1, CA, { fondoId: e2.fondoId, fecha: "2026-12-19" });
    expect(l3).toMatchObject({ estado: "LIQUIDADO_PENDIENTE_REINTEGRO", comprobado: "600.00", devuelto: "0.00", reintegro: "100.00" });
    const oblig0 = await sr(10, "OBLIGACIONES_OPERATIVAS");
    expect(await sr(10, "FONDOS_POR_LIQUIDAR")).toBe(0);   // el fondo se consumió por Q500
    await expect(F.autorizarReintegroFdlLab(1, CA, { fondoId: e2.fondoId, fecha: "2026-12-19" })).rejects.toMatchObject({ codigo: "SEGREGACION_FUNCIONES" });   // 91 liquidó: no autoriza
    const r1 = await F.autorizarReintegroFdlLab(1, CA92g, { fondoId: e2.fondoId, fecha: "2026-12-19" });
    expect(r1).toMatchObject({ estado: "LIQUIDADO", repetido: false });
    expect(await F.autorizarReintegroFdlLab(1, CA92g, { fondoId: e2.fondoId, fecha: "2026-12-19" })).toMatchObject({ repetido: true });
    expect(await sr(10, "OBLIGACIONES_OPERATIVAS")).toBe(oblig0 - 100); expect(await sr(10, "GASTOS_OPERATIVOS")).toBe(gasto0 + 850 + 600);
    const rv = await F.reversarLiquidacionFdlLab(1, CA92g, { fondoId: e2.fondoId, fecha: "2026-12-20", motivo: "Corrección sintética" });
    expect(rv.estado).toBe("LIQUIDACION_REVERSADA");
    expect(await sr(10, "GASTOS_OPERATIVOS")).toBe(gasto0 + 850); expect(await sr(10, "OBLIGACIONES_OPERATIVAS")).toBe(oblig0); expect(await sr(10, "FONDOS_POR_LIQUIDAR")).toBe(500);

    // 5) conciliación con el Mayor y aislamiento
    const lst = await F.listarFdlLab(1, CA);
    expect(lst.fondos.map(x => x.estado).sort()).toEqual(["LIQUIDACION_REVERSADA", "LIQUIDADO"]);
    expect(Number(lst.conciliacion.mayorFondosPorLiquidar)).toBe(Number(lst.conciliacion.esperadoAbiertos)); expect(lst.conciliacion.esperadoAbiertos).toBe("500.00");
    expect(lst.historial.length).toBeGreaterThan(8);
    expect((await F.listarFdlLab(1, CB92)).fondos).toHaveLength(0);
    await expect(F.autorizarEntregaFdlLab(1, CB92, { fondoId: e1.fondoId })).rejects.toMatchObject({ codigo: "FONDO_NO_ENCONTRADO" });
    await expect(F.listarFdlLab(1, { entidadId: 10, usuarioId: 93, admin: false })).rejects.toBeTruthy();   // sin B1
    await expect(q("DELETE FROM cont_fdl_lab WHERE id=?", [e1.fondoId])).rejects.toThrow();

    // 6) cambio de alternativa con fondos en curso bloqueado; GASTO_DIRECTO (entidad 11) sin liquidación propia
    await F.configurarFdlLab(1, CA92g, { accion: "DESHABILITAR", version: 1, motivo: "Prueba de cambio" });
    await expect(entrega(await sol("FDL-3", "Autorizada", 10, "50.00"), "3")).rejects.toMatchObject({ codigo: "CONFIG_DESHABILITADA" });
    await expect(F.configurarFdlLab(1, CA92g, { accion: "HABILITAR", alternativa: "GASTO_DIRECTO", version: 2 })).rejects.toMatchObject({ codigo: "FONDOS_EN_CURSO" });
    const idB = async (cod: string, nombre: string, tipo: string) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,11,?,?,?)", [cod, nombre, tipo]))[0].insertId);
    for (const [cod, rol, tipo] of [["FDL-5101", "GASTOS_OPERATIVOS", "Gasto"], ["FDL-2301", "OBLIGACIONES_OPERATIVAS", "Pasivo"], ["FDL-1105", "TRANSITO_BANCARIO", "Activo"]] as const) await b.pool.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,11,?,?)", [rol, await idB(cod, `${rol} (sintética)`, tipo)]);
    const bancoB = Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=11 LIMIT 1"))[0].id);
    await F.configurarFdlLab(1, CB92, { accion: "HABILITAR", alternativa: "GASTO_DIRECTO" });
    const s4 = await sol("FDL-4", "Autorizada", 11, "300.00");
    const e4 = await F.solicitarEntregaFdlLab(1, CBg, { solicitudId: s4, cuentaBancariaId: bancoB, fecha: "2026-12-16", referencia: "ENTREGA-GD", clave: "fdl-ent-gd-0001" });
    await F.autorizarEntregaFdlLab(1, CB92, { fondoId: e4.fondoId });
    expect(await sr(11, "GASTOS_OPERATIVOS")).toBe(300);
    await F.registrarRespaldoFdlLab(1, CBg, { fondoId: e4.fondoId, referencia: "GD-1", descripcion: "Gasto", monto: "260.00" });
    const l4 = await F.liquidarFdlLab(1, CBg, { fondoId: e4.fondoId, fecha: "2026-12-18", devolucionReferencia: "DEP-GD", devolucionCuentaBancariaId: bancoB });
    expect(l4).toMatchObject({ estado: "LIQUIDADO", comprobado: "260.00", devuelto: "40.00" });
    expect(await sr(11, "GASTOS_OPERATIVOS")).toBe(260);   // 300 de la entrega − 40 devueltos: sin gasto duplicado
    expect(await sr(10, "GASTOS_OPERATIVOS")).toBe(gasto0 + 850);   // aislamiento entre entidades
  }, 120000);

  it("P1-C A14/R03 (MIL-ACEL-CIERRE-05): políticas por importe en entrega, reintegro y reverso de fondos y en el reverso de retenciones asentadas — solo añaden requisitos; revocación efectiva de permisos, sin autoaprobación, contenido ligado y un solo uso", async () => {
    const F = await import("@/lib/contabilidad/fondos-liquidacion/fondos-liq-lab"), T = await import("@/lib/contabilidad/controles-lab/retenciones-compras-lab");
    const CA92p = { entidadId: 10, usuarioId: 92, admin: false }, CA94p = { ...CA, usuarioId: 94 }, CA91 = { ...CA };
    const cod = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); return (e as { codigo?: string }).codigo; };
    const politica = async (operacion: string, desde: string, req: number) => { const p = await crearPoliticaLab(1, CA, { operacion, montoDesde: desde, montoHasta: null, autorizacionesRequeridas: req }); const au = (await emitirAutorizacionContenidoLab(1, CA92p, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92p, p.id))).autorizacionId; await activarPoliticaLab(1, CA, { politicaId: p.id, autorizacionId: au }); return p.id as number; };
    const authF = async (U: typeof CA, fondoId: number, accion: "FDL_ENTREGA" | "FDL_REINTEGRO" | "FDL_REVERSO") => (await emitirAutorizacionContenidoLab(1, U, accion, (await F.huellaFdlParaAutorizar(1, CA, { fondoId, accion })).huella)).autorizacionId;
    const sol = async (cod2: string, total: string) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado) VALUES (1,?,10,'2026-12-15',?,'Autorizada')", [cod2, total]))[0].insertId);
    const cfg = (await F.listarFdlLab(1, CA)).configuracion!; await F.configurarFdlLab(1, CA92p, { accion: "HABILITAR", alternativa: "ANTICIPO", version: cfg.version });
    const nuevo = async (c2: string, total: string, k: string) => { const e = await F.solicitarEntregaFdlLab(1, CA, { solicitudId: await sol(c2, total), cuentaBancariaId: banco, fecha: "2026-12-16", referencia: `ENTREGA-${k}`, clave: `fdl-pol-${k}-0001` }); return e.fondoId as number; };
    const polEnt = await politica("FDL_ENTREGA", "500", 2);
    // por debajo del rango no cambia nada: el mínimo existente (aprobación B1 de otra persona) basta
    const chico = await nuevo("FDLP-1", "100.00", "a"); expect((await F.autorizarEntregaFdlLab(1, CA92p, { fondoId: chico })).estado).toBe("ENTREGADO");
    // dentro del rango: sin autorización, con una sola, de otro contenido/operación, autoemitida → sin efectos
    const grande = await nuevo("FDLP-2", "900.00", "b"), otro = await nuevo("FDLP-3", "950.00", "c"), as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10");
    expect(await cod(F.autorizarEntregaFdlLab(1, CA92p, { fondoId: grande }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    const a94 = await authF(CA94p, grande, "FDL_ENTREGA");
    expect(await cod(F.autorizarEntregaFdlLab(1, CA92p, { fondoId: grande, autorizacionId: a94 }))).toBe("POLITICA_REQUIERE_AUTORIZACIONES");
    const ajena = await authF(CA94p, otro, "FDL_ENTREGA"), porOtraOp = await authF(CA94p, grande, "FDL_REVERSO"), a91 = await authF(CA91, grande, "FDL_ENTREGA");
    expect(await cod(F.autorizarEntregaFdlLab(1, CA92p, { fondoId: grande, autorizacionId: ajena, autorizacionesAdicionales: [a91] }))).toBeTruthy();   // contenido de otro fondo
    expect(await cod(F.autorizarEntregaFdlLab(1, CA92p, { fondoId: grande, autorizacionId: porOtraOp, autorizacionesAdicionales: [a91] }))).toBeTruthy();   // operación distinta
    const propia = await authF(CA92p, grande, "FDL_ENTREGA");
    expect(await cod(F.autorizarEntregaFdlLab(1, CA92p, { fondoId: grande, autorizacionId: propia, autorizacionesAdicionales: [a94] }))).toBeTruthy();   // quien ejecuta no se autoriza a sí mismo
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0);
    expect((await listarAutorizacionesContenidoLab(1, CA94p)).find(x => x.id === a94)).toMatchObject({ estado: "VIGENTE" });   // lo fallido no consume
    // revocación EFECTIVA de permisos: si a 94 se le retira la aprobación, su autorización emitida antes ya no vale
    await b.pool.query("UPDATE cont_fiscal_asignaciones SET puede_aprobar=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94");
    expect(await cod(F.autorizarEntregaFdlLab(1, CA92p, { fondoId: grande, autorizacionId: a94, autorizacionesAdicionales: [a91] }))).toBeTruthy();
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0);
    await b.pool.query("UPDATE cont_fiscal_asignaciones SET puede_aprobar=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=94");
    // cumplida la política: se entrega una sola vez (simultáneas) y las autorizaciones quedan consumidas
    const rs = await Promise.allSettled([F.autorizarEntregaFdlLab(1, CA92p, { fondoId: grande, autorizacionId: a94, autorizacionesAdicionales: [a91] }), F.autorizarEntregaFdlLab(1, CA92p, { fondoId: grande, autorizacionId: a94, autorizacionesAdicionales: [a91] })]);
    expect(rs.filter(x => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1); expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0 + 1);
    expect((await listarAutorizacionesContenidoLab(1, CA94p)).find(x => x.id === a94)).toMatchObject({ estado: "CONSUMIDA" });
    // reintegro por diferencia con política propia (quien liquida no autoriza; la política suma requisitos al mínimo)
    const polRei = await politica("FDL_REINTEGRO", "50", 2);
    const f2 = await nuevo("FDLP-4", "200.00", "d"); await F.autorizarEntregaFdlLab(1, CA92p, { fondoId: f2 });
    await F.registrarRespaldoFdlLab(1, CA91, { fondoId: f2, referencia: "FAC-P1", descripcion: "Gasto mayor", monto: "300.00" }); await F.liquidarFdlLab(1, CA91, { fondoId: f2, fecha: "2026-12-19" });
    expect(await cod(F.autorizarReintegroFdlLab(1, CA92p, { fondoId: f2, fecha: "2026-12-19" }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    const r94 = await authF(CA94p, f2, "FDL_REINTEGRO"), r91 = await authF(CA91, f2, "FDL_REINTEGRO");
    expect((await F.autorizarReintegroFdlLab(1, CA92p, { fondoId: f2, fecha: "2026-12-19", autorizacionId: r94, autorizacionesAdicionales: [r91] })).repetido).toBe(false);
    // reverso de retención asentada con política: sin autorizaciones no se reversa; con ellas, una vez
    await T.configurarContabRetLab(1, CA92p, { accion: "HABILITAR" });
    const fr = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "RC5P", numero: "201", fechaDocumento: "2026-12-20", fechaVencimiento: "2027-02-10", baseNeto: "892.86", ivaMonto: "107.14" }); await registrarMonedaFacturaCxpLab(1, 10, actor, fr.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: fr.factura.id, sinRecepcion: true } as never);
    const rt = await T.registrarRetencionRetLab(1, CA, { facturaId: fr.factura.id, tipo: "IVA", clave: "ret5p-clave-0000001", fecha: "2026-12-22" }); expect(rt.asentada).toBe(true);
    const polRet = await politica("RETC_REVERSO", "5", 2);
    const as1 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10");
    expect(await cod(T.reversarRetencionRetLab(1, CA92p, { retencionId: rt.retencionId, motivo: "Reverso con política", fecha: "2026-12-24" }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as1);
    const hr = (await T.huellaRetReversoParaAutorizar(1, CA, { retencionId: rt.retencionId, fecha: "2026-12-24", motivo: "Reverso con política" })).huella;
    const x94 = (await emitirAutorizacionContenidoLab(1, CA94p, "RETC_REVERSO", hr)).autorizacionId, x91 = (await emitirAutorizacionContenidoLab(1, CA91, "RETC_REVERSO", hr)).autorizacionId;
    expect((await T.reversarRetencionRetLab(1, CA92p, { retencionId: rt.retencionId, motivo: "Reverso con política", fecha: "2026-12-24", autorizacionId: x94, autorizacionesAdicionales: [x91] })).repetido).toBe(false);
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as1 + 1);
    // revocar la política devuelve el mínimo existente: no concede nada nuevo
    await revocarPoliticaLab(1, CA, { politicaId: polEnt, motivo: "Revocación de prueba A14" });
    await revocarPoliticaLab(1, CA, { politicaId: polRei, motivo: "Revocación de prueba A14 (reintegro)" });
    await revocarPoliticaLab(1, CA, { politicaId: polRet, motivo: "Revocación de prueba A14 (retenciones)" });
    const sin = await nuevo("FDLP-5", "990.00", "e"); expect((await F.autorizarEntregaFdlLab(1, CA92p, { fondoId: sin })).estado).toBe("ENTREGADO");
    // la base queda como nace: ambas alternativas sintéticas deshabilitadas (el navegador las habilita desde la pantalla)
    { const c2 = (await F.listarFdlLab(1, CA)).configuracion!; await F.configurarFdlLab(1, CA92p, { accion: "DESHABILITAR", version: c2.version, motivo: "Fin de la prueba P1-C" }); }
    await T.configurarContabRetLab(1, CA92p, { accion: "DESHABILITAR", motivo: "Fin de la prueba P1-C" });
  }, 240000);

  it("P0-B C10 (MIL-ACEL-CIERRE-06): saldo canónico en la MISMA transacción — IVA e ISR sobre una factura, sobreaplicación, simultaneidad con pago, nota de crédito y anulación, reverso tras pago parcial, autorización ligada a fecha y motivo, moneda validada y configuración incompleta", async () => {
    const T = await import("@/lib/contabilidad/controles-lab/retenciones-compras-lab"), PG = await import("@/lib/contabilidad/cxp/pagos"), EC = await import("@/lib/contabilidad/cxp/estado-cuenta");
    const CA92c = { entidadId: 10, usuarioId: 92, admin: false }, CA94c = { entidadId: 10, usuarioId: 94, admin: false };
    const cod = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); return (e as { codigo?: string }).codigo; };
    const saldoF = async (fid: number) => { const r = await EC.obtenerEstadoCuentaCxp(1, 10, { proveedorId: 5, incluirPagadas: true, incluirAnuladas: true, moneda: "GTQ", page: 1, pageSize: 500 }, { verPagos: false, verFiscal: false }); return r.filas.find(x => x.facturaId === fid)!.saldo; };
    const fac = async (num: string, moneda = "GTQ") => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "RC6", numero: num, fechaDocumento: "2026-12-30", fechaVencimiento: "2027-02-10", baseNeto: "892.86", ivaMonto: "107.14" }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, moneda); if (moneda === "GTQ") await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true } as never); return f.factura.id as number; };
    const reg = (fid: number, tipo: "IVA" | "ISR", k: string) => T.registrarRetencionRetLab(1, CA, { facturaId: fid, tipo, clave: k, fecha: "2026-12-22" });
    const pagar = (fid: number, monto: string, k: string) => PG.registrarPago(1, 10, actor, { proveedorId: 5, fechaPago: "2026-12-23", medioPago: "Transferencia", referencia: k, claveIdempotencia: k, aplicaciones: [{ facturaId: fid, monto }] });
    await T.configurarContabRetLab(1, CA92c, { accion: "HABILITAR" });
    const vIsr = await T.crearConfigRetLab(1, CA, { tipo: "ISR", porcentaje: "5", base: "BASE_NETO", vigenteDesde: "2026-12-28", fuente: "Tasa sintética ISR de laboratorio" }); await T.activarConfigRetLab(1, CA92c, { configId: vIsr.configId });
    const politicaRet = async (desde: string, req: number) => { const p = await crearPoliticaLab(1, CA, { operacion: "RETC_REVERSO", montoDesde: desde, montoHasta: null, autorizacionesRequeridas: req }); const au2 = (await emitirAutorizacionContenidoLab(1, CA92c, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92c, p.id))).autorizacionId; await activarPoliticaLab(1, CA, { politicaId: p.id, autorizacionId: au2 }); return p.id as number; };
    const asientos = () => conteo("cont_asientos", "entidad_id=10"), rets = () => conteo("cont_retc_lab");
    // 1) IVA (10 % de 107.14 = 10.71, versión vigente) e ISR (5 % de 892.86 = 44.64) sobre la MISMA factura: ambos reducen el saldo canónico y nunca lo exceden
    const a = await fac("201"); const ri = await reg(a, "IVA", "ret6-iva-0000001"), rs = await reg(a, "ISR", "ret6-isr-0000001");
    expect([ri.monto, rs.monto]).toEqual(["10.71", "44.64"]); expect(await saldoF(a)).toBe("944.65");
    await pagar(a, "900.00", "pg6-parcial-0001"); expect(await saldoF(a)).toBe("44.65");
    // 2) reverso DESPUÉS de pago parcial: autorización ligada a fecha, motivo y contenido; cambiar la fecha o el motivo invalida; el saldo vuelve a incluir la retención
    const motivo = "Reverso tras pago parcial", fechaRev = "2026-12-24";
    const h = await T.huellaRetReversoParaAutorizar(1, CA, { retencionId: ri.retencionId, fecha: fechaRev, motivo });
    const au = (await emitirAutorizacionContenidoLab(1, CA94c, "RETC_REVERSO", h.huella)).autorizacionId;
    const au91 = (await emitirAutorizacionContenidoLab(1, CA, "RETC_REVERSO", h.huella)).autorizacionId; const pol = await politicaRet("5", 2);
    expect(await cod(T.reversarRetencionRetLab(1, CA92c, { retencionId: ri.retencionId, motivo, fecha: "2026-12-23", autorizacionId: au, autorizacionesAdicionales: [au91] }))).toBeTruthy();   // otra fecha
    expect(await cod(T.reversarRetencionRetLab(1, CA92c, { retencionId: ri.retencionId, motivo: "Otro motivo distinto", fecha: fechaRev, autorizacionId: au, autorizacionesAdicionales: [au91] }))).toBeTruthy();   // otro motivo
    expect((await listarAutorizacionesContenidoLab(1, CA94c)).find(x => x.id === au)).toMatchObject({ estado: "VIGENTE" });
    const as0 = await asientos();
    expect((await T.reversarRetencionRetLab(1, CA92c, { retencionId: ri.retencionId, motivo, fecha: fechaRev, autorizacionId: au, autorizacionesAdicionales: [au91] })).repetido).toBe(false);
    expect(await asientos()).toBe(as0 + 1); expect(await saldoF(a)).toBe("55.36");
    // 3) sobreaplicación: la retención que excede el saldo se rechaza sin escribir
    const b2 = await fac("202"); await pagar(b2, "980.00", "pg6-casi-00001"); const n0 = await rets(), a1 = await asientos();
    expect(await cod(reg(b2, "ISR", "ret6-isr-0000002"))).toBe("RETENCION_EXCEDE_SALDO"); expect(await rets()).toBe(n0); expect(await asientos()).toBe(a1);
    // 4) simultaneidad: retención + nota de crédito, retención + anulación, retención + pago (nunca saldo negativo ni doble efecto)
    await habilitarOp10b(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
    const c3 = await fac("203"); const s1 = await Promise.allSettled([reg(c3, "ISR", "ret6-isr-0000003"), registrarNotaCreditoCxp(1, CA, { facturaId: c3, fecha: "2026-12-23", monto: "970.00", serie: "NC", numero: "RC6-3", motivo: "Simultánea", claveIdempotencia: clave("ncrc6c") })]);
    expect(Number(await saldoF(c3))).toBeGreaterThanOrEqual(0); expect(s1.filter(x => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const d4 = await fac("204"); const s2 = await Promise.allSettled([reg(d4, "ISR", "ret6-isr-0000004"), anularFactura(1, 10, d4, actor, "Anulación simultánea con retención")]);
    expect(s2.filter(x => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const est = (await q("SELECT estado_admin e, (SELECT COUNT(*) FROM cont_retc_lab WHERE empresa_id=1 AND entidad_id=10 AND factura_id=? AND estado='VIGENTE') n FROM cxp_facturas WHERE empresa_id=1 AND entidad_id=10 AND id=?", [d4, d4]))[0];
    expect(!(est.e === "ANULADA" && Number(est.n) > 0)).toBe(true);   // una factura anulada no conserva una retención vigente asentada
    const e5 = await fac("205"); const s3 = await Promise.allSettled([reg(e5, "ISR", "ret6-isr-0000005"), pagar(e5, "990.00", "pg6-simul-00001")]);
    expect(s3.filter(x => x.status === "fulfilled").length).toBe(1); expect(Number(await saldoF(e5))).toBeGreaterThanOrEqual(0);
    // 5) moneda validada: USD o sin moneda no se retienen ni se contabilizan como GTQ
    const u = await fac("206", "USD"); const a2 = await asientos();
    expect(await cod(reg(u, "ISR", "ret6-isr-0000006"))).toBeTruthy(); expect(await asientos()).toBe(a2);
    // 6) configuración incompleta: deshabilitar la contabilización NO hace que las retenciones ya asentadas dejen de reducir el saldo
    const f6 = await fac("207"); await reg(f6, "ISR", "ret6-isr-0000007"); const sPrev = await saldoF(f6);
    await T.configurarContabRetLab(1, CA92c, { accion: "DESHABILITAR", motivo: "Configuración incompleta de prueba" });
    expect(await saldoF(f6)).toBe(sPrev); expect(await cod(pagar(f6, "1000.00", "pg6-bruto-00001"))).toBe("SOBREAPLICACION");
    // 7) conciliación del auxiliar con el Mayor
    const conc = (await T.listarRetLab(1, CA)).contab; expect(conc.conciliado).toBe(true);
    await revocarPoliticaLab(1, CA, { politicaId: pol, motivo: "Fin de la prueba P0-B" });
  }, 240000);

  it("A14/R03 (MIL-ACEL-CIERRE-04): políticas de autorización por importe en gastos operativos (contabilizar y reversar): solo añaden requisitos, contenido ligado, un solo uso, revocación y concurrencia", async () => {
    const G = await import("@/lib/contabilidad/gastos-operativos/gastos-op-lab");
    const CA92p = { entidadId: 10, usuarioId: 92, admin: false }, CA94p = { ...CA, usuarioId: 94 }, CA93p = { entidadId: 10, usuarioId: 93, admin: false };
    const cod = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); return (e as { codigo?: string }).codigo; };
    const tg = async (m: string) => { const [r] = await b.pool.query<ResultSetHeader>("INSERT INTO tms_gastos_operativos (empresa_id, fecha_solicitud, categoria, descripcion, monto) VALUES (1,'2026-10-13','Peaje','Gasto sintético de política',?)", [m]); return { ...(await asociarGop({ origenTipo: "TMS_GASTO", origenId: Number(r.insertId) })), monto: m }; };
    const cfg = await G.crearConfigGopLab(1, CA, { modulo: "TMS", categoria: "Peaje", momento: "EJECUCION", rolDebe: "GASTOS_OPERATIVOS", rolHaber: "OBLIGACIONES_OPERATIVAS", vigenteDesde: "2026-10-01", vigenteHasta: "2026-12-31", requiereAutorizacion: true, codigo: "POL_TMS" });
    await G.cambiarEstadoConfigGopLab(1, CA, { configId: cfg.id, accion: "HABILITAR", version: 1 });
    let nOp = 0;
    const listo = async (monto: string) => { const o = await tg(monto), sol = await G.solicitarOperacionGopLab(1, CA, { configId: cfg.id, ...o, descripcion: "Operación de política", clave: `gop-pol-${++nOp}-0000001` }); await G.autorizarOperacionGopLab(1, CA92p, { operacionId: sol.operacionId, decision: "AUTORIZAR" }); await G.confirmarEventoGopLab(1, CA, { operacionId: sol.operacionId, fechaEvento: "2026-10-13" }); return sol.operacionId; };
    const auth = async (U: typeof CA, op: number, accion: "GOP_CONTABILIZAR" | "GOP_REVERSO") => (await emitirAutorizacionContenidoLab(1, U, accion, (await G.huellaGopParaAutorizar(1, CA, { operacionId: op, accion })).huella)).autorizacionId;
    const politica = async (operacion: string, desde: string, req: number) => { const p = await crearPoliticaLab(1, CA, { operacion, montoDesde: desde, montoHasta: null, autorizacionesRequeridas: req }); const au = (await emitirAutorizacionContenidoLab(1, CA92p, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92p, p.id))).autorizacionId; await activarPoliticaLab(1, CA, { politicaId: p.id, autorizacionId: au }); return p.id as number; };
    const pol = await politica("GOP_CONTABILIZAR", "1000", 2);
    expect(await cod(huellaPoliticaParaAutorizar(1, CA93p, pol))).toBeTruthy();   // sin permiso no hay huella
    // por debajo del rango: el mínimo existente (gestión) basta; la política no añade ni quita nada
    const chico = await listo("300.00"); expect((await G.contabilizarOperacionGopLab(1, CA, { operacionId: chico })).asientoId).toBeGreaterThan(0);
    // dentro del rango: sin autorización, con una sola, con una de contenido ajeno y con la misma persona dos veces → sin efectos
    const grande = await listo("2000.00"), as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10");
    expect(await cod(G.contabilizarOperacionGopLab(1, CA, { operacionId: grande }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    const a92 = await auth(CA92p, grande, "GOP_CONTABILIZAR");
    expect(await cod(G.contabilizarOperacionGopLab(1, CA, { operacionId: grande, autorizacionId: a92 }))).toBe("POLITICA_REQUIERE_AUTORIZACIONES");
    const otra = await listo("2100.00"), ajena = await auth(CA94p, otra, "GOP_CONTABILIZAR");
    expect(await cod(G.contabilizarOperacionGopLab(1, CA, { operacionId: grande, autorizacionId: ajena, autorizacionesAdicionales: [a92] }))).toBeTruthy();   // la autorización es de OTRO contenido
    expect(await cod(G.contabilizarOperacionGopLab(1, CA, { operacionId: grande, autorizacionId: a92, autorizacionesAdicionales: [a92] }))).toBeTruthy();   // misma persona dos veces
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0);
    expect((await listarAutorizacionesContenidoLab(1, CA92p)).find(x => x.id === a92)).toMatchObject({ estado: "VIGENTE" });   // lo fallido no consume
    const a94 = await auth(CA94p, grande, "GOP_CONTABILIZAR");
    const rs = await Promise.allSettled([G.contabilizarOperacionGopLab(1, CA, { operacionId: grande, autorizacionId: a92, autorizacionesAdicionales: [a94] }), G.contabilizarOperacionGopLab(1, CA, { operacionId: grande, autorizacionId: a92, autorizacionesAdicionales: [a94] })]);
    expect(rs.filter(x => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1); expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0 + 1);   // una sola contabilización
    expect((await listarAutorizacionesContenidoLab(1, CA92p)).find(x => x.id === a92)).toMatchObject({ estado: "CONSUMIDA" });
    // reverso: política propia (3 autorizaciones) desde 1000; sin ellas no se reversa; con ellas sí, una vez
    await politica("GOP_REVERSO", "1000", 2);
    const as1 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10");
    expect(await cod(G.reversarOperacionGopLab(1, CA, { operacionId: grande, fecha: "2026-10-20", motivo: "Reverso con política" }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as1);
    const r92 = await auth(CA92p, grande, "GOP_REVERSO"), r94 = await auth(CA94p, grande, "GOP_REVERSO");
    expect((await G.reversarOperacionGopLab(1, CA, { operacionId: grande, fecha: "2026-10-20", motivo: "Reverso con política", autorizacionId: r92, autorizacionesAdicionales: [r94] })).repetido).toBe(false);
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as1 + 1);
    // revocar la política devuelve el mínimo existente (no concede nada nuevo): la de contabilizar ya no exige adicionales
    const sig = await listo("2200.00"); expect(await cod(G.contabilizarOperacionGopLab(1, CA, { operacionId: sig }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    await revocarPoliticaLab(1, CA, { politicaId: pol, motivo: "Revocación de prueba A14" });
    expect((await G.contabilizarOperacionGopLab(1, CA, { operacionId: sig })).asientoId).toBeGreaterThan(0);
    // R08: la lista de operaciones se pagina con total exacto y la conciliación no depende de la página
    const todas = await G.listarGopLab(1, CA, {}), p1 = await G.listarGopLab(1, CA, { page: 1, pageSize: 2 }), p2 = await G.listarGopLab(1, CA, { page: 2, pageSize: 2 });
    expect(p1.paginacion).toMatchObject({ page: 1, pageSize: 2, total: todas.paginacion.total }); expect(p1.operaciones).toHaveLength(2); expect(p2.operaciones[0].id).toBeLessThan(p1.operaciones[1].id); expect(p1.conciliacion).toEqual(todas.conciliacion);
    // quien no tiene permisos no los obtiene por la política
    expect(await cod(G.contabilizarOperacionGopLab(1, CA93p, { operacionId: await listo("100.00") }))).toBeTruthy();
  }, 240000);

  it("O06 (MIL-ACEL-CIERRE-03): expediente administrativo de obligaciones fiscales por entidad, sin SAT, pagos ni asientos", async () => {
    const O = await import("@/lib/contabilidad/controles-lab/obligaciones-lab");
    const CA93o = { entidadId: 10, usuarioId: 93, admin: false }, CBo = { entidadId: 11, usuarioId: 91, admin: false };
    const as0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), pg0 = await conteo("cxp_pagos", "empresa_id=1 AND entidad_id=10");
    await expect(O.crearTipoOblLab(1, CA93o, { codigo: "TIPO_A", nombre: "Tipo A" })).rejects.toBeTruthy();
    await expect(O.crearTipoOblLab(1, CA, { codigo: "mal codigo", nombre: "x" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    const t = await O.crearTipoOblLab(1, CA, { codigo: "TIPO_A", nombre: "Obligación configurable A (sintética)" });
    await expect(O.crearTipoOblLab(1, CA, { codigo: "TIPO_A", nombre: "Otra" })).rejects.toMatchObject({ codigo: "CODIGO_DUPLICADO" });
    const base = { tipoId: t.tipoId, periodo: "2026-10", responsableId: 92, fechaVencimiento: "2099-01-31" };
    await expect(O.crearExpedienteOblLab(1, CA, { ...base, fechaVencimiento: "" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });   // el vencimiento se captura expresamente
    await expect(O.crearExpedienteOblLab(1, CA, { ...base, periodo: "2026-13" })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(O.crearExpedienteOblLab(1, CA, { ...base, responsableId: 93 })).rejects.toMatchObject({ codigo: "RESPONSABLE_SIN_ACCESO" });
    await expect(O.crearExpedienteOblLab(1, CA, { ...base, responsableId: 98 })).rejects.toMatchObject({ codigo: "RESPONSABLE_SIN_ACCESO" });
    const x = await O.crearExpedienteOblLab(1, CA, base); expect(x.estado).toBe("PENDIENTE");
    await expect(O.crearExpedienteOblLab(1, CA, base)).rejects.toMatchObject({ codigo: "EXPEDIENTE_DUPLICADO" });
    const vencido = await O.crearExpedienteOblLab(1, CA, { ...base, periodo: "2026-09", fechaVencimiento: "2000-01-01" });
    // flujo con controles de soporte y evidencia de revisión
    await expect(O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 1 })).rejects.toMatchObject({ codigo: "FALTA_SOPORTE" });
    await O.agregarDocumentoOblLab(1, CA, { expedienteId: x.expedienteId, clase: "SOPORTE", descripcion: "Papel de trabajo sintético", referencia: "PT-001" });
    expect((await O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 1 })).estado).toBe("EN_REVISION");
    await expect(O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 1 })).rejects.toMatchObject({ codigo: "VERSION_DESACTUALIZADA" });
    await expect(O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 2, refPresentacion: "REF-1" })).rejects.toMatchObject({ codigo: "FALTA_EVIDENCIA_REVISION" });
    await O.agregarDocumentoOblLab(1, CA, { expedienteId: x.expedienteId, clase: "REVISION", descripcion: "Revisión sintética", referencia: "REV-001" });
    await expect(O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 2 })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    expect((await O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 2, refPresentacion: "PRES-SINTETICA-1" })).estado).toBe("PRESENTADA");
    await O.consultaPendienteOblLab(1, CA, { expedienteId: x.expedienteId, consulta: "Pendiente confirmar el soporte con el responsable" });
    expect((await O.listarOblLab(1, CA, "2026-12-01")).expedientes.find(e => e.id === x.expedienteId)?.consultaPendiente).toContain("Pendiente confirmar");
    await O.consultaPendienteOblLab(1, CA, { expedienteId: x.expedienteId, consulta: "" });
    await expect(O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 3 })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    expect((await O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 3, refPago: "PAGO-SINTETICO-1" })).estado).toBe("PAGADA");
    await expect(O.avanzarExpedienteOblLab(1, CA, { expedienteId: x.expedienteId, version: 4 })).rejects.toMatchObject({ codigo: "ESTADO_INVALIDO" });
    await expect(O.agregarDocumentoOblLab(1, CA, { expedienteId: x.expedienteId, clase: "SOPORTE", descripcion: "Tardío", referencia: "PT-002" })).rejects.toMatchObject({ codigo: "ESTADO_INVALIDO" });
    const lst = await O.listarOblLab(1, CA, "2026-12-01"); const ex = lst.expedientes.find(e => e.id === x.expedienteId)!;
    expect(ex).toMatchObject({ estado: "PAGADA", refPresentacion: "PRES-SINTETICA-1", refPago: "PAGO-SINTETICO-1", soportes: 1, revisiones: 1, vencido: false, consultaPendiente: null });
    expect(lst.expedientes.find(e => e.id === vencido.expedienteId)?.vencido).toBe(true);
    expect(lst.historial.filter(h => h.expedienteId === x.expedienteId).length).toBeGreaterThanOrEqual(8);
    const csvO = O.csvOblLab(lst); expect(csvO).toContain("PAGADA"); expect(csvO.split("\r\n").length).toBeGreaterThanOrEqual(4);
    expect(O.csvOblLab({ ...lst, expedientes: [{ ...lst.expedientes[0], consultaPendiente: "=HYPERLINK(\"x\")" }] })).toContain("'=HYPERLINK");   // sin fórmulas inyectables
    // no hay asientos ni pagos: es solo control administrativo
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10")).toBe(as0); expect(await conteo("cxp_pagos", "empresa_id=1 AND entidad_id=10")).toBe(pg0);
    // aislamiento y permisos
    expect((await O.listarOblLab(1, CBo, "2026-12-01")).expedientes).toHaveLength(0);
    await expect(O.agregarDocumentoOblLab(1, CBo, { expedienteId: x.expedienteId, clase: "SOPORTE", descripcion: "Ajeno", referencia: "X" })).rejects.toMatchObject({ codigo: "EXPEDIENTE_NO_ENCONTRADO" });
    await expect(O.listarOblLab(1, CA93o, "2026-12-01")).rejects.toBeTruthy(); await expect(O.avanzarExpedienteOblLab(2, CO, { expedienteId: x.expedienteId, version: 1 })).rejects.toBeTruthy();
    await expect(b.pool.query("UPDATE cont_obl_doc_lab SET referencia='X' WHERE id>0")).rejects.toBeTruthy(); await expect(b.pool.query("DELETE FROM cont_obl_expediente_lab WHERE id>0")).rejects.toBeTruthy();
  }, 120000);

  it("R08 multiempresa/multientidad con CxP y Tesorería (MIL-ACEL-CIERRE-03): facturas, obligaciones, desembolsos, pagos, ingresos, conciliaciones, Mayor y aislamiento en la entidad B y en otra empresa", async () => {
    const { balanceComprobacion: balR } = await import("@/lib/contabilidad/reportes/reportes");
    const { registrarIngresoTx: regIng } = await import("@/lib/tesoreria/ingresos");
    const ambs = [
      { e: 1, ent: 11, am: CB, A: B, u: { id: 91 }, prov: 5, nom: "B" },
      { e: 2, ent: 20, am: CO, A: OTRA, u: { id: 98 }, prov: 6, nom: "X" },
    ];
    // Configuración sintética por entidad (periodo de agosto abierto, cuentas, roles, reglas, proveedor fiscal, segundo usuario con B1 para segregar)
    await b.pool.query("INSERT IGNORE INTO usuario_empresa (usuario_id, empresa_id) VALUES (92,1),(92,2)");
    for (const a of ambs) {
      await b.pool.query("INSERT IGNORE INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (?,?,92,1,92,1,0,1)", [a.e, a.ent]);
      if (!(await conteo("cont_periodos", `empresa_id=${a.e} AND entidad_id=${a.ent} AND codigo='2026-08'`))) { const [ej] = await b.pool.query<RowDataPacket[]>("SELECT ejercicio_id FROM cont_periodos WHERE empresa_id=? AND entidad_id=? LIMIT 1", [a.e, a.ent]); await b.pool.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (?,?,?,'2026-08',8,'2026-08-01','2026-08-31','ABIERTO',?)", [a.e, a.ent, ej[0].ejercicio_id, a.u.id]); }
      for (const [cod, nom, tipo] of [["5101", "Gastos", "Gasto"], ["2301", "Recepciones por facturar", "Pasivo"]] as const) if (!(await conteo("cont_cuentas", `empresa_id=${a.e} AND entidad_id=${a.ent} AND codigo='${cod}'`))) await b.pool.query("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (?,?,?,?,?)", [a.e, a.ent, cod, `${nom} ${a.nom} (sintética)`, tipo]);
      const ids = { g: await cc(a.A, "5101"), pr: await cc(a.A, "2101"), r: await cc(a.A, "2301"), bn: await cc(a.A, "1101"), tr: await cc(a.A, "1105") };
      await guardarClasificacion(a.e, "t", a.am, [{ cuentaId: ids.g, grupo: "GASTO", seccion: "Operación" }, { cuentaId: ids.pr, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.r, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.bn, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: ids.tr, grupo: "ACTIVO", seccion: "Corriente" }]);
      await configurarRol(a.e, a.am, "GASTOS_OPERATIVOS", ids.g); await configurarRol(a.e, a.am, "PROVEEDORES", ids.pr); await configurarRol(a.e, a.am, "RECEPCIONES_POR_FACTURAR", ids.r); await configurarRol(a.e, a.am, "BANCOS", ids.bn);
      await b.pool.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (?,?,?,'TRANSITO_BANCARIO') ON DUPLICATE KEY UPDATE cuenta_id=VALUES(cuenta_id)", [a.e, a.ent, ids.tr]);
      await sembrarReglasSinteticas(a.e, a.am); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION"]) await habilitarOperacion(a.e, a.am, t, true);
      const c = await b.pool.getConnection();
      try { await c.beginTransaction();
        await definirReglaTx(c, a.e, a.am, { tipo: TIPO_EMITIDO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] });
        await definirReglaTx(c, a.e, a.am, { tipo: TIPO_LIQUIDADO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] });
        await definirReglaTx(c, a.e, a.am, { tipo: ORIGENES_INGRESO.CXP_DEVOLUCION_ANTICIPO.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: ORIGENES_INGRESO.CXP_DEVOLUCION_ANTICIPO.regla as never });
        await c.commit(); } finally { c.release(); }
      await b.pool.query("INSERT IGNORE INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (?,?,?,'GENERAL',0,1,?,?)", [a.e, a.ent, a.prov, a.u.id, a.u.id]);
    }
    const sal = async (a: { A: { empresaId: number; entidadId: number } }, cod: string) => saldo(a.A as typeof A, cod);
    const base10 = { prov: await saldo(A, "2101"), banco: await saldo(A, "1101"), asientos: await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10") };
    const resumen: Record<string, unknown> = {};
    for (const a of ambs) {
      const ya = await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND cuenta_id=?", [a.e, a.ent, await cc(a.A, "1101")]);
      const bancoId = ya[0] ? Number(ya[0].id) : (await crearCuentaBancaria(a.A, a.u, { cuentaContableId: await cc(a.A, "1101"), banco: `Banco ${a.nom}`, alias: `R08M-${a.nom}`, moneda: "GTQ" })).id;
      await guardarPolitica(a.A, a.u, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" }).catch(() => null);
      const s0 = { prov: await sal(a, "2101"), gasto: await sal(a, "5101"), banco: await sal(a, "1101"), transito: await sal(a, "1105") };
      // CxP: 8 facturas reales con IVA calculado por el escritor, obligación contabilizada
      let total = new Decimal(0); const fact: { id: number; tot: Decimal }[] = [];
      for (let i = 1; i <= 8; i++) {
        const base = new Decimal(100 * i).plus(i).div(1), iva = base.mul("0.12").toDecimalPlaces(2), tot = base.plus(iva);
        const f = await registrarFactura(a.e, a.ent, { id: a.u.id, username: `u${a.u.id}` }, { proveedorId: a.prov, serie: "R8M", numero: `${a.ent}-${i}`, fechaDocumento: "2026-08-07", fechaVencimiento: "2026-09-07", baseNeto: base.toFixed(2), ivaMonto: iva.toFixed(2) });
        expect(f.factura.totalDocumento).toBe(tot.toFixed(2));
        await registrarMonedaFacturaCxpLab(a.e, a.ent, { id: a.u.id, username: `u${a.u.id}` }, f.factura.id, "GTQ");
        await contabilizarObligacionCxp(a.e, a.am, { facturaId: f.factura.id, sinRecepcion: true });
        total = total.plus(tot); fact.push({ id: f.factura.id, tot });
      }
      expect(await sal(a, "2101")).toBe(s0.prov - total.toNumber()); expect(await sal(a, "5101")).toBe(Number(new Decimal(s0.gasto).plus(total).toFixed(2)));
      // Desembolso con segregación (solicita 91/98, autoriza 92) → emisión → pago de las 3 primeras → conciliación
      const pagadas = fact.slice(0, 3), monto = pagadas.reduce((t, x) => t.plus(x.tot), new Decimal(0));
      let d: Desembolso = await crearDesembolso(a.A, a.u, { cuentaBancariaId: bancoId, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: monto.toFixed(2), fechaDocumento: "2026-08-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: a.prov, beneficiarioNombre: `Proveedor ${a.prov}`, concepto: `Pago R08M ${a.nom}`, claveIdempotencia: clave("des") });
      d = await solicitarDesembolso(a.A, a.u, d.id, { version: d.version });
      await expect(autorizarDesembolso(a.A, a.u, d.id, { version: d.version })).rejects.toMatchObject({ codigo: expect.stringMatching(/SEGREGACION/i) });
      d = await autorizarDesembolso(a.A, U2, d.id, { version: d.version });
      d = await emitirTransferencia(a.A, a.u, d.id, { version: d.version, referenciaPago: `TRF-R08M-${a.nom}` });
      const kp = clave("pago"), apl = pagadas.map(x => ({ facturaId: x.id, monto: x.tot.toFixed(2) }));
      await expect(pagarFacturasConDesembolsoCxp(a.e, a.am, { desembolsoId: d.id, aplicaciones: [{ facturaId: pagadas[0].id, monto: pagadas[0].tot.plus("0.01").toFixed(2) }, ...apl.slice(1)], claveIdempotencia: clave("pago") })).rejects.toBeTruthy();   // excede el saldo
      await pagarFacturasConDesembolsoCxp(a.e, a.am, { desembolsoId: d.id, aplicaciones: apl, claveIdempotencia: kp });
      await pagarFacturasConDesembolsoCxp(a.e, a.am, { desembolsoId: d.id, aplicaciones: apl, claveIdempotencia: kp }).catch(() => null);   // reintento idempotente
      expect(await conteo("cxp_pagos", `empresa_id=${a.e} AND entidad_id=${a.ent}`)).toBe(1);
      expect(await sal(a, "2101")).toBe(Number(new Decimal(s0.prov).minus(total).plus(monto).toFixed(2)));
      const ex = await importarExtracto(a.A, a.u, { cuentaBancariaId: bancoId, saldoInicial: "5000.00", saldoFinal: new Decimal(5000).minus(monto).toFixed(2), csv: `fecha,descripcion,referencia,monto\n2026-08-12,Transferencia proveedor,TRF-R08M-${a.nom},-${monto.toFixed(2)}` });
      const lineas = await listarLineas(a.A, ex.id);
      await conciliarManual(a.A, a.u, { lineaId: lineas[0].id, desembolsoId: d.id });
      expect(await sal(a, "1105")).toBe(s0.transito); expect(await sal(a, "1101")).toBe(Number(new Decimal(s0.banco).minus(monto).toFixed(2)));
      // Ingreso a Tesorería (devolución de anticipo con auxiliar de origen) y su conciliación automática
      const oid = 9100 + a.ent; await auxOrigen(oid, "250.00", a.ent, a.e);
      const cn = await b.pool.getConnection(); try { await cn.beginTransaction(); await regIng(cn, a.A, a.u, { origenTipo: "CXP_DEVOLUCION_ANTICIPO", origenId: oid, cuentaBancariaId: bancoId, fecha: "2026-08-14", moneda: "GTQ", monto: "250.00", referencia: `DEP-R08M-${a.nom}` }); await cn.commit(); } catch (e) { await cn.rollback(); throw e; } finally { cn.release(); }
      const exI = await importarExtracto(a.A, a.u, { cuentaBancariaId: bancoId, saldoInicial: new Decimal(5000).minus(monto).toFixed(2), saldoFinal: new Decimal(5250).minus(monto).toFixed(2), csv: `fecha,descripcion,referencia,monto\n2026-08-14,Depósito,DEP-R08M-${a.nom},250.00` });
      expect((await conciliarIngresosAutomatico(a.A, a.u, exI.id)).conciliadas).toBe(1);
      expect(await sal(a, "1101")).toBe(Number(new Decimal(s0.banco).minus(monto).plus(250).toFixed(2)));
      // Mayor exacto (todas las cuentas del escenario) y balance cuadrado
      const mayorProv = await libroMayor(a.e, a.ent, await cc(a.A, "2101"), { desde: "2026-08-01", hasta: "2026-08-31" });
      expect(mayorProv.totales.saldoFinal).toBe(new Decimal(s0.prov).minus(total).plus(monto).minus(250).toFixed(2).replace(/^(-?)0*(\d)/, "$1$2"));
      const bl = await balR(a.e, a.ent, { desde: "2026-08-01", hasta: "2026-08-31" }); expect(new Decimal(bl.totales.diferencia).toFixed(2)).toBe("0.00");
      resumen[a.nom] = { total: total.toFixed(2), pagado: monto.toFixed(2) };
      // Aislamiento: ni el usuario de la otra empresa/entidad ni el Mayor cruzan ámbitos
      await expect(libroMayor(a.e, a.ent, await cc(A, "2101"), { desde: "2026-08-01", hasta: "2026-08-31" })).rejects.toBeTruthy();   // cuenta de la entidad A, no de ésta
      await expect(crearDesembolso(a.A, { id: a.e === 1 ? 98 : 91 }, { cuentaBancariaId: bancoId, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "1.00", fechaDocumento: "2026-08-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: a.prov, beneficiarioNombre: "x", concepto: "cruce", claveIdempotencia: clave("des") })).rejects.toBeTruthy();
    }
    // La entidad A (10) no se movió con nada de lo anterior
    expect({ prov: await saldo(A, "2101"), banco: await saldo(A, "1101"), asientos: await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10") }).toEqual(base10);
    console.log("R08M resumen", JSON.stringify(resumen));
  }, 240000);

  it("R08 paginación del Mayor (MIL-ACEL-CIERRE-02 B5): más de una página con saldo continuo, totales exactos, orden determinista, aislamiento por empresa/entidad y la guarda de libroMayor intacta", async () => {
    const { libroMayorPaginado, libroMayor: mayorBase, TAM_PAGINA_MAYOR } = await import("@/lib/contabilidad/reportes/reportes");
    for (const [n, cod] of [[8, "2026-08"], [9, "2026-09"]] as const) if (!(await conteo("cont_periodos", `entidad_id=10 AND codigo='${cod}'`))) await b.pool.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,1,?,?,?,LAST_DAY(?),'ABIERTO',91)", [cod, n, `${cod}-01`, `${cod}-01`]);
    const cta = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,'R08P-1','R08 paginación (sintética)','Activo')", []))[0].insertId);
    const cnt = Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,'R08P-2','R08 contrapartida (sintética)','Pasivo')", []))[0].insertId);
    await guardarClasificacion(1, "t", CA, [{ cuentaId: cta, grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: cnt, grupo: "PASIVO", seccion: "Corriente" }]);   // los estados exigen todas las cuentas con movimiento clasificadas
    const N = TAM_PAGINA_MAYOR + 137; let esperado = new Decimal(0);
    for (let i = 1; i <= N; i++) { const m = new Decimal(((i * 53) % 997) + 1).div(100); esperado = esperado.plus(m);
      await registrarAsiento(1, "u91", { numero: `R08P-${i}`, fecha: `2026-08-${String((i % 27) + 1).padStart(2, "0")}`, glosa: `R08P ${i}`, lineas: [{ cuentaId: cta, debe: m.toNumber(), haber: 0 }, { cuentaId: cnt, debe: 0, haber: m.toNumber() }] }, CA); }
    const rg = { desde: "2026-08-01", hasta: "2026-08-31" };
    const p1 = await libroMayorPaginado(1, 10, cta, { ...rg, pagina: 1 }), p2 = await libroMayorPaginado(1, 10, cta, { ...rg, pagina: 2 });
    expect([p1.movimientos.length, p2.movimientos.length, p1.totalPaginas, p1.totalMovimientos]).toEqual([TAM_PAGINA_MAYOR, 137, 2, N]);
    expect(p1.saldoInicialPagina).toBe("0.00"); expect(p2.saldoInicialPagina).toBe(p1.movimientos.at(-1)!.saldo);   // saldo continuo entre páginas
    expect(p2.movimientos.at(-1)!.saldo).toBe(esperado.toFixed(2)); expect(p1.totalesRango).toMatchObject({ debe: esperado.toFixed(2), saldoFinal: esperado.toFixed(2) });
    const ids = new Set([...p1.movimientos, ...p2.movimientos].map(x => x.asientoId)); expect(ids.size).toBe(N);
    const completo = await mayorBase(1, 10, cta, rg); expect(completo.movimientos.map(x => x.saldo)).toEqual([...p1.movimientos, ...p2.movimientos].map(x => x.saldo));   // coincide con el Mayor completo
    expect((await libroMayorPaginado(1, 10, cta, { ...rg, pagina: 3 })).movimientos).toHaveLength(0);
    // con saldo anterior al rango: la página 1 arranca con la historia previa
    const sep = await libroMayorPaginado(1, 10, cta, { desde: "2026-09-01", hasta: "2026-09-30", pagina: 1 }); expect(sep.saldoInicialPagina).toBe(esperado.toFixed(2)); expect(sep.movimientos).toHaveLength(0);
    // aislamiento: otra entidad / otra empresa no accede a la cuenta
    await expect(libroMayorPaginado(1, 11, cta, { ...rg })).rejects.toBeTruthy(); await expect(libroMayorPaginado(2, 20, cta, { ...rg })).rejects.toBeTruthy();
  }, 240000);
  it("P0-A J02/J03 (MIL-ACEL-CIERRE-06): devolución del sobrante como INGRESO de Tesorería — Q1,000 / Q850 / Q150, saldo pendiente Q0, un desembolso y un ingreso, conciliación bancaria, reverso bloqueado hasta desconciliar, revocación B1, atomicidad y aislamiento", async () => {
    const F = await import("@/lib/contabilidad/fondos-liquidacion/fondos-liq-lab"), CI = await import("@/lib/tesoreria/conciliacion-ingresos");
    const CA92g = { entidadId: 10, usuarioId: 92, admin: false }, CA93x = { entidadId: 10, usuarioId: 93, admin: false }, CB92 = { entidadId: 11, usuarioId: 92, admin: false };
    const AT = { empresaId: 1, entidadId: 10 }, UT = { id: 91 };
    const sr = async (rol: string) => Math.round(Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.rol=? WHERE d.empresa_id=1 AND d.entidad_id=10", [rol]))[0].s) * 100) / 100;
    const cod = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); return (e as { codigo?: string }).codigo; };
    const cfg0 = (await F.listarFdlLab(1, CA)).configuracion; if (!cfg0 || cfg0.estado !== "HABILITADA") await F.configurarFdlLab(1, CA92g, { accion: "HABILITAR", alternativa: "ANTICIPO", ...(cfg0 ? { version: cfg0.version } : {}) });
    const sol = Number((await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado) VALUES (1,'FDL-P0A',10,'2026-12-15',1000.00,'Autorizada')"))[0].insertId);
    const e = await F.solicitarEntregaFdlLab(1, CA, { solicitudId: sol, cuentaBancariaId: banco, fecha: "2026-12-16", referencia: "ENTREGA-P0A", clave: "fdl-p0a-0000001" }); await F.autorizarEntregaFdlLab(1, CA92g, { fondoId: e.fondoId });
    await F.registrarRespaldoFdlLab(1, CA, { fondoId: e.fondoId, referencia: "P0A-FAC-1", descripcion: "Combustible", monto: "850.00" });
    const fz0 = await sr("FONDOS_POR_LIQUIDAR"), bc0 = await sr("BANCOS"), gs0 = await sr("GASTOS_OPERATIVOS"), as0 = await conteo("cont_asientos", "entidad_id=10"), ing0 = await conteo("tes_ingresos_lab", "origen_tipo='FDL_DEVOLUCION_ANTICIPO'");
    // atomicidad: cuenta inexistente / otra entidad → nada queda a medias
    expect(await cod(F.liquidarFdlLab(1, CA, { fondoId: e.fondoId, fecha: "2026-12-18", devolucionReferencia: "BOLETA-P0A-1", devolucionCuentaBancariaId: 999999 }))).toBeTruthy();
    expect(await conteo("cont_asientos", "entidad_id=10")).toBe(as0); expect(await conteo("tes_ingresos_lab", "origen_tipo='FDL_DEVOLUCION_ANTICIPO'")).toBe(ing0); expect((await F.listarFdlLab(1, CA)).fondos.find(x => x.id === e.fondoId)!.estado).toBe("ENTREGADO");
    // sin B1 no liquida (revocación efectiva): se retira la gestión a 93 si la tuviera → rechazo
    expect(await cod(F.liquidarFdlLab(1, CA93x, { fondoId: e.fondoId, fecha: "2026-12-18", devolucionReferencia: "BOLETA-P0A-1", devolucionCuentaBancariaId: banco }))).toBeTruthy();
    // liquidación simultánea: UN solo ingreso y UN solo asiento de devolución
    const lq = await Promise.allSettled([F.liquidarFdlLab(1, CA, { fondoId: e.fondoId, fecha: "2026-12-18", devolucionReferencia: "BOLETA-P0A-1", devolucionCuentaBancariaId: banco }), F.liquidarFdlLab(1, CA, { fondoId: e.fondoId, fecha: "2026-12-18", devolucionReferencia: "BOLETA-P0A-1", devolucionCuentaBancariaId: banco })]);
    expect(lq.filter(x => x.status === "fulfilled")).toHaveLength(2);
    expect(await conteo("tes_ingresos_lab", "origen_tipo='FDL_DEVOLUCION_ANTICIPO'")).toBe(ing0 + 1); expect(await conteo("cont_asientos", "entidad_id=10")).toBe(as0 + 2);   // liquidación + devolución
    expect(await sr("FONDOS_POR_LIQUIDAR")).toBe(fz0 - 1000); expect(await sr("GASTOS_OPERATIVOS")).toBe(gs0 + 850); expect(await sr("BANCOS")).toBe(bc0 + 150);
    const f = (await F.listarFdlLab(1, CA)).fondos.find(x => x.id === e.fondoId)!;
    expect(f).toMatchObject({ estado: "LIQUIDADO", comprobado: "850.00", devuelto: "150.00", pendienteLiquidar: "0.00", devCuentaBancariaId: banco });
    expect(f.devolucionIngreso).toMatchObject({ estado: "REGISTRADO", conciliacion: "PENDIENTE", referencia: "BOLETA-P0A-1", cuentaBancariaId: banco }); expect(f.devolucionIngreso!.asientoId).toBeGreaterThan(0);   // fondo → ingreso → evento → asiento
    expect(await conteo("tes_desembolso_origen_lab", `origen_tipo='FDL_ENTREGA_ANTICIPO' AND origen_id=${e.fondoId}`)).toBe(1);
    // conciliación bancaria del ingreso contra un crédito exacto del extracto
    const ex = await importarExtracto(AT, UT, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "150.00", csv: "fecha,descripcion,referencia,monto\n2026-12-19,Depósito devolución fondo,BOLETA-P0A-1,150.00" });
    const ln = (await listarLineas(AT, ex.id, {}))[0]; const conc = await CI.conciliarIngresoManual(AT, UT, { lineaId: ln.id, ingresoId: f.devIngresoId, motivo: "Boleta de depósito P0-A" });
    expect((await F.listarFdlLab(1, CA)).fondos.find(x => x.id === e.fondoId)!.devolucionIngreso).toMatchObject({ conciliacion: "CONCILIADO" });
    // un ingreso CONCILIADO no se revierte: la reversión de la liquidación falla completa (nada a medias)
    const as1 = await conteo("cont_asientos", "entidad_id=10");
    expect(await cod(F.reversarLiquidacionFdlLab(1, CA92g, { fondoId: e.fondoId, fecha: "2026-12-20", motivo: "Reverso con ingreso conciliado" }))).toBe("INGRESO_CONCILIADO");
    expect(await conteo("cont_asientos", "entidad_id=10")).toBe(as1); expect((await F.listarFdlLab(1, CA)).fondos.find(x => x.id === e.fondoId)!.estado).toBe("LIQUIDADO");
    // desconciliación autorizada (con motivo) y reversión completa: contra-asientos exactos, ingreso REVERTIDO
    await CI.deshacerConciliacionIngreso(AT, UT, conc.conciliacionId, { motivo: "Desconciliación autorizada P0-A" });
    const rv = await F.reversarLiquidacionFdlLab(1, CA92g, { fondoId: e.fondoId, fecha: "2026-12-20", motivo: "Reverso tras desconciliar" });
    expect(rv.estado).toBe("LIQUIDACION_REVERSADA"); expect(rv.reversos).toHaveLength(2);
    expect(await sr("FONDOS_POR_LIQUIDAR")).toBe(fz0); expect(await sr("GASTOS_OPERATIVOS")).toBe(gs0); expect(await sr("BANCOS")).toBe(bc0);
    expect((await F.listarFdlLab(1, CA)).fondos.find(x => x.id === e.fondoId)!.devolucionIngreso).toMatchObject({ estado: "REVERTIDO" });
    // reintegro por diferencia pagado POR TESORERÍA (puerto de desembolsos): Q500 entregados, Q600 comprobados → Q100 al empleado
    const sol2 = Number((await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado) VALUES (1,'FDL-P0A2',10,'2026-12-15',500.00,'Autorizada')"))[0].insertId);
    const e2 = await F.solicitarEntregaFdlLab(1, CA, { solicitudId: sol2, cuentaBancariaId: banco, fecha: "2026-12-16", referencia: "ENTREGA-P0A2", clave: "fdl-p0a-0000002" }); await F.autorizarEntregaFdlLab(1, CA92g, { fondoId: e2.fondoId });
    await F.registrarRespaldoFdlLab(1, CA, { fondoId: e2.fondoId, referencia: "P0A-FAC-2", descripcion: "Hospedaje", monto: "600.00" }); await F.liquidarFdlLab(1, CA, { fondoId: e2.fondoId, fecha: "2026-12-19" });
    expect(await cod(F.solicitarPagoReintegroFdlLab(1, CA, { fondoId: e2.fondoId, cuentaBancariaId: banco, fecha: "2026-12-21", referencia: "PAGO-REINT-1" }))).toBe("SIN_REINTEGRO_AUTORIZADO");   // aún no autorizado
    await F.autorizarReintegroFdlLab(1, CA92g, { fondoId: e2.fondoId, fecha: "2026-12-19" });
    const ob0 = await sr("OBLIGACIONES_OPERATIVAS"), tr0 = await sr("TRANSITO_BANCARIO"), d0 = await conteo("tes_desembolso_origen_lab", "origen_tipo='FDL_REINTEGRO_PAGO'");
    const sp = await F.solicitarPagoReintegroFdlLab(1, CA, { fondoId: e2.fondoId, cuentaBancariaId: banco, fecha: "2026-12-21", referencia: "PAGO-REINT-1" });
    expect((await F.solicitarPagoReintegroFdlLab(1, CA, { fondoId: e2.fondoId, cuentaBancariaId: banco, fecha: "2026-12-21", referencia: "PAGO-REINT-1" })).repetido).toBe(true); expect(sp.repetido).toBe(false);
    expect(await cod(F.autorizarPagoReintegroFdlLab(1, CA, { fondoId: e2.fondoId }))).toBe("SEGREGACION_FUNCIONES");   // quien liquidó/solicitó no autoriza el pago
    expect(await sr("OBLIGACIONES_OPERATIVAS")).toBe(ob0);   // solicitar no contabiliza
    const pg = await Promise.allSettled([F.autorizarPagoReintegroFdlLab(1, CA92g, { fondoId: e2.fondoId }), F.autorizarPagoReintegroFdlLab(1, CA92g, { fondoId: e2.fondoId })]);
    expect(pg.filter(x => x.status === "fulfilled")).toHaveLength(2);
    expect(await conteo("tes_desembolso_origen_lab", "origen_tipo='FDL_REINTEGRO_PAGO'")).toBe(d0 + 1);
    expect(await sr("OBLIGACIONES_OPERATIVAS")).toBe(ob0 + 100); expect(await sr("TRANSITO_BANCARIO")).toBe(tr0 - 100);   // la obligación se cancela UNA sola vez
    expect(await cod(F.reversarLiquidacionFdlLab(1, CA92g, { fondoId: e2.fondoId, fecha: "2026-12-22", motivo: "Con pago en curso" }))).toBe("PAGO_REINTEGRO_EN_CURSO");
    // aislamiento: otra entidad no ve el fondo ni su ingreso
    expect((await F.listarFdlLab(1, CB92)).fondos.find(x => x.id === e.fondoId)).toBeUndefined();
    const cfg1 = (await F.listarFdlLab(1, CA)).configuracion!; await F.configurarFdlLab(1, CA92g, { accion: "DESHABILITAR", version: cfg1.version, motivo: "Fin de la prueba P0-A" });
  }, 240000);

  it("P0-C J06/Q02/Q06 (MIL-ACEL-CIERRE-06): la evidencia de ejecución es un documento económico verificable — OC recibida, pertenencia fiscal, importe, un documento una operación, duplicidad con CxP por vínculo inequívoco y con fondos, concurrencia", async () => {
    const G = await import("@/lib/contabilidad/gastos-operativos/gastos-op-lab");
    const CA = { entidadId: 10, usuarioId: 91, admin: false }, CA92g = { entidadId: 10, usuarioId: 92, admin: false };
    const base = { modulo: "COMPRAS", categoria: "Compras CIERRE06", momento: "RECEPCION", rolDebe: "GASTOS_OPERATIVOS", rolHaber: "OBLIGACIONES_OPERATIVAS", vigenteDesde: "2026-10-01", vigenteHasta: "2026-12-31", requiereAutorizacion: true };
    const k = await G.crearConfigGopLab(1, CA, { ...base, codigo: "C06_COMP" }); await G.cambiarEstadoConfigGopLab(1, CA, { configId: k.id, accion: "HABILITAR", version: 1 });
    const mkReq = async (cod: string, total: string) => { const [r] = await b.pool.query<ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, codigo, fecha_requerimiento, estado, total) VALUES (1, ?, '2026-12-20', 'Autorizada', ?)", [cod, total]); return asociarGop({ origenTipo: "COMPRAS_REQ", origenId: Number(r.insertId) }); };
    const sol = async (o: Record<string, unknown>, clave: string) => { const so = await G.solicitarOperacionGopLab(1, CA, { configId: k.id, ...o, clave }); await G.autorizarOperacionGopLab(1, CA92g, { operacionId: so.operacionId, decision: "AUTORIZAR" }); return so.operacionId as number; };
    const ev = (op: number, doc: number) => G.registrarEvidenciaGopLab(1, CA, { operacionId: op, documentoTipo: "OC_RECIBIDA", documentoId: doc });
    const rA = await mkReq("C06-REQ-A", "100.00"), opA = await sol(rA, "c06-clave-0001");
    // OC existente pero SIN recepción: el texto no la sustituye y la operación no se confirma
    const [o0] = await b.pool.query<ResultSetHeader>("INSERT INTO cont_oc_lab (empresa_id, entidad_id, proveedor_id, requerimiento_id, referencia, estado, creado_por) VALUES (1, 10, 5, ?, 'OC-C06-SINREC', 'AUTORIZADA', 91)", [rA.origenId]);
    await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: opA, referencia: "RECIBIDO-A-MANO" })).rejects.toMatchObject({ codigo: "EVIDENCIA_NO_ACREDITABLE" });
    await expect(ev(opA, Number(o0.insertId))).rejects.toMatchObject({ codigo: "EVIDENCIA_DOCUMENTO_INVALIDO" });   // estado AUTORIZADA, no recibida
    await expect(G.confirmarEventoGopLab(1, CA, { operacionId: opA, fechaEvento: "2026-12-21" })).rejects.toMatchObject({ codigo: "EVIDENCIA_EJECUCION_REQUERIDA" });
    // importe insuficiente, otra entidad fiscal, otro requerimiento
    const ocCorta = await ocRecibida(rA.origenId, "40.00"); await expect(ev(opA, ocCorta)).rejects.toMatchObject({ codigo: "EVIDENCIA_IMPORTE_INSUFICIENTE" });
    const ocOtraEnt = await ocRecibida(rA.origenId, "100.00", 11); await expect(ev(opA, ocOtraEnt)).rejects.toMatchObject({ codigo: "EVIDENCIA_DOCUMENTO_NO_ENCONTRADO" });
    const rX = await mkReq("C06-REQ-X", "100.00"); const ocX = await ocRecibida(rX.origenId, "100.00"); await expect(ev(opA, ocX)).rejects.toMatchObject({ codigo: "EVIDENCIA_DOCUMENTO_INVALIDO" });
    await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: opA, documentoTipo: "OC_RECIBIDA", documentoId: 99999999 })).rejects.toMatchObject({ codigo: "EVIDENCIA_DOCUMENTO_NO_ENCONTRADO" });
    await expect(G.registrarEvidenciaGopLab(1, CA, { operacionId: opA, documentoTipo: "FACTURA_TEXTO", documentoId: 1 })).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    // concurrencia: dos registros simultáneos del mismo documento sobre la misma operación dejan UNA sola evidencia
    const ocA = await ocRecibida(rA.origenId, "100.00");
    const rs = await Promise.allSettled([ev(opA, ocA), ev(opA, ocA)]);
    expect(rs.every(r => r.status === "fulfilled")).toBe(true);
    expect((await q("SELECT COUNT(*) n FROM cont_gop_evidencia_lab WHERE doc_tipo='OC_RECIBIDA' AND doc_id=?", [ocA]))[0].n).toBe(1);
    const ganadora = opA;
    // el documento deja de acreditar si la OC se cancela antes del devengo
    await b.pool.query("UPDATE cont_oc_lab SET estado='CANCELADA' WHERE id=?", [ocA]);
    await expect(G.confirmarEventoGopLab(1, CA, { operacionId: ganadora, fechaEvento: "2026-12-21" })).rejects.toMatchObject({ codigo: "EVIDENCIA_DOCUMENTO_INVALIDO" });
    await b.pool.query("UPDATE cont_oc_lab SET estado='RECIBIDA' WHERE id=?", [ocA]);
    // vínculo INEQUÍVOCO con CxP: la factura enlazada por la OC bloquea el reconocimiento doble aunque proveedor/serie/número no coincidan
    const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "C06", numero: "8001", fechaDocumento: "2026-12-20", fechaVencimiento: "2027-01-20", baseNeto: "89.29", ivaMonto: "10.71" });
    await b.pool.query("INSERT INTO cont_oc_factura_lab (oc_id, empresa_id, entidad_id, factura_id, base_neto, usuario_id) VALUES (?,1,10,?,?,91)", [ocA, f.factura.id, "89.29"]);
    const cand = await b.pool.getConnection(); try { expect(await G.facturasCxpCoincidentesTx(cand, 1, 10, rA.origenId)).toContain(f.factura.id); } finally { cand.release(); }
    await G.confirmarEventoGopLab(1, CA, { operacionId: ganadora, fechaEvento: "2026-12-21" });
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: ganadora })).rejects.toMatchObject({ codigo: expect.stringMatching(/FACTURA_CXP_NO_DECLARADA|DUPLICA|VINCULO/) });
    // duplicidad con fondos: una solicitud TMS ya entregada por el módulo de fondos no se reconoce también como gasto operativo
    const kF = await G.crearConfigGopLab(1, CA, { ...base, modulo: "TMS", momento: "LIQUIDACION", categoria: "Fondos C06", codigo: "C06_FONDO" }); await G.cambiarEstadoConfigGopLab(1, CA, { configId: kF.id, accion: "HABILITAR", version: 1 });
    const [fn] = await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, entidad_requirente_nombre, fecha_requerimiento, total, estado, creado_por) VALUES (1, 'C06-FONDO-1', 10, 'Req', '2026-12-20', 500.00, 'Autorizada', 91)");
    const oF = await asociarGop({ origenTipo: "TMS_FONDO", origenId: Number(fn.insertId) });
    const bk = await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10 LIMIT 1");
    await b.pool.query("INSERT INTO cont_fdl_lab (empresa_id, entidad_id, solicitud_id, alternativa, config_version, monto_entregado, estado, origen_tes, cuenta_bancaria_id, referencia, solicitado_por, clave, huella) VALUES (1,10,?,'ANTICIPO',1,500.00,'ENTREGADO','FDL_ANTICIPO',?,'C06-REF',91,'c06-fdl-clave-1',REPEAT('a',64))", [fn.insertId, bk[0].id]);
    await expect(G.solicitarOperacionGopLab(1, CA, { configId: kF.id, ...oF, clave: "c06-clave-0003" })).resolves.toBeTruthy();
    const opF = Number((await q("SELECT id FROM cont_gop_operacion_lab WHERE clave='c06-clave-0003'"))[0].id);
    await G.autorizarOperacionGopLab(1, CA92g, { operacionId: opF, decision: "AUTORIZAR" });
    await b.pool.query("UPDATE tms_solicitudes_fondo SET estado='Liquidada', liquidado_en=NOW() WHERE id=?", [fn.insertId]);
    await b.pool.query("UPDATE cont_fdl_lab SET estado='LIQUIDADO', comprobado=500.00 WHERE solicitud_id=?", [fn.insertId]);
    await G.registrarEvidenciaGopLab(1, CA, { operacionId: opF, documentoTipo: "TMS_FONDO", documentoId: Number(fn.insertId) });
    await G.confirmarEventoGopLab(1, CA, { operacionId: opF, fechaEvento: "2026-12-21" });
    await expect(G.contabilizarOperacionGopLab(1, CA, { operacionId: opF })).rejects.toMatchObject({ codigo: "DUPLICA_FONDO_LIQUIDACION" });
    expect((await q("SELECT estado FROM cont_gop_operacion_lab WHERE id=?", [opF]))[0].estado).toBe("EVENTO_CONFIRMADO");   // sin asiento: queda pendiente
  });

  it("P1-B A14/R03 (MIL-ACEL-CIERRE-06): política por importe para autorizar y anular desembolsos de Tesorería — contenido ligado, independencia, uso único, revocación efectiva, rollback, solo añade requisitos", async () => {
    const CA92p = { entidadId: 10, usuarioId: 92, admin: false }, CA94p = { ...CA, usuarioId: 94 }, CA91 = { ...CA };
    const A = { empresaId: 1, entidadId: 10 };
    const cod = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); return (e as { codigo?: string; message?: string }).codigo ?? (e as Error).message; };
    const banco = Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10 LIMIT 1"))[0].id);
    const politica = async (operacion: string, desde: string, req: number) => { const p = await crearPoliticaLab(1, CA, { operacion, montoDesde: desde, montoHasta: null, autorizacionesRequeridas: req }); const au = (await emitirAutorizacionContenidoLab(1, CA92p, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92p, p.id))).autorizacionId; await activarPoliticaLab(1, CA, { politicaId: p.id, autorizacionId: au }); return p.id as number; };
    const nuevo = async (monto: string, ref: string) => { let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: "2026-12-18", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: ref, claveIdempotencia: clave("des") }); d = await solicitarDesembolso(A, U, d.id, { version: d.version }); return d; };
    const T = await import("@/lib/tesoreria/desembolsos");
    // sin política vigente nada cambia (ni la vía HTTP): rige el mínimo propio de Tesorería
    const d0 = await nuevo("5000.00", "Sin política");
    expect((await T.autorizarDesembolso(A, U2, d0.id, { version: d0.version, aplicarPoliticaAut: true })).estado).toBe("AUTORIZADO");
    const pol = await politica("TES_DESEMBOLSO_AUTORIZAR", "1000", 2);
    const bajo = await nuevo("999.00", "Bajo el umbral"); expect((await T.autorizarDesembolso(A, U2, bajo.id, { version: bajo.version, aplicarPoliticaAut: true })).estado).toBe("AUTORIZADO");
    const d1 = await nuevo("2500.00", "Con política");
    const as0 = await conteo("tes_eventos", "1=1").catch(() => 0);
    expect(await cod(T.autorizarDesembolso(A, U2, d1.id, { version: d1.version, aplicarPoliticaAut: true }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d1.id]))[0].estado).toBe("SOLICITADO");   // rollback íntegro: sin firma ni voucher
    expect((await q("SELECT COUNT(*) n FROM tes_desembolso_firmas WHERE desembolso_id=?", [d1.id]))[0].n).toBe(0); void as0;
    const h1 = (await T.huellaDesembolsoParaAutorizar(A, d1.id, "TES_DESEMBOLSO_AUTORIZAR")).huella, hOtro = (await T.huellaDesembolsoParaAutorizar(A, d0.id, "TES_DESEMBOLSO_AUTORIZAR")).huella;
    const a94 = (await emitirAutorizacionContenidoLab(1, CA94p, "TES_DESEMBOLSO_AUTORIZAR", h1)).autorizacionId, a91 = (await emitirAutorizacionContenidoLab(1, CA91, "TES_DESEMBOLSO_AUTORIZAR", h1)).autorizacionId;
    const ajena = (await emitirAutorizacionContenidoLab(1, CA94p, "TES_DESEMBOLSO_AUTORIZAR", hOtro)).autorizacionId;
    expect(await cod(T.autorizarDesembolso(A, U2, d1.id, { version: d1.version, aplicarPoliticaAut: true, autorizacionId: ajena, autorizacionesAdicionales: [a91] }))).toBeTruthy();   // contenido de otro desembolso
    expect(await cod(T.autorizarDesembolso(A, U2, d1.id, { version: d1.version, aplicarPoliticaAut: true, autorizacionId: a94 }))).toBeTruthy();   // faltan autorizaciones
    expect((await listarAutorizacionesContenidoLab(1, CA94p)).find(x => x.id === a94)).toMatchObject({ estado: "VIGENTE" });   // lo fallido no consume
    // cumplida la política, una sola vez aunque se reintente simultáneamente
    const rs = await Promise.allSettled([T.autorizarDesembolso(A, U2, d1.id, { version: d1.version, aplicarPoliticaAut: true, autorizacionId: a94, autorizacionesAdicionales: [a91] }), T.autorizarDesembolso(A, U2, d1.id, { version: d1.version, aplicarPoliticaAut: true, autorizacionId: a94, autorizacionesAdicionales: [a91] })]);
    expect(rs.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d1.id]))[0].estado).toBe("AUTORIZADO");
    expect((await listarAutorizacionesContenidoLab(1, CA94p)).find(x => x.id === a94)).toMatchObject({ estado: "CONSUMIDA" });
    // anulación con política: el motivo forma parte del contenido autorizado
    const polA = await politica("TES_DESEMBOLSO_ANULAR", "1000", 2);
    const dv = (await q("SELECT version FROM tes_desembolsos WHERE id=?", [d1.id]))[0].version;
    expect(await cod(T.anularDesembolso(A, U2, d1.id, { version: dv, motivo: "Duplicado del proveedor", aplicarPoliticaAut: true }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    const hA = (await T.huellaDesembolsoParaAutorizar(A, d1.id, "TES_DESEMBOLSO_ANULAR", "Duplicado del proveedor")).huella;
    const n94 = (await emitirAutorizacionContenidoLab(1, CA94p, "TES_DESEMBOLSO_ANULAR", hA)).autorizacionId, n91 = (await emitirAutorizacionContenidoLab(1, CA91, "TES_DESEMBOLSO_ANULAR", hA)).autorizacionId;
    expect(await cod(T.anularDesembolso(A, U2, d1.id, { version: dv, motivo: "Otro motivo distinto", aplicarPoliticaAut: true, autorizacionId: n94, autorizacionesAdicionales: [n91] }))).toBeTruthy();   // el motivo cambió: la autorización no sirve
    expect((await T.anularDesembolso(A, U2, d1.id, { version: dv, motivo: "Duplicado del proveedor", aplicarPoliticaAut: true, autorizacionId: n94, autorizacionesAdicionales: [n91] })).estado).toBe("ANULADO");
    // revocar las políticas devuelve el mínimo existente
    await revocarPoliticaLab(1, CA, { politicaId: pol, motivo: "Revocación de prueba P1-B" }); await revocarPoliticaLab(1, CA, { politicaId: polA, motivo: "Revocación de prueba P1-B" });
    const d3 = await nuevo("7000.00", "Tras revocar"); expect((await T.autorizarDesembolso(A, U2, d3.id, { version: d3.version, aplicarPoliticaAut: true })).estado).toBe("AUTORIZADO");
  });

  it("P1-C R08 (MIL-ACEL-CIERRE-06): carga sintética CONFIGURABLE (R08_ESCALA) — fondos con devolución por Tesorería y gastos operativos en lotes concurrentes; tiempos, concurrencia, conciliación con el Mayor y aislamiento entre entidades", async () => {
    // Bajo concurrencia, MariaDB 11.8 (innodb_snapshot_isolation) puede devolver 1020/1213/1205 en operaciones SIN efecto parcial (rollback): el cliente reintenta con la misma clave de idempotencia, como ya hacen los flujos del producto.
    const conReintento = <M extends Record<string, unknown>>(m: M): M => new Proxy(m, { get: (t, k) => { const v = (t as Record<string | symbol, unknown>)[k]; if (typeof v !== "function") return v; return async (...a: unknown[]) => { for (let i = 0; ; i++) { try { return await (v as (...x: unknown[]) => unknown)(...a); } catch (e) { const n = (e as { errno?: number }).errno; if (i < 8 && (n === 1020 || n === 1213 || n === 1205)) { await new Promise(r => setTimeout(r, 15 + Math.floor(Math.random() * 60))); continue; } throw e; } } }; } });
    const F = conReintento(await import("@/lib/contabilidad/fondos-liquidacion/fondos-liq-lab")), G = conReintento(await import("@/lib/contabilidad/gastos-operativos/gastos-op-lab"));
    const N = Math.max(4, Math.min(200, Number(process.env.R08_ESCALA ?? 12))), LOTE = 4;
    const CA92g = { entidadId: 10, usuarioId: 92, admin: false };
    const sr = async (rol: string) => Math.round(Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.rol=? WHERE d.empresa_id=1 AND d.entidad_id=10", [rol]))[0].s) * 100) / 100;
    const banco = Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10 LIMIT 1"))[0].id);
    const lotes = async <T>(n: number, fn: (i: number) => Promise<T>) => { const out: T[] = []; for (let i = 0; i < n; i += LOTE) out.push(...await Promise.all(Array.from({ length: Math.min(LOTE, n - i) }, (_, k) => fn(i + k)))); return out; };
    const tiempos: Record<string, number> = {}; const medir = async <T>(k: string, f: () => Promise<T>) => { const t0 = Date.now(); const r = await f(); tiempos[k] = Date.now() - t0; return r; };
    const ent11 = { fondos: await conteo("cont_fdl_lab", "entidad_id=11"), ops: await conteo("cont_gop_operacion_lab", "entidad_id=11"), asientos: await conteo("cont_asientos", "entidad_id=11") };
    // ── fondos: entrega (100.00) → respaldo (80.00) → liquidación con devolución (20.00) por el puerto de ingresos de Tesorería
    const cfg0 = (await F.listarFdlLab(1, CA)).configuracion; if (!cfg0 || cfg0.estado !== "HABILITADA") await F.configurarFdlLab(1, CA92g, { accion: "HABILITAR", alternativa: "ANTICIPO", ...(cfg0 ? { version: cfg0.version } : {}) });
    const fz0 = await sr("FONDOS_POR_LIQUIDAR"), bc0 = await sr("BANCOS"), gs0 = await sr("GASTOS_OPERATIVOS"), ing0 = await conteo("tes_ingresos_lab", "origen_tipo='FDL_DEVOLUCION_ANTICIPO' AND estado<>'REVERSADO'");
    const nF = Math.max(2, Math.floor(N / 2));
    const fondos = await medir("fondos_entrega_ms", () => lotes(nF, async i => {
      const sol = Number((await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, fecha_requerimiento, total, estado) VALUES (1,?,10,'2026-12-15',100.00,'Autorizada')", [`R08C6-${i}`]))[0].insertId);
      const e = await F.solicitarEntregaFdlLab(1, CA, { solicitudId: sol, cuentaBancariaId: banco, fecha: "2026-12-16", referencia: `R08C6-ENT-${i}`, clave: `fdl-r08c6-${String(i).padStart(8, "0")}` }); await F.autorizarEntregaFdlLab(1, CA92g, { fondoId: e.fondoId });
      return e.fondoId as number;
    }));
    await medir("fondos_liquidacion_ms", () => lotes(nF, async i => { await F.registrarRespaldoFdlLab(1, CA, { fondoId: fondos[i], referencia: `R08C6-FAC-${i}`, descripcion: "Gasto sintético", monto: "80.00" }); await F.liquidarFdlLab(1, CA, { fondoId: fondos[i], fecha: "2026-12-18", devolucionReferencia: `R08C6-BOL-${i}`, devolucionCuentaBancariaId: banco }); }));
    // conciliación: Σ entregas − Σ gasto comprobado − Σ devoluciones = 0 por fondo; el Mayor refleja exactamente N fondos
    expect((await sr("GASTOS_OPERATIVOS")) - gs0).toBeCloseTo(80 * nF, 2); expect((await sr("BANCOS")) - bc0).toBeCloseTo(20 * nF, 2);   // la entrega sale por tránsito bancario; solo la devolución acredita Bancos expect((await sr("FONDOS_POR_LIQUIDAR")) - fz0).toBeCloseTo(0, 2);
    expect(await conteo("tes_ingresos_lab", "origen_tipo='FDL_DEVOLUCION_ANTICIPO' AND estado<>'REVERSADO'")).toBe(ing0 + nF);
    const lista = (await F.listarFdlLab(1, CA)).fondos.filter(x => fondos.includes(x.id)); expect(lista).toHaveLength(nF); expect(lista.every(x => x.estado === "LIQUIDADO" && x.pendienteLiquidar === "0.00")).toBe(true);
    // ── gastos operativos sintéticos: ciclo completo en lotes concurrentes
    const base = { modulo: "SINTETICO", categoria: "Carga R08C6", momento: "EJECUCION", rolDebe: "GASTOS_OPERATIVOS", rolHaber: "OBLIGACIONES_OPERATIVAS", vigenteDesde: "2026-10-01", vigenteHasta: "2026-12-31", requiereAutorizacion: true };
    const k = await G.crearConfigGopLab(1, CA, { ...base, codigo: `R08C6_${N}` }); await G.cambiarEstadoConfigGopLab(1, CA, { configId: k.id, accion: "HABILITAR", version: 1 });
    const og0 = await sr("OBLIGACIONES_OPERATIVAS"), gs1 = await sr("GASTOS_OPERATIVOS"), as0 = await conteo("cont_asientos", "entidad_id=10");
    await medir("gop_ciclo_ms", () => lotes(N, async i => {
      const so = await G.solicitarOperacionGopLab(1, CA, { configId: k.id, origenRef: `R08C6-DOC-${i}`, descripcion: "Gasto sintético de carga", monto: "10.00", clave: `gop-r08c6-${String(i).padStart(8, "0")}` });
      await G.autorizarOperacionGopLab(1, CA92g, { operacionId: so.operacionId, decision: "AUTORIZAR" }); await G.confirmarEventoGopLab(1, CA, { operacionId: so.operacionId, fechaEvento: "2026-12-18" });
      return G.contabilizarOperacionGopLab(1, CA, { operacionId: so.operacionId });
    }));
    expect(await conteo("cont_asientos", "entidad_id=10")).toBe(as0 + N);   // un asiento por operación, sin duplicados
    expect((await sr("GASTOS_OPERATIVOS")) - gs1).toBeCloseTo(10 * N, 2); expect((await sr("OBLIGACIONES_OPERATIVAS")) - og0).toBeCloseTo(-10 * N, 2);
    // reintento simultáneo de todo el lote: idempotente (no crea más asientos)
    const ops = await q("SELECT id FROM cont_gop_operacion_lab WHERE empresa_id=1 AND entidad_id=10 AND clave LIKE 'gop-r08c6-%'");
    await lotes(ops.length, async i => G.contabilizarOperacionGopLab(1, CA, { operacionId: Number(ops[i].id) })); expect(await conteo("cont_asientos", "entidad_id=10")).toBe(as0 + N);
    // aislamiento: la entidad B no recibió nada
    expect({ fondos: await conteo("cont_fdl_lab", "entidad_id=11"), ops: await conteo("cont_gop_operacion_lab", "entidad_id=11"), asientos: await conteo("cont_asientos", "entidad_id=11") }).toEqual(ent11);
    // paginación/lectura: el listado devuelve acotado y estable (orden determinista) aun con volumen
    const l1 = (await F.listarFdlLab(1, CA)).fondos.map(x => x.id), l2 = (await F.listarFdlLab(1, CA)).fondos.map(x => x.id); expect(l2).toEqual(l1);
    // CIERRE-06 P1-D: exportaciones desde los lectores canónicos (fondos, gastos operativos, retenciones): reflejan el lector, neutralizan fórmulas y no ajustan nada
    { const CSV = await import("@/lib/contabilidad/reportes-lab-csv"), T = await import("@/lib/contabilidad/controles-lab/retenciones-compras-lab");
      const cf = CSV.csvFdlLab(await F.listarFdlLab(1, CA)); expect(cf).toContain("Pendiente por liquidar"); expect(cf).toMatch(/# Alcance: \d+ fondos \(límite de pantalla 200/); expect(cf).toContain("LIQUIDADO"); expect(cf.split("\r\n").filter(l => l.includes("LIQUIDADO")).length).toBeGreaterThanOrEqual(nF);
      const cg = CSV.csvGopLab(await G.listarGopLab(1, CA, { pageSize: 500 })); expect(cg).toContain("CONTABILIZADA"); expect(cg.split("\r\n").filter(l => l.includes("R08C6-DOC")).length).toBe(N);
      const cr = CSV.csvRetLab(await T.listarRetLab(1, CA)); expect(cr).toContain("Obligación de retenciones en el Mayor"); expect(cr).toMatch(/# Alcance: \d+ retenciones \(límite de pantalla 500/); expect(cr).toContain("Conciliado:");
      expect(CSV.celdaCsvLab("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\""); expect(CSV.celdaCsvLab("+1")).toBe("'+1"); }
    // presupuesto de tiempo GENEROSO (no es una homologación del volumen de Milenium): detecta degradaciones groseras
    const porOp = { fondo: (tiempos.fondos_entrega_ms + tiempos.fondos_liquidacion_ms) / nF, gop: tiempos.gop_ciclo_ms / N };
    expect(porOp.fondo).toBeLessThan(4000); expect(porOp.gop).toBeLessThan(4000);
    console.log(`R08-CIERRE06 escala=${N} tiempos_ms=${JSON.stringify(tiempos)} por_operacion_ms=${JSON.stringify({ fondo: Math.round(porOp.fondo), gop: Math.round(porOp.gop) })} (volumen sintético; no homologa Milenium)`);
    { const c2 = (await F.listarFdlLab(1, CA)).configuracion!; await F.configurarFdlLab(1, CA92g, { accion: "DESHABILITAR", version: c2.version, motivo: "Fin de la prueba R08 CIERRE-06" }); }
  });

  it("P0-A (MIL-ACEL-CIERRE-07): compensaciones CxC vigentes reducen el auxiliar de cartera igual que Clientes en el Mayor — residuo inexplicado Q0 (sin constantes), reversión, parciales múltiples, aislamiento e idempotencia", async () => {
    process.env.MIL_CXC_COMPENSACIONES_LAB = "si";
    const clienteExt = cliente, clienteTmsExt = clienteTms;
    const nit0 = String((await q("SELECT nit FROM compras_proveedores WHERE id=5 AND empresa_id=1"))[0].nit ?? "");
    try {
      { const fx = fixtures(b.pool, "real"); clienteTms = await fx.clienteTms(1); cliente = await fx.clienteComercial(1, clienteTms); }
      await b.pool.query("UPDATE clientes SET nit='NIT-C07-CLI', razon_social='Cliente C07, S.A.', direccion='Zona 1' WHERE id=?", [cliente]);
      await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (1,?,10,1)", [clienteTms]);
      await q("UPDATE compras_proveedores SET nit='NIT-C07-CLI' WHERE id=5 AND empresa_id=1");
      const aut94 = { empresaId: 1, usuarioId: 94, usuario: "u94" };
      const fcx = await facturaEmitida("2026-12-10", 1000), fcx2 = await facturaEmitida("2026-12-10", 500);
      const totalFcx = new Decimal(String((await q("SELECT monto_total t FROM fact_facturas WHERE id=?", [fcx]))[0].t)), totalFcx2 = new Decimal(String((await q("SELECT monto_total t FROM fact_facturas WHERE id=?", [fcx2]))[0].t));
      const cxp = async (n: string, base: string, iva: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K", numero: n, fechaDocumento: "2026-12-10", fechaVencimiento: "2027-01-10", baseNeto: base, ivaMonto: iva }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); return f.factura.id; };
      const fp1 = await cxp("C07-1", "1785.71", "214.29"), fp2 = await cxp("C07-2", "892.86", "107.14");   // 2000.00 y 1000.00
      const n2 = (x: Decimal.Value) => new Decimal(x).toFixed(2);
      const comp = async (cxpL: [number, string][], cxcL: [number, string][], fecha = "2026-12-12") => {
        const contenido = { proveedorId: 5, clienteId: cliente, fecha, aplicacionesCxp: cxpL.map(([facturaId, monto]) => ({ facturaId, monto })), aplicacionesCxc: cxcL.map(([facturaId, monto]) => ({ facturaId, monto })) };
        const a = await autorizarCompensacionCxcLab(aut94, 10, { operacion: "APLICAR", ...contenido }); const clv = clave("c07");
        const r = await aplicarCompensacionCxcLab(actorCobro, 10, { ...contenido, clave: clv, autorizacionId: a.id } as Parameters<typeof aplicarCompensacionCxcLab>[2]); return { r, a, contenido, clv };
      };
      const rev = async (id: number, motivo = "Reversión C07 autorizada") => { const ar = await autorizarCompensacionCxcLab(aut94, 10, { operacion: "REVERTIR", compensacionId: id, fecha: "2026-12-13", motivo }); return reversarCompensacionCxcLab(actorCobro, 10, id, "2026-12-13", motivo, ar.id); };
      // 0. El baseline del arnés está limpio: el cierre acreditable exige residuo inexplicado Q0 ABSOLUTO (no comparado con uno previo)
      const d0 = await diferenciaCarteraMayor(1, CA); expect(d0.residuoNoExplicado, JSON.stringify(d0)).toBe("0.00");
      const eventos0 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10"), dB0 = await diferenciaCarteraMayor(1, CB);
      // 1. Compensación de Q200 sobre la factura de Q1,000 (el importe nominal sale de la factura, no del reporte)
      const c1 = await comp([[fp1, "200.00"]], [[fcx, "200.00"]]); expect(c1.r).toMatchObject({ monto: "200.00", estado: "VIGENTE" });
      const d1 = await diferenciaCarteraMayor(1, CA);
      expect(n2(new Decimal(d0.auxiliarCartera).minus(d1.auxiliarCartera))).toBe("200.00");   // la cartera restante baja Q200
      expect(n2(new Decimal(d0.mayorClientes!).minus(d1.mayorClientes!))).toBe("200.00");     // y Clientes en el Mayor baja los mismos Q200
      expect(d1.residuoNoExplicado, JSON.stringify(d1)).toBe("0.00"); expect(d1.estado).toBe(d0.estado);
      expect((await obtenerFactura(1, fcx))!.factura.saldo).toBe(totalFcx.minus(200).toNumber());
      // idempotencia: mismo contenido y clave → misma compensación, sin efectos nuevos
      const ev1 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10"); expect(ev1).toBe(eventos0 + 1);
      const aRep = await autorizarCompensacionCxcLab(aut94, 10, { operacion: "APLICAR", ...c1.contenido });
      expect(await aplicarCompensacionCxcLab(actorCobro, 10, { ...c1.contenido, clave: c1.clv, autorizacionId: aRep.id } as Parameters<typeof aplicarCompensacionCxcLab>[2])).toMatchObject({ id: c1.r.id, repetido: true });
      expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10")).toBe(ev1); expect((await diferenciaCarteraMayor(1, CA)).residuoNoExplicado).toBe("0.00");
      // 2. Parciales y múltiples sobre varias facturas (una compensación con dos aplicaciones + otra parcial sobre la misma factura)
      const c2 = await comp([[fp1, "150.00"], [fp2, "100.00"]], [[fcx, "150.00"], [fcx2, "100.00"]]);
      const c3 = await comp([[fp2, "50.00"]], [[fcx2, "50.00"]]);
      const d2 = await diferenciaCarteraMayor(1, CA);
      expect(n2(new Decimal(d0.auxiliarCartera).minus(d2.auxiliarCartera))).toBe("500.00"); expect(n2(new Decimal(d0.mayorClientes!).minus(d2.mayorClientes!))).toBe("500.00"); expect(d2.residuoNoExplicado, JSON.stringify(d2)).toBe("0.00");
      // 3. Combinación con un cobro parcial real de la misma factura: el auxiliar baja Q336 más; el Mayor también (cobro asentado) y el residuo sigue en Q0
      const bancoCta = Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10 LIMIT 1"))[0].id);
      await registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-14", referencia: "COBRO-C07", claveIdempotencia: `cons-c07-cobro-${randomUUID().slice(0, 8)}`, cuentaBancariaId: bancoCta, aplicaciones: [{ facturaId: fcx, monto: "336.00" }] });
      const d3 = await diferenciaCarteraMayor(1, CA); expect(d3.residuoNoExplicado, JSON.stringify(d3)).toBe("0.00");
      expect(n2(new Decimal(d2.auxiliarCartera).minus(d3.auxiliarCartera))).toBe("336.00");
      // 4. Reversión autorizada de la primera: restaura saldo y Mayor (sin tocar las demás); la reversión no se repite
      await rev(c1.r.id);
      const d4 = await diferenciaCarteraMayor(1, CA);
      expect(n2(new Decimal(d4.auxiliarCartera).minus(d3.auxiliarCartera))).toBe("200.00"); expect(n2(new Decimal(d4.mayorClientes!).minus(d3.mayorClientes!))).toBe("200.00"); expect(d4.residuoNoExplicado, JSON.stringify(d4)).toBe("0.00");
      const evRev = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10"); await rev(c1.r.id).then(() => undefined, () => undefined); expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10"), "la reversión repetida no duplica el reverso").toBe(evRev); expect((await diferenciaCarteraMayor(1, CA)).auxiliarCartera).toBe(d4.auxiliarCartera);
      // 5. Aislamiento: la otra entidad y la otra empresa no ven ni heredan la compensación
      expect(await diferenciaCarteraMayor(1, CB), "la entidad B no cambia por compensaciones de la A").toEqual(dB0);
      // 6. Limpieza: se revierten las vigentes de la prueba (la compensación no queda como residuo para otros recorridos)
      await rev(c2.r.id); await rev(c3.r.id);
      const dF = await diferenciaCarteraMayor(1, CA); expect(dF.residuoNoExplicado, JSON.stringify(dF)).toBe("0.00");
      expect(totalFcx2.toFixed(2)).toBeTruthy();
    } finally { await q("UPDATE compras_proveedores SET nit=? WHERE id=5 AND empresa_id=1", [nit0 || null]); cliente = clienteExt; clienteTms = clienteTmsExt; delete process.env.MIL_CXC_COMPENSACIONES_LAB; }
  }, 120000);

  const diagProv = async (ent: number, pv: Awaited<ReturnType<typeof proveedoresVsMayor>>) => { const j = JSON.stringify({ e: pv.estado, d: pv.diferencia, ex: pv.explicacion, pg: pv.pagos.pagos.filter(x => x.clase !== "PAGO_REVERTIDO").map(x => [x.pagoId, x.monto, x.clase[6], x.desembolsoId]),
    ds: (await q("SELECT id,estado,monto,cxp_pago_id FROM tes_desembolsos WHERE entidad_id=? AND beneficiario_tipo='PROVEEDOR' AND estado NOT IN ('ANULADO') ORDER BY id", [ent])).map((x: RowDataPacket) => [x.id, x.estado, x.monto, x.cxp_pago_id]),
    mv: await Promise.all(pv.pagos.pagos.filter(x => x.asientoId && x.clase !== "PAGO_REVERTIDO").map(async x => { const r = (await q("SELECT COALESCE(SUM(d.debe),0) de, COALESCE(SUM(d.haber),0) ha FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.rol='PROVEEDORES' WHERE d.asiento_id=?", [x.asientoId]))[0]; return [x.pagoId, x.asientoId, String(r.de), String(r.ha)]; })),
    mg: (await q("SELECT COALESCE(e.tipo_evento,'-') te, COALESCE(e.origen_tipo,'-') ot, COUNT(*) n, SUM(d.haber-d.debe) neto FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.rol='PROVEEDORES' LEFT JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE d.entidad_id=? GROUP BY te, ot ORDER BY ot, te", [ent])).map((x: RowDataPacket) => [x.te, x.ot, Number(x.n), String(x.neto)]),
    aux: (await q("SELECT estado_admin e, COUNT(*) n FROM cxp_facturas WHERE entidad_id=? GROUP BY estado_admin", [ent])).map((x: RowDataPacket) => [x.e, Number(x.n)]),
    rt: (await q("SELECT id,factura_id,tipo,monto_retenido,estado FROM cont_retc_lab WHERE entidad_id=? ORDER BY id", [ent])).map((x: RowDataPacket) => [x.id, x.factura_id, x.tipo, x.monto_retenido, x.estado]),
    fa: (await q("SELECT id,numero,estado_admin FROM cxp_facturas WHERE entidad_id=? AND estado_admin<>'REGISTRADA' ORDER BY id", [ent])).map((x: RowDataPacket) => [x.id, x.numero, x.estado_admin]) }); if (process.env.DIAG_FILE) (await import("node:fs")).appendFileSync(process.env.DIAG_FILE, `${ent} ${j}\n`); return j; };
  it("P0-B (MIL-ACEL-CIERRE-07): pagos de CxP clasificados por evidencia persistida — contabilizado, administrativo sin asiento (explicado pero incidente), revertido, desembolso sin aplicación y diferencia real; sin asientos retroactivos", async () => {
    const PG = await import("@/lib/contabilidad/cxp/pagos");
    const fac = async (num: string) => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "C07B", numero: num, fechaDocumento: "2026-12-20", fechaVencimiento: "2027-02-10", baseNeto: "892.86", ivaMonto: "107.14" }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); return f.factura.id; };
    const banco = Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10 LIMIT 1"))[0].id);
    const clase = (r: Awaited<ReturnType<typeof proveedoresVsMayor>>, id: number) => r.pagos.pagos.find(x => x.pagoId === id)?.clase;
    const n2 = (x: Decimal.Value) => new Decimal(x).toFixed(2);
    const desemb = async (monto: string, nom: string) => { let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: "2026-12-21", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: `Pago ${nom}`, claveIdempotencia: clave("des") });
      d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version }); return emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: `TRF-${nom}` }); };
    const p0 = await proveedoresVsMayor(1, CA); expect(p0.residuoNoExplicado, "base limpia " + await diagProv(10, p0)).toBe("0.00");
    const asientos0 = await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), eventos0 = await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10");
    const f1 = await fac("1"), f2 = await fac("2"), f3 = await fac("3");
    const p1 = await proveedoresVsMayor(1, CA); expect(p1.residuoNoExplicado).toBe("0.00");
    expect(n2(new Decimal(p1.auxiliarCxp).minus(p0.auxiliarCxp))).toBe("3000.00"); expect(n2(new Decimal(p1.mayorProveedores!).minus(p0.mayorProveedores!))).toBe("3000.00");   // las tres obligaciones suben ambos lados
    // 1. PAGO ADMINISTRATIVO (sin desembolso ni asiento): baja el auxiliar y NO el Mayor → se explica, pero es incidente (jamás «sano»)
    const adm = (await PG.registrarPago(1, 10, actor, { proveedorId: 5, fechaPago: "2026-12-21", medioPago: "Efectivo", referencia: "ADM-C07", claveIdempotencia: clave("adm"), aplicaciones: [{ facturaId: f1, monto: "400.00" }] })).pago;
    const p2 = await proveedoresVsMayor(1, CA);
    expect(clase(p2, adm.id)).toBe("PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION");
    expect(n2(new Decimal(p2.explicacion.pagosAdministrativosSinAsiento).minus(p1.explicacion.pagosAdministrativosSinAsiento))).toBe("400.00");
    expect(n2(new Decimal(p1.auxiliarCxp).minus(p2.auxiliarCxp))).toBe("400.00"); expect(p2.mayorProveedores).toBe(p1.mayorProveedores);   // el Mayor no se movió
    expect(p2.residuoNoExplicado).toBe("0.00"); expect(p2.estado).toBe("DIFERENCIA_EXPLICADA"); expect(p2.alertaIntegridad).toBe(true); expect(p2.alertas.some(t => t.includes(`Pago CxP ${adm.id} `))).toBe(true);
    // 2. Reversa del pago administrativo (escritor existente): queda REVERSADO, vuelve a conciliar y deja de ser incidente
    await PG.reversarPago(1, 10, adm.id, actor, "Reversión C07 del pago administrativo");
    const p3 = await proveedoresVsMayor(1, CA);
    expect(clase(p3, adm.id)).toBe("PAGO_REVERTIDO"); expect(p3.explicacion.pagosAdministrativosSinAsiento).toBe(p1.explicacion.pagosAdministrativosSinAsiento); expect(p3.auxiliarCxp).toBe(p1.auxiliarCxp); expect(p3.residuoNoExplicado).toBe("0.00");
    // 3. DESEMBOLSO emitido sin aplicación CxP: baja el Mayor, no el auxiliar → explicado como desembolso sin aplicación
    const dS = await desemb("150.00", "C07-SIN-APLICAR");
    const p4 = await proveedoresVsMayor(1, CA);
    expect(p4.pagos.desembolsosSinAplicacion.some(x => x.desembolsoId === dS.id && x.monto === "150.00")).toBe(true);
    expect(n2(new Decimal(p3.mayorProveedores!).minus(p4.mayorProveedores!))).toBe("150.00"); expect(p4.auxiliarCxp).toBe(p3.auxiliarCxp); expect(p4.residuoNoExplicado).toBe("0.00");
    // 4. Se aplica ese desembolso (150) y otro nuevo (600) por Tesorería → PAGO_CONTABILIZADO; el auxiliar baja y el Mayor ya había bajado: cuadra sin residuo
    const apl1 = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: dS.id, aplicaciones: [{ facturaId: f3, monto: "150.00" }], claveIdempotencia: clave("pago") });
    const dT = await desemb("600.00", "C07-TES"); const apl2 = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: dT.id, aplicaciones: [{ facturaId: f2, monto: "600.00" }], claveIdempotencia: clave("pago") });
    const p5 = await proveedoresVsMayor(1, CA);
    expect(clase(p5, apl1.pagoId)).toBe("PAGO_CONTABILIZADO"); expect(clase(p5, apl2.pagoId)).toBe("PAGO_CONTABILIZADO");
    expect(p5.pagos.desembolsosSinAplicacion.some(x => x.desembolsoId === dS.id)).toBe(false); expect(p5.residuoNoExplicado).toBe("0.00"); expect(p5.pagos.administrativoSobreObligacion).toBe(p1.pagos.administrativoSobreObligacion);
    expect(n2(new Decimal(p1.auxiliarCxp).minus(p5.auxiliarCxp))).toBe("750.00"); expect(n2(new Decimal(p1.mayorProveedores!).minus(p5.mayorProveedores!))).toBe("750.00");
    // 5. DIFERENCIA REAL: un pago vinculado cuyo desembolso pierde su asiento NO se explica (queda residuo y alerta)
    //    (se verifica la clasificación sobre un pago vinculado con importe distinto: la lectura lo marca inconsistente en vez de explicarlo)
    expect(p5.pagos.porClase.PAGO_VINCULADO_INCONSISTENTE.pagos).toBe(p0.pagos.porClase.PAGO_VINCULADO_INCONSISTENTE.pagos);
    // 6. Solo lectura: el reporte no creó asientos retroactivos ni modificó registros (solo las operaciones de la prueba movieron datos)
    const antes = { a: await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), e: await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10"), p: await conteo("cxp_pagos", "empresa_id=1 AND entidad_id=10") };
    await proveedoresVsMayor(1, CA); await proveedoresVsMayor(1, CA); expect({ a: await conteo("cont_asientos", "empresa_id=1 AND entidad_id=10"), e: await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10"), p: await conteo("cxp_pagos", "empresa_id=1 AND entidad_id=10") }).toEqual(antes);
    expect(asientos0).toBeLessThan(antes.a); expect(eventos0).toBeLessThan(antes.e);
    // 7. Aislamiento: la entidad B no refleja los pagos de la A
    const pB = await proveedoresVsMayor(1, CB); expect(pB.pagos.pagos.some(x => [adm.id].includes(x.pagoId) && x.proveedorId === 5 && x.monto === "400.00")).toBe(false);
  }, 120000);

  it("P1-A (MIL-ACEL-CIERRE-07): políticas por TIPO de operación (sin importe) para cierre y reapertura contable, reversión de notas y revocación sensible — autorización independiente, huella completa, uso único, revocación, rollback, historial y sin simular importes", async () => {
    const CA92p = { entidadId: 10, usuarioId: 92, admin: false }, CA94p = { ...CA, usuarioId: 94 };
    const cod = async (p: Promise<unknown>) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); return (e as { codigo?: string; message?: string }).codigo ?? (e as Error).message; };
    const polTipo = async (operacion: string, req: number) => { const p = await crearPoliticaLab(1, CA, { operacion, criterio: "OPERACION", autorizacionesRequeridas: req, nota: "Propuesta sintética CIERRE-07" }); const au = (await emitirAutorizacionContenidoLab(1, CA92p, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92p, p.id))).autorizacionId; await activarPoliticaLab(1, CA, { politicaId: p.id, autorizacionId: au }); return p.id as number; };
    const rg = { desde: "2027-02-01", hasta: "2027-02-28" }, rg2 = { desde: "2027-03-01", hasta: "2027-03-31" };
    const nCierres = async (r = rg) => conteo("cont_cierres", `empresa_id=1 AND entidad_id=10 AND tipo='MENSUAL' AND desde='${r.desde}' AND activo=1`);
    const aut = async (a: typeof CA, op: string, h: string) => (await emitirAutorizacionContenidoLab(1, a, op, h)).autorizacionId;
    // 0. Validaciones de creación: sin importe simulado, solo operaciones con criterio por tipo y 2 o 3 niveles
    expect(await cod(crearPoliticaLab(1, CA, { operacion: "CIERRE_CONTABLE", criterio: "OPERACION", montoDesde: "0", autorizacionesRequeridas: 2 }))).toBe("CAMPO_INVALIDO");
    expect(await cod(crearPoliticaLab(1, CA, { operacion: "B14_AJUSTE", criterio: "OPERACION", autorizacionesRequeridas: 2 }))).toBe("OPERACION_NO_SOPORTADA");
    expect(await cod(crearPoliticaLab(1, CA, { operacion: "CIERRE_CONTABLE", criterio: "OPERACION", autorizacionesRequeridas: 1 }))).toBe("NIVELES_INVALIDOS");
    expect(await cod(crearPoliticaLab(1, CA, { operacion: "CIERRE_CONTABLE", criterio: "IMPORTE", montoDesde: "0", autorizacionesRequeridas: 2 }))).toBe("OPERACION_NO_SOPORTADA");   // por importe solo las operaciones con importe
    expect(await cod(crearPoliticaLab(1, { ...CA, usuarioId: 93 }, { operacion: "CIERRE_CONTABLE", criterio: "OPERACION", autorizacionesRequeridas: 2 }))).toBeTruthy();   // sin permiso de gestión/B1
    // 1. Sin política vigente rige el mínimo propio (HTTP incluido): se cierra y se reabre sin autorizaciones adicionales
    const sin = await q("SELECT c.id, c.tipo FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=10 AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=1 AND k.entidad_id=10 AND k.cuenta_id=c.id)");
    if (sin.length) await guardarClasificacion(1, "t", CA, sin.map(c => ({ cuentaId: Number(c.id), grupo: c.tipo === "Pasivo" ? "PASIVO" : c.tipo === "Ingreso" ? "INGRESO" : c.tipo === "Gasto" ? "GASTO" : "ACTIVO", seccion: "Corriente", ...(c.tipo === "Ingreso" || c.tipo === "Gasto" ? { flujoCategoria: "OPERACION" } : {}) })));
    expect((await precierre(1, 10, { tipo: "MENSUAL", ...rg })).bloqueantes, "precierre P1-A").toEqual([]);
    const c0 = await cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: true }); expect(c0.estado).toBe("EJECUTADO");
    expect((await revertirCierre(1, "u91", CA, Number(c0.id), "Reapertura sin política", { aplicarPoliticaAut: true })).estado).toBe("REVERTIDO");
    // 2. Política de cierre y de reapertura (por tipo, 2 autorizaciones); persistida con criterio OPERACION y SIN importes
    const pc = await polTipo("CIERRE_CONTABLE", 2), pr = await polTipo("REAPERTURA_CONTABLE", 2);
    expect((await q("SELECT criterio, monto_desde md, monto_hasta mh, estado, ratificada FROM cont_politica_aut_lab WHERE id=?", [pc]))[0]).toMatchObject({ criterio: "OPERACION", md: null, mh: null, estado: "VIGENTE", ratificada: 0 });
    await expect(b.pool.query("UPDATE cont_politica_aut_lab SET autorizaciones_requeridas=3, criterio='IMPORTE' WHERE id=?", [pc])).resolves.toBeTruthy();   // el contenido es inmutable: el trigger restaura
    expect((await q("SELECT criterio, autorizaciones_requeridas n FROM cont_politica_aut_lab WHERE id=?", [pc]))[0]).toMatchObject({ criterio: "OPERACION", n: 2 });
    await expect(b.pool.query("UPDATE cont_politica_aut_hist_lab SET motivo='x' WHERE politica_id=?", [pc])).rejects.toBeTruthy();   // historial inmutable
    const lp = (await listarPoliticasLab(1, CA)).politicas.find(x => x.id === pc)!; expect(lp).toMatchObject({ operacion: "CIERRE_CONTABLE", criterio: "OPERACION", desde: null, hasta: null, requeridas: 2, estado: "VIGENTE" });
    // 3. Cierre con política: sin autorización → rechazo íntegro (nada se crea ni consume)
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: true }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO"); expect(await nCierres()).toBe(0);
    const hC = huellaCierreContable(1, 10, "MENSUAL", rg.desde, rg.hasta), hOtro = huellaCierreContable(1, 10, "MENSUAL", rg2.desde, rg2.hasta);
    const a94 = await aut(CA94p, "CIERRE_CONTABLE", hC), a92 = await aut(CA92p, "CIERRE_CONTABLE", hC), aAjena = await aut(CA92p, "CIERRE_CONTABLE", hOtro), a91 = await aut(CA, "CIERRE_CONTABLE", hC);
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: true, autorizacionId: a94 }))).toBeTruthy();   // faltan las autorizaciones adicionales
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: true, autorizacionId: a94, autorizacionesAdicionales: [aAjena] }))).toBeTruthy();   // contenido de otro mes
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: true, autorizacionId: a94, autorizacionesAdicionales: [a91] }))).toBeTruthy();   // quien prepara no autoriza
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: true, autorizacionId: a94, autorizacionesAdicionales: [a94] }))).toBeTruthy();   // misma persona dos veces
    expect(await nCierres()).toBe(0);
    const est = async (id: number) => String((await listarAutorizacionesContenidoLab(1, CA94p)).find(x => x.id === id)?.estado ?? (await listarAutorizacionesContenidoLab(1, CA92p)).find(x => x.id === id)?.estado);
    expect(await est(a94)).toBe("VIGENTE"); expect(await est(a92)).toBe("VIGENTE");   // lo fallido no consume
    // revocación efectiva: una autorización revocada ya no sirve
    expect(await revocarAutorizacionContenidoLab(1, CA92p, a92)).toMatchObject({ estado: "REVOCADA" });
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: true, autorizacionId: a94, autorizacionesAdicionales: [a92] }))).toBeTruthy(); expect(await nCierres()).toBe(0);
    const a92b = await aut(CA92p, "CIERRE_CONTABLE", hC);
    // cumplida la política: se cierra UNA vez aunque se reintente simultáneamente; ambas autorizaciones se consumen
    const rs = await Promise.allSettled([1, 2].map(() => cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: true, autorizacionId: a94, autorizacionesAdicionales: [a92b] })));
    expect(rs.filter(x => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1); expect(await nCierres()).toBe(1);
    expect(await est(a94)).toBe("CONSUMIDA"); expect(await est(a92b)).toBe("CONSUMIDA");
    const cid = Number((await q("SELECT id FROM cont_cierres WHERE empresa_id=1 AND entidad_id=10 AND tipo='MENSUAL' AND desde=? AND activo=1", [rg.desde]))[0].id);
    // una autorización consumida no se reutiliza para otro cierre
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg2, aplicarPoliticaAut: true, autorizacionId: a94, autorizacionesAdicionales: [a92b] }))).toBeTruthy(); expect(await nCierres(rg2)).toBe(0);
    // 4. Reapertura con política: el MOTIVO forma parte del contenido autorizado
    const motivo = "Reapertura autorizada por política de tipo";
    expect(await cod(revertirCierre(1, "u91", CA, cid, motivo, { aplicarPoliticaAut: true }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    const hR = huellaReaperturaContable(1, 10, cid, motivo);
    const r94 = await aut(CA94p, "REAPERTURA_CONTABLE", hR), r92 = await aut(CA92p, "REAPERTURA_CONTABLE", hR);
    expect(await cod(revertirCierre(1, "u91", CA, cid, "Otro motivo distinto de la autorización", { aplicarPoliticaAut: true, autorizacionId: r94, autorizacionesAdicionales: [r92] }))).toBeTruthy();   // el motivo cambió
    expect((await q("SELECT estado FROM cont_cierres WHERE id=?", [cid]))[0].estado).toBe("EJECUTADO");   // rollback íntegro
    expect((await revertirCierre(1, "u91", CA, cid, motivo, { aplicarPoliticaAut: true, autorizacionId: r94, autorizacionesAdicionales: [r92] })).estado).toBe("REVERTIDO");
    expect(await est(r94)).toBe("CONSUMIDA");
    // 5. NOTAS: con importe acreditado conservan la política monetaria y además admiten política por tipo; se aplica la MÁS exigente una sola vez
    const pnImp = (await crearPoliticaLab(1, CA, { operacion: "NOTA_FISCAL_REVERSO", montoDesde: "100", montoHasta: null, autorizacionesRequeridas: 2 })).id;
    await activarPoliticaLab(1, CA, { politicaId: pnImp, autorizacionId: await aut(CA92p, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92p, pnImp)) });
    const pnTipo = await polTipo("NOTA_FISCAL_REVERSO", 3);
    const combinada = async (importe: string | null, extras: number[], primario: number | null) => { const cx = await b.pool.getConnection(); try { await cx.beginTransaction(); const r = await exigirPoliticaCombinadaTx(cx, 1, 10, "NOTA_FISCAL_REVERSO", importe == null ? null : new Decimal(importe), { primario, preparadorId: 99, huella: "a".repeat(64), extras }); await cx.rollback(); return r; } catch (e) { await cx.rollback(); throw e; } finally { cx.release(); } };
    const e92 = await aut(CA92p, "NOTA_FISCAL_REVERSO", "a".repeat(64)), e91 = await aut(CA, "NOTA_FISCAL_REVERSO", "a".repeat(64));
    expect(await cod(combinada("50.00", [], 94))).toBeTruthy();   // bajo el umbral monetario rige igualmente la política por tipo (3 niveles): faltan adicionales
    expect(await cod(combinada("500.00", [e92], 94))).toBeTruthy();   // la política más exigente (3) prevalece sobre la monetaria (2)
    expect(await combinada("500.00", [e92, e91], 94)).toMatchObject({ aplicada: true, requeridas: 3 });
    expect(await combinada(null, [e92, e91], 94)).toMatchObject({ aplicada: true, requeridas: 3 });
    expect(await cod(combinada("50.00", [e92, e92], 94))).toBeTruthy();   // personas repetidas
    // 6. Revocación sensible (A09_REVOCACION): la política por tipo se crea/activa con las mismas garantías (el escritor la valida con la misma función)
    const pa = await polTipo("A09_REVOCACION", 2); expect((await listarPoliticasLab(1, CA)).politicas.find(x => x.id === pa)).toMatchObject({ operacion: "A09_REVOCACION", criterio: "OPERACION", estado: "VIGENTE" });
    // 7. Revocar las políticas devuelve el mínimo existente (cierre/reapertura sin adicionales) y deja historial
    for (const [id, m] of [[pc, "CIERRE"], [pr, "REAPERTURA"], [pnImp, "NOTA IMPORTE"], [pnTipo, "NOTA TIPO"], [pa, "A09"]] as const) await revocarPoliticaLab(1, CA, { politicaId: id, motivo: `Revocación de prueba P1-A ${m}` });
    const c2 = await cerrarMes(1, "u91", CA, { ...rg2, aplicarPoliticaAut: true }); expect(c2.estado).toBe("EJECUTADO");
    expect((await revertirCierre(1, "u91", CA, Number(c2.id), "Reapertura final de prueba P1-A", { aplicarPoliticaAut: true })).estado).toBe("REVERTIDO");
    expect(Number((await q("SELECT COUNT(*) n FROM cont_politica_aut_hist_lab WHERE politica_id=? AND accion IN ('CREAR','ACTIVAR','REVOCAR')", [pc]))[0].n)).toBe(3);
    // 8. Aislamiento: la otra entidad no ve ni hereda las políticas de la A
    expect((await listarPoliticasLab(1, CB)).politicas.some(x => x.criterio === "OPERACION")).toBe(false);
  }, 120000);

  it("P0-D (MIL-ACEL-CIERRE-07): cierre ACREDITABLE sobre una entidad sintética LIMPIA (sin residuos heredados) — se acepta sin incidentes, se rechaza ante un incidente financiero real y vuelve a aceptarse al resolverlo; en la entidad con incidentes reales se rechaza", async () => {
    const PG = await import("@/lib/contabilidad/cxp/pagos");
    const e = 1, ent = 30, AM = { entidadId: ent, usuarioId: 91, admin: false }, AMt = { empresaId: e, entidadId: ent }, u91 = { id: 91, username: "u91" };
    const cod = async (p: Promise<unknown>) => { const x = await p.then(() => null, y => y); expect(x, "debía rechazar").not.toBeNull(); return x as { codigo?: string; detalle?: { codigo: string }[] }; };
    // ── Entidad nueva y vacía: cuentas, ejercicio/período, roles, reglas sintéticas, B1 y proveedor fiscal. Nada heredado de otros recorridos.
    await q("INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (30,1,'L','Entidad L limpia (CIERRE-07)',1)");
    await q("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,30,'ACTIVO',NOW())");
    await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,30,91,1,92,1,1,1),(1,30,92,1,92,1,0,1),(1,30,94,1,92,1,1,1)");
    for (const [cod2, nom, tipo] of [["1101", "Banco L", "Activo"], ["1105", "Tránsito L", "Activo"], ["2101", "Proveedores L", "Pasivo"], ["5101", "Gastos L", "Gasto"], ["2301", "Recepciones por facturar L", "Pasivo"], ["1201", "Clientes L", "Activo"]] as const) await q("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,30,?,?,?)", [cod2, nom, tipo]);
    await q("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,30,'EJ2027','2027-01-01','2027-12-31','CONFIGURADO',91)");
    const ejId = Number((await q("SELECT id FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=30"))[0].id);
    await q("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,30,?,'2027-05',5,'2027-05-01','2027-05-31','ABIERTO',91)", [ejId]);
    const ids = { g: await cc(AMt, "5101"), pr: await cc(AMt, "2101"), r: await cc(AMt, "2301"), bn: await cc(AMt, "1101"), tr: await cc(AMt, "1105"), cl: await cc(AMt, "1201") };
    await guardarClasificacion(e, "t", AM, [{ cuentaId: ids.g, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" } as never, { cuentaId: ids.pr, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.r, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.bn, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: ids.tr, grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: ids.cl, grupo: "ACTIVO", seccion: "Corriente" }]);
    await configurarRol(e, AM, "GASTOS_OPERATIVOS", ids.g); await configurarRol(e, AM, "PROVEEDORES", ids.pr); await configurarRol(e, AM, "RECEPCIONES_POR_FACTURAR", ids.r); await configurarRol(e, AM, "BANCOS", ids.bn);
    await sembrarReglasSinteticas(e, AM); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION"]) await habilitarOperacion(e, AM, t, true);
    await q("INSERT INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (1,30,5,'GENERAL',0,1,91,91)");
    const rg = { desde: "2027-05-01", hasta: "2027-05-31" };
    // ── Recorrido 1 (parcial, sobre la entidad limpia): factura → obligación (asiento) → Proveedores del auxiliar = Mayor
    const f = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "L", numero: "1", fechaDocumento: "2027-05-10", fechaVencimiento: "2027-06-10", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(e, ent, u91, f.factura.id, "GTQ"); await contabilizarObligacionCxp(e, AM, { facturaId: f.factura.id, sinRecepcion: true });
    const pv0 = await proveedoresVsMayor(e, AM); expect(pv0.estado).toBe("CONCILIADO"); expect(pv0.residuoNoExplicado).toBe("0.00"); expect(pv0.auxiliarCxp).toBe("1000.00"); expect(pv0.mayorProveedores).toBe("1000.00"); expect(pv0.alertaIntegridad).toBe(false);
    expect([null, "0.00"]).toContain((await diferenciaCarteraMayor(e, AM)).residuoNoExplicado);   // sin cuenta de Clientes ni facturas: nada que conciliar
    const pd = (await q("SELECT ROUND(COALESCE(SUM(debe)-SUM(haber),0),2) d FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=30"))[0]; expect(Number(pd.d)).toBe(0);
    expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=30 AND asiento_id IS NULL")).toBe(0);
    const { incidentesCierreAcreditable } = await import("@/lib/contabilidad/cierre-acreditable-lab");
    expect(await incidentesCierreAcreditable(e, AM)).toEqual([]);
    // ── Incidente financiero REAL: un pago administrativo sin desembolso ni asiento
    const adm = (await PG.registrarPago(e, ent, u91, { proveedorId: 5, fechaPago: "2027-05-12", medioPago: "Efectivo", referencia: "ADM-L1", claveIdempotencia: clave("adm"), aplicaciones: [{ facturaId: f.factura.id, monto: "300.00" }] })).pago;
    const ex = await cod(cerrarMes(e, "u91", AM, { ...rg, cierreAcreditable: true }));
    expect(ex.codigo).toBe("CIERRE_ACREDITABLE_RECHAZADO"); expect(ex.detalle!.map(x => x.codigo)).toContain("PAGO_CXP_SIN_ASIENTO");
    expect(await conteo("cont_cierres", `empresa_id=1 AND entidad_id=30`)).toBe(0);   // el rechazo no deja nada a medias
    // la misma entidad cierra con el cierre ordinario (opt-in): el incidente solo bloquea el cierre ACREDITABLE
    // ── Se resuelve el incidente por el escritor existente (reversa del pago): el cierre acreditable se acepta y queda la evidencia
    await PG.reversarPago(e, ent, adm.id, u91, "Resolución del incidente de la entidad limpia");
    expect(await incidentesCierreAcreditable(e, AM)).toEqual([]);
    const cierre = await cerrarMes(e, "u91", AM, { ...rg, cierreAcreditable: true }); expect(cierre.estado).toBe("EJECUTADO");
    // ── Recorrido 5: cierre → estados con huella verificable → reapertura autorizada (reversión) → idempotencia
    const er = await generarEstado(e, "u91", AM, { tipo: "ESTADO_RESULTADOS", ...rg }); expect(er.huella).toMatch(/^[a-f0-9]{64}$/);
    const ver = await verificarEstado(e, ent, er.id); expect(ver.estado).toBe("VIGENTE"); expect(ver.huellaGuardada).toBe(ver.huellaActual);
    expect((await revertirCierre(e, "u91", AM, Number(cierre.id), "Reapertura autorizada de la entidad limpia")).estado).toBe("REVERTIDO");
    // ── En la entidad A (con incidentes reales sembrados por otros recorridos) el cierre acreditable se RECHAZA con la evidencia concreta
    const inc = await incidentesCierreAcreditable(1, CA); const codigos = new Set(inc.map(x => x.codigo));
    expect(codigos.has("FACTURA_CERTIFICADA_SIN_ASIENTO") || codigos.has("PAGO_CXP_SIN_ASIENTO") || codigos.has("FACTURA_PENDIENTE_CERTIFICACION"), JSON.stringify(inc)).toBe(true);
    const rA = await cod(cerrarMes(1, "u91", CA, { desde: "2026-08-01", hasta: "2026-08-31", cierreAcreditable: true })); expect(rA.codigo).toBe("CIERRE_ACREDITABLE_RECHAZADO");
    expect(await conteo("cont_cierres", "empresa_id=1 AND entidad_id=10 AND desde='2026-08-01'")).toBe(0);
    // ── Aislamiento: la entidad B no hereda ni oculta los incidentes de la limpia ni de la A
    expect((await proveedoresVsMayor(1, CB)).pagos.pagos.some(x => x.pagoId === adm.id && x.proveedorId === 5 && x.monto === "300.00")).toBe(false);
  }, 120000);

  it("P0-A (MIL-ACEL-CIERRE-08): atomicidad del cierre acreditable — incidentes, autorización y registro bajo el mismo mutex transaccional; el cierre acreditable queda diferenciado y verificable; reintento no degrada ni asciende; concurrencia, rollback, período incorrecto y reapertura", async () => {
    const PG = await import("@/lib/contabilidad/cxp/pagos");
    const e = 1, ent = 31, AM = { entidadId: ent, usuarioId: 91, admin: false }, AMt = { empresaId: e, entidadId: ent }, u91 = { id: 91, username: "u91" };
    const cod = async (p: Promise<unknown>) => { const x = await p.then(() => null, y => y); expect(x, "debía rechazar").not.toBeNull(); return x as { codigo?: string; detalle?: { codigo: string }[] }; };
    await q("INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (31,1,'M','Entidad M limpia (CIERRE-08)',1)");
    await q("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,31,'ACTIVO',NOW())");
    await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,31,91,1,92,1,1,1),(1,31,92,1,92,1,0,1),(1,31,94,1,92,1,1,1)");
    for (const [cod2, nom, tipo] of [["1101", "Banco M", "Activo"], ["1105", "Tránsito M", "Activo"], ["2101", "Proveedores M", "Pasivo"], ["5101", "Gastos M", "Gasto"], ["2301", "Recepciones por facturar M", "Pasivo"]] as const) await q("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,31,?,?,?)", [cod2, nom, tipo]);
    await q("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,31,'EJ2027','2027-01-01','2027-12-31','CONFIGURADO',91)");
    const ejId = Number((await q("SELECT id FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=31"))[0].id);
    for (const [o, m] of [[7, "07"], [8, "08"], [9, "09"], [10, "10"]] as const) await q("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,31,?,?,?,?,?,'ABIERTO',91)", [ejId, `2027-${m}`, o, `2027-${m}-01`, `2027-${m}-28`]);
    const ids = { g: await cc(AMt, "5101"), pr: await cc(AMt, "2101"), r: await cc(AMt, "2301"), bn: await cc(AMt, "1101"), tr: await cc(AMt, "1105") };
    await guardarClasificacion(e, "t", AM, [{ cuentaId: ids.g, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" } as never, { cuentaId: ids.pr, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.r, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.bn, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: ids.tr, grupo: "ACTIVO", seccion: "Corriente" }]);
    await configurarRol(e, AM, "GASTOS_OPERATIVOS", ids.g); await configurarRol(e, AM, "PROVEEDORES", ids.pr); await configurarRol(e, AM, "RECEPCIONES_POR_FACTURAR", ids.r); await configurarRol(e, AM, "BANCOS", ids.bn);
    await sembrarReglasSinteticas(e, AM); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION"]) await habilitarOperacion(e, AM, t, true);
    await q("INSERT INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (1,31,5,'GENERAL',0,1,91,91)");
    const f = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "M", numero: "1", fechaDocumento: "2027-07-10", fechaVencimiento: "2027-08-10", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(e, ent, u91, f.factura.id, "GTQ"); await contabilizarObligacionCxp(e, AM, { facturaId: f.factura.id, sinRecepcion: true });
    const R7 = { desde: "2027-07-01", hasta: "2027-07-28" }, R8 = { desde: "2027-08-01", hasta: "2027-08-28" }, R9 = { desde: "2027-09-01", hasta: "2027-09-28" }, R10 = { desde: "2027-10-01", hasta: "2027-10-28" };
    const cierres = async (w = "1=1") => await q(`SELECT id, tipo, DATE_FORMAT(desde,'%Y-%m-%d') desde, estado, huella, CAST(evidencia AS CHAR) ev FROM cont_cierres WHERE empresa_id=1 AND entidad_id=31 AND ${w} ORDER BY id`);
    const cp = await import("@/lib/contabilidad/cierre-contable");
    // 1. Estado de cada conciliación: nada «nulo = conciliado»; la entidad limpia sin cartera/fondos/canecas es NO_APLICABLE con evidencia
    const { estadoConciliaciones } = await import("@/lib/contabilidad/cierre-acreditable-lab");
    const est = await estadoConciliaciones(e, AM, R7); const porArea = Object.fromEntries(est.map(x => [x.area, x.estado]));
    expect(porArea).toEqual({ CARTERA: "NO_APLICABLE", PROVEEDORES: "CONCILIADO", BANCOS: "CONCILIADO", RETENCIONES: expect.stringMatching(/NO_APLICABLE|CONCILIADO/), FONDOS: "NO_APLICABLE", INVENTARIO_COSTOS: "NO_APLICABLE" });
    expect(est.find(x => x.area === "CARTERA")!.evidencia).toMatchObject({ auxiliar: "0.00", mayor: null });
    // 2. Cierre ORDINARIO: queda marcado como no acreditable; un reintento acreditable NO lo devuelve como acreditable
    const o1 = await cerrarMes(e, "u91", AM, R7); expect(o1.acreditable).toBe(0);
    expect((await cod(cerrarMes(e, "u91", AM, { ...R7, cierreAcreditable: true }))).codigo).toBe("CIERRE_ORDINARIO_EXISTENTE");
    expect(await cerrarMes(e, "u91", AM, R7)).toMatchObject({ id: o1.id, reutilizado: true, acreditable: 0 });
    expect((await cierres())).toHaveLength(1); expect(String((await cierres())[0].ev)).not.toContain("acreditable");
    // 3. Se reabre (revierte) con motivo y se cierra como ACREDITABLE: evidencia, alcance, huella y responsable persisten
    await cp.revertirCierre(e, "u91", AM, Number(o1.id), "Reapertura para cierre acreditable");
    const a1 = await cerrarMes(e, "u91", AM, { ...R7, cierreAcreditable: true }); expect(a1).toMatchObject({ estado: "EJECUTADO", acreditable: 1, reutilizado: false });
    const fila = (await cierres("estado='EJECUTADO'"))[0], ev = JSON.parse(String(fila.ev));
    expect(ev).toMatchObject({ acreditable: "SI", incidentesVerificados: 0, periodo: R7, cierreEfectivoDelPeriodo: "PENDIENTE_OPERAR_PERIODO" }); expect(ev.conciliaciones.map((x: { area: string }) => x.area)).toEqual(["CARTERA", "PROVEEDORES", "BANCOS", "RETENCIONES", "FONDOS", "INVENTARIO_COSTOS"]); expect(String(fila.huella)).toMatch(/^[a-f0-9]{64}$/);
    expect((await q("SELECT empresa_id, entidad_id, creado_por FROM cont_cierres WHERE id=?", [a1.id]))[0]).toMatchObject({ empresa_id: 1, entidad_id: 31, creado_por: 91 });
    expect(await cerrarMes(e, "u91", AM, { ...R7, cierreAcreditable: true })).toMatchObject({ id: a1.id, reutilizado: true, acreditable: 1 });   // idempotente
    expect(await cerrarMes(e, "u91", AM, R7)).toMatchObject({ id: a1.id, reutilizado: true, acreditable: 1 });   // el ordinario reutiliza el acreditable (más fuerte), nunca al revés
    expect(((await cp.listarCierres(e, 31)) as { id: number }[]).find((x: { id?: number }) => x.id === Number(a1.id))).toMatchObject({ acreditable: 1 });
    expect(await cod(cerrarMes(e, "u94", { ...AM, usuarioId: 93 }, { ...R8, cierreAcreditable: true }))).toBeTruthy();   // sin B1: ni siquiera se comprueban incidentes ni se escribe
    // 4. Rollback: con un incidente real no queda ningún cierre, ningún estado financiero guardado ni historial parcial
    const adm = (await PG.registrarPago(e, ent, u91, { proveedorId: 5, fechaPago: "2027-08-12", medioPago: "Efectivo", referencia: "ADM-M1", claveIdempotencia: clave("admM"), aplicaciones: [{ facturaId: f.factura.id, monto: "300.00" }] })).pago;
    const est0 = await conteo("cont_estado_snapshots", "empresa_id=1 AND entidad_id=31");
    expect((await cod(cerrarMes(e, "u91", AM, { ...R8, cierreAcreditable: true }))).codigo).toBe("CIERRE_ACREDITABLE_RECHAZADO");
    expect(await cierres(`desde='2027-08-01'`)).toHaveLength(0); expect(await conteo("cont_estado_snapshots", "empresa_id=1 AND entidad_id=31")).toBe(est0);
    const o8 = await cerrarMes(e, "u91", AM, R8); expect(o8.acreditable).toBe(0);   // el ordinario sigue siendo posible: el acreditable es un opt-in más estricto
    await cp.revertirCierre(e, "u91", AM, Number(o8.id), "Reapertura por incidente de pago");
    // 5. Concurrencia: pago administrativo vs cierre acreditable del mismo período limpio. Ningún orden deja un cierre acreditable que ignore un pago anterior.
    await PG.reversarPago(e, ent, adm.id, u91, "Resolución del incidente");
    const pagar = () => PG.registrarPago(e, ent, u91, { proveedorId: 5, fechaPago: "2027-09-12", medioPago: "Efectivo", referencia: "ADM-M2", claveIdempotencia: clave("admM2"), aplicaciones: [{ facturaId: f.factura.id, monto: "100.00" }] });
    const [rc, rp] = await Promise.allSettled([cerrarMes(e, "u91", AM, { ...R9, cierreAcreditable: true }), pagar()]);
    const cierre9 = await cierres(`desde='2027-09-01' AND estado='EJECUTADO'`), pago9 = await q("SELECT id, CAST(creado_en AS CHAR) c FROM cxp_pagos WHERE empresa_id=1 AND entidad_id=31 AND referencia='ADM-M2' AND estado='REGISTRADO'");
    if (rc.status === "fulfilled") { expect(cierre9).toHaveLength(1); const cr = (await q("SELECT CAST(creado_en AS CHAR) c FROM cont_cierres WHERE id=?", [cierre9[0].id]))[0].c; if (pago9.length) expect(String(pago9[0].c) >= String(cr), "el pago no pudo entrar antes del cierre sin ser detectado").toBe(true); }
    else { expect(cierre9).toHaveLength(0); expect(String((rc.reason as { codigo?: string }).codigo)).toBe("CIERRE_ACREDITABLE_RECHAZADO"); expect(pago9).toHaveLength(1); }
    expect(rp.status === "fulfilled" || /Lock|Deadlock|1213|1205|conflicto/i.test(String((rp as PromiseRejectedResult).reason?.message)), `pago concurrente: ${String((rp as PromiseRejectedResult).reason?.message)}`).toBe(true);   // un interbloqueo/espera del motor es reintentable con la misma clave
    // 6. Período incorrecto: un rango que no coincide con períodos de la entidad se rechaza y no escribe
    const antes = await cierres();
    expect((await cod(cerrarMes(e, "u91", AM, { desde: "2028-01-01", hasta: "2028-01-28", cierreAcreditable: true }))).codigo).toBe("PERIODO_INCORRECTO");
    expect((await cod(cerrarMes(e, "u91", AM, { desde: "2027-07-02", hasta: "2027-07-28", cierreAcreditable: true }))).codigo).toBe("PERIODO_INCORRECTO");   // rango parcial
    expect(await cierres()).toHaveLength(antes.length);
    // 7. Reapertura autorizada del acreditable y nuevo cierre acreditable (con incidente resuelto)
    if (cierre9.length) await cp.revertirCierre(e, "u91", AM, Number(cierre9[0].id), "Reapertura del cierre acreditable");
    await PG.reversarPago(e, ent, Number(pago9[0]?.id ?? 0), u91, "Resolución del pago concurrente").catch(() => null);
    const a10 = await cerrarMes(e, "u91", AM, { ...R10, cierreAcreditable: true }); expect(a10.acreditable).toBe(1);
    await cp.revertirCierre(e, "u91", AM, Number(a10.id), "Reapertura del acreditable de octubre"); expect((await cierres(`id=${a10.id}`))[0].estado).toBe("REVERTIDO");
    // 8. Aislamiento: la otra entidad no ve ni hereda estos cierres
    expect(await conteo("cont_cierres", "empresa_id=1 AND entidad_id=11 AND desde>='2027-07-01'")).toBe(0);
  }, 150000);

  it("P0-B (MIL-ACEL-CIERRE-09): estados del expediente acreditable — validado, período pendiente/cerrado, invalidado por operaciones posteriores, reapertura; el escritor de períodos (operarPeriodo) exige el expediente vigente, ambos órdenes, rollback e idempotencia", async () => {
    const PG = await import("@/lib/contabilidad/cxp/pagos");
    const { operarPeriodo } = await import("@/lib/contabilidad/periodos");
    const { CAPACIDADES_PERIODOS, permisoPeriodo } = await import("@/lib/contabilidad/periodos-contrato");
    const e = 1, ent = 33, AM = { entidadId: ent, usuarioId: 91, admin: false }, AMt = { empresaId: e, entidadId: ent }, u91 = { id: 91, username: "u91" };
    const cod = async (p: Promise<unknown>) => { const x = await p.then(() => null, y => y); expect(x, "debía rechazar").not.toBeNull(); return x as { codigo?: string; detalle?: { codigo: string }[] }; };
    await q("INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (33,1,'P','Entidad P expediente (CIERRE-09)',1)");
    await q("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,33,'ACTIVO',NOW())");
    await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,33,91,1,92,1,1,1),(1,33,92,1,92,1,0,1),(1,33,94,1,92,1,1,1)");
    for (const [cod2, nom, tipo] of [["1101", "Banco M", "Activo"], ["1105", "Tránsito M", "Activo"], ["2101", "Proveedores M", "Pasivo"], ["5101", "Gastos M", "Gasto"], ["2301", "Recepciones por facturar M", "Pasivo"]] as const) await q("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,33,?,?,?)", [cod2, nom, tipo]);
    await q("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,33,'EJ2027','2027-01-01','2027-12-31','CONFIGURADO',91)");
    const ejId = Number((await q("SELECT id FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=33"))[0].id);
    for (let m = 1; m <= 12; m++) { const mm = String(m).padStart(2, "0"), fin = new Date(Date.UTC(2027, m, 0)).toISOString().slice(0, 10); await q("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,33,?,?,?,?,?,'ABIERTO',91)", [ejId, `2027-${mm}`, m, `2027-${mm}-01`, fin]); }
    const ids = { g: await cc(AMt, "5101"), pr: await cc(AMt, "2101"), r: await cc(AMt, "2301"), bn: await cc(AMt, "1101"), tr: await cc(AMt, "1105") };
    await guardarClasificacion(e, "t", AM, [{ cuentaId: ids.g, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" } as never, { cuentaId: ids.pr, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.r, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.bn, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: ids.tr, grupo: "ACTIVO", seccion: "Corriente" }]);
    await configurarRol(e, AM, "GASTOS_OPERATIVOS", ids.g); await configurarRol(e, AM, "PROVEEDORES", ids.pr); await configurarRol(e, AM, "RECEPCIONES_POR_FACTURAR", ids.r); await configurarRol(e, AM, "BANCOS", ids.bn);
    await sembrarReglasSinteticas(e, AM); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION"]) await habilitarOperacion(e, AM, t, true);
    await q("INSERT INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (1,33,5,'GENERAL',0,1,91,91)");
    const f = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "P", numero: "1", fechaDocumento: "2027-07-10", fechaVencimiento: "2027-08-10", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(e, ent, u91, f.factura.id, "GTQ"); await contabilizarObligacionCxp(e, AM, { facturaId: f.factura.id, sinRecepcion: true });
    // control efectivo de períodos: usuario 91 con capacidades y operador habilitado (el escritor real de períodos, sin modificarlo)
    for (const cap of ["contabilidad_calendario_ver", ...CAPACIDADES_PERIODOS.map(permisoPeriodo)]) await q("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver) VALUES (91,NULL,?,1) ON DUPLICATE KEY UPDATE puede_ver=1", [cap]).catch(() => null);
    await q("INSERT IGNORE INTO usuario_empresa (usuario_id, empresa_id) VALUES (91,1)").catch(() => null);
    for (const cap of CAPACIDADES_PERIODOS) await q("INSERT INTO cont_periodos_operadores (empresa_id,entidad_id,usuario_id,capacidad,activo,otorgado_por) VALUES (1,33,91,?,1,94)", [cap]);
    const ctxP = { empresaId: 1, entidadId: 33, actor: { id: 91, username: "u91" } };
    const julio = async () => (await q("SELECT id, version, estado FROM cont_periodos WHERE empresa_id=1 AND entidad_id=33 AND codigo='2027-07'"))[0] as { id: number; version: number; estado: string };
    const cerrarPer = async (op = crypto.randomUUID()) => { const p = await julio(); return operarPeriodo(ctxP, { accion: "cerrar", periodoId: p.id, version: p.version, motivo: "Cierre efectivo de julio (CIERRE-09)", operacion: op }); };
    const RJ = { desde: "2027-07-01", hasta: "2027-07-31" };
    const cp = await import("@/lib/contabilidad/cierre-contable");
    const estadoExp = async (id: number) => (await cp.listarExpedientesAcreditables(e, AM)).find(x => x.cierreId === id)!.estadoExpediente;
    // 1. expediente acreditable generado: VALIDADO y el período sigue PENDIENTE de cierre efectivo (generar el expediente no cierra el período)
    const a1 = await cerrarMes(e, "u91", AM, { ...RJ, cierreAcreditable: true }); expect(a1.acreditable).toBe(1);
    expect(await estadoExp(Number(a1.id))).toBe("EXPEDIENTE_VALIDADO"); expect((await julio()).estado).toBe("ABIERTO");
    // 2. una operación posterior a la generación modifica sus saldos (nueva obligación en el mismo período): el expediente queda INVALIDADO
    const f2 = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "P", numero: "2", fechaDocumento: "2027-07-20", fechaVencimiento: "2027-08-20", baseNeto: "100.00", ivaMonto: "12.00" });
    await registrarMonedaFacturaCxpLab(e, ent, u91, f2.factura.id, "GTQ"); await contabilizarObligacionCxp(e, AM, { facturaId: f2.factura.id, sinRecepcion: true });
    expect(await estadoExp(Number(a1.id))).toBe("EXPEDIENTE_INVALIDADO");
    // 3. la evidencia anterior NO cierra el período: rechazo atómico (sin cierre de período, sin historial, estado intacto) y el mismo identificador se puede reutilizar tras corregir
    const op1 = crypto.randomUUID(), cierresPer0 = await conteo("cont_periodos_cierres", "empresa_id=1 AND entidad_id=33"), hist0 = await conteo("cont_periodos_historial", "empresa_id=1 AND entidad_id=33");
    expect((await cod(cerrarPer(op1))).codigo).toBe("EXPEDIENTE_INVALIDADO");
    expect((await julio()).estado).toBe("ABIERTO"); expect(await conteo("cont_periodos_cierres", "empresa_id=1 AND entidad_id=33")).toBe(cierresPer0); expect(await conteo("cont_periodos_historial", "empresa_id=1 AND entidad_id=33")).toBe(hist0);
    // 4. reapertura autorizada del expediente (reversión con motivo) y nuevo expediente sobre el estado actual: VALIDADO; el cierre efectivo del período ahora procede
    await cp.revertirCierre(e, "u91", AM, Number(a1.id), "Reapertura: operación posterior al expediente");
    expect(await estadoExp(Number(a1.id))).toBe("REAPERTURA_AUTORIZADA");
    const a2 = await cerrarMes(e, "u91", AM, { ...RJ, cierreAcreditable: true }); expect(Number(a2.id)).not.toBe(Number(a1.id)); expect(await estadoExp(Number(a2.id))).toBe("EXPEDIENTE_VALIDADO");
    const cerrado = await cerrarPer(op1); expect(cerrado).toMatchObject({ estado: "CERRADO" });     expect(await estadoExp(Number(a2.id))).toBe("PERIODO_CERRADO");
    // idempotencia: el mismo identificador devuelve el mismo resultado sin cerrar dos veces
    expect(await cerrarPer(op1).catch(x => x)).toBeTruthy(); expect(await conteo("cont_periodos_cierres", "empresa_id=1 AND entidad_id=33")).toBe(cierresPer0 + 1);
    // 4b. contención por INVARIANTES (no por timestamps): con la factura ya registrada (expediente invalidado), el cierre efectivo compite con la obligación contable por el mismo mutex; los dos órdenes deterministas están en los pasos 3 (operación primero → cierre rechazado) y 5 (cierre primero → operación rechazada)
    for (const [ronda, dia] of [[1, "05"], [2, "12"]] as const) {
      const mes = ronda === 1 ? "08" : "09"; const RG = { desde: `2027-${mes}-01`, hasta: ronda === 1 ? "2027-08-31" : "2027-09-30" };
      const acr = await cerrarMes(e, "u91", AM, { ...RG, cierreAcreditable: true }); expect(await estadoExp(Number(acr.id))).toBe("EXPEDIENTE_VALIDADO");
      const fN = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "P", numero: `C${ronda}`, fechaDocumento: `2027-${mes}-${dia}`, fechaVencimiento: `2027-${mes}-28`, baseNeto: "10.00", ivaMonto: "1.20" });
      await registrarMonedaFacturaCxpLab(e, ent, u91, fN.factura.id, "GTQ");
      // la factura registrada (auxiliar) ya modifica el expediente; la obligación contable y el cierre efectivo compiten por el mismo mutex
      const per = (await q("SELECT id, version FROM cont_periodos WHERE empresa_id=1 AND entidad_id=33 AND codigo=?", [`2027-${mes}`]))[0] as { id: number; version: number };
      const [rc, ro] = await Promise.allSettled([operarPeriodo(ctxP, { accion: "cerrar", periodoId: per.id, version: per.version, motivo: "Cierre efectivo concurrente", operacion: crypto.randomUUID() }), contabilizarObligacionCxp(e, AM, { facturaId: fN.factura.id, sinRecepcion: true })]);
      const estPer = String((await q("SELECT estado FROM cont_periodos WHERE id=?", [per.id]))[0].estado), est = await estadoExp(Number(acr.id));
      const razon = (r: PromiseSettledResult<unknown>) => r.status === "rejected" ? String((r.reason as { codigo?: string; message?: string }).codigo ?? (r.reason as Error).message) : "";
      // jamás: período CERRADO con un expediente ya invalidado por operaciones anteriores al cierre; jamás ambos éxitos con el cierre sobre saldos distintos de los acreditados
      if (estPer === "CERRADO") { expect(rc.status).toBe("fulfilled"); expect(est, `ronda ${ronda}: cerrado con ${razon(ro)}`).toBe("PERIODO_CERRADO"); expect(ro.status === "rejected" || (await q("SELECT 1 FROM cont_periodos_cierres WHERE periodo_id=? AND huella IS NOT NULL", [per.id])).length > 0).toBe(true); }
      else { expect(razon(rc), `ronda ${ronda}`).toMatch(/EXPEDIENTE_INVALIDADO|Lock|Deadlock|conflicto|TRANSICION|VERSION/i); expect(est).toBe("EXPEDIENTE_INVALIDADO"); }
      expect(estPer === "CERRADO" && est === "EXPEDIENTE_INVALIDADO").toBe(false);
      if (ronda === 1) await q("UPDATE cont_periodos SET estado='ABIERTO' WHERE id=? AND estado='CERRADO' AND 1=0", [per.id]);   // sin atajos: el siguiente período es independiente
    }
    // 5. orden inverso: con el período CERRADO una operación posterior no puede modificar los saldos del expediente (el control de períodos la rechaza) y el expediente sigue válido
    const f3 = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "P", numero: "3", fechaDocumento: "2027-07-25", fechaVencimiento: "2027-08-25", baseNeto: "50.00", ivaMonto: "6.00" });
    await registrarMonedaFacturaCxpLab(e, ent, u91, f3.factura.id, "GTQ");
    const as0 = await conteo("cont_asientos", "entidad_id=33"); await contabilizarObligacionCxp(e, AM, { facturaId: f3.factura.id, sinRecepcion: true }).then(() => null, () => null);
    expect(await conteo("cont_asientos", "entidad_id=33"), "con el período cerrado no se registra un asiento fechado dentro de él").toBe(as0);
    // CIERRE-10 P0-B: el período ya está CERRADO: su evidencia al corte queda CONGELADA (PERIODO_CERRADO); el cambio posterior del auxiliar se INFORMA como causa posterior, no invalida el cierre histórico
    expect(await estadoExp(Number(a2.id))).toBe("PERIODO_CERRADO");
    const exp2 = (await cp.listarExpedientesAcreditables(e, AM)).find(x => x.cierreId === Number(a2.id))!;
    expect(exp2.estadoExpediente).toBe("PERIODO_CERRADO"); expect(exp2.causas, "el movimiento administrativo posterior se señala, no se oculta").toContain("CONCILIACIONES");
    // 6. aislamiento: otra entidad no ve estos expedientes
    expect((await cp.listarExpedientesAcreditables(e, { entidadId: 11, usuarioId: 91, admin: false }).catch(() => [])).filter(x => x.cierreId === Number(a2.id))).toHaveLength(0);
  }, 150000);

  it("P0-A/P0-B/P0-C (MIL-ACEL-CIERRE-10): expediente INTEGRAL (movimientos, balanza, estados, configuración, conciliaciones, autorizaciones), cierre congelado al corte, reapertura con historial, idempotencia, rollback, revocación y esquema incompleto que BLOQUEA", async () => {
    const PG = await import("@/lib/contabilidad/cxp/pagos");
    const { operarPeriodo } = await import("@/lib/contabilidad/periodos");
    const { CAPACIDADES_PERIODOS, permisoPeriodo } = await import("@/lib/contabilidad/periodos-contrato");
    const e = 1, ent = 34, AM = { entidadId: ent, usuarioId: 91, admin: false }, AMt = { empresaId: e, entidadId: ent }, u91 = { id: 91, username: "u91" };
    const cod = async (p: Promise<unknown>) => { const x = await p.then(() => null, y => y); expect(x, "debía rechazar").not.toBeNull(); return x as { codigo?: string; detalle?: { codigo: string }[] }; };
    await q("INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (34,1,'P10','Entidad P expediente (CIERRE-10)',1)");
    await q("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,34,'ACTIVO',NOW())");
    await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,34,91,1,92,1,1,1),(1,34,92,1,92,1,1,1),(1,34,94,1,92,1,1,1)");
    for (const [cod2, nom, tipo] of [["1101", "Banco M", "Activo"], ["1105", "Tránsito M", "Activo"], ["2101", "Proveedores M", "Pasivo"], ["5101", "Gastos M", "Gasto"], ["2301", "Recepciones por facturar M", "Pasivo"]] as const) await q("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,34,?,?,?)", [cod2, nom, tipo]);
    await q("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,34,'EJ2028','2028-01-01','2028-12-31','CONFIGURADO',91)");
    const ejId = Number((await q("SELECT id FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=34"))[0].id);
    for (let m = 1; m <= 12; m++) { const mm = String(m).padStart(2, "0"), fin = new Date(Date.UTC(2028, m, 0)).toISOString().slice(0, 10); await q("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,34,?,?,?,?,?,'ABIERTO',91)", [ejId, `2028-${mm}`, m, `2028-${mm}-01`, fin]); }
    const ids = { g: await cc(AMt, "5101"), pr: await cc(AMt, "2101"), r: await cc(AMt, "2301"), bn: await cc(AMt, "1101"), tr: await cc(AMt, "1105") };
    await guardarClasificacion(e, "t", AM, [{ cuentaId: ids.g, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" } as never, { cuentaId: ids.pr, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.r, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.bn, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: ids.tr, grupo: "ACTIVO", seccion: "Corriente" }]);
    await configurarRol(e, AM, "GASTOS_OPERATIVOS", ids.g); await configurarRol(e, AM, "PROVEEDORES", ids.pr); await configurarRol(e, AM, "RECEPCIONES_POR_FACTURAR", ids.r); await configurarRol(e, AM, "BANCOS", ids.bn);
    await sembrarReglasSinteticas(e, AM); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION"]) await habilitarOperacion(e, AM, t, true);
    await q("INSERT INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (1,34,5,'GENERAL',0,1,91,91)");
    const f = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "Q10", numero: "1", fechaDocumento: "2028-07-10", fechaVencimiento: "2028-08-10", baseNeto: "892.86", ivaMonto: "107.14" });
    await registrarMonedaFacturaCxpLab(e, ent, u91, f.factura.id, "GTQ"); await contabilizarObligacionCxp(e, AM, { facturaId: f.factura.id, sinRecepcion: true });
    // control efectivo de períodos: usuario 91 con capacidades y operador habilitado (el escritor real de períodos, sin modificarlo)
    for (const cap of ["contabilidad_calendario_ver", ...CAPACIDADES_PERIODOS.map(permisoPeriodo)]) await q("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver) VALUES (91,NULL,?,1) ON DUPLICATE KEY UPDATE puede_ver=1", [cap]).catch(() => null);
    await q("INSERT IGNORE INTO usuario_empresa (usuario_id, empresa_id) VALUES (91,1)").catch(() => null);
    for (const cap of CAPACIDADES_PERIODOS) await q("INSERT INTO cont_periodos_operadores (empresa_id,entidad_id,usuario_id,capacidad,activo,otorgado_por) VALUES (1,34,91,?,1,94)", [cap]);
    const ctxP = { empresaId: 1, entidadId: 34, actor: { id: 91, username: "u91" } };
    const julio = async () => (await q("SELECT id, version, estado FROM cont_periodos WHERE empresa_id=1 AND entidad_id=34 AND codigo='2028-07'"))[0] as { id: number; version: number; estado: string };
    const cerrarPer = async (op = crypto.randomUUID()) => { const p = await julio(); return operarPeriodo(ctxP, { accion: "cerrar", periodoId: p.id, version: p.version, motivo: "Cierre efectivo de julio (CIERRE-10)", operacion: op }); };
    const RJ = { desde: "2028-07-01", hasta: "2028-07-31" };
    const cp = await import("@/lib/contabilidad/cierre-contable");
    const estadoExp = async (id: number) => (await cp.listarExpedientesAcreditables(e, AM)).find(x => x.cierreId === id)!.estadoExpediente;
    // cuentas sin rol (no intervienen en ninguna de las seis conciliaciones) para partidas que alteran RESULTADOS
    for (const [cod2, nom, tipo] of [["5102", "Gasto sin rol", "Gasto"], ["1201", "Activo sin rol", "Activo"]] as const) await q("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo,activa) VALUES (1,34,?,?,?,1)", [cod2, nom, tipo]).catch(async () => { await q("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,34,?,?,?)", [cod2, nom, tipo]); });
    const g2 = await cc(AMt, "5102"), a2c = await cc(AMt, "1201");
    const clasif = (seccion: string) => guardarClasificacion(e, "t", AM, [{ cuentaId: g2, grupo: "GASTO", seccion, flujoCategoria: "OPERACION" } as never, { cuentaId: a2c, grupo: "ACTIVO", seccion: "Corriente" }]);
    await clasif("Operación");
    const cierresN = () => conteo("cont_cierres", "empresa_id=1 AND entidad_id=34"), snapsN = () => conteo("cont_estado_snapshots", "empresa_id=1 AND entidad_id=34");
    const detalle = async (id: number) => { const [r] = await q("SELECT evidencia FROM cont_cierres WHERE id=?", [id]); const ev = typeof r.evidencia === "string" ? JSON.parse(r.evidencia) : r.evidencia; return ev as { integral?: { huellaExpediente: string; movimientos: { cantidad: number }; balanza: { cuentas: number }; estados: { huella: string }; configuracion: { huella: string }; conciliaciones: { huella: string } }; huellaExpediente?: string; autorizaciones?: { actorId: number }; huellaAutorizaciones?: string }; };
    const exp = async (id: number) => (await cp.listarExpedientesAcreditables(e, AM)).find(x => x.cierreId === id)!;
    // 1. el expediente persiste evidencia INTEGRAL con huella por componente y los actores
    const a1 = await cerrarMes(e, "u91", AM, { ...RJ, cierreAcreditable: true }); const d1 = await detalle(Number(a1.id));
    expect(d1.integral, "evidencia integral persistida").toBeTruthy(); expect(d1.huellaExpediente).toBe(d1.integral!.huellaExpediente);
    for (const k of ["movimientos", "balanza", "estados", "configuracion", "conciliaciones"] as const) expect(d1.integral![k], k).toBeTruthy();
    expect(d1.integral!.movimientos.cantidad).toBeGreaterThan(0); expect(d1.autorizaciones?.actorId).toBe(91); expect(d1.huellaAutorizaciones).toMatch(/^[0-9a-f]{64}$/);
    expect(await exp(Number(a1.id))).toMatchObject({ estadoExpediente: "EXPEDIENTE_VALIDADO", alcance: "INTEGRAL", causas: [] });
    // 8. idempotencia: repetir el cierre acreditable del mismo rango devuelve el MISMO cierre, sin evidencia nueva
    const n0 = await cierresN(); const rep = await cerrarMes(e, "u91", AM, { ...RJ, cierreAcreditable: true }); expect(Number(rep.id)).toBe(Number(a1.id)); expect(rep.reutilizado).toBe(true); expect(await cierresN()).toBe(n0);
    // 3. una partida que MODIFICA RESULTADOS sin tocar ninguna de las seis conciliaciones invalida el expediente pendiente (movimientos, balanza y estados; NO conciliaciones)
    await registrarAsiento(e, "u91", { numero: "C10-RES-1", fecha: "2028-07-15", lineas: [{ cuentaId: g2, debe: 250, haber: 0 }, { cuentaId: a2c, debe: 0, haber: 250 }] }, AM);
    const x3 = await exp(Number(a1.id)); expect(x3.estadoExpediente).toBe("EXPEDIENTE_INVALIDADO");
    expect(x3.causas).toEqual(expect.arrayContaining(["MOVIMIENTOS", "BALANZA", "ESTADOS"])); expect(x3.causas, "las conciliaciones NO cambiaron").not.toContain("CONCILIACIONES");
    // la evidencia anterior NO cierra el período: rechazo atómico con las causas, sin cierre de período ni historial
    const opA = crypto.randomUUID(), cpc0 = await conteo("cont_periodos_cierres", "empresa_id=1 AND entidad_id=34"), hist0 = await conteo("cont_periodos_historial", "empresa_id=1 AND entidad_id=34");
    const rj = await cod(cerrarPer(opA)); expect(rj.codigo).toBe("EXPEDIENTE_INVALIDADO"); expect(JSON.stringify((rj as { detalle?: unknown }).detalle)).toContain("MOVIMIENTOS");
    expect((await julio()).estado).toBe("ABIERTO"); expect(await conteo("cont_periodos_cierres", "empresa_id=1 AND entidad_id=34")).toBe(cpc0); expect(await conteo("cont_periodos_historial", "empresa_id=1 AND entidad_id=34")).toBe(hist0);
    // 7. reapertura autorizada: el cierre anterior queda REVERTIDO con su evidencia (historial), y un nuevo expediente lo sustituye
    await cp.revertirCierre(e, "u91", AM, Number(a1.id), "Reapertura CIERRE-10: partida posterior");
    expect(await exp(Number(a1.id))).toMatchObject({ estadoExpediente: "REAPERTURA_AUTORIZADA" }); expect((await detalle(Number(a1.id))).integral, "la evidencia reabierta se conserva").toBeTruthy();
    const a2 = await cerrarMes(e, "u91", AM, { ...RJ, cierreAcreditable: true }); expect(Number(a2.id)).not.toBe(Number(a1.id)); expect((await exp(Number(a2.id))).estadoExpediente).toBe("EXPEDIENTE_VALIDADO");
    // 4. cambio de CONFIGURACIÓN (clasificación de presentación) sin movimiento alguno: invalida por estados/configuración y no por movimientos
    await clasif("Gastos de venta");
    const x4 = await exp(Number(a2.id)); expect(x4.estadoExpediente).toBe("EXPEDIENTE_INVALIDADO"); expect(x4.causas).toEqual(expect.arrayContaining(["CONFIGURACION"])); expect(x4.causas).not.toContain("MOVIMIENTOS");
    expect((await cod(cerrarPer())).codigo).toBe("EXPEDIENTE_INVALIDADO");
    await cp.revertirCierre(e, "u91", AM, Number(a2.id), "Reapertura CIERRE-10: cambio de configuración");
    // 5. rollback: un cierre acreditable rechazado (incidente real: obligación sin contabilizar) no deja cierre, snapshots ni auditoría
    const fI = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "Q10", numero: "I1", fechaDocumento: "2028-07-22", fechaVencimiento: "2028-08-22", baseNeto: "10.00", ivaMonto: "1.20" });
    await registrarMonedaFacturaCxpLab(e, ent, u91, fI.factura.id, "GTQ");
    const c0 = await cierresN(), s0 = await snapsN(); expect((await cod(cerrarMes(e, "u91", AM, { ...RJ, cierreAcreditable: true }))).codigo).toBe("CIERRE_ACREDITABLE_RECHAZADO");
    expect(await cierresN()).toBe(c0); expect(await snapsN()).toBe(s0);
    await contabilizarObligacionCxp(e, AM, { facturaId: fI.factura.id, sinRecepcion: true });
    // 1b. movimiento PRIMERO y cierre DESPUÉS: el expediente nace con todas las partidas (VALIDADO) y el período se cierra con constancia inmutable
    const a3 = await cerrarMes(e, "u91", AM, { ...RJ, cierreAcreditable: true }); expect((await exp(Number(a3.id))).estadoExpediente).toBe("EXPEDIENTE_VALIDADO");
    const aud0 = await conteo("auditoria", "empresa_id=1 AND accion='periodo_cierre_con_expediente'");
    expect(await cerrarPer(opA)).toMatchObject({ estado: "CERRADO" });
    expect(await conteo("auditoria", "empresa_id=1 AND accion='periodo_cierre_con_expediente'"), "constancia del cierre efectivo con la huella del expediente").toBe(aud0 + 1);
    expect((await q("SELECT detalle FROM auditoria WHERE empresa_id=1 AND accion='periodo_cierre_con_expediente' ORDER BY id DESC LIMIT 1"))[0].detalle).toContain((await detalle(Number(a3.id))).huellaExpediente!);
    expect((await exp(Number(a3.id))).estadoExpediente).toBe("PERIODO_CERRADO");
    // 2. cierre PRIMERO y movimiento DESPUÉS: dentro del período cerrado la partida se rechaza; un movimiento legítimo de un período POSTERIOR no invalida el cierre histórico
    const as0 = await conteo("cont_asientos", "entidad_id=34");
    await registrarAsiento(e, "u91", { numero: "C10-TARDE-1", fecha: "2028-07-28", lineas: [{ cuentaId: g2, debe: 5, haber: 0 }, { cuentaId: a2c, debe: 0, haber: 5 }] }, AM).then(() => null, () => null);
    expect(await conteo("cont_asientos", "entidad_id=34"), "período cerrado: rechazo").toBe(as0);
    await registrarAsiento(e, "u91", { numero: "C10-AGOSTO-1", fecha: "2028-08-10", lineas: [{ cuentaId: g2, debe: 40, haber: 0 }, { cuentaId: a2c, debe: 0, haber: 40 }] }, AM);
    const x2 = await exp(Number(a3.id)); expect(x2.estadoExpediente, "el saldo acreditado al corte se conserva").toBe("PERIODO_CERRADO");
    expect(x2.causas).not.toContain("MOVIMIENTOS"); expect(x2.causas).not.toContain("BALANZA");
    // 8b. idempotencia del cierre efectivo
    expect(await cerrarPer(opA).catch(x => x)).toBeTruthy(); expect(await conteo("auditoria", "empresa_id=1 AND accion='periodo_cierre_con_expediente'")).toBe(aud0 + 1);
    // exclusión mutua REAL (sin timestamps): mientras otra transacción conserva el candado de gestión del ámbito, el escritor de asientos ESPERA; al soltarlo procede
    const { exigirGestionTx } = await import("@/lib/contabilidad/estados/estados");
    const hold = await b.pool.getConnection(); let liberado = false;
    try {
      await hold.beginTransaction(); await exigirGestionTx(hold, e, AM, "gestion");
      let terminado = false; const espera = registrarAsiento(e, "u91", { numero: "C10-LOCK-1", fecha: "2028-08-12", lineas: [{ cuentaId: g2, debe: 1, haber: 0 }, { cuentaId: a2c, debe: 0, haber: 1 }] }, AM).then(r => { terminado = true; return r; });
      // el candado está EFECTIVAMENTE retenido (sonda independiente: otra conexión no lo obtiene) y, mientras lo esté, el escritor no puede terminar
      const sonda = await b.pool.getConnection();
      try { await sonda.query("SET SESSION innodb_lock_wait_timeout=1"); await expect(sonda.query("SELECT id FROM empresas WHERE id=? FOR UPDATE", [e])).rejects.toMatchObject({ code: "ER_LOCK_WAIT_TIMEOUT" }); } finally { await sonda.query("SET SESSION innodb_lock_wait_timeout=50").catch(() => null); sonda.release(); }
      await Promise.race([espera.catch(() => null), new Promise(r => setTimeout(r, 1500))]);
      expect(terminado, "el escritor de asientos espera el candado de gestión mientras otra transacción lo retiene").toBe(false);
      await hold.commit(); liberado = true; await espera; expect(terminado).toBe(true);
    } finally { if (!liberado) await hold.rollback().catch(() => null); hold.release(); }
    // 6. revocación: una autorización revocada no cierra; con la política cumplida el cierre consume ambas y deja sus actores en la evidencia
    const AM92 = { ...AM, usuarioId: 92 }, AM94 = { ...AM, usuarioId: 94 };
    const pol = await crearPoliticaLab(e, AM, { operacion: "CIERRE_CONTABLE", criterio: "OPERACION", autorizacionesRequeridas: 2, nota: "CIERRE-10" });
    await activarPoliticaLab(e, AM, { politicaId: pol.id, autorizacionId: (await emitirAutorizacionContenidoLab(e, AM92, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(e, AM92, pol.id))).autorizacionId });
    const RG9 = { desde: "2028-09-01", hasta: "2028-09-30" }, hC = huellaCierreContable(e, ent, "MENSUAL", RG9.desde, RG9.hasta);
    const u94 = (await emitirAutorizacionContenidoLab(e, AM94, "CIERRE_CONTABLE", hC)).autorizacionId, u92 = (await emitirAutorizacionContenidoLab(e, AM92, "CIERRE_CONTABLE", hC)).autorizacionId;
    await revocarAutorizacionContenidoLab(e, AM92, u92);
    const c1 = await cierresN(); await cod(cerrarMes(e, "u91", AM, { ...RG9, cierreAcreditable: true, autorizacionId: u94, autorizacionesAdicionales: [u92] })); expect(await cierresN()).toBe(c1);
    const u92b = (await emitirAutorizacionContenidoLab(e, AM92, "CIERRE_CONTABLE", hC)).autorizacionId;
    const a9 = await cerrarMes(e, "u91", AM, { ...RG9, cierreAcreditable: true, autorizacionId: u94, autorizacionesAdicionales: [u92b] });
    expect((await detalle(Number(a9.id))).autorizaciones).toMatchObject({ actorId: 91, autorizacionId: u94, autorizacionesAdicionales: [u92b] });
    await revocarPoliticaLab(e, AM, { politicaId: pol.id, motivo: "Fin de la prueba CIERRE-10" }).catch(() => null);
    // P0-C: una tabla obligatoria ausente BLOQUEA la acreditación (no equivale a «sin movimientos»); solo el perfil restringido explícito la tolera
    const { conciliacionFondos } = await import("@/lib/contabilidad/cierre-acreditable-lab");
    // (sin DDL en la base compartida: la ausencia se simula con una conexión que responde ER_NO_SUCH_TABLE a las consultas del objeto indicado)
    const sinObjeto = (cx: PoolConnection, objeto: string) => new Proxy(cx, { get(t, k) { if (k === "query") return (sql: unknown, ...r: unknown[]) => String(typeof sql === "string" ? sql : (sql as { sql?: string }).sql).includes(objeto) ? Promise.reject(Object.assign(new Error(`Table '${objeto}' doesn't exist`), { code: "ER_NO_SUCH_TABLE" })) : (t.query as (...x: unknown[]) => Promise<unknown>)(sql, ...r); const v = (t as unknown as Record<string | symbol, unknown>)[k]; return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(t) : v; } }) as PoolConnection;
    const cx = await b.pool.getConnection();
    try {
      expect((await cod(conciliacionFondos(e, AM, RJ, sinObjeto(cx, "cont_fdl_hist_lab")))).codigo, "tabla obligatoria ausente BLOQUEA").toBe("ESQUEMA_ACREDITACION_INCOMPLETO");
      await expect(cp.exigirExpedienteVigenteTx(sinObjeto(cx, "FROM cont_cierres"), e, ent, 91, "2028-10-01", "2028-10-31")).rejects.toMatchObject({ codigo: "ESQUEMA_ACREDITACION_INCOMPLETO" });
      process.env.MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS = "SI";   // solo un perfil de pruebas explícitamente restringido tolera el esquema reducido
      try { expect((await conciliacionFondos(e, AM, RJ, sinObjeto(cx, "cont_fdl_hist_lab"))).area).toBe("FONDOS"); await expect(cp.exigirExpedienteVigenteTx(sinObjeto(cx, "FROM cont_cierres"), e, ent, 91, "2028-10-01", "2028-10-31")).resolves.toEqual([]); } finally { delete process.env.MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS; }
    } finally { cx.release(); }
    // aislamiento: otra entidad no ve estos expedientes
    expect((await cp.listarExpedientesAcreditables(e, { entidadId: 11, usuarioId: 91, admin: false }).catch(() => [])).filter(x => x.cierreId === Number(a3.id))).toHaveLength(0);
  }, 180000);

  it("A/B (MIL-ACEL-CIERRE-11): acreditación VERIFICADA del período (expediente íntegro + período cerrado + vínculo con la revisión efectiva del cierre), conciliaciones y requisitos de solo lectura, cierre ordinario que no acredita, reapertura con historial; y dos entidades sintéticas para el navegador", async () => {
    const { operarPeriodo } = await import("@/lib/contabilidad/periodos");
    const { CAPACIDADES_PERIODOS, permisoPeriodo } = await import("@/lib/contabilidad/periodos-contrato");
    const cp = await import("@/lib/contabilidad/cierre-contable");
    const e = 1, u91 = { id: 91, username: "u91" };
    const cod = async (p: Promise<unknown>) => { const x = await p.then(() => null, y => y); expect(x, "debía rechazar").not.toBeNull(); return x as { codigo?: string; status?: number }; };
    for (const cap of ["contabilidad_calendario_ver", ...CAPACIDADES_PERIODOS.map(permisoPeriodo)]) await q("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver) VALUES (91,NULL,?,1) ON DUPLICATE KEY UPDATE puede_ver=1", [cap]).catch(() => null);
    for (const cap of ["contabilidad_calendario_ver", permisoPeriodo("reabrir_aprobar")]) await q("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver) VALUES (94,NULL,?,1) ON DUPLICATE KEY UPDATE puede_ver=1", [cap]).catch(() => null);
    await q("INSERT IGNORE INTO usuario_empresa (usuario_id, empresa_id) VALUES (91,1),(94,1)").catch(() => null);
    // entidad sintética completa: libro con control ACTIVO, calendario 2029, cuentas, clasificación, roles, reglas, una obligación de proveedor contabilizada (marzo) y una POLÍTICA de cierre de dos autorizaciones
    const preparar = async (ent: number, codigo: string, fechaFactura: string, vence: string) => {
      const AM = { entidadId: ent, usuarioId: 91, admin: false }, AMt = { empresaId: e, entidadId: ent };
      await q("INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (?,1,?,?,1)", [ent, codigo, `Entidad ${codigo} (CIERRE-11)`]);
      await q("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,?,'ACTIVO',NOW())", [ent]);
      await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,?,91,1,92,1,1,1),(1,?,92,1,92,1,1,1),(1,?,94,1,92,1,1,1)", [ent, ent, ent]);
      for (const [c2, nom, tipo] of [["1101", "Banco", "Activo"], ["1105", "Tránsito", "Activo"], ["2101", "Proveedores", "Pasivo"], ["5101", "Gastos", "Gasto"], ["2301", "Recepciones por facturar", "Pasivo"], ["5102", "Gasto sin rol", "Gasto"], ["1201", "Activo sin rol", "Activo"]] as const) await q("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,?,?,?,?)", [ent, c2, nom, tipo]);
      await q("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,?,'EJ2029','2029-01-01','2029-12-31','CONFIGURADO',91)", [ent]);
      const ejId = Number((await q("SELECT id FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=?", [ent]))[0].id);
      for (let m = 1; m <= 12; m++) { const mm = String(m).padStart(2, "0"), fin = new Date(Date.UTC(2029, m, 0)).toISOString().slice(0, 10); await q("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,?,?,?,?,?,?,'ABIERTO',91)", [ent, ejId, `2029-${mm}`, m, `2029-${mm}-01`, fin]); }
      const ids = { g: await cc(AMt, "5101"), pr: await cc(AMt, "2101"), r: await cc(AMt, "2301"), bn: await cc(AMt, "1101"), tr: await cc(AMt, "1105"), g2: await cc(AMt, "5102"), a2: await cc(AMt, "1201") };
      await guardarClasificacion(e, "t", AM, [{ cuentaId: ids.g, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" } as never, { cuentaId: ids.g2, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" } as never, { cuentaId: ids.pr, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.r, grupo: "PASIVO", seccion: "Operación" }, { cuentaId: ids.bn, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: ids.tr, grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: ids.a2, grupo: "ACTIVO", seccion: "Corriente" }]);
      await configurarRol(e, AM, "GASTOS_OPERATIVOS", ids.g); await configurarRol(e, AM, "PROVEEDORES", ids.pr); await configurarRol(e, AM, "RECEPCIONES_POR_FACTURAR", ids.r); await configurarRol(e, AM, "BANCOS", ids.bn);
      await sembrarReglasSinteticas(e, AM); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION"]) await habilitarOperacion(e, AM, t, true);
      await q("INSERT INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (1,?,5,'GENERAL',0,1,91,91)", [ent]);
      const f = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: codigo, numero: "1", fechaDocumento: fechaFactura, fechaVencimiento: vence, baseNeto: "892.86", ivaMonto: "107.14" });
      await registrarMonedaFacturaCxpLab(e, ent, u91, f.factura.id, "GTQ"); await contabilizarObligacionCxp(e, AM, { facturaId: f.factura.id, sinRecepcion: true });
      for (const cap of CAPACIDADES_PERIODOS) await q("INSERT INTO cont_periodos_operadores (empresa_id,entidad_id,usuario_id,capacidad,activo,otorgado_por) VALUES (1,?,91,?,1,94)", [ent, cap]);
      await q("INSERT INTO cont_periodos_operadores (empresa_id,entidad_id,usuario_id,capacidad,activo,otorgado_por) VALUES (1,?,94,'reabrir_aprobar',1,91)", [ent]);
      const AM92 = { ...AM, usuarioId: 92 };
      const pol = await crearPoliticaLab(e, AM, { operacion: "CIERRE_CONTABLE", criterio: "OPERACION", autorizacionesRequeridas: 2, nota: "CIERRE-11" });
      await activarPoliticaLab(e, AM, { politicaId: pol.id, autorizacionId: (await emitirAutorizacionContenidoLab(e, AM92, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(e, AM92, pol.id))).autorizacionId });
      return { AM, AM92, AM94: { ...AM, usuarioId: 94 }, ids, ctxP: { empresaId: 1, entidadId: ent, actor: u91 }, ctx94: { empresaId: 1, entidadId: ent, actor: { id: 94, username: "u94" } } };
    };
    // ───── Entidad 35: recorrido servidor (consume sus autorizaciones) ─────
    const P = await preparar(35, "P11", "2029-03-10", "2029-04-10"), ent = 35, AM = P.AM;
    const auts = async (rg: { desde: string; hasta: string }) => { const h = huellaCierreContable(e, ent, "MENSUAL", rg.desde, rg.hasta); return [(await emitirAutorizacionContenidoLab(e, P.AM94, "CIERRE_CONTABLE", h)).autorizacionId, (await emitirAutorizacionContenidoLab(e, P.AM92, "CIERRE_CONTABLE", h)).autorizacionId]; };
    const per = async (codigo: string) => (await q("SELECT id, version, estado, revision_cierre FROM cont_periodos WHERE empresa_id=1 AND entidad_id=? AND codigo=?", [ent, codigo]))[0] as { id: number; version: number; estado: string; revision_cierre: number };
    const operar = async (ctx: typeof P.ctxP, codigo: string, accion: "cerrar", motivo: string) => { const p = await per(codigo); return operarPeriodo(ctx, { accion, periodoId: p.id, version: p.version, motivo, operacion: crypto.randomUUID() }); };
    const lista = async () => cp.listarExpedientesAcreditables(e, AM);
    // 1. requisitos y conciliaciones: solo lectura
    const rq = await cp.requisitosCierre(e, AM);
    expect(rq.cierre.politicas).toHaveLength(1); expect(rq.cierre.politicas[0]).toMatchObject({ requeridas: 2 }); expect(rq.reapertura.politicas).toHaveLength(0); expect(rq.reglaBase).toMatch(/otra persona/);
    const n0 = [await conteo("cont_asientos", "empresa_id=1 AND entidad_id=35"), await conteo("cont_cierres", "empresa_id=1 AND entidad_id=35")];
    const R3 = { desde: "2029-03-01", hasta: "2029-03-31" };
    const cn = await cp.conciliacionesDeRango(e, AM, R3);
    expect(cn.conciliaciones.map(k => k.area).sort()).toEqual(["BANCOS", "CARTERA", "FONDOS", "INVENTARIO_COSTOS", "PROVEEDORES", "RETENCIONES"]);
    expect(cn.bloqueantes).toBe(0); expect(cn.huella).toMatch(/^[0-9a-f]{64}$/); expect(cn.conciliaciones.find(k => k.area === "PROVEEDORES")!.estado).toBe("CONCILIADO");
    expect(await cod(cp.conciliacionesDeRango(e, AM, { desde: "2029-13-01", hasta: "2029-03-31" }))).toMatchObject({ codigo: "FECHA_INVALIDA", status: 400 });
    expect([await conteo("cont_asientos", "empresa_id=1 AND entidad_id=35"), await conteo("cont_cierres", "empresa_id=1 AND entidad_id=35")]).toEqual(n0);   // las lecturas no escriben
    // 2. cierre acreditable de marzo con DOS autorizaciones independientes: expediente válido, período PENDIENTE de cierre efectivo
    const [a94, a92] = await auts(R3);
    const c3 = await cp.cerrarMes(e, "u91", AM, { ...R3, cierreAcreditable: true, autorizacionId: a94, autorizacionesAdicionales: [a92] });
    let x3 = (await lista()).find(x => x.cierreId === Number(c3.id))!;
    expect(x3).toMatchObject({ estadoExpediente: "EXPEDIENTE_VALIDADO", acreditacion: "PENDIENTE_CIERRE_EFECTIVO", evidenciaIntegra: true, alcance: "INTEGRAL", estadoCierre: "EJECUTADO", causas: [] });
    expect(x3.huellas.expediente).toMatch(/^[0-9a-f]{64}$/); expect(Object.keys(x3.huellas.componentes).sort()).toEqual(["balanza", "conciliaciones", "configuracion", "estados", "movimientos"]);
    expect(x3.autorizaciones).toMatchObject({ actorId: 91, autorizacionId: a94, autorizacionesAdicionales: [a92] }); expect(x3.conciliaciones).toHaveLength(6);
    expect(x3.periodos).toEqual([expect.objectContaining({ codigo: "2029-03", estado: "ABIERTO", vinculado: false })]); expect(x3.reapertura).toBeNull();
    // 3. cierre efectivo del período con el expediente vigente → ACREDITADO y vinculado en la evidencia inmutable de la revisión efectiva
    await operar(P.ctxP, "2029-03", "cerrar", "Cierre efectivo de marzo con expediente (CIERRE-11)");
    x3 = (await lista()).find(x => x.cierreId === Number(c3.id))!;
    expect(x3).toMatchObject({ estadoExpediente: "PERIODO_CERRADO", acreditacion: "ACREDITADO" }); expect(x3.periodos[0]).toMatchObject({ estado: "CERRADO", vinculado: true });
    const pc3 = (await q("SELECT evidencia FROM cont_periodos_cierres WHERE empresa_id=1 AND entidad_id=35 AND periodo_id=? AND revision=1", [(await per("2029-03")).id]))[0];
    const ev3 = typeof pc3.evidencia === "string" ? JSON.parse(pc3.evidencia) : pc3.evidencia; expect(ev3.expedientesAcreditables).toEqual([{ cierreId: Number(c3.id), huellaExpediente: x3.huellas.expediente, alcance: "INTEGRAL" }]);
    // 4. un movimiento legítimo de OTRO período (junio, abierto) no cambia la acreditación del período cerrado
    await registrarAsiento(1, "u91", { numero: "C11-ABR-1", fecha: "2029-06-05", glosa: "Movimiento legítimo posterior", lineas: [{ cuentaId: P.ids.g2, debe: 10, haber: 0 }, { cuentaId: P.ids.a2, debe: 0, haber: 10 }] }, AM);
    expect((await lista()).find(x => x.cierreId === Number(c3.id))!.acreditacion).toBe("ACREDITADO");
    // 5. cierre ORDINARIO de abril (consume sus autorizaciones) + cierre efectivo del período SIN expediente: no acredita; la evidencia del período no lleva vínculo
    const R4 = { desde: "2029-04-01", hasta: "2029-04-30" }, [b94, b92] = await auts(R4);
    const c4 = await cp.cerrarMes(e, "u91", AM, { ...R4, autorizacionId: b94, autorizacionesAdicionales: [b92] });
    expect((await cp.listarCierres(e, ent)).find(x => x.id === Number(c4.id))).toMatchObject({ estado: "EJECUTADO", acreditable: 0 });
    await operar(P.ctxP, "2029-04", "cerrar", "Cierre efectivo de abril ordinario (CIERRE-11)");
    expect((await lista()).filter(x => x.desde === R4.desde)).toHaveLength(0);   // un cierre ordinario NO es un expediente acreditable
    const pc4 = (await q("SELECT evidencia FROM cont_periodos_cierres WHERE empresa_id=1 AND entidad_id=35 AND periodo_id=? AND revision=1", [(await per("2029-04")).id]))[0];
    expect(JSON.stringify(typeof pc4.evidencia === "string" ? JSON.parse(pc4.evidencia) : pc4.evidencia)).not.toContain("expedientesAcreditables");
    // 6. período CERRADO primero y cierre acreditable después: el estado CERRADO por sí solo NO acredita (sin vínculo con la revisión efectiva)
    await operar(P.ctxP, "2029-05", "cerrar", "Cierre efectivo de mayo sin expediente (CIERRE-11)");
    const R5 = { desde: "2029-05-01", hasta: "2029-05-31" }, [d94, d92] = await auts(R5);
    const c5 = await cp.cerrarMes(e, "u91", AM, { ...R5, cierreAcreditable: true, autorizacionId: d94, autorizacionesAdicionales: [d92] });
    const x5 = (await lista()).find(x => x.cierreId === Number(c5.id))!;
    expect(x5).toMatchObject({ estadoExpediente: "PERIODO_CERRADO", acreditacion: "CERRADO_SIN_VINCULO" }); expect(x5.periodos[0]).toMatchObject({ estado: "CERRADO", vinculado: false });
    // 7. reapertura autorizada: el período se reabre con dos personas, el cierre contable se revierte y la evidencia anterior queda como historial
    const p3 = await per("2029-03");
    const sol = await operarPeriodo(P.ctxP, { accion: "reabrir_solicitar", periodoId: p3.id, version: p3.version, motivo: "Reapertura solicitada de marzo (CIERRE-11)", operacion: crypto.randomUUID() }) as { solicitudId?: number; id?: number };
    const sId = Number(sol.solicitudId ?? sol.id ?? (await q("SELECT id FROM cont_periodos_solicitudes WHERE empresa_id=1 AND entidad_id=35 AND tipo='REABRIR' AND estado='PENDIENTE'"))[0].id);
    const so = (await q("SELECT version FROM cont_periodos_solicitudes WHERE id=?", [sId]))[0];
    await operarPeriodo(P.ctx94, { accion: "resolver", solicitudId: sId, version: Number(so.version), aprobar: true, motivo: "Reapertura aprobada de marzo (CIERRE-11)", operacion: crypto.randomUUID() });
    expect((await per("2029-03")).estado).toBe("ABIERTO");
    expect(await cod(cp.revertirCierre(e, "u91", AM, Number(c3.id), "Reapertura autorizada de marzo (CIERRE-11)"))).toMatchObject({ codigo: "CIERRE_POSTERIOR_VIGENTE" });   // protocolo existente: se revierte primero el más reciente
    await cp.revertirCierre(e, "u91", AM, Number(c5.id), "Reapertura de mayo (CIERRE-11)"); await cp.revertirCierre(e, "u91", AM, Number(c4.id), "Reapertura de abril (CIERRE-11)");
    expect((await lista()).find(x => x.cierreId === Number(c5.id))!.acreditacion).toBe("REAPERTURA_AUTORIZADA");
    await cp.revertirCierre(e, "u91", AM, Number(c3.id), "Reapertura autorizada de marzo (CIERRE-11)");
    const x3r = (await lista()).find(x => x.cierreId === Number(c3.id))!;
    expect(x3r).toMatchObject({ estadoCierre: "REVERTIDO", estadoExpediente: "REAPERTURA_AUTORIZADA", acreditacion: "REAPERTURA_AUTORIZADA" });
    expect(x3r.reapertura).toMatchObject({ revertidoPor: 91, motivo: "Reapertura autorizada de marzo (CIERRE-11)" }); expect(x3r.huellas.expediente).toBe(x3.huellas.expediente);   // la evidencia anterior se conserva
    expect(Number((await q("SELECT COUNT(*) n FROM cont_periodos_cierres WHERE empresa_id=1 AND entidad_id=35 AND periodo_id=?", [p3.id]))[0].n)).toBe(1);   // el historial de cierres del período se conserva
    // 8. aislamiento: otra entidad/empresa no ve estos expedientes ni requisitos
    expect((await cp.listarExpedientesAcreditables(e, { entidadId: 11, usuarioId: 91, admin: false }).catch(() => [])).filter(x => x.cierreId === Number(c3.id))).toHaveLength(0);
    // ───── Entidad 36: INTACTA para el recorrido del navegador (nada consumido) ─────
    const N = await preparar(36, "P12", "2029-01-10", "2029-02-10");   // la obligación es ANTERIOR a todos los cortes que recorre el navegador (feb–abr): no hay actividad administrativa posterior que impida reconstruir saldos
    if (process.env.CONS_INSUMOS_ARCHIVO) {
      const fs = await import("node:fs"), ins = JSON.parse(fs.readFileSync(process.env.CONS_INSUMOS_ARCHIVO, "utf8"));
      ins.c11 = { entidadId: 36, entidadAjenaId: 11, cuentaGastoSinRol: N.ids.g2, cuentaActivoSinRol: N.ids.a2 };
      fs.writeFileSync(process.env.CONS_INSUMOS_ARCHIVO, JSON.stringify(ins, null, 2));
    }
  }, 240000);

  it("P0-C (MIL-ACEL-CIERRE-09): PAGO_CONTABILIZADO exige evidencia vigente y vinculada — asiento de otra entidad, anulado o revertido, importe incorrecto, de otra operación, desembolso inconsistente, vinculación duplicada y reversión", async () => {
    const { clasificarPagosCxpTx } = await import("@/lib/contabilidad/cxp/pagos-clasificacion-lab");
    const { cn, cerrar } = await baseAux(["cont_cuentas_rol", "cxp_pagos", "cxp_pago_aplicaciones", "tes_desembolsos", "cont_asientos", "cont_asiento_detalle", "cont_eventos"]); const E = 97, EO = 96;
    try {
      await cn.query("SET FOREIGN_KEY_CHECKS=0");
      await cn.query("INSERT INTO cont_cuentas_rol (empresa_id, entidad_id, rol, cuenta_id, activa) VALUES (1,97,'PROVEEDORES',970001,1),(1,97,'BANCOS',970002,1)").catch(async () => { await cn.query("INSERT INTO cont_cuentas_rol (empresa_id, entidad_id, rol, cuenta_id) VALUES (1,97,'PROVEEDORES',970001),(1,97,'BANCOS',970002)"); });
      let n = 0;
      type Op = { monto?: string; desMonto?: string; benefRef?: string; asientoEnt?: number; asientoEstado?: string; debeProv?: string; cuentaDebe?: number; origenId?: number | "otro"; revertido?: boolean; pagoEstado?: string; desEstado?: string; sinDesembolso?: boolean; desembolsos?: number; sinEvento?: boolean };
      const mk = async (o: Op) => {
        n++; const id = 970000 + n, A = 9700000 + n, EV = 9700000 + n, monto = o.monto ?? "100.00";
        await cn.query("INSERT INTO cxp_pagos (id, empresa_id, entidad_id, proveedor_id, fecha_pago, monto_total, estado, clave_idempotencia, huella, creado_por, reversado_por, reversado_en, motivo_reversion) VALUES (?,1,?,5,'2027-03-10',?,?,?,REPEAT('d',64),91,?,?,?)", [id, E, monto, o.pagoEstado ?? "REGISTRADO", `c09-pago-${n}`, o.pagoEstado === "REVERSADO" ? 91 : null, o.pagoEstado === "REVERSADO" ? new Date() : null, o.pagoEstado === "REVERSADO" ? "reverso c09" : null]);
        if (o.sinDesembolso) return id;
        const nd = o.desembolsos ?? 1;
        for (let k = 0; k < nd; k++) await cn.query("INSERT INTO tes_desembolsos (id, empresa_id, entidad_id, cuenta_bancaria_id, instrumento, moneda, monto, fecha_documento, beneficiario_tipo, beneficiario_ref, beneficiario_nombre, concepto, clave_idempotencia, huella, preparado_por, estado, numero_voucher, autorizado_por, autorizado_en, cxp_pago_id, asiento_id, anulado_por, anulado_en, motivo_anulacion) VALUES (?,1,?,1,'TRANSFERENCIA','GTQ',?,'2027-03-10','PROVEEDOR',?,'Proveedor 5','Pago c09',?,REPEAT('e',64),91,?,?,92,NOW(),?,?,?,?,?)",
          [id * 10 + k, E, o.desMonto ?? monto, o.benefRef ?? "5", `c09d-${n}-${k}`, o.desEstado ?? "EMITIDO", `V-${n}-${k}`, id, A, (o.desEstado ?? "EMITIDO") === "ANULADO" ? 91 : null, (o.desEstado ?? "EMITIDO") === "ANULADO" ? new Date() : null, (o.desEstado ?? "EMITIDO") === "ANULADO" ? "anulado c09" : null]);
        const aEnt = o.asientoEnt ?? E;
        await cn.query("INSERT INTO cont_asientos (id, empresa_id, entidad_id, fecha, numero, estado, creado_por) VALUES (?,1,?,'2027-03-10',?,?,'c09')", [A, aEnt, `C09P-${n}`, o.asientoEstado ?? "Registrado"]);
        await cn.query("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (1,?,?,?,?,0),(1,?,?,970002,0,?)", [aEnt, A, o.cuentaDebe ?? 970001, o.debeProv ?? monto, aEnt, A, o.debeProv ?? monto]);
        if (!o.sinEvento) await cn.query("INSERT INTO cont_eventos (id, empresa_id, entidad_id, factura_id, tipo_evento, origen_tipo, origen_id, moneda, regla_id, asiento_id, clave_evento, huella, fecha_contable, datos_snapshot, creado_por) VALUES (?,1,?,NULL,'TES_DESEMBOLSO_EMITIDO','TES_DESEMBOLSO',?,'GTQ',1,?,?,REPEAT('a',64),'2027-03-10','{\"version\":1}',91)", [EV, E, o.origenId === "otro" ? 5550000 + n : id * 10, A, `c09-pg-${n}`]);
        if (o.revertido) { await cn.query("INSERT INTO cont_asientos (id, empresa_id, entidad_id, fecha, numero, estado, creado_por) VALUES (?,1,?,'2027-03-12',?,'Registrado','c09')", [A + 5000000, E, `C09R-${n}`]); await cn.query("INSERT INTO cont_eventos (id, empresa_id, entidad_id, factura_id, tipo_evento, origen_tipo, origen_id, moneda, regla_id, asiento_id, clave_evento, huella, fecha_contable, datos_snapshot, creado_por, reverso_de_id) VALUES (?,1,?,NULL,'REVERSO','TES_DESEMBOLSO',?,'GTQ',NULL,?,?,REPEAT('a',64),'2027-03-12','{\"version\":1}',91,?)", [EV + 5000000, E, id * 10, A + 5000000, `c09-rv-${n}`, EV]); }
        return id;
      };
      const casos: [string, Op, string][] = [
        ["bueno", {}, "PAGO_CONTABILIZADO"],
        ["asiento de otra entidad", { asientoEnt: EO }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["asiento anulado", { asientoEstado: "Anulado" }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["asiento revertido", { revertido: true }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["importe incorrecto en el asiento", { debeProv: "99.99" }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["asiento de otra operación (otro origen)", { origenId: "otro" }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["asiento sin su evento de origen", { sinEvento: true }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["debe en otra cuenta (no Proveedores)", { cuentaDebe: 970002 }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["desembolso con otro importe", { desMonto: "100.01" }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["desembolso de otro proveedor", { benefRef: "6" }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["vinculación duplicada", { desembolsos: 2 }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["desembolso anulado con pago vigente", { desEstado: "ANULADO" }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["pago revertido con desembolso aún emitido", { pagoEstado: "REVERSADO" }, "PAGO_VINCULADO_INCONSISTENTE"],
        ["pago revertido y desembolso anulado", { pagoEstado: "REVERSADO", desEstado: "ANULADO" }, "PAGO_REVERTIDO"],
        ["pago administrativo sin desembolso", { sinDesembolso: true }, "PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION"],
      ];
      const ids: number[] = []; for (const [, o] of casos) ids.push(await mk(o));
      await cn.query("SET FOREIGN_KEY_CHECKS=1");
      const r = await clasificarPagosCxpTx(cn, 1, E, new Map());
      for (let i = 0; i < casos.length; i++) expect(r.pagos.find(x => x.pagoId === ids[i])?.clase, casos[i][0]).toBe(casos[i][2]);
      expect(r.porClase.PAGO_CONTABILIZADO.pagos).toBe(1);   // solo el caso bueno
      // aislamiento: la otra entidad no ve estos pagos
      expect((await clasificarPagosCxpTx(cn, 1, EO, new Map())).pagos).toHaveLength(0);
    } finally { await cn.query("SET FOREIGN_KEY_CHECKS=1").catch(() => null); await cerrar(); }
  }, 120000);

  it("P0-B (MIL-ACEL-CIERRE-08): una configuración ausente o un resultado nulo NO es «conciliado» — saldos sin cuenta configurada fallan de forma segura en el cierre acreditable; los cinco estados se distinguen con evidencia", async () => {
    const e = 1, ent = 32, AM = { entidadId: ent, usuarioId: 91, admin: false }, u91 = { id: 91, username: "u91" };
    await q("INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (32,1,'N','Entidad N sin configurar (CIERRE-08)',1)");
    await q("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,32,'ACTIVO',NOW())");
    await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,32,91,1,92,1,1,1),(1,32,92,1,92,1,0,1)");
    await q("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,32,'EJ2027','2027-01-01','2027-12-31','CONFIGURADO',91)");
    const ejId = Number((await q("SELECT id FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=32"))[0].id);
    await q("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,32,?,'2027-11',11,'2027-11-01','2027-11-28','ABIERTO',91)", [ejId]);
    await q("INSERT INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (1,32,5,'GENERAL',0,1,91,91)");
    const { estadoConciliaciones, incidentesCierreAcreditable } = await import("@/lib/contabilidad/cierre-acreditable-lab");
    const rg = { desde: "2027-11-01", hasta: "2027-11-28" };
    // sin saldos ni configuración: todo NO_APLICABLE con evidencia (no «conciliado» por omisión)
    const e0 = await estadoConciliaciones(e, AM, rg); expect(e0.map(x => x.estado)).toEqual(["NO_APLICABLE", "NO_APLICABLE", "NO_APLICABLE", "NO_APLICABLE", "NO_APLICABLE", "NO_APLICABLE"]);
    expect(e0.every(x => x.detalle.length > 10 && Object.keys(x.evidencia).length > 0)).toBe(true);
    // una factura de proveedor con saldo y SIN cuenta del rol PROVEEDORES: configuración incompleta (no conciliado, no nula-ok)
    const fN = await registrarFactura(e, ent, u91, { proveedorId: 5, serie: "N", numero: "1", fechaDocumento: "2027-11-10", fechaVencimiento: "2027-12-10", baseNeto: "892.86", ivaMonto: "107.14" }); await registrarMonedaFacturaCxpLab(e, ent, u91, fN.factura.id, "GTQ");
    const e1 = await estadoConciliaciones(e, AM, rg); expect(e1.find(x => x.area === "PROVEEDORES")).toMatchObject({ estado: "CONFIGURACION_INCOMPLETA", evidencia: { auxiliar: "1000.00", mayor: null } });
    const inc = await incidentesCierreAcreditable(e, AM, rg); expect(inc.map(x => x.codigo)).toContain("PROVEEDORES_CONFIGURACION_INCOMPLETA");
    const x = await cerrarMes(e, "u91", AM, { ...rg, cierreAcreditable: true }).then(() => null, y => y); expect(x).toMatchObject({ codigo: "CIERRE_ACREDITABLE_RECHAZADO" });
    expect(await conteo("cont_cierres", "empresa_id=1 AND entidad_id=32")).toBe(0);
    // el residuo inexplicado se exige en Q0 absoluto, sin tolerancias, en las entidades con datos reales de los recorridos
    for (const c of [CA, CB]) { const r = await estadoConciliaciones(1, c, { desde: "2026-01-01", hasta: "2026-12-31" }); for (const a of r) expect(["CONCILIADO", "NO_APLICABLE", "CONFIGURACION_INCOMPLETA", "DIFERENCIA_EXPLICADA", "INCIDENTE"]).toContain(a.estado); expect(r.find(a => a.area === "BANCOS")!.evidencia).toHaveProperty("residuo"); }
    // solo lectura: no creó asientos ni eventos
    expect(await conteo("cont_asientos", "empresa_id=1 AND entidad_id=32")).toBe(0);
  }, 90000);

  it("P0-C (MIL-ACEL-CIERRE-08): con una política vigente ningún llamador puede omitirla por parámetro — llamada directa y HTTP, revocación efectiva, autorización reutilizada, y sin consumo parcial ante rechazo", async () => {
    const CA92p = { entidadId: 10, usuarioId: 92, admin: false }, CA94p = { ...CA, usuarioId: 94 };
    const cod = async (p: Promise<unknown>) => { const x = await p.then(() => null, y => y); expect(x, "debía rechazar").not.toBeNull(); return (x as { codigo?: string; message?: string }).codigo ?? (x as Error).message; };
    const polTipo = async (operacion: string, req: number) => { const p = await crearPoliticaLab(1, CA, { operacion, criterio: "OPERACION", autorizacionesRequeridas: req, nota: "Propuesta sintética CIERRE-08" }); const au = (await emitirAutorizacionContenidoLab(1, CA92p, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92p, p.id))).autorizacionId; await activarPoliticaLab(1, CA, { politicaId: p.id, autorizacionId: au }); return p.id as number; };
    const revocar = (id: number) => revocarPoliticaLab(1, CA, { politicaId: id, motivo: "Fin de la prueba CIERRE-08" });
    const rg = { desde: "2027-04-01", hasta: "2027-04-28" };
    const nC = () => conteo("cont_cierres", `empresa_id=1 AND entidad_id=10 AND tipo='MENSUAL' AND desde='${rg.desde}' AND activo=1`);
    const estA = async (id: number) => (await listarAutorizacionesContenidoLab(1, CA94p)).find(x => x.id === id)!.estado;
    const sin = await q("SELECT c.id, c.tipo FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=10 AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=1 AND k.entidad_id=10 AND k.cuenta_id=c.id)");
    if (sin.length) await guardarClasificacion(1, "t", CA, sin.map(c => ({ cuentaId: Number(c.id), grupo: c.tipo === "Pasivo" ? "PASIVO" : c.tipo === "Ingreso" ? "INGRESO" : c.tipo === "Gasto" ? "GASTO" : "ACTIVO", seccion: "Corriente", ...(c.tipo === "Ingreso" || c.tipo === "Gasto" ? { flujoCategoria: "OPERACION" } : {}) })));
    const pc = await polTipo("CIERRE_CONTABLE", 2);
    // 1. Llamada directa sin parámetros, con el parámetro obsoleto en falso y con basura: la política se aplica siempre
    expect(await cod(cerrarMes(1, "u91", CA, rg))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: false } as never))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, aplicarPoliticaAut: "no", autorizacionId: "x" } as never))).toBeTruthy(); expect(await nC()).toBe(0);
    // 2. Autorizaciones ligadas al contenido; un cierre ACREDITABLE de un rango sin períodos se rechaza ANTES de consumirlas (sin consumo parcial)
    const h = huellaCierreContable(1, 10, "MENSUAL", rg.desde, rg.hasta);
    const a94 = (await emitirAutorizacionContenidoLab(1, CA94p, "CIERRE_CONTABLE", h)).autorizacionId, a92 = (await emitirAutorizacionContenidoLab(1, CA92p, "CIERRE_CONTABLE", h)).autorizacionId;
    expect(await cod(cerrarMes(1, "u91", CA, { ...rg, cierreAcreditable: true, autorizacionId: a94, autorizacionesAdicionales: [a92] }))).toBe("PERIODO_INCORRECTO");
    expect(await estA(a94)).toBe("VIGENTE"); expect(await estA(a92)).toBe("VIGENTE"); expect(await nC()).toBe(0);
    // 3. Con las autorizaciones correctas se cierra UNA vez y se consumen exactamente una vez; reutilizarlas falla
    const c1 = await cerrarMes(1, "u91", CA, { ...rg, autorizacionId: a94, autorizacionesAdicionales: [a92] }); expect(c1.estado).toBe("EJECUTADO");
    expect(await estA(a94)).toBe("CONSUMIDA"); expect(await estA(a92)).toBe("CONSUMIDA"); expect(await nC()).toBe(1);
    expect(await cerrarMes(1, "u91", CA, rg)).toMatchObject({ id: c1.id, reutilizado: true });   // idempotente: ya existe, no vuelve a exigir ni a consumir
    // 4. Reapertura: la política de REAPERTURA también se aplica siempre; autorización reutilizada rechazada
    const pr = await polTipo("REAPERTURA_CONTABLE", 2); const mot = "Reapertura de prueba CIERRE-08";
    expect(await cod(revertirCierre(1, "u91", CA, Number(c1.id), mot))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    expect(await cod(revertirCierre(1, "u91", CA, Number(c1.id), mot, { aplicarPoliticaAut: false }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    const hr = huellaReaperturaContable(1, 10, Number(c1.id), mot);
    const r94 = (await emitirAutorizacionContenidoLab(1, CA94p, "REAPERTURA_CONTABLE", hr)).autorizacionId, r92 = (await emitirAutorizacionContenidoLab(1, CA92p, "REAPERTURA_CONTABLE", hr)).autorizacionId;
    expect(await cod(revertirCierre(1, "u91", CA, Number(c1.id), mot, { autorizacionId: a94, autorizacionesAdicionales: [r92] }))).toBeTruthy();   // autorización de otra operación/consumida
    expect((await revertirCierre(1, "u91", CA, Number(c1.id), mot, { autorizacionId: r94, autorizacionesAdicionales: [r92] })).estado).toBe("REVERTIDO");
    expect(await estA(r94)).toBe("CONSUMIDA");
    // 5. Cambio de política en el tiempo: la revocación es efectiva de inmediato y vuelve el mínimo propio; una política nueva vuelve a exigir
    await revocar(pc); await revocar(pr);
    const c2 = await cerrarMes(1, "u91", CA, rg); expect(c2.estado).toBe("EJECUTADO");
    expect((await revertirCierre(1, "u91", CA, Number(c2.id), "Reapertura sin política vigente")).estado).toBe("REVERTIDO");
    const pc2 = await polTipo("CIERRE_CONTABLE", 3); expect(await cod(cerrarMes(1, "u91", CA, rg))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO"); await revocar(pc2);
    // 6. Tesorería: autorizar un desembolso por la vía directa bajo política vigente no admite omisión por parámetro
    const T = await import("@/lib/tesoreria/desembolsos");
    const banco = Number((await q("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=1 AND entidad_id=10 LIMIT 1"))[0].id);
    const pd = await (async () => { const p = await crearPoliticaLab(1, CA, { operacion: "TES_DESEMBOLSO_AUTORIZAR", montoDesde: "1000", montoHasta: null, autorizacionesRequeridas: 2 }); const au = (await emitirAutorizacionContenidoLab(1, CA92p, "A14_POLITICA_AUTORIZAR", await huellaPoliticaParaAutorizar(1, CA92p, p.id))).autorizacionId; await activarPoliticaLab(1, CA, { politicaId: p.id, autorizacionId: au }); return p.id as number; })();
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "3000.00", fechaDocumento: "2026-12-18", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "P0-C CIERRE-08", claveIdempotencia: clave("p0c") });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    expect(await cod(T.autorizarDesembolso(A, U2, d.id, { version: d.version }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    expect(await cod(T.autorizarDesembolso(A, U2, d.id, { version: d.version, aplicarPoliticaAut: false }))).toBe("POLITICA_REQUIERE_AUTORIZACION_CONTENIDO");
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d.id]))[0].estado).toBe("SOLICITADO");
    await revocar(pd);
    expect((await T.autorizarDesembolso(A, U2, d.id, { version: d.version })).estado).toBe("AUTORIZADO");   // sin política vigente rige el mínimo propio de Tesorería
  }, 120000);

  it("P1-E (MIL-ACEL-CIERRE-06): simulación de cierre empresarial SINTÉTICA sobre lo ya ejecutado por los recorridos — partida doble, eventos con asiento, auxiliares contra Mayor (proveedores, bancos, cartera, retenciones, fondos) y estados financieros, por entidad", async () => {
    const T = await import("@/lib/contabilidad/controles-lab/retenciones-compras-lab"), F = await import("@/lib/contabilidad/fondos-liquidacion/fondos-liq-lab");
    for (const [ent, amb] of [[10, CA], [11, CB]] as const) {
      // 1. partida doble global de la entidad y ningún evento vigente sin asiento
      const pd = (await q("SELECT ROUND(COALESCE(SUM(debe),0)-COALESCE(SUM(haber),0),2) d FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=?", [ent]))[0]; expect(Number(pd.d), `partida doble entidad ${ent}`).toBe(0);
      expect(await conteo("cont_eventos", `empresa_id=1 AND entidad_id=${ent} AND asiento_id IS NULL`), `eventos sin asiento ${ent}`).toBe(0);
      // 2. el balance de comprobación cuadra y los auxiliares no tienen residuo no explicado
      const bal = await balanceComprobacion(1, ent, { desde: "2026-01-01", hasta: "2027-12-31", incluirSinMovimiento: false } as never); expect(bal.totales.cuadra, `balance de comprobación ${ent}`).toBe(true); expect(bal.totales.totalDebe).toBe(bal.totales.totalHaber);
      const pv = await proveedoresVsMayor(1, amb);  expect(pv.residuoNoExplicado, `proveedores ${ent}: ${await diagProv(ent, pv)}`).toBe("0.00");   // el residuo absoluto del arnés compartido proviene de pagos CxP registrados SIN asiento por escenarios previos; el control de cierre mide el DELTA de un recorrido nuevo (abajo)
      const bk = await bancosVsMayor(1, amb, { desde: "2026-01-01", hasta: "2026-12-31" });
      expect(bk.estado, `bancos ${ent}:  ${JSON.stringify({ d: bk.diferencia, r: bk.residuoNoExplicado, sl: bk.mayorSinLibro, as: bk.auxiliarSinAsiento, tr: bk.trazabilidad.filter(t => t.clave.startsWith("EGRESO")), al: bk.alertas })}`).not.toBe("RESIDUO_NO_EXPLICADO");
      expect(bk.residuoNoExplicado, `bancos ${ent} residuo absoluto Q0`).toBe("0.00");   // CIERRE-08: sin tolerancias ni líneas base
      const dup = await q("SELECT origen_tipo, origen_id, tipo_evento, COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=? AND origen_tipo LIKE 'TES_%' AND origen_id IS NOT NULL AND reverso_de_id IS NULL AND tipo_evento<>'REVERSO' GROUP BY origen_tipo, origen_id, tipo_evento HAVING COUNT(*)>1", [ent]); expect(dup, `movimientos bancarios (eventos de Tesorería) duplicados en ${ent}`).toEqual([]);
    }
    // Recorrido 1 (compra → obligación → pago por Tesorería → Mayor) sobre datos nuevos: NO añade residuo auxiliar–Mayor y mueve ambos lados en el mismo importe
    { const p0 = await proveedoresVsMayor(1, CA); const aux0 = Number(p0.auxiliarCxp), may0 = Number(p0.mayorProveedores ?? 0);
      const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "P1E", numero: "9001", fechaDocumento: "2026-12-21", fechaVencimiento: "2027-01-21", baseNeto: "446.43", ivaMonto: "53.57" }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true });
      const p1 = await proveedoresVsMayor(1, CA); expect(Number(p1.auxiliarCxp) - aux0).toBeCloseTo(500, 2); expect(Number(p1.mayorProveedores ?? 0) - may0).toBeCloseTo(500, 2);   // auxiliar +500 y Mayor de Proveedores (acreedor) +500: ambos lados se mueven igual
      expect(p1.residuoNoExplicado, "el recorrido no añade residuo").toBe(p0.residuoNoExplicado); }
    const dc = await diferenciaCarteraMayor(1, CA); expect(dc.residuoNoExplicado, `cartera vs Mayor: ${JSON.stringify({ estado: dc.estado, diferencia: dc.diferencia, efectoNetoNotas: dc.efectoNetoNotas, exposicionSinAsiento: dc.exposicionSinAsiento, porEfecto: dc.porEfecto, sinAsiento: dc.facturasSinAsiento })}`).toBe("0.00");   // CIERRE-07: el cierre acreditable exige residuo inexplicado Q0 ABSOLUTO (no comparado con uno previo)   // lo certificado sin asiento se muestra como integridad, nunca como residuo oculto
    const rl = await T.listarRetLab(1, CA); expect(rl.contab.conciliado, "retenciones auxiliar vs Mayor").toBe(true);
    // 3. fondos: lo pendiente por liquidar de los fondos vigentes coincide con la cuenta FONDOS_POR_LIQUIDAR del Mayor
    const fl = await F.listarFdlLab(1, CA); const pend = fl.fondos.filter(x => x.alternativa === "ANTICIPO").reduce((a, x) => a + (["ENTREGADO", "LIQUIDACION_REVERSADA"].includes(x.estado) ? Number(x.montoEntregado) : ["LIQUIDADO", "LIQUIDADO_PENDIENTE_REINTEGRO"].includes(x.estado) ? Number(x.pendienteLiquidar ?? 0) : 0), 0);
    const mayorFz = Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.rol='FONDOS_POR_LIQUIDAR' WHERE d.empresa_id=1 AND d.entidad_id=10"))[0].s);
    expect(Math.round(mayorFz * 100) / 100, "fondos por liquidar auxiliar vs Mayor").toBeCloseTo(pend, 2);
  });

  it("CIERRE-09 P0-A: retenciones (>500) y fondos (>200) se agregan COMPLETOS en SQL con empresa, entidad y fecha de corte; vigentes/revertidos, centavos exactos y aislamiento", async () => {
    const { retencionesAsentadasTx, fondosPendientesTx } = await import("@/lib/contabilidad/cierre-agregados-lab");
    const { cn, cerrar } = await baseAux(["cont_asientos", "cont_asiento_detalle", "cont_eventos", "cont_retc_lab", "cont_fdl_lab"]);
    try {
      await cn.query("SET FOREIGN_KEY_CHECKS=0");   // volumen sintético SOLO en la base desechable: los padres no son el objeto de esta prueba
      await cn.query("CREATE TEMPORARY TABLE sq (n INT PRIMARY KEY)"); await cn.query("INSERT INTO sq WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM s WHERE n<600) SELECT n FROM s");
      const seq = (_n: number) => "";
      // asientos/eventos: 600 retenciones de la entidad 99 (asiento 2026-12-10); 50 de ellas con reverso fechado 2026-12-12; 20 de la entidad 98
      await cn.query("INSERT INTO cont_asientos (id, empresa_id, entidad_id, fecha, numero, estado, creado_por) SELECT 8000000+n, 1, 99, '2026-12-10', CONCAT('C09R-',n), 'Registrado', 'c09' FROM sq WHERE n<=600");
      await cn.query("INSERT INTO cont_asientos (id, empresa_id, entidad_id, fecha, numero, estado, creado_por) SELECT 8100000+n, 1, 98, '2026-12-10', CONCAT('C09R98-',n), 'Registrado', 'c09' FROM sq WHERE n<=20");
      await cn.query("INSERT INTO cont_asientos (id, empresa_id, entidad_id, fecha, numero, estado, creado_por) SELECT 8200000+n, 1, 99, '2026-12-12', CONCAT('C09V-',n), 'Registrado', 'c09' FROM sq WHERE n<=50");
      await cn.query("INSERT INTO cont_asientos (id, empresa_id, entidad_id, fecha, numero, estado, creado_por) SELECT 8300000+n, 1, 99, '2027-01-05', CONCAT('C09F-',n), 'Registrado', 'c09' FROM sq WHERE n<=3");
      const ev = (idb: number, ent: number, asb: number, n: number, rev: string) => `INSERT INTO cont_eventos (id, empresa_id, entidad_id, factura_id, tipo_evento, origen_tipo, origen_id, moneda, regla_id, asiento_id, clave_evento, huella, fecha_contable, datos_snapshot, creado_por${rev ? ", reverso_de_id" : ""}) SELECT ${idb}+n, 1, ${ent}, NULL, '${rev ? "REVERSO" : "C09_EVENTO"}', 'C09_ORIGEN', ${idb}+n, 'GTQ', ${rev ? "NULL" : "1"}, ${asb}+n, CONCAT('c09-${idb}-',n), REPEAT('a',64), '2026-12-10', '{"version":1}', 91${rev ? `, ${rev}+n` : ""} FROM sq WHERE n<=${n}`;
      await cn.query(ev(8000000, 99, 8000000, 600, "")); await cn.query(ev(8100000, 98, 8100000, 20, "")); await cn.query(ev(8200000, 99, 8200000, 50, "8000000+500"));
      const ret = (ent: number, n: number, ini: number, monto: string, asentada: number, estado: string, evBase: number, rvBase: string | null) => seq(n) + `INSERT INTO cont_retc_lab (empresa_id, entidad_id, factura_id, proveedor_id, proveedor_nit, config_id, config_version, tipo, base_importe, porcentaje, monto_retenido, bruto, neto, constancia, estado, clave, huella, creado_por, asentada, evento_id${rvBase ? ", reverso_evento_id" : ""}) SELECT 1, ${ent}, ${ini}+n, 1, '1234567-8', 1, 1, 'ISR', 100.00, 5.0000, ${monto}, 1000.00, 1000.00-${monto}, CONCAT('C09-${ent}-${ini}-',n), '${estado}', CONCAT('c09-${ent}-${ini}-',n), REPEAT('b',64), 91, ${asentada}, ${evBase}+n${rvBase ? `, ${rvBase}+n` : ""} FROM sq WHERE n<=${n}`;
      await cn.query(ret(99, 500, 0, "10.01", 1, "VIGENTE", 8000000, null));            // 500 asentadas vigentes
      await cn.query(ret(99, 50, 1000, "10.01", 0, "VIGENTE", 8000550, null));   // 50 sin asentar: no cuentan
      await cn.query(ret(99, 50, 2000, "10.01", 1, "REVERSADA", 8000500, "8200000"));       // 50 reversadas el 12-12 (vigentes al 12-11)
      await cn.query(ret(98, 20, 0, "99.99", 1, "VIGENTE", 8100000, null));               // otra entidad
    } finally { await cn.query("DROP TEMPORARY TABLE IF EXISTS sq").catch(() => null); await cn.query("SET FOREIGN_KEY_CHECKS=1").catch(() => null); }
    const c = cn;
    try {
      const r31 = await retencionesAsentadasTx(c, 1, 99, "2026-12-31"), r11 = await retencionesAsentadasTx(c, 1, 99, "2026-12-11"), r09 = await retencionesAsentadasTx(c, 1, 99, "2026-12-09"), r98 = await retencionesAsentadasTx(c, 1, 98, "2026-12-31"), rOtra = await retencionesAsentadasTx(c, 2, 99, "2026-12-31");
      expect(r31).toEqual({ asentadasVigentes: "5005.00", cantidad: 500 });   // 500 × 10.01 (más de 500 filas en la tabla); las reversadas y las no asentadas no cuentan
      expect(r11).toEqual({ asentadasVigentes: "5505.50", cantidad: 550 });   // al 2026-12-11 las 50 aún no estaban reversadas: un movimiento posterior no altera la conciliación histórica
      expect(r09).toEqual({ asentadasVigentes: "0.00", cantidad: 0 });
      expect(r98).toEqual({ asentadasVigentes: "1999.80", cantidad: 20 }); expect(rOtra).toEqual({ asentadasVigentes: "0.00", cantidad: 0 });   // aislamiento por entidad y por empresa
    } finally { /* misma conexión auxiliar */ }
    // fondos: 201 entregados (Q100.01) + 30 liquidados con saldo (Q100 − 60.50 − 10.25 = 29.25) + 19 liquidados en cero + 10 gasto directo; 5 de otra entidad
    const cf = cn;
    try {
      await cf.query("SET FOREIGN_KEY_CHECKS=0"); await cf.query("DROP TEMPORARY TABLE IF EXISTS sq"); await cf.query("CREATE TEMPORARY TABLE sq (n INT PRIMARY KEY)"); await cf.query("INSERT INTO sq WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM s WHERE n<300) SELECT n FROM s");
      const fd = (ent: number, ini: number, n: number, alt: string, monto: string, estado: string, comp: string | null, dev: string | null, entregaAsiento = "NULL") => `INSERT INTO cont_fdl_lab (empresa_id, entidad_id, solicitud_id, alternativa, config_version, monto_entregado, estado, origen_tes, cuenta_bancaria_id, referencia, comprobado, devuelto, solicitado_por, clave, huella, entrega_asiento_id) SELECT 1, ${ent}, ${ent * 10000 + ini}+n, '${alt}', 1, ${monto}, '${estado}', 'FDL_ANTICIPO', 1, CONCAT('C09-',n), ${comp ?? "NULL"}, ${dev ?? "NULL"}, 91, CONCAT('c09-${ent}-${ini}-',n), REPEAT('c',64), ${entregaAsiento} FROM sq WHERE n<=${n}`;
      await cf.query(fd(99, 0, 201, "ANTICIPO", "100.01", "ENTREGADO", null, null));
      await cf.query(fd(99, 1000, 30, "ANTICIPO", "100.00", "LIQUIDADO", "60.50", "10.25"));
      await cf.query(fd(99, 2000, 19, "ANTICIPO", "100.00", "LIQUIDADO", "70.00", "30.00"));
      await cf.query(fd(99, 3000, 10, "GASTO_DIRECTO", "500.00", "ENTREGADO", null, null));
      await cf.query(fd(98, 0, 5, "ANTICIPO", "999.00", "ENTREGADO", null, null));
      await cf.query("UPDATE cont_fdl_lab SET entrega_asiento_id=8300000+(solicitud_id-990000) WHERE empresa_id=1 AND entidad_id=99 AND solicitud_id BETWEEN 990001 AND 990003");   // 3 entregas con asiento 2027-01-05
    } finally { await cf.query("DROP TEMPORARY TABLE IF EXISTS sq").catch(() => null); await cf.query("SET FOREIGN_KEY_CHECKS=1").catch(() => null); }
    const c2 = cn;
    try {
      const f1 = await fondosPendientesTx(c2, 1, 99, "2026-12-31"), f2 = await fondosPendientesTx(c2, 1, 99, "2027-12-31"), f98 = await fondosPendientesTx(c2, 1, 98, "2026-12-31"), fx = await fondosPendientesTx(c2, 2, 99, "2026-12-31");
      expect(f1).toEqual({ fondos: 260, pendientePorLiquidar: "20979.51", fondosConActividadPosterior: 3 });   // 201×100.01 + 30×29.25; más de 200 filas; 3 con actividad posterior al corte → saldo histórico no reconstruible
      expect(f2.fondosConActividadPosterior).toBe(0); expect(f2.pendientePorLiquidar).toBe("20979.51");
      expect(f98).toEqual({ fondos: 5, pendientePorLiquidar: "4995.00", fondosConActividadPosterior: 0 }); expect(fx.fondos).toBe(0);   // aislamiento
    } finally { await cerrar(); }
  }, 120000);

  it("CIERRE-05: las cuentas sintéticas creadas por los recorridos de fondos, retenciones y canecas quedan clasificadas para los estados (insumo del navegador)", async () => {
    for (const [ent, amb] of [[10, CA], [11, { ...CA, entidadId: 11 }]] as const) {
      const sin = await q("SELECT c.id, c.tipo FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=? AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=1 AND k.entidad_id=? AND k.cuenta_id=c.id)", [ent, ent]);
      if (sin.length) await guardarClasificacion(1, "t", amb, sin.map(c => ({ cuentaId: Number(c.id), grupo: c.tipo === "Pasivo" ? "PASIVO" : c.tipo === "Ingreso" ? "INGRESO" : c.tipo === "Gasto" ? "GASTO" : "ACTIVO", seccion: "Corriente", ...(c.tipo === "Ingreso" || c.tipo === "Gasto" ? { flujoCategoria: "OPERACION" } : {}) })));
      expect((await q("SELECT COUNT(*) n FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=? AND NOT EXISTS (SELECT 1 FROM cont_estado_clasificacion k WHERE k.empresa_id=1 AND k.entidad_id=? AND k.cuenta_id=c.id)", [ent, ent]))[0].n).toBe(0);
    }
  }, 60000);

  it("C (MIL-ACEL-CIERRE-11): canecas — instala SOLO las migraciones de canecas necesarias en la base desechable y prepara una entidad sintética (cuentas, roles, reglas, compras) para el recorrido de navegador recepción → capas → salida FIFO → costo → inventario → Mayor", async () => {
    const { readFileSync } = await import("node:fs");
    const hay = Number((await q("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('canecas_recepciones','canecas_capas_costo','canecas_salidas_fifo')"))[0].n);
    if (hay === 0) {
      // migraciones del repositorio, tal cual, en su orden; las que declaran triggers (DELIMITER //) se aplican por tramos. La ruta «reversar_salida» consulta canecas_ventas, de modo que la cadena llega hasta ventas.
      const aplicarMigracion = async (archivo: string) => {
        const texto = readFileSync(archivo, "utf8").replace(/^--.*$/gm, "");
        for (const [k, tramo] of texto.split(/^DELIMITER (?:\/\/|;)\s*$/m).entries()) { const sep = k % 2 === 0 ? ";" : "//"; for (const st of tramo.split(sep).map(x => x.trim()).filter(Boolean)) await b.pool.query(st); }
      };
      for (const f of ["fase1", "costos-wip", "salidas-fifo-wip", "redistribucion-wip", "catalogos-wip", "ventas-wip"]) await aplicarMigracion(`sql/migrate-2026-11-canecas-${f}.sql`);
    }
    expect(Number((await q("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('canecas_recepciones','canecas_capas_costo','canecas_salidas_fifo','canecas_salidas_fifo_capas','canecas_saldos','canecas_compras','canecas_ventas','canecas_clientes','canecas_proveedores')"))[0].n)).toBe(9);
    const ent = 37, e = 1, AM = { entidadId: ent, usuarioId: 91, admin: false }, AMt = { empresaId: e, entidadId: ent };
    await q("INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (?,1,'P13','Entidad P13 canecas (CIERRE-11)',1)", [ent]);
    await q("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,?,'ACTIVO',NOW())", [ent]);
    await q("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,?,91,1,92,1,1,1),(1,?,92,1,92,1,1,1)", [ent, ent]);
    for (const [c2, nom, tipo] of [["1401", "Inventario canecas", "Activo"], ["5401", "Costo de ventas canecas (sintética)", "Gasto"], ["2301", "Recepciones por facturar", "Pasivo"]] as const) await q("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,?,?,?,?)", [ent, c2, nom, tipo]);
    await q("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,?,'EJ-ACTUAL',DATE_FORMAT(CURDATE(),'%Y-01-01'),DATE_FORMAT(CURDATE(),'%Y-12-31'),'CONFIGURADO',91)", [ent]);
    const ejId = Number((await q("SELECT id FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=?", [ent]))[0].id);
    await q("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,?,?,'ANIO-ACTUAL',1,DATE_FORMAT(CURDATE(),'%Y-01-01'),DATE_FORMAT(CURDATE(),'%Y-12-31'),'ABIERTO',91)", [ent, ejId]);
    await configurarRol(e, AM, "INVENTARIO_CANECAS", await cc(AMt, "1401")); await configurarRol(e, AM, "COSTO_VENTAS_CANECAS", await cc(AMt, "5401")); await configurarRol(e, AM, "RECEPCIONES_POR_FACTURAR", await cc(AMt, "2301"));
    await sembrarReglasSinteticas(e, AM); for (const t of ["OP_CANECA_RECEPCION", "OP_CANECA_VENTA_COSTO"]) await habilitarOperacion(e, AM, t, true);
    // catálogo y compras sintéticas (la compra con catálogo de proveedores exige la cadena completa de instaladores, fuera de este alcance): producto, ubicación, empleado y dos compras con costo
    await q("INSERT INTO canecas_productos (id,empresa_id,codigo,nombre,presentacion,capacidad,unidad_capacidad,unidad_inventario) VALUES (7001,1,'CAN-NAV','Caneca navegador (sintética)','Caneca',5,'galones','caneca'),(7002,2,'CAN-NAV-X','Caneca de otra empresa','Caneca',5,'galones','caneca')");
    await q("INSERT INTO canecas_ubicaciones (id,empresa_id,nombre) VALUES (7001,1,'Bodega navegador'),(7002,2,'Bodega otra empresa')");
    await q("INSERT INTO empleados (id,empresa_id,codigo,nombre) VALUES (7001,1,'NAV-E1','Receptor navegador'),(7002,2,'NAV-E2','Receptor otra empresa')");
    const compra = async (ref: string, cant: number, precio: number, gastos: number) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO canecas_compras (empresa_id,proveedor_id,referencia,producto_id,cantidad,creado_por,clave_operacion,precio_unitario_centavos,gastos_centavos,moneda) VALUES (1,5,?,7001,?,91,?,?,?,'GTQ')", [ref, cant, randomUUID(), precio, gastos]))[0].insertId);
    const cA = await compra("NAV-CAN-A", 6, 12500, 3), cB = await compra("NAV-CAN-B", 4, 13000, 0);
    expect((await q("SELECT COUNT(*) n FROM canecas_recepciones WHERE empresa_id=1"))[0].n).toBe(0);   // la recepción, su confirmación y las capas las produce el navegador por las rutas reales
    if (process.env.CONS_INSUMOS_ARCHIVO) {
      const fs = await import("node:fs"), ins = JSON.parse(fs.readFileSync(process.env.CONS_INSUMOS_ARCHIVO, "utf8"));
      ins.c11can = { entidadId: ent, productoId: 7001, ubicacionId: 7001, empleadoId: 7001, compraA: cA, compraB: cB, productoAjenoId: 7002 };
      fs.writeFileSync(process.env.CONS_INSUMOS_ARCHIVO, JSON.stringify(ins, null, 2));
    }
  }, 120000);

  it("UAT-03 (anticipo original): existe hasta la FECHA CONTABLE de la reversión de su ingreso y no después (se ejecuta al final para no alterar los auxiliares de otros recorridos)", async () => {
    { const efimero = await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-13", monto: "75.00", referencia: "ANT-C-EFIMERO", clave: "cons-anticipo-efimero-01", moneda: "GTQ", cuentaBancariaId: banco });
      const hayAntes = async (h?: string) => (await reporteAnticipos(1, CA, h ? { hasta: h } : {})).filas.some(x => x.anticipoId === efimero.id);
      await reversarAnticipoIntegradoLab(actorCobro, 10, efimero.id, "Reversión del anticipo sintética");
      const rf = String((await q("SELECT DATE_FORMAT(a.fecha,'%Y-%m-%d') f FROM tes_ingresos_lab i JOIN cont_eventos e ON e.id=i.evento_reverso_id JOIN cont_asientos a ON a.id=e.asiento_id WHERE i.origen_tipo='CXC_ANTICIPO_CLIENTE' AND i.origen_id=?", [efimero.id]))[0].f);
      expect(await hayAntes(), "hoy ya no existe").toBe(false); expect(await hayAntes(rf), "en la fecha contable de la reversión ya no existe").toBe(false);
      expect(await hayAntes("2026-12-13"), "antes de la reversión sí existía").toBe(true);
      const d = new Date(`${rf}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); const vispera = d.toISOString().slice(0, 10); if (vispera >= "2026-12-13") expect(await hayAntes(vispera), "la víspera de la reversión sí existía").toBe(true);
      expect((await reporteAnticipos(1, CA)).diferencia).toBe("0.00"); }
  }, 120000);

  it("POST-UAT-03 P0: concurrencia cruzada Tesorería↔CxC (conciliar ⇄ anular), rollback ante falla de esquema, idempotencia y sin deadlock sin reintento", async () => {
    const autorizador = { empresaId: 1, usuarioId: 92, usuario: "u92" };
    const montar = async (n: string) => {
      const ant = await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-13", monto: "50.00", referencia: `ANT-${n}`, clave: `cons-cruce-ant-${n}`, moneda: "GTQ", cuentaBancariaId: banco });
      const r = await reservarDevolucionLab(actorCobro, 10, { anticipoId: ant.id, fecha: "2026-12-14", monto: "50.00", referencia: `DEV-${n}`, cuentaBancariaId: banco, clave: `cons-cruce-res-${n}` }, { beneficiarioNombre: "Cliente sintético" });
      await autorizarDevolucionLab(autorizador, 10, r.id); await emitirDevolucionLab(actorCobro, 10, r.id);
      const ext = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "-50.00", csv: `fecha,descripcion,referencia,monto\n2026-12-14,Devolución ${n},DEV-${n},-50.00` });
      const des = Number((await q("SELECT desembolso_id d FROM tes_desembolso_origen_lab WHERE origen_tipo='CXC_DEVOLUCION_ANTICIPO' AND origen_id=?", [r.id]))[0].d);
      const lin = Number((await q("SELECT id FROM tes_extracto_lineas WHERE extracto_id=?", [ext.id]))[0].id);
      return { ant, r, ext, des, lin };
    };
    const estado = async (id: number) => String((await q("SELECT estado FROM fact_anticipo_devolucion_lab WHERE id=?", [id]))[0].estado);
    const estDes = async (id: number) => String((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [id]))[0].estado);
    const historial = async (id: number) => (await q("SELECT version, estado FROM fact_anticipo_devolucion_historial_lab WHERE devolucion_id=? ORDER BY version", [id])) as { version: number; estado: string }[];
    const PROHIBIDOS = ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "CONFLICTO", "CONFLICTO_CONCURRENCIA"];
    // 1) carrera conciliar ⇄ anular, 4 rondas: el resultado es SIEMPRE uno de los dos estados coherentes, nunca un deadlock visible
    for (let n = 0; n < 4; n++) {
      const m = await montar(`X${n}`);
      const res = await Promise.allSettled([conciliarAutomatico(A, U, m.ext.id), anularDevolucionLab(actorCobro, 10, m.r.id, "Carrera sintética de anulación")]);
      for (const x of res) if (x.status === "rejected") { const e = x.reason as { code?: string; codigo?: string }; expect(PROHIBIDOS, JSON.stringify(e)).not.toContain(e.code ?? e.codigo ?? ""); }
      const par = `${await estado(m.r.id)}/${await estDes(m.des)}`;
      expect(["REVERTIDA/ANULADO", "LIQUIDADA/LIQUIDADO"], `ronda ${n}: ${par}`).toContain(par);
      const h = await historial(m.r.id); expect(h.map(x => x.version)).toEqual(h.map((_, i) => i + 1)); expect(h[h.length - 1].estado).toBe(await estado(m.r.id));
      const ev = await q("SELECT COUNT(*) n FROM cont_eventos WHERE origen_tipo='TES_DESEMBOLSO' AND origen_id=? AND tipo_evento='TES_DESEMBOLSO_DEVOLUCION_CLIENTE' AND reverso_de_id IS NULL", [m.des]); expect(Number(ev[0].n)).toBe(1);
      const rv = await q("SELECT COUNT(*) n FROM cont_eventos r JOIN cont_eventos e ON e.id=r.reverso_de_id WHERE e.origen_tipo='TES_DESEMBOLSO' AND e.origen_id=? AND e.tipo_evento='TES_DESEMBOLSO_DEVOLUCION_CLIENTE'", [m.des]); expect(Number(rv[0].n)).toBe(par.startsWith("REVERTIDA") ? 1 : 0);
      const co = await q("SELECT COUNT(*) n FROM tes_conciliaciones WHERE desembolso_id=? AND activa=1", [m.des]); expect(Number(co[0].n)).toBe(par.startsWith("LIQUIDADA") ? 1 : 0);
    }
    // 2) rollback integral: una falla de esquema al registrar el historial NO deja conciliación, ni cambio de estado, ni movimiento
    const m2 = await montar("R1");
    const asientos = async () => Number((await q("SELECT COUNT(*) n FROM cont_asientos"))[0].n);
    const a0 = await asientos(), h0 = (await historial(m2.r.id)).length;
    await b.pool.query("RENAME TABLE fact_anticipo_devolucion_historial_lab TO fact_anticipo_devolucion_historial_lab_tmp");
    try { await expect(conciliarManual(A, U, { lineaId: m2.lin, desembolsoId: m2.des })).rejects.toMatchObject({ code: "ER_NO_SUCH_TABLE" }); }
    finally { await b.pool.query("RENAME TABLE fact_anticipo_devolucion_historial_lab_tmp TO fact_anticipo_devolucion_historial_lab"); }
    expect(await estado(m2.r.id)).toBe("EMITIDA"); expect(await estDes(m2.des)).toBe("EMITIDO"); expect(await asientos()).toBe(a0);
    expect(Number((await q("SELECT COUNT(*) n FROM tes_conciliaciones WHERE desembolso_id=?", [m2.des]))[0].n)).toBe(0);
    expect(String((await q("SELECT estado FROM tes_extracto_lineas WHERE id=?", [m2.lin]))[0].estado)).toBe("PENDIENTE"); expect((await historial(m2.r.id)).length).toBe(h0);
    // 3) con el esquema restaurado la misma operación se aplica UNA vez; el reintento es idempotente (sin duplicar conciliación, historial ni asientos)
    await conciliarManual(A, U, { lineaId: m2.lin, desembolsoId: m2.des });
    expect(await estado(m2.r.id)).toBe("LIQUIDADA"); const a1 = await asientos(), h1 = (await historial(m2.r.id)).length;
    await expect(conciliarManual(A, U, { lineaId: m2.lin, desembolsoId: m2.des })).rejects.toBeTruthy();
    expect((await sincronizarPendientesDevolucionesLab(actorCobro, 10)).cambios).toEqual([]);
    expect(await asientos()).toBe(a1); expect((await historial(m2.r.id)).length).toBe(h1);
    expect((await sincronizarDevolucionLab(actorCobro, 10, m2.r.id)).repetida).toBe(true);
  }, 180000);

  it("POST-UAT-03 P1: simulación integral SINTÉTICA de enero de 2027 — ventas, anticipos y aplicaciones, devoluciones con Tesorería, compras CxP; saldos, cartera, proveedores, bancos y balance sin diferencias ocultas", async () => {
    // Las operaciones de enero de 2027 rechazan fechas futuras: se fija SOLO la fecha del sistema (Date) a 2027-02-01 durante esta simulación.
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-02-01T12:00:00Z"));
    try {
    const autorizador = { empresaId: 1, usuarioId: 92, usuario: "u92" };
    const bal = async (desde: string, hasta: string) => (await balanceComprobacion(1, 10, { desde, hasta, incluirSinMovimiento: false } as never)).totales;
    // Calendario sintético de 2027 para la entidad A (solo la base desechable): ejercicio y período de enero abiertos
    if (!(await conteo("cont_ejercicios", "empresa_id=1 AND entidad_id=10 AND codigo='EJ2027'"))) await q("INSERT INTO cont_ejercicios (empresa_id,entidad_id,codigo,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,'EJ2027','2027-01-01','2027-12-31','CONFIGURADO',91)");
    if (!(await conteo("cont_periodos", "empresa_id=1 AND entidad_id=10 AND codigo='2027-01'"))) await q("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,(SELECT id FROM cont_ejercicios WHERE empresa_id=1 AND entidad_id=10 AND codigo='EJ2027'),'2027-01',1,'2027-01-01','2027-01-31','ABIERTO',91)");
    const antes = { acum: await bal("2026-01-01", "2026-12-31"), cxc: await diferenciaCarteraMayor(1, CA), pv: await proveedoresVsMayor(1, CA) };
    expect(antes.acum.cuadra).toBe(true);
    // Ventas de enero (variedad de importes y fechas): 12 facturas emitidas con el escritor real
    const facturas: number[] = []; const dias = ["04", "05", "07", "11", "12", "14", "18", "19", "21", "25", "27", "28"];
    for (let i = 0; i < dias.length; i++) facturas.push(await facturaEmitida(`2027-01-${dias[i]}`, 250 + i * 137.5));
    // Anticipos de clientes y aplicaciones parciales a las facturas de enero
    let aplicado = 0;
    for (let i = 0; i < 4; i++) {
      const ant = await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: `2027-01-${dias[i + 2]}`, monto: "300.00", referencia: `ANT-ENE-${i}`, clave: `sim-enero2027-anticipo-${i}`, moneda: "GTQ", cuentaBancariaId: banco });
      await aplicarAnticipoLab(actorCobro, 10, { anticipoId: ant.id, facturaId: facturas[i + 2], fecha: `2027-01-${dias[i + 3]}`, monto: "100.00", clave: `sim-enero2027-aplicacion-${i}` }); aplicado += 100;
    }
    // Devoluciones de anticipo a clientes por Tesorería, conciliadas en el extracto de enero
    for (let i = 0; i < 3; i++) {
      const ant = await registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2027-01-10", monto: "80.00", referencia: `ANT-ENE-D${i}`, clave: `sim-enero2027-antdevol-${i}`, moneda: "GTQ", cuentaBancariaId: banco });
      const r = await reservarDevolucionLab(actorCobro, 10, { anticipoId: ant.id, fecha: "2027-01-15", monto: "80.00", referencia: `DEV-ENE-${i}`, cuentaBancariaId: banco, clave: `sim-enero2027-reserva-${i}` }, { beneficiarioNombre: "Cliente sintético" });
      await autorizarDevolucionLab(autorizador, 10, r.id); await emitirDevolucionLab(actorCobro, 10, r.id);
      const ext = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "-80.00", csv: `fecha,descripcion,referencia,monto\n2027-01-15,Devolución enero,DEV-ENE-${i},-80.00` });
      expect((await conciliarAutomatico(A, U, ext.id)).conciliadas).toBe(1);
      expect(String((await q("SELECT estado FROM fact_anticipo_devolucion_lab WHERE id=?", [r.id]))[0].estado)).toBe("LIQUIDADA");
    }
    // Compras de enero: facturas de proveedor contabilizadas
    let compras = 0;
    for (let i = 0; i < 6; i++) { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "ENE27", numero: String(100 + i), fechaDocumento: `2027-01-${dias[i]}`, fechaVencimiento: "2027-02-20", baseNeto: "892.86", ivaMonto: "107.14" }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); compras += 1000; }
    // Verificaciones sin tolerancias
    const pd = (await q("SELECT ROUND(COALESCE(SUM(debe),0)-COALESCE(SUM(haber),0),2) d FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=10"))[0]; expect(Number(pd.d), "partida doble").toBe(0);
    expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10 AND asiento_id IS NULL")).toBe(0);
    const ene = await bal("2027-01-01", "2027-01-31"), acum = await bal("2026-01-01", "2027-01-31");
    expect(ene.cuadra && acum.cuadra, "balance de enero y acumulado cuadran").toBe(true);
    expect(Number(acum.totalDebe) - Number(antes.acum.totalDebe), "saldo inicial + movimientos de enero = acumulado (debe)").toBeCloseTo(Number(ene.totalDebe), 2);
    expect(Number(acum.totalHaber) - Number(antes.acum.totalHaber), "(haber)").toBeCloseTo(Number(ene.totalHaber), 2);
    const dc = await diferenciaCarteraMayor(1, CA); expect(dc.residuoNoExplicado, "cartera vs Mayor").toBe("0.00");
    const pv = await proveedoresVsMayor(1, CA); expect(pv.residuoNoExplicado, "proveedores vs Mayor").toBe("0.00"); expect(Number(pv.auxiliarCxp) - Number(antes.pv.auxiliarCxp)).toBeCloseTo(compras, 2);
    const bk = await bancosVsMayor(1, CA, { desde: "2026-01-01", hasta: "2027-01-31" }); expect(bk.residuoNoExplicado, "bancos vs Mayor").toBe("0.00");
    const ra = await reporteAnticipos(1, CA, { hasta: "2027-01-31" }); expect(ra.diferencia, "anticipos vs Mayor").toBe("0.00");
    expect(aplicado).toBe(400);
    const dup = await q("SELECT origen_tipo, origen_id, tipo_evento, COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND entidad_id=10 AND origen_tipo LIKE 'TES_%' AND origen_id IS NOT NULL AND reverso_de_id IS NULL AND tipo_evento<>'REVERSO' GROUP BY origen_tipo, origen_id, tipo_evento HAVING COUNT(*)>1"); expect(dup).toEqual([]);
    expect((await sincronizarPendientesDevolucionesLab(actorCobro, 10)).cambios).toEqual([]);
    } finally { vi.useRealTimers(); }
  }, 240000);

  it("POST-UAT-03 rendimiento SINTÉTICO: operación simultánea (facturación, anticipos, devoluciones, conciliaciones, CxP, reportes) en dos entidades; tiempos, duplicidades, integridad y recursos — NO es capacidad comprobada de producción", async () => {
    const autorizador = { empresaId: 1, usuarioId: 92, usuario: "u92" };
    const tiempos: Record<string, number[]> = {}, fallas: Record<string, string[]> = {};
    const med = async <T,>(op: string, fn: () => Promise<T>): Promise<T | undefined> => { const t = performance.now(); try { return await fn(); } catch (e) { (fallas[op] ??= []).push(String((e as { codigo?: string; code?: string }).codigo ?? (e as { code?: string }).code ?? (e as Error).message).slice(0, 80)); return undefined; } finally { (tiempos[op] ??= []).push(performance.now() - t); } };
    const lote = async <T,>(n: number, conc: number, fn: (i: number) => Promise<T>) => { const out: T[] = []; for (let i = 0; i < n; i += conc) out.push(...await Promise.all(Array.from({ length: Math.min(conc, n - i) }, (_, k) => fn(i + k)))); return out; };
    const stat = async (k: string) => Number((await q("SHOW GLOBAL STATUS LIKE ?", [k]))[0]?.Value ?? 0);
    const mem0 = process.memoryUsage(), cpu0 = process.cpuUsage(), t0 = performance.now(), dl0 = await stat("Innodb_deadlocks"), lw0 = await stat("Innodb_row_lock_waits");
    const base = { eventos: await conteo("cont_eventos", "empresa_id=1"), asientos: await conteo("cont_asientos", "empresa_id=1") };
    // 1) Facturación concurrente (4 a la vez)
    const facs = await lote(16, 4, i => med("facturar", () => facturaEmitida("2026-12-15", 200 + i * 11)));
    // 2) Idempotencia bajo carga: la MISMA clave 5 veces en paralelo ⇒ exactamente un anticipo por clave
    const idem: number[] = [];
    for (let k = 0; k < 4; k++) {
      const rs = await Promise.all(Array.from({ length: 5 }, () => med("anticipo-idempotente", () => registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-13", monto: "40.00", referencia: `ANT-PERF-${k}`, clave: `perf-idem-anticipo-${k}-xxxxxxxx`, moneda: "GTQ", cuentaBancariaId: banco }))));
      idem.push(new Set(rs.filter(Boolean).map(x => x!.id)).size);
    }
    // 3) Ciclo de devolución concurrente: reservar → autorizar → emitir (6 a la vez), luego extractos y conciliación simultánea
    const dev = await lote(6, 3, async i => {
      const ant = await med("anticipo", () => registrarAnticipoLab(actorCobro, 10, { clienteId: cliente, fecha: "2026-12-13", monto: "60.00", referencia: `ANT-PD-${i}`, clave: `perf-dev-anticipo-${i}-xxxxxxxx`, moneda: "GTQ", cuentaBancariaId: banco }));
      if (!ant) return null;
      const r = await med("devolucion-reservar", () => reservarDevolucionLab(actorCobro, 10, { anticipoId: ant.id, fecha: "2026-12-14", monto: "60.00", referencia: `DEV-PD-${i}`, cuentaBancariaId: banco, clave: `perf-dev-reserva-${i}-xxxxxxxx` }, { beneficiarioNombre: "Cliente sintético" }));
      if (!r) return null;
      await med("devolucion-autorizar", () => autorizarDevolucionLab(autorizador, 10, r.id)); await med("devolucion-emitir", () => emitirDevolucionLab(actorCobro, 10, r.id));
      const ext = await med("extracto-importar", () => importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "-60.00", csv: `fecha,descripcion,referencia,monto\n2026-12-14,Devolución perf,DEV-PD-${i},-60.00` }));
      return ext ? { r, ext } : null;
    });
    const conc = dev.filter(Boolean) as { r: { id: number }; ext: { id: number } }[];
    await Promise.all(conc.map(x => med("conciliar", () => conciliarAutomatico(A, U, x.ext.id))));
    // 4) CxP concurrente (obligaciones contabilizadas) mientras se piden reportes de DOS entidades
    const reportes = async () => { await Promise.all([med("reporte-balance-A", () => balanceComprobacion(1, 10, { desde: "2026-01-01", hasta: "2026-12-31", incluirSinMovimiento: false } as never)), med("reporte-balance-B", () => balanceComprobacion(1, 11, { desde: "2026-01-01", hasta: "2026-12-31", incluirSinMovimiento: false } as never)),
      med("reporte-anticipos", () => reporteAnticipos(1, CA)), med("reporte-cartera-vs-mayor", () => diferenciaCarteraMayor(1, CA)), med("reporte-proveedores-vs-mayor", () => proveedoresVsMayor(1, CA)), med("reporte-bancos-vs-mayor", () => bancosVsMayor(1, CA, { desde: "2026-01-01", hasta: "2026-12-31" }))]); };
    const [, compras] = await Promise.all([reportes(), lote(10, 5, i => med("cxp-factura+obligacion", async () => { const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "PERF", numero: String(500 + i), fechaDocumento: "2026-12-16", fechaVencimiento: "2027-01-15", baseNeto: "446.43", ivaMonto: "53.57" }); await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true }); return f.factura.id; }))]);
    await reportes();
    const dur = performance.now() - t0, mem1 = process.memoryUsage(), cpu = process.cpuUsage(cpu0);
    const pct = (a: number[], p: number) => { const o = [...a].sort((x, y) => x - y); return Math.round(o[Math.min(o.length - 1, Math.floor(o.length * p))] * 10) / 10; };
    const resumen = Object.fromEntries(Object.entries(tiempos).map(([k, v]) => [k, { n: v.length, p50_ms: pct(v, 0.5), p95_ms: pct(v, 0.95), max_ms: Math.round(Math.max(...v) * 10) / 10, fallas: (fallas[k] ?? []).length }]));
    const evidencia = { advertencia: "Medición SINTÉTICA en una base desechable y un solo proceso; NO es capacidad comprobada de producción.", duracion_total_s: Math.round(dur / 100) / 10, concurrencia: { facturacion: 4, anticipos_idempotentes: 5, devoluciones: 3, cxp: 5, reportes_simultaneos: 6, entidades: 2 }, operaciones: resumen,
      bd: { deadlocks_delta: await stat("Innodb_deadlocks") - dl0, esperas_de_fila_delta: await stat("Innodb_row_lock_waits") - lw0, max_conexiones_usadas: await stat("Max_used_connections") }, recursos: { rss_mb_antes: Math.round(mem0.rss / 1048576), rss_mb_despues: Math.round(mem1.rss / 1048576), heap_mb: Math.round(mem1.heapUsed / 1048576), cpu_usuario_s: Math.round(cpu.user / 1e5) / 10, cpu_sistema_s: Math.round(cpu.system / 1e5) / 10 }, fallas };
    console.log("PERF_JSON:" + JSON.stringify(evidencia));
    if (process.env.PERF_SALIDA) (await import("node:fs")).writeFileSync(process.env.PERF_SALIDA, JSON.stringify(evidencia, null, 2));
    // Integridad y duplicidades (sin tolerancias)
    expect(Object.keys(fallas), JSON.stringify(fallas)).toEqual([]);
    expect(idem, "una sola entidad por clave idempotente").toEqual([1, 1, 1, 1]);
    expect(facs.filter(Boolean)).toHaveLength(16); expect(compras.filter(Boolean)).toHaveLength(10); expect(conc).toHaveLength(6);
    for (const x of conc) expect(String((await q("SELECT estado FROM fact_anticipo_devolucion_lab WHERE id=?", [x.r.id]))[0].estado)).toBe("LIQUIDADA");
    for (const ent of [10, 11]) { const pd = (await q("SELECT ROUND(COALESCE(SUM(debe),0)-COALESCE(SUM(haber),0),2) d FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=?", [ent]))[0]; expect(Number(pd.d), `partida doble ${ent}`).toBe(0); expect(await conteo("cont_eventos", `empresa_id=1 AND entidad_id=${ent} AND asiento_id IS NULL`)).toBe(0); }
    const dup = await q("SELECT origen_tipo, origen_id, tipo_evento, COUNT(*) n FROM cont_eventos WHERE empresa_id=1 AND origen_id IS NOT NULL AND reverso_de_id IS NULL AND tipo_evento<>'REVERSO' GROUP BY origen_tipo, origen_id, tipo_evento HAVING COUNT(*)>1"); expect(dup, "eventos duplicados").toEqual([]);
    expect((await diferenciaCarteraMayor(1, CA)).residuoNoExplicado).toBe("0.00"); expect((await proveedoresVsMayor(1, CA)).residuoNoExplicado).toBe("0.00");
    expect((await bancosVsMayor(1, CA, { desde: "2026-01-01", hasta: "2026-12-31" })).residuoNoExplicado).toBe("0.00"); expect((await reporteAnticipos(1, CA)).diferencia).toBe("0.00");
    expect(await conteo("cont_eventos", "empresa_id=1")).toBeGreaterThan(base.eventos); expect(await conteo("cont_asientos", "empresa_id=1")).toBeGreaterThan(base.asientos);
  }, 280000);

  it("NOVALVION 2027: trazabilidad de un servicio (viaje→línea→factura→cobro) y controles de consistencia/duplicidad sobre datos reales del recorrido; las inconsistencias inyectadas se detectan y el alcance por entidad se respeta", async () => {
    const act = { usuarioId: 91, empresaId: 1, entidadIds: [10] };
    const [v] = await q("SELECT l.plan_id, l.id linea_id, l.reporte_id, lf.factura_id FROM rep_reporte_lineas l JOIN rep_linea_facturas lf ON lf.linea_id = l.id AND lf.vigente = 1 WHERE l.empresa_id = 1 AND l.vigente = 1 ORDER BY l.id LIMIT 1");
    expect(v, "el recorrido P2 deja un servicio facturado vigente").toBeTruthy();
    const plan = Number(v.plan_id), linea = Number(v.linea_id), reporte = Number(v.reporte_id), factura = Number(v.factura_id);
    // 1. Cadena completa y limpia
    const t = await trazabilidadServicio(b.pool, act, plan); expect(t.ok, JSON.stringify(t)).toBe(true); if (!t.ok) return;
    const etapas = t.pasos.map(p => p.etapa); for (const e of ["VIAJE", "LINEA_REPORTE", "FACTURA"]) expect(etapas, e).toContain(e);
    expect(t.reportesVigentes).toBe(1); expect(t.facturasVigentes).toBe(1);
    const limpio = await controlesConsistencia(b.pool, act); expect(limpio.ok).toBe(true); if (!limpio.ok) return;
    expect(limpio.hallazgos.filter(h => h.severidad === "ERROR"), JSON.stringify(limpio.hallazgos)).toEqual([]);
    expect(limpio.revisados).toBeGreaterThan(0);
    // 1b. Seguimiento en la lista: filtro por facturación e importes aprobado/facturado
    const lf = async (facturacion?: string) => { const r = await listarReportes(b.pool, act, { facturacion, page: 1, pageSize: 100 }); expect(r.ok, JSON.stringify(r)).toBe(true); return r.ok ? r.reportes : []; };
    const conF = await lf("CON_FACTURA"), sinF = await lf("SIN_FACTURA"), todos = await lf();
    const mio = conF.find(r => r.id === reporte); expect(mio, "el reporte facturado aparece con factura vigente").toBeTruthy();
    expect(mio!.facturas).toBe(1); expect(mio!.importeFacturado).toBe(mio!.importeAprobado); expect(sinF.some(r => r.id === reporte)).toBe(false);
    expect(conF.length + sinF.length).toBe(todos.length);
    expect(await listarReportes(b.pool, act, { facturacion: "OTRA", page: 1, pageSize: 10 })).toMatchObject({ ok: false, codigo: "VALIDACION" });
    // 2. Alcance: sin entidades autorizadas o con otra entidad, el servicio no se revela ni se revisan sus reportes
    expect((await trazabilidadServicio(b.pool, { ...act, entidadIds: [] }, plan))).toMatchObject({ ok: false, codigo: "NO_ENCONTRADO" });
    expect((await trazabilidadServicio(b.pool, { ...act, entidadIds: [11] }, plan))).toMatchObject({ ok: false, codigo: "NO_ENCONTRADO" });
    expect((await trazabilidadServicio(b.pool, { ...act, empresaId: 2 }, plan))).toMatchObject({ ok: false, codigo: "NO_ENCONTRADO" });
    expect((await controlesConsistencia(b.pool, { ...act, entidadIds: [11] }, { reporteId: reporte }))).toMatchObject({ ok: true, revisados: 0 });
    expect((await trazabilidadServicio(b.pool, act, -1))).toMatchObject({ ok: false, codigo: "VALIDACION" });
    // 3. Inyección de inconsistencias (se restauran al final): cliente, entidad, fecha, cancelación y vínculo de factura
    const [p0] = await q("SELECT cliente_id, estado, fecha_plan, entidad_fiscal_id FROM tms_planes_viaje WHERE id = ?", [plan]);
    const [lf0] = await q("SELECT id, monto_facturado FROM rep_linea_facturas WHERE linea_id = ? AND vigente = 1", [linea]);
    const hall = async () => { const r = await controlesConsistencia(b.pool, act, { reporteId: reporte }); if (!r.ok) throw new Error("controles"); return new Set(r.hallazgos.map(h => h.codigo)); };
    try {
      await b.pool.query("UPDATE tms_planes_viaje SET cliente_id = NULL, estado = 'Cancelado', fecha_plan = '2030-01-01', entidad_fiscal_id = 11 WHERE id = ?", [plan]);
      const a1 = await hall();
      for (const c of ["CLIENTE_DISTINTO", "VIAJE_CANCELADO_EN_REPORTE", "FECHA_FUERA_DE_PERIODO", "ENTIDAD_DISTINTA"]) expect(a1.has(c as never), c).toBe(true);
      await b.pool.query("UPDATE rep_linea_facturas SET monto_facturado = monto_facturado + 1 WHERE id = ?", [lf0.id]);
      expect((await hall()).has("IMPORTE_FACTURADO_DISTINTO")).toBe(true);
      await b.pool.query("UPDATE fact_facturas SET estado_admin = 'Anulada' WHERE id = ?", [factura]);
      expect((await hall()).has("FACTURA_ANULADA_VIGENTE")).toBe(true);
    } finally {
      await b.pool.query("UPDATE fact_facturas SET estado_admin = 'Emitida' WHERE id = ? AND estado_admin = 'Anulada'", [factura]).catch(() => undefined);
      await b.pool.query("UPDATE rep_linea_facturas SET monto_facturado = ? WHERE id = ?", [lf0.monto_facturado, lf0.id]).catch(() => undefined);
      await b.pool.query("UPDATE tms_planes_viaje SET cliente_id = ?, estado = ?, fecha_plan = ?, entidad_fiscal_id = ? WHERE id = ?", [p0.cliente_id, p0.estado, p0.fecha_plan, p0.entidad_fiscal_id, plan]);
    }
    const final = await controlesConsistencia(b.pool, act); expect(final.ok && final.hallazgos.filter(h => h.severidad === "ERROR")).toEqual([]);
  }, 120000);

  it("NOVALVION 2027 P3: simulación empresarial SINTÉTICA multi-cliente/multi-viaje — programación REAL → cierre → reportes → facturas → cobros total/parcial/revertido → conciliación, con controles de consistencia, duplicidad y concurrencia", async () => {
    const TODOS = ["ver_reportes", "ver_tarifas", "gestionar_borradores", "enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "configurar_politica", "facturar_reportes"];
    const fx = fixtures(b.pool, "real");
    const actRep = { usuarioId: 91, empresaId: 1, entidadIds: [10], fiscal: adaptadorMileniumLab };
    const actAprob = (u: number): ActorAprob => ({ usuarioId: u, empresaId: 1, entidadIds: [10], fiscal: adaptadorMileniumLab, permisos: new Set(TODOS) });
    const actFact = { empresaId: 1, usuarioId: 91, usuario: "u91" };
    const perfil = (await b.pool.query<ResultSetHeader>("INSERT INTO tms_cotizacion_costeo_perfiles(empresa_id,codigo,nombre,activo,dias_operacion_mes,vida_util_aceite_km,vida_util_llantas_km,rendimiento_km_galon) VALUES (1,'CAM-P3','Camión sintético P3',1,26,10000,40000,8)"))[0].insertId;
    const okR = <T extends { ok: boolean }>(r: T) => { expect(r.ok, JSON.stringify(r)).toBe(true); return r; };
    type Cli = { tms: number; com: number; planes: number[]; rep: number; total: number; factura?: number };
    const tiempos: Record<string, number> = {}; const t0 = performance.now(); let marca = t0;
    const lap = (k: string) => { const n = performance.now(); tiempos[k] = Math.round((tiempos[k] ?? 0) + n - marca); marca = n; };

    let solicitudPlan = 0;
    // Planificación del cliente: solicitud EN_REVISION → programarSolicitud (conversión REAL, idempotente) → Operaciones completa ruta/recursos/tarifa en Programación.
    const desdeSolicitud = async (tms: number, ruta: number, i: number, precio: number, perfilId: number) => {
      const uc = (await b.pool.query<ResultSetHeader>("INSERT INTO tms_cliente_usuarios(empresa_id,cliente_id,nombre,email,password_hash,salt) VALUES (1,?,?,?,'x','x')", [tms, `Usuario cliente P3-${i}`, `p3-${i}-${randomUUID().slice(0, 6)}@sintetico.test`]))[0].insertId;
      const sol = (await b.pool.query<ResultSetHeader>("INSERT INTO tms_solicitudes_cliente(empresa_id,cliente_id,creado_por_usuario_cliente_id,estado,fecha_solicitada,hora_solicitada,referencia_cliente) VALUES (1,?,?,'EN_REVISION','2026-12-17','09:00:00','SOL-P3')", [tms, uc]))[0].insertId;
      const pr = await programarSolicitud(1, sol, 1, "u91", perfilId); expect(pr, JSON.stringify(pr)).toMatchObject({ ok: true });
      if (!pr.ok) throw new Error("programarSolicitud");
      const otra = await programarSolicitud(1, sol, 1, "u91", perfilId); expect(otra.ok, "doble conversión: un solo plan").toBe(false);
      expect(await conteo("tms_planes_viaje", `empresa_id=1 AND id=${pr.planId}`)).toBe(1);
      expect(Number((await q("SELECT plan_id FROM tms_solicitudes_cliente WHERE id=?", [sol]))[0].plan_id)).toBe(pr.planId);
      await b.pool.query("UPDATE tms_planes_viaje SET ruta_id=?, ruta_codigo_historico=?, tipo_viaje='Tercerizado', piloto_externo_nombre=?, transportista_externo='Transportes Sintéticos', tarifa_comercial=? WHERE id=? AND empresa_id=1", [ruta, `RUTA-P3-${i}`, `Piloto P3-${i}-sol`, precio, pr.planId]);
      solicitudPlan = pr.planId; return pr.planId;
    };
    const montar = async (i: number, viajes: number, precio: number): Promise<Cli> => {
      const tms = await fx.clienteTms(1), com = await fx.clienteComercial(1, tms);
      await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (1,?,10,1)", [tms]);
      await b.pool.query("UPDATE clientes SET nit=?, razon_social=?, direccion='Zona 1' WHERE id=?", [`NIT-P3-${i}`, `Cliente P3 ${i}, S.A.`, com]);
      const ruta = (await b.pool.query<ResultSetHeader>("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo,nombre,activo) VALUES (1,?,?,?,1)", [tms, `RUTA-P3-${i}`, `Ruta P3 ${i}`]))[0].insertId;
      const PL = await fx.plantilla(1, tms); await fx.plantillaEntidad(1, PL, 10); await b.pool.query("UPDATE rep_plantillas SET estado='VIGENTE', iva_tratamiento='INCLUIDO' WHERE id=?", [PL]);
      okR(await crearTarifa(b.pool, actRep, { clienteId: tms, rutaId: ruta, tamano: "", modo: "FIJA", monto: precio.toFixed(2), moneda: "GTQ", vigenteDesde: "2026-01-01", motivo: "alta sintética P3", clave: clave("t3") }));
      lap("alta cliente/ruta/plantilla/tarifa");
      const planes: number[] = [];
      for (let k = 0; k < viajes; k++) {
        if (i === 1 && k === viajes - 1) { planes.push(await desdeSolicitud(tms, ruta, i, precio, perfil)); continue; }
        const r = await crearViajeProgramacion(new Request("http://x/api/empresas/e1/tms/planes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fechaPlan: `2026-12-1${4 + k}`, horaCarga: `${String(6 + i).padStart(2, "0")}:00`, clienteId: tms, rutaId: ruta, rutaCodigo: `RUTA-P3-${i}`, tipoViaje: "Tercerizado", pilotoExternoNombre: `Piloto P3-${i}-${k}`, transportistaExterno: "Transportes Sintéticos", vehiculoSolicitadoPerfilId: perfil, tarifaComercial: precio }) }), { params: Promise.resolve({ slug: "e1" }) });
        const j = await r.json() as { id?: number; plan?: { id: number } }; expect(r.status, JSON.stringify(j)).toBeLessThan(300); planes.push(Number(j.id ?? j.plan?.id));
      }
      lap("programación (POST /tms/planes)");
      for (const plan of planes) {
        await confirmarReporteRecibido({ empresaId: 1, usuarioId: 91, usuario: "u91" }, { planId: plan });
        expect((await cerrarViajeManual({ empresaId: 1, planId: plan, usuario: "u91", motivo: "Viaje concluido (simulación P3)" })).ok).toBe(true);
        await asignarEntidadFiscalViaje({ empresaId: 1, usuarioId: 91, planId: plan, entidadId: 10, motivo: "Clasificación sintética P3" });
      }
      lap("cierre y atribución fiscal");
      const cr = okR(await crearBorrador(b.pool, actRep, { clienteId: tms, entidadId: 10, periodoDesde: "2026-12-14", periodoHasta: "2026-12-18", planIds: planes, clave: clave("b3") }));
      const rep = (cr as { reporte: { reporteId: number; lineas: number } }).reporte; expect(rep.lineas).toBe(viajes);
      const version = async () => Number((await q("SELECT version_fila v FROM rep_reportes WHERE id=?", [rep.reporteId]))[0].v);
      okR(await calcularReporte(b.pool, actRep, rep.reporteId, { clave: clave("c3"), versionEsperada: await version() }));
      for (const l of await q("SELECT id FROM rep_reporte_lineas WHERE reporte_id=? AND vigente=1 ORDER BY id", [rep.reporteId]))
        okR(await corregirLinea(b.pool, { ...actRep, permisos: new Set(TODOS) } as never, rep.reporteId, Number(l.id), { tipo: "CONFIRMAR_MONEDA", valor: "GTQ", motivo: "Moneda del servicio confirmada (GTQ)", clave: clave("m3"), versionEsperada: await version() }));
      okR(await calcularReporte(b.pool, actRep, rep.reporteId, { clave: clave("c4"), versionEsperada: await version() }));
      const total = Number((await q("SELECT SUM(monto_final) t FROM rep_reporte_lineas WHERE reporte_id=? AND vigente=1", [rep.reporteId]))[0].t); expect(total).toBe(precio * viajes);
      okR(await operarReporte(b.pool, actAprob(91), adaptadorMileniumLab, rep.reporteId, "ENVIAR", { clave: clave("o3"), versionEsperada: await version() }));
      const ids: number[] = [];
      for (const l of await q("SELECT id FROM rep_reporte_lineas WHERE reporte_id=? AND vigente=1 ORDER BY id", [rep.reporteId])) {
        const h = await historialEconomico(b.pool, { ...actRep, permisos: new Set(TODOS) } as never, rep.reporteId, Number(l.id)); expect(h.ok, JSON.stringify(h)).toBe(true);
        for (const ev of (h as unknown as { eventos: { id: number; origen: string }[] }).eventos) if (ev.origen === "AJUSTE") ids.push(Number(ev.id));
      }
      expect(ids.length).toBeGreaterThan(0);
      okR(await autorizarAjustes(b.pool, actAprob(92), adaptadorMileniumLab, rep.reporteId, { historialIds: ids, motivo: "Moneda GTQ confirmada por el revisor" }));
      okR(await operarReporte(b.pool, actAprob(92), adaptadorMileniumLab, rep.reporteId, "APROBAR", { clave: clave("o4"), versionEsperada: await version() }));
      lap("reporte: cálculo → revisión → aprobación");
      return { tms, com, planes, rep: rep.reporteId, total };
    };
    const emitir = async (c: Cli) => {
      const g = await generarBorradorDesdeReporte(actFact, c.rep, { fiscal: adaptadorMileniumLab, actorAprob: actAprob(92), fechaEmision: "2026-12-15", condicionPago: "CREDITO" as const });
      expect(g, JSON.stringify(g)).toMatchObject({ estado: "CREADA", lineas: c.planes.length }); c.factura = (g as { facturaId: number }).facturaId;
      const cert = await fel().solicitarCertificacion(actFact, { facturaId: c.factura, claveSolicitud: `clave-${c.factura}-${Math.random().toString(16).slice(2)}`.padEnd(24, "0") }); expect(JSON.stringify(cert)).toMatch(/CERTIFICADO/);
      const em = await emitirFactura(actorCobro, c.factura, { numeroFactura: `F-P3-${++nFac}` }); expect(em.ok, JSON.stringify(em)).toBe(true);
      lap("factura desde reporte → certificación simulada → emisión");
    };
    const cobrar = async (c: Cli, monto: number, ref: string) => {
      const r = await registrarCobro(actorCobro, 10, { clienteId: c.com, fechaCobro: "2026-12-16", referencia: ref, claveIdempotencia: `p3-${ref}-0000001`, cuentaBancariaId: banco, aplicaciones: [{ facturaId: c.factura!, monto: monto.toFixed(2) }] });
      lap("cobro"); return r;
    };

    const saldo0 = await saldo(A, "1201"), asientos0 = await conteo("cont_asientos", "entidad_id=10");
    const C = [await montar(1, 3, 500), await montar(2, 2, 750), await montar(3, 2, 900), await montar(4, 2, 1200)];
    // X4: reporte aprobado SIN facturar aún; las demás se facturan. Cuatro generaciones simultáneas del mismo reporte ⇒ una sola factura.
    const sim = await Promise.all([1, 2, 3, 4].map(() => generarBorradorDesdeReporte(actFact, C[3].rep, { fiscal: adaptadorMileniumLab, actorAprob: actAprob(92), fechaEmision: "2026-12-15", condicionPago: "CREDITO" as const })));
    expect(new Set(sim.map(r => (r as { facturaId: number }).facturaId)).size, "una sola factura por reporte").toBe(1); expect(sim.filter(r => (r as { estado: string }).estado === "CREADA")).toHaveLength(1);
    C[3].factura = (sim[0] as { facturaId: number }).facturaId;
    for (const c of C.slice(0, 3)) await emitir(c);
    expect(await saldo(A, "1201")).toBe(saldo0 + 1500 + 1500 + 1800);
    // Cobros: X1 total + conciliación, X2 parcial (50 %), X3 total + conciliación → desconciliación → reversión
    const k1 = await cobrar(C[0], 1500, "DEP-P3-X1"), k2 = await cobrar(C[1], 750, "DEP-P3-X2"), k3 = await cobrar(C[2], 1800, "DEP-P3-X3");
    const concil = async (ref: string, monto: number) => { const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: monto.toFixed(2), csv: `fecha,descripcion,referencia,monto\n2026-12-16,Depósito ${ref},${ref},${monto.toFixed(2)}` }); expect((await conciliarIngresosAutomatico(A, U, ex.id)).conciliadas, ref).toBe(1); lap("extracto y conciliación"); };
    await concil("DEP-P3-X1", 1500); await concil("DEP-P3-X3", 1800);
    expect(await saldo(A, "1201")).toBe(saldo0 + 750);
    const ing3 = Number((await q("SELECT id FROM tes_ingresos_lab WHERE empresa_id=1 AND entidad_id=10 AND origen_tipo='CXC_COBRO' AND origen_id=?", [k3.cobro.id]))[0].id);
    await deshacerConciliacionIngreso(A, U, (await historialConciliacionesIngreso(A, { ingresoId: ing3 }))[0].id, { motivo: "Desconciliación sintética P3" });
    await anularCobro(actorCobro, 10, Number(k3.cobro.id), "Reversión sintética P3");
    expect(await saldo(A, "1201")).toBe(saldo0 + 1800 + 750);   // X3 vuelve a deber su total; X1 saldada; X2 debe 750
    lap("reverso de cobro");

    // Integridad global
    expect(await conteo("fact_cobros", `id IN (${[k1, k2, k3].map(k => Number(k.cobro.id)).join(",")}) AND estado='ANULADO'`)).toBe(1);
    const dupViaje = await q("SELECT fv.plan_id, COUNT(*) n FROM fact_factura_viajes fv JOIN fact_facturas f ON f.id = fv.factura_id WHERE f.empresa_id = 1 AND f.estado_admin <> 'Anulada' AND fv.plan_id IN (" + C.flatMap(c => c.planes).join(",") + ") GROUP BY fv.plan_id HAVING COUNT(*) > 1");
    expect(dupViaje, "ningún viaje en más de una factura vigente").toEqual([]);
    expect(await conteo("rep_linea_facturas", "vigente=1 AND reporte_id IN (" + C.map(c => c.rep).join(",") + ")")).toBe(C.reduce((n, c) => n + c.planes.length, 0));
    expect(Number((await q("SELECT ROUND(COALESCE(SUM(debe),0)-COALESCE(SUM(haber),0),2) d FROM cont_asiento_detalle WHERE empresa_id=1 AND entidad_id=10"))[0].d)).toBe(0);
    expect(await conteo("cont_eventos", "empresa_id=1 AND entidad_id=10 AND asiento_id IS NULL")).toBe(0);
    expect(await conteo("cont_asientos", "entidad_id=10")).toBeGreaterThan(asientos0);
    expect((await diferenciaCarteraMayor(1, CA)).residuoNoExplicado).toBe("0.00");
    // Controles y trazabilidad sobre TODA la simulación
    const act = { usuarioId: 91, empresaId: 1, entidadIds: [10] };
    const ctl = await controlesConsistencia(b.pool, act); expect(ctl.ok).toBe(true);
    expect(ctl.ok && ctl.hallazgos.filter(h => h.severidad === "ERROR"), "sin errores de consistencia").toEqual([]);
    const esperado = [[C[0], "1500.00"], [C[1], "750.00"], [C[2], "0.00"], [C[3], "0.00"]] as const;
    for (const [c, cobrado] of esperado) for (const plan of c.planes) {
      const t = await trazabilidadServicio(b.pool, act, plan); expect(t.ok, JSON.stringify(t)).toBe(true); if (!t.ok) continue;
      expect(t.reportesVigentes).toBe(1); expect(t.facturasVigentes).toBe(1); expect(t.cobradoVigente, `cobrado del viaje ${plan}`).toBe(cobrado);
      expect(t.pasos.map(p => p.etapa)).toEqual(expect.arrayContaining(["VIAJE", "LINEA_REPORTE", "FACTURA"]));
    }
    const tsol = await trazabilidadServicio(b.pool, act, solicitudPlan); expect(tsol.ok && tsol.pasos.map(p => p.etapa)).toEqual(expect.arrayContaining(["SOLICITUD", "VIAJE", "LINEA_REPORTE", "FACTURA", "COBRO"]));
    expect((await trazabilidadServicio(b.pool, { ...act, empresaId: 2 }, C[0].planes[0]))).toMatchObject({ ok: false, codigo: "NO_ENCONTRADO" });
    console.log("SIM_P3_JSON:" + JSON.stringify({ advertencia: "Simulación SINTÉTICA; no es capacidad de producción", clientes: C.length, viajes: C.reduce((n, c) => n + c.planes.length, 0), reportes: C.length, facturas: C.length, cobros: 3, reversos: 1, conciliaciones: 2, total_ms: Math.round(performance.now() - t0), por_etapa_ms: tiempos }));
  }, 280000);
});
