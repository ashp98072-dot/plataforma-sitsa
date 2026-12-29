# NOVALVION — Bloque 09: cierre final de brechas técnicas

Rama `claude/novalvion-b09-cierre-final` (base `87324c63`). **SHA de código final: `fd3ddc14`**; todos los workflows de abajo corrieron sobre ese mismo SHA. Los commits posteriores a `fd3ddc14` solo agregan documentos en `docs/novalvion/` (este informe incluido, que no puede contener su propio SHA). Datos **sintéticos**, certificación fiscal **simulada**, sin FEL real, sin migraciones reales, sin tocar candidatos congelados (`791eec50…`, `d608ef27`), `main`, producción, PriceSmart, RRHH ni SKAS. **A+B1 sigue NO APROBADO.**

Niveles de afirmación usados (no equivalentes): IMPLEMENTADO · VERIFICADO TÉCNICAMENTE · PROBADO (en MariaDB desechable / CI) · APROBADO PARA PRODUCCIÓN (**ninguno lo está**).

## Resumen
| Prioridad | Entrega | Nivel |
|---|---|---|
| P0 | A03: catálogo de monedas **por empresa con vigencia temporal** (migración idempotente, solo bases desechables) | IMPLEMENTADO y PROBADO (local y CI) |
| P0 | Excepción exacta FEL-2A para `concurrencia-escritores.db.test.ts` (solo proveedor simulado) — ratificada por Dirección | Vigente, sin cambios |
| P1 | Carga HTTP real, 10/25/50/100 usuarios, sesiones independientes | PROBADO en CI; **hallazgo de saturación del pool a 100** |
| P2 | D18 con servicios reales; reejecución de los 24 parciales; filtro del workflow; métricas como artefacto; todos los workflows en un SHA | PROBADO |
| P3 | Matriz de correspondencia 196 filas; decisiones consolidadas (26 + transversales); recorridos diarios; continuidad/respaldo sin RPO/RTO inventados | IMPLEMENTADO (documentos) |
| P4 | Candidato de cierre técnico reproducible con **sello nuevo** (368 tablas) | VERIFICADO TÉCNICAMENTE en CI |

## P0 — A03: monedas por empresa con vigencia
- **Qué cambia:** `sql/lab-2026-12-monedas-vigencia-migrate.sql` agrega `cont_monedas_empresa` (versión inmutable por empresa + código + `vigente_desde`/`vigente_hasta`) y `cont_moneda_empresa_historial` (solo inserción). Triggers: sin solapes de vigencia, solo se puede **cerrar** una vez la vigencia, sin borrados, historial insert-only. Rollback de laboratorio: `…-vigencia-rollback.sql`. Escritor/lector: `src/lib/contabilidad/monedas/monedas-empresa.ts` (gestión B1 para escribir, consulta B1 para leer, aislamiento por `empresa_id`).
- **Qué NO cambia:** `cont_monedas`, `cont_moneda_config`, tipos de cambio, conversiones ni movimientos. La configuración **por entidad** sigue intacta; **no se infieren monedas ni tasas** y no se rellena el catálogo de empresa desde las entidades. `conciliarEntidadConEmpresa` (solo lectura) informa lo que falta declarar.
- **Pruebas** (`monedas-empresa.db.test.ts`, 5): instalación **limpia** por el instalador consolidado (2 tablas, 5 triggers); versiones y cierre automático, consulta por fecha, solapes rechazados por código y por la base, inmutabilidad, borrado y reescritura rechazados, historial; aislamiento (otra empresa, sin gestión, sin B1); configuración y movimientos con **huella SHA-256 idéntica** antes/después; **actualización**: base con el esquema anterior y datos → aplicar la migración **dos veces** → huellas de las tablas existentes sin cambio, catálogo de empresa vacío; rollback retira solo lo nuevo. `monedas.db.test.ts` (8) sigue pasando.
- **Sin DDL real:** solo bases desechables; la migración no se ejecutó contra ninguna base real.

## P1 — Carga HTTP
Detalle completo, tablas y lectura en **`B09-CARGA-HTTP-RESULTADOS.md`**. En una línea: hasta 50 usuarios, cero errores y todos los invariantes; a 100, 189 de 540 intentos devuelven **500 «Queue limit reached»** (pool de 15 conexiones + cola de 50) **sin escritura parcial**. Es referencia técnica, **no capacidad aprobada** (T-1). Hallazgo para decisión, sin cambiar configuración.

## P2 — Cierre de pruebas y evidencia
- **D18 con servicios reales** (`atribucion-fiscal-d18.db.test.ts`, 6 pruebas, `asignarEntidadFiscalViaje` → `conTransaccionFiscal` → `autorizarFiscalB1Tx`): autorización (sin B1, solo consulta, otra empresa, entidad ajena, datos inválidos); asignación, reasignación e idempotencia con historial encadenado; **revocación** inmediata y por entidad; escrituras **rechazadas** (sin vínculo vigente, con facturación vinculada: viaje e historial intactos); **concurrencia** (24 reasignaciones simultáneas con dos usuarios → una entidad final, historial sin saltos ni no-ops) y concurrencia con revocación. Observación: la ruta HTTP de esa atribución mantiene `ESCRITURA_INTEGRADA` apagado (responde 503 `INTEGRACION_PENDIENTE`); las pruebas cubren los **servicios**, no esa ruta.
- **24 parciales:** `B09-EVIDENCIA-24-PARCIALES-REEJECUCION.md`. 11 técnicamente acreditados (A03 incluido, ya sin brecha) y 13 que dependen de declaración/dato. Local: recorridos consolidados 122 ✓ / 3 omitidas (volúmenes, que corren en CI) / 0 ✗.
- **No quedan diferencias funcionales programables independientes de decisiones**: la matriz B09 clasifica los 196 requisitos; cada uno que no está completo apunta a una decisión, un tercero (INFILE), una migración no autorizada, homologación humana o el alcance excluido (RRHH/SKAS).
- **Workflow:** `b09-rendimiento-carga.yml` se activa por push a la rama **sin filtro de rutas** (el de B08 dejaba de activarse al cambiar solo pruebas o el propio flujo) y por `workflow_dispatch`; publica `artifacts/*.json` (rendimiento, concurrencia y carga HTTP) como artefacto `b09-metricas-*` y además imprime las métricas en el registro.

## P3 — Homologación empresarial
| Documento | Contenido |
|---|---|
| `B09-MATRIZ-CORRESPONDENCIA-MILENIUM.csv` (+ `herramientas/matriz_b09.py`) | 196 requisitos NOVALVION↔Milenium: evidencia en Milenium, implementación, tablas, rutas, interfaz, pruebas, estado B09, lo que falta, dependencia y **hoja de decisión**. La herramienta verifica que no quede decisión sin hoja. |
| `B09-DECISIONES-EJECUTIVO-CONSOLIDADO.md` | Índice único de las **26** decisiones B07 (14 ya tenían hoja en B08; **12 faltaban** y ahora tienen hojas E-1…E-9), transversales y E-10; sin duplicados. |
| `B09-RECORRIDOS-DIARIOS.md` | Seis recorridos (Contabilidad, Tesorería, Facturación, Compras, CxC, CxP) con resultado esperado y criterio objetivo por paso. |
| `B09-CONTINUIDAD-RESPALDO-RESTAURACION.md` | Respaldo, ensayo de restauración, restauración real (con autorización), contingencia por falla. **Sin RPO/RTO**: quedan en T-3/AD-3. |

Estados de la matriz B09 (196): completos y verificados 24 · completo técnicamente B09 (A03) 1 · integrados en laboratorio/CI 60 · técnicamente acreditados pendientes de homologación 16 · técnicamente acreditados con falta de decisión/dato 12 · mecanismo con declaración pendiente 13 · pendientes de homologación 13 · bloqueados por decisión empresarial 26, migración no autorizada 14, dependencia externa 8, INFILE 1 y fuera de alcance 6 · acredit. con tercero 1 · no aplica 1.

## P4 — Candidato de cierre técnico (sello nuevo)
El perfil `homologacion-servidor` (job `instalador-servidor`) instaló el esquema consolidado limpio en MariaDB 11.8.9 desechable y lo **selló de nuevo**: **368 tablas** (366 + las 2 de A03), 4 594 columnas, 181 triggers, 655 FK, 578 CHECK, 0 rutinas; huella **`f8893d301e514fa1…`** (manifiesto de 12 342 objetos). Resultados de la misma corrida: cuenta de ejecución endurecida (sin DROP, TRIGGER, CREATE/ALTER ROUTINE); **29 intentos de la cuenta de ejecución + 27 de la verificadora rechazados** (marca, triggers, catálogo, otras bases, GRANT, `mysql.*`); carga sintética (ensayo con ROLLBACK, carga, recarga idempotente: 0 nuevos, 21 idénticos); **respaldo y restauración probada** (esquema idéntico, conteos iguales en 368 tablas; ~8 s en el runner, **medición, no RTO**); `verificar-restauracion` conforme al manifiesto sellado y **rechazo de un respaldo alterado**; sin bases `hom_restore_*` residuales. El candidato también se empaqueta (`hostinger-paquete`). Reproducible: mismo SHA, mismos comandos.

## Run IDs (todos sobre `fd3ddc14`)
| Workflow | Run | Resultado |
|---|---|---|
| MIL integración amplia | 52616818076 | failure SOLO por `historial-completo-compras` (rojo por diseño); los otros 16 jobs en success, incluidos suite-completa, navegador-consolidado (7 grupos) y tesoreria-mariadb |
| MIL-ACEL CxC | 52616823043 | success |
| MIL-ACEL Hostinger homologación | 52616827447 | success (12/12 jobs) |
| MIL-ACEL Hostinger paquete | 52616831102 | success |
| B09 rendimiento, concurrencia y carga HTTP | 52616819727 | success (`simulacion` + `carga-http`) |

`historial-completo-compras` (job de la amplia) está **rojo por diseño** (decisión E-9); no se ocultó ni se omitió.

## Hallazgos de B09
1. **Saturación del pool a 100 usuarios** → 500 en lugar de 503 controlado (sin pérdida de datos). Para decisión (T-1/hosting).
2. **12 de las 26 decisiones de B07 no tenían hoja ejecutiva en B08**: corregido (E-1…E-9).
3. La ruta HTTP de atribución fiscal de viajes sigue con `ESCRITURA_INTEGRADA` apagado.

## Pendiente (todo depende de decisión, dato, tercero o autorización)
Decisiones C-1…C-7, AD-1…AD-4, T-1…T-3 y E-1…E-10; documentación de INFILE (D12 y otros); migración real y datos reales (no autorizados); capacidad objetivo por navegador y en `next start`/hosting real; H3 (reparto de cobros multiviaje); clientes sin vínculo fiscal; homologación humana con el candidato; A+B1.
