# REP-SEM-06-02 — Informe: corrección residual F3 + F4a (motor de cálculo) + F4b (catálogo de tarifas)

Rama: `claude/reportes-semanales-auditoria`. Base: SHA `68c419345fcbab997c077f0f9ae664604a3894b6` (CI 48664139634 en verde, MariaDB 11.8.9).
Sin merge, sin despliegues, sin migraciones de producción. No se tocó PriceSmart, PR #719, ramas de Codex, Programación, Flota, Facturación ni CxC (solo se LEEN `tms_ruta_tarifas` / `tms_cliente_rutas`). No se inició F4c/F4d, F5, F6 ni F7.
Estado (CLAUDE.md §10): **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE**. No «aprobado para producción». Sin UI de tarifas todavía (F4d).

## 1. Corrección residual F3 — expresión de `plan_vigente_id`
- `sondearModelo` ahora lee `generation_expression` y exige que, normalizada (sin comillas invertidas, paréntesis, espacios ni mayúsculas), sea exactamente `case when vigente = 1 then plan_id else null end`: la garantía «un único reporte vigente por viaje» depende de eso, no solo de que la columna sea generada y única.
- Pruebas negativas (MariaDB, `borradores-parcial.db.test.ts`, de 28 a **34**): columna generada con expresión incorrecta — `plan_id` siempre; `vigente = 0`; usa `reporte_id`; `retirada = 0`; `vigente >= 1` — cada una ⇒ las 8 operaciones responden 503 sin escribir; más una prueba pura de normalización/evaluación. Mutación **I11** detectada.
- Limitación: el renderizado de `generation_expression` en 11.8 solo se confirma en el CI (localmente es 10.11).

## 2. F4a — motor de cálculo puro (`calculo.ts`, sin acceso a base)
- Solo `Decimal` (clon local de decimal.js: no altera la configuración global de Facturación). Redondeo mitad hacia arriba a 2 decimales una sola vez sobre el importe de la línea.
- Precedencia determinista RUTA+TAMAÑO > RUTA > TAMAÑO > GENERAL; más de una ganadora ⇒ `AMBIGUA` (no se elige ninguna). Vigencia por **fecha de servicio** `[desde, hasta)`. Aislamiento por empresa y cliente. Solo GTQ. Importe 0 ⇒ `MONTO_CERO` (nunca automático; cortesías = flujo autorizado aparte, F4c).
- D9: Flota guarda los km como INT (odómetro) ⇒ el motor acepta solo enteros no negativos; un decimal se rechaza (no se trunca ni se inventa). `km` ausente ⇒ `SIN_KM`, jamás 0. Si se requirieran decimales, hace falta una migración futura (`km_origen`/`km_final` son INT).
- Pruebas (`calculo.test.ts`, **23**): casos reales (335×9.37=3138.95, 345×9.37=3232.65, 480×8.37=4017.60), frontera de vigencia (1320→1425 el 2026-09-28), Ultrus 5T/10T, precedencia en todas las permutaciones, ambigüedad, aislamiento, redondeo, oráculo BigInt de 3000 casos, magnitudes grandes, pureza. Mutaciones **J01–J12** detectadas.
- Recalcular nunca sobrescribe ajustes manuales y la diferencia calculado/ajustado se distingue (`clasificarDiferencia`); su aplicación sobre líneas es F4c (no iniciada).

## 3. F4b — catálogo de tarifas (`tarifas.ts`, HTTP `http-tarifas.ts`, rutas bajo `/api/empresas/[slug]/reportes-semanales/tarifas/…`)
- **D1** `rep_tarifas` es la fuente económica. **Adopción controlada** desde Programación: vista previa de solo lectura (no escribe) → adopción explícita por ítems (≤200) con motivo, clave idempotente, huella de lo previsualizado (cambió Programación ⇒ 409 `PREVIA_OBSOLETA`), todo o nada, procedencia en `rep_tarifa_adopciones` (UNIQUE por origen: no se adopta dos veces). Nunca hay sincronización automática ni silenciosa. Estados por fila: ADOPTABLE, YA_ADOPTADA, CONFLICTO_TARIFA_EXISTENTE, CONFLICTO_ENTRE_ORIGENES, MONEDA_NO_SOPORTADA, MONTO_INVALIDO, VIGENCIA_INVALIDA. El fin inclusivo de Programación se convierte en fin exclusivo (+1 día).
- Las tarifas son **inmutables**: solo se CIERRAN o se REEMPLAZAN (cierra la vigente y crea otra desde una fecha posterior). Una tarifa usada por líneas no puede cerrarse/reemplazarse dejando fuera su última fecha de servicio ⇒ el historial de reportes no cambia. No se borran (FK RESTRICT). Cada cambio queda en `rep_tarifa_historial` (append-only) con motivo, usuario y autorizador.
- Traslapes: `PERIOD … WITHOUT OVERLAPS` en la base; el servicio traduce 1062 a `TARIFA_TRASLAPE` y reintenta una vez las carreras de la misma clave. Fila bloqueada (`FOR UPDATE`) al reemplazar/cerrar.
- Dinero solo como cadena decimal (`^\d{1,10}(\.\d{1,4})?$`, > 0); float rechazado. Solo GTQ.
- Aislamiento: empresa de la sesión; el cliente debe ser de la empresa y tener plantilla BORRADOR/VIGENTE con una entidad autorizada del actor; ruta del mismo cliente; cualquier otro caso ⇒ 404 sin revelar existencia (también en replays).
- Permisos nuevos `ver_tarifas` < `gestionar_tarifas` < `adoptar_tarifas` (ver `REP-SEM-06-01-CONTRATO-PERMISOS-TARIFAS.md`); los montos solo salen por rutas con `ver_tarifas`+; solo lectura no gestiona. Origen same-site y cuerpo ≤64 KB en escrituras.
- Esquema incompleto (tablas, columnas, únicos, `WITHOUT OVERLAPS`/`PERIOD`, Programación) ⇒ 503 `TARIFAS_NO_DISPONIBLES`, nunca 500 ni escritura.
- D7: SQL aditivo `borrador-sql/REP-SEM-06-001-tarifas-adopcion-aditivo.sql` (`CREATE TABLE IF NOT EXISTS`, idempotente), **probado solo en MariaDB desechable**; no se aplicó a ninguna base real.
- Pruebas: `autorizacion.test.ts` (+6, total 39), `http-tarifas.test.ts` (**7**), `tarifas.db.test.ts` (**29**, MariaDB; estable en 3 corridas): validación, fronteras y traslapes, reemplazo/cierre, historia usada, concurrencia (creaciones, misma clave, reemplazos), 1020 inyectado, bloqueo de fila, aislamiento (entidad/empresa/ruta/replay), adopción (previa sin escritura, atómica, 200 ítems, obsoleta, carrera), esquemas parciales, SQL idempotente. Mutaciones **K01–K36** detectadas.

## 4. Resultados locales (MariaDB 10.11.14 desechable; el CI usa 11.8.9)
| Verificación | Resultado |
|---|---|
| `npx tsc --noEmit --incremental false` | sin errores |
| ESLint dirigido (lib, api) | sin errores |
| Vitest `src/lib/reportes-semanales` | 12 archivos, 233 pruebas, 0 omitidas |
| Mutaciones de código | **105/105 detectadas** (56 previas + I11 + J01–J12 + K01–K36); durante la ronda 5 sobrevivieron (patrón inaplicable en J11/K10; K11, K21, K33 y K15 eran pruebas débiles o equivalentes) y se corrigieron con pruebas nuevas (bloqueo de fila verificado con 1205, UNIQUE común con PERIOD presente, 8 rondas de carrera de la misma clave) |
| GitHub Actions MariaDB 11.8.9 | ver el run del SHA publicado |

## 5. Decisiones del usuario y estado
- D1 ✔ (adopción controlada). D2 ✔ (fecha de servicio en el motor y la vigencia). D7 ✔ (SQL solo en base desechable). D9 ✔ (INT, solo enteros).
- D3 (IVA configurable, autorización de Contabilidad), D4 (cargos adicionales separados), D5 (diferencias con motivo/autorización), D6 (cortesías), D8 (tamaño del vehículo con correcciones autorizadas): **diseño aceptado, implementación en F4c — no iniciada**. D3 sigue con decisión comercial pendiente; no se asume IVA incluido ni agregado.

## 6. Limitaciones y pendientes
- Base local 10.11 vs CI 11.8.9 (1020 y render de la expresión generada solo en CI). Contrato real de autorización fiscal con Milenium pendiente (puerto de producción `NO_INTEGRADO`). Sin UI de tarifas (F4d). Las líneas todavía no usan `rep_tarifas` (F4c). F5, F6 y F7 no iniciadas. Por diseño, el catálogo exige `tms_cliente_rutas` (para validar rutas) y la adopción además `tms_ruta_tarifas`.
- Defensa en profundidad: filtrar la tarifa por empresa en `cargarTarifa` es redundante con `clienteAutorizado` (que también filtra por empresa); por eso la mutación de la capa se evalúa sobre la comprobación de cliente/entidad (K11).
