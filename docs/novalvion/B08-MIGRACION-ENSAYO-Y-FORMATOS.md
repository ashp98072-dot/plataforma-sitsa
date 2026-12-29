# B08 P4 — Ensayo integral de migración sintética y clasificación de formatos

**Estado:** VERIFICADO TÉCNICAMENTE con datos SINTÉTICOS en MariaDB desechable. Nada se ejecutó contra datos reales. A+B1 NO APROBADO.

## Ensayo integral (`motor-neutro.db.test.ts`, 12 pruebas locales y CI)
1. 10 formatos × 2 entidades: previsualización sin escritura → importación todo-o-nada → **conciliación global por lote** (conteos y totales debe/haber/monto) → manifiesto con huella.
2. Rechazos y duplicados con motivo; informe CSV de errores; referencias cruzadas y períodos cerrados rechazados.
3. Reversión controlada en orden inverso (devuelve el destino al estado inicial) y bloqueo con dependientes.
4. Ensayo 2 completo: **misma huella de contenido** con lotes nuevos (repetibilidad); 5 importaciones concurrentes del mismo lote escriben una sola vez.
5. **Nuevo B08:** respaldo lógico de todas las tablas de migración, contabilidad y jerarquía → restauración en OTRA base → contenido **idéntico tabla por tabla (SHA-256)** → sobre la base restaurada, reimportar cada lote devuelve `repetido=true` sin escribir.
(El respaldo físico `mariadb-dump` del esquema consolidado completo y su restauración en otra instancia lo acredita el job `respaldo-restauracion-r09` de CI.)

## Clasificación de los 10 formatos
| Formato | Destino | Situación | Detalle |
|---|---|---|---|
| NEUTRO-CUENTAS-1 | REAL | **Puede importarse** | Escribe catálogo y jerarquía; cuenta con hijas debe ser agrupadora |
| NEUTRO-CENTROS-1 | REAL | **Puede importarse** | Hasta 6 niveles |
| NEUTRO-SALDOS-CONTABLES-1 | REAL | **Puede importarse (asiento BORRADOR)** | Un asiento por fecha de corte; no se contabiliza; debe cuadrar |
| NEUTRO-PERIODOS-1 | PREPARADO | **Puede promoverse** (`PERIODO`) | Solo períodos abiertos; el cierre histórico exige evidencia |
| NEUTRO-CLIENTES-1 | PREPARADO | **Puede promoverse** (`CLIENTE`) | Comparación por NIT; falta decidir autorización fiscal por entidad (A12) |
| NEUTRO-SALDOS-BANCARIOS-1 | PREPARADO | **Puede promoverse** (`SALDO_BANCARIO`) | Solo GTQ; sin asiento |
| NEUTRO-CXC-ABIERTOS-1 | PREPARADO | **Puede promoverse** (`CXC_ABIERTO`, con cliente promovido) | Con reversión de promoción y conciliación auxiliar–apertura |
| NEUTRO-PROVEEDORES-1 | PREPARADO | **Solo preparable — BLOQUEADO** | Requiere régimen fiscal y retenciones por entidad (decisión de Contabilidad, C6) |
| NEUTRO-CHEQUES-PENDIENTES-1 | PREPARADO | **Solo preparable — BLOQUEADO** | Requiere contrato de documentos de apertura de Tesorería (C7) |
| NEUTRO-CXP-ABIERTOS-1 | PREPARADO | **Solo preparable — BLOQUEADO** | Duplicaría el asiento del saldo inicial; requiere contrato de apertura y política de IVA/ISR |

Preparar = quedan en `cont_mig_preparados_lab`, visibles y conciliables, sin tocar cartera ni bancos reales. Promover = escritor real autorizado, reversible. Los bloqueados no tienen ruta de promoción por diseño (`NO_PROMOVIBLES`).
