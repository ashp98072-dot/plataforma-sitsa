# REP-SEM-06-04 — Informe: observaciones 1–4, F4c (persistencia económica) y F4d (interfaz y recorrido)

Base: `f0f08baeac1b0c6f07f57dc725f58191a7764063` (CI `48827573465` = success, MariaDB 11.8.9). Rama `claude/reportes-semanales-auditoria`. Alcance: solo Reportes semanales; sin merge, sin despliegues, sin migraciones de producción, sin tocar PriceSmart, PR #719 ni ramas de Codex. F5, F6 y F7 **no** iniciadas. Las tarifas comerciales, los costos y la rentabilidad son información de administración **interna** de la empresa transportista y **no forman parte del contrato de la API de PriceSmart**. No se asume IVA: `precio_incluye_iva` permanece sin configurar mientras Contabilidad no lo autorice.

Estado por nivel (CLAUDE.md §10): **IMPLEMENTADO** y **VERIFICADO TÉCNICAMENTE** (tsc, ESLint, vitest, MariaDB 10.11 local, mutaciones, recorrido Playwright). **PROBADO en CI sobre MariaDB 11.8.9: pendiente del resultado del CI de este SHA.** **NO aprobado para producción**: la autorización fiscal real sigue sin integrar (`NO_INTEGRADO`, denegar por defecto) y el SQL aditivo no se ha ejecutado fuera de bases desechables.

## 1. Observación 1 — monedas desconocidas
- `moneda.ts` (`clasificarMoneda`): `GTQ`/`Q`/`QTZ` explícitas ⇒ GTQ; `null`/ausente/vacío/espacios ⇒ **`NO_DETERMINADA`** (no se convierte en GTQ); otro código ⇒ `OTRA`. Reportes semanales ya no depende de `normalizarMoneda` de Facturación (que trata vacío/null como GTQ).
- Cálculo: `MONEDA_NO_DETERMINADA` y `MONEDA_NO_SOPORTADA` no producen monto. Adopción: moneda vacía de Programación ⇒ no adoptable; «Q» explícita ⇒ adoptable, se guarda `GTQ` y la original en `origen_moneda`. Una moneda no determinada solo se resuelve con `CONFIRMAR_MONEDA` (solo GTQ, permiso `ajustar_montos`, motivo, quién y cuándo).
- Criterio para coordinar con Milenium: `REP-SEM-06-03`. No se tocaron ramas de Codex.

## 2. Observación 2 — autorización fiscal y alcance del catálogo
- Decisión: el catálogo es **por cliente**; el acceso económico exige autorización sobre **todas** las entidades vinculadas a plantillas BORRADOR/VIGENTE del cliente. Con una de dos entidades: 404 (sin revelar existencia) en consulta, rutas, alta, reemplazo, cierre, historial, vista previa, adopción, replay, economía, cálculo, ajustes e historial económico, sin escribir. Plantilla RETIRADA no cuenta; cliente sin entidades vinculadas no se concede. Detalle en `REP-SEM-06-03`.
- Pruebas: `tarifas.db.test.ts` (escenario de dos entidades, incluye rutas), `economia.db.test.ts` (aislamiento) y Playwright E1 (UI y API: 404/404/404).

## 3. Observación 3 — vigencias del modelo
- `evaluarDdlTarifas` (pura): exige `PERIOD FOR vigencia (vigente_desde, vigente_hasta_excl)`, un UNIQUE cuyo último componente es `vigencia WITHOUT OVERLAPS` con las columnas previas exactamente {empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda}, y los CHECK `monto > 0` y `vigente_hasta_excl > vigente_desde`.
- Pruebas negativas (`modelo-tarifas.test.ts` + `tarifas.db.test.ts` contra MariaDB): PERIOD con otro nombre u otras columnas; WITHOUT OVERLAPS sobre otro alcance; UNIQUE común con PERIOD presente; CHECK de monto o de período ausente/incorrecto.

## 4. Observación 4 — montos en respuestas
- Crear/reemplazar/cerrar omiten `monto` si el actor no tiene `ver_tarifas`; la vista previa exige `adoptar_tarifas` **y** `ver_tarifas`; la adopción y las respuestas de calcular/ajustar solo devuelven conteos.
- **Fuga cerrada en el detalle del reporte**: `obtenerReporte` ya no devuelve `monto` sin la opción `incluirMontos` y el HTTP la activa solo con `ver_tarifas`, además de redactar si `ver_tarifas` no cubre la entidad del reporte. Con F4c esto era una fuga real (el detalle devolvía `monto_final` con solo `ver_reportes`).

## 5. F4c — persistencia del cálculo y ajustes
- SQL aditivo `REP-SEM-06-002-economia-lineas-aditivo.sql` (4 tablas nuevas, `CREATE TABLE IF NOT EXISTS`, idempotente; **no ejecutado en ninguna base real**): `rep_eco_operaciones` (idempotencia), `rep_linea_economia`, `rep_linea_calculos` y `rep_linea_eco_historial` (los dos últimos append-only, con microsegundos para ordenar).
- `economia.ts`: `calcularReporte` (≤500 líneas, omite las sin cambios, huella de entradas), `corregirLinea` (AJUSTE_MONTO, CORTESIA, REVERTIR_AJUSTE, CONFIRMAR_MONEDA, CORREGIR_KM, CORREGIR_TAMANO), `obtenerEconomia` (detección de desfase: SIN_CALCULAR / ENTRADA_CAMBIO / CATALOGO_CAMBIO) e `historialEconomico`. Solo un BORRADOR es editable; versión optimista; idempotencia por clave y huella; esquema incompleto ⇒ 503; el recálculo **nunca** sobrescribe un ajuste ni una cortesía; un monto en cero solo como cortesía expresa; el historial guarda valor original, valor ajustado, motivo, usuario y autorizador; las tarifas históricas de reportes ya calculados se conservan (no se puede reemplazar una tarifa ya usada hacia atrás: `VIGENCIA_USADA`).
- Permiso nuevo `ajustar_montos` (autorización expresa, independiente del nivel de tarifas). Contrato en `REP-SEM-06-01`.
- HTTP `http-economia.ts` y rutas `/reportes/[id]/economia`, `/economia/calcular`, `/economia/lineas/[lineaId]` (GET historial, POST corregir): leer = `ver_reportes`+`ver_tarifas`; calcular = `gestionar_borradores`+`gestionar_tarifas`; ajustar = `gestionar_borradores`+`ajustar_montos`; mismo origen, cuerpo ≤64 KB, sin caché.

## 6. F4d — interfaz
- `/e/[slug]/admin/reportes-semanales/tarifas`: listado por cliente, alta, reemplazo, cierre, historial, **vista previa y adopción desde Programación**; los controles se muestran según los permisos que informa el servidor (consulta ≠ gestión ≠ adopción). Nueva ruta de apoyo `GET /tarifas/rutas` (sin montos).
- Panel «Economía del reporte» en el detalle: totales, calcular/recalcular, ajustes y correcciones con motivo, desfase por línea («hoy daría X»), historial por línea. Sin `ver_tarifas` el panel no muestra ningún monto.

## 7. Resultados (local: MariaDB 10.11.14 desechable; el CI usa 11.8.9)
- `npx tsc --noEmit`: limpio. ESLint dirigido: limpio.
- Vitest `src/lib/reportes-semanales`: **285 pruebas, 0 fallidas, 0 omitidas**; archivos DB completos: viajes-consulta 20, viajes-consulta-f2h 6, borradores 26, borradores-parcial 34, tarifas 36, **economia 26**.
- Mutaciones: ver §8.
- Recorrido Playwright (Chrome real, laboratorio sintético, `scripts/ci/rep-sem/recorrido-f4.sh`): **25 de 25 OK**; 15 capturas en `evidencia-f4/` (consulta de solo lectura, gestión sin adopción, una entidad de dos sin acceso, vista previa y adopción, alta y rechazo de monto cero, historial, economía sin calcular, moneda no determinada, ajuste manual, desfase, recálculo que conserva el ajuste con historial, lector sin montos, móvil). Programación (viajes, tarifas, rutas), Flota y Facturación no cambiaron (checksums idénticos).
- Pruebas previas no afectadas no se repitieron fuera de la corrida completa de vitest y de las mutaciones.

## 8. Mutaciones
Se añadieron 35 mutaciones (J13–J15, K37–K46, L01–L13, M01–M05, M07–M10); dos sobrevivieron en la primera corrida (L02, L13) y se cerraron con pruebas nuevas (ajuste que sobrevive a un recálculo sin tarifa; misma clave en dos reportes a la vez). Además, 8 mutaciones previas (J08, K04, K05, K09, K10, K27, K33, K34) quedaron «no aplicables» porque el código que mutaban cambió en esta ronda; se reformularon y se detectan todas (K33 se reformuló además porque su primera versión sobrevivía). Resultado: corrida completa de 140 + base = 132 detectadas en la primera pasada y las 8 reformuladas detectadas en una segunda pasada con `--solo` (0 supervivientes). No se corrió una tercera pasada completa tras reformular.

## 9. Limitaciones y pendientes
- Autorización fiscal real: sigue `NO_INTEGRADO` (denegar por defecto); contrato en `REP-SEM-06-01`, a coordinar con Milenium (mapeo de `ver/gestionar/adoptar_tarifas` y `ajustar_montos`, segundo aprobador de cortesías).
- Configuración de IVA por cliente/plantilla (D3) aún no existe: ningún cálculo la asume.
- El detalle muestra «Sin restricciones para facturar» sin considerar aún el estado económico (F5+; no iniciada).
- Facturación futura debe usar los montos aprobados; no implementado (F6/F7, no iniciadas).
- Verificado solo sobre MariaDB 10.11 local; el resultado en 11.8.9 depende del CI de este SHA.
