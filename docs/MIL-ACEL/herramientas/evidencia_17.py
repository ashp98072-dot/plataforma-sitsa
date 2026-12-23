"""MIL-CONSOL-17 P0-D: registro EXPLÍCITO de evidencia por requisito (archivo, sección/aserciones, CI). Lo importan generar_matriz.py y ruta_critica_17.py.
Cada entrada se verificó contra el texto de los scripts (frases entre comillas = aserciones reales). No reclasifica la matriz histórica."""
SHA_FUNCIONAL = "ef7e5d1f"
F8 = "scripts/ci/rep-sem/capturas-f8.mjs"; F8J = "job rep-sem-integrado-navegador (recorrido integrado REP-SEM+MILENIUM, una sola base MariaDB 11.8.9)"
TES = "scripts/ci/integracion/tesoreria-navegador.mjs"; TESJ = "job tesoreria-navegador (paso Tesorería)"
CIE = "scripts/ci/integracion/contabilidad-cierre-navegador.mjs"; CIEJ = "job tesoreria-navegador (paso estados, cierre y saldos)"
LAB = "scripts/ci/integracion/contabilidad-laboratorio-navegador.mjs"; LABJ = "job tesoreria-navegador (paso centros de costo, multimoneda, reportes fiscales)"
NOT = "scripts/ci/integracion/migracion-notas-navegador.mjs"; NOTJ = "job tesoreria-navegador (paso migración neutral y notas)"
EMP = "src/lib/contabilidad/cxp/recorridos-empresariales-navegador.db.test.ts"; EMPJ = "job tesoreria-navegador (paso recorrido empresarial A, dos empresas)"
# ID → (archivo, job de CI, aserciones concretas)
E = {
 "D01": (F8, F8J, "I4–I6b: factura generada desde el reporte APROBADO por la pantalla, 4 reintentos simultáneos → la MISMA factura, un vínculo vigente por línea, el borrador no genera partidas; I2/I3: usuario sin B1 y otra empresa rechazados (403) sin efectos"),
 "D02": (F8, F8J, "I0–I6, I24–I27: viaje ejecutado→reporte aprobado→factura; anulación fiscal SIMULADA desde la pantalla; vínculos históricos conservados"),
 "D05": (F8, F8J, "I8–I12: condición a crédito 30 días, emisión desde la pantalla con partida (Clientes +total) y vencimiento acreditado 2027-01-13, cobro con idempotencia"),
 "D17": (F8, F8J, "I11/I11b/I26/I30: la emisión contabiliza (Clientes +total, evento ligado a la factura), la anulación revierte con contra-asientos y todas las partidas cuadran"),
 "E03": (F8, F8J, "I8b–I8d/I10: sin política de crédito aprobada la emisión se rechaza sin efectos; la solicita una persona y la aprueba otra (el solicitante recibe 403); vencimiento acreditado"),
 "E05": (F8, F8J, "I12–I15: cobro real, repetir con la misma clave no duplica, sobreaplicación rechazada, sin permiso y entidad ajena rechazados"),
 "E10": (F8, F8J, "I20–I23: anular con cobro/conciliación vigentes se rechaza; desconciliación; reversión del cobro restituye cartera y banco y conserva el cobro anulado"),
 "E14": (F8, F8J, "I16–I19/I22: extracto importado, conciliación automática del ingreso, Mayor de Clientes y Bancos muestran el movimiento, desconciliación no altera el Mayor, otra empresa no ve el Mayor"),
 "Q01": (F8, F8J, "Mismo recorrido de D02 (ingresos por viajes desde el reporte semanal aprobado)"),
 "G03": (TES, TESJ, "«libro de bancos: una línea por movimiento acreditado de la cuenta»; «sin TIPOTR configurado los movimientos salen SIN CLASIFICAR»; denegación sin permiso y entidad ajena"),
 "G05": (TES, TESJ, "«transferencia emitida con referencia»; «segregación: el mismo usuario no autoriza lo que preparó (403)»"),
 "G10": (TES, TESJ, "conciliación automática/manual/deshacer del desembolso y del ingreso, historial conservado, eventos de auditoría, sin permiso → 403, entidad ajena sin datos"),
 "H01": (TES, TESJ, "«rango traslapado rechazado y visible»; «chequera suspendida responde 409»; «chequera suspendida no numera»"),
 "H02": (TES, TESJ, "«numeración consecutiva 100,101»; «número anulado no se reutiliza»; «control de correlativos cuadra tras consumir y anular números»"),
 "H03": (TES, TESJ, "«el preparador sin permiso de autorizar recibe 403»; «autorizado por otra persona con voucher EGR-000001»"),
 "H04": (TES, TESJ, "«cheque emitido con el número 200 y vencimiento por política»; «impresión devuelve un PDF con huella»; reimpresión con motivo obligatorio"),
 "H08": (TES, TESJ, "«anular el cheque anula su número y su desembolso»; «el número 200 anulado no se reutiliza»"),
 "H10": (TES, TESJ, "«la conciliación automática liquida el desembolso y la línea (monto + referencia)»; deshacer y conciliación manual"),
 "I01": (TES, TESJ, "voucher EGR-000001 en la autorización; «reimpresión de egreso registrada con su voucher original»"),
 "I02": (TES, TESJ, "«comprobante de ingreso en PDF»; «reimpresión de ingreso: queda el registro y NO se crea ningún movimiento»"),
 "N07": (TES, TESJ, "libro de bancos por movimiento, «cheques anulados: el CSV lista todos los números anulados», «reporte de pendientes visible con totales»"),
 "N01": (CIE, CIEJ, "«balance general: activo = pasivo + patrimonio»; guardar dos veces el mismo estado no lo duplica; sin permiso 403; sin B1 no se guarda"),
 "N03": (CIE, CIEJ, "«flujo de efectivo concilia con el efectivo final (8,000.00)»; «cambios en el patrimonio: 12,500.00»"),
 "N04": (CIE + ";" + LAB, CIEJ + "; " + LABJ, "«comparación entre períodos: 10,000.00 → 7,500.00»; en el script de laboratorio «reporte monetario con totales exactos»"),
 "B13": (CIE, CIEJ, "«precierre bloquea: falta la cuenta de resultado»; «cierre anual ejecutado: 1 cierre, 1 asiento de cierre y ventas en cero»; reapertura con contra-asiento y nuevo cierre; guarda de ejercicio cerrado"),
 "B17": (CIE, CIEJ, "«saldos de apertura cuadran» tras el cierre anual; el balance previo no cambia"),
 "N02": (CIE + ";" + LAB, CIEJ + "; " + LABJ, "«estado de resultados: utilidad 7,500.00» y «reporte por centro concilia con el Estado de Resultados»"),
 "A04": (LAB, LABJ, "«cada cambio de tasa crea una versión nueva (inmutables)»; «conversión exacta y trazable»; «sin tasa para la fecha (política EXACTA) no se inventa ni se interpola»"),
 "A06": (LAB, LABJ, "jerarquía, distribución 100 % con líneas exactas, asignación 600/400, reporte por centro, rechazos 403 y entidad ajena inalcanzable"),
 "N06": (LAB, LABJ, "«reporte por centro concilia con el Estado de Resultados»; «exportación CSV con cabecera de laboratorio y centros»"),
 "O01": (LAB, LABJ, "«libro de ventas de la entidad: 3 documentos y totales exactos; la otra empresa no aparece»; CSV con aviso de formato interno"),
 "O02": (LAB, LABJ, "«libro de compras de la entidad con su total»; sin B1 → 403"),
 "D08": (NOT, NOTJ, "notas: monto que excede la factura rechazado, certificada con efecto PENDIENTE para cartera, respuesta perdida INCIERTA, reconciliación, rechazo terminal, anulación y bandeja"),
 "C12": (EMP, EMPJ, "recepción contabilizada por HTTP (Dr Gasto / Cr Recepciones por facturar), repetida no duplica, obligación CxP sin reconocer el gasto dos veces, dos empresas"),
 "F10": (EMP, EMPJ, "desembolso en borrador→solicitud→autorización por OTRA persona→emisión; pago CxP sin emisión previa rechazado; aplicar más que el saldo rechazado"),
 "F11": (EMP, EMPJ, "asiento de la obligación y del pago (CxP 1000.00), conciliación y Mayor; segregación y rechazos sin efectos"),
 "A11": ("src/lib/contabilidad/parametros-inventario.ts;src/lib/contabilidad/parametros-http.ts;src/components/contabilidad/parametros-pantalla.tsx", "vitest (suite-completa): parametros-inventario.test.ts", "inventario generado desde la configuración real por entidad (11 parámetros: libro, ejercicios, roles, reglas, numeraciones, política de Tesorería, condiciones y crédito, emisor FEL sin credenciales, B1); consultas acotadas por empresa/entidad y sin columnas secretas; NO_INSTALADO sin fallar"),
 "R04": ("src/lib/contabilidad/acceso-log.ts;sql/lab-2026-12-acceso-log-migrate.sql", "job tesoreria-mariadb: acceso-log.db.test.ts", "bitácora insert-only (UPDATE/DELETE rechazados por disparador), aislada por empresa/entidad, sin datos sensibles, que no rompe la lectura; consulta solo para Administradores"),
}
CON = "scripts/ci/integracion/consolidado-navegador.mjs"
E["E06"] = (CON, "jobs navegador-consolidado (facturacion/contab)", "«anticipo: registro REAL de 75.00 (HTTP 201) y asiento de anticipos», «anticipo: aplicación REAL de 100.00 a la factura pendiente (HTTP 201)», «anticipos: concilian con el Mayor de Anticipos tras las escrituras HTTP (diferencia 0.00)», CSV y aislamiento de otra empresa")
E["B08"] = (CON, "jobs navegador-consolidado (cxp/contab/facturacion)", "«proveedores vs Mayor: diferencia = auxiliar − Mayor y residuo = diferencia − explicaciones (nada oculto)», «bancos vs Mayor: diferencia = libro − Mayor…», «cartera vs Mayor: la diferencia por notas sin asiento se muestra y no hay residuo no explicado»; CSV y aislamiento por empresa")
CERRADOS_PF = [i for i in E if i not in ("A11", "R04")]
