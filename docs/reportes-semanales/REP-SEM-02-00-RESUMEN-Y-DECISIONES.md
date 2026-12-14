# REP-SEM-02 · 00 — Resumen, correcciones a REP-SEM-01 y clasificación de decisiones

Parte de `97bac08db70875570066002c90419a059b6ec6f2`. **Alcance: diseño y preparación técnica.** No se implementó código de aplicación, no se ejecutó SQL en ninguna base real, no se modificaron los Excel originales ni facturas históricas, y no se tocaron PriceSmart, Milenium ni los laboratorios.

## 1. Qué contiene esta entrega

| Documento | Contenido |
|---|---|
| `REP-SEM-02-01-DISENO-DEFINITIVO.md` | Arquitectura, estados derivados, bloqueos, idempotencia, COMMIT incierto, recuperación de viajes, integración con FACT-4 |
| `REP-SEM-02-02-MODELO-DE-DATOS.md` | Tablas, restricciones, invariantes y consultas de estado |
| `REP-SEM-02-03-CONTRATOS-Y-ENDPOINTS.md` | Servicios, tipos, endpoints, códigos de error, puertos de integración |
| `REP-SEM-02-04-MATRIZ-DE-PERMISOS.md` | Permisos individuales, separación de funciones, aislamiento |
| `REP-SEM-02-05-PLAN-DE-PRUEBAS.md` | Pruebas MariaDB, concurrencia, aislamiento, vigencias, doble facturación; evidencia de lo ya ejecutado |
| `borrador-sql/` | SQL borrador 001 (no ejecutable en real), stubs y script de pruebas para base desechable |

## 2. Correcciones a REP-SEM-01 (hechos verificados en `main` `8266dac`)

Al revisar los contratos de cerca aparecieron tres imprecisiones del diseño preliminar:

1. **`tms_ruta_tarifas` sí tiene vigencia** (`vigente_desde`, `vigente_hasta`). REP-SEM-01-02 la daba por no confirmada. Lo que **no** tiene: tamaño de vehículo, modo por km, alcance por cliente (solo por ruta), ni garantía de no traslape. Por eso REP-SEM-02 propone `rep_tarifas` con vigencia verificada por la base, sin modificar `tms_ruta_tarifas`.
2. **Ya existen** `vehiculo_solicitado_perfil_id` / `vehiculo_solicitado_nombre` en `tms_planes_viaje` (tamaño sugerido desde Programación) y `tarifa_comercial` descrita como «monto realmente cobrado, editable como override». El diseño preliminar no los aprovechaba.
3. **`reportes-viajes.ts` ya deriva** estado de facturación y de cobro por viaje (`derivarEstadoFacturacion`, `derivarEstadoCobro`) y el km (`calcularKmRecorridos`). El diseño los reutiliza en vez de crear otra derivación.

Además, un hallazgo de fondo que condiciona la integración (detalle en 01 §8): `evaluarPlanFacturable` exige `tarifa_comercial > 0` por viaje, aun cuando la línea de factura lleve un monto distinto. Los viajes cobrados por km no pueden facturarse hoy sin tarifa comercial; ver **CI-FACT-1**.

## 3. Respuesta a las instrucciones de la sección 1 a 7

| Instrucción | Dónde se resuelve |
|---|---|
| Solución configurable, sin codificar Quedely/Ultrus | Plantillas, categorías, requisitos y tarifas son datos (01 §2, 02 §2) |
| Borrador durante la semana con viajes no cerrados | 01 §4 |
| No modificar Programación; conservar original/ajuste/usuario/fecha/motivo | 01 §3, `rep_linea_ajustes` |
| Unicidad sin perder historial | `plan_vigente_id` generado + UNIQUE (02 §3, prueba T1) |
| Facturación parcial/consolidada, estados calculados | 01 §6 |
| Anulación parcial de relaciones | 01 §6.3 |
| Vigencias bajo concurrencia | `WITHOUT OVERLAPS` (T3, T8) |
| Recurrentes legítimas vs duplicados | 01 §7 |
| Autorización fiscal individual e aislamiento | 04, FKs compuestas (T2) |
| Compatibilidad FACT-4 | 01 §8 y 03 §5 |
| Orden de bloqueos coherente con servicios existentes | 01 §5 (T9) |
| Sin facturación/CxC paralelos | 01 §6, 03 §5: solo procedencia + adaptador |

## 4. Clasificación de las doce decisiones de REP-SEM-01

### A. Bloquean realmente una implementación (hay que cerrarlas antes de la fase indicada)

| # | Decisión | Bloquea | Por qué |
|---|---|---|---|
| 2 | Tratamiento de IVA: incluido vs agregado, retención, base/IVA por cliente | **F7 (facturación)** y exportes con IVA | FACT-4 exige elección explícita por línea; el sistema no la infiere. El motor puede operar con `POR_LINEA` mientras no se decida |
| 10 | Entidad que factura a cada cliente | **F7** | Es dato obligatorio de la factura FACT-4; se resuelve con `rep_plantilla_entidades` pero alguien debe autorizarlo |
| 11 | Facturación parcial / consolidada / correcciones | **F7** | El modelo las soporta; falta la política (¿se permite facturar un reporte a medias? ¿consolidar clientes distintos? no) |
| 9 | ¿La «hoja de liquidación firmada» es un documento nuevo o `tms_viaje_liquidaciones`? | **F5 en adelante** solo para plantillas que la exijan | Define qué evidencia referencia `rep_linea_evidencias`. Plantillas sin requisito no se bloquean |
| — | **CI-FACT-1** (nueva): cómo facturar viajes sin `tarifa_comercial` (por km / manual) | **F7b** | Requiere cambio coordinado en facturación; ver 01 §8 |

### B. Configuraciones que Administración puede fijar después (no bloquean desarrollo)

| # | Decisión | Dónde se configura |
|---|---|---|
| 1 | Definición de semana, días hábiles, semanas parciales | `rep_plantillas.periodo_tipo`, `dias_esperados` (solo advierte) |
| 3 | Qué rutas son tarifa fija, desde cuándo, y tarifa por km | `rep_tarifas` con vigencia |
| 6 | Si el «km manual adicional» se factura | `modo_calculo` y ajuste autorizado por línea |
| 7 | Tamaño de camión (5T/10T): derivado del vehículo o del servicio | `tamano_sugerido` (Programación/Flota) + ajuste autorizado; `exige_tamano` |
| 8 | Lista de categorías de servicio (Ultrus) | `rep_categorias_servicio` + `rep_plantilla_categorias` |

### C. Regularizaciones históricas, independientes del motor

| # | Asunto | Tratamiento |
|---|---|---|
| 4 | Filas Quedely a 8.37 y las dos con costo inconsistente | Decisión comercial de Administración; no se corrige ningún Excel ni factura |
| 5 | Semana 9–13 nov ausente (la hoja trae 16–20) y semana 7–11 dic pre-llenada | Regularización manual de Administración; el sistema **evita** repetirlas por construcción (un viaje no entra dos veces; semana sin viajes no se genera) |
| 12 | Si facturas pasadas usaron totales erróneos | Auditoría contable aparte; fuera de REP-SEM |

**Consecuencia:** el motor (F1–F6) puede construirse y probarse con todas las decisiones B y C abiertas. Solo F7 (vincular a factura) espera las de la clase A.

## 5. Coordinación con Milenium (resumen)
- REP-SEM-02 no modifica `facturas.ts`, `cuentas-por-cobrar.ts`, `cobros.ts`, `reportes-viajes.ts`, `programacion-import.ts` ni `programacion-lote.ts`. Los **consume** por contratos de lectura/adaptador (03 §5).
- Añade solo tablas `rep_*` y módulos nuevos; los puntos de contacto con código en disputa se limitan a dos: `crearFactura` (adaptador) y la lectura de saldos de CxC (puerto de lectura).
- Dependencias identificadas: ver tabla en 03 §6. No se exige el merge de Milenium para F1–F6.

## 6. Verificación realizada

| Qué | Estado |
|---|---|
| SQL borrador carga dos veces sin error (idempotente) | **VERIFICADO TÉCNICAMENTE** en MariaDB 10.11.14 descartable (no 11.8.9) |
| 35 pruebas de restricciones y concurrencia de BD | **PROBADO** en esa instancia: 35 OK, 0 fallas |
| Compatibilidad con MariaDB 11.8.9 | **PENDIENTE** (no disponible en este entorno); ver 05 §7 |
| Pruebas con servicios de aplicación, FACT-4 real, permisos | **No existen**: no hay código de aplicación |
| Aprobado para producción | **No** |
