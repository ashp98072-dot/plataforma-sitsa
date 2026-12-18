# MIL-CONSOL-07 F — Preparación de migración (instalación limpia, actualización, repetibilidad)

Fecha: 2026-12-18 · Rama `claude/milenium-consolidacion-lab` · **Nada de este documento se ejecutó contra una base real.** Walter ejecutará las migraciones reales a mano cuando las autorice. A+B1 sigue NO APROBADO; no hay FEL real ni despliegue.

## 1. Evidencia obtenida (base DESECHABLE)

Instalador `scripts/ci/integracion/arnes-consolidado.mjs` (manifiesto `ci/integracion/esquema-consolidado.json`), instalación limpia con claves foráneas activas. Corrida local (MariaDB 10.11.14-MariaDB-0ubuntu0.24.04.1): **81 archivos OK, 0 fallas, 0 ausentes; 266 tablas, 542 claves foráneas, 416 restricciones CHECK, 69 disparadores, 1046 índices; 0 FK declaradas ausentes; 0 índices duplicados exactos.** Tras la instalación solo hay una fila de marca de laboratorio (`cont_motor_laboratorio`). La misma instalación corre en CI sobre **MariaDB 11.8.9** (job `instalacion-consolidada`, que exige esa versión).

Repetibilidad (reaplicar cada archivo de laboratorio sobre la base ya instalada): **46 idempotentes y 14 no repetibles**; los no repetibles se rechazan limpiamente (`ER_TABLE_EXISTS_ERROR`, `ER_DUP_KEYNAME`, `ER_DUP_FIELDNAME`) y no alteran la base. Esto es un hecho documentado, no un defecto oculto: esos archivos se aplican UNA sola vez.

## 2. Clasificación del manifiesto

### 2.1 Migraciones oficiales (candidatas a producción — 20 + `schema.sql` + 1 excluida con compuerta)

Se aplican en el orden del manifiesto. Su estado en producción **no se verificó** (no hay acceso a producción): antes de cualquier ejecución real hay que comparar contra la base real con el *preflight* de la sección 4.

- `sql/migrate-2026-10-contabilidad-calendario-c3c1.sql`
- `sql/migrate-2026-10-contabilidad-periodos-c3c2.sql`
- `sql/migrate-2026-10-cuenta-resultado-c3c7.sql`
- `sql/migrate-2026-10-regularizacion-control-c3c9.sql`
- `sql/migrate-2026-10-origen-revisiones-c3c10.sql`
- `sql/migrate-2026-10-politicas-autorizacion-c3c11.sql`
- `sql/migrate-2026-10-expediente-evidencia-c3c12.sql`
- `sql/migrate-2026-10-validacion-precontable-c3c13.sql`
- `sql/migrate-2026-08-fact-1-facturas-pagos.sql`
- `sql/migrate-2026-10-fact-2-borrador-snapshots-iva.sql`
- `sql/migrate-2026-10-fact-3-anuladas-historico.sql`
- `sql/migrate-2026-10-fact-4-lineas-contado-retencion.sql`
- `sql/migrate-2026-10-fel-2a-modelo.sql`
- `sql/migrate-2026-12-fiscal-fuente-preparada.sql`
- `sql/migrate-2026-12-fiscal-version-asignacion.sql`
- `sql/migrate-2026-12-fiscal-permisos-b1.sql`
- `sql/migrate-2026-12-fiscal-estado-reportes.sql`
- `sql/migrate-2026-09-tms-cierre-manual-operaciones.sql`
- `sql/migrate-2026-12-tms-atribucion-fiscal.sql`
- `scripts/cxp-m3a-ddl.sql`

Excluida a propósito: `sql/migrate-2026-10-contabilidad-infraestructura-a.sql` (su compuerta `SIGNAL 'DETENER'` detiene el bloque cuando las tablas ya existen por `schema.sql`; no se omite la compuerta).

### 2.2 Archivos de LABORATORIO (60) — NO se aplican en producción

Solo para bases desechables o de laboratorio (todos llevan la guarda de laboratorio en el código que los usa). **No son migraciones pendientes para producción**; llegar a producción exigiría una decisión posterior, revisión y archivos nuevos con compuerta y reversión.

| Archivo | Repetible |
|---|---|
| `sql/lab-2026-12-motor-contable-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-roles-unificados-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-motor-marca-laboratorio.sql` | sí (idempotente) |
| `sql/lab-2026-12-estados-cierre-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-cierre-guarda-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-centros-costo-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-monedas-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-activos-presupuestos-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-operaciones-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-numeraciones-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-notas-fiscales-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-migracion-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-migracion-neutra-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-cxp-complemento-migrate.sql` | sí (idempotente) |
| `sql/lab-2026-12-anticipos-proveedores-rol-migrate.sql` | sí (idempotente) |
| `sql/mil-cont-diferencia-cambiaria-lab.sql` | sí (idempotente) |
| `scripts/cxp-m3b1-ddl.sql` | NO (aplicar una sola vez) |
| `src/lib/tesoreria/sql/tes-t1-laboratorio.sql` | NO (aplicar una sola vez) |
| `src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql` | NO (aplicar una sola vez) |
| `src/lib/tesoreria/sql/tes-t4-laboratorio.sql` | NO (aplicar una sola vez) |
| `src/lib/tesoreria/sql/tes-t5-ingresos-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql` | NO (aplicar una sola vez) |
| `src/lib/tesoreria/sql/tes-t7-ingresos-clientes-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-t8-desembolsos-origen-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-t9-reimpresiones-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-t10-libro-bancos-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-t11-transitos-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-t12-transferencias-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-t13-movimientos-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-h12-formatos-cheque-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-e11-cheques-recibidos-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-i04-vouchers-laboratorio.sql` | sí (idempotente) |
| `src/lib/tesoreria/sql/tes-h13-posfechados-emitidos-laboratorio.sql` | sí (idempotente) |
| `src/lib/contabilidad/sql/cont-lab-asiento-operacion-laboratorio.sql` | sí (idempotente) |
| `src/lib/contabilidad/sql/cont-b15-reverso-asiento-laboratorio.sql` | sí (idempotente) |
| `sql/mil-cxc-abiertos-neutros-lab.sql` | sí (idempotente) |
| `sql/lab-2026-12-agrupadoras-guarda-migrate.sql` | sí (idempotente) |
| `sql/mil-cont07-anticipos-cxp-lab.sql` | NO (aplicar una sola vez) |
| `sql/mil-cxp-anticipo-devolucion-lab.sql` | NO (aplicar una sola vez) |
| `sql/mil-cxp-devolucion-tesoreria-lab.sql` | NO (aplicar una sola vez) |
| `sql/mil-cxp-reversion-devolucion-lab.sql` | NO (aplicar una sola vez) |
| `sql/mil-cxp-programacion-pagos-lab.sql` | sí (idempotente) |
| `sql/mil-cxp-compensacion-lab.sql` | sí (idempotente) |
| `sql/mil-fact-anticipos-cliente-lab.sql` | sí (idempotente) |
| `sql/mil-cxc-condiciones-lab.sql` | sí (idempotente) |
| `sql/mil-cxc-condiciones-idempotencia-lab.sql` | NO (aplicar una sola vez) |
| `sql/mil-cxc-emision-vencimiento-lab.sql` | NO (aplicar una sola vez) |
| `sql/mil-cxc-abierto-cobro-lab.sql` | sí (idempotente) |
| `sql/mil-cxc-abierto-anticipo-lab.sql` | sí (idempotente) |
| `sql/mil-cxc-efectos-notas-lab.sql` | sí (idempotente) |
| `sql/mil-cxc-devolucion-reserva-lab.sql` | NO (aplicar una sola vez) |
| `sql/mil-cxc-limite-credito-lab.sql` | NO (aplicar una sola vez) |
| `sql/mil-cxc-decision-credito-lab.sql` | sí (idempotente) |
| `scripts/prototipos/mil-cont04/migracion-candidata-laboratorio.sql` | NO (aplicar una sola vez) |
| `docs/reportes-semanales/borrador-sql/REP-SEM-03-001-modelo-reportes-semanales.sql` | sí (idempotente) |
| `docs/reportes-semanales/borrador-sql/REP-SEM-06-001-tarifas-adopcion-aditivo.sql` | sí (idempotente) |
| `docs/reportes-semanales/borrador-sql/REP-SEM-06-002-economia-lineas-aditivo.sql` | sí (idempotente) |
| `docs/reportes-semanales/borrador-sql/REP-SEM-06-003-exportaciones-aditivo.sql` | sí (idempotente) |
| `docs/reportes-semanales/borrador-sql/REP-SEM-08-001-aprobacion-aditivo.sql` | sí (idempotente) |
| `docs/reportes-semanales/borrador-sql/REP-SEM-08-002-inmutabilidad-triggers.sql` | sí (idempotente) |

Los de `docs/reportes-semanales/borrador-sql/` y `scripts/prototipos/` son borradores/prototipos: están en el manifiesto solo para acreditar que instalan; no son artefactos de producción.

## 3. Secuencia de instalación y dependencias

1. `sql/schema.sql` por unidades `CREATE TABLE` + migraciones oficiales FACT/FEL/fiscal/CxP, con reintento hasta punto fijo para dependencias de claves foráneas (errores 1005/1215/1824/1146/1451/1452); un ciclo real o dependencia sin resolver se reporta como falla.
2. Residuo de `schema.sql` (ALTER/FK/disparadores).
3. Archivos de laboratorio, **una vez y en el orden del manifiesto** (sin reintentos que oculten errores). Dependencias relevantes: motor contable (`lab-2026-12-motor-*`) → roles unificados → monedas/centros/operaciones → CxP complemento/anticipos → Tesorería T1…T13 → H12/E11/I04/H13 → CxC (`mil-cxc-*`); `mil-cxc-decision-credito-lab.sql` depende de `mil-cxc-limite-credito-lab.sql`; los SQL de Tesorería dependen de `cont_cuentas_bancarias` y de `tes_cheques`/`tes_desembolsos` (H13 referencia `tes_cheques`).

## 4. Preflight y postcheck (SOLO LECTURA)

Preflight (antes de cualquier ejecución real; todas son consultas `SELECT`):
```sql
SELECT VERSION();                                                           -- MariaDB 11.8.x esperada
SELECT @@innodb_snapshot_isolation, @@transaction_isolation;               -- 11.6+: ON por defecto (ver sección 6)
SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('<tablas que crea el archivo>');  -- debe estar vacío para los no repetibles
SELECT COUNT(*) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE();
```
Postcheck (tras aplicar cada archivo en la base de ensayo):
```sql
SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE';
SELECT COUNT(*) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE();
SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND constraint_type='CHECK';
SHOW WARNINGS;
```
El instalador ya automatiza estas verificaciones y compara FK declaradas vs. reales, índices duplicados exactos y ausencia de datos.

## 5. Recuperación

- **Producción:** respaldo verificado y restaurable ANTES de cada archivo; si un archivo falla a medias, restaurar el respaldo (no hay DDL transaccional en MariaDB: un `CREATE`/`ALTER` confirmado no se revierte con `ROLLBACK`). No se prepara ningún `DROP` para producción.
- **Laboratorio:** se descarta la base desechable y se reinstala con el instalador (`DROP DATABASE` solo sobre bases `arn_*`/`mil04_lab_*`/`cons_*`, que el instalador valida por nombre).
- Los archivos de laboratorio no repetibles NO se reaplican: ante un fallo parcial se reinstala desde cero.

## 6. Compatibilidad MariaDB 11.8.9 — hallazgo de aislamiento por instantánea

MariaDB ≥ 11.6 activa `innodb_snapshot_isolation` por defecto: bajo REPEATABLE READ, un `SELECT … FOR UPDATE` sobre una fila modificada y confirmada por otra transacción *después* de que la propia transacción ya hizo una lectura consistente falla con **errno 1020 «Record has changed since last read»** (reintentable). En CI (11.8.9) esto apareció en la prueba cruzada del bloque B: E08 hacía una lectura simple (guarda de laboratorio) antes de ganar el bloqueo de empresa/entidad. Corrección aplicada en E08: **ninguna lectura consistente antes de ganar el bloqueo que serializa a los escritores**. Regla para escritores nuevos y para Codex (E04/E13): primero los bloqueos (`FOR UPDATE`), después las lecturas simples. Los escritores existentes que no se tocaron no se auditaron uno por uno con esta variable activada; la cobertura son las suites de CI en 11.8.9.

## 7. Qué NO está acreditado

- No se ejecutó nada contra producción ni se verificó su estado actual.
- No se probó una *actualización* desde una base con datos reales: el instalador acredita instalación limpia y repetición controlada; la actualización de una base existente requiere el preflight de la sección 4 contra esa base.
- Los archivos de laboratorio no son rutas de migración hacia producción.
