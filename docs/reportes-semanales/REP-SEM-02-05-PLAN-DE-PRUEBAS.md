# REP-SEM-02 · 05 — Plan de pruebas

Distingue siempre: **EJECUTADO** (con evidencia aquí), **DISEÑADO** (a implementar con el código) y **PENDIENTE** (requiere entorno que no hay). Nada de esto es aprobación de producción.

## 1. Entornos
| Entorno | Uso | Estado |
|---|---|---|
| MariaDB desechable local (10.11.14, socket en `/tmp`, sin red) | Pruebas de BD de este borrador | **Usado** |
| MariaDB **11.8.9** desechable | Objetivo oficial de la matriz de pruebas | **PENDIENTE**: no disponible en este entorno (el paquete del sistema es 10.11). Las pruebas son idénticas y deben re-ejecutarse allí; `WITHOUT OVERLAPS` y columnas generadas `PERSISTENT` existen desde 10.5, pero **no** se afirma compatibilidad con 11.8.9 hasta correrlas |
| Laboratorios activos / bases reales | — | **Prohibido** (el script se niega si la base no se llama `rep_test*`) |

## 2. Pruebas de BD ejecutadas (`borrador-sql/REP-SEM-02-002-pruebas-db.sh`)
Resultado en MariaDB 10.11.14: **35 OK, 0 fallas**, con el modelo cargado dos veces seguidas (idempotencia del DDL) y tablas `fact_*`/`tms_*`/`cont_*` reducidas a stubs (columnas e índices que importan; no son el esquema real).

| Grupo | Qué demuestra |
|---|---|
| T1a–f | Viaje único vigente; el mismo viaje en otro reporte → 1062; retirar conserva historial; reingresar tras retirar; varias líneas retiradas del mismo viaje coexisten |
| T2a–d | Aislamiento por empresa: línea↔plan, reporte↔cliente, reporte↔plantilla, reporte↔entidad (FK compuesta, 1452) |
| T3a–i | Vigencias: contiguas OK, traslape → 1062, otro tamaño/modo no traslapa, monto 0 → 4025, resolución por fecha (1 320 → 1 425), cierre por `UPDATE` y apertura contigua, reapertura del traslape rechazada |
| T4a–f | `CHECK`: ajuste sin marca, retiro sin motivo, manual sin ajuste, aprobado sin huella, anulado sin motivo, período invertido |
| T5a–c | Idempotencia: misma clave en la empresa → 1062; misma clave en otra empresa independiente; operación duplicada |
| T6a–c | Procedencia: un vínculo vigente por línea; cerrar y revincular |
| T7a–b | 15 carreras de dos sesiones por el mismo viaje (READ COMMITTED + `FOR UPDATE` en el plan): exactamente una línea vigente cada vez, 0 deadlocks |
| T8 | 10 inserciones de tarifas traslapadas simultáneas: una sola vigente cada vez |
| T9 | 10 pares «facturación»/«reporte» con lotes traslapados bloqueando `tms_planes_viaje` en id ascendente: 0 deadlocks |

**Límites honestos de esta evidencia:** simulan el patrón de bloqueo de `crearFactura` con SQL directo, no ejecutan el servicio real; usan sesiones de cliente `mariadb`, no el pool de 15 de la aplicación; y 10–15 repeticiones no demuestran ausencia de deadlocks, solo la ausencia de los ciclos previstos. Las consultas V1–V6 de 02 §5 se comprobaron solo en sintaxis y con datos mínimos.

## 3. Pruebas de BD diseñadas (a añadir con el código)
1. **Doble facturación real**: dos llamadas simultáneas a `crearFactura` y a `prepararFacturacion` con un viaje en común → una factura, la otra `VIAJE_YA_VINCULADO`/`VIAJE_FACTURADO`.
2. **Anular factura** durante `prepararFacturacion` de otra línea del mismo reporte → sin deadlock; estados derivados correctos tras ambas.
3. **Vigencias con servicio**: `cerrarYAbrirTarifa` concurrente ×N → una gana, las demás `TARIFA_TRASLAPADA`; las líneas existentes conservan su `tarifa_id`.
4. **Recalcular durante cambio de tarifa**: la línea toma exactamente una de las dos tarifas, nunca un monto mixto.
5. **Aislamiento con datos de dos empresas** para cada endpoint de lectura y escritura (id de otra empresa → 404); `tms_plan_paradas` por plan.
6. **Reconciliación**: simular las cuatro salidas de 01 §9 (todo en una factura, ninguno, mezcla, factura ajena) y comprobar idempotencia (ejecutar dos veces = mismo estado).
7. **Estados derivados**: tabla de verdad línea/reporte (sin facturar, parcial, total, anulada, borrador editado, facturado fuera de reporte).
8. **Volumen**: 5 000 líneas por reporte de prueba; plan de ejecución de `obtenerReporte` y `candidatos` con `EXPLAIN` sin recorridos completos.

## 4. Pruebas de servicio y seguridad (diseñadas; Vitest, patrón de `solicitudes-cliente-operaciones.test.ts`)
- **COMMIT incierto**: conexión simulada cuyo `commit` rechaza → el error se marca sin reintento, la conexión se destruye, el resultado es `OPERACION_INCIERTA`; con `rollback` fallido se conserva el error original y se descarta la conexión.
- **Sin adquisición anidada**: espía del pool que falla si hay más de una conexión viva por solicitud en `prepararFacturacion`/`registrarResultadoFacturacion`.
- **Idempotencia HTTP**: misma clave + mismo cuerpo = misma respuesta; misma clave + otro cuerpo = 409.
- **Permisos** (matriz 04 §6) incluyendo Admin sin fila en acciones no exentas.
- **Datos no confiables**: el cuerpo con `empresaId`, totales o `montoCalculado` se ignora o rechaza.
- **Cálculo**: `decimal.js` — km × tarifa con 4 decimales, redondeo por línea, suma de líneas redondeadas; casos del Excel (9.37 × 625 = 5 856.25; 1 320 fijo; 8.37 detectado como diferencia contra la tarifa vigente) como **fixtures sintéticos**, sin cargar los Excel originales al repositorio.
- **Contrato con facturación**: construir `DatosFactura` desde líneas de reporte y validar con el mismo esquema `zod`/tipos de `entrada-fact4.ts`; la prueba debe fallar si cambia la forma (alerta temprana por cambios de Milenium).

## 5. Criterios de aceptación por fase

| Fase | Se acepta si |
|---|---|
| F1 SQL | Preflight/verify definitivos revisados; carga doble sin error en **11.8.9**; los 35+ casos pasan allí |
| F2 lectura de candidatos | Pruebas de aislamiento y de exclusión de viajes ya incluidos/facturados; sin bloqueos |
| F3 generación | Idempotencia; viaje duplicado → 409; transacción única |
| F4 edición | Original/ajuste/usuario/motivo/fecha en cada cambio; versión obsoleta → 409 |
| F5 plantillas/exportación | Exportes reproducen los datos de un reporte sintético; sin montos sin permiso |
| F6 revisión/aprobación | Reglas de 01 §4; huella y total congelados; acuses |
| F7a facturación (tarifa fija) | Tres pasos de 01 §9 con las cuatro salidas de reconciliación probadas; cero facturación paralela |
| F8 control/CxC | Estados derivados correctos contra `fact_*`; sin escritura en CxC |

## 6. Pruebas de contrato para detectar cambios de Milenium
Tres pruebas de solo lectura que se ejecutan en CI cuando Milenium se integre: (a) forma de `DatosFactura`, (b) columnas de `fact_factura_viajes` y su `UNIQUE(plan_id)`, (c) firma de lectura de saldos de CxC. Fallar aquí significa «actualizar el adaptador», no «romper la funcionalidad».

## 7. Cómo repetir las pruebas de este borrador
```
# base DESECHABLE (nunca real); la base debe llamarse rep_test*
mariadb … rep_test < borrador-sql/REP-SEM-02-000-stubs-solo-base-desechable.sql
mariadb … rep_test < borrador-sql/REP-SEM-02-001-modelo-reportes-semanales.sql
REP_DB=rep_test REP_SOCKET=/ruta/al.sock bash borrador-sql/REP-SEM-02-002-pruebas-db.sh
```
Para el objetivo oficial, ejecutar lo mismo en MariaDB 11.8.9 y adjuntar la salida a la auditoría.
