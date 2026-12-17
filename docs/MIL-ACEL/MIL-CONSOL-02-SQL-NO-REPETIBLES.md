# MIL-CONSOL-02 P5 — SQL no repetibles del instalador consolidado

Fuente: informe del arnés (`scripts/ci/integracion/arnes-consolidado.mjs`, repetición controlada). Todos rechazan la repetición **limpiamente** (error de objeto existente, sin efectos parciales ni duplicados). Ningún archivo se modificó en este paso: la clasificación es una recomendación técnica.

Criterio: **UNA SOLA VEZ** = crea tablas con `CREATE TABLE` simple (el instalador los aplica una sola vez, en el orden del manifiesto; sobre una base ya instalada no se reaplican). **IDEMPOTENCIA RECOMENDADA** = añade columnas/claves con `ALTER … ADD` sin `IF NOT EXISTS`; si una ejecución parcial falla a mitad, el reintento fallaría; conviene `ADD COLUMN IF NOT EXISTS` (MariaDB ≥10.0.2) antes de usarlos fuera del instalador.

| Archivo | Resultado de repetir | Clasificación |
|---|---|---|
| `scripts/cxp-m3b1-ddl.sql` | ER_TABLE_EXISTS_ERROR Table 'cxp_pagos' already exists | UNA SOLA VEZ |
| `src/lib/tesoreria/sql/tes-t1-laboratorio.sql` | ER_TABLE_EXISTS_ERROR Table 'tes_politica_entidad' already exists | UNA SOLA VEZ |
| `src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql` | ER_TABLE_EXISTS_ERROR Table 'tes_desembolsos' already exists | UNA SOLA VEZ |
| `src/lib/tesoreria/sql/tes-t4-laboratorio.sql` | ER_TABLE_EXISTS_ERROR Table 'tes_extractos' already exists | UNA SOLA VEZ |
| `src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql` | ER_DUP_KEYNAME Duplicate key name 'uq_tesing_ambito' | IDEMPOTENCIA RECOMENDADA |
| `sql/mil-cont07-anticipos-cxp-lab.sql` | ER_TABLE_EXISTS_ERROR Table 'cxp_anticipo_lab' already exists | UNA SOLA VEZ |
| `sql/mil-cxp-anticipo-devolucion-lab.sql` | ER_TABLE_EXISTS_ERROR Table 'cxp_anticipo_devolucion_lab' already exists | UNA SOLA VEZ |
| `sql/mil-cxp-devolucion-tesoreria-lab.sql` | ER_DUP_FIELDNAME Duplicate column name 'cuenta_bancaria_id' | IDEMPOTENCIA RECOMENDADA |
| `sql/mil-cxp-reversion-devolucion-lab.sql` | ER_DUP_FIELDNAME Duplicate column name 'reversado_por' | IDEMPOTENCIA RECOMENDADA |
| `sql/mil-cxc-condiciones-idempotencia-lab.sql` | ER_DUP_FIELDNAME Duplicate column name 'clave' | IDEMPOTENCIA RECOMENDADA |
| `sql/mil-cxc-emision-vencimiento-lab.sql` | ER_TABLE_EXISTS_ERROR Table 'cxc_emision_vencimiento_lab' already exists | UNA SOLA VEZ |
| `sql/mil-cxc-devolucion-reserva-lab.sql` | ER_TABLE_EXISTS_ERROR Table 'fact_anticipo_devolucion_lab' already exists | UNA SOLA VEZ |
| `scripts/prototipos/mil-cont04/migracion-candidata-laboratorio.sql` | ER_TABLE_EXISTS_ERROR Table 'mil04_eventos_lab' already exists | UNA SOLA VEZ |

Total archivos repetidos: 47; idempotentes: 34; no repetibles: 13.

La guarda `DETENER` de `sql/migrate-2026-10-contabilidad-infraestructura-a.sql` NO se evade: el archivo permanece excluido del manifiesto (ver `ci/integracion/esquema-consolidado.json`, clave `excluidas`).
