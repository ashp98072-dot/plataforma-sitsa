# REP-SEM-07-00 — F5: plantillas y exportaciones a Excel (+ observación residual de intersección de entidades)

Base: `18c1cb3095d982da2803b43617ff5be622452372` (F4 verificada técnicamente, CI `48850223105` = success en MariaDB 11.8.9). Rama `claude/reportes-semanales-auditoria`. Alcance: solo Reportes semanales; sin merge, sin despliegues, sin migraciones de producción, sin tocar PriceSmart, el VPS ni las ramas de Codex.

Estado (CLAUDE.md §10): **IMPLEMENTADO** y **VERIFICADO TÉCNICAMENTE** (tsc, ESLint, vitest, MariaDB 10.11 local, mutaciones, validador independiente, recorrido Playwright). La prueba en **MariaDB 11.8.9** es la del CI de este SHA (ver el informe de entrega). **No** está PROBADO por Administración/Contabilidad ni APROBADO PARA PRODUCCIÓN.

## 1. Observación residual — intersección de entidades (`actorCon`)
- Antes: con varios permisos se conservaba el alcance del **último** evaluado. Ahora `http-actor.ts` (`actorInterseccion`) calcula la **intersección** de las entidades de **todos** los permisos exigidos; vacía ⇒ 403 `SIN_AUTORIZACION_ENTIDAD` y el servicio no se invoca. Lo usan economía, tarifas (vista previa de adopción) y exportaciones.
- Los indicadores de la interfaz (puede calcular / ajustar / exportar) se calculan sobre la **entidad del reporte** (`puedeEnEntidad`), no sobre «alguna» entidad del usuario.
- Pruebas: permisos sobre entidades **diferentes** (403, ambos órdenes), **parcialmente coincidentes** (el servicio recibe solo la intersección) y **sin coincidencia**; indicadores con un proveedor que ignora la entidad pedida. Mutaciones N01–N05 detectadas.

## 2. Requisitos de F5 y su evidencia
| # | Requisito | Cómo se cumple | Evidencia |
|---|---|---|---|
| 1 | Reutilizar los formatos originales como referencia | Presets `QUEDELY` y `ULTRUS` con **las mismas cabeceras y orden** que la hoja vigente de cada original (Quedely: hoja «07 AL 11 DICIEMBRE 2026»: `NOMBRE PILOTO`, `NOMBRE AUXILIAR`, `KILOMETROS`, `PRECIO X KMS`, `COSTO`; Ultrus: `No.`, `FECHA DE MOVIMIENTO`, `TIENDAS O ZONA VISITADAS`, …, `TARIFA`, `MONTO TOTAL`, leyenda ATENCIÓN y «Revisado por»). El validador detectó que las hojas antiguas de Quedely decían «NOMBRE DE PILOTO» y se ajustó a la vigente | `validar-excel-f5.py --originales` (cabeceras idénticas); Playwright Q1/U1 |
| 2 | Generar desde los viajes y sus importes registrados | `exportacion.ts` lee las líneas del reporte (`monto_final`, `tarifa_unitaria`, `monto_calculado`…); **nunca** lee `rep_tarifas` ni recalcula | `exportacion.db.test.ts`, mutaciones P11–P13, Playwright S1 |
| 3 | Columnas y formato por cliente | `rep_plantillas.columnas_json`/`formato_exportacion`, lista cerrada de columnas, editor en `/admin/reportes-semanales/plantillas`, historial con motivo y usuario, control de concurrencia por huella | pruebas DB, Playwright C1 |
| 4 | Separar original, calculado y ajustado | Hoja «Conciliación» (solo uso interno): km original/final, tamaño sugerido/usado, calculado, final, diferencia, ajuste/cortesía, desfase, «En el total» y motivo de exclusión | `exportacion.test.ts`, Playwright D4 |
| 5 | Totales correctos, sin moneda indeterminada ni pendientes | Total = fórmula `SUM` con resultado en caché; pendientes y «MONEDA NO DETERMINADA» salen como **texto** y no suman (tampoco sus km); cálculo en centavos enteros | unitarias, DB, validador independiente |
| 6 | Identificar preliminares, pendientes y diferencias | Banner «REPORTE PRELIMINAR — NO FACTURABLE» con motivos (no aprobado, pendientes, sin moneda, desfasados), aviso «Viajes pendientes (fuera del total): N», archivo `…-PRELIMINAR.xlsx` | Playwright D1–D2 |
| 7 | Corregir «Sin restricciones para facturar» | `obtenerReporte` cuenta `sinImporte`; `facturable` exige importes; leyenda nueva: «Sin impedimentos detectados… el reporte sigue siendo PRELIMINAR» o «No facturable todavía: N viaje(s) sin importe registrado (…)» | `borradores.db.test.ts`, mutación P28, Playwright L1/L2 |
| 8 | Permisos específicos y autorización fiscal | `exportar_reportes` (cliente) y `exportar_reportes`+`ajustar_montos` (interno), `configurar_plantillas`; todos exigen `ver_tarifas`, intersección de entidades y catálogo completo del cliente; autorización fiscal real sigue `NO_INTEGRADO` (deniega) | `autorizacion.test.ts`, `http-exportacion.test.ts`, Playwright P1–P6, P21–P27 |
| 9 | Sin costos operativos, márgenes ni rentabilidad | Lista blanca de columnas **sin** esas claves (una configuración que las incluya se rechaza o cae al preset); hoja interna solo con conciliación de importes; el validador busca esas palabras en todas las hojas | P01–P03, validador |
| 10 | IVA sin asumir | `POR_LINEA` ⇒ nota «Tratamiento de IVA pendiente de definición… sin asumir»; «incluido»/«agregado» solo si la plantilla lo define. No se imprime «IVA incluido» (el original de Quedely lo trae impreso: pendiente de Contabilidad) | P08, validador |
| 11 | Trazabilidad | `rep_exportaciones` (append-only): usuario, audiencia, formato, versión, preliminar, totales, huella de datos y **huella SHA-256 del archivo**, configuración usada; se registra en la misma transacción que reconfirma la versión del reporte; sin traza no hay archivo | DB, Playwright T1, P14–P16 |
| 12 | Validar con lectura independiente | `validar-excel-f5.py` (openpyxl, sin código de la app): cabeceras, filas, rango y valor de las fórmulas, suma independiente, pendientes que no suman, banner, IVA, texto prohibido, hoja interna solo en uso interno; **falla** ante archivos manipulados (paso de CI) | CI + `ejemplos-f5/` |
| 13 | Recorrido Playwright con descarga | 19 comprobaciones con `waitForEvent('download')`, archivos guardados y releídos con openpyxl | `evidencia-f5/` |

Garantía transversal: **los importes exportados son los registrados**. Si el catálogo cambia después (Playwright S1: a 9999.00) o se agrega un viaje sin calcular, el archivo conserva los importes registrados y el viaje nuevo sale PENDIENTE; exportar no escribe en las líneas.

## 2b. Resultados locales (MariaDB 10.11)
- `npx tsc --noEmit` y ESLint dirigido: limpios. vitest del módulo: **325/325**, 0 omitidas (nuevas de F5: 12 config/Excel, 12 MariaDB, 9 HTTP, 1 generador, +1 de permisos, +1 de concurrencia y ajustes en borradores).
- Mutaciones del código de aplicación: **173 detectadas** (145 previas + 28 de F5). Tres observaciones de la corrida completa fueron consecuencia de los cambios de esta ronda (G17 sin aislar «no cerrado» tras exigir importes; K04/K46 apuntaban a la línea reescrita con la intersección) y quedaron cerradas con prueba/reformulación.
- Validador independiente: 563 comprobaciones, 0 diferencias; recorrido Playwright F5: 19/19.

## 3. Cambios
- Código: `exportacion-config.ts` (puro), `exportacion-excel.ts` (puro, exceljs), `exportacion.ts` (servicio), `http-exportacion.ts` + rutas `POST /reportes/[id]/exportar`, `GET /reportes/[id]/exportaciones`, `GET /plantillas?clienteId=`, `PUT /plantillas/[id]/exportacion`; permisos en `autorizacion.ts`; `PERFIL_EXPORTACION` (sondeo de esquema ⇒ 503); UI `exportar-panel.tsx` y página `plantillas/`; leyenda en `borradores.ts`/`detalle-client.tsx`.
- SQL aditivo **`REP-SEM-06-003-exportaciones-aditivo.sql`** (2 tablas `rep_*`, `CREATE TABLE IF NOT EXISTS`): probado solo en bases desechables; **no aplicado a ninguna base real**.
- Pruebas/CI: unitarias (config y Excel), DB (12), HTTP (9), generador de ejemplos, 28 mutaciones nuevas (P01–P28), validador Python y su contraprueba en el workflow, recorrido `recorrido-f5.sh`/`capturas-f5.mjs`.

## 4. Limitaciones conocidas (no se asumen)
- **IVA**: pendiente de definición por Contabilidad. Hasta entonces los archivos dicen «pendiente de definición» (salvo plantillas con tratamiento configurado explícitamente).
- Campos de los originales sin origen de datos todavía: Quedely «Marca»/«Fecha»; Ultrus casillas de categoría de servicio. No se inventan.
- El Excel no incluye logotipos/estilos exactos de los originales (se replican cabeceras, orden, totales y leyendas, no el diseño gráfico).
- La exportación es de lectura: no cambia el estado del reporte. La **aprobación** (F6) y la **facturación** (F7) no están implementadas (`REP-SEM-07-01`, solo diseño).
- El nombre del archivo y los títulos dependen de la configuración de la plantilla; `columnas_json` previo del modelo (`["fecha"]` en datos de laboratorio) no es una configuración válida y se trata como «predeterminada» sin error.
- El paso `exceljs` genera el archivo en memoria (reportes de hasta unos cientos de líneas); no hay límite explícito de líneas por exportación (los reportes ya están acotados a ≤62 días).
