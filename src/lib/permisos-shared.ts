import type { Modulo, RolGlobal } from "@/lib/roles";
import { MODULO_LABEL } from "@/lib/roles";

/** Submódulos de Control de Asistencias (RRHH). */
export const RRHH_SUBMODULOS = [
  "empleados",
  "marcajes",
  "reportes",
  "vacaciones",
  "en_ruta",
  "incidencias",
  "configuracion",
  "planillas",
  "descuentos",
  "prestaciones",
  "horas_extra",
  "inventario",
  "centros_costo",
  "entrevistas",
  "recordatorios",
  "bitacora_legal",
] as const;

export type RrhhSubmodulo = (typeof RRHH_SUBMODULOS)[number];

export const RRHH_SUBMODULO_LABEL: Record<RrhhSubmodulo, string> = {
  empleados: "Empleados",
  marcajes: "Registrar Marcaje",
  reportes: "Reportes",
  vacaciones: "Vacaciones",
  en_ruta: "En Ruta",
  incidencias: "Incidencias",
  configuracion: "Configuración",
  planillas: "Planillas",
  descuentos: "Descuentos",
  prestaciones: "Prestaciones",
  horas_extra: "Horas Extra",
  inventario: "Inventario",
  centros_costo: "Centros de Costo",
  entrevistas: "Entrevistas",
  recordatorios: "Recordatorios",
  bitacora_legal: "Bitácora Legal",
};

/**
 * Submódulos de Flota / Predios (alineados a control-flota).
 * Prefijo flota_ para no chocar con reportes RRHH.
 */
export const FLOTA_SUBMODULOS = [
  "flota_vehiculos",
  "flota_servicios",
  "flota_compras",
  "flota_lecturas",
  "flota_reportes",
  "flota_piloto",
  "flota_inventario",
] as const;

export type FlotaSubmodulo = (typeof FLOTA_SUBMODULOS)[number];

export const FLOTA_SUBMODULO_LABEL: Record<FlotaSubmodulo, string> = {
  flota_vehiculos: "Vehículos",
  flota_servicios: "Servicios / Taller",
  flota_compras: "Compras / Facturas",
  flota_lecturas: "Lecturas km",
  flota_reportes: "Reportes flota",
  flota_piloto: "Registrar viaje (piloto)",
  flota_inventario: "Inventario equipo",
};

/**
 * Módulos de plataforma (sin flota: se desglosa en FLOTA_SUBMODULOS).
 *
 * VIAT-1: "viaticos" es un permiso EXPLÍCITO e independiente del rol o de
 * ser supervisor — ningún rol lo incluye por defecto en
 * modulosPropiosDelRol() (queda como "cruzado" con permisoVacio para
 * todos, Admin aparte). Un Admin debe otorgarlo persona por persona desde
 * Usuarios.
 *
 * VIAT-2 — "OPERACIONES AUTORIZA, FACTURADOR PAGA": se separa la capacidad
 * de autorizar de la de pagar/entregar en dos permisos propios, mismo
 * catálogo ver/crear/editar/eliminar de siempre, sin segundo sistema de
 * permisos:
 *   - "viaticos_autorizar": `editar` = autorizar (PROGRAMADO -> AUTORIZADO).
 *   - "viaticos_pagar": `editar` = registrar entrega/pago
 *     (AUTORIZADO -> ENTREGADO); `ver` = ver la bandeja "Viáticos por
 *     pagar" (incluye dato bancario ya existente en la ficha RRHH del
 *     empleado — banco/cuenta_bancaria/tipo_cuenta — nunca se inventa ni
 *     se muestra en ningún otro panel de viáticos).
 *   - "viaticos" queda con alcance más angosto: `ver` = ver el Control de
 *     Viáticos general (TMS, todas las solicitudes); `editar` = liquidar
 *     (ENTREGADO -> LIQUIDADO), el único paso que no se reasignó a un
 *     permiso propio en esta fase.
 * OPS-1 (actualización): "Facturador" SÍ es ahora un RolGlobal propio
 * (jerarquía operativa real confirmada por la empresa) — pero eso NO
 * cambia la regla de fondo: `viaticos_pagar` sigue siendo un permiso
 * explícito, independiente del rol, que un Admin puede otorgar a
 * CUALQUIER usuario (Facturador lo trae por defecto, pero también podría
 * quitársele o dárselo a alguien con otro rol). Igual que
 * "viaticos_autorizar" (que GerenteOperaciones/JefeOperaciones traen por
 * defecto) y el nuevo "viajes_cerrar" (que JefeOperaciones/
 * GerenteOperaciones traen por defecto): el rol solo fija el DEFAULT al
 * crear el usuario, nunca es la autoridad real del endpoint. Ver
 * src/lib/tms/viaticos.ts, src/lib/tms/cierre-viaje.ts y
 * src/lib/tenant.ts (requireTenantViaticosAutorizar/Pagar/ViajesCerrar).
 */
/**
 * CONTROL DE ENTREGA DE DOCUMENTOS (PR 1 — base común, ver src/lib/entregas/): filas propias de usuario_modulo (sin SQL),
 * acción `editar` = puede actuar. NINGÚN rol las trae por defecto (decisión de negocio: asignación manual desde Usuarios);
 * Admin conserva el bypass administrativo del sistema. Todas viven dentro de TMS (Fondos, Gastos y Compras dependen de "tms").
 *   - documentos_entregas: base «Ver» del grupo en la matriz (activar una acción la activa).
 *   - fondos/gastos/compras_entrega_emitir: actuar por el área INICIAL del módulo (Operaciones / Compras).
 *   - entregas_area_tesoreria / entregas_area_contabilidad: actuar por esas áreas en los tres módulos.
 *   - entregas_presencial: registrar recepciones presenciales (persona sin usuario, firma dibujada).
 *   - entregas_anular: anular entregas pendientes emitidas por otra persona.
 */
export const PERMISOS_ENTREGA = [
  "documentos_entregas",
  "fondos_entrega_emitir",
  "gastos_entrega_emitir",
  "compras_entrega_emitir",
  "entregas_area_tesoreria",
  "entregas_area_contabilidad",
  "entregas_presencial",
  "entregas_anular",
] as const;
export type PermisoEntrega = (typeof PERMISOS_ENTREGA)[number];
export function esPermisoEntrega(m: string): m is PermisoEntrega {
  return (PERMISOS_ENTREGA as readonly string[]).includes(m);
}
const LABEL_PERMISO_ENTREGA: Record<PermisoEntrega, string> = {
  documentos_entregas: "Control de entrega de documentos",
  fondos_entrega_emitir: "Control de entrega: Operaciones (Solicitudes de fondo)",
  gastos_entrega_emitir: "Control de entrega: Operaciones (Gastos operativos)",
  compras_entrega_emitir: "Control de entrega: Compras (Requerimientos)",
  entregas_area_tesoreria: "Control de entrega: actuar por Tesorería",
  entregas_area_contabilidad: "Control de entrega: actuar por Contabilidad",
  entregas_presencial: "Control de entrega: recepción presencial",
  entregas_anular: "Control de entrega: anular entregas de otros",
};

/**
 * LIQUIDACIÓN DE VIAJES (TMS): filas propias dentro de "programacion" (mismo patrón que `viajes_cerrar` y PERMISOS_ENTREGA),
 * `editar` = puede actuar. NINGUNA se concede por rol: se asignan manualmente desde Usuarios. FASE 2 solo declara la que tiene
 * endpoint/UI; las demás (cargos, configuración) se declararán con su fase.
 *   - viajes_confirmar_reporte: confirmar que el piloto entregó su reporte (REPORTE_RECIBIDO). No cierra ni liquida.
 *   - viajes_liquidar: liquidar / liquidar nuevamente (Fase 3). No cierra, no factura, no crea cargos ni mueve fondos.
 *   - viajes_reabrir_liquidacion: reabrir una liquidación (LIQUIDADO → EN_AJUSTE) con motivo (Fase 3). Permiso aparte de liquidar.
 *   - viajes_cargos_adicionales: crear/editar/anular/reactivar cargos adicionales FACTURABLES del viaje (Fase 4). Es un permiso
 *     COMERCIAL aparte: no da cerrar, liquidar ni editar la programación; ver cargos solo requiere poder ver el viaje.
 */
export const PERMISOS_LIQUIDACION_VIAJE = [
  "viajes_confirmar_reporte",
  "viajes_liquidar",
  "viajes_reabrir_liquidacion",
  "viajes_cargos_adicionales",
] as const;
export type PermisoLiquidacionViaje = (typeof PERMISOS_LIQUIDACION_VIAJE)[number];
export function esPermisoLiquidacionViaje(m: string): m is PermisoLiquidacionViaje {
  return (PERMISOS_LIQUIDACION_VIAJE as readonly string[]).includes(m);
}
const LABEL_PERMISO_LIQUIDACION_VIAJE: Record<PermisoLiquidacionViaje, string> = {
  viajes_confirmar_reporte: "Viajes: confirmar reporte recibido",
  viajes_liquidar: "Viajes: liquidar",
  viajes_reabrir_liquidacion: "Viajes: reabrir liquidación",
  viajes_cargos_adicionales: "Viajes: cargos adicionales facturables",
};

/**
 * CUENTAS POR PAGAR (CxP, M-3A): filas propias dentro de "contabilidad" (mismo patrón que PERMISOS_LIQUIDACION_VIAJE), `ver` = puedeVer y
 * `editar` = puede actuar. NINGUNA se concede por rol (ni siquiera a Contabilidad): un Admin las asigna desde Usuarios; Admin las recibe por catálogo.
 *   - cxp_facturas: ver / registrar facturas de proveedores.
 *   - cxp_anular: anular una factura de proveedor (permiso aparte de registrar).
 *   - cxp_proveedor_fiscal: ver / editar la configuración fiscal-contable del proveedor (régimen, ISR, cuentas).
 *   - cxp_pagos (M-3B1): ver / registrar pagos a proveedores (aplicados a una o varias facturas).
 *   - cxp_reversar_pago (M-3B1): reversar un pago (permiso aparte de registrar).
 *   - cxp_bitacora: ver la bitácora (auditoría) de movimientos de CxP del libro; permiso aparte de ver facturas/pagos.
 */
export const PERMISOS_CXP = ["cxp_facturas", "cxp_anular", "cxp_proveedor_fiscal", "cxp_pagos", "cxp_reversar_pago", "cxp_bitacora"] as const;
export type PermisoCxp = (typeof PERMISOS_CXP)[number];
export function esPermisoCxp(m: string): m is PermisoCxp {
  return (PERMISOS_CXP as readonly string[]).includes(m);
}
const LABEL_PERMISO_CXP: Record<PermisoCxp, string> = {
  cxp_facturas: "CxP: facturas de proveedores",
  cxp_anular: "CxP: anular facturas de proveedores",
  cxp_proveedor_fiscal: "CxP: configuración fiscal del proveedor",
  cxp_pagos: "CxP: pagos a proveedores",
  cxp_reversar_pago: "CxP: reversar pagos a proveedores",
  cxp_bitacora: "CxP: bitácora de movimientos",
};

/**
 * TESORERÍA (MIL-TES-01 T1): filas propias dentro de "contabilidad" (mismo patrón que PERMISOS_CXP). NINGUNA se concede por rol; Admin las recibe por catálogo.
 *   - tes_bancos: ver / administrar cuentas bancarias (alta, edición, activación).
 *   - tes_chequeras: ver / administrar chequeras y rangos de correlativos.
 *   - tes_numeros: consumir, inutilizar o anular números de cheque (permiso aparte de administrar la chequera).
 *   - tes_politica: ver / editar la política de Tesorería de la entidad (campos pendientes de Contabilidad).
 *   - tes_bitacora: ver el historial append-only de Tesorería.
 *   - tes_desembolsos (T2): preparar, solicitar y anular desembolsos antes de autorizarlos.
 *   - tes_autorizar (T2): firmar/autorizar desembolsos (separado de prepararlos; la segregación de funciones la aplica la política de la entidad).
 *   - tes_cheques (T3): emitir, imprimir, entregar y anular cheques.
 *   - tes_conciliacion (T4): importar extractos (formato sintético) y conciliar/deshacer contra desembolsos.
 */
export const PERMISOS_TES = ["tes_bancos", "tes_chequeras", "tes_numeros", "tes_politica", "tes_bitacora", "tes_desembolsos", "tes_autorizar", "tes_cheques", "tes_conciliacion"] as const;
export type PermisoTes = (typeof PERMISOS_TES)[number];
export function esPermisoTes(m: string): m is PermisoTes {
  return (PERMISOS_TES as readonly string[]).includes(m);
}
const LABEL_PERMISO_TES: Record<PermisoTes, string> = {
  tes_bancos: "Tesorería: cuentas bancarias",
  tes_chequeras: "Tesorería: chequeras y rangos",
  tes_numeros: "Tesorería: numeración de cheques",
  tes_politica: "Tesorería: política de la entidad",
  tes_bitacora: "Tesorería: historial de movimientos",
  tes_desembolsos: "Tesorería: desembolsos (preparar y solicitar)",
  tes_autorizar: "Tesorería: autorizar desembolsos",
  tes_cheques: "Tesorería: cheques (emitir, imprimir, entregar, anular)",
  tes_conciliacion: "Tesorería: conciliación bancaria",
};

/**
 * CUENTAS POR COBRAR (Contabilidad → CxC): filas propias dentro de "contabilidad" (mismo patrón que PERMISOS_CXP). NINGUNA se concede por rol
 * (Admin las recibe por catálogo). NO dan acceso a Facturación: la pantalla de CxC lee fact_facturas/fact_pagos por su propio guard.
 *   - cxc_cuentas: ver documentos (facturas emitidas/anuladas) y cobros de CxC.
 *   - cxc_bitacora: ver la bitácora (auditoría) de movimientos de CxC del libro; permiso aparte de ver documentos.
 *   - cxc_cobros: registrar un cobro (fact_pagos) contra una factura emitida; exige también poder ver CxC en la UI.
 *   - cxc_anular_cobro (CxC-1): anular un cobro multi-factura (fact_cobros); permiso aparte de registrar, como CxP separa registrar y reversar.
 */
export const PERMISOS_CXC = ["cxc_cuentas", "cxc_cobros", "cxc_bitacora", "cxc_anular_cobro"] as const;
export type PermisoCxc = (typeof PERMISOS_CXC)[number];
export function esPermisoCxc(m: string): m is PermisoCxc {
  return (PERMISOS_CXC as readonly string[]).includes(m);
}
/** C3C-1: filas propias sin grants por rol; no conceden escritura de asientos. */
export const PERMISOS_CONT_CALENDARIO = ["contabilidad_calendario_ver", "contabilidad_calendario_crear"] as const;
export const PERMISOS_CONT_PERIODOS = ['cont_periodos_abrir','cont_periodos_cerrar','cont_periodos_reabrir_solicitar','cont_periodos_reabrir_aprobar','cont_periodos_diagnosticar','cont_periodos_activar_solicitar','cont_periodos_activar_aprobar','cont_periodos_operadores'] as const;
export function esPermisoContPeriodos(m:string): m is typeof PERMISOS_CONT_PERIODOS[number]{return (PERMISOS_CONT_PERIODOS as readonly string[]).includes(m);}
export function esPermisoContCalendario(m: string): m is (typeof PERMISOS_CONT_CALENDARIO)[number] {
  return (PERMISOS_CONT_CALENDARIO as readonly string[]).includes(m);
}

/**
 * REPORTES CONTABLES (M-4): filas propias dentro de "contabilidad", una por reporte (ningún rol las trae por defecto; Admin las recibe por catálogo).
 * Son de SOLO LECTURA sobre cont_asientos / cont_asiento_detalle / cont_cuentas. No conceden registrar asientos ni ver CxC/CxP.
 */
export const PERMISOS_CONT_REPORTES = ["contabilidad_diario", "contabilidad_mayor", "contabilidad_balance"] as const;
export type PermisoContReporte = (typeof PERMISOS_CONT_REPORTES)[number];
export function esPermisoContReporte(m: string): m is PermisoContReporte {
  return (PERMISOS_CONT_REPORTES as readonly string[]).includes(m);
}
const LABEL_PERMISO_CONT_REPORTE: Record<PermisoContReporte, string> = {
  contabilidad_diario: "Contabilidad: Libro Diario",
  contabilidad_mayor: "Contabilidad: Libro Mayor",
  contabilidad_balance: "Contabilidad: Balance de comprobación",
};

const LABEL_PERMISO_CXC: Record<PermisoCxc, string> = {
  cxc_cuentas: "CxC: cuentas por cobrar",
  cxc_cobros: "CxC: registrar cobros",
  cxc_bitacora: "CxC: bitácora de movimientos",
  cxc_anular_cobro: "CxC: anular cobros aplicados",
};

export const PLATAFORMA_PERMISIBLES = [
  "canecas",
  "canecas_catalogo",
  "canecas_compras",
  "canecas_recepciones",
  "canecas_confirmar",
  "canecas_ventas",
  "cotizaciones",
  "proveedor_portales",
  "compras_proveedores",
  "compras_requerimientos",
  // COMPRAS-FASE-4-AUTORIZACION: autorizar/rechazar un Requerimiento de
  // compra (Pendiente -> Autorizada/Rechazada) es una acción INDEPENDIENTE
  // del resto del módulo Compras — mismo patrón exacto que
  // "gastos_autorizar"/"viaticos_autorizar": permiso propio dentro de
  // PLATAFORMA_PERMISIBLES, "editar" = puede autorizar/rechazar. NO da
  // autoridad implícita compras_requerimientos:editar, tms:editar ni
  // compras_proveedores:editar — el endpoint de autorización lo exige sin
  // fallback (ver requireComprasAutorizar en src/lib/compras/acceso.ts).
  // Ningún rol lo trae por defecto en esta fase (ni siquiera
  // GerenteOperaciones/JefeOperaciones, a diferencia de gastos_autorizar/
  // viaticos_autorizar) — no hay una regla ya documentada en el repo que
  // lo justifique todavía; Admin lo recibe por catálogo global, cualquier
  // otro usuario lo recibe explícitamente desde la matriz de Usuarios.
  "compras_autorizar",
  // COTIZACIONES-COSTEO (Fase 3): el costeo interno (costo operativo,
  // combustible, salarios, margen, utilidad, precio sugerido) es
  // CONFIDENCIAL — permiso propio, independiente de "cotizaciones"/"tms".
  // Acciones: ver (config + snapshot), crear (calcular y registrar),
  // editar (calcular al editar un Borrador). Mismo patrón que
  // gastos_operativos_autorizar/compras_autorizar: NUNCA hay fallback a
  // tms:* ni cotizaciones:* (ver requireTenantCotizacionesCosteo en
  // tenant.ts). Ningún rol lo trae por defecto; Admin pasa siempre.
  "cotizaciones_costeo",
  // Administración de vigencias y perfiles de costeo. Independiente del
  // acceso al cálculo/snapshot y sin permisos por rol; Admin pasa siempre.
  "cotizaciones_ajustes",
  // RRHH-REQUERIMIENTOS-PROVEEDORES-1: requerimientos/proveedores propios
  // de RRHH (uniformes, exámenes médicos, capacitaciones…), independientes
  // de compras_proveedores/compras_requerimientos — mismo patrón exacto
  // que compras_autorizar/cotizaciones_costeo: NINGÚN rol (ni siquiera
  // "RRHH") los trae por defecto, se asignan explícitamente desde la
  // matriz de Usuarios; Admin los recibe por catálogo global. No viven
  // dentro de RRHH_SUBMODULOS a propósito — ese arreglo SÍ se concede
  // completo por defecto al rol RRHH (y de solo lectura a Visualizador),
  // lo que violaría "no conceder automáticamente" para este módulo nuevo.
  "rrhh_requerimientos",
  // AJUSTE PR #372 (punto 2): autorizar/rechazar un requerimiento de RRHH exige este permiso PROPIO,
  // separado de "rrhh_requerimientos" — mismo patrón exacto que compras_autorizar/gastos_autorizar/viaticos_autorizar.
  // "rrhh_requerimientos:editar" NUNCA autoriza/rechaza; "rrhh_requerimientos_autorizar:editar" nunca edita datos del
  // requerimiento. Ningún rol lo trae por defecto (ni siquiera "RRHH"); Admin lo recibe por catálogo global.
  "rrhh_requerimientos_autorizar",
  "rrhh_proveedores",
  "multas",
  "tms",
  "clientes",
  "facturacion",
  "contabilidad",
  "reciclaje",
  "tarimas",
  "cms",
  "viaticos",
  "viaticos_autorizar",
  "viaticos_pagar",
  // VIATICOS-FIRMA: liquidar (ENTREGADO -> LIQUIDADO) deja de vivir bajo
  // el permiso genérico "viaticos" y pasa a ser su propio permiso
  // explícito — mismo patrón exacto que viaticos_autorizar/viaticos_pagar
  // arriba. Facturador lo trae por defecto (junto con viaticos_pagar);
  // ningún otro rol lo trae por defecto (ver modulosPropiosDelRol). "No
  // mantener fallback permanente a viaticos:editar" — un usuario que hoy
  // liquida solo por tener viaticos:editar manual necesita este permiso
  // nuevo asignado explícitamente (ver reporte de entrega, riesgo #14).
  "viaticos_liquidar",
  // VIATICOS-COMPROBANTE-PDF: descargar en PDF los comprobantes de
  // autorización de viáticos (incluye la firma electrónica interna) —
  // permiso propio y explícito, mismo patrón exacto que
  // viaticos_autorizar/viaticos_pagar/viaticos_liquidar arriba. Ningún
  // rol lo trae por defecto (ver modulosPropiosDelRol) — un Admin debe
  // otorgarlo persona por persona desde Usuarios, igual que los otros
  // tres. Deliberadamente NO se llama "viaticos_exportar" para no
  // confundirse con la exportación Excel/banco ya existente de la
  // bandeja "Viáticos por pagar" (esa sigue gateada por
  // viaticos_pagar, sin cambios aquí).
  "viaticos_comprobantes",
  // OPS-1: cierre administrativo del viaje (Descargado -> Cerrado).
  // Mismo patrón que viaticos_autorizar/viaticos_pagar: permiso propio,
  // ningún rol lo trae salvo los explícitamente definidos abajo
  // (GerenteOperaciones/JefeOperaciones), y el endpoint de cierre lo
  // exige sin importar el rol.
  "viajes_cerrar",
  // Corrección de matriz de permisos: Programación ya NO depende
  // exclusivamente de "tms" — es un permiso propio (ver/crear/editar/
  // eliminar), igual que viajes_cerrar. Sigue exigiendo que la empresa
  // tenga el módulo "tms" habilitado (Programación vive dentro de TMS),
  // pero dentro de eso, quién puede crear/editar viajes ahora se decide
  // con este permiso explícito, no con el genérico "tms:editar". Ver
  // requireTenantProgramacion en src/lib/tenant.ts.
  "programacion",
  // OPS-5.2a: Rutas (catálogo maestro de rutas/servicios por cliente,
  // VIAT-4) deja de depender exclusivamente de "tms" — mismo patrón que
  // "programacion": permiso propio (ver/crear/editar/eliminar), sigue
  // exigiendo que la empresa tenga "tms" habilitado (Rutas vive dentro
  // de TMS, no es una capacidad de empresa aparte — NO se agrega
  // "rutas" a MODULOS/roles.ts). Por compatibilidad histórica, los
  // endpoints de Rutas aceptan rutas:<acción> O tms:<acción> — ver
  // requireTenantRutas en src/lib/tenant.ts.
  "rutas",
  // PERMISOS-GASTOS-FONDOS-UI-1: Gastos operativos / Solicitudes de fondo
  // (TMS-GASTOS-REPORTES-1) tenía backend con permiso granular propio
  // (gastos:ver/crear/editar/eliminar, ver requireTenantGastos en
  // tenant.ts) pero nunca se agregó a la matriz de Usuarios — mismo
  // patrón exacto que "programacion"/"rutas": permiso propio
  // (ver/crear/editar/eliminar), sigue exigiendo que la empresa tenga
  // "tms" habilitado (Gastos vive dentro de TMS, no es una capacidad de
  // empresa aparte — NO se agrega "gastos" a MODULOS/roles.ts). Los
  // endpoints de Gastos siguen aceptando gastos:<acción> O tms:<acción>
  // (compatibilidad histórica, sin cambios en tenant.ts) — un usuario con
  // gastos:ver puede entrar a Gastos/Solicitudes de Fondo sin necesitar
  // ningún permiso de tms; a la inversa, quien ya tenía tms:crear sigue
  // pudiendo crear sin que se le otorgue nada nuevo por este cambio (no
  // se agregó "gastos" a modulosPropiosDelRol de ningún rol — la matriz
  // por defecto de cada rol queda igual, la fila nueva nace sin marcar
  // salvo para Admin).
  "gastos",
  // FONDOS-AUTORIZAR-PERMISO-1: autorizar solicitudes de fondo
  // (Pendiente -> Autorizada) es una acción INDEPENDIENTE del resto del
  // módulo Gastos — mismo patrón EXACTO que "viaticos_autorizar": permiso
  // propio dentro de PLATAFORMA_PERMISIBLES, "editar" = puede autorizar.
  // No modifica el módulo "gastos" ni ningún otro; se guarda/lee igual que
  // los demás (usuario_modulo). Ningún rol lo trae salvo Admin y los dos
  // roles operativos que YA autorizan viáticos (GerenteOperaciones /
  // JefeOperaciones, ver modulosPropiosDelRol) — a cualquier otro usuario
  // un Admin debe otorgarlo explícitamente desde Usuarios. El endpoint de
  // autorización lo exige SIN fallback a gastos:editar/tms:editar (ver
  // requireTenantGastosAutorizar en tenant.ts).
  "gastos_autorizar",
  // Gastos operativos tiene su propia decisión administrativa. Se usa
  // un permiso nuevo para no convertir el permiso histórico de Fondos
  // en autoridad sobre gastos para usuarios ya existentes.
  "gastos_operativos_autorizar",
  // FLOTA-COMBUSTIBLE-1 (Fase 2): revisar/aprobar/rechazar las cargas de
  // combustible que el piloto registra desde el Portal — permiso propio
  // y explícito, NO agregado a FLOTA_SUBMODULOS a propósito: ese arreglo
  // se reparte por completo ("...FLOTA_SUBMODULOS") a varios roles
  // (Operaciones legado, CoordinadorPredios, Visualizador) que nunca
  // pidieron autoridad de aprobación de gastos — meterlo ahí se lo habría
  // dado sin que nadie lo decidiera. En cambio, sigue el mismo patrón que
  // viaticos_autorizar: GerenteOperaciones y JefeOperaciones lo traen por
  // defecto (ver modulosPropiosDelRol) porque el usuario confirmó "los de
  // operaciones son los que autorizan"; ningún otro rol lo trae por
  // defecto. Gatea sobre el módulo de empresa "flota" (ver
  // moduloEmpresaDelPermiso), igual que el resto de Flota/Predios.
  "flota_combustible",
  // FLOTA-EDITAR-VEHICULOS-OTRAS-EMPRESAS: acción especializada de Vehículos (acción `editar`); su etiqueta, descripción y dependencias viven en el catálogo central
  // (permisos-catalogo.ts, Flota / Predios → Vehículos). Mismo patrón que flota_combustible/viajes_cerrar: NO se agrega a FLOTA_SUBMODULOS a propósito (ese arreglo se
  // reparte completo a varios roles y se lo habría dado a todos). Ningún rol lo trae por defecto; un Admin lo asigna desde Usuarios. Sin él, solo la empresa propietaria
  // edita un vehículo; con él, además, los vehículos compartidos accesibles desde la empresa activa (la propiedad nunca cambia). Gatea sobre el módulo de empresa "flota".
  "flota_vehiculos_otras_empresas",
  // CONTROL DE ENTREGA DE DOCUMENTOS: ver PERMISOS_ENTREGA arriba (ningún rol por defecto).
  ...PERMISOS_ENTREGA,
  // LIQUIDACIÓN DE VIAJES: ver PERMISOS_LIQUIDACION_VIAJE arriba (ningún rol por defecto).
  ...PERMISOS_LIQUIDACION_VIAJE,
  // CUENTAS POR PAGAR (M-3A): ver PERMISOS_CXP arriba (ningún rol por defecto).
  ...PERMISOS_CXP,
  // TESORERÍA (MIL-TES-01 T1): ver PERMISOS_TES arriba (ningún rol por defecto).
  ...PERMISOS_TES,
  // CUENTAS POR COBRAR (Contabilidad): ver PERMISOS_CXC arriba (ningún rol por defecto).
  ...PERMISOS_CXC,
  // REPORTES CONTABLES (M-4): ver PERMISOS_CONT_REPORTES arriba (ningún rol por defecto).
  ...PERMISOS_CONT_REPORTES,
  ...PERMISOS_CONT_CALENDARIO,
  ...PERMISOS_CONT_PERIODOS,
] as const;

/** Clave persistida (usuario_modulo.modulo, VARCHAR(40)) de la acción especializada de Vehículos para editar los de otras empresas. */
export const PERMISO_FLOTA_VEHICULOS_OTRAS_EMPRESAS = "flota_vehiculos_otras_empresas";

export type PlataformaPermisible = (typeof PLATAFORMA_PERMISIBLES)[number];

export type AccionPermiso = "ver" | "crear" | "editar" | "eliminar";

export type PermisoModulo = {
  modulo: string;
  puedeVer: boolean;
  puedeCrear: boolean;
  puedeEditar: boolean;
  puedeEliminar: boolean;
};

export function permisoVacio(modulo: string): PermisoModulo {
  return {
    modulo,
    puedeVer: false,
    puedeCrear: false,
    puedeEditar: false,
    puedeEliminar: false,
  };
}

export function permisoFull(modulo: string): PermisoModulo {
  return {
    modulo,
    puedeVer: true,
    puedeCrear: true,
    puedeEditar: true,
    puedeEliminar: true,
  };
}

export function permisoSoloVer(modulo: string): PermisoModulo {
  return {
    modulo,
    puedeVer: true,
    puedeCrear: false,
    puedeEditar: false,
    puedeEliminar: false,
  };
}

/** Ver + crear (sin editar/eliminar). Ideal para kiosco de marcaje. */
export function permisoVerCrear(modulo: string): PermisoModulo {
  return {
    modulo,
    puedeVer: true,
    puedeCrear: true,
    puedeEditar: false,
    puedeEliminar: false,
  };
}

export function esRrhhSubmodulo(m: string): m is RrhhSubmodulo {
  return (RRHH_SUBMODULOS as readonly string[]).includes(m);
}

export function esFlotaSubmodulo(m: string): m is FlotaSubmodulo {
  return (FLOTA_SUBMODULOS as readonly string[]).includes(m);
}

export function esPlataformaPermisible(m: string): m is PlataformaPermisible {
  return (PLATAFORMA_PERMISIBLES as readonly string[]).includes(m);
}

/**
 * Módulo de plataforma "padre" del que depende un permiso — para filtrar
 * la matriz de Usuarios por los módulos que la empresa actual (slug de la
 * URL) tiene habilitados en `empresa.modulos` (modulos_json). Reutiliza el
 * mecanismo YA existente de módulos por empresa (src/lib/empresas.ts +
 * requireTenant* en tenant.ts) — no crea ninguna tabla ni flag nuevos.
 *
 * "viaticos"/"viaticos_autorizar"/"viaticos_pagar"/"viajes_cerrar"/
 * "programacion" no son un Modulo de navegación propio (no aparecen en
 * empresa.modulos) — viven dentro de "tms", así que su disponibilidad por
 * empresa depende de si esa empresa tiene "tms" habilitado. Los que SÍ
 * son un Modulo real (tms, clientes, facturacion, contabilidad, reciclaje,
 * tarimas, cms) dependen de sí mismos. RRHH/Flota submódulos devuelven
 * null (no aplica este filtro — se rigen por otro mecanismo).
 */
export function moduloEmpresaDelPermiso(m: string): Modulo | null {
  if (m === "canecas" || m.startsWith("canecas_")) return null;
  if (m === "cotizaciones" || m === "proveedor_portales" || m === "compras_proveedores" || m === "compras_requerimientos" || m === "compras_autorizar" || m === "cotizaciones_costeo" || m === "cotizaciones_ajustes") return "tms";
  // RRHH-REQUERIMIENTOS-PROVEEDORES-1: dependen de que la empresa tenga el módulo "rrhh" habilitado (no "tms").
  if (m === "rrhh_requerimientos" || m === "rrhh_requerimientos_autorizar" || m === "rrhh_proveedores") return "rrhh";
  if (m === "multas") return "tms";
  if (esPermisoEntrega(m)) return "tms";
  if (esPermisoLiquidacionViaje(m)) return "tms";
  if (esPermisoCxp(m)) return "contabilidad";
  if (esPermisoTes(m)) return "contabilidad";
  if (esPermisoCxc(m)) return "contabilidad";
  if (esPermisoContReporte(m) || esPermisoContCalendario(m) || esPermisoContPeriodos(m)) return "contabilidad";
  if (m === "flota_combustible") return "tms";
  if (m === PERMISO_FLOTA_VEHICULOS_OTRAS_EMPRESAS) return "flota";
  if (
    m === "viaticos" ||
    m === "viaticos_autorizar" ||
    m === "viaticos_pagar" ||
    m === "viaticos_liquidar" ||
    m === "viaticos_comprobantes" ||
    m === "viajes_cerrar" ||
    m === "programacion" ||
    // OPS-5.2a: "rutas" tampoco es un Modulo de navegación propio — igual
    // que "programacion", su disponibilidad por empresa depende de "tms".
    m === "rutas" ||
    // PERMISOS-GASTOS-FONDOS-UI-1: "gastos" tampoco es un Modulo de
    // navegación propio — mismo criterio que "rutas"/"programacion".
    m === "gastos" ||
    // FONDOS-AUTORIZAR-PERMISO-1: "gastos_autorizar" vive dentro de TMS,
    // igual que "gastos" — se filtra por la misma capacidad de empresa.
    m === "gastos_autorizar" ||
    m === "gastos_operativos_autorizar"
  ) {
    return "tms";
  }
  if (esPlataformaPermisible(m)) return m as Modulo;
  return null;
}

export function labelPermiso(modulo: string): string {
  if (modulo === "compras_proveedores") return "Compras: proveedores comerciales";
  if (modulo === "compras_requerimientos") return "Compras: requerimientos de compra";
  if (modulo === "compras_autorizar") return "Compras: autorizar y rechazar requerimientos";
  if (modulo === "cotizaciones_costeo") return "Cotizaciones: costeo interno (confidencial)";
  if (modulo === "cotizaciones_ajustes") return "Cotizaciones: ajustes de costeo";
  if (modulo === "rrhh_requerimientos") return "RRHH: requerimientos";
  if (modulo === "rrhh_requerimientos_autorizar") return "RRHH: autorizar y rechazar requerimientos";
  if (modulo === "rrhh_proveedores") return "RRHH: proveedores";
  if (modulo === "multas") return "Multas y sanciones";
  if (esRrhhSubmodulo(modulo)) return RRHH_SUBMODULO_LABEL[modulo];
  if (esFlotaSubmodulo(modulo)) return FLOTA_SUBMODULO_LABEL[modulo];
  if (modulo === "flota") return MODULO_LABEL.flota;
  // "viaticos"/"viaticos_autorizar"/"viaticos_pagar" no son un Modulo de
  // roles.ts (no tocan el gate de módulo por empresa/rol) — solo permisos
  // explícitos dentro de PLATAFORMA_PERMISIBLES.
  if (modulo === "viaticos") return "Viáticos (ver control general)";
  if (modulo === "viaticos_autorizar") return "Viáticos: autorizar y rechazar";
  if (modulo === "viaticos_pagar") return "Viáticos: registrar pago/entrega";
  if (modulo === "viaticos_liquidar") return "Viáticos: liquidar";
  if (modulo === "viaticos_comprobantes") return "Viáticos: descargar comprobantes de autorización";
  if (modulo === "viajes_cerrar") return "Viajes: cerrar administrativamente";
  if (modulo === "programacion") return "Programación";
  if (modulo === "rutas") return "Rutas";
  if (modulo === "gastos") return "Gastos operativos / Solicitudes de fondo";
  if (modulo === "gastos_autorizar") return "Solicitudes de fondo: autorizar y rechazar";
  if (modulo === "gastos_operativos_autorizar") return "Gastos operativos: autorizar y rechazar";
  if (modulo === "flota_combustible") return "Operaciones: Combustibles";
  if (esPermisoEntrega(modulo)) return LABEL_PERMISO_ENTREGA[modulo];
  if (esPermisoLiquidacionViaje(modulo)) return LABEL_PERMISO_LIQUIDACION_VIAJE[modulo];
  if (esPermisoCxp(modulo)) return LABEL_PERMISO_CXP[modulo];
  if (esPermisoTes(modulo)) return LABEL_PERMISO_TES[modulo];
  if (esPermisoCxc(modulo)) return LABEL_PERMISO_CXC[modulo];
  if (esPermisoContReporte(modulo)) return LABEL_PERMISO_CONT_REPORTE[modulo];
  if (modulo === "contabilidad_calendario_ver") return "Contabilidad: ver calendario";
  if (modulo === "contabilidad_calendario_crear") return "Contabilidad: crear calendario";
  if (esPlataformaPermisible(modulo)) {
    return MODULO_LABEL[modulo as Modulo] ?? modulo;
  }
  return modulo;
}

/** Etiqueta amigable del rol en formularios. */
export function labelRol(rol: string): string {
  if (rol === "Reclutamiento") return "Reclutamiento";
  if (rol === "CoordinadorPredios") return "Predios";
  if (rol === "CoordinadorCompras") return "Compras";
  if (rol === "Piloto") return "Piloto";
  if (rol === "Marcaje") return "Marcaje (kiosco)";
  if (rol === "GerenteOperaciones") return "Gerente de Operaciones";
  if (rol === "JefeOperaciones") return "Jefe de Operaciones";
  if (rol === "AuxiliarOperaciones") return "Auxiliar de Operaciones";
  if (rol === "Facturador") return "Facturador";
  if (rol === "Operaciones") return "Operaciones (legado)";
  return rol;
}

/** Catálogo total asignable (RRHH + Predios + plataforma). */
export function catalogoGlobalPermisos(): string[] {
  return [...RRHH_SUBMODULOS, ...FLOTA_SUBMODULOS, ...PLATAFORMA_PERMISIBLES];
}

/** Apartados colapsables en Usuarios y agrupación del menú. */
export type GrupoPermisosId =
  | "rrhh"
  | "operaciones"
  | "flota"
  | "contabilidad"
  | "otros";

export const GRUPOS_PERMISOS: {
  id: GrupoPermisosId;
  titulo: string;
  descripcion: string;
  modulos: string[];
}[] = [
  {
    id: "rrhh",
    titulo: "Permisos RRHH por módulos",
    descripcion: "Control de asistencias: personal, marcajes, vacaciones…",
    // "rrhh_requerimientos"/"rrhh_proveedores" van AQUÍ (visibles/asignables en el grupo RRHH de Usuarios) pero fuera
    // de RRHH_SUBMODULOS a propósito: ese arreglo se concede COMPLETO por defecto al rol RRHH — estos dos, no.
    modulos: [...RRHH_SUBMODULOS, "rrhh_requerimientos", "rrhh_requerimientos_autorizar", "rrhh_proveedores"],
  },
  {
    id: "operaciones",
    titulo: "Permisos Operaciones por módulos",
    descripcion:
      "Programación, TMS / logística, clientes, facturación de clientes, reciclaje, tarimas, viáticos (control, autorizar, pagar), gastos operativos / solicitudes de fondo y cierre administrativo de viajes.",
    modulos: [
      "compras_proveedores",
      "compras_requerimientos",
      "compras_autorizar",
      "cotizaciones_costeo",
      "cotizaciones_ajustes",
      "programacion",
      "multas",
      "rutas",
      "gastos",
      "gastos_autorizar",
      "gastos_operativos_autorizar",
      "tms",
      "clientes",
      "facturacion",
      "reciclaje",
      "tarimas",
      "viaticos",
      "viaticos_autorizar",
      "viaticos_pagar",
      "viaticos_liquidar",
      "viaticos_comprobantes",
      "viajes_cerrar",
      ...PERMISOS_LIQUIDACION_VIAJE,
      ...PERMISOS_ENTREGA,
    ],
  },
  {
    id: "flota",
    titulo: "Permisos Flota / Predios por módulos",
    descripcion: "Vehículos, taller, lecturas, reportes, viajes y revisión de combustible.",
    // "flota_combustible" se agrega aquí como literal (no dentro de
    // FLOTA_SUBMODULOS) a propósito: sigue siendo visible/asignable en
    // este grupo de Usuarios, pero sin heredar los "...FLOTA_SUBMODULOS"
    // que se reparten completos a Operaciones (legado), CoordinadorPredios
    // y Visualizador — ver el comentario en PLATAFORMA_PERMISIBLES.
    modulos: [...FLOTA_SUBMODULOS, "flota_combustible"],
  },
  {
    id: "contabilidad",
    titulo: "Permisos Contabilidad / Facturación",
    descripcion: "Cuentas, asientos, cartera y facturación de la empresa.",
    modulos: ["contabilidad", "facturacion", ...PERMISOS_CXC, ...PERMISOS_CXP, ...PERMISOS_TES, ...PERMISOS_CONT_REPORTES, ...PERMISOS_CONT_CALENDARIO, ...PERMISOS_CONT_PERIODOS],
  },
  {
    id: "otros",
    titulo: "Otros módulos",
    descripcion: "Sitio web (CMS) y extras.",
    modulos: ["cms"],
  },
];

/** Grupo principal a abrir según el rol al crear usuario. */
export function grupoPrincipalDelRol(rol: RolGlobal): GrupoPermisosId {
  switch (rol) {
    case "RRHH":
    case "Reclutamiento":
    case "Marcaje":
      return "rrhh";
    case "Contabilidad":
      return "contabilidad";
    case "Operaciones":
    case "GerenteOperaciones":
    case "JefeOperaciones":
    case "AuxiliarOperaciones":
    case "Facturador":
      return "operaciones";
    case "CoordinadorPredios":
    case "CoordinadorCompras":
    case "Piloto":
      return "flota";
    default:
      return "rrhh";
  }
}

/** Módulos propios del perfil (matriz principal al crear/editar usuario). */
export function modulosPropiosDelRol(rol: RolGlobal): string[] {
  switch (rol) {
    case "Admin":
      return catalogoGlobalPermisos();
    case "RRHH":
      return [...RRHH_SUBMODULOS];
    case "Reclutamiento":
      return ["entrevistas", "empleados"];
    case "Marcaje":
      return ["marcajes"];
    case "Contabilidad":
      return ["contabilidad", "facturacion", "clientes"];
    case "Operaciones":
      // TMS + Predios + clientes + facturación por cliente + otros ops.
      // "programacion" se agrega para que el rol legado siga viendo/
      // editando Programación sin regresión, ahora que ese permiso es
      // propio (antes viajaba implícito dentro de "tms"). OPS-5.2a:
      // mismo criterio para "rutas" (antes viajaba implícito dentro de
      // "tms" también).
      return [
        "tms",
        "programacion",
        "rutas",
        "clientes",
        "facturacion",
        ...FLOTA_SUBMODULOS,
        "reciclaje",
        "tarimas",
      ];
    // OPS-1 — jerarquía operativa real. "TMS seguimiento" sigue viviendo
    // bajo el permiso "tms" (requireTenantModulo(slug, "tms")) — separarlo
    // queda pendiente de reportar, no implementado aún.
    // "Programación" SÍ es ahora un permiso propio (ver requireTenant
    // Programacion en tenant.ts) — Gerente/Jefe/Auxiliar lo traen por
    // defecto, Facturador NO. GerenteOperaciones y JefeOperaciones traen
    // por defecto viaticos_autorizar y viajes_cerrar; NUNCA
    // viaticos_pagar (eso es de Facturador). AuxiliarOperaciones NO trae
    // ninguno de los tres permisos de viáticos/cierre — solo
    // tms+programacion+rutas+clientes (crear/editar Programación/Rutas),
    // tal como se confirmó. OPS-5.2a: "rutas" ahora es también un
    // permiso propio (ver requireTenantRutas en tenant.ts) — mismos tres
    // roles operativos lo traen por defecto, Facturador NO (mismo
    // criterio que "programacion").
    case "GerenteOperaciones":
    case "JefeOperaciones":
      // FLOTA-COMBUSTIBLE-1 (Fase 2): "los de operaciones son los que
      // autorizan" (confirmado por el usuario) — mismo criterio que
      // viaticos_autorizar arriba: estos dos roles sí lo traen por
      // defecto, AuxiliarOperaciones/Facturador NO.
      // FONDOS-AUTORIZAR-PERMISO-1: "gastos_autorizar" sigue exactamente el
      // mismo criterio — estos dos roles operativos lo traen por defecto
      // (ya autorizan viáticos), ningún otro rol lo trae.
      return ["tms", "programacion", "rutas", "clientes", "viaticos", "viaticos_autorizar", "viajes_cerrar", "multas", "flota_combustible", "gastos_autorizar", "gastos_operativos_autorizar"];
    case "AuxiliarOperaciones":
      return ["tms", "programacion", "rutas", "clientes", "multas"];
    case "Facturador":
      // Facturador NO recibe "tms" por defecto (no debe editar viajes en
      // general) — su alcance es viaticos_pagar/viaticos_liquidar (cada
      // uno con su propio guard, requireTenantViaticosPagar/Liquidar) y
      // facturación. "viaticos" (control general) se otorga SOLO lectura
      // — ver permisosDefaultPorRol, caso especial igual al de "multas"
      // para GerenteOperaciones/JefeOperaciones — Facturador nunca recibe
      // viaticos_autorizar ni viajes_cerrar. Ver "viajes cerrados listos
      // para facturación" queda cubierto por la alerta de la campana
      // (gateada por facturacion:ver), no por acceso a TMS.
      return ["viaticos", "viaticos_pagar", "viaticos_liquidar", "facturacion"];
    case "CoordinadorPredios":
      // Predios = flota. TMS/Reciclaje/Tarimas van en otras áreas si se otorgan.
      return [...FLOTA_SUBMODULOS];
    case "CoordinadorCompras":
      return ["flota_compras", "flota_servicios", "flota_vehiculos"];
    case "Piloto":
      return ["flota_piloto", "flota_lecturas"];
    case "Visualizador":
      return [
        ...RRHH_SUBMODULOS,
        ...FLOTA_SUBMODULOS,
        "tms",
        "clientes",
        "facturacion",
        "contabilidad",
        "reciclaje",
        "tarimas",
      ];
    default:
      return [];
  }
}

/**
 * Módulos de otras áreas / plazas que se pueden otorgar además del perfil.
 * Ej.: Operaciones → Planillas; Contabilidad → Vehículos / Predios…
 */
export function modulosOtrasAreasDelRol(rol: RolGlobal): string[] {
  // Piloto es una cuenta operativa no vinculada a RRHH; no se le ofrecen
  // permisos cruzados. Los colaboradores usan /portal con identidad propia.
  if (rol === "Admin" || rol === "Marcaje" || rol === "Piloto") return [];
  const propios = new Set(modulosPropiosDelRol(rol));
  return catalogoGlobalPermisos().filter((m) => !propios.has(m));
}

/** Catálogo completo editable para un rol (propios + cruzados). */
export function catalogoPermisosRol(rol: RolGlobal): string[] {
  // Asignable explícitamente, sin concederlo por rol ni por TMS.
  return [...new Set([...modulosPropiosDelRol(rol), ...modulosOtrasAreasDelRol(rol), "rrhh", "flota", "canecas", "compras_proveedores", "compras_requerimientos", "compras_autorizar", "cotizaciones_costeo", "cotizaciones_ajustes"])];
}

export function permisosDefaultPorRol(rol: RolGlobal): PermisoModulo[] {
  if (rol === "Admin") {
    return catalogoPermisosRol("Admin").map((m) => esPermisoContPeriodos(m)?permisoVacio(m):permisoFull(m));
  }

  const propios = modulosPropiosDelRol(rol);
  const cruzados = modulosOtrasAreasDelRol(rol);

  if (rol === "GerenteOperaciones" || rol === "JefeOperaciones" || rol === "AuxiliarOperaciones") {
    return [
      ...propios.map((m) => m === "multas"
        ? { ...permisoVerCrear(m), puedeEditar: rol !== "AuxiliarOperaciones" }
        : permisoFull(m)),
      ...cruzados.map((m) => permisoVacio(m)),
    ];
  }

  if (rol === "Visualizador") {
    return [
      ...propios.map((m) => permisoSoloVer(m)),
      ...cruzados.map((m) => permisoVacio(m)),
    ];
  }

  if (rol === "Reclutamiento") {
    return [
      permisoFull("entrevistas"),
      { ...permisoVerCrear("empleados") },
      ...cruzados.map((m) => permisoVacio(m)),
    ];
  }

  // VIATICOS-FIRMA: Facturador tiene su propio caso especial (igual que
  // GerenteOperaciones/JefeOperaciones lo tienen para "multas" arriba) —
  // "viaticos" (control general) queda SOLO LECTURA por defecto, nunca
  // editar (eso ya NO significa "liquidar" — liquidar es
  // viaticos_liquidar, propio y separado). viaticos_pagar/
  // viaticos_liquidar/facturacion sí quedan con permiso completo.
  if (rol === "Facturador") {
    return [
      ...propios.map((m) => (m === "viaticos" ? permisoSoloVer(m) : permisoFull(m))),
      ...cruzados.map((m) => permisoVacio(m)),
    ];
  }

  if (
    rol === "RRHH" ||
    rol === "Contabilidad" ||
    rol === "Operaciones"
  ) {
    return [
      ...propios.map((m) => permisoFull(m)),
      ...cruzados.map((m) => permisoVacio(m)),
    ];
  }

  if (rol === "CoordinadorPredios") {
    return [
      ...propios.map((m) => permisoFull(m)),
      ...cruzados.map((m) => permisoVacio(m)),
    ];
  }

  if (rol === "CoordinadorCompras") {
    return [
      ...propios.map((m) => permisoFull(m)),
      ...cruzados.map((m) => permisoVacio(m)),
    ];
  }

  if (rol === "Piloto") {
    return [
      ...propios.map((m) =>
        m === "flota_piloto" ? permisoFull(m) : permisoSoloVer(m),
      ),
      ...cruzados.map((m) => permisoVacio(m)),
    ];
  }

  if (rol === "Marcaje") {
    return propios.map((m) => permisoVerCrear(m));
  }

  return catalogoPermisosRol(rol).map((m) => permisoVacio(m));
}

export function mergePermisosConCatalogo(
  rol: RolGlobal,
  base: PermisoModulo[],
): PermisoModulo[] {
  const map = new Map(base.map((p) => [p.modulo, p]));
  // Compat: si solo venía el paraguas "flota", expandir a submódulos.
  const legacyFlota = map.get("flota");
  if (legacyFlota) {
    for (const sub of FLOTA_SUBMODULOS) {
      if (!map.has(sub)) {
        map.set(sub, { ...legacyFlota, modulo: sub });
      }
    }
  }
  const catalogo = catalogoPermisosRol(rol);
  return [
    ...catalogo.map((m) => map.get(m) ?? permisoVacio(m)),
    ...[...map.values()].filter((p) => !catalogo.includes(p.modulo)),
  ];
}

export function tienePermiso(
  permisos: PermisoModulo[],
  modulo: string,
  accion: AccionPermiso,
): boolean {
  const p = permisos.find((x) => x.modulo === modulo);
  if (p && permisos.some(x => x.modulo === "permisos_acciones_v2" && x.puedeVer)) {
    // Una matriz V2 tiene denegaciones explícitas; no inferir lectura ni
    // volver a conceder un submódulo negado desde el paraguas Flota.
    return p[accion === "ver" ? "puedeVer" : accion === "crear" ? "puedeCrear" : accion === "editar" ? "puedeEditar" : "puedeEliminar"];
  }
  if (p) {
    switch (accion) {
      case "ver":
        if (p.puedeVer || p.puedeCrear || p.puedeEditar || p.puedeEliminar) {
          return true;
        }
        break;
      case "crear":
        if (p.puedeCrear) return true;
        break;
      case "editar":
        if (p.puedeEditar) return true;
        break;
      case "eliminar":
        if (p.puedeEliminar) return true;
        break;
    }
  }
  // Paraguas legacy "flota" → cualquier submódulo Predios
  if (esFlotaSubmodulo(modulo)) {
    return tienePermisoDirecto(permisos, "flota", accion);
  }
  return false;
}

function tienePermisoDirecto(
  permisos: PermisoModulo[],
  modulo: string,
  accion: AccionPermiso,
): boolean {
  const p = permisos.find((x) => x.modulo === modulo);
  if (!p) return false;
  switch (accion) {
    case "ver":
      return p.puedeVer || p.puedeCrear || p.puedeEditar || p.puedeEliminar;
    case "crear":
      return p.puedeCrear;
    case "editar":
      return p.puedeEditar;
    case "eliminar":
      return p.puedeEliminar;
    default:
      return false;
  }
}

/** Plataforma + rrhh/flota derivados de la matriz (para menú / acceso). */
export function modulosPlataformaDesdePermisos(
  permisos: PermisoModulo[],
): Modulo[] {
  const out = new Set<Modulo>();
  for (const p of permisos) {
    if (!tienePermiso(permisos, p.modulo, "ver") && p.modulo !== "flota") {
      continue;
    }
    if (p.modulo === "flota" && tienePermisoDirecto(permisos, "flota", "ver")) {
      out.add("flota");
      continue;
    }
    if (!tienePermiso(permisos, p.modulo, "ver")) continue;
    // "viaticos"/"viaticos_autorizar"/"viaticos_pagar"/"viaticos_liquidar"/
    // "viajes_cerrar"/"programacion"/"rutas" son permisos de acción dentro
    // de TMS, no módulos de navegación propios (no hay un Modulo
    // "viaticos*"/"viajes_cerrar"/"programacion"/"rutas" en roles.ts) — se
    // excluyen aquí para no romper el tipo Modulo[] de esta función;
    // siguen siendo PlataformaPermisible válidos para el resto del
    // sistema (catálogo, editor de permisos, tienePermiso()).
    if (
      esPlataformaPermisible(p.modulo) &&
        p.modulo !== "canecas" &&
        p.modulo !== "canecas_catalogo" &&
        p.modulo !== "canecas_compras" &&
        p.modulo !== "canecas_recepciones" &&
        p.modulo !== "canecas_confirmar" &&
        p.modulo !== "canecas_ventas" &&
      p.modulo !== "compras_proveedores" &&
      p.modulo !== "compras_requerimientos" &&
      p.modulo !== "compras_autorizar" &&
      p.modulo !== "cotizaciones_costeo" &&
      p.modulo !== "cotizaciones" &&
      p.modulo !== "proveedor_portales" &&
      p.modulo !== "cotizaciones_ajustes" &&
      p.modulo !== "rrhh_requerimientos" &&
      p.modulo !== "rrhh_requerimientos_autorizar" &&
      p.modulo !== "rrhh_proveedores" &&
      p.modulo !== "multas" &&
      p.modulo !== "viaticos" &&
      p.modulo !== "viaticos_autorizar" &&
      p.modulo !== "viaticos_pagar" &&
      p.modulo !== "viaticos_liquidar" &&
      p.modulo !== "viaticos_comprobantes" &&
      p.modulo !== "viajes_cerrar" &&
      p.modulo !== "programacion" &&
      p.modulo !== "rutas" &&
      p.modulo !== "gastos" &&
      p.modulo !== "gastos_autorizar" &&
      p.modulo !== "gastos_operativos_autorizar" &&
      p.modulo !== "flota_combustible" &&
      p.modulo !== PERMISO_FLOTA_VEHICULOS_OTRAS_EMPRESAS &&
      !esPermisoEntrega(p.modulo) &&
      !esPermisoLiquidacionViaje(p.modulo) &&
      !esPermisoCxp(p.modulo) &&
      !esPermisoTes(p.modulo) &&
      !esPermisoCxc(p.modulo) &&
      !esPermisoContReporte(p.modulo) &&
      !esPermisoContCalendario(p.modulo) && !esPermisoContPeriodos(p.modulo)
    ) {
      out.add(p.modulo);
    }
    if (esRrhhSubmodulo(p.modulo) || p.modulo === "rrhh_requerimientos" || p.modulo === "rrhh_requerimientos_autorizar" || p.modulo === "rrhh_proveedores") {
      out.add("rrhh");
    }
    if (esFlotaSubmodulo(p.modulo)) {
      out.add("flota");
    }
  }
  return [...out];
}

export const RRHH_NAV: {
  sub: RrhhSubmodulo;
  label: string;
  path: string;
}[] = [
  { sub: "empleados", label: "Empleados", path: "empleados" },
  { sub: "marcajes", label: "Registrar Marcaje", path: "marcajes" },
  { sub: "reportes", label: "Reportes", path: "reportes" },
  { sub: "vacaciones", label: "Vacaciones / En Ruta", path: "vacaciones" },
  { sub: "incidencias", label: "Incidencias", path: "incidencias" },
  { sub: "planillas", label: "Planillas", path: "planillas" },
  { sub: "descuentos", label: "Descuentos", path: "descuentos" },
  { sub: "prestaciones", label: "Prestaciones", path: "prestaciones" },
  { sub: "horas_extra", label: "Horas Extra", path: "horas-extra" },
  { sub: "inventario", label: "Inventario", path: "inventario" },
  { sub: "centros_costo", label: "Centros de Costo", path: "centros-costo" },
  // ATRACCION-TALENTO-1: "Entrevistas" salió de este grupo (Gestión de
  // Talento Humano) y ahora vive en su propio grupo de navegación
  // "Atracción de Talento Humano" (ver app-shell.tsx) — el permiso
  // `entrevistas` (RrhhSubmodulo) NO cambió, sigue siendo el mismo, solo
  // cambió dónde se muestra el link.
  { sub: "recordatorios", label: "Recordatorios", path: "recordatorios" },
  { sub: "bitacora_legal", label: "Bitácora Legal", path: "bitacora-legal" },
  { sub: "configuracion", label: "Configuración", path: "configuracion" },
  {
    sub: "configuracion",
    label: "Ubicaciones de Marcaje",
    path: "ubicaciones-marcaje",
  },
];

/** Navegación Predios / control-flota. */
export const FLOTA_NAV: {
  // "flota_combustible" no es un FlotaSubmodulo (ver comentario en
  // PLATAFORMA_PERMISIBLES) — el tipo se ensancha solo aquí para poder
  // listarlo en esta navegación, sin agregarlo al arreglo FLOTA_SUBMODULOS
  // que se reparte completo a varios roles por defecto.
  sub: FlotaSubmodulo | "flota_combustible";
  label: string;
  path: string;
}[] = [
  { sub: "flota_vehiculos", label: "Vehículos", path: "vehiculos" },
  { sub: "flota_servicios", label: "En taller", path: "taller" },
  { sub: "flota_servicios", label: "Registrar servicio", path: "servicios" },
  { sub: "flota_servicios", label: "Historial servicios", path: "historial-servicios" },
  { sub: "flota_compras", label: "Compras", path: "compras" },
  { sub: "flota_inventario", label: "Inventario equipo", path: "inventario-equipo" },
  { sub: "flota_lecturas", label: "Lecturas", path: "lecturas" },
  { sub: "flota_reportes", label: "Reportes flota", path: "reportes" },
  { sub: "flota_piloto", label: "Registrar viaje", path: "piloto" },
];
