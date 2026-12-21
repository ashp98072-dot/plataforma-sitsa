# MIL-CONSOL-09 — Transferencia definitiva de CxC y cierre funcional de Milenium (entrega)

Fecha: 2026-12-21 · Rama: `claude/milenium-consolidacion-lab` · Último SHA funcional verde: **fe711163**
Alcance respetado: sin merge a main, sin despliegues, sin migraciones reales, sin FEL real, sin datos ni credenciales productivos. A+B1 sigue **NO APROBADO**. Rama de Codex (`codex/mil-acel-cxc`) intacta como respaldo histórico.

## 1. SHA publicados y CI

| SHA | Contenido | CxC (mil-acel-cxc) | Integración amplia |
|---|---|---|---|
| 04ea3dcb | P0-A: CXC-15/16 de Codex incorporados selectivamente (50 archivos, sin merge/reset) | verde 50812176970 | 8 jobs; solo `navegador-consolidado` con falla de infraestructura (nuevo intento) |
| af5c9550 | P0-B: lecturas netas de compensaciones (detalle, KPI, cartera, antigüedad, exposición, estados, exportaciones) | verde 50814035658 | falla solo en navegador (infraestructura) |
| eb3db66b | P0-B: autorización independiente persistida ligada a la huella | falla en `cobro-integrado-mariadb` (corregida abajo) | verde 50817132596 |
| 37d3f8fc, 28d1c0f6 | P0-D E12 USD con factura sintética y cobro real; adaptación de `cobro-integrado` | — | — |
| 210e574c | reverso de valuación USD; grant de autorizaciones en la base restringida | verde 50823652533 | — |
| 1b64df0c | P0-E E07 asiento de notas en la misma transacción | verde 50824732400 | — |
| ae180ca8 | recorridos de navegador E13/E08/E04 | verde 50825500994 | — |
| f4eca006 | corrección: reporte de anticipos y anticipos revertidos | verde 50826109002 | — |
| 7b01794b, 9a2ffdb9 | navegador E08; aislamiento de autorizaciones | verde / corregido | — |
| **fe711163** | permisos del aprobador en navegador; alineación de `cobro-integrado` | **verde 50833746959** | **verde 50833746919** (8 jobs; `navegador-consolidado` pasó en el 3.er intento tras fallas de pantalla/servidor de desarrollo ajenas a las secciones nuevas) |

Jobs en verde en fe711163: instalacion-consolidada (86/86 SQL), tesoreria-mariadb, cxp-mariadb, facturacion-fiscal-mariadb, suite-completa, tesoreria-navegador, facturacion-f7-navegador, navegador-consolidado, y en CxC: cobro-integrado con cuenta restringida (MariaDB), pruebas financieras y guardas.

## 2. Funcionalidad terminada (laboratorio, sin homologación ni aprobación)

- **P0-A consolidación**: CXC-15/16 incorporados con rutas explícitas; se conservaron las mejoras del propietario (contabilización, diferencia cambiaria, cheques recibidos, SQL E11).
- **P0-B E08 compensaciones**: escritores reales de CxC y CxP en una transacción (aplicar y revertir), protocolo de bloqueos CONSOL-07, reversa conjunta idempotente, lecturas netas de compensaciones en todos los saldos, **autorización independiente persistida** (`cxc_compensacion_autorizacion_lab`): la crea la sesión autenticada del autorizador, queda ligada a la huella completa (cualquier cambio la invalida), se consume una sola vez, B1/permiso se revalidan al ejecutar y no puede consumirla quien la creó; solo se registra sobre objetos existentes en el alcance (hallazgo de navegador corregido).
- **P0-C E04 crédito**: emisión real por HTTP: política aprobada por otra persona, exceso de Q0.01 rechazado sin factura/asiento/Mayor y con evidencia de la decisión, límite exacto permitido, cobro que libera crédito, revocación (`SIN_POLITICA`), aislamiento. **E13 cuotas**: plan de 3 cuotas (1,120.00), cobro parcial Q550 → saldos 0.00/196.67/373.33 y Q570 de factura, exportación, reversión, perfil apagado, historial incompatible; anticipo/nota/compensación sobre factura con plan se rechazan (`PLAN_CUOTAS_INCOMPATIBLE`). **E11 cheques**: cubierto por la prueba consolidada E11/H13 y el recorrido de navegador existentes (sin cambios en este bloque).
- **P0-D E12 USD**: fuente sintética de factura USD (`cxc_factura_extranjera_lab`) con tasa autorizada exacta, valor funcional histórico (Q750) y asiento del motor; el cobro lo registra `registrarCobro` (principal valorado por Tesorería a la tasa de liquidación + diferencia por aplicación en una transacción): Q780 → Bancos +780, Clientes −750, Ganancia 30; Q720 → Pérdida 30; misma tasa sin diferencia; varias facturas; parciales solo con valor histórico aditivo (`RESIDUO_HISTORICO_NO_POLITICA` si no); sin tasa/no autorizada/tasa cambiada → rechazo sin escritura; reversión conjunta; reverso de la valuación (solo sin cobros vigentes). Anticipos y devoluciones en USD siguen rechazados.
- **P0-E E07 notas**: efecto contable de NC/ND en la misma transacción del efecto administrativo con reglas sintéticas configurables (NC: Dr Devoluciones / Cr Clientes; ND: Dr Clientes / Cr Ventas); sin política se rechaza sin efectos; concurrencia idempotente; reversión del asiento; Mayor de Clientes = cartera.
- **P0-F recorrido integral**: ya cubierto en la base consolidada por E1 (compra → recepción → CxP → pago → conciliación → Mayor) y P2 (Programación → Reporte Semanal → factura → certificación simulada → emisión → CxC → cobro → conciliación → Mayor); se mantienen verdes en este SHA. No se reconstruyeron Reportes Semanales.

## 3. Hallazgos encontrados y corregidos

1. El reporte de anticipos seguía contando anticipos con ingreso revertido (auxiliar Q1,650 vs Mayor Q1,550). Corregido y convertido en invariante permanente de la base consolidada.
2. Una autorización de compensación podía registrarse sobre una compensación/factura inexistente o ajena (evidencia inerte entre entidades). Ahora exige objeto existente en el alcance.
3. El gate USD de `cobros.ts` se sustituyó por una compuerta que exige perfil de laboratorio y valor histórico acreditado; sin ello conserva `MONEDA_NO_SOPORTADA`.

## 4. Evidencia

- MariaDB local 10.11 (consolidada 36/36; Tesorería + CxP 19 archivos / 207 pruebas; instalador 86/86 con repetición estable) y en CI (MariaDB 11.8): ver tabla.
- Navegador (CI, Next real + guarda REAL): secciones nuevas `E13 cuotas`, `E08 compensaciones` (autorización propia rechazada, autorizador 94 con su sesión, cambio de contenido invalida, aplicar desde pantalla, saldos netos, reversión, idempotencia, aislamiento) y `E04 crédito` (política, exceso de Q0.01, límite exacto, cobro que libera, revocación).
- Verificación estática: `tsc --noEmit` limpio; eslint sin errores nuevos (3 errores base en `facturacion-client.tsx`).
- Falla preexistente conocida (sin relación): 24 pruebas unitarias de `src/app/api/empresas/*/tms` (planes de viaje) fallan en local; no se tocaron.

## 5. Clasificación (matriz)

Línea base 139/195 → **144/196 (73.5 %)** con clase 1–4. Reclasificados a clase 3 con evidencia: **E08** (10), **E04** (7), **E13** (10), **E12** (8), **E07** (6). Titularidad técnica de CxC transferida a Claude. Sin cambio: D15 (facturación USD real, decisión de negocio), E11 (ya clase 3). Integración efectiva y aprobación: sin cambio (A+B1 NO APROBADO; ninguna fila con aprobación de negocio).

## 6. Pendientes reales y decisiones de negocio estrictamente necesarias

- Política contable definitiva de E12 (redondeo de parciales, fuente de facturación USD real = D15), de E07 (contrapartidas definitivas, tratamiento de IVA en notas) y de E08 (cuentas de compensación); hoy son reglas SINTÉTICAS configurables.
- Homologación contra archivos reales de Milenium y aprobación de Contabilidad; A+B1 permanece NO APROBADO.
- Cobertura E11 (aplicación de cheque a cobro) no se amplió aquí; los cobros con cheque en USD siguen rechazados.
- `navegador-consolidado` presenta fallas intermitentes de infraestructura (servidor de desarrollo/pantalla) que requieren reintento; no son fallas funcionales.

IMPLEMENTADO / VERIFICADO TÉCNICAMENTE (MariaDB + navegador en CI): sí. PROBADO por negocio / APROBADO PARA PRODUCCIÓN: no.
