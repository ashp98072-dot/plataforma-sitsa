# REP-SEM-02 · 01 — Diseño definitivo (propuesto para auditoría)

## 1. Alcance y límites
Motor de **reportes de servicios por cliente y período** sobre Programación, con revisión, exportación y vínculo a facturas existentes. Fuera de alcance: un segundo módulo de facturación o CxC, cualquier escritura en `tms_*`, y reglas comerciales de Quedely/Ultrus en código.

Flujo: `Programación → Reporte (BORRADOR → EN_REVISION → APROBADO) → [facturación existente FACT-4] → [CxC existente]`.

## 2. Configurabilidad (nada específico de cliente en código)

| Aspecto | Mecanismo |
|---|---|
| Rango de fechas | Cualquier rango ≤ 62 días (`CHECK` en BD). El «semana» es solo una plantilla |
| Período por cliente | `rep_plantillas.periodo_tipo` + `dias_esperados` (máscara; solo advierte, no bloquea) |
| Tarifas fija / por km / manual autorizado | `modo_calculo` por línea; `rep_tarifas` con vigencia; manual exige permiso y motivo |
| IVA | `iva_tratamiento` = `INCLUIDO` \| `AGREGADO` \| `POR_LINEA` (defecto: nunca se asume). La validación fiscal final es la de FACT-4 al facturar |
| Categorías de servicio | `rep_categorias_servicio` + `rep_plantilla_categorias`; `exige_categoria` |
| Evidencias por cliente | `rep_plantilla_requisitos` (tipo, obligatorio, bloquea en APROBACION o FACTURACION) |
| Tamaño de vehículo | `tamano_sugerido` copiado de Programación/Flota; `tamano_codigo` ajustable con permiso y rastro |
| Entidades fiscales | Solo las de `rep_plantilla_entidades` (FK compuesta a `cont_entidades`) y que además cumplan el puerto de autorización fiscal (04 §4) |
| Columnas/formato de exportación | `columnas_json`, `formato_exportacion` |

Las plantillas son **versionadas e inmutables** una vez `VIGENTE`; un reporte apunta a una versión concreta. Quedely y Ultrus se cargan como **datos** de plantilla, no como código.

## 3. Principio de datos: copia, nunca escritura de vuelta
Al incorporar un viaje se copia una **fotografía** (`origen_*`/`*_origen`: código, fecha, estado, placa, piloto, auxiliar, ruta, origen, destino, paradas, km de Flota, tamaño sugerido). Lo comercial vive aparte (`puntos_final`, `km_final`, `tamano_codigo`, `categoria_id`, `monto_final`…). Cada cambio crea una fila inmutable en `rep_linea_ajustes` (campo, anterior, nuevo, motivo, usuario, fecha, autorizador). Ninguna consulta de escritura del módulo referencia `tms_*` ni `flota_*`.

## 4. Borradores durante la semana
- Un reporte **BORRADOR** admite viajes en cualquier estado salvo `Cancelado`. Cada línea guarda `estado_viaje` y se muestra el estado real con distintivo (p. ej. «Programado», «En ruta», «Cerrado»).
- `sincronizar` (explícito, nunca automático) vuelve a leer Programación y muestra el **diff** por línea; no pisa ajustes comerciales (los marca «desfasada»).
- **EN_REVISION** admite viajes no cerrados (para revisión anticipada).
- **APROBAR** exige: todas las líneas vigentes con viaje `Cerrado` y mismo cliente/empresa, moneda GTQ, requisitos de evidencia con `bloquea_en = APROBACION` cumplidos, categoría/tamaño si la plantilla los exige, y que el re-sincronizado no tenga diferencias sin aceptar (cada diferencia aceptada queda en el rastro). Es una condición de diseño, no una regla comercial inventada: evita aprobar lo que luego FACT rechazaría.
- **FACTURAR** vuelve a evaluar la facturabilidad con las reglas de facturación vigentes; nada de lo anterior sustituye esa evaluación.

## 5. Concurrencia y orden de bloqueos

### 5.1 Hallazgos de los servicios existentes (en `main`)
- `crearFactura` usa una conexión, `READ COMMITTED` (por un deadlock real documentado en el código, causado por bloqueos de hueco en `UNIQUE(plan_id)`), bloquea cada viaje `FOR UPDATE` en **id ascendente** y después consulta `fact_factura_viajes` por `plan_id`.
- `anularFactura` bloquea factura → pagos → aplicaciones y mueve líneas a `fact_factura_viajes_anuladas`.
- La conexión se descarta (`destroy`) si el rollback falla.

### 5.2 Orden global propuesto para el módulo (compatible)
1. `rep_reportes` (cabecera, por id)
2. `tms_planes_viaje` (id **ascendente**, igual que facturación)
3. `rep_reporte_lineas` / consultas de `fact_factura_viajes` (por `plan_id` ascendente)
4. `rep_linea_ajustes`, `rep_linea_facturas`, `rep_operaciones` (inserciones)

Ninguna operación de REP-SEM toma un bloqueo de fila sobre `fact_*`; solo lecturas sin bloqueo. Facturación no toma la cabecera `rep_reportes`. Por lo tanto el único recurso compartido son las filas de `tms_planes_viaje`, tomadas en el mismo orden por ambos lados → sin ciclo posible. **Prueba T9**: 10 pares reporte/facturación con lotes traslapados, 0 deadlocks.

### 5.3 Reglas
- `READ COMMITTED` en operaciones que insertan sobre `UNIQUE` (misma razón que `crearFactura`).
- **Una conexión por solicitud en cada instante**: sin adquisiciones anidadas, pool de 15 sin cambios. Ningún servicio de REP-SEM se invoca dentro de una transacción de otro módulo, ni invoca `programacion-import.ts`/`programacion-lote.ts` (que conservan la deuda de adquisición anidada ya transferida).
- Escrituras de línea con **versión de fila** (`version_fila`): `UPDATE … WHERE id=? AND version_fila=?`; 0 filas afectadas → 409 `VERSION_OBSOLETA`.
- El `UNIQUE(plan_vigente_id)` es la garantía final; los `FOR UPDATE` reducen contención y dan mensajes claros.

## 6. Estados calculados, facturación parcial y consolidada

### 6.1 Qué se guarda y qué se deriva
Guardado: `rep_reportes.estado` (flujo: BORRADOR, EN_REVISION, APROBADO, ANULADO). **Derivado, nunca guardado**: facturación y cobro.

Estado de **línea** (vigente) — a partir de `fact_factura_viajes` (única fuente de «facturado»):
- `SIN_FACTURAR`: no hay fila en `fact_factura_viajes` para su `plan_id`.
- `FACTURADA`: hay fila y un vínculo vigente en `rep_linea_facturas` con la misma factura.
- `FACTURADA_FUERA_DE_REPORTE`: hay fila sin vínculo vigente (alguien facturó el viaje por el flujo normal): se muestra como alerta, **nunca** se corrige sola.
- `DIFERENCIA_MONTO`: `fact_factura_viajes.monto_asignado ≠ monto_final` (para conciliar).
Reutiliza `derivarEstadoFacturacion` / `derivarEstadoCobro` de `reportes-viajes.ts` para la presentación por viaje.

Estado de **reporte**: `SIN_FACTURAR` (0 líneas facturadas), `PARCIAL`, `FACTURADO` (todas). **Pendiente de facturar** = reporte `APROBADO` con líneas `SIN_FACTURAR`. **Pendiente de cobrar** = facturas vinculadas con saldo > 0, calculado por el puerto de lectura de CxC (03 §5.2); no se duplican pagos ni aplicaciones.

### 6.2 Parcial y consolidada
- **Parcial**: se eligen líneas concretas; cada línea tiene a lo sumo un vínculo vigente (`UNIQUE(linea_vigente_id)`). Un reporte puede terminar en varias facturas.
- **Consolidada**: una factura puede tomar líneas de varios reportes **del mismo cliente y misma entidad emisora** (regla de validación de aplicación; la BD no la expresa). FACT-4 ya agrupa viajes en líneas de factura.
- **Correcciones**: no se edita una línea facturada. Se anula la factura por el flujo existente; las líneas vuelven a `SIN_FACTURAR` por derivación, y el reporte (si hace falta) se devuelve a borrador solo respecto de líneas libres.

### 6.3 Anulación parcial de relaciones
La verdad del estado no depende de `rep_linea_facturas`; esta solo guarda procedencia. Casos:
1. Factura en **Borrador** a la que se le quita un viaje (`actualizarFacturaBorrador`): desaparece la fila de `fact_factura_viajes` → la línea vuelve a `SIN_FACTURAR` de inmediato; el vínculo quedó huérfano y la **reconciliación** lo cierra (`vigente=0`, motivo «viaje retirado de la factura»).
2. Factura **anulada**: se borran sus líneas activas (comportamiento existente) → todas sus líneas vuelven a `SIN_FACTURAR`; reconciliación cierra los vínculos en bloque.
3. REP-SEM **no** edita ni anula facturas. Si un usuario quiere retirar una línea del reporte ya vinculada a una factura vigente, el sistema lo impide (ver §6.2).
La reconciliación es idempotente, por empresa, acotada (lotes) y puede ejecutarse a demanda; no es necesaria para la corrección de los estados.

## 7. Recurrentes legítimas vs duplicados

| Situación | Tratamiento |
|---|---|
| **Duplicado duro**: el mismo viaje (`plan_id`) en dos líneas vigentes de cualquier reporte | Imposible: `UNIQUE(plan_vigente_id)` (prueba T1, T7) |
| **Recurrente legítima**: misma ruta/placa/km cada día o cada semana (viajes distintos) | Permitida; cada ocurrencia es un `plan_id` distinto |
| **Contenido idéntico** (huella normalizada, sin fechas ni ids, igual a un reporte previo del mismo cliente) | Advertencia al aprobar; requiere acuse con motivo (queda en `advertencias_json`) |
| **Km idéntico repetido** en modo `POR_KM` entre períodos consecutivos para la misma placa/ruta | Advertencia por línea; no bloquea |
| **Semana sin viajes** (como la pre-llenada del 7–11 dic) | No se puede generar: un reporte sin líneas vigentes no se aprueba |
| **Fechas fuera del período** (errores de mes/año del Excel) | Imposible: la línea toma su fecha de Programación y se valida contra el rango; las fechas del Excel no se capturan a mano |

## 8. Compatibilidad con FACT-4 (hallazgos)
Contrato verificado de `crearFactura`:
- Entrada `planes: [{planId, montoAsignado?, precioIncluyeIva}]` y, en FACT-4, `lineas: [{planIds[], cantidad, descripcion (≤500), precioUnitario, clasificacion, precioIncluyeIva}]`, entidad, condición de pago, retención. El servidor **recalcula** totales; el cliente nunca los impone.
- `evaluarPlanFacturable` exige: mismo cliente TMS, estado `Cerrado`, sin factura vigente, moneda GTQ, **`tarifa_comercial > 0`**, ruta o destino identificable.

Consecuencias para REP-SEM:
- **Montos del reporte → FACT-4**: se pasan como `precioUnitario` por línea (uno por viaje o agrupados) y `montoAsignado` por plan. Funciona sin cambios **si el viaje tiene `tarifa_comercial > 0`** (el reporte puede asignar un monto distinto; FACT deja constancia «tarifa_comercial Q… → monto_asignado Q…»).
- **CI-FACT-1 (bloqueante de F7b)**: un viaje cobrado por km o con monto manual puede tener `tarifa_comercial` nula o 0 y hoy es **no facturable**. REP-SEM no puede ni debe escribir `tarifa_comercial` (es Programación). Opciones para decidir con quien desarrolla facturación (Codex): (a) permitir a un llamador interno autorizado aportar un monto aprobado que sustituya a `tarifa_comercial` en esa validación; (b) que Programación fije `tarifa_comercial` por su propio flujo antes de facturar. Hasta decidirlo, **F7a** (rutas de tarifa fija con `tarifa_comercial` válida) es posible y **F7b** (por km/manual) queda bloqueada. No se implementa nada en facturación ahora.
- Moneda: solo GTQ; el reporte rechaza otras.
- Retención de IVA, condición de pago y entidad: las decide quien factura en la pantalla de facturación existente; REP-SEM no las fija.

## 9. Operación multi-paso: facturar desde reportes (sin facturación paralela, sin anidamiento)
Tres transacciones **secuenciales**, cada una con su propia conexión liberada antes de la siguiente:

1. **T-A (REP)**, `READ COMMITTED`: bloquear cabecera `FOR UPDATE` → exigir `APROBADO` y permisos → bloquear las líneas elegidas (id asc) → leer (sin bloquear) `fact_factura_viajes` para esos `plan_id` → validar misma empresa/cliente/entidad → insertar `rep_operaciones` (`FACTURAR`, clave, huella, `plan_ids_json`, estado `PENDIENTE`) → COMMIT. Efecto externo: ninguno.
2. **Llamada al servicio existente** `crearFactura` (su propia transacción), **fuera** de toda transacción REP.
3. **T-C (REP)**: si `ok` → insertar `rep_linea_facturas` y marcar la operación `COMPLETADA`; si falla definitivamente (`ok:false`, p. ej. 409) → `FALLIDA` con código; si lanza excepción o el resultado es incierto → `INCIERTA`.

**COMMIT incierto / caída entre pasos**: nunca se reintenta a ciegas. Reconciliación idempotente: para cada operación `PENDIENTE`/`INCIERTA` se consulta `fact_factura_viajes` por los `plan_id` declarados:
- todos presentes en **una** misma factura de la misma empresa y cliente, con montos coincidentes → completar vínculos y marcar `COMPLETADA`;
- ninguno presente → marcar `FALLIDA` (la clave queda consumida; un nuevo intento usa clave nueva);
- mezcla o factura ajena → `INCIERTA` con alerta para revisión humana, sin tocar nada.

Esto añade idempotencia del lado REP; `crearFactura` no tiene clave de envío propia, y su `UNIQUE(plan_id)` impide que una repetición cree doble factura de un viaje.

## 10. Recuperación de viajes desde Programación (lectura)
Una sola consulta de solo lectura, una conexión, sin `FOR UPDATE`, paginada (≤ 500), siempre `p.empresa_id = sesión`:
- Candidatos: `tms_planes_viaje p` con `p.empresa_id=?`, `p.cliente_id = cliente_tms_id`, `p.fecha_plan BETWEEN ? AND ?`, estado ≠ `Cancelado`.
- Enriquecimiento: placa (`tms_unidades` o `unidad_externa_placa`), piloto/auxiliar (`tms_personal` o `piloto_externo_nombre`), paradas (`tms_plan_paradas` **unido al plan**, porque no tiene `empresa_id`), km (`flota_viajes` por `plan_id` vía `calcularKmRecorridos`), `vehiculo_solicitado_nombre` como tamaño sugerido, `tarifa_comercial`.
- Marcado de exclusión: `LEFT JOIN rep_reporte_lineas l ON l.plan_vigente_id = p.id` (ya incluido en el reporte N) y `LEFT JOIN fact_factura_viajes` (ya facturado).
- Estado de km faltante o sin marcaje → línea con `km_origen NULL` y advertencia «km requerido» si el modo es `POR_KM`.
- Reutilizar la lógica de `reportes-viajes.ts` (km y estados) en vez de reimplementarla.

## 11. Seguridad (resumen; detalle en 04)
Empresa y usuario siempre de la sesión; permisos individuales por acción; Admin **no** exento en acciones con montos; exportaciones con montos auditadas; montos/NIT fuera de logs; FKs compuestas de aislamiento en BD; autorización fiscal individual por entidad mediante un puerto sustituible.

## 12. Ahora no se hace (a propósito)
Ninguna migración ejecutada, ningún endpoint, ninguna pantalla, ningún cambio en facturación/CxC/Programación, ninguna importación de código de Milenium o PriceSmart.
