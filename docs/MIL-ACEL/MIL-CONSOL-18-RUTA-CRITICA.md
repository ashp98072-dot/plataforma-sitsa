# MIL-CONSOL-18 — Ruta crítica refinada (registro explícito de evidencia)

Generado por `docs/MIL-ACEL/herramientas/ruta_critica_18.py`. Sustituye la asignación por clase de 15B: el estado sale de un registro explícito de evidencia (navegador/CI) y de pendientes concretos. La clase histórica de la matriz no se modifica. «Terminado técnicamente en laboratorio» NO equivale a aprobado para producción.

## Resumen

| Estado | Requisitos |
|---|---|
| Terminado técnicamente en laboratorio | 124 |
| Programación pendiente | 1 |
| Prueba funcional pendiente | 4 |
| Homologación pendiente | 13 |
| Decisión empresarial indispensable | 25 |
| Dependencia externa | 8 |
| Migración postergada | 14 |
| Fuera del alcance activo | 6 |

Total: 195.

## Requisitos no terminados

| ID | Estado | Tarea concreta / motivo | Dependencia |
|---|---|---|---|
| A02 | Decisión empresarial indispensable | Modelo de establecimientos/sucursales fiscales | negocio |
| A07 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| A08 | Decisión empresarial indispensable | Reinicio por ejercicio, reutilización de anulados y formato legal de numeraciones: decisión de Contabilidad | negocio |
| A10 | Decisión empresarial indispensable | Ratificar IVA/redondeo y retención de IVA; ISR proveedor M3B1_V1 ya confirmado | negocio |
| A12 | Homologación pendiente | Homologar clientes de Milenium con el catálogo (comparación por NIT) cuando existan los datos neutros; decidir autorización fiscal por entidad para clientes | negocio+datos |
| A13 | Homologación pendiente | Homologar proveedores (código, NIT, cuentas, duplicados) cuando existan los datos neutros | datos |
| A14 | Decisión empresarial indispensable | Ratificar la política única de segregación de funciones | negocio |
| B01 | Migración postergada | Importar las 658 cuentas por entidad (requiere extracción DBF y autorización) | migración |
| B04 | Fuera del alcance activo | Ventas, cobros, pagos, compras y bancos ya tienen partida idempotente acreditada (f8, consolidado, recorridos CxP). El evento de PLANILLA depende de RRHH/SKAS, que no se inicia | SKAS |
| B12 | Decisión empresarial indispensable | Expediente de cierre aprobado por Contabilidad (política de cierre pendiente); el mecanismo técnico ya está acreditado (E6) | negocio |
| B16 | Migración postergada | Saldos iniciales requieren datos históricos/migración real (no autorizada) | migración |
| B19 | Decisión empresarial indispensable | Política contable de diferencia cambiaria (ganancia/pérdida) no definida; no se inventa | negocio |
| C05 | Decisión empresarial indispensable | Compras al contado (factura + pago atómicos) no existe como flujo: requiere decidir cuenta/medio de pago, autorización de Tesorería y tratamiento de la obligación | negocio |
| C10 | Decisión empresarial indispensable | Decidir si alguna entidad es agente retenedor de IVA | negocio |
| C11 | Decisión empresarial indispensable | Resolver la autorización fiscal por entidad (503 AUTORIZACION_ENTIDAD_PENDIENTE) para Compras→CxP | negocio |
| D01 | Prueba funcional pendiente | Reabierto en CONSOL-18 (P0-C): f8 solo acredita factura generada DESDE REPORTE; la factura MANUAL con líneas (borrador, edición, emisión) solo tiene bitacora.db.test.ts, cuyo workflow (mil-cont05d-cxc, solo manual) falla hoy en cobros.db y bitacora.db por deriva del esquema B1 (verificado en CI 51237974256). Falta un recorrido manual en el consolidado o reparar esa suite | ninguna |
| D03 | Decisión empresarial indispensable | Aprobación de negocio de la facturación consolidada (varios viajes por factura) | negocio |
| D06 | Dependencia externa | Proveedor FEL real (INFILE): documentación y sandbox | externa |
| D07 | Dependencia externa | Adaptador INFILE: bloqueado hasta recibir documentación y sandbox | externa |
| D09 | Dependencia externa | Factura especial (FESP): requiere certificador real | externa |
| D10 | Dependencia externa | Anulación fiscal FEL real; la simulada ya está acreditada en laboratorio | externa |
| D13 | Decisión empresarial indispensable | Ratificar IVA y redondeo de ventas (valor en el motor es sintético) | negocio |
| D14 | Decisión empresarial indispensable | Confirmar si se retiene IVA/ISR en ventas | negocio |
| D15 | Decisión empresarial indispensable | Facturación en moneda extranjera: depende de tipo de cambio autorizado (A04) | negocio |
| D22 | Dependencia externa | PDF oficial del DTE emitido por el certificador | externa |
| E01 | Prueba funcional pendiente | Prueba de carga/volumen de cartera por cliente (escenario R08) y revisión de rutas indirectas (ver D16) | ninguna |
| E02 | Homologación pendiente | Homologar tramos de antigüedad con Contabilidad | negocio |
| E09 | Decisión empresarial indispensable | El estado de cuenta por cliente existe y concilia con el Mayor (CONSOL-10); falta el FORMATO oficial aprobado por Contabilidad | negocio |
| E12 | Decisión empresarial indispensable | Política de diferencias cambiarias en cartera (método, cuentas, momento de reconocimiento) no definida; se conservan las restricciones USD actuales | negocio |
| F12 | Migración postergada | Histórico cont_cxp legado | migración |
| G02 | Migración postergada | Saldos iniciales bancarios requieren migración real (no autorizada) | migración |
| J02 | Decisión empresarial indispensable | Cuenta por categoría y atribución de entidad cuando la solicitud no la trae (regla SINTÉTICA ya probada) | negocio |
| J03 | Decisión empresarial indispensable | Anticipo vs gasto y entidad del viático (tms_viaticos no la tiene) | negocio |
| J06 | Decisión empresarial indispensable | Qué gastos operativos TMS generan partida | negocio |
| L01 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| M02 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| N09 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| O03 | Dependencia externa | Formato oficial vigente de ASISTE LIBROS de la SAT | externa |
| O04 | Decisión empresarial indispensable | Tratamiento de gastos no deducibles y validación del cuadre de IVA por Contabilidad | negocio |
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
| Q02 | Decisión empresarial indispensable | Qué gastos de TMS/Flota generan partida | negocio |
| Q03 | Decisión empresarial indispensable | Consumo vs factura del proveedor y redondeo en combustibles | negocio |
| Q04 | Decisión empresarial indispensable | Método de costeo y facturación de canecas; la venta queda BLOQUEADA hasta decidir FEL/costeo | negocio |
| Q05 | Fuera del alcance activo | RRHH/SKAS (no se inicia) | SKAS |
| Q06 | Decisión empresarial indispensable | Qué operaciones de Compras/Reciclaje/Tarimas generan partida | negocio |
| R01 | Dependencia externa | PR #708 (límite de intentos de login) de Codex abierto | externa |
| R03 | Decisión empresarial indispensable | Decisión transversal de permisos por entidad fiscal individual (#555) | negocio |
| R05 | Prueba funcional pendiente | Prueba de paginación/filtros con volumen sintético en reportes de Mayor y libros fiscales | ninguna |
| R08 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| R09 | Homologación pendiente | Levantar evidencia con la administración/otras empresas (no es programación) | datos |
| R10 | Dependencia externa | Confirmar versión de MariaDB y privilegio TRIGGER del hosting | externa |
| R11 | Fuera del alcance activo | UAT con usuarios reales: fase posterior | usuarios |
| R12 | Programación pendiente | Medido en CI (suite completa sin BD, 16 656 pruebas): 0 fallas de Codex en Facturación (las 2 filas «codex» de la lista eran obsoletas y se retiraron; ambas pasan) y 82 fallas heredadas de main en Flota/TMS/Compras (mocks de SQL desactualizados), fuera del alcance Milenium: no se tocan sin autorización del dueño de esos módulos | dueño de Flota/TMS/Compras |
| S01 | Migración postergada | Extracción DBF | migración |
| S02 | Migración postergada | Depende de migración histórica | migración |
| S03 | Migración postergada | Saldos y apertura 2027 | migración |
| S04 | Migración postergada | CxC/CxP abiertas históricas | migración |
| S05 | Migración postergada | Depende de migración histórica | migración |
| S06 | Migración postergada | Partidas históricas | migración |
| S07 | Migración postergada | XML FEL históricos de f61 | migración |
| S08 | Migración postergada | Depende de migración histórica | migración |
| S09 | Migración postergada | Paralelo y control de doble facturación | migración |
