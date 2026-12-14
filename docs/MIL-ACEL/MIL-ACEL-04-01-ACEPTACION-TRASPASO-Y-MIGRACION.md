# MIL-ACEL-04-01 — Aceptación del traspaso del motor contable y migración de laboratorio

## 1. Aceptación documentada (2026-12-14)
Autorizada por el usuario en MIL-ACEL-04 §1. Contrato de Codex: `docs/MIL-CONT-07A/CONTRATO-EVENTOS-TRASPASO.md` en `be2e9c9a5dac020485b0a9ce25c761f66b4b1579` (rama `codex/mil-fiscal-fact-cierre-01`).

**Identidad verificada antes de editar** (blobs git idénticos en las tres ramas):

| Archivo | Blob | Rama fiscal `be2e9c9a` | Consolidada de Codex `f9a46189` | Mía `16173917` |
|---|---|---|---|---|
| `src/lib/contabilidad/eventos.ts` | `6b6848ed023125e69469dd76c378ec754e977ce7` | = | = | = |
| `src/lib/contabilidad/evento-snapshot.ts` | `7193ea9c66be9fd1eb559d7c350a577b43beab5c` | = | = | = |

El commit que cambió su contenido es `9f73cb78b268626fe977ae23113d3d2437e85d14` (existe y es ancestro); `git log` muestra además el merge posterior `e0c52d06` (#627) sin cambio de contenido. Sin cambios locales pendientes sobre esos archivos antes de empezar.

**Alcance aceptado:** esos dos archivos, la generalización del origen del evento, reversos y contra-asientos. **No** se modificó ningún otro archivo de Codex (`cuentas-rol.ts`, `asientos.ts`, `periodos-control.ts`, Facturación, CxC, CxP quedan intactos).

## 2. Qué cambió en los archivos transferidos
- `evento-snapshot.ts`: `ROLES_MOTOR` (`PROVEEDORES`, `BANCOS`) y `ROLES_SNAPSHOT`; `TIPO_GENERAL`, `ORIGEN_TIPO`, `claveEventoGeneral`. Los exports previos no cambian.
- `eventos.ts`: `registrarEventoContableTx` **sin cambios**; nuevo `registrarEventoGeneralTx` (mismo contrato transaccional: transacción externa, rollback del llamador).
- Nuevo `motor.ts` (motor) y `motor.db.test.ts`.

**Decisión de coordinación pendiente:** `cont_cuentas_rol` tiene un CHECK con los ocho roles de Facturación y `cuentas-rol.ts` es de Codex; por eso los roles del motor viven en `cont_cuentas_rol_motor`. Los roles base (p. ej. `TRANSITO_BANCARIO`) se resuelven con `resolverCuentaPorRol` de Codex. Unificar ambas tablas requiere acuerdo.

## 3. Diseño de `cont_eventos` generalizada (opción B, solo laboratorio)
| Requisito | Cómo se cumple |
|---|---|
| Orígenes distintos | `origen_tipo` + `origen_id` (tipado) con `factura_id` NULL; `CHECK ck_cont_evento_forma`: o es evento de factura (sin origen) o es general (con origen, moneda y regla/reverso) |
| Compatibilidad | Filas existentes intactas; FK de factura conservada; `COBRO_CONFIRMADO` sigue bloqueado por el helper; regla legada en `ck_cont_evento_origen_legacy` |
| Integridad referencial | FK compuestas `(empresa, entidad, reverso_de_id)` y `(empresa, entidad, regla_id)`; cuentas por FK compuesta |
| Aislamiento empresa/entidad | Todas las claves e índices incluyen `empresa_id, entidad_id`; el motor valida el ámbito bajo bloqueo |
| Sin duplicados | `UNIQUE (empresa, entidad, tipo_evento, origen_tipo, origen_id)`, `UNIQUE clave_evento`, `UNIQUE asiento_id` y `UNIQUE (…, reverso_de_id)` |
| Huella, procedencia, auditoría | `huella` SHA-256 canónica (incluye regla y fecha), `regla_id`, snapshot versionado, auditoría en la misma transacción |
| Atomicidad | Evento + asiento + auditoría + operación económica en UNA transacción del módulo dueño (sin anidar) |
| Reversos sin destruir historial | `REVERSO` = evento propio con contra-asiento; triggers de solo inserción en `cont_eventos` y `cont_regla_lineas`; `cont_reglas` solo cambia de estado |

## 4. Procedimiento (solo laboratorio; NO aplicar a bases reales sin autorización)
1. Respaldo verificado. 2. `sql/lab-2026-12-motor-contable-precheck.sql` → debe decir `LISTO` (o `YA_APLICADA`). 3. `…-migrate.sql` (repetible). 4. `…-postcheck.sql` → todas las filas `ok = 1`. 5. Recuperación: `…-rollback.sql` solo si no existen eventos generalizados; después, restaurar el respaldo. Probado: precheck → migrate ×2 → postcheck → rollback → re-migrate (`motor.db.test.ts` y sonda manual).
**Riesgos:** DDL no transaccional (ventana sin escrituras); los triggers requieren privilegio TRIGGER; MariaDB 10.11 local y 11.8.9 en CI.
