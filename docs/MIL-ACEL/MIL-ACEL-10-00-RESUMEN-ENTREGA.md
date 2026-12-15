# MIL-ACEL-10 — Integración de operaciones empresariales con Contabilidad (2026-12-15)

Todo en **laboratorio**, datos **sintéticos**, reglas **SINTÉTICAS sin aprobación de Contabilidad**; bloqueado fuera de bases marcadas como laboratorio. A+B1 sigue **NO APROBADO**. Sin migraciones reales, despliegues ni merge a main; sin tocar ramas de Codex, PriceSmart/PR #719, RRHH ni SKAS.

## 1–2. Clasificación y adaptadores (`src/lib/contabilidad/operaciones/`)

Solo los **hechos económicos** se contabilizan, uno por documento, y solo si Contabilidad habilita el tipo en la entidad (`cont_op_habilitadas`, B1 de aprobación).

| Punto de conexión | Clase | ¿Partida? |
|---|---|---|
| Solicitud de compra / compra autorizada | administrativo / reserva | No |
| Recepción de bien aceptado | económico | Sí (`OP_COMPRA_RECEPCION`) |
| Recepción de servicio, rechazos | sin política | No |
| Documento del proveedor, factura de combustible | obligación CxP (Codex) | No aquí |
| Solicitud de fondos pendiente/autorizada/rechazada | solicitud / reserva | No |
| Solicitud de fondos **liquidada** | económico | Sí (`OP_FONDO_LIQUIDADO`) |
| Viático programado/autorizado | reserva | No |
| Viático entregado | efectivo (Tesorería) | No aquí |
| Viático / requerimiento **liquidado** | económico | Sí |
| Gasto operativo TMS, vale/consumo de combustible, movimientos de canecas, liquidación de viaje | administrativo | No |
| Recepción de canecas confirmada | económico (costo de la capa) | Sí |
| Venta de canecas | bloqueada por decisión (FEL/costeo) | No |
| Depreciación mensual, baja de activo | económico | Sí (reglas aprobadas solo para laboratorio) |

Decisiones **no tomadas** (se rechazan con código, no se asumen): atribución de entidad cuando la fuente no la trae (`ENTIDAD_NO_ATRIBUIDA`, requiere confirmación explícita), cuenta por categoría, anticipo vs gasto de viáticos, política de servicios, costeo de canecas, redondeo 6→2 decimales (`REDONDEO_NO_DEFINIDO`), método de depreciación y mes de baja.

## 3. Motor: lo acreditado (16 pruebas MariaDB `operaciones.db.test.ts`, 85 comprobaciones de navegador)

Idempotencia (8 solicitudes paralelas → 1 evento; cambio del documento → `EVENTO_DISTINTO`); un asiento por hecho económico; reversos (uno por evento, copia de centros, no se recontabiliza); autorización fiscal B1 (consulta/gestión/aprobación; sin autorización no se revela ni el estado del documento); aislamiento por entidad y empresa; períodos cerrados rechazados con **rollback integral** (sin evento, asiento, atribución ni asignación); centros de costo (inactivo/ajeno rechazado); importes y moneda (cero, redondeo, USD, sin costo); trazabilidad; orden global de bloqueos respetado (documento → ámbito → atribución…). Corrección descubierta: el reverso tomaba la atribución antes del ámbito (riesgo de interbloqueo) y la contabilización respondía el estado del documento antes de validar B1; ambos corregidos y con prueba.

## 1. Compras (trazabilidad, solo lectura)

`GET /contabilidad/operaciones/compras/trazabilidad?linea=` recorre 7 etapas: solicitud → autorizada → recepción → contabilización de la recepción → documento del proveedor → obligación CxP → Tesorería. La obligación la escribe **Codex**; contrato en `MIL-ACEL-10-06-CONTRATO-COMPRAS-CXP-PARA-CODEX.md`. La prueba emula esa obligación con el mismo motor: un solo cargo a gasto en toda la cadena y «recepciones por facturar» en cero.

## 4. Activos fijos

Contabilización de depreciación (delta exacto por mes, idempotente, nueva revisión solo tras reverso), baja con tres variantes, y **conciliación registro ↔ Mayor** (costo y depreciación acumulada) que llega a cero. La aprobación de la regla es «solo laboratorio» (B1 de aprobación) y no crea reglas contables APROBADAS; editar la regla retira la aprobación. Registro, traslados, mejoras, historial y reportes ya existían (MIL-ACEL-09).

## 5. Presupuestos

Comparativos por cuenta, período, centro de costo y entidad fiscal (solo entidades con B1 de consulta; el resto solo se cuenta), variación absoluta y porcentual exactas, CSV. Informativo: superar el presupuesto no bloquea ninguna operación (probado).

## 7. Recorrido funcional (Playwright, MariaDB, en CI)

UI → habilitar → contabilizar con centro → **estado de resultados y balance** (`estados/vivo`): +800.00 de gasto y pasivo, balance cuadrado → errores visibles con rollback → concurrencia HTTP (6 solicitudes, 4 reversos) → reverso desde la UI → recarga y persistencia → permisos 403 (consulta, gestión sin aprobación, sin autorización fiscal, entidad ajena) → depreciación mensual → conciliación en cero → variaciones, CSV y comparativo por entidad.

## 8. Matriz (195 filas; dimensiones separadas)

| Dimensión | Antes | Ahora |
|---|---|---|
| Implementación (laboratorio o producción) | 104 (53.3 %) | **107 (54.9 %)** — suben C03, C12, Q04 |
| Implementación completa | 28 (14.4 %) | 28 (14.4 %) — no sube |
| Verificación técnica | 104 | 107 |
| Integración efectiva | 24 (12.3 %) | 24 (12.3 %) — no sube |
| Homologación / aprobación / producción | 0 | 0 |

Reforzadas sin cambiar de clase (código + pruebas): B04, J02, J03, K01, K02, M01. Clasificadas sin adaptador por decisión pendiente: J06, Q03. **Las filas no suben por reglas sintéticas: no hay integración efectiva hasta que Contabilidad apruebe las reglas, Codex escriba la obligación CxP y exista homologación.**

Dependencias externas: CxP anticipos y `CXP_OBLIGACION` (Codex); formatos de Milenium; ASISTE LIBROS; decisiones de negocio listadas arriba.
