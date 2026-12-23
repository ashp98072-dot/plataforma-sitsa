# MIL-CONSOL-19 — Pendientes reales

Fuente: `MIL-CONSOL-19-TAREAS-PENDIENTES.csv` (generado por `herramientas/ruta_critica_19.py`). Tras CONSOL-19 **ya no queda ningún requisito de programación ni de prueba funcional que se pueda ejecutar sin una decisión, un dato o un tercero**: D01, E01, R05 y O07 están cerrados técnicamente en laboratorio y R12 quedó reducido a 2 guardas que necesitan una ratificación. Esto NO significa que Milenium esté al 100 %: lo que sigue depende de personas, datos o terceros.

Estado de los 195 requisitos (SHA funcional `166c5d85`): 128 terminados técnicamente en laboratorio · 26 decisión empresarial · 13 homologación · 14 migración postergada · 8 dependencia externa · 6 fuera del alcance activo. Cobertura sin cambio (162/195 = 83.1 %): no se infla.

## 1. Decisiones empresariales indispensables (26)

| ID | Qué falta | Quién | Prioridad |
|---|---|---|---|
| A02 | Modelo de establecimientos/sucursales fiscales | negocio | P0 |
| A08 | Reinicio por ejercicio, reutilización de anulados y formato legal de numeraciones: decisión de Contabilidad | negocio | P0 |
| A10 | Ratificar IVA/redondeo y retención de IVA; ISR proveedor M3B1_V1 ya confirmado | negocio | P0 |
| A14 | Ratificar la política única de segregación de funciones | negocio | P0 |
| B12 | Expediente de cierre aprobado por Contabilidad (política de cierre pendiente); el mecanismo técnico ya está acreditado (E6) | negocio | P1 |
| B19 | Política contable de diferencia cambiaria (ganancia/pérdida) no definida; no se inventa | negocio | P2 |
| C05 | Compras al contado (factura + pago atómicos) no existe como flujo: requiere decidir cuenta/medio de pago, autorización de Tesorería y tratamiento de la obligación | negocio | P1 |
| C10 | Decidir si alguna entidad es agente retenedor de IVA | negocio | P1 |
| C11 | Resolver la autorización fiscal por entidad (503 AUTORIZACION_ENTIDAD_PENDIENTE) para Compras→CxP | negocio | P1 |
| D03 | Aprobación de negocio de la facturación consolidada (varios viajes por factura) | negocio | P0 |
| D13 | Ratificar IVA y redondeo de ventas (valor en el motor es sintético) | negocio | P0 |
| D14 | Confirmar si se retiene IVA/ISR en ventas | negocio | P2 |
| D15 | Facturación en moneda extranjera: depende de tipo de cambio autorizado (A04) | negocio | P2 |
| E09 | El estado de cuenta por cliente existe y concilia con el Mayor (CONSOL-10); falta el FORMATO oficial aprobado por Contabilidad | negocio | P0 |
| E12 | Política de diferencias cambiarias en cartera (método, cuentas, momento de reconocimiento) no definida; se conservan las restricciones USD actuales | negocio | P2 |
| J02 | Cuenta por categoría y atribución de entidad cuando la solicitud no la trae (regla SINTÉTICA ya probada) | negocio | P1 |
| J03 | Anticipo vs gasto y entidad del viático (tms_viaticos no la tiene) | negocio | P1 |
| J06 | Qué gastos operativos TMS generan partida | negocio | P1 |
| O04 | Tratamiento de gastos no deducibles y validación del cuadre de IVA por Contabilidad | negocio | P1 |
| O09 | Aprobación de A+B1 por la administración (NO APROBADO hoy) | negocio | P0 |
| Q02 | Qué gastos de TMS/Flota generan partida | negocio | P1 |
| Q03 | Consumo vs factura del proveedor y redondeo en combustibles | negocio | P1 |
| Q04 | Método de costeo y facturación de canecas; la venta queda BLOQUEADA hasta decidir FEL/costeo | negocio | P1 |
| Q06 | Qué operaciones de Compras/Reciclaje/Tarimas generan partida | negocio | P2 |
| R03 | Decisión transversal de permisos por entidad fiscal individual (#555) | negocio | P0 |
| R12 | De 39 fallas heredadas quedan 2 (src/lib/compras/contratos.test.ts y requerimiento-ui.test.ts): guardas que comparan contra el commit base aebfdc1e y fallan porque desde entonces hay migraciones SQL y cambios de RRHH/portales de otros trabajos. Requieren ratificar la NUEVA base de referencia; no se debilitan ni se borran | negocio | P1 |

Casos que bloquean más cosas: **A10/D13** (IVA y redondeo: el motor usa valores SINTÉTICOS, ninguna tasa está aprobada), **A14/R03** (segregación de funciones y permisos por entidad), **O09** (aprobación de A+B1: hoy NO APROBADO), **D03** (facturación consolidada), **E09** (formato del estado de cuenta) y **A08** (numeraciones).

Hallazgos de CONSOL-19 que requieren decisión (no se resolvieron para no inventar política):
- **Factura emitida sin certificar:** la emisión local no exige FEL y la partida contable de laboratorio solo nace con la certificación (NO_APLICA). La cartera de CxC sí muestra la factura (saldo = total) pero el Mayor de Clientes no se mueve hasta certificar. Falta decidir si Facturación debe poder emitir sin certificar y cómo se concilia ese desfase.
- **Retro-fechado de una versión fiscal abierta (observado en el código de autorización; ninguna prueba lo ejerce):** una versión sin fecha final puede iniciar antes de hoy y recorta la vigencia de la anterior (los documentos ya registrados conservan su regla aplicada). Falta decidir si debe bloquearse por la fecha del último documento aplicado.
- **Guardas de Compras con base histórica (R12):** `contratos.test.ts` y `requerimiento-ui.test.ts` comparan contra el commit `aebfdc1e` y fallan por migraciones SQL y cambios de RRHH/portales posteriores. Hay que ratificar la nueva base; no se debilitaron.
- **Notas de crédito/débito:** solo asientan en el Mayor con la bandera de laboratorio de notas contables; sin ella solo mueven la cartera.

## 2. Homologación pendiente (13)

| ID | Qué falta | Quién | Prioridad |
|---|---|---|---|
| A07 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P3 |
| A12 | Homologar clientes de Milenium con el catálogo (comparación por NIT) cuando existan los datos neutros; decidir autorización fiscal por entidad para clientes | negocio+datos | P0 |
| A13 | Homologar proveedores (código, NIT, cuentas, duplicados) cuando existan los datos neutros | datos | P0 |
| E02 | Homologar tramos de antigüedad con Contabilidad | negocio | P0 |
| L01 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P3 |
| M02 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P3 |
| N09 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P0 |
| O06 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P1 |
| P01 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P1 |
| P03 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P1 |
| P05 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P1 |
| R08 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P1 |
| R09 | Levantar evidencia con la administración/otras empresas (no es programación) | datos | P0 |

**R08 (rendimiento con el volumen real de Milenium) sigue SIN homologar:** E01/R05 midió 5,000 facturas sintéticas (≤ 165 ms por consulta en MariaDB 11.8.9 de CI), pero el volumen real de Milenium no se conoce y el escenario usa una sola entidad emisora.

## 3. Dependencias externas (8)

| ID | Qué falta | Quién | Prioridad |
|---|---|---|---|
| D06 | Proveedor FEL real (INFILE): documentación y sandbox | externa | P0 |
| D07 | Adaptador INFILE: bloqueado hasta recibir documentación y sandbox | externa | P0 |
| D09 | Factura especial (FESP): requiere certificador real | externa | P1 |
| D10 | Anulación fiscal FEL real; la simulada ya está acreditada en laboratorio | externa | P0 |
| D22 | PDF oficial del DTE emitido por el certificador | externa | P0 |
| O03 | Formato oficial vigente de ASISTE LIBROS de la SAT | externa | P0 |
| R01 | PR #708 (límite de intentos de login) de Codex abierto | externa | P0 |
| R10 | Confirmar versión de MariaDB y privilegio TRIGGER del hosting | externa | P0 |

## 4. Migraciones postergadas (14) — no autorizadas

| ID | Qué falta | Quién | Prioridad |
|---|---|---|---|
| B01 | Importar las 658 cuentas por entidad (requiere extracción DBF y autorización) | migración | P0 |
| B16 | Saldos iniciales requieren datos históricos/migración real (no autorizada) | migración | P0 |
| F12 | Histórico cont_cxp legado | migración | P1 |
| G02 | Saldos iniciales bancarios requieren migración real (no autorizada) | migración | P0 |
| O08 | Preservar f61 y XML (depende de migración histórica) | migración | P0 |
| S01 | Extracción DBF | migración | P0 |
| S02 | Depende de migración histórica | migración | P0 |
| S03 | Saldos y apertura 2027 | migración | P0 |
| S04 | CxC/CxP abiertas históricas | migración | P0 |
| S05 | Depende de migración histórica | migración | P0 |
| S06 | Partidas históricas | migración | P1 |
| S07 | XML FEL históricos de f61 | migración | P0 |
| S08 | Depende de migración histórica | migración | P0 |
| S09 | Paralelo y control de doble facturación | migración | P0 |

## 5. Fuera del alcance activo (6)

| ID | Qué falta | Quién | Prioridad |
|---|---|---|---|
| B04 | Ventas, cobros, pagos, compras y bancos ya tienen partida idempotente acreditada (f8, consolidado, recorridos CxP). El evento de PLANILLA depende de RRHH/SKAS, que no se inicia | SKAS | P0 |
| P02 | Obligaciones con colaboradores: depende de SKAS | SKAS | P1 |
| P04 | Conciliación de planilla: depende de SKAS | SKAS | P1 |
| P06 | RRHH/SKAS (no se inicia) | SKAS | P0 |
| Q05 | RRHH/SKAS (no se inicia) | SKAS | P1 |
| R11 | UAT con usuarios reales: fase posterior | usuarios | P0 |

