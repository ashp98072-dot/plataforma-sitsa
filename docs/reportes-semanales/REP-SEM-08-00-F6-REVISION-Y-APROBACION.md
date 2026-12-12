# REP-SEM-08-00 — F6a/F6b: revisión, autorización y aprobación de reportes

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE** (ver §7). **No** probado por negocio, **no** integrado con el proveedor fiscal real, **no** aprobado para producción. Los SQL `08-001` y `08-002` son borradores: no se han aplicado a ninguna base real (solo a bases desechables del arnés).

## 1. Requisitos y dónde se cumplen

| Requisito | Implementación | Evidencia |
|---|---|---|
| Estados BORRADOR, EN_REVISION, APROBADO, ANULADO; enviar, devolver con motivo, aprobar, anular | `aprobacion.ts` (`operarReporte`) | `aprobacion.db.test.ts`; recorrido W/D/N |
| Huella canónica del contenido económico | `aprobacion-huella.ts` (SHA-256, JSON con claves ordenadas, versión 1); incluye identidad, plantilla y versión, IVA/modo, entidad, período, cada línea (km, tamaño, tarifa, montos, ajuste, cortesía, moneda, **atribución fiscal**) y total | `aprobacion-huella.test.ts`; recorrido A4 (la huella DIFIERE si cambia la atribución fiscal) |
| Importes congelados al aprobar | `contenido_json` y total en `rep_aprobaciones`; `aprobado_*` en `rep_reportes`; triggers `08-002` | A1, A2 |
| Historial de operaciones, versión, idempotencia, concurrencia | `rep_aprobaciones` (solo-anexar, clave única por empresa), `versionEsperada`, reintento ×1 | C1 (200/409, una sola aprobación), C2 |
| Permisos por usuario y entidad fiscal | seis acciones explícitas e independientes (§3), evaluadas por el puerto **sobre la entidad del reporte** | P1–P4 |
| Segregación de funciones configurable | `rep_politica_aprobacion` por empresa; propuesta por defecto **pendiente de ratificación** | S1, S2, J0–J4, L1–L5 |
| No aprobar con: viajes sin cerrar, importes pendientes, moneda desconocida, diferencias sin resolver, información desfasada, entidad no acreditada, viajes incompatibles | `evaluarImpedimentos` (11 códigos) se evalúa al enviar y de nuevo al aprobar, en la transacción | R0–R1e |
| Aprobado inmutable; corrección por anulación + reemplazo trazable | triggers (`REP_INMUTABLE`), anulación que libera viajes, `reemplaza_reporte_id` | A2, N1–N4 |
| Interfaz completa | `revision-panel.tsx` (detalle del reporte) y `politica/` | capturas 00–13 |

## 2. Máquina de estados
BORRADOR → (enviar) EN_REVISION → (aprobar) APROBADO; EN_REVISION → (devolver, motivo ≥ 5 caracteres) BORRADOR; BORRADOR/EN_REVISION/APROBADO → (anular, motivo) ANULADO. Cualquier otra transición ⇒ `TRANSICION_INVALIDA`. Solo el BORRADOR es editable. Anular libera los viajes (`vigente = 0`); un aprobado con viajes facturados o en borrador de factura no se anula (`REPORTE_FACTURADO`). Un ANULADO se reemplaza con un BORRADOR nuevo con los mismos viajes y `reemplaza_reporte_id`; solo un reemplazo no anulado por original.

Orden de comprobaciones dentro de la transacción (reporte bloqueado `FOR UPDATE`): esquema → alcance de cliente (autorización sobre **todas** las entidades de la plantilla, regla de F4d) → permiso por acción → proveedor fiscal integrado (`NO_INTEGRADO`) → autorización fiscal transaccional (`AUTORIZACION_FISCAL_DENEGADA`) → idempotencia → versión → transición → impedimentos / segregación / huella → operación.

## 3. Permisos (todos expresos; ninguno se infiere de otro)
`enviar_revision`, `revisar_reportes` (devolver), `aprobar_reportes`, `anular_aprobados`, `autorizar_ajustes`, `configurar_politica` (administrativa). Todos salvo la última exigen además `ver_tarifas` ≥ 1 y no ser solo-lectura. Anular un BORRADOR exige `gestionar_borradores`; anular EN_REVISION, `revisar_reportes`. Producción: puerto real aún `NO_INTEGRADO` ⇒ **todo se deniega** (deny by default).

## 4. Segregación de funciones (política propuesta)
1. Quien creó el reporte, modificó sus viajes o período, calculó o ajustó importes, o lo envió a revisión **no lo aprueba**.
2. Los ajustes y cortesías exigen **autorización independiente** (otro usuario con `autorizar_ajustes`, distinto del autor; CHECK en base de datos). Se concede mientras el reporte está EN_REVISION y se exige al aprobar.
3. Ambas reglas están activas por defecto y son configurables por empresa. **La política es una PROPUESTA pendiente de ratificación administrativa antes de producción**; cambiar una regla anula la ratificación; la interfaz lo muestra siempre.

## 5. Integración con Milenium (Codex) — sin duplicar su mecanismo
- `ProveedorFiscalTx.autorizadoTx(c, empresa, entidad, usuario)` tiene la misma firma y semántica que `autorizacionFiscalLabTx` de la rama de Codex (transaccional, bloquea la fila de autorización; el llamador mantiene la transacción). Un proveedor real solo implementa la interfaz.
- `entidadAcreditadaTx` y `atribucionViajesTx` son contratos de este lado que la rama de integración implementa sobre las primitivas publicadas de Codex (`tms_planes_viaje.entidad_fiscal_id`, `cont_entidades.activa`); ver `REP-SEM-08-01`. El laboratorio usa tablas sintéticas `rep_lab_fiscal_*` (no forman parte de ningún SQL de entrega). Ramas de Codex, PriceSmart y PR #719: sin tocar.
- La atribución fiscal de cada viaje forma parte de la huella aprobada.

## 6. Limitaciones y riesgos conocidos
- Triggers de inmutabilidad: leen el estado del reporte con `LOCK IN SHARE MODE` (REP-SEM-09); una modificación directa concurrente con una aprobación espera y es rechazada. Residual: el SQL directo bloquea línea→cabecera (orden inverso) y frente a la aplicación puede haber un interbloqueo resuelto por InnoDB (ver `REP-SEM-08-01 §5`).
- Los usuarios se muestran como `usuario #id` (no hay búsqueda de nombres en este módulo).
- El aviso PRELIMINAR solo desaparece en un reporte aprobado con huella e integridad verificadas (REP-SEM-09; `REP-SEM-08-01 §4`).
- La huella protege el contenido guardado y la atribución al momento de consultar; no sustituye la validación de negocio.
- Requiere aplicar `08-001` y `08-002` en cada base real con **autorización explícita**; sin ellos el servicio responde 503 (no opera a medias).

## 7. Verificación (véase el informe final y `evidencia-f6/`)
tsc y ESLint limpios; módulo completo 442 pruebas en MariaDB (44 nuevas de aprobación en base, 54 de huella, 8 HTTP, 4 de puerto fiscal); recorrido Playwright con Chrome real 45/45 con capturas; 44 mutaciones nuevas; CI GitHub Actions con `mariadb:11.8.9` (SHA y run en el informe de entrega).

## 8. Pendiente fuera de F6
Ratificación de la política por Administración; integración del proveedor fiscal real y revisión de sus contratos; definición de IVA por Contabilidad; F7 (no iniciada); validación de negocio.
