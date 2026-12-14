# MIL-ACEL-01-04 — Funcionalidades faltantes y omitidas

Derivado de la [matriz](MIL-ACEL-01-02-MATRIZ-COBERTURA.csv). "Omitida" (clase 7) significa que Milenium la tiene (con evidencia) y **ningún plan de NOVALVION la menciona**.

## 1. Omitidas en planes anteriores (clase 7: 10)

| ID | Funcionalidad | Prioridad | Trabajo pendiente |
|---|---|---|---|
| A06 | Centros de costo en contabilidad | P1 | Los asientos de NOVALVION no tienen centro de costo ni proyecto (solo existe centros_costo en RRHH). Confirmar con Contabilidad si se usan |
| D04 | Facturación recurrente/automática por cliente | P2 | Milenium la tiene; falta medir uso real |
| E04 | Límite de crédito por cliente | P2 | Milenium lo tiene; no está en los planes |
| E11 | Cheques recibidos y posfechados (consignación, rechazo) | P1 | No contemplado en ningún plan |
| O01 | Libro de ventas (con resoluciones autorizadas) | P0 | No existe |
| O02 | Libro de compras | P0 | No existe |
| O03 | Archivo ASISTE LIBROS de la SAT | P0 | No existe; formato oficial vigente por verificar |
| O04 | Cuadre de IVA y gastos no deducibles | P1 | No existe |
| O08 | Conservación de XML y documentos certificados históricos | P0 | Hay que preservar f61 y los XML |
| S07 | Documentos FEL históricos (XML de f61) y respaldos | P0 | Preservar y hacerlos consultables |

Las de mayor riesgo son los libros de IVA y el archivo ASISTE LIBROS (obligación mensual; el primer cierre posterior al corte los exige) y la conservación de los XML certificados (`f61` es el único respaldo local). El resto (límite de crédito, facturación recurrente, cheques posfechados recibidos, centros de costo) puede descartarse **solo** si Contabilidad declara que no los usa.

## 2. No desarrolladas (clase 6: 36)

| ID | Funcionalidad | Prioridad | Trabajo pendiente |
|---|---|---|---|
| B02 | Estructura jerárquica de cuentas (padre/hijo, imputabilidad) | P0 | El catálogo solo tiene nivel; el código lo reconoce como pendiente (cuenta-resultado.ts) |
| B08 | Auxiliares contables por tercero (clientes, proveedores, bancos) | P1 | No hay auxiliares por tercero conciliados con el Mayor |
| B15 | Reversiones y anulaciones de partidas | P0 | No hay contra-asiento ni anulación de partidas |
| C06 | Devoluciones de compra | P2 | No existen |
| C07 | Notas de crédito/débito de proveedor | P1 | No existe el flujo |
| C12 | Integración contable de compras | P0 | Ninguna factura CxP genera asiento |
| D09 | Factura especial (FESP) | P1 | No existe |
| D24 | Envío de documentos por correo | P2 | No existe |
| E07 | Notas de crédito/débito en cartera | P0 | No existen sobre cartera |
| F05 | Programación de pagos | P1 | No existe |
| F07 | Notas de crédito/débito de proveedor y compensaciones | P1 | No existen |
| F11 | Integración contable de CxP (asiento de factura y de pago) | P0 | Ni facturas ni pagos generan asiento |
| G02 | Saldos iniciales bancarios | P0 | Definir apertura por cuenta |
| G04 | Depósitos y traslados en tránsito | P0 | No existe el flujo recibo→tránsito→depósito |
| G06 | Ingresos y egresos varios (notas bancarias) | P1 | No existen |
| G07 | Transferencias entre cuentas propias | P1 | No existen |
| G08 | Comisiones, intereses y ajustes bancarios | P1 | No existen |
| G13 | Disponibilidad bancaria | P1 | No existe |
| G14 | Flujo de efectivo y proyección de pagos | P2 | No existen |
| I02 | Voucher/recibo de ingreso | P0 | Recibos de cobro existen sin documento imprimible |
| N03 | Flujo de efectivo y cambios en el patrimonio | P2 | No existen |
| N04 | Reportes comparativos y por moneda | P1 | No existen |
| N05 | Reportes consolidados entre empresas | P2 | No existen |
| N06 | Reportes por centro de costo | P1 | Depende de A06 |
| N07 | Reportes bancarios (libro de bancos, listado de cheques) | P0 | Depende de G03/H |
| O05 | Constancias de retención (ISR/IVA) | P1 | No existen |
| R11 | Operación diaria con usuarios reales (UAT y capacitación) | P0 | No planificada |
| R12 | Pruebas automatizadas de Facturación en CI | P0 | Ningún workflow ejecuta facturas.test.ts ni borradores-fase1.test.ts |
| S01 | Extracción de las tablas DBF a un formato neutral con inventario | P0 | Herramienta de extracción de solo lectura y diccionario de datos |
| S02 | Migración de catálogo de cuentas, clientes, proveedores y centros | P0 | Mapeo, validación y carga idempotente |
| S03 | Saldos contables y apertura 2027 | P0 | Balance de comprobación al cierre 2026 importado |
| S04 | CxC y CxP pendientes, anticipos y notas | P0 | Cartera y obligaciones por documento |
| S05 | Bancos, cheques pendientes y última conciliación | P0 | Saldos y cheques en tránsito |
| S06 | Partidas históricas (archivo consultable) | P1 | Decidir operativo vs archivo |
| S08 | Ensayos de migración, corte y reversión | P0 | Al menos dos ensayos completos |
| S09 | Plan de contingencia y operación en paralelo | P0 | Definir periodo de paralelo y control de doble facturación |

## 3. Diseñadas sin implementación (clase 5: 32)

| ID | Funcionalidad | Prioridad | Trabajo pendiente |
|---|---|---|---|
| A02 | Sucursales y establecimientos fiscales | P0 | Modelar establecimiento y dirección fiscal por emisor FEL (hoy fel_emisores solo guarda el modo) |
| B16 | Saldos iniciales | P0 | Existe un laboratorio de importación sin operación; falta el procedimiento definitivo |
| B17 | Traslado de saldos entre ejercicios | P0 | Ligado a cierre anual B13 y apertura B16 |
| B21 | Importación masiva de partidas y cuentas desde Excel | P0 | Laboratorio sin persistencia; define el formato propio, no el de Milenium |
| C03 | Recepciones de mercancía/servicio | P2 | Esperar decisiones de Bodega |
| C08 | Anticipos a proveedores | P1 | Laboratorio sin operación |
| D07 | Certificación FEL real con INFILE (factura cambiaria FCAM) | P0 | Solo existe el proveedor simulado; faltan documentación y credenciales de pruebas de INFILE, esquema XML y piloto |
| D08 | Notas de crédito, abono y débito electrónicas (NCRE, NABN) | P0 | FEL-5 sin iniciar |
| D11 | Recuperación ante fallas de certificación (respuesta perdida) | P0 | Diseñado en FEL §7; falta implementarlo |
| D12 | Numeraciones fiscales (series FEL) | P0 | Series y correlativos del certificador no modelados |
| D20 | Borradores de factura desde Reportes Semanales (F7) | P2 | Pendiente de escritores de Facturación e IVA |
| E06 | Anticipos de clientes | P1 | Laboratorio |
| F10 | Integración de CxP con Tesorería | P0 | Autorizar T1–T3 |
| G03 | Movimientos bancarios (libro de bancos) | P0 | Solo el Mayor de la cuenta; semántica TIPOTR pendiente |
| G05 | Transferencias y pagos bancarios (egresos) | P0 | Diseño MIL-TES-01 |
| G10 | Conciliación bancaria persistente | P0 | Núcleo comparador existe; falta persistencia, cierre y formato de extracto |
| G12 | Partidas en tránsito | P0 | Rol TRANSITO_BANCARIO existe; falta lógica |
| H01 | Administración de chequeras y rangos | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H02 | Correlativos sin duplicados y disponibilidad | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H03 | Preparación y autorización de cheques | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H04 | Emisión e impresión de cheques | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H05 | Reimpresión controlada | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H06 | Entrega y cobro de cheques | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H07 | Cheques pendientes de entrega y cobro | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H08 | Anulación con motivo e historial | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H09 | Historial y auditoría de cheques | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H10 | Conciliación de cheques | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H11 | Vinculación con obligaciones y partidas | P0 | Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque |
| H12 | Formatos de impresión por banco | P0 | Necesita un cheque físico de muestra por banco |
| I01 | Voucher/comprobante de egreso | P0 | Diseño MIL-TES-01 T3 |
| P02 | Obligaciones con colaboradores y pagos (cheques/transferencias) | P1 | MIL-TES-01 T6 |
| P04 | Conciliación, duplicidad, reprocesamiento e historial de importaciones | P1 | Diseño en MIL-TES-01 §10 |

## 4. Implementadas pero bloqueadas o no integradas (clases 3 y 4: 9)

| ID | Funcionalidad | Prioridad | Trabajo pendiente |
|---|---|---|---|
| B04 | Partidas automáticas (ventas, cobros, pagos, compras, bancos, planilla) | P0 | Solo existe la propuesta de partida de venta; ningún flujo registra el asiento automáticamente |
| D17 | Integración contable de ventas (póliza automática) | P0 | Propuesta de partida lista; no se registra |
| E14 | Integración bancaria y contable del cobro | P0 | Confirmación bancaria existe; el asiento D Banco / H Clientes no |
| J02 | Fondos y solicitudes de fondos (módulo propio) | P1 | Operativo pero sin partida contable |
| J03 | Viáticos y liquidaciones | P1 | Operativo; sin integración contable |

| ID | Funcionalidad | Prioridad | Trabajo pendiente |
|---|---|---|---|
| C11 | Integración Compras → CxP (preparar factura desde Compras) | P1 | Responde 503 AUTORIZACION_ENTIDAD_PENDIENTE hasta resolver la autorización por entidad |
| D02 | Facturación de viajes (viaje cerrado → factura) | P0 | viajes-pendientes responde 503 hasta verificar entidad fiscal; falta cerrar el recorrido |
| O09 | Autorización fiscal por entidad (B1) en rutas financieras | P0 | WIP: A+B1 no aprobado; algunas rutas cerradas con 503 |
| Q01 | TMS: ingresos por viajes | P0 | Ver D02 |

## 5. Pendientes de decisión de negocio (clase 8: 19)

| ID | Funcionalidad | Prioridad | Trabajo pendiente |
|---|---|---|---|
| A04 | Tipos de cambio | P1 | Decidir si habrá operación en USD (Codex ya maneja cobros USD en CxC) y quién publica la tasa; sin tabla de tasas |
| A14 | Segregación de funciones transversal | P0 | Hay controles parciales (F6, CxP); falta una política única ratificada por la administración |
| B19 | Multimoneda y diferencias cambiarias en partidas | P2 | Depende de la decisión A04 |
| C10 | Retención de IVA a proveedores (agente retenedor) | P1 | Decidir si aplica a alguna entidad |
| D15 | Facturación en moneda extranjera | P2 | Depende de A04 |
| E12 | Diferencias cambiarias en cartera | P2 | Depende de A04 |
| F06 | Solicitudes y autorización de pago, contraseñas de pago | P0 | Decidir flujo y evidencia |
| H13 | Cheques posfechados emitidos, rechazados y reposición | P2 | Decidir reglas |
| I04 | Numeración y anulación de vouchers | P0 | Regla de numeración pendiente (D-04) |
| J06 | Integración contable de gastos operativos (TMS) | P1 | Decidir qué gastos generan partida |
| N01 | Balance general | P0 | Existe versión provisional de laboratorio; falta clasificación aprobada por Contabilidad |
| N02 | Estado de resultados (incl. por centro de costo) | P0 | Igual a N01 |
| P06 | Módulo RRHH de planillas existente en NOVALVION (devengo, ISR/IGSS 2026, autorización) | P0 | Definir su papel frente a SKAS para no duplicar el cálculo |
| Q02 | TMS y Flota: gastos operativos y mantenimiento | P1 | Decidir qué genera partida |
| Q03 | Combustibles (consumos, fondos, conciliación con proveedor) | P1 | Decidir si se contabiliza por consumo o por factura |
| Q04 | Gestión de Canecas (ventas, compras, comprobante) | P1 | Decidir si factura por FEL y cómo contabiliza |
| Q05 | Recursos Humanos (nómina, prestaciones, inventario) | P1 | Ver P06 |
| Q06 | Compras, Reciclaje y Tarimas | P2 | Decidir qué genera partida |
| R03 | Permisos por entidad fiscal individual (#555) | P0 | Decisión transversal sin resolver |

## 6. No verificables por falta de evidencia (clase 10: 21)

| ID | Funcionalidad | Prioridad | Trabajo pendiente |
|---|---|---|---|
| A07 | Departamentos y proyectos | P3 | Verificar si alguna empresa del grupo usa estos módulos |
| B05 | Partidas recurrentes | P3 | Confirmar con Contabilidad si se usan |
| C02 | Órdenes de compra | P2 | Confirmar si Milenium emite OC y su volumen |
| E08 | Compensaciones | P3 | Confirmar uso |
| E13 | Contratos en cuotas e historial de cobranza | P3 | Medir uso |
| G11 | Importación de extractos bancarios | P1 | Formato real de cada banco no disponible |
| J01 | Caja general y caja chica | P1 | Confirmar uso actual |
| J04 | Anticipos a colaboradores, reembolsos y reposición | P2 | Confirmar procesos reales |
| J05 | Arqueos de caja | P3 | Confirmar uso |
| K01 | Registro, clasificación y ubicación de activos | P2 | Verificar uso en las otras 11 empresas |
| K02 | Depreciación, mejoras, traslados, bajas y ventas | P2 | Igual a K01 |
| L01 | Inventarios, kárdex, valuación y costos | P3 | Verificar uso en otras empresas |
| M01 | Presupuestos, ejecución y comparativos | P2 | Medir uso real |
| M02 | Rentabilidad e indicadores | P3 | Definir indicadores |
| N09 | Reportes personalizados utilizados por Contabilidad | P0 | Obtener lista de reportes realmente usados |
| O06 | Declaraciones y pagos de impuestos | P1 | Confirmar si se preparan desde Milenium |
| P01 | Importación de resultados de SKAS | P1 | Formato y canal desconocidos |
| P03 | Partidas contables de planilla, prestaciones y retenciones | P1 | Depende de P01 |
| P05 | Distribución por empresa y centro de costo | P1 | Depende de A06 y P01 |
| R08 | Rendimiento con volumen de Milenium | P1 | Sin pruebas de carga con volúmenes reales |
| R09 | Copias de seguridad y restauración recuperable | P0 | No hay evidencia de restauración ensayada |

## 7. Hallazgos no clasificados como funcionalidad

- **Seguridad heredada:** credenciales de FEL en texto claro en la carpeta compartida de Milenium; copia completa en una estación. Rotar llaves antes de cualquier ensayo con datos reales.
- **Calidad de pruebas:** 46 pruebas unitarias rotas en la rama de Codex (ver [03](MIL-ACEL-01-03-AUDITORIA-CODEX.md)).
- **CI:** ningún workflow ejecuta la suite de Facturación.
- **Deuda por 503:** rutas cerradas a propósito hasta resolver autorización por entidad (Compras→CxP, viajes→factura).
- **Datos:** el catálogo homologado (18 cuentas) es una fracción de las 658 de Milenium.
