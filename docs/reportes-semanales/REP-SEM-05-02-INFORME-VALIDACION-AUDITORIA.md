# REP-SEM-05-02 — Informe de validación de la ronda de auditoría independiente

Rama: `claude/reportes-semanales-auditoria`. Base de la ronda: SHA `17246b0307038b5ffcc824697f7d606bfa5a47ea` (CI MariaDB 11.8.9 en verde).
Sin merge, sin despliegues, sin migraciones SQL ni cambios en producción. No se tocó PriceSmart, el PR #719 ni ramas de Codex.
Estado según CLAUDE.md §10: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE** (pruebas automáticas, MariaDB desechable, recorrido Playwright). No está «aprobado para producción».

## Hallazgo 1 — `modeloDisponible()` incompleto
- Antes: contaba columnas de un subconjunto; una instalación parcial (índice único ausente, columna generada sustituida, tabla de plantillas ausente…) podía pasar o fallar a mitad de una sentencia (500).
- Ahora: `modelo-requerido.ts` define TODAS las tablas y columnas que usa F3 (8 tablas) y los 5 índices únicos que sostienen las garantías (`plan_vigente_id` generada y única, `clave_envio`, `numero`, secuencias, historial). Lo usan por igual el servicio de borradores y `consultarViajes` (diagnóstico `BORRADORES_NO_DISPONIBLES`).
- Defensa adicional: un errno 1146/1054/1176/1072 durante una transacción o lectura se convierte en `BORRADORES_NO_DISPONIBLES` (503), nunca un 500.
- Pruebas MariaDB (`borradores-parcial.db.test.ts`, 28): cada caso instala el modelo completo, le quita UN elemento y ejecuta las 8 operaciones del servicio + `consultarViajes`: 6 tablas ausentes, 13 columnas ausentes, 5 índices únicos ausentes, `plan_vigente_id` no generada, y base sin ningún `rep_*`. Todas responden 503 `BORRADORES_NO_DISPONIBLES` sin excepción y sin escribir nada. Más una prueba pura de la evaluación (cada columna/índice faltante se nombra).
- Mutaciones I01–I03 detectadas.

## Hallazgo 2 — `ver_reportes` ≠ `gestionar_borradores` en la interfaz
- Servidor: las respuestas de lista, detalle (permiso sobre la entidad concreta del reporte) y viajes incluyen `permisos.gestionar`; ante un fallo del guard se oculta (nunca por omisión). El contexto de creación ahora exige `gestionar_borradores`.
- UI: sin `permisos.gestionar` no se muestran casillas de selección, «Crear borrador», casillas/formulario de retiro, «Incorporar viajes» ni «Período del reporte»; la lista y el detalle siguen consultables. El servidor sigue exigiendo el permiso en cada escritura (403 `SOLO_LECTURA`).
- Pruebas: HTTP (lector vs gestor, otra entidad, fallo del guard, 5 escrituras → 403 sin invocar el servicio) y Playwright con usuario `lab.lector` (L1–L5, capturas 15–17). Mutaciones I06–I10 detectadas.

## Hallazgo 3 — `autorizarRepSem()`
- Con entidad solicitada, si el proveedor devuelve `permitido=true` sin incluirla (vacía, ausente, `null`, otras entidades, valores inválidos o no-arreglo) ⇒ `SIN_AUTORIZACION_ENTIDAD`. Con la entidad incluida se concede solo esa. Sin entidad solicitada el comportamiento no cambia.
- Pruebas en `autorizacion.test.ts` (33). Mutación I04 detectada.

## Adicional — viaje ya vigente en el MISMO reporte
- `incorporarViajes` devuelve `VIAJES_NO_ELEGIBLES` (422) con el rechazo `YA_EN_ESTE_REPORTE` («El viaje ya está en este reporte»), distinto de `YA_EN_REPORTE` (otro reporte); todo o nada, versión/líneas/historial intactos. Prueba MariaDB + mutación I05.

## Resultados (MariaDB local 10.11.14 desechable; CI usa 11.8.9)
| Verificación | Resultado |
|---|---|
| `npx tsc --noEmit --incremental false` | sin errores |
| ESLint dirigido (lib, api, UI de reportes-semanales) | sin errores |
| Vitest `src/lib/reportes-semanales` | 9 archivos, 162 pruebas, 0 omitidas |
| Mutaciones de código | 56/56 detectadas (46 previas + I01–I10) |
| Recorrido Playwright (Chrome real) | 29/29 (24 previas + L1–L5) |
| GitHub Actions MariaDB 11.8.9 | ver el run del SHA publicado |

Ajustes de prueba: tope de sentencias de datos de `consultarViajes` 9→11 (+2 constantes del sondeo exacto de esquema, sin N+1); el recorrido reintenta ante 500 transitorios de compilación de `next dev` (ajenos a la aplicación).

## Limitaciones
- La base local es 10.11; el error 1020 de 11.8 solo se valida en CI. Contrato de autorización fiscal real con Milenium pendiente (puerto de producción sigue `NO_INTEGRADO`). F7 no iniciada. Las pruebas de UI son Playwright en laboratorio, no pruebas de componentes automatizadas en CI.
