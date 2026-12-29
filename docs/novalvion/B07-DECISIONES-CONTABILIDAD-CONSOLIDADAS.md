# B07 — Decisiones de Contabilidad/Dirección consolidadas (documento único)

Fuente: `MIL-CONSOL-19-TAREAS-PENDIENTES.csv` (26 decisiones indispensables) y `MIL-CONSOL-20-DECISIONES-MATRIZ.csv` (mecanismo existente y alternativa sintética). **Ninguna se ha asumido**: el motor usa valores SINTÉTICOS donde se indica.

| ID | Prioridad | Funcionalidad | Decisión requerida | Alternativa sintética vigente (hoy) |
|---|---|---|---|---|
| A02 | P0 | Sucursales y establecimientos fiscales | Modelo de establecimientos/sucursales fiscales | Entidad = establecimiento sintético |
| A08 | P0 | Numeraciones y correlativos contables (pólizas, vouchers, documentos) | Reinicio por ejercicio, reutilización de anulados y formato legal de numeraciones: decisión de Contabilidad | Correlativo continuo sin reutilizar anulados (comportamiento actual) |
| A10 | P0 | Configuración fiscal por entidad (IVA, retenciones, ISR proveedor) | Ratificar IVA/redondeo y retención de IVA; ISR proveedor M3B1_V1 ya confirmado | Tasas sintéticas |
| A14 | P0 | Segregación de funciones transversal | Ratificar la política única de segregación de funciones | Perfil sintético de segregación |
| D03 | P0 | Facturación consolidada (varios viajes por factura) | Aprobación de negocio de la facturación consolidada (varios viajes por factura) | Se mantiene permitida en laboratorio |
| D13 | P0 | IVA y tratamiento de impuestos en facturas | Ratificar IVA y redondeo de ventas (valor en el motor es sintético) | — |
| E09 | P0 | Estados de cuenta de clientes | El estado de cuenta por cliente existe y concilia con el Mayor (CONSOL-10); falta el FORMATO oficial aprobado por Contabilidad | Plantilla sintética de columnas seleccionable (no programada: depende de la lista de columnas aprobada) |
| O09 | P0 | Autorización fiscal por entidad (B1) en rutas financieras | Aprobación de A+B1 por la administración (NO APROBADO hoy) | — |
| R03 | P0 | Permisos por entidad fiscal individual (#555) | Decisión transversal de permisos por entidad fiscal individual (#555) | — |
| B12 | P1 | Cierre mensual (precontable, expediente, evidencia) | Expediente de cierre aprobado por Contabilidad (política de cierre pendiente); el mecanismo técnico ya está acreditado (E6) | Checklist sintético del diagnóstico |
| C05 | P1 | Compras al crédito y al contado | Compras al contado (factura + pago atómicos) no existe como flujo: requiere decidir cuenta/medio de pago, autorización de Tesorería y tratamiento de la obligación | Dos pasos existentes en una sola solicitud de usuario (sin atomicidad nueva) |
| C10 | P1 | Retención de IVA a proveedores (agente retenedor) | Decidir si alguna entidad es agente retenedor de IVA | Desactivada por defecto |
| C11 | P1 | Integración Compras → CxP (preparar factura desde Compras) | Resolver la autorización fiscal por entidad (503 AUTORIZACION_ENTIDAD_PENDIENTE) para Compras→CxP | Asignación sintética de laboratorio |
| J02 | P1 | Fondos y solicitudes de fondos (módulo propio) | Cuenta por categoría y atribución de entidad cuando la solicitud no la trae (regla SINTÉTICA ya probada) | Rechazar solicitudes sin entidad (actual) |
| J03 | P1 | Viáticos y liquidaciones | Anticipo vs gasto y entidad del viático (tms_viaticos no la tiene) | Rechazar sin entidad |
| J06 | P1 | Integración contable de gastos operativos (TMS) | Qué gastos operativos TMS generan partida | Ninguno habilitado |
| O04 | P1 | Cuadre de IVA y gastos no deducibles | Tratamiento de gastos no deducibles y validación del cuadre de IVA por Contabilidad | — |
| Q02 | P1 | TMS y Flota: gastos operativos y mantenimiento | Qué gastos de TMS/Flota generan partida | Ninguno |
| Q03 | P1 | Combustibles (consumos, fondos, conciliación con proveedor) | Consumo vs factura del proveedor y redondeo en combustibles | — |
| Q04 | P1 | Gestión de Canecas (ventas, compras, comprobante) | Método de costeo y facturación de canecas; la venta queda BLOQUEADA hasta decidir FEL/costeo | Bloqueada |
| R12 | P1 | Pruebas automatizadas de Facturación en CI | De 39 fallas heredadas quedan 2 (src/lib/compras/contratos.test.ts y requerimiento-ui.test.ts): guardas que comparan contra el commit base aebfdc1e y fallan porque desde entonces hay migraciones SQL y cambios de RRHH/portales de o | Candidato listo, 6 pruebas |
| B19 | P2 | Multimoneda y diferencias cambiarias en partidas | Política contable de diferencia cambiaria (ganancia/pérdida) no definida; no se inventa | Sin reconocimiento: conserva restricción USD |
| D14 | P2 | Retenciones sobre ventas (IVA/ISR que retiene el cliente) | Confirmar si se retiene IVA/ISR en ventas | — |
| D15 | P2 | Facturación en moneda extranjera | Facturación en moneda extranjera: depende de tipo de cambio autorizado (A04) | — |
| E12 | P2 | Diferencias cambiarias en cartera | Política de diferencias cambiarias en cartera (método, cuentas, momento de reconocimiento) no definida; se conservan las restricciones USD actuales | Se conserva restricción actual |
| Q06 | P2 | Compras, Reciclaje y Tarimas | Qué operaciones de Compras/Reciclaje/Tarimas generan partida | Ninguna |

## Decisiones transversales adicionales (de B06/B07)

| Tema | Decisión | Estado hoy |
|---|---|---|
| Desembolsos con beneficiario OTRO/EMPLEADO sin origen vinculado | Regla contable aprobada (cuenta y evento) | Se RECHAZAN con `DESEMBOLSO_SIN_CLASIFICACION_CONTABLE`; no se cargan a Proveedores |
| H3: cobro de factura con varios viajes | Regla de distribución del cobro entre viajes | Sin regla aprobada; no se distribuye |
| Clientes sin vínculo `tms_cliente_entidad_fiscal` | Quién asigna la entidad fiscal | Invisibles en la bandeja SIN_CLASIFICACION_FISCAL |
| Aprobación de reglas `TES_*` | Aprobación real (hoy SINTETICA) | Pendiente con Contabilidad |
| Proveedor/cheque pendiente/DOC_CXP en migración | Régimen fiscal y retenciones; contrato de documentos de apertura | `NO_PROMOVIBLES` en `promocion.ts` |
| A+B1 | Aprobación por la administración | NO APROBADO |
