# REP-SEM-03 — Resumen, REP-H01, REP-H03 y evidencia F1

Rama `claude/reportes-semanales-auditoria`. Continúa desde `10d91ae`. Bloque 1 en `fcc710f`.
Estado de todo lo de este documento: **VERIFICADO TÉCNICAMENTE en MariaDB 11.8.9 sintética descartable**. Nada está PROBADO con datos reales ni APROBADO PARA PRODUCCIÓN. No se ejecutó SQL productivo.

## 1. Decisiones incorporadas
- **D-SEG-1**: toda acción de reportes semanales exige autorización fiscal individual y permiso explícito, también para `Admin` (no se hereda la excepción de `requireTenantFacturacion`).
- **D-SEG-2**: separación de funciones configurable por plantilla (`rep_plantillas.segregacion_funciones`), **desactivada por defecto** hasta que Administración decida. La trazabilidad de ajustes y aprobaciones (`rep_linea_ajustes`, estados del reporte) se conserva siempre.
- Destino: MariaDB 11.8.9. Sin producción para pruebas; sin laboratorio Windows nuevo; GitHub Actions con servicio `mariadb:11.8.9`.

## 2. REP-H01 — Aislamiento de facturas y revisión de FKs
Problema: una FK simple a `fact_facturas(id)` no garantiza que la factura sea de la misma empresa/entidad.

Cambios del modelo (`REP-SEM-03-001`):
| Relación | Antes | Ahora |
|---|---|---|
| vínculo→factura | `factura_id` | `(empresa_id, entidad_id, factura_id)` → `fact_facturas.uq_factura_ambito` |
| vínculo→reporte | `reporte_id` | `(empresa_id, entidad_id, reporte_id)` → `rep_reportes.uq_reprep_ambito_entidad` |
| vínculo→línea | `linea_id` | `(empresa_id, reporte_id, linea_id)` → `rep_reporte_lineas.uq_replin_ambito_reporte` |
| vínculo→operación | simple | `(empresa_id, entidad_id, operacion_id)` |
| operación→factura / reporte | simple | compuestas con entidad |
| reporte→plantilla | por id | `(empresa_id, cliente_tms_id, plantilla_id)` |
| reporte→entidad | por id | `(empresa_id, entidad_id)` y entidad admitida por la plantilla |
| línea→tarifa / categoría / viaje | por id | `(empresa, cliente, tarifa)`, `(empresa, plantilla, categoría)`, `(empresa, plan_id)` |
| línea | sin cliente/plantilla | `cliente_tms_id`, `plantilla_id` denormalizados con FK compuesta al reporte |

`entidad_id` es **NOT NULL** en vínculos y operaciones (con FK MATCH SIMPLE un NULL saltaría la comprobación). Consecuencia: **una empresa cuyas facturas tengan `entidad_id` NULL no puede vincularlas** (prueba T11, errno 1048); debe existir entidad fiscal asignada.

### Límites residuales (la base no puede expresarlos; se detectan con consultas)
- **V7**: cliente del viaje distinto del cliente del reporte (`tms_planes_viaje` no tiene clave compuesta con cliente utilizable).
- **V8**: `fact_facturas.cliente_id` vs cliente del reporte (relación vía `clientes.tms_cliente_id`).
- **V9 (PENDIENTE)**: evidencias polimórficas (referencia a tablas distintas). `verificaciones.mjs` contiene hoy solo V1–V8; V9 se incorporará junto con la implementación de evidencias (no antes de F3/F5). Hasta entonces `rep_linea_evidencias` no debe usarse.
Deben ejecutarse en la aplicación al escribir y como alerta periódica (V9, cuando exista). La prueba T14 demuestra que la base permite estas incoherencias y que V7/V8 las detectan.

## 3. REP-H03 — Endurecimiento del arnés
Se reemplazó el script bash por un arnés Node (`scripts/ci/rep-sem/`).
- El éxito ya no es «ausencia de la palabra ERROR»: cada aserción verifica **errno exacto y nombre de la restricción** en el mensaje.
- Sesiones concurrentes evaluadas **individualmente** (puerta de arranque común, límite de 20 s por sesión, 120 s por prueba). T7/T8/T9/T13 comprueban resultados esperados, solo errores admitidos (1062) y el **estado final** de la base.
- Códigos de salida: 0 correcto · 1 fallas · 2 error de preparación/guarda · 3 tiempo agotado. Archivos temporales exclusivos por ejecución; el CLI `mariadb` con tiempo máximo.
- **Guardas** (no basta el prefijo): la base se crea nueva (`CREATE DATABASE` sin `IF NOT EXISTS`) con nombre `rep_sem_arnes_<12 hex>`, tabla marcador con token, autor, host, datadir y versión; antes de todo `DROP` se exige `REP_ARNES_DESTRUCTIVO=SI`, token coincidente, servidor local/socket, **ninguna base ajena** en el servidor y marcador de menos de 6 h. No existe ningún `TRUNCATE`.
- **Mutaciones** (`mutaciones.mjs`): 16 sabotajes del modelo y 2 del propio arnés. Línea base debe pasar; cada mutación debe hacer fallar justo las pruebas esperadas. **19/19 detectadas**.
- **Guardas probadas** (`compat.mjs`, G1–G9): token incorrecto, nombre inválido, sin variable, token ausente, marcador vencido, otro host, base sin marcador, base ajena presente.

## 4. F1 — Evidencia en MariaDB 11.8.9
Workflow `.github/workflows/rep-sem-mariadb.yml`; run `48569372557`, SHA `fcc710ffe9c19bc8121a7a19114c18b3bf131a16`: **success**.
- Servidor efectivo: `11.8.9-MariaDB-ubu2404`; `sql_mode=IGNORE_SPACE,STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION`; `innodb_strict_mode=1`; **`innodb_snapshot_isolation=1`** (distinto de 10.11 local, donde es 0); aislamiento por defecto REPEATABLE-READ; `FOREIGN_KEY_CHECKS=1`.
- `WITHOUT OVERLAPS`/`PERIOD` operativos (`key_period_usage=1`), 2 columnas generadas, 31 FKs, 19 CHECK, 12 tablas.
- Instalador repetido 3 veces: estructura idéntica. Esquema preexistente incompatible (`rep_reportes` ajena): detectado, abortó sin modificar nada.
- Esquema real de `main` en base sintética: instalador y 13 pruebas OK (se carga `schema.sql` en dos pasadas con `--force` + migraciones clientes-facturación, FACT-1…4 y FEL-2a + `tms_plan_paradas` de `flota/schema.ts`).
- Arnés: 13/13 en modo stubs y 13/13 en esquema real; mutaciones 19/19.
- Artefacto `rep-sem-mariadb-evidencia` (JSON de sonda, compat, arnés, mutaciones).

### Salvedades honestas
- La carga del esquema real registra errores preexistentes de `sql/schema.sql` (sentencias no idempotentes, error de sintaxis cerca de la línea 2599). Se **reportan, no se corrigen**; el estado final se acredita comprobando los objetos requeridos.
- `schema.sql` no define `fact_facturas`; se obtiene de las migraciones.
- El esquema sintético reproduce definiciones del repo, no la base de Hostinger. **Falta**: comparar `information_schema` de la base real (solo lectura, con autorización) antes de cualquier instalación.
- Pruebas concurrentes demuestran las propiedades del modelo en un servidor; no sustituyen pruebas de carga ni de la aplicación.

## 5. Siguiente
F2 (recuperación de viajes, solo lectura) en módulos nuevos; no se inicia F3. Ver `REP-SEM-03-01` para REP-H02 y CI-FACT-1.
