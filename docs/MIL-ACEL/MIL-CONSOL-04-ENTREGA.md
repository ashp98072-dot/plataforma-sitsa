# MIL-CONSOL-04 — Cierre financiero, estabilidad y expansión P0

Rama `claude/milenium-consolidacion-lab`. Base `29a9d640`. **SHA verificado en CI: `b5789fcb`**, workflow «MIL integración amplia» run **50166958253**: 8/8 jobs verdes; «MIL-ACEL CxC» run 50166958174 verde. Todo con datos sintéticos en bases desechables.

**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (CI). PROBADO funcionalmente con Contabilidad: no. APROBADO PARA PRODUCCIÓN: no. A+B1 permanece NO APROBADO. No se declara equivalencia ni homologación con Milenium.

## A. Estabilidad de CI
- Defecto de tipos de `rrhh/prestaciones/page.tsx` (una página de Next solo puede exportar `default`): `etiquetaConceptoFiscal` pasó a `src/lib/rrhh/prestaciones.ts`; commit aislado `9e66422c`, sin cambio de reglas de RRHH, 17/17 pruebas de la página.
- Siguen bloqueando el `next build` completo dos páginas fuera del alcance autorizado, **no corregidas**: `cotizaciones/page.tsx` (`resolverUnidadAnterior`) y `programacion/importar/page.tsx` (`respuestaValidarValida`). `next build --webpack --experimental-build-mode compile` sí compila.
- **Hallazgo del servidor compilado:** probé `next build` + `next start` (cc15a3ca). Un build de producción hornea `NODE_ENV=production` en los bundles y la guarda de laboratorio (`modoLaboratorioSintetico`, no modificada) rechaza los endpoints de laboratorio («Laboratorio no disponible»), con o sin `NODE_ENV=test` en tiempo de ejecución. Por eso el job vuelve a `next dev` (modo `compilado` queda en el script, documentado, solo para recorridos sin endpoints de laboratorio). La estabilidad descansa en calentamiento secuencial de rutas y reintentos acotados; el run 50166958253 pasó, pero **una corrida verde no demuestra que la inestabilidad de `next dev` esté eliminada**.
- Corregido el YAML inválido del workflow amplio (nombres de paso con `: ` sin comillas) que impedía arrancar los runs de 28aba20b y d8aa7b1d.

## B. Protección de auxiliares
- `control-terceros.ts`: `registrarAsientoTx` rechaza (409 `CUENTA_DE_CONTROL_PROTEGIDA`, fail-closed) cualquier línea sobre las cuentas con rol CLIENTES, ANTICIPOS, PROVEEDORES o ANTICIPOS_PROVEEDORES salvo escritores autorizados (`MOTOR_EVENTOS`, `SALDOS_INICIALES`; **suposición técnica pendiente de política de Contabilidad**).
- Tránsitos (G04) exigen el registro de origen en su auxiliar con mismo monto y moneda (`ORIGEN_SIN_AUXILIAR`, `ORIGEN_MONTO_DISTINTO`); movimientos bancarios (G06) rechazan contrapartidas de control. Sin ajustes artificiales; las diferencias conocidas por notas sin asiento se conservan.
- Prueba `G-CTRL`. Efecto colateral: pruebas existentes que asentaban a mano en control (recorrido-contable, recorrido de navegador) ahora simulan al escritor autorizado o siembran el auxiliar; no se redujo ninguna aserción.

## C. Incorporación incremental de CxC
Corte acreditado `c36076df` incorporado por diff aplicado (31 archivos) en `d8aa7b1d`; `0c082a11` **no** incorporado. Se conservan guarda de tres perfiles, manifiesto SQL, puerto CxP, 9 pruebas fail-closed, reintentos, contrato de anticipos y mis reportes. Nuevo paso en el workflow amplio ejecuta `consolidado-esquema.db.test.ts` tras el instalador (verde). Dos sitios de `getConnection` de Codex (`cobros.ts`, `cuentas-por-cobrar.ts`) se registraron como «revisados a mano» en la auditoría H29 (libera solo la conexión propia); no se tocó su código.

## D. Nuevos P0
- **B20 trazabilidad:** asiento → evento del motor / documento / escritor propietario / reversos; API `GET estados/trazabilidad`, pestaña «Trazabilidad de asiento».
- **B15 reversión de partidas manuales:** espejo exacto, una sola vez (incluso en paralelo), motivo ≥10, B1, período abierto; las de motor/transferencias/saldos/cierre se revierten por su escritor; tabla de laboratorio `cont_asientos_reverso_lab` (en el manifiesto). API `POST estados/reversion`.
- Prueba `B20/B15` en el recorrido consolidado: **24/24** (local y CI). La pestaña nueva **no tiene recorrido de navegador** (solo compila y pasa tsc/eslint).

## E. Superficie de homologación
`MIL-CONSOL-04-SUPERFICIE-HOMOLOGACION.md`: guía por área (pantalla, comprobación, prueba, diferencias y políticas pendientes). No es una pantalla nueva.

## F. Indicadores
Criterio histórico (clases 1–4). G04, H11, G07, G13, G06, G08 y B08 pasan de clase 6/5 a 3 (código, API, pantalla y prueba consolidada con navegador en CI desde MIL-CONSOL-03).

| Corte | Filas clases 1–4 / 195 |
|---|---|
| Inicio MIL-ACEL-17 | 117 (60.0 %) |
| Cierre MIL-CONSOL-03 | 126 (64.6 %) |
| **Actual MIL-CONSOL-04** | **133 (68.2 %)** |

Clase 1 (integradas y verificadas) sigue en 24 (12.3 %); homologación 0, aprobación empresarial 0, preparación productiva 0. Regenerados CSV, XLSX, `resumen-matriz.json` e indicadores P7 (con evidencia añadida para B15, B20, G12, G03, N07, I01, I02, H10 y G09; H09 sin evidencia nueva). La serie histórica conserva sus valores.

## Verificaciones
- `npx tsc --noEmit --incremental false`: limpio. ESLint de archivos modificados: limpio.
- Local: consolidado 24/24; asientos+infraestructura 63/63; H29 4/4.
- CI b5789fcb: 8/8 jobs (tesorería MariaDB 361/361 + 8/8, facturación/fiscal 700 pasadas, navegador consolidado verde, suite-completa sin fallas nuevas).
- Fallas unitarias de línea base no relacionadas (flota, tms, «no modifica RRHH» por git diff, etc.) siguen existiendo y no son de esta entrega.

## Pendiente / riesgos
Políticas de Contabilidad (escritores autorizados de cuentas de control, notas sin asiento, tránsito, reversos en períodos cerrados, definición de «disponible»); páginas de cotizaciones y programación/importar sin corregir; sin comparación contra archivos reales de Milenium.
