# MIL-CONSOL-16 — Ruta crítica refinada (registro explícito de evidencia)

Generado por `docs/MIL-ACEL/herramientas/ruta_critica_16.py`. Sustituye la asignación por clase de 15B: el estado sale de un registro explícito de evidencia (navegador/CI) y de pendientes concretos. La clase histórica de la matriz no se modifica. «Terminado técnicamente en laboratorio» NO equivale a aprobado para producción.

## Resumen

| Estado | Requisitos |
|---|---|
| Terminado técnicamente en laboratorio | 63 |
| Programación pendiente | 8 |
| Prueba funcional pendiente | 74 |
| Homologación pendiente | 13 |
| Decisión empresarial indispensable | 15 |
| Dependencia externa | 8 |
| Migración postergada | 9 |
| Fuera del alcance activo | 5 |

Total: 195.

## Requisitos no terminados

| ID | Estado | Tarea concreta / motivo | Dependencia |
|---|---|---|---|
| A02 | Decisión empresarial indispensable | Modelo de establecimientos/sucursales fiscales | negocio |
| A04 | Prueba funcional pendiente | Playwright de «Tipos de cambio» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| A06 | Prueba funcional pendiente | Playwright de «Centros de costo en contabilidad» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| A07 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| A08 | Prueba funcional pendiente | Playwright de «Numeraciones y correlativos contables (pólizas, vouchers, do» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| A09 | Programación pendiente | Roles hoy: 7 de ventas/anticipos/tránsito; falta VENTAS_BIENES y los roles de compras, pagos, bancos, planilla / MIL-CONSOL-10B: Cuentas por rol (control): asignación con autorizador independiente (B1 | ninguna |
| A10 | Decisión empresarial indispensable | Ratificar IVA/redondeo y retención de IVA; ISR proveedor M3B1_V1 ya confirmado | negocio |
| A11 | Programación pendiente | Inventario de parámetros por módulo contable en pantalla de solo lectura generado desde la configuración real | ninguna |
| A12 | Homologación pendiente | Homologar clientes de Milenium con el catálogo (comparación por NIT) cuando existan los datos neutros; decidir autorización fiscal por entidad para clientes | negocio+datos |
| A13 | Homologación pendiente | Homologar proveedores (código, NIT, cuentas, duplicados) cuando existan los datos neutros | datos |
| A14 | Decisión empresarial indispensable | Ratificar la política única de segregación de funciones | negocio |
| A15 | Prueba funcional pendiente | Navegador de flujos de autorización de pagos/cheques/partidas (backend ya probado) | ninguna |
| B01 | Migración postergada | Importar las 658 cuentas por entidad (requiere extracción DBF y autorización) | migración |
| B04 | Prueba funcional pendiente | Playwright de «Partidas automáticas (ventas, cobros, pagos, compras, bancos» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| B08 | Prueba funcional pendiente | Playwright de «Auxiliares contables por tercero (clientes, proveedores, ban» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| B11 | Programación pendiente | Recorrido real de cierre/reapertura con operarPeriodo (SHA ef10aade): diagnóstico, cierre con evidencia, bloqueo efectivo sin documentos parciales, reapertura autorizada por dos personas, nuevo cierre | ninguna |
| B12 | Prueba funcional pendiente | Playwright de «Cierre mensual (precontable, expediente, evidencia)» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| B13 | Prueba funcional pendiente | Playwright de «Cierre anual y regularización de resultados» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| B14 | Programación pendiente | Solo vía partida manual; sin tipo de póliza de ajuste / MIL-CONSOL-10B: Ajustes contables: tipo cerrado SINTÉTICO, motivo, respaldo con hash, autorizador independiente, período abierto, contra-asiento | ninguna |
| B16 | Prueba funcional pendiente | Playwright de «Saldos iniciales» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| B17 | Prueba funcional pendiente | Playwright de «Traslado de saldos entre ejercicios» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| B19 | Prueba funcional pendiente | Playwright de «Multimoneda y diferencias cambiarias en partidas» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| B21 | Programación pendiente | Migración neutral con recorrido de navegador en CI (Playwright, MariaDB 11.8.9): plantilla, carga con filas inválidas y repetidas, vista previa sin escritura, informe de errores, importación autorizad | ninguna |
| C03 | Prueba funcional pendiente | Playwright de «Recepciones de mercancía/servicio» en el grupo «cxp» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| C05 | Prueba funcional pendiente | Navegador de compra al contado vs crédito con autorización de Tesorería | ninguna |
| C07 | Prueba funcional pendiente | Playwright de «Notas de crédito/débito de proveedor» en el grupo «cxp» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| C08 | Prueba funcional pendiente | Playwright de «Anticipos a proveedores» en el grupo «cxp» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| C10 | Decisión empresarial indispensable | Decidir si alguna entidad es agente retenedor de IVA | negocio |
| C11 | Decisión empresarial indispensable | Resolver la autorización fiscal por entidad (503 AUTORIZACION_ENTIDAD_PENDIENTE) para Compras→CxP | negocio |
| C12 | Prueba funcional pendiente | Playwright de «Integración contable de compras» en el grupo «cxp» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| D01 | Prueba funcional pendiente | Recorrido de navegador integrado Reportes Semanales→factura→póliza (arnés REP-SEM integrado, PJ-06) | ninguna |
| D02 | Prueba funcional pendiente | Recorrido de navegador viaje cerrado→factura en el arnés REP-SEM integrado (PJ-06); regla de anulación fiscal sigue simulada | ninguna |
| D03 | Decisión empresarial indispensable | Aprobación de negocio de la facturación consolidada (varios viajes por factura) | negocio |
| D05 | Prueba funcional pendiente | Recorrido de contado/crédito con póliza y cobro en el arnés REP-SEM integrado (PJ-06) | ninguna |
| D06 | Dependencia externa | Proveedor FEL real (INFILE): documentación y sandbox | externa |
| D07 | Dependencia externa | Adaptador INFILE: bloqueado hasta recibir documentación y sandbox | externa |
| D08 | Prueba funcional pendiente | Playwright de «Notas de crédito, abono y débito electrónicas (NCRE, NABN)» en el grupo «facturación» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| D09 | Dependencia externa | Factura especial (FESP): requiere certificador real | externa |
| D10 | Dependencia externa | Anulación fiscal FEL real; la simulada ya está acreditada en laboratorio | externa |
| D13 | Decisión empresarial indispensable | Ratificar IVA y redondeo de ventas (valor en el motor es sintético) | negocio |
| D14 | Decisión empresarial indispensable | Confirmar si se retiene IVA/ISR en ventas | negocio |
| D15 | Decisión empresarial indispensable | Facturación en moneda extranjera: depende de tipo de cambio autorizado (A04) | negocio |
| D17 | Prueba funcional pendiente | Playwright de «Integración contable de ventas (póliza automática)» en el grupo «facturación» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| D22 | Dependencia externa | PDF oficial del DTE emitido por el certificador | externa |
| E01 | Prueba funcional pendiente | Prueba de carga/volumen de cartera por cliente (escenario R08) y revisión de rutas indirectas (ver D16) | ninguna |
| E02 | Homologación pendiente | Homologar tramos de antigüedad con Contabilidad | negocio |
| E03 | Prueba funcional pendiente | Playwright de «Vencimientos y condiciones de crédito» en el grupo «cxc» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| E05 | Prueba funcional pendiente | Cobro y reversión desde el arnés REP-SEM integrado (PJ-06); parciales/multifactura ya acreditados en MariaDB | ninguna |
| E06 | Prueba funcional pendiente | Playwright de «Anticipos de clientes» en el grupo «cxc» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| E09 | Prueba funcional pendiente | Playwright de «Estados de cuenta de clientes» en el grupo «cxc» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| E10 | Prueba funcional pendiente | Reversión del cobro con contra-asiento en navegador (PJ-06) | ninguna |
| E12 | Prueba funcional pendiente | Playwright de «Diferencias cambiarias en cartera» en el grupo «cxc» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| E14 | Prueba funcional pendiente | Cobro→Tesorería→conciliación→Mayor en navegador sobre el arnés REP-SEM integrado (PJ-06) | ninguna |
| F05 | Prueba funcional pendiente | Playwright de «Programación de pagos» en el grupo «cxp» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| F07 | Prueba funcional pendiente | Playwright de «Notas de crédito/débito de proveedor y compensaciones» en el grupo «cxp» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| F10 | Prueba funcional pendiente | Playwright de «Integración de CxP con Tesorería» en el grupo «cxp» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| F11 | Prueba funcional pendiente | Playwright de «Integración contable de CxP (asiento de factura y de pago)» en el grupo «cxp» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| F12 | Migración postergada | Histórico cont_cxp legado | migración |
| G02 | Prueba funcional pendiente | Playwright de «Saldos iniciales bancarios» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G03 | Prueba funcional pendiente | Playwright de «Movimientos bancarios (libro de bancos)» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G04 | Prueba funcional pendiente | Playwright de «Depósitos y traslados en tránsito» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G05 | Prueba funcional pendiente | Playwright de «Transferencias y pagos bancarios (egresos)» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G06 | Prueba funcional pendiente | Playwright de «Ingresos y egresos varios (notas bancarias)» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G07 | Prueba funcional pendiente | Playwright de «Transferencias entre cuentas propias» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G08 | Prueba funcional pendiente | Playwright de «Comisiones, intereses y ajustes bancarios» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G09 | Prueba funcional pendiente | Navegador de confirmación bancaria enlazada al cobro | ninguna |
| G10 | Prueba funcional pendiente | Playwright de «Conciliación bancaria persistente» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G12 | Prueba funcional pendiente | Playwright de «Partidas en tránsito» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| G13 | Prueba funcional pendiente | Playwright de «Disponibilidad bancaria» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| H01 | Prueba funcional pendiente | Playwright de «Administración de chequeras y rangos» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| H02 | Prueba funcional pendiente | Playwright de «Correlativos sin duplicados y disponibilidad» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| H03 | Prueba funcional pendiente | Playwright de «Preparación y autorización de cheques» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| H04 | Prueba funcional pendiente | Playwright de «Emisión e impresión de cheques» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| H05 | Programación pendiente | Reimpresión controlada de comprobantes con pantalla y recorrido de navegador en CI (Playwright 61 pruebas, SHA 11bfd40a): libro, TIPOTR, exportaciones, anulados y reimpresiones de ingreso y egreso, co | ninguna |
| H06 | Prueba funcional pendiente | Playwright de «Entrega y cobro de cheques» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| H07 | Prueba funcional pendiente | Playwright de «Cheques pendientes de entrega y cobro» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| H08 | Prueba funcional pendiente | Navegador de anulación de cheque completo | ninguna |
| H10 | Prueba funcional pendiente | Playwright de «Conciliación de cheques» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| I01 | Prueba funcional pendiente | Playwright de «Voucher/comprobante de egreso» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| I02 | Prueba funcional pendiente | Playwright de «Voucher/recibo de ingreso» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| J02 | Prueba funcional pendiente | Playwright de «Fondos y solicitudes de fondos (módulo propio)» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| J03 | Prueba funcional pendiente | Playwright de «Viáticos y liquidaciones» en el grupo «tesorería» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| J06 | Decisión empresarial indispensable | Qué gastos operativos TMS generan partida | negocio |
| L01 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| M02 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| N01 | Prueba funcional pendiente | Playwright de «Balance general» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| N02 | Prueba funcional pendiente | Playwright de «Estado de resultados (incl. por centro de costo)» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| N03 | Prueba funcional pendiente | Playwright de «Flujo de efectivo y cambios en el patrimonio» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| N04 | Prueba funcional pendiente | Playwright de «Reportes comparativos y por moneda» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| N06 | Prueba funcional pendiente | Playwright de «Reportes por centro de costo» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| N07 | Prueba funcional pendiente | Playwright de «Reportes bancarios (libro de bancos, listado de cheques)» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| N09 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| O01 | Prueba funcional pendiente | Playwright de «Libro de ventas (con resoluciones autorizadas)» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| O02 | Prueba funcional pendiente | Playwright de «Libro de compras» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| O03 | Dependencia externa | Formato oficial vigente de ASISTE LIBROS de la SAT | externa |
| O04 | Prueba funcional pendiente | Playwright de «Cuadre de IVA y gastos no deducibles» en el grupo «contab» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| O06 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| O07 | Prueba funcional pendiente | Navegador de vigencias e historial de configuración fiscal | ninguna |
| O08 | Migración postergada | Preservar f61 y XML (depende de migración histórica) | migración |
| O09 | Decisión empresarial indispensable | Aprobación de A+B1 por la administración (NO APROBADO hoy) | negocio |
| P01 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| P02 | Fuera del alcance activo | Obligaciones con colaboradores: depende de SKAS | SKAS |
| P03 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| P04 | Fuera del alcance activo | Conciliación de planilla: depende de SKAS | SKAS |
| P05 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| P06 | Fuera del alcance activo | RRHH/SKAS (no se inicia) | SKAS |
| Q01 | Prueba funcional pendiente | Ver D02: mismo recorrido de ingresos por viajes | ninguna |
| Q02 | Decisión empresarial indispensable | Qué gastos de TMS/Flota generan partida | negocio |
| Q03 | Decisión empresarial indispensable | Consumo vs factura del proveedor y redondeo en combustibles | negocio |
| Q04 | Prueba funcional pendiente | Playwright de «Gestión de Canecas (ventas, compras, comprobante)» en el grupo «otros» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| Q05 | Fuera del alcance activo | RRHH/SKAS (no se inicia) | SKAS |
| Q06 | Decisión empresarial indispensable | Qué operaciones de Compras/Reciclaje/Tarimas generan partida | negocio |
| R01 | Dependencia externa | PR #708 (límite de intentos de login) de Codex abierto | externa |
| R03 | Decisión empresarial indispensable | Decisión transversal de permisos por entidad fiscal individual (#555) | negocio |
| R04 | Programación pendiente | Bitácora de accesos (lectura) por módulo financiero: tabla insert-only + consulta; la retención es parámetro configurable | ninguna |
| R05 | Prueba funcional pendiente | Prueba de paginación/filtros con volumen sintético en reportes de Mayor y libros fiscales | ninguna |
| R06 | Prueba funcional pendiente | Navegador de adjuntos de Tesorería/CxP (patrón de hash ya existe) | ninguna |
| R08 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| R09 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| R10 | Dependencia externa | Confirmar versión de MariaDB y privilegio TRIGGER del hosting | externa |
| R11 | Fuera del alcance activo | UAT con usuarios reales: fase posterior | usuarios |
| R12 | Programación pendiente | Corregir las 46 pruebas de Codex fallidas y retirar las 84 heredadas con inventario por archivo (sin tocar guardas) | ninguna |
| S01 | Migración postergada | Extracción DBF | migración |
| S02 | Prueba funcional pendiente | Playwright de «Migración de catálogo de cuentas, clientes, proveedores y ce» en el grupo «otros» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| S03 | Migración postergada | Saldos y apertura 2027 | migración |
| S04 | Migración postergada | CxC/CxP abiertas históricas | migración |
| S05 | Prueba funcional pendiente | Playwright de «Bancos, cheques pendientes y última conciliación» en el grupo «otros» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| S06 | Migración postergada | Partidas históricas | migración |
| S07 | Migración postergada | XML FEL históricos de f61 | migración |
| S08 | Prueba funcional pendiente | Playwright de «Ensayos de migración, corte y reversión» en el grupo «otros» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
| S09 | Migración postergada | Paralelo y control de doble facturación | migración |
| D25 | Prueba funcional pendiente | Playwright de «Conservación de XML/PDF certificados (almacén con hash y con» en el grupo «facturación» del navegador consolidado (backend y MariaDB ya acreditados) | ninguna |
