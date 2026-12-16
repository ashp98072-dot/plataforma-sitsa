# MIL-ACEL-12 — Resumen de entrega: cierre técnico de CxP y preparación de homologación (2026-12-16)

Rama `claude/milenium-integracion-principal`. **A+B1 NO APROBADO.** Sin merge a main, despliegues ni migraciones reales; CxC (Codex), RR.HH., SKAS y PriceSmart no se tocaron.

## Bloques
| Bloque | Estado | Evidencia |
|---|---|---|
| 1. Anticipos de punta a punta con escritores reales | Implementado y verificado técnicamente | `anticipos-recorrido.db.test.ts` (10): registro, disponibilidad, aplicación parcial/total, obligación, pago por Tesorería, conciliación del pago, devolución + ingreso, reversiones con disponibilidad restaurada, concurrencia, B1 revocada, entidad ajena |
| 2. `exigirLab` en CI | Resuelto con un **segundo perfil** (el de Windows no cambió) | `estados-lab-ci.test.ts` (18 casos de rechazo/aceptación); el recorrido corre con el `exigirLab` REAL en MariaDB 11.8.9 |
| 3. Programación de pagos | Implementado (laboratorio) | `programacion-pagos.db.test.ts` (11), pantalla, recorrido de navegador |
| 4. Reportes y exportaciones | Cartera (actual vs. al corte), anticipos, notas, pagos, programación, conciliación; Excel e impresión | `reportes-cxp.db.test.ts` (9), pantalla, recorrido de navegador |
| 5. Facturación ⇄ CxC | **Bloqueado por Codex**: se entregó la solicitud técnica | `MIL-ACEL-12-03-…` |
| 6. Homologación | Recorrido, 10 casos de validación y decisiones consolidadas | `MIL-ACEL-12-04-…`, `MIL-ACEL-12-02-…` |
| 7. Pruebas y matriz | Matriz actualizada (C08 y F05 a clase 3); sin cambiar criterios | `resumen-matriz.json` |

## Perfil de CI de `exigirLab` (qué garantiza y qué no)
El perfil de Windows (`mil06_*`, disco D:) queda intacto. El de CI exige a la vez: modo laboratorio (`NODE_ENV≠production` + `MIL06_ESTADOS_LAB=si`), ejecución en GitHub Actions, usuario/base/host/puerto propios (`mil_ci_app` / `mil_ci_sintetico` / 127.0.0.1:3407), y **dentro de la base** MariaDB 11.8.9, usuario conectado igual al declarado, la marca del motor (`cont_motor_laboratorio`) y un token propio (`cont_lab_desechable`). Una base real no tiene el nombre ni el token; las variables de entorno por sí solas no bastan (probado con 16 rechazos). Límite honesto: quien controle el entorno **y** cree esa base y esa marca en un servidor puede usar el perfil; por eso solo debe existir en bases desechables y nunca en la de producción.

## Hallazgos
- **Tesorería no concilia créditos (ingresos)**: la guarda «ingreso conciliado impide revertir la devolución» se prueba marcando el estado como lo hace el arnés de Tesorería.
- **Anticipos sin asiento**: el Mayor de Proveedores y el auxiliar difieren por lo aplicado (decisiones #4/#15); la conciliación lo muestra como partida explicada.
- **TMS (ajeno)**: 27 pruebas de `planes/paradas-fuente-descarga`, `persistencia-edicion` y `vehiculo-solicitado` fallan desde el 2026-12-16 porque fijan la fecha `2026-12-15` y el servidor rechaza fechas pasadas. No se corrigieron (fuera de alcance); hacen fallar `suite-completa`.
