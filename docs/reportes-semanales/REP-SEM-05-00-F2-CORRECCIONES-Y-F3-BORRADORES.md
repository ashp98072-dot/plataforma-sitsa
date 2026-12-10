# REP-SEM-05 — Correcciones F2 e implementación F3 (borradores persistentes)

Rama `claude/reportes-semanales-auditoria`. Último SHA auditado de partida: `b51b7a66ddcefaf29e24429e6f7df824bc297e26`. Sin merge, sin producción, sin SQL productivo, sin tocar PriceSmart, ramas de Codex, ni escribir en Programación/Flota/Facturación/CxC. **No se inicia F7.**

Niveles (CLAUDE.md §10): todo lo de abajo está **IMPLEMENTADO** y **VERIFICADO TÉCNICAMENTE / PROBADO en laboratorio**; **nada está aprobado para producción**.

## 1. Correcciones F2
| ID | Corrección | Dónde | Pruebas |
|---|---|---|---|
| H01 | Sin modelo `rep_*` (o esquema a medias) el estado de reporte es **DESCONOCIDO** (≠ SIN_REPORTE): no seleccionable, no facturable, con `diagnosticos` comprensibles; `BORRADORES_NO_DISPONIBLES` si faltan numeración/historial. La UI deshabilita «Crear borrador». | `viajes-consulta.ts`, `viajes-client.tsx` | `viajes-consulta-f2h.db.test.ts` (2), mutación F19 |
| H02 | Autorización por **usuario + empresa + entidad fiscal**; puerto sintético endurecido; laboratorio solo con prueba de identidad de base; producción bloqueada. Contrato para Milenium en `REP-SEM-05-01`. | `autorizacion.ts` | `autorizacion.test.ts` (32), F10–F13 |
| H03 | Conteo y página en **una instantánea** (`START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT`); nunca `IN ()`; página fuera de rango vacía y coherente. | `viajes-consulta.ts` | `viajes-consulta-f2h` (interferencia entre COUNT y página), F20 |
| H04 | Vínculo de factura de **otra empresa** ⇒ «Vínculo inconsistente»: no es «sin factura», bloquea selección/persistencia/facturación y no expone datos ajenos; filtro `inconsistente`. | `viajes-consulta.ts`, `validacion.ts` | `viajes-consulta-f2h`, F21, F22 |
| M1 | Flota con más de un registro por viaje ⇒ `MULTIPLE` (no se elige ni se suma). | `viajes-consulta.ts` | `viajes-consulta-f2h`, F23 |
| M2 | Selección se limpia al cambiar de empresa o cliente; barra flotante con relleno inferior (no oculta paginación); fechas visibles DD/MM/AAAA (ISO interno); filtros/paginación coherentes; opción «Vínculo inconsistente». | `viajes-client.tsx`, `page.tsx` (`key={slug}`), `presentacion.ts` | Recorrido Chrome C2, C5 |

## 2. F3 — borradores persistentes
Modelo (`REP-SEM-03-001`, v3): `rep_reportes.numero` (+`UNIQUE(empresa_id, numero)`), líneas con `modo_calculo/monto_*` **NULL** («sin tarifar»), `rep_secuencias`, `rep_reporte_historial` (acción, clave, huella, versión, motivo, detalle, usuario). Arnés F1: 13/13 (stubs y real).

Servicio `borradores.ts`:
- **Crear** desde viajes seleccionados: empresa/cliente/entidad/período, plantilla vigente, número único `RS-AAAA-NNNNNN` sin saltos (contador transaccional), líneas con **snapshot** (código, fecha, estado, placa, piloto, auxiliares, ruta, origen/destino, km) y referencia al viaje.
- **Todo o nada** con rechazos por viaje (`NO_ENCONTRADO`, `CANCELADO`, `YA_EN_REPORTE`, `FACTURADO`, `EN_BORRADOR_FACTURA`, `VINCULO_INCONSISTENTE`, `FUERA_DE_PERIODO`, `REPORTE_NO_VERIFICABLE`). Otra empresa u otro cliente se ve igual que «no existe».
- **Viajes no cerrados**: permitidos solo como borrador, marcados `NO_CERRADO` (restricción) y **nunca facturables**.
- **Editar período**, **incorporar** y **retirar** (motivo obligatorio, ≥ 5 caracteres; no se puede dejar el reporte sin líneas); cada operación revalida en servidor.
- **Idempotencia** (clave + huella de contenido: misma clave y contenido ⇒ mismo resultado; otro contenido ⇒ 409), **versión optimista** (`version_fila` ⇒ 409 `CONFLICTO_VERSION`), `UNIQUE(plan_vigente_id)` para impedir el mismo viaje en dos reportes y `LOCK IN SHARE MODE` sobre los viajes (bloqueo de lectura, no escritura).
- **Historial** con usuario, fecha, versión y motivo. **Detalle** con revalidación contra Programación y Facturación (cancelado, facturado, borrador de factura, vínculo inconsistente, otro reporte, cambio de estado/fecha, km a revisar).
- Solo un **BORRADOR** es editable. Aprobación/anulación/facturación **no** se implementan (F4+).

HTTP (`http-borradores.ts` + rutas `/api/empresas/[slug]/reportes-semanales/{contexto,reportes,reportes/[id],reportes/[id]/lineas,reportes/[id]/lineas/retirar,reportes/[id]/historial}`): actor siempre de la sesión; defensa de origen (`Sec-Fetch-Site`/`Origin`); cuerpo ≤ 64 KB; ids de ruta validados; `no-store`.

UI (diseño NOVALVION): diálogo «Crear borrador» desde la consulta; **Reportes guardados** (filtros por cliente, estado y período; empresa por selector de empresa); **detalle** con líneas, revalidación, retiro, incorporación, período e historial.

## 3. Verificación
| Comprobación | Resultado (laboratorio local) |
|---|---|
| `tsc --noEmit` global | sin errores |
| ESLint dirigido | sin errores |
| Vitest `src/lib/reportes-semanales` | 9 archivos, **162 pruebas**, 0 omitidas (ronda de auditoría: ver REP-SEM-05-02) |
| Arnés F1 (stubs / real) | 13/13 · 13/13 |
| Mutaciones del modelo | 19/19 detectadas |
| Mutaciones de código (F01–F23, G01–G20, H01–H03, I01–I10) | **56/56 detectadas** |
| Concurrencia (MariaDB) | 6 envíos distintos con los mismos viajes ⇒ gana 1; 6 reenvíos con la misma clave ⇒ 1 reporte; 6 creaciones ⇒ números únicos y consecutivos; 2 ediciones con la misma versión ⇒ 1 gana; mismo viaje a 2 reportes ⇒ queda en 1 (4 corridas estables) |
| Autorización / revocación / aislamiento | entidad ajena, sin entidad, entidad no admitida, empresa ajena, entidad de otra empresa con sesión desviada ⇒ rechazado o «no encontrado» |
| **Cero escrituras en tablas originales** | `CHECKSUM TABLE` de 9 tablas (tms_*, flota_viajes, fact_*) idéntico antes/después, en pruebas DB **y** en el recorrido Chrome |
| Chrome real (Playwright) | `recorrido-f3.sh`: **24/24** — crear, guardar, recuperar desde la lista, editar (retirar, incorporar, período), historial, duplicados, conflicto de versión entre 2 pestañas, autorización, origen ajeno, móvil |

Evidencia: `docs/reportes-semanales/evidencia-f3/*.png` y `resultado-capturas.json`. Reproducir: `scripts/ci/rep-sem/recorrido-f3.sh`.
Workflow: `.github/workflows/rep-sem-mariadb.yml` (MariaDB **11.8.9**): exige los 3 archivos DB completos y las mutaciones.

## 4. Hallazgo propio durante la validación
El recorrido en Chrome reveló que el puerto denegaba `gestionar_borradores` sin entidad concreta (las pruebas con guard simulado no lo detectaban). Corregido: sin entidad devuelve las concedidas y el servicio exige la entidad exacta de cada reporte; la prueba de autorización se actualizó.

## 4b. Hallazgos que solo apareció en MariaDB 11.8.9 (CI)
La primera ejecución en CI (SHA `49141644…`) falló 3 pruebas de concurrencia que localmente (10.11) pasaban: MariaDB ≥ 11.6.2 activa `innodb_snapshot_isolation` y rechaza con **error 1020 «Record has changed since last read»** el contador de numeración cuando otra transacción lo confirmó después de abrirse la instantánea. Corrección: las transacciones de escritura corren en **READ COMMITTED** (protegidas por bloqueos explícitos, `UNIQUE` y versión optimista) y un 1020 o deadlock se **reintenta** hasta 2 veces. Al cambiar el aislamiento apareció otra carrera (un reenvío con la misma clave veía sus viajes ya tomados por el envío original y recibía un rechazo): ahora, antes de rechazar, se vuelve a buscar la clave y se devuelve el reporte guardado. Cubierto por pruebas deterministas (inyección de 1020, ventana de carrera simulada) y mutaciones G18–G20.

## 5. Limitaciones y pendientes
1. La base local de laboratorio es **MariaDB 10.11**; la validación en **11.8.9** la da el CI del SHA publicado.
2. Autorización fiscal **real** pendiente con Milenium (`REP-SEM-05-01`); producción sigue bloqueada.
3. Los borradores no calculan tarifas ni montos («sin tarifar»): cálculo, aprobación, anulación, exportación y facturación pertenecen a F4+ (F7 no iniciado).
4. El estado de las líneas (`estado_viaje`) es un **snapshot**; el detalle revalida en vivo, pero no hay sincronización automática ni notificación de cambios.
5. El selector nativo de fechas muestra el formato del idioma del navegador (en el laboratorio, MM/DD/AAAA); todo texto de la aplicación usa DD/MM/AAAA.
6. `next dev` del laboratorio requiere `--webpack` (el `node_modules` es un enlace simbólico fuera de la raíz) y a veces devuelve un 500 transitorio de manifiesto; el script reintenta.
7. No se midió rendimiento con volúmenes de producción; el tope por operación es 200 viajes y el período máximo 62 días.
