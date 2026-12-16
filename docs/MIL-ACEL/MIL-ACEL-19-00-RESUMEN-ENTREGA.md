# MIL-ACEL-19 — Desbloqueo de integración y cierre funcional (resumen de entrega)

SHA de partida: `ebcf86017a51f0f731245ddc4269fd4472eb094f`. Rama: `claude/milenium-integracion-principal`. Restricciones respetadas: sin merge a main, sin despliegues, sin migraciones reales, sin FEL real, sin credenciales productivas, sin tocar PriceSmart/SKAS/RR. HH. ni las ramas de Codex. **A+B1 sigue NO APROBADO.**

Niveles (según CLAUDE.md): *IMPLEMENTADO* / *VERIFICADO TÉCNICAMENTE* (tsc, ESLint, pruebas con MariaDB en CI) / *PROBADO* (recorrido de navegador) / *APROBADO PARA PRODUCCIÓN* (ninguno).

## P1 — Desbloqueo de Codex (publicado primero)
| Entrega | SHA | Nivel |
|---|---|---|
| A. Puerto de desembolsos compatible (`reversarPagoVinculadoTx` movido sin cambios a `cxp/reversa-vinculada.ts`; `PuertoVinculoDesembolso`, `PUERTOS_VINCULO_DEFECTO`, `reversarVinculosTx` con falla cerrada). Inventario exacto en `MIL-ACEL-19-01-PUERTO-DESEMBOLSOS-CXC-CXP.md` | **`c99166da`** (SHA de incorporación selectiva) | VERIFICADO TÉCNICAMENTE; prueba conjunta CxC desembolsos + CxP pagos vinculados en el mismo esquema |
| B. Puerto transaccional de notas (`leerEfectoCxcTx`, `confirmarEfectoCxcTx`, `consultarEfectoDeNotaTx`) con orden de bloqueos unificado (corrige un interbloqueo real), contrato §2b actualizado | `c99166da`, `bf3a49ba` (regresión FEL-2A), `ca1bbd5c`, `fe9417e7` | VERIFICADO TÉCNICAMENTE |
| Reintento ante `ER_LOCK_DEADLOCK` y `ER_CHECKREAD`/1020 (MariaDB 11.8, `innodb_snapshot_isolation=ON`): `esErrorReintentable`; las transacciones de Facturación se reintentan solas; el escritor de cartera debe reintentar la suya completa | `fe9417e7` | VERIFICADO TÉCNICAMENTE |

Facturación no escribe cartera. Para Codex: copiar los archivos de «REEMPLAZO DIRECTO» del inventario, fusionar a mano solo `tesoreria/contabilizacion.ts`, y llamar a `confirmarEfectoCxcTx` con la conexión de su escritor.

## P2 — Estados financieros
- Comparativo de períodos **acreditados**: ruta `GET …/estados/comparativo` (JSON y CSV) y pestaña «Comparativo de períodos» (estado, 2–12 períodos, filtros, exportación, estado y huella citados como trazabilidad). Períodos sin estado guardado/vigente: sin cifras y con su motivo.
- ER por centro de costo: Excel desde la pantalla (`formato=xlsx`), además de CSV. Concordancia exacta con el ER general probada (`centros.db.test.ts`), con la diferencia «sin asignar» visible y separada; lo pendiente de política queda etiquetado como laboratorio.
- Commit `1c5d1675`.

## P3 — Contabilidad operativa
- **Numeraciones configurables** (laboratorio): SQL + rollback, `reservarNumeroTx` transaccional e idempotente, sin reutilizar números, usos inmutables, API; 4 pruebas MariaDB con 20 reservas concurrentes (en el job `tesoreria-mariadb`). Commit `f1a8e34b`. Falta pantalla y la política (huecos, reinicio por ejercicio, formato legal).
- **Contrato neutral de establecimientos**: `MIL-ACEL-19-02-…` (sin tabla; todo lo fiscal PENDIENTE).
- Importación masiva de partidas (`importacion-lab`), jerarquía/agrupadoras (guarda en la base), centros de costo y permisos B1 ya existían; sin cambios en este bloque. **No hecho:** pantalla de numeraciones y de jerarquía ligada a escritores; auditoría específica de la importación de partidas.

## P4 — Facturación: notas NC/ND
API completa (catálogo, saldo acreditable, crear, consultar con filtros, historial, certificar, reconciliar, anular, XML/PDF con SHA-256, bandeja de efectos), pantalla de tres pestañas y certificador **simulado** solo en laboratorio (`NOTAS_FISCALES_PUERTO=SIMULADO_LABORATORIO`, nunca en producción; sin él la API responde 503). Respuesta perdida tanto al certificar como al anular se reconcilia sin duplicar. Sin INFILE real ni políticas fiscales pendientes adoptadas. Commit `7bead0c1`.

## P5 — Navegador
`scripts/ci/integracion/migracion-notas-navegador.mjs` (27 comprobaciones, 11 capturas, MariaDB 11.8.9 en CI, dos empresas y dos entidades): migración (plantilla, carga con rechazos, vista previa sin escritura, informe de errores, importación con jerarquía, conciliación, reversión, aislamiento por entidad/empresa/B1, inyección de empresa ignorada) y notas (saldo, rechazo por exceso, certificar, respuesta perdida → reconciliar, rechazo terminal, anulación con efecto cancelado, anulación con respuesta perdida, XML, aislamiento, 403). Commit `0f9833db`. Es un paso del job `tesoreria-navegador` (se conservan los seis jobs).

Los cinco recorridos de negocio de MIL-ACEL-18 — estado real:
| Recorrido | Cobertura actual |
|---|---|
| 1 Compra → recepción → obligación → pago → conciliación | PRUEBA DB (`recorrido-compras-tesoreria.db.test.ts`); **sin navegador** |
| 2 Reportes Semanales → factura → vencimiento | PRUEBA DB (`emision-vencimiento.db.test.ts`) y job `facturacion-f7-navegador`; sin recorrido único de punta a punta |
| 3 Cierre → estados → reapertura | navegador (`contabilidad-cierre-navegador.mjs`) |
| 4 Migración → validación → importación → conciliación → reversión | **navegador nuevo (este bloque)** |
| 5 Libro de bancos → comprobantes → reimpresión | navegador (`tesoreria-navegador.mjs`, 61 pruebas) |

**No hecho:** recorridos 1 y 2 en navegador con datos de dos entidades; infraestructura para proveedores/cheques pendientes/CxP abiertos (siguen bloqueados; no se contabiliza sin autorización).

## P6 — Consolidación
Matriz regenerada (bloque `_A19`: A08, D08, N04, N06, B21) y relación P0. **El conteo de clases 1–4 no cambia (126/195 = 64,6 %)**: el trabajo profundiza requisitos ya parciales sin cambiar su clase; no se infla la cifra. Persisten decisiones de Contabilidad/Gerencia (numeración, política de centros de costo, establecimientos, notas sobre facturas anuladas, IVA/tope de ND, multimoneda) y dependencias de terceros (INFILE).

## CI
Seis jobs: `suite-completa`, `tesoreria-mariadb`, `cxp-mariadb`, `facturacion-fiscal-mariadb`, `tesoreria-navegador`, `facturacion-f7-navegador`. Incidencias resueltas: regresión de la guarda FEL-2A (`bf3a49ba`); fallo de infraestructura ajeno (403 del repositorio apt de Microsoft, repetido con `rerun`); carrera anulación/aplicación con `ER_CHECKREAD` en MariaDB 11.8.9 (`fe9417e7`). Verificar el estado final del último SHA en Actions.
