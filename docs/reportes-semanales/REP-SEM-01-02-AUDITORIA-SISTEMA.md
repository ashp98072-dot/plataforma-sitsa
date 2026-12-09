# REP-SEM-01 · 02 — Auditoría del sistema existente

Base auditada: `main` en `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf` (solo lectura).
Ramas consolidadas (PriceSmart y Milenium) revisadas **solo en lectura** para dependencias; no se importó código.
Alcance: no se repiten las auditorías generales de PriceSmart.

## 1. Inventario por área

| Área | Qué existe en `main` | Archivos / tablas principales |
|---|---|---|
| Programación TMS | Planes de viaje con paradas; estados (`Cerrado` es el estado facturable); importación Excel de planes | `tms_planes_viaje`, `tms_plan_paradas` (sin `empresa_id`: aislamiento vía plan), `src/lib/tms/paradas.ts`, `planes-viajes-excel.ts`, `cierre-viaje.ts` |
| Clientes comerciales / fiscales | Cliente TMS puenteado a cliente comercial por `clientes.tms_cliente_id`; entidad fiscal para facturar | `clientes`, `src/lib/facturacion/contexto-factura.ts` |
| Flota, placas, pilotos, auxiliares | Vehículo, piloto y auxiliar en el plan; marcaje del piloto con km | `src/lib/flota/{schema,viajes-piloto}.ts`, `flota_viajes.km_salida/km_llegada` |
| Tarifas y cargos | Tarifa fija por ruta y tarifa comercial por plan; cargos adicionales | `tms_ruta_tarifas`, `tarifa_comercial`, `src/lib/tms/cargos-adicionales.ts` |
| Tarifa por km | Solo en cotización/costeo; **no** como tarifa comercial facturable | `src/lib/tms/cotizacion-pdf.ts` y módulo de cotización |
| Reportes de viaje | Reporte con `kmRecorridos` calculado | `src/lib/tms/reportes-viajes.ts` |
| Liquidación de ruta | Liquidación del viaje (costos/pago al piloto, no la «hoja firmada» del cliente) | `src/lib/tms/liquidacion-viaje*.ts`, `resumen-liquidacion.ts`, `tms_viaje_liquidaciones` |
| Evidencias | Evidencias del viaje cargadas por el piloto | `src/lib/flota/viaje-evidencias.ts` |
| Facturación | Facturas, líneas libres (FACT-4) con IVA por línea, retención de IVA del cliente 0/15/30, anulación con historial, recálculo en servidor | `fact_facturas`, `fact_factura_viajes`, `fact_factura_viajes_anuladas`, `facturas.ts`, `borrador-calculo.ts`, `lineas-factura.ts`, `entrada-fact4.ts`, `impuestos.ts` (IVA 12 %) |
| CxC | Pagos, cobros multifactura con idempotencia | `fact_pagos`, `fact_cobros`, `fact_cobro_aplicaciones`, `cobros.ts`, `cuentas-por-cobrar.ts` |
| Exportaciones | Excel (exceljs) y PDF (pdfkit, pdf-lib); encabezado documental común | `documentos-encabezado.ts`, `planes-viajes-excel.ts` |
| Permisos y empresa | Guardas `requireTenant*` y catálogo de permisos | `src/lib/tenant.ts`, `src/lib/permisos-catalogo.ts` |
| Idempotencia | Clave de envío única por empresa + huella de contenido | `src/lib/idempotencia/clave-envio.ts` |

## 2. Regla actual de «viaje facturable»
`evaluarPlanFacturable` (`borrador-calculo.ts`): misma empresa; pertenece al cliente TMS elegido; estado `Cerrado`; no vinculado ya a otra factura (`UNIQUE plan_id` en `fact_factura_viajes`); moneda GTQ; `tarifaComercial > 0`; ruta o destino identificable. El monto por viaje puede sobrescribirse con `montoAsignado` en la línea de factura (FACT-4); el snapshot se congela en `fact_factura_viajes`.

## 3. Qué se puede reutilizar

| Necesidad REP-SEM | Reutilizar | Notas |
|---|---|---|
| Obtener viajes por cliente/fecha/empresa | Consultas de planes existentes + `reportes-viajes.ts` | Respetar `requireTenant*` |
| Km | `flota_viajes` + `kmRecorridos` | Faltan km cuando no hubo marcaje → captura manual con rastro |
| Cliente/NIT/dirección/entidad fiscal | `contexto-factura.ts` | Quedely imprime NIT y dirección |
| Impedir doble facturación | `UNIQUE(plan_id)` y anulación con historial | El reporte debe usar el mismo candado, no uno propio |
| Cálculo de IVA y retención | `calcularTotalesFactura`, `precioIncluyeIva` | Decidir base/IVA frente a «IVA incluido» de Quedely |
| Facturar un lote de viajes | Flujo FACT-4 de líneas | El reporte alimenta una factura; no la sustituye |
| Cobro | `fact_cobros` + aplicaciones | Ya hay estado por factura |
| Exportar | exceljs/pdfkit + encabezado común | Plantillas por cliente (nuevo) |
| Idempotencia | `clave-envio.ts` | Para generar, aprobar y vincular |

## 4. Brechas funcionales

1. **No existe el concepto «reporte semanal»** (cabecera + líneas + estado + período por cliente).
2. **Tarifa por km** no es una tarifa comercial facturable en `main`; `tarifa_comercial` es un monto plano por plan.
3. **Edición comercial sin tocar Programación:** hoy el monto se ajusta en la línea de factura; no hay capa intermedia que conserve el valor original y el ajustado con motivo.
4. **Ubicaciones visitadas:** `tms_plan_paradas` contiene paradas, pero Quedely escribe una cadena libre de municipios; no hay equivalencia 1:1 confirmada.
5. **Tamaño de camión y categoría de servicio** (Ultrus) no tienen campo ni catálogo.
6. **Tarifas con vigencia por cliente/ruta/tamaño** (Quedely 1 320→1 425; Ultrus 2 850.45 vs 3 217.93): `tms_ruta_tarifas` no está confirmado como versionado por vigencia.
7. **Estado de reporte frente a factura y cobro:** no hay vista «semanas facturadas / pendientes por cliente», ni distinción *pendiente de facturar* vs *pendiente de cobrar*.
8. **Facturación parcial/consolidada:** el modelo actual liga plan↔factura; no hay regla definida para facturar varios reportes en una factura o parte de un reporte.
9. **Evidencia por línea exigida por el cliente** (liquidación firmada de Ultrus): hay evidencias de viaje, pero no un checklist por línea con bloqueo.
10. **Validaciones que el Excel hoy no tiene** (rango de sumas, fechas fuera de semana, semana duplicada, copia de semana previa): hay que hacerlas sistémicas.

## 5. Dependencias con las ramas consolidadas

| Rama | Qué toca | Relevancia para REP-SEM |
|---|---|---|
| `codex/milenium-integracion-consolidada` | Modifica facturación, CxC, `reportes-viajes`, `programacion-import`, `programacion-lote`; añade `finanzas-viajes.ts` y código de anticipos (`anticipos-lab.ts`, restringido a laboratorio); documentos MIL-CONT-07A. ANT-39/ANT-40 siguen abiertos allí | **Alta**: REP-SEM leerá los mismos módulos. Riesgo de conflicto en `facturas.ts`, `cuentas-por-cobrar.ts`, `reportes-viajes.ts`. El patrón `exigirAccesoTx` (permiso explícito + autorización fiscal individual, incluso administradores) es el criterio a seguir, pero **no se importa** |
| `claude/pricesmart-integracion-consolidada` (congelada) | Solicitudes de cliente, código de plan, serial por clave, vehículo solicitado, `viajes-piloto` | **Baja**: afecta cómo se originan planes de ciertos clientes; no hay que modificarla. El código de plan/serial podría servir de referencia para numerar reportes |

Regla: REP-SEM se construye sobre `main`; cualquier integración con Milenium (CxC, anticipos, entidad fiscal) se decide después de su merge y no antes.

## 6. Seguridad y concurrencia observadas (relevantes)
- Aislamiento por empresa: obligatorio vía `requireTenant*`; `tms_plan_paradas` carece de `empresa_id`, así que toda consulta por paradas debe unirse al plan y filtrar por su empresa. Posible fuga si alguien consulta paradas por id suelto.
- Idempotencia con `clave_envio` + huella: aplicable a generar reporte, aprobar, vincular a factura y anular.
- Pool de 15 conexiones: no se modifica. El diseño exige **una sola conexión por solicitud** y ninguna adquisición anidada (pendiente conocido en `programacion-import.ts` y `programacion-lote.ts`, ya transferido a la continuidad transversal; REP-SEM no debe llamar a esos módulos dentro de una transacción abierta).
- COMMIT incierto: nunca reintentar automáticamente; reconciliar por clave de idempotencia (lección PriceSmart).

## 7. Datos sensibles
Tarifas, montos y NIT son información empresarial y fiscal. Exportaciones deben exigir permiso fiscal individual; no registrar montos en logs.
