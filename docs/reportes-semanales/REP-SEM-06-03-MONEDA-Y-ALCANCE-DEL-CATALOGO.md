# REP-SEM-06-03 — Criterio de moneda (para coordinar con Milenium) y alcance del catálogo por cliente/entidad

Estado: **criterio aplicado solo en Reportes semanales**. No modifica Facturación, ramas de Codex, PriceSmart ni PR #719. Las tarifas comerciales, costos y rentabilidad son información de administración **interna** de la empresa transportista; **no forman parte del contrato de la API de PriceSmart**.

## 1. Moneda: «registrada explícitamente» vs «no determinada»

`normalizarMoneda` de Facturación convierte `null`, vacío y espacios en `GTQ`. Es razonable para pantallas de Facturación, **pero para dinero de un reporte oculta un dato faltante**. Reportes semanales ya no la usa; el criterio propio está en `src/lib/reportes-semanales/moneda.ts` (`clasificarMoneda`):

| Valor de origen | Clasificación | Efecto |
|---|---|---|
| `GTQ`, `Q`, `QTZ` (sin importar mayúsculas ni espacios) | `GTQ` explícita | Se calcula; al adoptar se guarda `GTQ` y el valor original queda en `origen_moneda`. |
| `null`, ausente, vacío, solo espacios | `NO_DETERMINADA` | **No se calcula** (línea `MONEDA_NO_DETERMINADA`) y **no se adopta** una tarifa de Programación. |
| Cualquier otro código (USD, EUR…) | `OTRA` | `MONEDA_NO_SOPORTADA`: no se calcula ni se adopta. |

Una moneda no determinada solo se resuelve con **confirmación expresa** (`CONFIRMAR_MONEDA`, solo `GTQ`, permiso `ajustar_montos`, motivo obligatorio, quién y cuándo en `rep_linea_economia` y en el historial). La confirmación no modifica Programación. Una tarifa candidata sin moneda GTQ explícita se ignora.

**Para Milenium** (sin tocar sus ramas): si Facturación quiere el mismo criterio, basta exponer un `clasificarMoneda` equivalente o aceptar que `normalizarMoneda` distinga «sin dato». Hasta entonces, Reportes semanales no depende de ese helper.

## 2. Alcance del catálogo: por CLIENTE (no por entidad fiscal)

Una tarifa pertenece al cliente (`rep_tarifas.cliente_tms_id`) y se aplica a los reportes de **todas** las entidades fiscales que atienden a ese cliente. Por eso el acceso económico exige autorización sobre **todas** las entidades vinculadas a plantillas BORRADOR/VIGENTE del cliente (`clienteAutorizado`):

| Operación | Cliente con 2 entidades, usuario con 1 |
|---|---|
| Consulta, rutas, detalle, historial de tarifas | 404 |
| Alta, reemplazo, cierre (incluido replay de clave) | 404, sin escribir |
| Vista previa y adopción | 404, sin escribir |
| Economía del reporte, calcular, ajustar, historial económico | 404, sin escribir |
| Con autorización sobre ambas | acceso según su nivel |
| Plantilla `RETIRADA` | no cuenta para el alcance |

Un cliente sin entidades vinculadas tampoco se concede: **nunca se concede acceso económico por omisión**. Si el negocio prefiere un catálogo por entidad, es un cambio de modelo (columna `entidad_id` en `rep_tarifas`) que requiere decisión expresa; no se asume.

## 3. Evidencia

`tarifas.db.test.ts` (moneda de adopción; dos entidades con consulta, alta, reemplazo, cierre, historial, previa, adopción, replay y rutas), `economia.db.test.ts` (moneda no determinada, aislamiento) y el recorrido Playwright (`evidencia-f4`, casos E1, K1, K2).
