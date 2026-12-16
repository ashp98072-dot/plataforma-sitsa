# MIL-ACEL-15-05 — Relación de los 111 requisitos P0

Generada con `herramientas/relacion_p0.py` desde la matriz vigente, sin cambiar criterios. Reglas, en este orden: clase 1 → terminado e integrado; clase 10 → candidato a postergación; clase 8, o clase 5–7 con responsable Contabilidad → depende de Contabilidad; clase 7, o responsable TI/Hostinger/Administración → depende de terceros; clase 5–6 → pendiente de desarrollo; clases 2–4 → parcial. La postergación solo la decide la empresa.

| Categoría | P0 |
|---|---|
| Terminado e integrado | 17 |
| Parcial (implementado sin integrar, bloqueado o incompleto) | 69 |
| Pendiente de desarrollo | 10 |
| Depende de Contabilidad | 8 |
| Depende de terceros | 5 |
| Candidato a postergación (sujeto a aprobación empresarial) | 2 |
| **Total** | **111** |


## Terminado e integrado

| ID | Funcionalidad | Clase | Resp. | Pendiente |
|---|---|---|---|---|
| A01 | Empresas y entidades fiscales | 1 | Contabilidad | Confirmar lista final de empresas/entidades a migrar |
| A05 | Usuarios, roles y permisos granulares | 1 | Claude | Mantener; añadir permisos tes_* y de cierre al catálogo cuando se aprueben |
| B03 | Partidas manuales con cuadre | 1 | Claude | Mantener; añadir numeración y centro de costo si se decide |
| B06 | Libro Diario | 1 | Claude | Homologar formato con Contabilidad |
| B07 | Libro Mayor | 1 | Claude | Homologar formato con Contabilidad |
| B09 | Balance de comprobación | 1 | Claude | Homologar formato con Contabilidad |
| B10 | Calendario y períodos contables | 1 | Contabilidad | Cargar calendario 2027 y verificar permisos |
| B18 | Contabilidad por empresa y entidad (libros) | 1 | Codex | B1 con orden de bloqueos global (entidad → usuarios → …) verificado: 0/96 conflictos del mismo usuario frente a 72/96 antes; contrato de composición con CxC/CxP |
| C04 | Gastos y servicios sin recepción (factura manual CxP) | 1 | Claude | Mantener |
| C09 | Retención ISR a proveedores | 1 | Claude | Constancias de retención (ver O05) |
| C13 | Control de documentos duplicados de proveedor | 1 | Claude | Mantener |
| C14 | Anulación y autorización de facturas de proveedor | 1 | Claude | Definir autorizador |
| D21 | Prevención de facturación duplicada | 1 | Claude | Mantener; F7 añade UNIQUE de línea de reporte vigente y revalidación bajo bloqueo (prueba concurrente 5 llamadas → 1 factura) |
| F01 | Saldos y estado de cuenta por proveedor | 1 | Claude | Homologar formato |
| F02 | Antigüedad de saldos y vencimientos | 1 | Claude | Homologar tramos |
| F03 | Pagos parciales y totales | 1 | Claude | Vincular a instrumento bancario (MIL-TES-01) |
| F04 | Reversión de pagos | 1 | Codex | Debe respetar cheques emitidos (contrato con Tesorería) |

## Parcial (implementado sin integrar, bloqueado o incompleto)

| ID | Funcionalidad | Clase | Resp. | Pendiente |
|---|---|---|---|---|
| A08 | Numeraciones y correlativos contables (pólizas, vouchers, documentos) | 3 | Contabilidad | Numeraciones configurables en LABORATORIO por empresa+entidad: serie con prefijo, relleno y siguiente número; reserva transaccional e idempotente por referencia |
| A09 | Configuración contable: cuentas por rol | 2 | Contabilidad | Roles hoy: 7 de ventas/anticipos/tránsito; falta VENTAS_BIENES y los roles de compras, pagos, bancos, planilla |
| A10 | Configuración fiscal por entidad (IVA, retenciones, ISR proveedor) | 2 | Contabilidad | ISR proveedor M3B1_V1 confirmado; falta IVA/redondeo de ventas y retención de IVA como configuración explícita |
| A12 | Catálogo maestro de clientes | 2 | Codex | Homologar clientes de Milenium; Codex aún debe decidir si clientes/empresa requieren autorización fiscal por entidad |
| A13 | Catálogo maestro de proveedores | 2 | Contabilidad | Homologar código, NIT, cuentas y duplicados con Contabilidad |
| A15 | Flujos de autorización contable | 2 | Claude | Permisos tes_* (sin concesión por rol) y requireTenantTes implementados con pruebas; faltan flujos de autorización de pagos, cheques y partidas |
| B01 | Catálogo de cuentas | 2 | Contabilidad | Importar las 658 cuentas por entidad; hoy hay 18 homologadas (10 KT, 8 Mónaco) según el documento de homologación / MIL-ACEL-20: Pantalla de catálogo por grupos |
| B02 | Estructura jerárquica de cuentas (padre/hijo, imputabilidad) | 3 | Claude | Jerarquía de cuentas (padre/hijo, imputable) importada y guardada en tabla de LABORATORIO; una cuenta agrupadora (imputable=N o con hijas) NO admite movimientos |
| B04 | Partidas automáticas (ventas, cobros, pagos, compras, bancos, planilla) | 3 | Codex | Motor con adaptadores de operaciones (fondos, viáticos, canecas, compras recibidas, depreciación y bajas) probados: idempotencia, un asiento por hecho, reversos |
| B11 | Apertura y cierre de períodos | 2 | Claude | Recorrido real de cierre/reapertura con operarPeriodo (SHA ef10aade): diagnóstico, cierre con evidencia, bloqueo efectivo sin documentos parciales, reapertura a |
| B13 | Cierre anual y regularización de resultados | 3 | Contabilidad | Cierre anual de laboratorio: asiento de cierre, traslado a RESULTADO_EJERCICIO, reapertura con contra-asiento; reglas definitivas sin aprobar |
| B15 | Reversiones y anulaciones de partidas | 3 | Claude | Contra-asiento vinculado, exacto, uno por evento, sin tocar el original (laboratorio, 11.8.9 en CI) y usado por anulación de cheque/desembolso y deshacer concil |
| B16 | Saldos iniciales | 3 | Claude | Saldos contables iniciales como partida en BORRADOR (MIG-SI-<fecha>) con cuadre verificado, rechazo de cuentas no imputables y períodos cerrados, reversión mien |
| B17 | Traslado de saldos entre ejercicios | 3 | Claude | Apertura del ejercicio como saldos derivados verificables (el libro es acumulativo); decisión pendiente de Contabilidad |
| B20 | Trazabilidad de documento de origen | 3 | Codex | Cada evento guarda origen tipado (tipo+id), regla/versión y snapshot con huella; la revisión de origen de asientos existente se mantiene. Falta enlazar los escr |
| B21 | Importación masiva de partidas y cuentas desde Excel | 2 | Claude | Migración neutral con recorrido de navegador en CI (Playwright, MariaDB 11.8.9): plantilla, carga con filas inválidas y repetidas, vista previa sin escritura, i |
| C12 | Integración contable de compras | 3 | Codex | Escritor real CXP_OBLIGACION (directa o por recepción, con variante de retención SINTÉTICA) más pago por desembolso de Tesorería sin duplicar asientos; diferenc |
| D01 | Facturación manual con líneas (borrador) | 2 | Claude | MIL-ACEL-06: asumida por Claude; las 70 pruebas históricas se separaron en migración (16) y comportamiento vigente (83, MariaDB real); MIL-ACEL-07: la emisión r |
| D02 | Facturación de viajes (viaje cerrado → factura) | 4 | Claude | MIL-ACEL-06: protocolo fiscal transaccional de Codex adoptado y probado (fiscal-cierre 7, vigente 83); falta recorrido de navegador y regla de anulación de fact |
| D03 | Facturación consolidada (varios viajes por factura) | 2 | Claude | Cubierta por integracion-vigente.db.test.ts (varios viajes por factura); pendiente de aprobación de negocio |
| D05 | Facturas al contado y crédito | 2 | Codex | Contado exige confirmación bancaria; falta recorrido con póliza |
| D06 | Dominio FEL (estados, intentos, huella, redacción de secretos, credenciales cifradas) | 2 | Claude | Modelo y máquina de estados sin red; falta proveedor real |
| D08 | Notas de crédito, abono y débito electrónicas (NCRE, NABN) | 3 | Claude | Notas NC/ND neutrales de Facturación completas en laboratorio: API (12 rutas), pantalla (notas, nueva nota, efectos para cartera), certificador SIMULADO solo en |
| D10 | Anulación de factura | 2 | Claude | Anula en base interna; sin anulación fiscal FEL |
| D13 | IVA y tratamiento de impuestos en facturas | 2 | Contabilidad | Falta configuración explícita ratificada (IVA y redondeo) |
| D16 | Integración factura ↔ CxC | 2 | Codex | Cartera deriva de facturas; verificar rutas indirectas B1 |
| D17 | Integración contable de ventas (póliza automática) | 3 | Codex | Propuesta de partida lista; no se registra. Contrato publicado para Codex (MIL-ACEL-04-02); la integración de escritores espera la acreditación conjunta |
| D18 | Integración con Programación (atribución fiscal del viaje) | 2 | Codex | Helper transaccional y escritores pendientes |
| D22 | Consulta, PDF y exportación de documentos fiscales | 2 | Claude | Existe PDF de demostración; falta PDF oficial del DTE |
| D25 | Conservación de XML/PDF certificados (almacén con hash y consulta) | 3 | Claude | FEL-3a en laboratorio: tabla fel_artefactos (solo inserción por trigger, sha256, idempotente, verificación de integridad al leer) con proveedor MOCK. Falta INFI |
| E01 | Cartera y saldos por cliente | 2 | Codex | Verificar rutas indirectas y carga con volumen |
| E02 | Antigüedad de saldos | 2 | Codex | Homologar tramos con Contabilidad |
| E05 | Cobros parciales, totales y multifactura | 2 | Codex | Pendiente la protección fiscal completa de rutas |
| E09 | Estados de cuenta de clientes | 2 | Codex | Detalle por cliente existe; formato oficial pendiente |
| E10 | Reversión/anulación de cobros | 2 | Codex | Existe; falta contra-asiento |
| E14 | Integración bancaria y contable del cobro | 3 | Codex | Tesorería admite en laboratorio los ingresos CXC_COBRO y CXC_ANTICIPO_CLIENTE (Dr Bancos / Cr Clientes o Anticipos, idempotentes, conciliables y reversibles) so |
| F10 | Integración de CxP con Tesorería | 3 | Claude | CxP con Tesorería en laboratorio: pago de obligaciones con desembolso de Tesorería (un solo asiento, reverso en cascada), devolución de anticipo con ingreso de  |
| G01 | Catálogo de bancos y cuentas bancarias | 2 | Claude | T1 implementó el backend de alta/edición/desactivación con historial (lab, 9 pruebas DB). Falta pantalla, preflight y migración real (autorización) |
| G02 | Saldos iniciales bancarios | 3 | Contabilidad | Saldos bancarios iniciales PREPARADOS (no se asientan ni se concilian) con validación de cuenta bancaria, moneda y fecha (SHA 091dcbcc). Falta la promoción por  |
| G03 | Movimientos bancarios (libro de bancos) | 3 | Claude | Libro de bancos NEUTRAL sobre movimientos acreditados (egresos EMITIDO/LIQUIDADO e ingresos REGISTRADO), con acumulado exacto, estado de banco, excluidos contad |
| G09 | Confirmaciones bancarias de cobro | 2 | Codex | Falta integración contable y protección fiscal completa |
| G10 | Conciliación bancaria persistente | 3 | Claude | Conciliación bancaria persistente en laboratorio con extracto SINTÉTICO: débitos contra desembolsos (T4) y créditos contra ingresos de Tesorería (T6), automátic |
| G12 | Partidas en tránsito | 3 | Claude | Resumen de conciliación con depósitos y desembolsos en tránsito, y conciliación del auxiliar de tránsito contra el Mayor de TRANSITO_BANCARIO (separa los emitid |
| H01 | Administración de chequeras y rangos | 3 | Claude | Implementada en laboratorio (rangos sin traslape, estados, versión). Falta UI, migración real y vínculo con desembolsos (T2/T3) |
| H02 | Correlativos sin duplicados y disponibilidad | 3 | Claude | Implementada en laboratorio: UNIQUE por cuenta+serie+número, 60 emisiones concurrentes sin duplicados, nunca se reutiliza. Política AL_EMITIR provisional; falta |
| H03 | Preparación y autorización de cheques | 3 | Claude | Implementada en laboratorio (T2) con segregación y segunda firma por umbral (política provisional) y voucher; la autorización NO genera asiento (decisión explíc |
| H04 | Emisión e impresión de cheques | 3 | Claude | Emisión en laboratorio: con política de contabilización la emisión del cheque genera su asiento en la misma transacción (regla inexistente o período cerrado des |
| H05 | Reimpresión controlada | 2 | Claude | Reimpresión controlada de comprobantes con pantalla y recorrido de navegador en CI (Playwright 61 pruebas, SHA 11bfd40a): libro, TIPOTR, exportaciones, anulados |
| H06 | Entrega y cobro de cheques | 3 | Claude | Entrega (con quien recibe) y cobro (COBRADO por conciliación) en laboratorio. Falta regla de cheque posfechado/caducado definitiva |
| H07 | Cheques pendientes de entrega y cobro | 3 | Claude | Reporte de cheques pendientes de entrega y de cobro (corte, antigüedad, vencidos solo si el cheque tiene vencimiento, totales, CSV, pantalla) en laboratorio. Fa |
| H08 | Anulación con motivo e historial | 2 | Claude | Anulación/inutilización de números con motivo e historial (lab). Falta anulación del cheque completo (T3) |
| H09 | Historial y auditoría de cheques | 2 | Claude | Historial de cheques con reporte de cheques anulados y números inutilizados (motivo, usuario, fecha, documento) en CSV/Excel (SHA 76e66a30) |
| H10 | Conciliación de cheques | 3 | Claude | Conciliación persistente (T4) con extractos en formato SINTÉTICO: importación idempotente y cuadrada, cruce automático por monto+referencia, manual, deshacer co |
| I01 | Voucher/comprobante de egreso | 3 | Claude | Comprobante de egreso con PDF SINTÉTICO, trazabilidad al motor y reimpresión controlada con sello (API). Falta formato aprobado y pantalla de reimpresión |
| I02 | Voucher/recibo de ingreso | 3 | Claude | Comprobante de ingreso de laboratorio con PDF SINTÉTICO y reimpresión controlada (motivo, secuencia, usuario, huella del original; registro inmutable; sin movim |
| N01 | Balance general | 3 | Contabilidad | Balance general persistente y consultable (clasificación configurable, comparación, Excel, impresión); falta clasificación aprobada y homologación con Milenium |
| N02 | Estado de resultados (incl. por centro de costo) | 3 | Contabilidad | ER por centro de costo conciliado contra el ER general sobre líneas de gasto reales y exportable a Excel (SHA f45fc1a2). Falta aprobación de Contabilidad del fo |
| N07 | Reportes bancarios (libro de bancos, listado de cheques) | 3 | Claude | Libro de bancos neutral, cheques pendientes, control de correlativos y cheques anulados/números inutilizados con CSV y Excel (SHA 76e66a30). Falta la semántica  |
| O01 | Libro de ventas (con resoluciones autorizadas) | 3 | Claude | Libro de ventas por entidad con pantalla, CSV e impresión (B1); formato interno, NO ASISTE LIBROS ni homologado |
| O02 | Libro de compras | 3 | Claude | Libro de compras por entidad con pantalla, CSV e impresión (B1); formato interno, NO ASISTE LIBROS ni homologado |
| O09 | Autorización fiscal por entidad (B1) en rutas financieras | 4 | Codex | WIP: A+B1 no aprobado; algunas rutas cerradas con 503 |
| Q01 | TMS: ingresos por viajes | 4 | Codex | Ver D02 |
| R01 | Seguridad de sesiones y autenticación | 2 | Claude | PR de límite de intentos de login abierto (#708) |
| R02 | Aislamiento entre empresas y entidades | 2 | Codex | Codex contuvo endpoints financieros sin auditar en laboratorio |
| R07 | Idempotencia, duplicados y concurrencia | 2 | Codex | Helper fiscal TX-01 en WIP; escritores pendientes |
| S02 | Migración de catálogo de cuentas, clientes, proveedores y centros | 3 | Claude | Catálogo de cuentas (con jerarquía e imputables/agrupadoras en tabla de laboratorio) y centros de costo se importan de verdad; clientes y proveedores quedan PRE |
| S04 | CxC y CxP pendientes, anticipos y notas | 2 | Claude | Documentos abiertos de CxP PREPARADOS (dependen de proveedores) (SHA 091dcbcc). CxC: solo contrato propuesto NEUTRO-CXC-ABIERTOS-1 para Codex (doc 17-01); no ex |
| S05 | Bancos, cheques pendientes y última conciliación | 3 | Claude | Saldos bancarios y cheques pendientes PREPARADOS con dependencia cruzada (no se revierte el banco con cheques dependientes) (SHA 091dcbcc). No se crean cheques  |
| S08 | Ensayos de migración, corte y reversión | 3 | Claude | Ensayo integral con dos entidades y segundo ensayo que prueba repetibilidad (misma huella de contenido, lotes nuevos), reversión en orden inverso hasta el estad |

## Pendiente de desarrollo

| ID | Funcionalidad | Clase | Resp. | Pendiente |
|---|---|---|---|---|
| D07 | Certificación FEL real con INFILE (factura cambiaria FCAM) | 5 | Claude | Solicitud técnica a INFILE redactada (MIL-ACEL-02-03); adaptador bloqueado hasta recibir documentación y sandbox. No se inventan endpoints |
| D11 | Recuperación ante fallas de certificación (respuesta perdida) | 5 | Claude | FEL-3b en laboratorio: reconciliarPendientes consulta (nunca reenvía) PENDIENTE/INCIERTO y certificados sin XML, aísla fallas y empresas; MOCK. Falta ejecución  |
| D12 | Numeraciones fiscales (series FEL) | 5 | Claude | Series y correlativos del certificador no modelados |
| E07 | Notas de crédito/débito en cartera | 6 | Codex | No existen sobre cartera |
| F11 | Integración contable de CxP (asiento de factura y de pago) | 6 | Codex | Ni facturas ni pagos generan asiento |
| G04 | Depósitos y traslados en tránsito | 6 | Claude | No existe el flujo recibo→tránsito→depósito |
| G05 | Transferencias y pagos bancarios (egresos) | 5 | Claude | Diseño MIL-TES-01 |
| H11 | Vinculación con obligaciones y partidas | 5 | Claude | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| S01 | Extracción de las tablas DBF a un formato neutral con inventario | 6 | Claude | Herramienta de extracción de solo lectura y diccionario de datos |
| S03 | Saldos contables y apertura 2027 | 6 | Claude | Balance de comprobación al cierre 2026 importado |

## Depende de Contabilidad

| ID | Funcionalidad | Clase | Resp. | Pendiente |
|---|---|---|---|---|
| A02 | Sucursales y establecimientos fiscales | 8 | Claude | Sin contrato fiscal de sucursales/establecimientos no se implementó nada (MIL-ACEL-17 D): depende de la decisión sobre el modelo de establecimientos y de la coo |
| A14 | Segregación de funciones transversal | 8 | Administración/Negocio | Hay controles parciales (F6, CxP); falta una política única ratificada por la administración |
| F06 | Solicitudes y autorización de pago, contraseñas de pago | 8 | Administración/Negocio | Decidir flujo y evidencia |
| H12 | Formatos de impresión por banco | 5 | Contabilidad | Necesita un cheque físico de muestra por banco |
| I04 | Numeración y anulación de vouchers | 8 | Contabilidad | Regla de numeración pendiente (D-04) |
| P06 | Módulo RRHH de planillas existente en NOVALVION (devengo, ISR/IGSS 2026, autorización) | 8 | Administración/Negocio | Definir su papel frente a SKAS para no duplicar el cálculo |
| R03 | Permisos por entidad fiscal individual (#555) | 8 | Administración/Negocio | Decisión transversal sin resolver |
| R11 | Operación diaria con usuarios reales (UAT y capacitación) | 6 | Contabilidad | No planificada |

## Depende de terceros

| ID | Funcionalidad | Clase | Resp. | Pendiente |
|---|---|---|---|---|
| O03 | Archivo ASISTE LIBROS de la SAT | 7 | Claude | No existe; formato oficial vigente por verificar |
| O08 | Conservación de XML y documentos certificados históricos | 7 | TI/Hostinger | Hay que preservar f61 y los XML |
| R10 | Compatibilidad con Hostinger y MariaDB 11.8.9 | 2 | TI/Hostinger | CI en 11.8.9; falta confirmar versión y privilegios (TRIGGER) del hosting |
| S07 | Documentos FEL históricos (XML de f61) y respaldos | 7 | TI/Hostinger | Preservar y hacerlos consultables |
| S09 | Plan de contingencia y operación en paralelo | 6 | Administración/Negocio | Definir periodo de paralelo y control de doble facturación |

## Candidato a postergación (sujeto a aprobación empresarial)

| ID | Funcionalidad | Clase | Resp. | Pendiente |
|---|---|---|---|---|
| N09 | Reportes personalizados utilizados por Contabilidad | 10 | Contabilidad | Obtener lista de reportes realmente usados |
| R09 | Copias de seguridad y restauración recuperable | 10 | TI/Hostinger | No hay evidencia de restauración ensayada |
