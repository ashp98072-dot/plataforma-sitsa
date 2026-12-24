/**
 * Catálogo de PUNTOS DE CONEXIÓN entre las operaciones empresariales y Contabilidad (MIL-ACEL-10 §2, laboratorio).
 * Distingue qué es un HECHO ECONÓMICO (puede generar partida con una regla aprobada) de lo que es solo solicitud, reserva, movimiento administrativo o de efectivo
 * (NO se contabiliza). Nada se contabiliza por existir: cada tipo exige habilitación por entidad (cont_op_habilitadas) y una regla versionada del motor (SINTETICA en laboratorio).
 * Las reglas de este archivo son SEMILLAS SINTÉTICAS para laboratorio; las definitivas las aprueba Contabilidad. Este archivo no toca CxC/CxP (Codex).
 */
export type Clase = "ECONOMICO" | "RESERVA" | "ADMINISTRATIVO" | "EFECTIVO_TESORERIA" | "OBLIGACION_CXP" | "BLOQUEADO_DECISION";
export type LineaSemilla = { rol: string; lado: "DEBE" | "HABER"; concepto: string };
export type PuntoConexion = {
  id: string; modulo: string; nombre: string; clase: Clase; fuente: string; disparador: string; motivo: string;
  /** Solo si clase = ECONOMICO y existe adaptador. */
  adaptador?: { tipoEvento: string; origenTipo: string; lineas: LineaSemilla[]; decisionPendiente: string };
};
const LIQ = (rolGasto: string): LineaSemilla[] => [{ rol: rolGasto, lado: "DEBE", concepto: "MONTO" }, { rol: "OBLIGACIONES_OPERATIVAS", lado: "HABER", concepto: "MONTO" }];

export const CATALOGO: PuntoConexion[] = [
  { id: "COMPRA_SOLICITUD", modulo: "Compras", nombre: "Solicitud de compra (requerimiento Pendiente)", clase: "ADMINISTRATIVO", fuente: "compras_requerimientos", disparador: "estado Pendiente", motivo: "Es una petición: no compromete recursos ni genera obligación." },
  { id: "COMPRA_AUTORIZADA", modulo: "Compras", nombre: "Compra autorizada (estado Autorizada)", clase: "RESERVA", fuente: "compras_requerimientos", disparador: "estado Autorizada", motivo: "Compromiso presupuestario/administrativo; Autorizada no implica recepción ni factura. No genera partida." },
  { id: "COMPRA_RECEPCION", modulo: "Compras", nombre: "Recepción de bienes aceptada", clase: "ECONOMICO", fuente: "compras_requerimiento_lineas + mil04_eventos_lab (BIEN_ACEPTADO)", disparador: "recepción BIEN_ACEPTADO de una línea de requerimiento autorizado",
    motivo: "Hecho económico de laboratorio: el bien se recibe antes de la factura; se reconoce contra «recepciones por facturar» para que la obligación CxP (Codex) la cancele y no se duplique el gasto.",
    adaptador: { tipoEvento: "OP_COMPRA_RECEPCION", origenTipo: "COMPRA_LINEA", lineas: LIQ("GASTOS_OPERATIVOS").map(l => l.lado === "HABER" ? { ...l, rol: "RECEPCIONES_POR_FACTURAR" } : l), decisionPendiente: "Cuenta de destino (gasto o inventario) por categoría de compra; recepciones de SERVICIO (periodo/avance) sin política." } },
  { id: "COMPRA_DOCUMENTO", modulo: "Compras", nombre: "Documento del proveedor (factura) y obligación CxP", clase: "OBLIGACION_CXP", fuente: "cxp_facturas (Codex)", disparador: "factura de proveedor registrada en CxP",
    motivo: "La obligación la escribe CxP (Codex) con CXP_OBLIGACION; este módulo NO la duplica. Contrato publicado en MIL-ACEL-10-06." },
  { id: "COMPRA_PAGO", modulo: "Compras", nombre: "Pago al proveedor", clase: "EFECTIVO_TESORERIA", fuente: "tes_desembolsos", disparador: "desembolso emitido/liquidado", motivo: "Lo contabiliza Tesorería (TES_DESEMBOLSO_*), ya implementado." },
  { id: "FONDO_SOLICITUD", modulo: "Solicitudes de fondos", nombre: "Solicitud de fondos (Pendiente/Rechazada)", clase: "ADMINISTRATIVO", fuente: "tms_solicitudes_fondo", disparador: "estado Pendiente o Rechazada", motivo: "Petición administrativa; no mueve recursos." },
  { id: "FONDO_AUTORIZADO", modulo: "Solicitudes de fondos", nombre: "Solicitud de fondos autorizada", clase: "RESERVA", fuente: "tms_solicitudes_fondo", disparador: "estado Autorizada", motivo: "Autorizar no entrega dinero ni acredita gasto; es una reserva. El sistema no registra la entrega de efectivo." },
  { id: "FONDO_LIQUIDADO", modulo: "Solicitudes de fondos", nombre: "Solicitud de fondos liquidada", clase: "ECONOMICO", fuente: "tms_solicitudes_fondo", disparador: "estado Liquidada (total comprobado)",
    motivo: "El gasto queda comprobado: se reconoce el gasto operativo contra una obligación operativa que cancelará Tesorería.",
    adaptador: { tipoEvento: "OP_FONDO_LIQUIDADO", origenTipo: "FONDO", lineas: LIQ("GASTOS_OPERATIVOS"), decisionPendiente: "Cuenta de gasto por categoría de línea; tratamiento de anticipos entregados y reintegros; fecha contable (liquidación)." } },
  { id: "VIATICO_RESERVA", modulo: "Viáticos", nombre: "Viático programado / autorizado", clase: "RESERVA", fuente: "tms_viaticos, tms_viatico_requerimientos", disparador: "PROGRAMADO, AUTORIZADO, BORRADOR, PENDIENTE", motivo: "Previsión o autorización; no hay desembolso ni gasto." },
  { id: "VIATICO_ENTREGADO", modulo: "Viáticos", nombre: "Viático entregado (efectivo/transferencia/cheque)", clase: "EFECTIVO_TESORERIA", fuente: "tms_viaticos", disparador: "estado ENTREGADO",
    motivo: "Es salida de efectivo: la registra Tesorería. Si es anticipo o gasto es decisión pendiente; aquí no se contabiliza para no duplicar con Tesorería." },
  { id: "VIATICO_LIQUIDADO", modulo: "Viáticos", nombre: "Viático liquidado (por viaje y persona)", clase: "ECONOMICO", fuente: "tms_viaticos", disparador: "estado LIQUIDADO (monto asignado)", motivo: "Gasto de viáticos comprobado.",
    adaptador: { tipoEvento: "OP_VIATICO_LIQUIDADO", origenTipo: "VIATICO", lineas: LIQ("GASTOS_OPERATIVOS"), decisionPendiente: "Entidad fiscal a la que se atribuye el viaje (el viático no la registra); cuenta de gasto; si la entrega previa fue anticipo." } },
  { id: "VIATICO_REQ_LIQUIDADO", modulo: "Viáticos", nombre: "Requerimiento manual de viáticos liquidado", clase: "ECONOMICO", fuente: "tms_viatico_requerimientos", disparador: "estado LIQUIDADO (total)", motivo: "Gasto de viáticos comprobado de un requerimiento manual.",
    adaptador: { tipoEvento: "OP_VIATICO_REQ_LIQUIDADO", origenTipo: "VIATICO_REQ", lineas: LIQ("GASTOS_OPERATIVOS"), decisionPendiente: "Igual que VIATICO_LIQUIDADO." } },
  { id: "GASTO_OPERATIVO", modulo: "Gastos operativos", nombre: "Registro de gasto operativo (con o sin factura)", clase: "ADMINISTRATIVO", fuente: "tms_gastos_operativos", disparador: "alta del registro (sin estado de liquidación ni pago)", motivo: "Es un registro de solicitud/control sin estado económico; se contabiliza a través de la liquidación del fondo o de la factura CxP, no por separado (evita duplicar)." },
  { id: "COMBUSTIBLE_VALE", modulo: "Combustibles", nombre: "Consumo / vale de combustible", clase: "ADMINISTRATIVO", fuente: "flota_cb2_consumos", disparador: "consumo importado (PENDIENTE_FACTURA)", motivo: "Es un consumo operativo con precisión de 6 decimales; no es obligación ni gasto contable hasta que exista la factura." },
  { id: "COMBUSTIBLE_FACTURA", modulo: "Combustibles", nombre: "Factura de combustible del proveedor", clase: "OBLIGACION_CXP", fuente: "flota_cb2_facturas → cxp_facturas (Codex)", disparador: "factura del proveedor", motivo: "Es una compra a proveedor: la obligación la registra CxP (Codex). Redondeo de 6→2 decimales sin política aprobada." },
  { id: "CANECA_MOVIMIENTO", modulo: "Canecas", nombre: "Movimientos de existencias (traslado, ajuste, salida)", clase: "ADMINISTRATIVO", fuente: "canecas_movimientos", disparador: "cualquier movimiento en unidades", motivo: "Movimiento físico en unidades, sin importe." },
  { id: "CANECA_RECEPCION", modulo: "Canecas", nombre: "Recepción de canecas confirmada con costo", clase: "ECONOMICO", fuente: "canecas_recepciones + canecas_capas_costo", disparador: "recepción CONFIRMADA con capas de costo en GTQ",
    motivo: "Ingreso de inventario valorado; exige costo unitario definido en todas las capas (no se estima).",
    adaptador: { tipoEvento: "OP_CANECA_RECEPCION", origenTipo: "CANECA_RECEPCION", lineas: [{ rol: "INVENTARIO_CANECAS", lado: "DEBE", concepto: "MONTO" }, { rol: "RECEPCIONES_POR_FACTURAR", lado: "HABER", concepto: "MONTO" }], decisionPendiente: "Método de costeo (FIFO/otro), gastos posteriores y valoración inicial: sin aprobación." } },
  { id: "CANECA_VENTA", modulo: "Canecas", nombre: "Costo de venta de canecas (salida FIFO con costo trazable a sus capas)", clase: "ECONOMICO", fuente: "canecas_salidas_fifo + canecas_salidas_fifo_capas", disparador: "salida FIFO vigente con costo en GTQ conciliado con sus capas",
    motivo: "Reconoce SOLO el costo que el propio módulo de Canecas ya calculó por capas (no se estima ni se inventa); la venta se factura por Facturación y su ingreso no se contabiliza aquí.",
    adaptador: { tipoEvento: "OP_CANECA_VENTA_COSTO", origenTipo: "CANECA_SALIDA", lineas: [{ rol: "COSTO_VENTAS_CANECAS", lado: "DEBE", concepto: "MONTO" }, { rol: "INVENTARIO_CANECAS", lado: "HABER", concepto: "MONTO" }], decisionPendiente: "Método de costeo definitivo (FIFO/otro), cuenta de costo de ventas y tratamiento de devoluciones: sin aprobación; regla SINTÉTICA." } },
  { id: "LIQUIDACION_VIAJE", modulo: "Liquidaciones operativas", nombre: "Liquidación de viaje (REPORTE_RECIBIDO / LIQUIDADO / EN_AJUSTE)", clase: "ADMINISTRATIVO", fuente: "tms_viaje_liquidaciones", disparador: "cierre operativo del viaje", motivo: "Cierre administrativo sin importes propios: sus gastos se contabilizan por viáticos y fondos; contabilizarla también duplicaría." },
  { id: "ACTIVO_REGISTRO", modulo: "Activos fijos", nombre: "Alta, traslado y mejora de activos", clase: "ADMINISTRATIVO", fuente: "cont_af_activos, cont_af_movimientos", disparador: "alta/traslado/mejora", motivo: "El costo se contabiliza con la compra (CxP/Tesorería); aquí es solo el registro y su historial." },
  { id: "ACTIVO_DEPRECIACION", modulo: "Activos fijos", nombre: "Depreciación mensual (regla aprobada para laboratorio)", clase: "ECONOMICO", fuente: "cont_af_activos + cont_af_reglas", disparador: "corrida mensual por entidad",
    motivo: "Hecho económico periódico calculado con la regla configurable aprobada solo para laboratorio.",
    adaptador: { tipoEvento: "OP_ACTIVO_DEPRECIACION", origenTipo: "ACTIVO_DEP_PERIODO", lineas: [{ rol: "GASTO_DEPRECIACION", lado: "DEBE", concepto: "MONTO" }, { rol: "DEPRECIACION_ACUMULADA", lado: "HABER", concepto: "MONTO" }], decisionPendiente: "Método fiscal/contable, vida útil por categoría, inicio de depreciación, tratamiento del mes de baja." } },
  { id: "ACTIVO_BAJA", modulo: "Activos fijos", nombre: "Baja de activo (sin ingreso por venta)", clase: "ECONOMICO", fuente: "cont_af_activos", disparador: "estado BAJA",
    motivo: "Retira costo y depreciación acumulada; la pérdida se reconoce en resultados. Las ventas con ingreso quedan fuera (política pendiente).",
    adaptador: { tipoEvento: "OP_ACTIVO_BAJA", origenTipo: "ACTIVO", lineas: [{ rol: "DEPRECIACION_ACUMULADA", lado: "DEBE", concepto: "ACUMULADA" }, { rol: "RESULTADO_BAJA_ACTIVOS", lado: "DEBE", concepto: "PERDIDA" }, { rol: "ACTIVOS_FIJOS", lado: "HABER", concepto: "COSTO" }], decisionPendiente: "Tratamiento de ventas/ingresos, ganancia vs pérdida, mes de baja." } },
];
export const EVENTOS_BAJA_VARIANTES = [
  { tipoEvento: "OP_ACTIVO_BAJA_DEPRECIADA", lineas: [{ rol: "DEPRECIACION_ACUMULADA", lado: "DEBE", concepto: "ACUMULADA" }, { rol: "ACTIVOS_FIJOS", lado: "HABER", concepto: "COSTO" }] as LineaSemilla[] },
  { tipoEvento: "OP_ACTIVO_BAJA_SIN_DEP", lineas: [{ rol: "RESULTADO_BAJA_ACTIVOS", lado: "DEBE", concepto: "PERDIDA" }, { rol: "ACTIVOS_FIJOS", lado: "HABER", concepto: "COSTO" }] as LineaSemilla[] },
];
/** Todas las semillas de regla (tipo → líneas) para sembrar/aprobar en laboratorio. */
/** Escritor real de la obligación CxP (propiedad de CxP desde MIL-ACEL-11; contrato MIL-ACEL-10-06). Reglas SINTÉTICAS. */
export const EVENTOS_CXP: { tipoEvento: string; lineas: LineaSemilla[] }[] = [
  { tipoEvento: "CXP_OBLIGACION", lineas: [{ rol: "RECEPCIONES_POR_FACTURAR", lado: "DEBE", concepto: "MONTO" }, { rol: "PROVEEDORES", lado: "HABER", concepto: "MONTO" }] },
  { tipoEvento: "CXP_OBLIGACION_DIRECTA", lineas: [{ rol: "GASTOS_OPERATIVOS", lado: "DEBE", concepto: "MONTO" }, { rol: "PROVEEDORES", lado: "HABER", concepto: "MONTO" }] },
  // Retención al registrar la factura (decisión #7, alternativa A, SOLO regla sintética de laboratorio): bruto = neto a pagar + retención.
  { tipoEvento: "CXP_OBLIGACION_RET", lineas: [{ rol: "RECEPCIONES_POR_FACTURAR", lado: "DEBE", concepto: "BRUTO" }, { rol: "PROVEEDORES", lado: "HABER", concepto: "NETO" }, { rol: "RETENCIONES_PROVEEDOR_POR_PAGAR", lado: "HABER", concepto: "RETENCION" }] },
  { tipoEvento: "CXP_OBLIGACION_DIRECTA_RET", lineas: [{ rol: "GASTOS_OPERATIVOS", lado: "DEBE", concepto: "BRUTO" }, { rol: "PROVEEDORES", lado: "HABER", concepto: "NETO" }, { rol: "RETENCIONES_PROVEEDOR_POR_PAGAR", lado: "HABER", concepto: "RETENCION" }] },
  // Nota de crédito del proveedor sobre una obligación DIRECTA (decisión #6 A): refleja en espejo el gasto reconocido. Sobre obligaciones por recepción: bloqueado (contrapartida sin política).
  { tipoEvento: "CXP_NOTA_CREDITO_DIRECTA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "GASTOS_OPERATIVOS", lado: "HABER", concepto: "MONTO" }] },
];
export const SEMILLAS_REGLAS: { tipoEvento: string; lineas: LineaSemilla[] }[] = [
  ...CATALOGO.filter(p => p.adaptador).map(p => ({ tipoEvento: p.adaptador!.tipoEvento, lineas: p.adaptador!.lineas })), ...EVENTOS_BAJA_VARIANTES, ...EVENTOS_CXP,
];
export const TIPOS_OPERACION = SEMILLAS_REGLAS.map(s => s.tipoEvento);
export const RESUMEN_CLASES = (): Record<Clase, number> => CATALOGO.reduce((a, p) => { a[p.clase] = (a[p.clase] ?? 0) + 1; return a; }, {} as Record<Clase, number>);
