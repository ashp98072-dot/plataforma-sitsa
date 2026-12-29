# B09 P1 — Carga HTTP de extremo a extremo (referencia técnica)

**Qué se midió.** Next **real** (`next dev --webpack`, guarda de laboratorio REAL del perfil `ci-desechable`) + MariaDB **11.8.9-MariaDB-ubu2404** desechable, con **sesiones JWT independientes** (una por usuario virtual, `sessionId` distinto) y rutas HTTP reales de CxC: `POST /api/empresas/qa/contabilidad/cxc/cobros-aplicados`. **Sin FEL real**, datos sintéticos, runner de CI de 4 CPU / 15984 MB. Script: `scripts/ci/integracion/carga-http.mjs`; workflow: `b09-rendimiento-carga.yml` (job `carga-http`). Modo `next dev`: es el único que admite los endpoints de laboratorio, por lo que las cifras son una **cota técnica conservadora** (compilación bajo demanda, sin optimizaciones de producción).

> **Esto NO es capacidad aprobada por el negocio.** Las cifras de 10/25/50/100 usuarios son una **referencia técnica**; la capacidad objetivo es la decisión **T-1** (sin valor). Tampoco miden navegador ni la red del usuario.

**Qué hace cada usuario virtual (todos a la vez, un nivel tras otro).** 2 cobros nuevos de Q0.50 con claves propias · 1 **reintento** del primero con la misma clave (debe devolver «repetido») · 1 **sobreaplicación** de Q9,999.00 (rechazo esperado) · 1 lectura de la lista de cobros · cada 5.º usuario: 1 intento desde **otra empresa** y 1 desde un usuario **sin autorización B1** (rechazos esperados). Un calentamiento secuencial previo no se mide.

**Cómo se separan las cuentas.** *Intentos* = peticiones HTTP enviadas. *Reintentos idempotentes* = repeticiones deliberadas con la misma clave. *Confirmadas únicas* = respuestas 201 (cada una verificada contra una fila única en la base). *Repetidas* = 200 con `repetido:true`. *Rechazos esperados* = 4xx previstos (sobreaplicación, otra empresa, sin autorización). *Saturación del pool* = 500 cuyo registro del servidor confirma `POOL_ENQUEUELIMIT` (hallazgo, ver abajo). Cualquier otro 5xx, error de red o estado imprevisto **hace fallar la corrida**.

## Resultados (corrida CI sobre `fd3ddc14`)

| UV | s | ops/s | Intentos | Reint. idemp. | Confirmadas únicas | Repetidas | Rechazos esperados | Saturación pool (500) | p50 ms | p95 ms | p99 ms | RSS máx MB | CPU máx % | Carga 1 min |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 10 | 1.49 | 36.31 | 54 | 10 | 20 | 10 | 14 | 0 | 252 | 498 | 570 | 1370 | 309 | 0.97 |
| 25 | 3.63 | 37.21 | 135 | 25 | 50 | 25 | 35 | 0 | 631 | 1093 | 1143 | 1584 | 284 | 1.21 |
| 50 | 7.04 | 38.36 | 270 | 50 | 100 | 50 | 70 | 0 | 1182 | 1954 | 2150 | 1847 | 266 | 1.35 |
| 100 | 11.51 | 46.91 | 540 | 100 | 130 | 65 | 91 | 189 | 1255 | 3665 | 4642 | 2304 | 254 | 1.63 |

Latencia por tipo de operación (p50 / p95 / p99 ms):

| UV | Cobro nuevo | Reintento | Sobreaplicación | Otra empresa | Sin autorización | Lectura |
|---|---|---|---|---|---|---|
| 10 | 438 / 528 / 570 | 311 / 423 / 423 | 219 / 266 / 266 | 15 / 19 / 19 | 14 / 17 / 17 | 37 / 58 / 58 |
| 25 | 1052 / 1110 / 1176 | 796 / 970 / 988 | 528 / 776 / 781 | 50 / 82 / 82 | 32 / 134 / 134 | 228 / 315 / 322 |
| 50 | 1875 / 2054 / 2183 | 1526 / 1875 / 1958 | 1117 / 1725 / 1744 | 107 / 280 / 280 | 44 / 208 / 208 | 726 / 853 / 864 |
| 100 | 2725 / 4408 / 4743 | 1621 / 2746 / 2822 | 1448 / 2017 / 2533 | 134 / 374 / 482 | 67 / 257 / 594 | 903 / 1300 / 1319 |

Recursos: proceso Next y descendientes, muestreo cada 500 ms (RSS en MB; CPU como suma de núcleos, 100 % = un núcleo). Los picos de RSS son de `next dev`.

## Invariantes verificados por nivel contra la base (25 comprobaciones; todas OK)
1. Ninguna clave de idempotencia con más de un cobro.
2. Cobros confirmados por HTTP (201) = filas únicas en `fact_cobros` (nada escrito sin confirmación, nada confirmado sin escribir).
3. Sobreaplicaciones, intentos de otra empresa y de usuario sin autorización **no escribieron nada**; `fact_cobros` de la empresa B = 0.
4. Lo aplicado a la factura nunca excede su total.
5. Σdebe = Σhaber en el Mayor de la empresa.
6. El Mayor de Clientes (1201) baja **exactamente** Q0.50 por cobro único confirmado.

## HALLAZGO — saturación del pool de conexiones (nivel 100)
Con 100 usuarios simultáneos, **189 respuestas fueron 500 sin cuerpo**; el registro del servidor muestra `Error: Queue limit reached` (`POOL_ENQUEUELIMIT`) en `getPool().query`. Causa: el pool de la aplicación (`src/lib/db.ts`) tiene `connectionLimit = CONEXIONES_MAX_POOL = 15` y `queueLimit = 50`; por encima de ~65 peticiones simultáneas que necesitan conexión, el excedente falla de inmediato.
- **Integridad:** no hubo escritura parcial. El error ocurre al pedir la conexión, antes de abrir la transacción; los 6 invariantes pasaron también en este nivel (130 cobros confirmados = 130 filas).
- **Defecto de diseño del error:** debería ser un rechazo **controlado** (503 con reintento) y no un 500 genérico. Los reintentos del cliente con la misma clave son seguros.
- **Por qué no se cambió:** `CONEXIONES_MAX_POOL` y `queueLimit` responden al límite de conexiones del hosting (guarda `db-conexiones-auditoria.test.ts`) y a la capacidad objetivo (T-1). Es configuración/arquitectura: queda **para decisión** con estas opciones: (a) conservar 15/50 y devolver 503 + `Retry-After` ante `POOL_ENQUEUELIMIT`; (b) subir límites **si** el plan de hosting lo permite; (c) limitar la concurrencia de escritores en la aplicación. No se aplicó ninguna.
- El script lo separa y publica (`hallazgos` en `artifacts/carga-http.json` y en el registro) **sin ocultarlo**; cualquier otro error sigue haciendo fallar la corrida.

## Lectura honesta
Hasta 50 usuarios simultáneos: cero errores, p99 ≈ 2.1 s con escrituras que compiten por **una misma factura** (peor caso de bloqueo). A 100 la aplicación **protege los datos pero rechaza ~35 % de los intentos con un 500 evitable**. El rendimiento de producción (`next start`, hosting real) no está medido: depende de T-1 y del plan de hosting.
