# MIL-ACEL-CIERRE-01 P1-E — Paquete técnico para la ratificación de Walter (guardas de Compras)

**Estado: PENDIENTE DE RATIFICACIÓN EXPLÍCITA DE WALTER.** Este paquete es evidencia técnica; no ratifica nada.

## Los cuatro pares commit/archivo
| Commit | Autor/fecha | Asunto | Archivo |
|---|---|---|---|
| `6253e186d5648dc49f73f1a62356c2b925ec5722` | Codex, 2026-12-03 | Ensayar núcleo transaccional de recepción aislado | `sql/preflight-mil-cont04-recepcion-candidato.sql` |
| `6253e186d5648dc49f73f1a62356c2b925ec5722` | idem | idem | `sql/postcheck-mil-cont04-recepcion-candidato.sql` |
| `dd042e6992f7f29a5a840e9553dee478e66bc233` | Codex, 2026-12-03 | Preparar integración de recepción deshabilitada | `sql/preflight-mil-cont04-recepcion-candidato.sql` |
| `dd042e6992f7f29a5a840e9553dee478e66bc233` | idem | idem | `sql/postcheck-mil-cont04-recepcion-candidato.sql` |

## Evidencia sobre los archivos (estado actual)
- `preflight`: 25 líneas, 13 sentencias `SELECT`, **0** sentencias CREATE/ALTER/DROP/TRUNCATE/INSERT/UPDATE/DELETE/GRANT.
- `postcheck`: 21 líneas, 13 sentencias `SELECT`, **0** sentencias de escritura o DDL.
- Una prueba automática (`guarda-alcance-compras.test.ts`) vuelve a verificar que no contienen DDL ni DML.
- Son consultas de diagnóstico de SOLO LECTURA; no ejecutan nada por sí mismas.

## Qué verifica ahora el CI (job independiente `historial-completo-compras`, checkout con historial completo)
1. La base histórica inmutable `aebfdc1e…` existe; **no se sustituye por HEAD**.
2. La guarda candidata corre de verdad (con `COMPRAS_EXIGIR_HISTORIAL=SI` nada se omite en silencio) y las únicas desviaciones reales son EXACTAMENTE estos cuatro pares.
3. Pruebas con un repositorio git temporal y real: un archivo prohibido en un commit de Compras se detecta; un cambio repartido en varios commits se detecta en CADA uno; reutilizar el nombre de un archivo candidato en OTRO commit NO queda ratificado (la ratificación es por par commit+archivo); la base ausente hace fallar la consulta.
4. Las dos guardas heredadas (`contratos.test.ts`, `requerimiento-ui.test.ts`) se ejecutan de forma informativa con historial completo; siguen fallando de forma conocida y NO se modifican ni se debilitan.
5. Inventario de pruebas dependientes del historial (Flota, Programación, etc.) como artefacto `inventario-historial-completo` (md/tsv/json). No se corrige ni se oculta nada; las pruebas de otros proyectos con fallas mecánicas se reportan, no se tocan en esta entrega.

## Lo que se pide a Walter (decisión de negocio, no técnica)
Ratificar o rechazar, par por par, que estos archivos SQL de solo lectura queden como excepción nominal de la guarda candidata. Sin ratificación siguen contando como desviaciones conocidas, y las guardas heredadas siguen en la lista de fallas conocidas.

## HALLAZGO IMPORTANTE (medido con historial completo, 2026-12-23)
La premisa de MIL-CONSOL-20 («las únicas desviaciones son estos cuatro pares») **no se sostiene con el historial completo**. Al correr la guarda candidata con la base `aebfdc1e` presente, aparecen **24 pares commit/archivo**: los 4 candidatos de Codex (2026-12-03) **más 20 pares adicionales** de commits del propietario del repositorio entre 2026-09-25 y 2026-10-12 que tocaron rutas de Compras junto con SQL de migración/preflight/postcheck, archivos de portales de proveedores, un archivo de Programación y una prueba de RRHH. El listado completo, con autor, fecha y asunto, está en `MIL-ACEL-CIERRE-01-COMPRAS-DESVIACIONES-HISTORICAS.tsv`.

Resumen de los 20 adicionales (no listados como candidatos):
- `070f6685`, `449bc7bd`, `d9164510` (2026-09-25/29): SQL de unicidad de proveedores y de facturas únicas de Compras.
- `08a2cc68`, `c54497ca` (2026-10-12): SQL de idempotencia de requerimientos (migrate/preflight/verificar/diagnóstico).
- `12cc9d5b`, `e2243c89` (2026-10-06): SQL de vehículos compartidos (Flota) y alineación de migración.
- `c4ca5679` (2026-10-06): permisos; toca `portales-proveedores/*` y una prueba de RRHH.
- `2396fe77` (2026-10-03): validaciones por línea; toca `programacion/plan-form.tsx`.

**Qué NO se hizo (a propósito):** no se añadieron estas 20 al listado de excepciones, no se sustituyó la base histórica por HEAD, no se amplió ningún comodín y no se modificó ninguna guarda heredada. La prueba «HISTORIAL REAL» sigue siendo estricta y **falla** en el job `historial-completo-compras` hasta que Walter decida. Esa falla es el estado honesto, no un defecto del CI.

**Decisión que necesita Walter**, por par commit+archivo: (a) ratificar como excepción nominal (los 4 de Codex y/o los 20 anteriores), o (b) rechazar y tratar como desviación a corregir. Es una decisión de negocio sobre trabajo que ya está en el historial de la rama; no la toma Claude.
