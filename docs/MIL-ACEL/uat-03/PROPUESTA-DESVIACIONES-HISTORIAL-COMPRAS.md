# Propuesta independiente — desviaciones del historial de Compras (`historial-completo-compras`)

**Estado: PROPUESTA TÉCNICA. No ratifica nada en nombre del negocio, no agrega excepciones, no elimina ni debilita la guarda.** La guarda sigue en rojo por diseño hasta que Walter (negocio) y la auditoría independiente decidan par por par.
Evidencia reproducible: `EVIDENCIA-HISTORIAL-COMPRAS-DESVIACIONES.tsv` (generado con `COMPRAS_SALIDA=… npx vitest run src/lib/compras/guarda-alcance-compras.test.ts` con historial completo). Hoy: **25 filas** (commit × archivo) en 11 commits; la instrucción mencionaba 24, el recuento reproducible es 25 (4 candidatas listadas + 21 no listadas). Ninguno pertenece a UAT-01/02/03; todos son anteriores al 2026-12-04.

## Clasificación
Categorías: **A** SQL de solo lectura (preflight/postcheck/verificar/diagnóstico); **B** SQL de migración (puede modificar esquema; no se ejecuta en CI ni lo ejecuta esta guarda); **C** código de otro módulo tocado por un commit de Compras.
Acciones posibles (a decidir por negocio/auditoría): **R** ratificar como excepción nominal commit+archivo (no comodín); **V** verificar primero y luego decidir; **N** no ratificar y registrar como deuda histórica explícita; **D** dejar documentado como bloqueo y no tocar.

| # | Commit | Fecha / autor | Archivo | Cat. | Impacto | Evidencia | Acción recomendada |
|---|---|---|---|---|---|---|---|
| 1 | `070f6685` | 2026-09-29 ashp98072-dot | `sql/migrate-2026-09-compras-proveedores-unicidad.sql` | B | Cambio de esquema; riesgo si se ejecuta sin preflight | Existe preflight/postcheck/verificar; se desconoce si fue aplicada en un servidor real | V (¿aplicada?) → R o N; el agente nunca la ejecuta |
| 2 | `070f6685` | 2026-09-29 ashp98072-dot | `sql/postcheck-2026-09-compras-proveedores-unicidad.sql` | A | Ninguno si es solo lectura | Sin sentencias de escritura según análisis simple; falta lectura humana | V → R |
| 3 | `070f6685` | 2026-09-29 ashp98072-dot | `sql/preflight-2026-09-compras-proveedores-unicidad.sql` | A | Ninguno si es solo lectura | Sin sentencias de escritura según análisis simple; falta lectura humana | V → R |
| 4 | `08a2cc68` | 2026-10-12 ashp98072-dot | `sql/migrate-2026-10-compras-idempotencia-requerimientos.sql` | B | Cambio de esquema; riesgo si se ejecuta sin preflight | Existe preflight/postcheck/verificar; se desconoce si fue aplicada en un servidor real | V (¿aplicada?) → R o N; el agente nunca la ejecuta |
| 5 | `12cc9d5b` | 2026-10-06 ashp98072-dot | `sql/migrate-2026-10-vehiculos-compartidos-global.sql` | B | Esquema de Flota (fuera de Compras) | DDL detectado; se desconoce si fue aplicada | V (¿aplicada?) → N como excepción de Compras |
| 6 | `12cc9d5b` | 2026-10-06 ashp98072-dot | `sql/preflight-2026-10-vehiculos-compartidos-global.sql` | A | Ninguno; pertenece a Flota | Solo lectura; objeto ajeno a Compras | V → decidir junto con su migración (N como excepción de Compras) |
| 7 | `2396fe77` | 2026-10-03 ashp98072-dot | `src/app/e/[slug]/programacion/plan-form.tsx` | C | UI de Programación (fuera de Compras) | Commit de validaciones por línea | N (no es de Compras) |
| 8 | `449bc7bd` | 2026-09-25 ashp98072-dot | `sql/migrate-2026-09-compras-facturas-unicas.sql` | B | Cambio de esquema; riesgo si se ejecuta sin preflight | Existe preflight/postcheck/verificar; se desconoce si fue aplicada en un servidor real | V (¿aplicada?) → R o N; el agente nunca la ejecuta |
| 9 | `6253e186` | 2026-12-03 Codex | `sql/postcheck-mil-cont04-recepcion-candidato.sql` | A | Ninguno (solo SELECT) | Paquete CIERRE-01: 13 SELECT, 0 escrituras; prueba automática de no-DDL/DML | R (candidata ya listada; falta ratificación de Walter) |
| 10 | `6253e186` | 2026-12-03 Codex | `sql/preflight-mil-cont04-recepcion-candidato.sql` | A | Ninguno (solo SELECT) | Paquete CIERRE-01: 13 SELECT, 0 escrituras; prueba automática de no-DDL/DML | R (candidata ya listada; falta ratificación de Walter) |
| 11 | `c4ca5679` | 2026-10-06 ashp98072-dot | `src/app/api/empresas/[slug]/portales-proveedores/[id]/revelar/route.ts` | C | Superficie sensible: portales de proveedores (credenciales/permisos) | Requiere revisión de seguridad | V (revisión de seguridad de la auditoría) antes de cualquier R |
| 12 | `c4ca5679` | 2026-10-06 ashp98072-dot | `src/app/api/empresas/[slug]/portales-proveedores/[id]/route.ts` | C | Superficie sensible: portales de proveedores (credenciales/permisos) | Requiere revisión de seguridad | V (revisión de seguridad de la auditoría) antes de cualquier R |
| 13 | `c4ca5679` | 2026-10-06 ashp98072-dot | `src/app/api/empresas/[slug]/portales-proveedores/route.test.ts` | C | Superficie sensible: portales de proveedores (credenciales/permisos) | Requiere revisión de seguridad | V (revisión de seguridad de la auditoría) antes de cualquier R |
| 14 | `c4ca5679` | 2026-10-06 ashp98072-dot | `src/app/api/empresas/[slug]/portales-proveedores/route.ts` | C | Superficie sensible: portales de proveedores (credenciales/permisos) | Requiere revisión de seguridad | V (revisión de seguridad de la auditoría) antes de cualquier R |
| 15 | `c4ca5679` | 2026-10-06 ashp98072-dot | `src/components/proveedores/portales-proveedores-client.tsx` | C | Superficie sensible: portales de proveedores (credenciales/permisos) | Requiere revisión de seguridad | V (revisión de seguridad de la auditoría) antes de cualquier R |
| 16 | `c4ca5679` | 2026-10-06 ashp98072-dot | `src/lib/rrhh/requerimiento-acceso-rrhh.test.ts` | C | Prueba de RRHH (fuera de alcance) | Commit de permisos | N (no es de Compras) |
| 17 | `c54497ca` | 2026-10-12 ashp98072-dot | `sql/diagnostico-2026-10-posibles-duplicados-compras.sql` | A | Ninguno si es solo lectura | Sin sentencias de escritura según análisis simple; falta lectura humana | V → R |
| 18 | `c54497ca` | 2026-10-12 ashp98072-dot | `sql/migrate-2026-10-compras-idempotencia-requerimientos.sql` | B | Cambio de esquema; riesgo si se ejecuta sin preflight | Existe preflight/postcheck/verificar; se desconoce si fue aplicada en un servidor real | V (¿aplicada?) → R o N; el agente nunca la ejecuta |
| 19 | `c54497ca` | 2026-10-12 ashp98072-dot | `sql/preflight-2026-10-compras-idempotencia-requerimientos.sql` | A | Ninguno si es solo lectura | Sin sentencias de escritura según análisis simple; falta lectura humana | V → R |
| 20 | `c54497ca` | 2026-10-12 ashp98072-dot | `sql/verificar-2026-10-compras-idempotencia-requerimientos.sql` | A | Ninguno si es solo lectura | Sin sentencias de escritura según análisis simple; falta lectura humana | V → R |
| 21 | `d9164510` | 2026-09-25 ashp98072-dot | `sql/preflight-2026-09-compras-facturas-unicas.sql` | A | Ninguno si es solo lectura | Sin sentencias de escritura según análisis simple; falta lectura humana | V → R |
| 22 | `dd042e69` | 2026-12-03 Codex | `sql/postcheck-mil-cont04-recepcion-candidato.sql` | A | Ninguno (solo SELECT) | Paquete CIERRE-01: 13 SELECT, 0 escrituras; prueba automática de no-DDL/DML | R (candidata ya listada; falta ratificación de Walter) |
| 23 | `dd042e69` | 2026-12-03 Codex | `sql/preflight-mil-cont04-recepcion-candidato.sql` | A | Ninguno (solo SELECT) | Paquete CIERRE-01: 13 SELECT, 0 escrituras; prueba automática de no-DDL/DML | R (candidata ya listada; falta ratificación de Walter) |
| 24 | `e2243c89` | 2026-10-06 ashp98072-dot | `sql/migrate-2026-10-vehiculos-compartidos-global.sql` | B | Esquema de Flota (fuera de Compras) | DDL detectado; se desconoce si fue aplicada | V (¿aplicada?) → N como excepción de Compras |
| 25 | `e2243c89` | 2026-10-06 ashp98072-dot | `sql/preflight-2026-10-vehiculos-compartidos-global.sql` | A | Ninguno; pertenece a Flota | Solo lectura; objeto ajeno a Compras | V → decidir junto con su migración (N como excepción de Compras) |

## Resumen (conteo exacto sobre las 25 filas del TSV)
- **A (solo lectura): 12** — candidatas a excepción nominal **después** de V (lectura humana) y ratificación.
- **B (migraciones): 6** — requieren saber si fueron aplicadas en algún servidor real y decisión explícita; el agente no las ejecuta.
- **C (código de otros módulos): 7** — Programación, portales de proveedores y RRHH; no son de Compras. Se propone **N** como excepción de Compras (deuda de alcance histórica) y revisión de seguridad para los portales.

## Procedimiento propuesto (sin tocar la guarda)
1. Walter/negocio y la auditoría completan, fila por fila, `R / N / D` y firman (documento aparte, no en este PR).
2. Solo las filas con **R** pasan a una lista nominal `commit+archivo` en la guarda (sin comodines, sin ampliar patrones), en un commit separado revisado por la auditoría.
3. Las filas **N**/**D** se mantienen como desviaciones conocidas: la guarda permanece roja y se declara como bloqueo independiente en cada informe.
4. Reescribir historia (rebase/squash) **no** se propone.
5. Hasta entonces: `historial-completo-compras` rojo ≠ aprobación; ningún informe de UAT lo cuenta como verde.
