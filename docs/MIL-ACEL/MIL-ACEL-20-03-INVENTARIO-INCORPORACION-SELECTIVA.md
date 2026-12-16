# MIL-ACEL-20-03 — Inventario comparativo de incorporación selectiva (Claude ↔ Codex)

Corte: `claude/milenium-integracion-principal` @ `55159bbb` vs `codex/mil-acel-cxc` @ `f43aba8d` (lectura con `git fetch/diff/show`; no se fusionó, no se tocó la rama de Codex). Base común: `6f67ca51`.
**No es una autorización de fusión.** Codex publica su propio inventario (`MIL-ACEL-CXC-10/11`); este documento lo complementa desde la línea de Claude. A+B1 permanece NO APROBADO.

## 1. Cifras
| Concepto | Valor |
|---|---|
| Archivos tocados por Claude desde la base | 235 (59 commits) |
| Archivos tocados por Codex desde la base | 73 (66 commits) |
| Tocados por ambos | 46 |
| …de ellos, contenido IDÉNTICO (ya incorporado selectivamente) | 33 |
| …de ellos, contenido DISTINTO (requieren decisión archivo por archivo) | 13 |
| Solo Codex (aún no incorporados) | 27 |

## 2. Archivos con contenido distinto (13) — dependencias compartidas y conflictos
| Archivo | Naturaleza | Propietario | Riesgo / criterio |
|---|---|---|---|
| `src/lib/contabilidad/reportes/estados-lab.ts` | **Guarda de laboratorio `exigirLab`** | compartido | **CONFLICTO ESTRUCTURAL.** Claude: perfil CI `mil_ci_app`/`mil_ci_sintetico`, `MIL_LAB_PERFIL=ci-desechable`, marcas `cont_lab_desechable` + `cont_motor_laboratorio`, MariaDB 11.8.9. Codex: perfil `mil06_ci`/`mil06_ci_desechable`, `MIL06_PERFIL_LAB=github-actions-linux`, datadir `/var/lib/mysql/`, marca `cont_motor_laboratorio`. Ambos exigen 11.8.9, GitHub Actions y 127.0.0.1:3407, pero con identidades distintas. **Nunca aceptar un perfil que debilite al otro**: la integración debe admitir ambos perfiles explícitos o unificarlos con acuerdo de ambas líneas. Decisión pendiente. |
| `src/lib/contabilidad/cxc/abiertos-neutros-lab.ts` | Puerto de CxC abiertos (Codex) | Codex | Codex añadió `consultarCxcAbiertosTx` después de `60b61685`. Re-incorporar verbatim; la API usada por el motor neutral (`promoverCxcAbiertoTx`/`reversarCxcAbiertoTx`) no cambió. |
| `src/lib/contabilidad/cxc/condiciones.ts`, `condiciones.test.ts`, `condiciones.db.test.ts` | Condiciones de pago/vencimientos | Codex | Incorporación selectiva previa (`11271f1e`); el tip trae evolución posterior. |
| `src/lib/contabilidad/cxc/estado-cuenta-lab.ts`, `cxc-estado-cuenta-lab.tsx`, `cxc-antiguedad.tsx` | Estado de cuenta/antigüedad CxC | Codex | Pantallas y servicios de CxC: no tocar desde Claude. |
| `…/cxc/{anticipos-lab,estado-cuenta-lab,vencimientos-lab}/route*.ts` | API CxC | Codex | Igual. |
| `.github/workflows/mil-acel-cxc.yml` | CI propio de Codex | Codex | Es el séptimo job. Mantener ambos workflows. |

## 3. Solo Codex (27) — candidatos, en el orden propuesto
1. **SQL** (instalar solo en MariaDB desechable): `mil-cxc-abierto-cobro-lab.sql`, `mil-cxc-abierto-anticipo-lab.sql`, `mil-cxc-efectos-notas-lab.sql`, `mil-cxc-devolucion-reserva-lab.sql`.
2. **Escritores de CxC** (`src/lib/contabilidad/cxc/*-lab.ts`, `cobros-http.ts`, `estado-cuenta-excel.ts`, `vencimientos-excel.ts`): propiedad exclusiva de Codex; se incorporan completos, nunca editados por Claude.
3. **Facturación** (`facturacion/cobros.ts`, `anticipos-lab.ts`, `aplicaciones-anticipo-lab.ts`, pruebas): comparar con `conTxR` y los puertos transaccionales de notas (MIL-ACEL-19).
4. **Tesorería compartida** (`nucleo.ts`, `contabilizacion.ts`, `desembolsos.ts`, `cheques.ts`, `conciliacion*.ts`, `ingresos*.ts`): ver §4.
5. `tsconfig.json`: cambio ajeno al alcance; no incorporar.

## 4. Dependencias compartidas por área
| Área | Claude | Codex | Observación |
|---|---|---|---|
| Facturación | `notas-fiscales-lab.ts` (puerto transaccional, `conTxR`), notas API/pantalla | `cobros.ts`, anticipos, `notas-fiscales-lab.ts` modificado | `notas-fiscales-lab.ts` y `lab-2026-12-notas-fiscales-migrate.sql` están en AMBAS líneas con contenido IDÉNTICO (incorporación previa); cualquier cambio posterior de Codex debe fusionarse a mano conservando el reintento 1020/deadlock y el orden de bloqueos. |
| Tesorería | puerto fail-closed de desembolsos (`puertos-vinculos.ts`), `reversa-vinculada.ts` | `desembolsos.ts`, `cheques.ts`, `contabilizacion.ts`, `conciliacion*.ts`, `tes-t8` | Mantener el puerto OBLIGATORIO de CxP y los 9 casos de fallo cerrado. `tes-t6` aparece modificado en Codex: aplicar sobre el original produce `ER_DUP_KEYNAME uq_tesing_ambito` (no idempotente). |
| Motor contable / numeraciones / operaciones | `numeraciones`, `operaciones`, comparativo acreditado | — | Sin conflicto de contenido. |
| Autorización fiscal | B1 sin cambios en ambas | — | Segregación de funciones intacta. |
| Guarda de laboratorio | perfil `ci-desechable` | perfil `github-actions-linux` | §2, conflicto estructural. |
| SQL / migración | `lab-2026-12-migracion-neutra-migrate.sql` (+`CXC_ABIERTO`), `numeraciones`, `notas` | `mil-cxc-*.sql` | El motor neutral depende de `mil-cxc-abiertos-neutros-lab.sql` (Codex). |
| Reportes | comparativo, ER por centro | `estados-lab.ts` | Ver guarda. |
| API / navegación | `numeraciones`, `catalogo-grupos`, `migracion-neutral`, `notas-fiscales`, `reportes/…` | `cxc/*-lab` | Rutas distintas; revisar `contabilidad/page.tsx` al integrar (enlaces). |

## 5. Hallazgos del arnés consolidado (`scripts/ci/integracion/arnes-consolidado.mjs`)
- `sql/schema.sql` **no es instalable de una pasada** en MariaDB limpia: 102 de 109 tablas se crean con FK diferidas; las restantes (p. ej. `fact_pago_confirmaciones`, `fel_documentos`) dependen de tablas `fact_*` que crean las migraciones FACT. El arnés carga `schema.sql` con FK diferidas y completa el resto.
- El DDL de CxP del arnés es `scripts/cxp-m3a-ddl.sql` (el `migrate-2026-11-cxp-m3a-base.sql` usa `DELIMITER`, solo válido para el cliente CLI).
- Los SQL de laboratorio con disparadores se aplican por el controlador (sentencias múltiples), no por el cliente CLI.
- **Línea Claude sola:** 38/38 archivos aplican en UNA base (183 tablas; MariaDB 10.11 local; la verificación en 11.8.9 queda para CI).
- **Claude + SQL de Codex (`--extra`):** 47 aplican; 2 requieren orden explícito (`mil-cxc-condiciones-idempotencia-lab.sql` después de `condiciones-lab`; `mil-cxc-abierto-anticipo-lab.sql` después de su dependencia) y `tes-t6` modificado por Codex no se superpone al original. Estos tres puntos son instrucciones de orden para la integración, no defectos de código nuevos.

## 6. Orden de incorporación propuesto (sujeto a la aprobación de ambos)
1. Acordar el perfil de guarda de laboratorio (§2) — bloqueante.
2. SQL de Codex en el orden del manifiesto del arnés, solo en bases desechables.
3. Escritores de CxC de Codex (verbatim) y re-incorporar `abiertos-neutros-lab.ts`.
4. Tesorería compartida: fusión manual archivo por archivo con las 9 pruebas de fallo cerrado como control.
5. Facturación: cobros/anticipos de Codex sobre `conTxR`.
6. Ejecutar los siete jobs más el arnés consolidado en la cabeza integrada. No fusionar a `main`.
