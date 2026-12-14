# MIL-ACEL-08 §8 — Preparación de migración (laboratorio, formatos SINTÉTICOS)

**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en base desechable (`src/lib/contabilidad/migracion/`, `sql/lab-2026-12-migracion-*.sql`). **No se conoce ningún formato real de Milenium; no se ejecutó contra datos reales; la ejecución real está pendiente de autorización.** A+B1 sigue NO APROBADO.

## Flujo
1. **Inventario de la fuente** (`inventarioFuente`): columnas, filas, huella SHA-256, filas de ancho irregular; rechaza encabezados vacíos/repetidos, comillas abiertas, delimitadores no admitidos, archivos > 5 MB o > 50 000 filas.
2. **Mapeo de campos** (explícito, por columna de la fuente; mapa de tipos de cuenta opcional restringido al catálogo `TIPOS_CUENTA`).
3. **Previsualización** (`previsualizar`): valida y clasifica cada registro como ACEPTADO / RECHAZADO (con motivo) / DUPLICADO; **no escribe** en cuentas ni partidas; misma fuente + mapeo ⇒ mismo lote (idempotente).
4. **Importación** (`importarLote`): todo o nada, bajo los bloqueos globales; repetirla no escribe; si el destino cambió desde la previsualización → `LOTE_DESACTUALIZADO`; las partidas entran en **Borrador** (no se contabilizan ni generan eventos); concilia automáticamente (conteo, debe y haber esperados vs. destino) y deshace si no cuadra.
5. **Conciliación** (`conciliarLote`) y **rechazos** (`rechazosDelLote`) consultables.
6. **Reversión controlada** (`revertirLote`): solo lotes IMPORTADOS; bloquea si hay partidas que ya no están en Borrador o cuentas con movimientos; todo o nada; el lote queda REVERTIDO con su trazabilidad y la fuente puede cargarse de nuevo.

## Formatos sintéticos
- `SINT-CUENTAS-1`: código, nombre, tipo. · `SINT-PARTIDAS-1`: documento, fecha, cuenta, debe, haber, (glosa); una partida por documento, cuadrada, con cuentas existentes y fuera de períodos cerrados.

## Decisiones pendientes (no asumidas)
Formatos reales de Milenium y su inventario; equivalencias de tipos/clases de cuenta; tratamiento de saldos iniciales, terceros, documentos y períodos; criterio de duplicado definitivo; ventana de migración y autorización para ejecutar con datos reales.
