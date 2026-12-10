# REP-SEM-02 · 02 — Modelo de datos definitivo (borrador para auditoría)

SQL: `borrador-sql/REP-SEM-02-001-modelo-reportes-semanales.sql`. **No** es una migración aprobada ni está en `sql/`.

## 1. Mapa de tablas

| Tabla | Rol | Clave de unicidad relevante |
|---|---|---|
| `rep_categorias_servicio` | Catálogo configurable | `(empresa_id, codigo)` |
| `rep_plantillas` | Configuración versionada por cliente | `(empresa_id, cliente_tms_id, codigo, version)` |
| `rep_plantilla_categorias` | Categorías admitidas | PK `(plantilla_id, categoria_id)` |
| `rep_plantilla_requisitos` | Evidencias exigidas | `(plantilla_id, tipo)` |
| `rep_plantilla_entidades` | Entidades emisoras admitidas | PK `(plantilla_id, entidad_id)` |
| `rep_tarifas` | Tarifas con vigencia sin traslape | `(empresa, cliente, ruta, tamaño, modo, moneda, vigencia WITHOUT OVERLAPS)` |
| `rep_reportes` | Cabecera y flujo | `(empresa_id, clave_envio)` |
| `rep_reporte_lineas` | Un viaje por línea; original vs ajustado | `plan_vigente_id` (generada) |
| `rep_linea_ajustes` | Bitácora append-only | — |
| `rep_linea_evidencias` | Evidencias por línea | `(linea_id, tipo, origen, origen_id)` |
| `rep_linea_facturas` | Procedencia línea→factura | `linea_vigente_id` (generada) |
| `rep_operaciones` | Idempotencia/recuperación multi-paso | `(empresa_id, tipo, clave)` |

Todas llevan `empresa_id`. Las referencias a `tms_planes_viaje`, `tms_clientes`, `cont_entidades` y entre tablas `rep_*` usan **FK compuesta** `(empresa_id, id)`, de modo que la base rechaza un enlace entre empresas distintas (pruebas T2a–d). `fact_facturas` solo tiene `id` único; el cruce de empresa de `rep_linea_facturas.factura_id` lo valida el servicio y la consulta de verificación (§5).

## 2. Decisiones de modelado

1. **Historial en la misma tabla.** Una línea retirada/anulada pasa a `vigente=0` con motivo y usuario; `plan_vigente_id = plan_id` solo si `vigente=1` (columna generada), y los `NULL` no colisionan en el `UNIQUE`. Así hay un único viaje vigente sin perder historial y sin el patrón «copiar y borrar» de FACT-3 (menos riesgo de pérdida). Es una variación consciente del patrón existente; si la auditoría prefiere tabla `_anuladas`, el contrato de servicios no cambia.
2. **Vigencias con `PERIOD FOR … WITHOUT OVERLAPS`** (MariaDB ≥ 10.5). Fin **exclusivo** (`vigente_hasta_excl`, abierto = `9999-12-31`). Un cambio de tarifa es cerrar la vigente (`UPDATE` del fin) e insertar la nueva; la base rechaza cualquier traslape incluso con transacciones simultáneas (T3, T8). Centinelas `ruta_id=0` / `tamano_codigo=''` en vez de `NULL` porque un `NULL` en un `UNIQUE` permitiría traslapes.
3. **Importes**: `DECIMAL(14,2)` para montos de línea y totales; `DECIMAL(14,4)` para tarifas/tasas por km. Moneda `CHAR(3)` (hoy solo `GTQ`).
4. **Estado de facturación/cobro no se guarda** (ver 01 §6). Solo se congela el total y la huella **al aprobar** (`aprobado_total`, `aprobado_huella`).
5. **Original vs ajustado**: columnas `*_origen` (fotografía) separadas de `*_final`; `CHECK` impide que `monto_final` difiera de `monto_calculado` sin `ajustada=1`, y que un monto `MANUAL_AUTORIZADO` exista sin marca de ajuste. Cada cambio deja fila en `rep_linea_ajustes`.
6. **Versionado**: `version_fila` en reportes y líneas para concurrencia optimista; `rep_plantillas.version` para plantillas (inmutables al ser `VIGENTE`, regla de aplicación probada por pruebas de servicio); `reemplaza_reporte_id` para correcciones de un reporte completo.
7. **Idempotencia**: `rep_reportes (empresa_id, clave_envio)` + `huella_creacion` (patrón de `clave-envio.ts`); `rep_operaciones (empresa_id, tipo, clave)` para pasos que tocan otros módulos.
8. **Sin disparadores ni procedimientos**: se evita requerir privilegios `TRIGGER` y comportamientos ocultos; las invariantes se expresan con `CHECK`, FKs y `UNIQUE`, y las que la BD no puede expresar se vigilan con consultas de verificación (§5).

## 3. Invariantes que garantiza la base
- Un viaje en a lo sumo una línea vigente (global, todas las empresas, trivialmente por empresa también).
- Una línea con a lo sumo un vínculo de factura vigente.
- Sin traslape de tarifas del mismo alcance.
- Ninguna referencia cruzada entre empresas hacia plan, cliente, entidad, plantilla, categoría o tarifa.
- Reporte `APROBADO` ⇒ huella, total y aprobador presentes; `ANULADO` ⇒ motivo y usuario.
- Período válido (≤ 62 días); montos no negativos; tarifas positivas.

## 4. Invariantes que vigila la aplicación (y la verificación)
Mismo cliente y misma entidad en una factura consolidada; línea vigente solo en reporte no `ANULADO`; reporte `APROBADO` inmutable salvo «devolver» sin líneas facturadas; plantilla `VIGENTE` inmutable; `empresa_id` de `fact_facturas` = `empresa_id` del vínculo; tamaño/categoría coherentes con la plantilla.

## 5. Consultas de verificación (a incluir en el `verify-*.sql` final)

```sql
-- V1 línea vigente en reporte anulado (debe dar 0 filas)
SELECT l.id FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id=l.empresa_id AND r.id=l.reporte_id
 WHERE l.vigente=1 AND r.estado='ANULADO';
-- V2 vínculo vigente cuya factura es de otra empresa (debe dar 0)
SELECT v.id FROM rep_linea_facturas v JOIN fact_facturas f ON f.id=v.factura_id WHERE v.vigente=1 AND f.empresa_id<>v.empresa_id;
-- V3 vínculos vigentes huérfanos: la factura ya no tiene ese viaje (candidatos de reconciliación)
SELECT v.id FROM rep_linea_facturas v JOIN rep_reporte_lineas l ON l.empresa_id=v.empresa_id AND l.id=v.linea_id
 LEFT JOIN fact_factura_viajes fv ON fv.factura_id=v.factura_id AND fv.plan_id=l.plan_id WHERE v.vigente=1 AND fv.id IS NULL;
-- V4 viajes facturados fuera de reporte teniendo línea vigente (alerta)
SELECT l.id FROM rep_reporte_lineas l JOIN fact_factura_viajes fv ON fv.plan_id=l.plan_id
 LEFT JOIN rep_linea_facturas v ON v.linea_id=l.id AND v.vigente=1 WHERE l.vigente=1 AND v.id IS NULL;
-- V5 operaciones sin resolver por más de 15 minutos
SELECT id FROM rep_operaciones WHERE estado IN ('PENDIENTE','INCIERTA') AND actualizado_en < NOW() - INTERVAL 15 MINUTE;
-- V6 total aprobado distinto de la suma actual de líneas vigentes (debe dar 0)
SELECT r.id FROM rep_reportes r JOIN (SELECT empresa_id,reporte_id,SUM(monto_final) t FROM rep_reporte_lineas WHERE vigente=1 GROUP BY 1,2) s
  ON s.empresa_id=r.empresa_id AND s.reporte_id=r.id WHERE r.estado='APROBADO' AND r.aprobado_total<>s.t;
```
V2–V6 se vigilan en reconciliación; V1 y V6 son alarmas de integridad.

## 6. Estimación de volumen e índices
Quedely: ~16 líneas por semana; el reporte más grande esperable es de cientos de líneas. Índices: `idx_replin_reporte (empresa_id, reporte_id, vigente, orden)` para detalle; `idx_reprep_cliente_periodo` para la matriz semanas×cliente; `uq_replin_plan_vigente` para exclusión/estado; `idx_replf_factura` para saldos. No se prevén índices adicionales sin evidencia de planes de consulta.

## 7. Despliegue (propuesta, sin ejecutar)
Aditivo e idempotente; no altera tablas existentes. Orden: stubs **no**; modelo 001 → verificación → código. Preflight definitivo debe comprobar: versión ≥ 10.5 (`WITHOUT OVERLAPS`), existencia de `UNIQUE (empresa_id, id)` en `tms_planes_viaje`, `tms_clientes`, `cont_entidades`, y ausencia previa de tablas `rep_*`. Si la base de producción no es ≥ 10.5, la alternativa (índice + validación transaccional con `FOR UPDATE`) pierde la garantía de BD: queda como riesgo a decidir.
