# REP-SEM-01 · 03 — Diseño preliminar

Propuesta para revisión. **Nada de esto está implementado ni aprobado.** El SQL es borrador para revisión; no se ejecuta en ninguna base.

## 1. Flujo

```
Programación (viajes cerrados) → Reporte semanal (borrador) → Revisión → Aprobado
        → Facturación (factura vinculada) → CxC (cobro)
```
Principios:
- El reporte **copia** los datos de cada viaje (snapshot) y nunca escribe en Programación. Editar un monto/km/ruta en el reporte conserva el valor original y el ajustado con motivo y usuario.
- Un viaje solo puede estar en **un reporte vigente** y en **una factura vigente** (reutiliza el candado de `fact_factura_viajes`).
- Cálculo en servidor con `decimal.js`; el cliente nunca envía totales confiables.
- Estados separados: **pendiente de facturar** (reporte aprobado sin factura) ≠ **pendiente de cobrar** (factura emitida con saldo).

## 2. Arquitectura
Un único motor de reportes con **plantilla por cliente** (configuración, no módulo por cliente):

- `rep_plantillas`: define columnas visibles/obligatorias, modo de cálculo por línea (`TARIFA_FIJA`, `POR_KM`, `MANUAL_AUTORIZADO`), texto de cabecera/pie, semana (días), exigencia de evidencia y formato de exportación.
- Quedely = plantilla con columnas {fecha, placa, piloto, auxiliar, puntos, km, precio, costo}, cabecera con NIT/dirección, «IVA incluido» (sujeto a decisión).
- Ultrus = plantilla {no., fecha, puntos, tamaño de camión, piloto, placa, tarifa}, checklist de categoría, bloque de revisión, exigencia de liquidación firmada.
- Servicios en `src/lib/reportes-semanales/` (propuesto): `generar`, `calcular-linea`, `revisar`, `vincular-factura`, `exportar`. Cada operación de escritura = **una transacción, una conexión**, sin llamar a otros módulos que adquieran conexión.

## 3. Modelo de datos preliminar (borrador)

| Tabla | Propósito | Claves e índices clave |
|---|---|---|
| `rep_plantillas` | Configuración por cliente/entidad | `empresa_id`, `cliente_tms_id`, vigencia |
| `rep_reportes` | Cabecera: cliente, entidad fiscal, período, estado, totales, versión | `UNIQUE(empresa_id, cliente_id, semana_inicio, version)`; estado ∈ BORRADOR, EN_REVISION, APROBADO, FACTURADO, ANULADO |
| `rep_reporte_lineas` | Una línea por viaje | `UNIQUE(plan_id)` entre reportes vigentes; campos original/ajustado: km, monto, ruta; `modo_calculo`; `tarifa_id`; `motivo_ajuste` |
| `rep_linea_evidencias` | Vínculo a evidencia/liquidación firmada | por línea; obligatoria según plantilla |
| `rep_eventos` | Bitácora (generar, editar, aprobar, anular) | usuario, fecha, huella |
| `rep_reporte_facturas` | Reporte↔factura (parcial/consolidada) | `UNIQUE(linea_id)` mientras la factura no esté anulada |
| `rep_tarifas` | Tarifas con **vigencia** por cliente/ruta/tamaño/modo | `desde`, `hasta`; sin solapamiento |
| `clave_envio` (existente) | Idempotencia de operaciones | `UNIQUE(empresa_id, clave)` + huella |

Todas llevan `empresa_id`; las líneas se alcanzan siempre a través de la cabecera con filtro de empresa. Importes `DECIMAL(14,2)`, moneda explícita.

## 4. Reglas de cálculo
- `TARIFA_FIJA`: monto = tarifa vigente a la fecha del servicio (por ruta y, si aplica, tamaño).
- `POR_KM`: monto = km × tarifa/km vigente (km del marcaje o capturados con motivo).
- `MANUAL_AUTORIZADO`: monto libre exige permiso específico, motivo y queda marcado en el reporte.
- Redondeo a 2 decimales tras cada línea con `decimal.js`; el total es la suma de líneas ya redondeadas (el Excel acumulaba coma flotante).
- Validaciones de sistema derivadas de los hallazgos del Excel: la suma siempre cubre todas las líneas; ninguna fecha fuera del período; sin semanas duplicadas ni copiadas; precio ≠ vigente genera advertencia visible; km vacío en `POR_KM` bloquea la aprobación.

## 5. Pantallas propuestas
1. **Reportes semanales (listado):** filtros cliente/empresa/semana/estado; chips *Pendiente de facturar / Facturado / Cobrado*.
2. **Nuevo reporte:** cliente, rango; muestra viajes cerrados recuperables, ya incluidos (bloqueados) y excluidos.
3. **Detalle/edición:** tabla editable de líneas con valor original vs ajustado, advertencias, evidencia por línea.
4. **Revisión/aprobación:** vista de solo lectura, diferencias contra tarifa vigente, botón aprobar (idempotente).
5. **Exportar:** Excel/PDF según plantilla del cliente.
6. **Vincular a factura:** selección de reportes aprobados, previsualización de líneas hacia FACT-4.
7. **Control por cliente:** matriz semanas × cliente con estado de facturación y cobro.
8. **Plantillas y tarifas:** configuración y vigencias (acceso restringido).

## 6. Seguridad y concurrencia (obligatorio desde el diseño)
- Empresa y entidad fiscal salen de la sesión/`requireTenant*`; ids enviados por el cliente se revalidan contra empresa y cliente en cada consulta y bloqueo.
- Permisos individuales: ver, crear/editar, aprobar, ajustar manualmente, exportar con montos, vincular a factura. En línea con ANT-39/ANT-40: permiso explícito **más** autorización fiscal individual vigente para cualquier acción que exponga o fije montos facturables, incluso administradores (criterio visto en Milenium; aquí sin código importado).
- Transacciones: `SELECT … FOR UPDATE` sobre la cabecera, orden fijo de bloqueos (reporte → líneas ordenadas por id → plan), sin adquisiciones anidadas; pool de 15 intacto.
- Idempotencia: clave de envío en generar, aprobar, vincular y anular; la huella evita reutilizar una clave con otro contenido.
- COMMIT incierto: marcar el error sin reintento, destruir la conexión y reconciliar por clave; nunca repetir automáticamente.
- Datos: montos y NIT no se escriben en logs; exportaciones auditadas.

## 7. Facturación y CxC
- Factura de un reporte completo → todas las líneas pasan a FACTURADO y se enlazan a `fact_factura_viajes`.
- Facturación parcial/consolidada y notas de corrección: **requiere decisión** (ver §8); el diseño admite `rep_reporte_facturas` por línea.
- Anulación de factura: libera las líneas (como hoy conserva historial) y el reporte vuelve a APROBADO.
- Vista de CxC: se reutiliza `cuentas-por-cobrar.ts`; REP-SEM solo añade la relación reporte↔factura. Anticipos y entidad fiscal de Milenium quedan fuera hasta su merge.

## 8. Decisiones pendientes (Administración / dueño del producto)
1. Definición de semana por cliente (L–V, L–S, domingo) y tratamiento de semanas parciales.
2. IVA: ¿montos «IVA incluido» (Quedely) o base + IVA? ¿retención aplica a estos clientes?
3. Regla de cobro cuando la fila tiene 9.37/km pero también 1 320/1 425 fijo; ¿qué rutas son fijas y desde cuándo?
4. Filas a 8.37/km y filas con costo 890.15/871.41: ¿error o ajuste autorizado? ¿Se corrigen reportes ya emitidos?
5. Semana 9–13 nov de Quedely ausente y semana 7–11 dic pre-llenada: ¿cómo se regularizan?
6. Qué significa «km manual adicional»: ¿se factura?
7. «Tamaño de camión» (5T/10T): ¿se deriva del vehículo o del servicio contratado?
8. Lista cerrada de categorías de servicio de Ultrus.
9. «Hoja de liquidación de ruta» firmada: ¿es el mismo documento que `tms_viaje_liquidaciones` o un formato del cliente?
10. Entidad que factura a cada cliente (hay dos emisores en los Excel).
11. Facturación parcial, consolidada y correcciones.
12. Si facturas pasadas usaron totales erróneos.

## 9. Riesgos
| Riesgo | Mitigación |
|---|---|
| Doble facturación | UNIQUE por plan en reporte y factura; bloqueo transaccional |
| Fuga entre empresas | `empresa_id` en cabecera, joins por plan, pruebas de aislamiento |
| Conflicto con Milenium en facturación/CxC | Integrar solo por contrato (tablas/servicios en `main`) y revisar tras su merge |
| Reglas comerciales no confirmadas | Cálculo por plantilla; nada se codifica hasta resolver §8 |
| Tarifas sin vigencia | `rep_tarifas` con vigencia y sin solapamiento |
| COMMIT incierto | Idempotencia + reconciliación; sin reintento ciego |
| Copiar semanas anteriores | Validación de duplicado por huella de contenido |

## 10. Plan en fases pequeñas (cada una requiere autorización)
- **F0** Resolver decisiones §8 (sin código).
- **F1** SQL borrador de tablas `rep_*` para revisión; sin ejecutar.
- **F2** Servicios de lectura: recuperar viajes por cliente/semana, con pruebas de aislamiento.
- **F3** Generación de reporte borrador + cálculo + validaciones (idempotente).
- **F4** Edición con original/ajustado y bitácora; permisos individuales.
- **F5** Plantillas Quedely y Ultrus y exportación Excel/PDF.
- **F6** Revisión y aprobación.
- **F7** Vinculación a factura (FACT-4) y estados de facturación.
- **F8** Control por cliente y relación con CxC.
Ninguna fase se inicia automáticamente al terminar la anterior.
