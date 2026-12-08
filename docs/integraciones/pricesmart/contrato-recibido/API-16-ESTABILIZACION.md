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
| H22 | Auxiliar ausente en el resumen de cierre durante la carga inicial; «Camión 2.5 t (ficticio) (no activo en el catálogo)» mientras cargaban los catálogos (texto exacto observado por el propietario en API-15) | **Corregido (2 partes, sin tocar reglas de guardado/cierre).** (1) El resumen mostraba «Auxiliares: —» hasta que cargaba el catálogo RRHH; `auxiliaresParaResumenCierre` usa los auxiliares guardados del plan mientras el catálogo carga (3 pruebas). (2) **Reproducido**: `opcionesVehiculoSolicitado([], {id, nombre})` devolvía «Camión 2.5 t (ficticio) (no activo en el catálogo)» porque `vehiculosSolicitables` arranca vacío y se llena de forma asíncrona. Ahora la marca solo se agrega cuando `estadoCatalogos === "listo"` (3 pruebas; con el catálogo cargado y el vehículo realmente inactivo la marca se conserva). Falta la confirmación manual del propietario. |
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

## Resultados de CI por SHA
Los workflows disparados por `pull_request` para `ccc0bb9` quedaron atascados en cola ~12 h sin crear jobs (incidencia de GitHub; sin cambios en el repositorio) y el dorado de `push` terminó en `startup_failure`. Se relanzaron los mismos workflows con `workflow_dispatch` sobre la rama y el mismo SHA.

| SHA | Qué contiene | Resultado |
|---|---|---|
| `636de9e` | API-16 completo | límites ✓, Canecas ✓, Sandbox ✓; E2E MariaDB ✗ (2 pruebas propias: ubicación de `deliveryEvidence`, µs vs ms); dorado ✗ (`esquema-operativo.mjs` ausente de la superposición) |
| `15728bc` | corrige esas 2 aserciones y añade `golden-match.ts` a la superposición | límites ✓, Canecas ✓, **E2E MariaDB ✓ (122/122)**; dorado ✗ (diferencia real: `estadoSolicitud`) |
| `ccc0bb9` | el dorado sobre bases antiguas retira solo `estadoSolicitud`; el código de la aplicación es idéntico a `15728bc` | límites ✓, E2E MariaDB ✓, Canecas ✓, **dorado ✓ en las 3 bases**, Sandbox ✓ (todo por `workflow_dispatch`: runs 48066056092, 48066067512, 48066061147, 48066073394 y 48065232793) |
| `53ad8de` | corrección H22 parte 1 (auxiliares del resumen de cierre) | límites ✓, E2E MariaDB ✓, Canecas ✓, Sandbox ✓ (`pull_request`). El dorado no se dispara: sus filtros de ruta no incluyen estos archivos; vale el de `ccc0bb9` (el código que compara es el mismo) |
| definitivo (ver README del PR / informe) | corrección H22 parte 2 (etiqueta del vehículo solicitado) + procedimiento Windows | verificado localmente: `tsc --noEmit` limpio, ESLint limpio, 468/469 pruebas de Programación y `tms` (la única falla es la preexistente de exportar imagen); CI: ver informe de entrega |

## La adaptación de `estadoSolicitud` no oculta regresiones
- Alcance exacto: el paso del workflow ejecuta `jq` sobre la **copia** del archivo dorado dentro del checkout de la base y borra únicamente la clave `estadoSolicitud` (diferencia verificada: 2 líneas, `campos_de_origen` y `origen_fila_propia`). Todo lo demás (estados, cabeceras, cuerpos, las 31 respuestas) se compara completo.
- El campo pertenece a la vista interna de la bandeja de Operaciones, no al contrato externo (commit `f493b7b`); las bases antiguas no lo emiten.
- **HEAD no usa la adaptación**: `golden-responses.e2e.ts` forma parte del E2E de MariaDB y compara las respuestas de HEAD contra el archivo dorado **completo** (con `estadoSolicitud`); pasó en `15728bc`. Si HEAD dejara de emitirlo o cambiara su valor, esa prueba fallaría.
- Las 3 bases siguen validando que contrato externo y bandeja no cambiaron salvo ese campo aditivo.

## Fallos preexistentes (reproducidos en la base `de3b051`, sin cambios de API-16)
Reproducción: `git archive de3b051` en un directorio aparte con el mismo `node_modules`.
- `src/lib/flota` y `src/app/api/portal`: **53 fallos en 9 archivos** (`cb2/http-origin` 3, `cb2/resumen-corte` 2, `cb2/terceros` 2, `combustible-04a-secuencias` 25, `combustible-autorizacion-http` 7, `combustible-estaciones-http` 1, `edicion-vehiculos-multiempresa` 10, `tipo-unidad-flota` 2, `vehiculos-catalogo` 1). Causas observadas: SQL simulado sin previsión para `information_schema.TABLES … flota_cb2_placas_equivalencias`, respuestas 500 y «Faltan DB_USER / DB_NAME en variables de entorno». Con API-16 son los mismos 53.
- `programacion-exportar-imagen-wiring.test.ts`: 1 falla en la base («solo existe en Programación…»; referencias de cuadrilla, PR #627).
- `scripts/ci/pricesmart-api06a/netguard.test.ts`: falla en la base con «acceso de red prohibido fuera de 127.0.0.1:<puerto del laboratorio>» en esta máquina. En la base fallaban además `executor.test.ts` y `safety.test.ts` (rutas de Windows en Linux); esas dos **sí** las corrige API-16 (H13).
No se tocó ninguno de los tres grupos.

## Pendientes / fuera de alcance
- H22: confirmación manual del propietario con el laboratorio API-16 (ver `API-16-PROCEDIMIENTO-WINDOWS.md`).
- Sin nueva política de inicio anticipado (H18) ni de rechazo de fotografías: solo propuestas.
- Decisiones de PriceSmart de API-15 (typeDelivery, orderId, clubes, teléfono, offsets, **D13**) siguen pendientes; no hay aceptación ni homologación oficial acreditada.
- Kit Windows: `iniciar`/`detener` solo cambian el SHA respecto de API-15; `agregar-personal-lab.ps1` incorpora TEMP/TMP/TMPDIR. Sin ejecutar en Windows. El SHA fijado es `ccc0bb9`.
- Los 4 workflows de `pull_request` de `ccc0bb9` siguen en cola: no cuentan como evidencia.
- Procedimiento de conservación de evidencias API-15, detención segura e instalación de API-16: `API-16-PROCEDIMIENTO-WINDOWS.md`.
