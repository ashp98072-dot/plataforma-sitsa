# PriceSmart — activación controlada y demostración al propietario

Estado: **PROCEDIMIENTO PREPARADO — no ejecutado.** Runtime `DISABLED`, interruptor `OFF`. Este documento solo ordena puertas de decisión y la demostración; los pasos técnicos viven en [`PROCEDIMIENTO-SANDBOX.md`](PROCEDIMIENTO-SANDBOX.md) y [`ARRANQUE-RUNTIME.md`](ARRANQUE-RUNTIME.md), y las preguntas a PriceSmart en `decision-registry.ts`.

## 1. Puertas (cada una exige la anterior; ninguna se salta)
| # | Puerta | Quién decide | Evidencia que se archiva | Bloqueada hoy por |
|---|---|---|---|---|
| G0 | Consolidación aprobada (#718 fuera de borrador y fusionada) | Propietario | CI verde del SHA, auditoría | Autorización del propietario |
| G1 | Alcance de la homologación (qué clubes, qué volumen, cuándo) | Propietario | Acta firmada | Decisión del propietario |
| G2 | Host dedicado + MariaDB 11.8.x + dominio/TLS + allowlist de IPs | Infraestructura / propietario | `PROCEDIMIENTO-SANDBOX.md` §1–3 | Costo y alta de infraestructura |
| G3 | Verificador M2M y credenciales | PriceSmart (D02) + revisión nuestra | Adaptador revisado en `REVIEWED_ADAPTERS` (hoy vacío) | **D02**, KMS |
| G4 | Contrato y estados ratificados | PriceSmart (D06, D07, D08, D09, D12, D13) | `PRICESMART_RATIFIED_DECISIONS` | Respuestas de PriceSmart |
| G5 | Aprovisionamiento `plan → apply → finalize` = `COMPLETE` | Operador | `status` + `verify-exposure` | G2 |
| G6 | Acta de verificación (§6 del procedimiento) con servicio apagado | Operador + auditoría | SHA, resultados, TLS, puertos | G5 |
| G7 | `READ_ONLY` (solo GET) y verificación | Propietario | Acta | G3, D02, D06 |
| G8 | `ENABLED` (ACK explícito del operador, interruptor `ON`) | Propietario | Acta + ACK | D02, D06, D08, D09, D12 |
| G9 | Producción | Propietario | Aprobación aparte | Fuera de este alcance |

Reversión en cualquier puerta: interruptor `OFF` → `PRICESMART_RUNTIME_MODE=DISABLED` → revocar credenciales → `destroy` (ver §7 del procedimiento).

## 2. Demostración funcional para el propietario (laboratorio, datos sintéticos)
Recorrido completo ya automatizado en `scripts/ci/pricesmart-demo/integracion-completa.e2e.ts` (INT.1–INT.9). Se ejecuta en una instalación efímera (app real + MariaDB 11.8.9 desechable, loopback) y no toca producción ni sistemas externos.

| Paso | Qué se ve | Prueba |
|---|---|---|
| 1 | Recepción: sin autenticación → 401; datos inválidos → 400; reenvío → idempotente; contenido distinto → 409 | INT.1 |
| 2 | Orden cifrada, evento, outbox y auditoría | INT.2 |
| 3 | Vinculación automática con una solicitud real del TMS | INT.3 |
| 4 | Consulta de estado: nunca afirma entrega (`confirmsDelivery:false`) | INT.4 |
| 5 | Otra empresa/identidad → 404 | INT.5 |
| 6 | Cancelación pedida por PriceSmart: queda pendiente para una persona | INT.6 |
| 7 | Bandeja de Operaciones: permisos, resolución y auditoría | INT.7 |
| 8 | Reconocimiento de vinculaciones y KPI exportable | INT.8 |
| 9 | Informe de evidencia (`evidencia-integracion.json`) | INT.9 |

Cómo ejecutarla: en Linux, `PS_API06A_LAB_ACK=… PS_LAB_MARIADBD_SHA256=… node scripts/ci/pricesmart-demo/run-linux.mjs` (valores en `.github/workflows/pricesmart-lab.yml`); en Windows, `demo.mjs up | e2e | postman | down`. La misma ejecución corre en CI y su evidencia queda en los registros del workflow «Laboratorio PriceSmart E2E».

Qué NO demuestra: el contrato definitivo, la autenticación de PriceSmart ni el KMS (G3 y G4), ni una entrega confirmada (D13).
