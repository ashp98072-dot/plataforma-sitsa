# REP-SEM-09-01 — Cierre de F6 e integración fiscal conjunta

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (laboratorio local y CI en MariaDB 11.8.9 del SHA `916ebed25b87a54f2331a956f3e61f4575ba7d2a`).** No PROBADO por negocio; **no APROBADO PARA PRODUCCIÓN**; A+B1 sigue NO APROBADO; la segregación de funciones sigue pendiente de ratificación administrativa.

## 1. Ramas y SHA
- Integración (Reportes + Milenium `c560c73dbd6a917a83d8577ce4edc329a0adb939`, esta rama): `claude/reportes-integracion-milenium`.
- F6 original (sin Milenium): `claude/reportes-semanales-auditoria` (solo ajuste de CI posterior a `1db1b880`).
- La rama de Codex, PriceSmart y el PR #719 no se tocaron; sin merge a main, sin despliegues, sin migraciones reales.

## 2. Requisitos de REP-SEM-09 y dónde están
| # | Requisito | Resultado |
|---|---|---|
| 1 | Integrar `c560c73d` solo en el worktree de integración | Fusión limpia sin conflictos |
| 2 | Estado de Reportes tras la autorización y antes de los viajes | `motivoEstadoModulo` en las 7 operaciones + el helper de Codex; solo `HABILITADO` opera |
| 3 | `conTransaccionFiscal` sin anidar ni conexiones independientes | `viaFiscal`: las 7 operaciones corren dentro del helper (una conexión); sondeo y lectura de candidatos previos con conexión propia ya liberada |
| 4 | Sin proveedor ⇒ falla cerrada | `PROVEEDOR_FISCAL_AUSENTE`; `estadoModuloTx` obligatorio; el actor HTTP de economía/exportación/reemplazo ahora lleva el puerto (antes el reemplazo iba sin él: hallazgo corregido) |
| 5 | PRELIMINAR solo con huella e integridad verificadas | `aprobacionVerificada`; Excel y pantalla; Playwright A1b/A4b |
| 6 | Triggers de inmutabilidad concurrentes | `LOCK IN SHARE MODE`; prueba de modificación directa concurrente (línea, borrado, economía); residual documentado (interbloqueo posible por el orden línea→cabecera del SQL directo) |
| 7 | Documentación sin contradicciones | `REP-SEM-08-01` reescrito; 08-00, 07-02 y 08-02 actualizados |
| 8 | Laboratorio conjunto 11.8.9 | 14 pruebas conjuntas (esquemas reales + helper real de Codex): reclasificación vs crear/incorporar/aprobar/anular en ambos órdenes, revocación (previa y concurrente), estado del módulo, rollback, integridad económica, concurrencia e inmutabilidad. **Locales en MariaDB 10.11; en 11.8.9 las ejecuta el CI (ver §3)** |

## 3. Verificaciones
- Local (10.11): módulo completo **468 pruebas** (25 archivos) + HTTP; `tsc` y ESLint limpios; Playwright **47/47** con capturas (`evidencia-rep-sem-09/`).
- Mutaciones: 9 nuevas (R01–R09) detectadas; en el CI de `1db1b880` (11.8.9) **224/226** — H02 y H03 no eran aplicables por un patrón desactualizado; corregidos y detectados en local. CI final de integración (run 49033388044, SHA `916ebed25b87a54f2331a956f3e61f4575ba7d2a`, 11.8.9): **235 correctas, 0 fallas** (234 + base); Q21 tenía un patrón desactualizado en `7012172a`, corregido. F6 original (`593e12e9…`): 226 correctas, 0 fallas.
- CI en MariaDB 11.8.9: el paso de pruebas del módulo pasó en `1db1b880`; en el SHA final `916ebed2…` pasaron todos los pasos: 25 archivos de prueba del módulo, validador independiente de Excel y mutaciones (run 49033388044, éxito).

## 4. Bloqueos restantes
Ratificación administrativa de la política; proveedor fiscal real y aprobación de A+B1; escritores de Facturación aún sin adoptar el helper (Codex); IVA/redondeo por Contabilidad; aplicar SQL `08-001`/`08-002` y migraciones de Milenium a una base real (autorización explícita); `entidadAcreditadaTx` y `atribucionViajesTx` son lectura de columnas publicadas, pendientes de que Codex las declare contrato; el usuario se muestra como `usuario #id`. F7: ver `REP-SEM-09-02-PREPARACION-F7.md` (solo diseño).
