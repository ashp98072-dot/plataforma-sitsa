# PriceSmart — API-16: estabilización tras la validación manual integral

Base: `de3b0515be09e72cf3a0775e2ee908e90c5d3736` (API-15). Runtime DESHABILITADO, interruptor OFF, datos sintéticos, sin credenciales reales. El laboratorio Windows en uso **no se tocó**.

Vocabulario: **IMPLEMENTADO** (código escrito) ≠ **VERIFICADO TÉCNICAMENTE** (tsc, ESLint, pruebas unitarias/estáticas locales) ≠ **PROBADO** (E2E con MariaDB 11.8.9 en CI) ≠ **APROBADO PARA PRODUCCIÓN** (nada lo está). El recorrido manual de API-15 acredita el flujo funcional en Windows con datos ficticios; **no** acredita aceptación oficial de PriceSmart ni homologación.

## Evidencia manual acreditada (Windows, MariaDB 11.8.9)
Orden `PMjid3eo5w` → plan `PLAN-20261210-001`, unidad `LAB-A-C25`, Piloto/Auxiliar Laboratorio 01, km 150000→150025, tarifa ficticia Q1250. La API terminó con `proposedStatus: CLOSED_ADMINISTRATIVE`, `deliveryEvidence.level: PILOT_CONFIRMED_ALL` (`pilotConfirmed:1`, `deliveryStops:1`), `confirmsDelivery:false`, `publishable:false`, `blockedBy:D13_PENDING`.

## Matriz de hallazgos

| # | Hallazgo | Acción | Estado |
|---|---|---|---|
| H12A | Guardado sin hora explícita | Prueba negativa de navegador (NB.5, API-15) y pruebas unitarias de `errorHoraCargaFaltante`/`horaCargaInicial`; un plan **nuevo manual** conserva 08:00 (regla existente sin cambio) | VERIFICADO TÉCNICAMENTE; E2E en CI |
| H12B | Advertencias mientras cargan catálogos | Estado `cargando/listo/error` con guarda de guardado (API-15). **Regresiones propias de API-15 corregidas**: 4 pruebas de `programacion/` estaban rotas (ventana de props de `PilotoSelect/PlacaSelect`, contexto aislado de `onSubmit`) | CORREGIDO; VERIFICADO TÉCNICAMENTE |
| H22 | Avisos prematuros de «vehículo inactivo»/«datos incompletos» | **No reproducido por lectura de código**: los selectores ya respetan `cargando` y no hay un aviso de «inactivo» calculado en el cliente antes de cargar. Queda mitigado por la guarda de guardado. **Pendiente**: texto exacto o captura del aviso | PENDIENTE de reproducción |
| H13 | Identidad de procesos Windows | `processMatches`/`labChildBelongs` usan semántica `path.win32` (idéntica en Windows), por lo que sus pruebas (antes rojas en Linux) ahora pasan en ambos SO; la guarda no se debilitó. PID reutilizado ya cubierto (17 pruebas) | VERIFICADO TÉCNICAMENTE; Windows real sin ejecutar |
| H14 | Fechas UTC de cancelaciones y reintentos con TZ Guatemala | Cancelación (RB.1/RB.2) y ahora **reintento y reconocimiento** (RC.4b): la bandeja debe coincidir exactamente con el instante UTC guardado y el reconocimiento ser «ahora» ±5 min. App del CI en `TZ=America/Guatemala`. Sin desplazamientos arbitrarios | E2E en CI |
| H15 | `agregar-personal-lab.ps1` sin TEMP del laboratorio | Fija `TEMP/TMP/TMPDIR` al `tmp` del laboratorio, valida que exista, y **restaura** los valores previos (o los elimina si no existían) en `finally` | IMPLEMENTADO; sin ejecutar en Windows |
| H16 | «Piloto indispuesto» automático | Sin motivo preseleccionado. Asignación inicial (plan sin recursos) → «Asignación inicial». En un cambio real el operador debe elegir; el servidor sigue exigiéndolo igual | VERIFICADO TÉCNICAMENTE |
| H17 | Origen/destino reales en el portal | Derivados de las paradas programadas (primera Carga / última Entrega-Descarga); el lugar legado es respaldo. **Defecto encontrado**: si no había destino, el servidor guardaba el **nombre del cliente** como destino del viaje; se eliminó | VERIFICADO TÉCNICAMENTE |
| H18 | Inicio anticipado | **Auditoría abajo** + propuesta; sin nueva política | AUDITADO |
| H19 | Separación de cierres | Sin cambios de política. El E2E integral (RP.2) distingue: llegada del piloto (cierre técnico, plan sigue «En ruta») → confirmación del piloto → cierre administrativo → `officialAcceptance: NOT_ACCEPTED_BY_PRICESMART`; D13 se conserva | E2E en CI |
| H20 | POST 9 pisaba variables | Orden válida con variables propias (`received*`); prueba negativa **solo con variables locales**; 7 consultas por estado (`orderIdEstado_<ESTADO>`) que solo leen y se omiten si la variable está vacía. Verificado por prueba estática | VERIFICADO TÉCNICAMENTE (CLI de Postman no ejecutado aquí) |
| H21 | Mensajes contradictorios En ruta vs revisión de cierre | El aviso «En ruta: no se puede modificar» solo aparece En ruta **sin llegada** | VERIFICADO TÉCNICAMENTE |
| H23 | Filtro de cerrados y contadores | **Contadores**: «En ruta» contaba también los viajes ya llegados (pendientes de cierre); ahora se cuentan solo como «Pendientes de cierre». **Filtro de cerrados — causa probable**: la pestaña «Viajes cerrados» usa un rango de fechas que termina hoy; un viaje cerrado con **fecha futura** (consecuencia del inicio anticipado, H18) queda fuera. El E2E lo comprueba a nivel API (aparece por `planId` o al cubrir su fecha). No se cambió el rango por defecto | Contadores CORREGIDOS; filtro: CAUSA PROBABLE, decisión pendiente |
| H24/H25 | Tarifa en el cierre | La guarda del servidor se conserva (sin tarifa guardada no se cierra; Q0.00 sí cuenta). La confirmación muestra la tarifa **guardada**, marca «edición SIN GUARDAR» y deshabilita «Confirmar cierre» si difiere | VERIFICADO TÉCNICAMENTE; E2E cubre la guarda |
| Fotos | Aceptación de fotos negras | **Auditoría abajo**; analizador propuesto (sin cablear) | PROPUESTA |
| Dorado | Workflow fallido desde API-14 | Causa: `run-linux.mjs` (superpuesto) importa `esquema-operativo.mjs`, que **no se superponía** → `ERR_MODULE_NOT_FOUND` en las 3 bases. Las 3 bases tienen los SQL y el código requeridos. Tras corregirlo apareció una segunda causa del mismo tipo: `golden-match.ts` (importado por `golden-responses.e2e.ts`) tampoco se superponía. Se agregan ambos archivos a la superposición; ninguna comprobación ni prueba se eliminó | A CONFIRMAR en CI |

## Auditoría H18 — inicio anticipado
- `POST /api/portal/viajes` con `planId` explícito solo valida: plan asignado al piloto, estado `Programado`/`Cargado`, unidad válida y vehículo activo. **No compara la fecha del plan con hoy ni la hora de carga.** El E2E RP.2 inicia hoy un plan fechado dentro de 3 días y funciona.
- La detección automática sin `planId` (`buscarPlanesParaSalida`) sí exige `fecha_plan = hoy`.
- `flota_viajes.fecha` se guarda con `CURDATE()`, no con la fecha del plan: viaje técnico y plan quedan con fechas distintas.
- Consecuencias: filtros por fecha (H23) y reportes por día pueden no coincidir.
- **Propuesta (no implementada, sin política general nueva):** autorización excepcional de Operaciones — una marca por plan (p. ej. `inicio_anticipado_autorizado_por/en/motivo`, auditada) que habilita al piloto a iniciar fuera de fecha; sin marca, el portal mostraría el aviso y solo registraría el intento. Requiere decisión funcional (¿ventana permitida?, ¿quién autoriza?, ¿SQL de columna?).

## Auditoría de fotografías
- `guardarUpload` valida solo extensión (jpg/png/webp/bmp/pdf), tamaño >0 y ≤50 MB y que haya GPS. No valida contenido: una foto negra, vacía o de 1×1 píxel se acepta (el E2E usa un JPEG de 1×1).
- **Propuesta no bloqueante:** `analizarCalidadFoto` (`src/lib/flota/evidencia-calidad.ts`, probado con imágenes generadas) detecta ilegible, dimensiones <320×240, muy oscura (luminancia media <12) y sin contraste (desv. <6). Sugerido: el portal avisa y pide repetir o confirmar («Usar de todos modos»), y guarda la marca para Operaciones; **no** rechazar. Faltaría decidir umbrales con fotos reales y si se aplica a PDF.

## Pendientes / fuera de alcance
- Falla preexistente `programacion-exportar-imagen-wiring.test.ts` (referencias en tests de cuadrilla, PR #627): no relacionada, no tocada.
- Falla preexistente `netguard.test.ts` en esta máquina (Node 22.23.5): guarda de seguridad de red, no tocada.
- 53 fallos preexistentes en `src/lib/flota` y `src/app/api/portal` (idénticos en la base): no tocados.
- Decisiones de PriceSmart de API-15 (typeDelivery, orderId, clubes, teléfono, offsets, D13) siguen pendientes.
- Kit Windows: re-fijar `$Sha` al SHA final y entregarlo tras la verificación en CI.
