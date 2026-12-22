# MIL-CONSOL-14 — Aceleración y cierre funcional prioritario

Rama: `claude/milenium-consolidacion-lab`. **Último SHA funcional verificado en CI: `02a1aa44`** (workflows «MIL integración amplia» —12 trabajos— y «MIL-ACEL CxC», ambos en verde). El commit documental posterior solo cambia `docs/MIL-ACEL/**`.
**A+B1 sigue NO APROBADO.** No hubo merge a main, despliegue, migración de datos empresariales, extracción DBF, importación de saldos históricos, ensayos de corte ni restauración, FEL/INFILE ni servicios externos reales, cambios a PriceSmart, RRHH ni SKAS. Los cambios de esquema y los datos son sintéticos y exclusivos de laboratorio. La rama `codex/mil-acel-cxc` no se tocó.

Distinción (CLAUDE.md §10): IMPLEMENTADO = existe código; VERIFICADO TÉCNICAMENTE = pruebas MariaDB + CI; PROBADO = además recorrido de navegador en CI. **Nada está «APROBADO PARA PRODUCCIÓN».**

## 1. CI por grupo (SHA 02a1aa44)

| Trabajo | Aserciones | Resultado |
|---|---|---|
| navegador-consolidado (contab) | 45 | verde |
| navegador-consolidado (tesoreria) | 86 | verde |
| navegador-consolidado (facturacion) — P0-B notas, E11 cheque→cobro | 57 (antes 40) | verde |
| navegador-consolidado (cxp) | 55 | verde |
| navegador-consolidado (consol11) — D04, C02, J01/J05/J04, B05, A14/R03 | 245 (antes 222) | verde |
| tesoreria-navegador, facturacion-f7-navegador, cxp-mariadb, tesoreria-mariadb, facturacion-fiscal-mariadb, instalacion-consolidada, suite-completa | — | verde |
| «MIL-ACEL CxC» (cobro-integrado-mariadb y demás) | — | verde |

Los cinco grupos de navegador siguen independientes. No se usaron reintentos indiscriminados: cada fallo se diagnosticó y se corrigió (ver §4).

## 2. P0-A — CI 51147081495

- El fallo de «contab» fue **infraestructura**: `next dev` se reinició al alcanzar su umbral de memoria (ECONNRESET, recarga de la página y pérdida del estado en pantalla; ninguna respuesta 5xx). Se subió el heap a 7168 MB y se corrigió un defecto real menor: `estados-client.tsx` no mostraba el error de red; ahora informa «No se pudo conectar con el servidor».
- Comparación con `bcc5d10e` (`npx vitest run` en Flota/TMS/Compras): base 58 pruebas/26 suites falladas; cabeza 56/22. Fallan los mismos archivos en ambos; `git diff --stat bcc5d10e HEAD -- src/lib/flota src/lib/tms src/lib/compras src/app/e src/components/app-shell*` está vacío, así que **no hay regresión introducida por estos bloques** (fallos preexistentes en flota, tms, compras, app-shell-navegacion-pendiente y programacion-exportar-imagen-wiring). La ejecución amplia sobre `src/lib/contabilidad` y `src/lib/facturacion` no tiene fallos.

## 3. Funcionalidad completada

**P0-B — Notas bajo reglas fiscales versionadas (A10/D13).** `cont_nota_iva_lab` + `notas-reglas-fiscales-lab.ts`: la nota hereda la regla y versión del documento ORIGINAL (si falta, `NOTA_SIN_REGLA_ORIGEN`); IVA proporcional con el redondeo de la regla; la última nota toma el IVA remanente exacto; topes `NOTA_EXCEDE_ORIGEN` / `NOTA_IVA_EXCEDE_ORIGEN`; idempotente; efecto fiscal en la MISMA transacción que el efecto de cartera (CxC `efectos-notas-lab`, CxP `nota-credito`, `devolucion-compra`). Reversar un efecto con desglose exige una autorización de otra persona ligada al contenido (`NOTA_FISCAL_REVERSO`, un solo uso). Pantalla «Notas de cartera» con emisión de la autorización. Pruebas: MariaDB (topes, concurrencia, rollback, idempotencia, inmutabilidad, aislamiento, Mayor = auxiliar) y Playwright. **Notas de débito de proveedor: no existe escritor; se mantiene el rechazo** (no hay regla sintética segura). Sin tasas inventadas.

**P0-C — E11 cheque recibido → cobro.** Recorrido de navegador: el cheque sin acreditar se rechaza; el acreditado da Bancos +1,120 / Clientes −1,120, 1 cobro, 1 ingreso, vínculo `cxc_cheque_cobro_lab`; extracto → conciliación; anular con conciliación viva se rechaza (4xx); usuario sin permiso 4xx. El cheque en USD sigue rechazado. Es un recorrido **híbrido**: la custodia y la acreditación por dos personas se preparan en la base de prueba; el cobro se hace por la pantalla.

**P0-D.**
- **C02:** editor de líneas en la pantalla sobre el API existente; cambiar el contenido invalida las autorizaciones previas (rechazo 4xx comprobado en navegador).
- **D04:** ejecución periódica CONTROLADA (`ejecutarRecurrenciasLab`): manual, máximo 12 períodos, una a la vez por entidad (`GET_LOCK`), idempotente, con historial y auditoría; nunca emite, certifica ni contabiliza; sin planificador automático.
- **D11:** ya cumplía en laboratorio (ejecución exclusiva con latido, recuperación de ejecuciones `INTERRUMPIDA`, lotes 1–200, historial; el proveedor es SIMULADO). No requirió cambios; el reenvío indebido no es posible porque solo consulta.

**P0-E — B19.** Se re-verificó E12 (Q750 / cobro Q780 → ganancia Q30; Q720 → pérdida Q30; misma tasa sin diferencia; parciales; reversos conjuntos; rechazos de tasa ausente o no autorizada): **sigue acreditado**. Se corrigió la documentación: los cobros USD de laboratorio SÍ están permitidos; no se soportan USD en anticipos, cheques, devoluciones, notas ni obligaciones/pagos de proveedores. No se extendió la valuación USD.

**P1.**
- **J01/J05/J04 — caja chica, arqueos, anticipos** (`mil-caja-chica-lab.sql`, `caja-chica-lab.ts`, pestaña «Caja chica»): fondo con custodio y monto autorizado; gasto con comprobante obligatorio; reposición sin exceder lo autorizado; saldo nunca negativo; movimientos inmutables (trigger) con reverso único; el arqueo **registra** faltante/sobrante con observación obligatoria y **no ajusta**; el anticipo se liquida una sola vez con comprobado + devuelto = entregado (si no, `LIQUIDACION_NO_CUADRA`, sin efectos parciales); el cierre exige un último arqueo sin diferencia. Subauxiliar SIN asientos.
- **B05 — partidas recurrentes** (`mil-partidas-recurrentes-lab.sql`, `partidas-recurrentes-lab.ts`, pestaña «Partidas recurrentes»): plantilla balanceada → borrador por período (UNIQUE, concurrente = uno) que NUNCA asienta; otra persona con B1 de aprobación lo aprueba y el asiento nace con `registrarAsientoTx` en la misma transacción (período abierto, cuentas activas, cuentas de control de terceros bloqueadas); contenido copiado.
- **A14/R03 — diagnóstico de segregación** (`segregacion-diagnostico-lab.ts`, pestaña «Segregación», solo lectura): asignaciones B1 vigentes + catálogo de 11 operaciones con segunda persona; hallazgos `SIN_APROBADORES`, `SIN_SEGUNDA_PERSONA`, `GESTION_Y_APROBACION_EN_LA_MISMA_PERSONA`. **No configura ni ratifica niveles de autorización** (la política es de la administración).

## 4. Defectos corregidos

1. Contab: el error de red no se mostraba en pantalla (`estados-client.tsx`); heap de `next dev` insuficiente.
2. D04: la recuperación tras una interrupción lanzaba `PERIODO_YA_GENERADO` dentro de la transacción y deshacía la reparación; ahora se confirma y el puntero avanza (historial `RECUPERAR`).
3. D04: dos ejecutores concurrentes producían `ER_LOCK_DEADLOCK` (inversión de orden de bloqueos `crearFactura` / `bloquearAmbito`); ejecución exclusiva por entidad.
4. «MIL-ACEL CxC» (esquema restringido sin `iva_monto`): el efecto de nota leía el IVA de la factura aunque la exigencia fiscal no estuviera activa; ahora solo lo lee si está activa.
5. Cartera vs Mayor: el reporte trataba como «sin asiento» los efectos de notas ya asentados y declaraba `RESIDUO_NO_EXPLICADO`; ahora distingue los efectos con asiento (hallado por el navegador en CI; comprobación añadida a la prueba MariaDB).
6. B19: documentación inconsistente corregida (§3).

## 5. Pruebas ejecutadas

- `npx tsc --noEmit --incremental false`: exit 0. ESLint sin errores en los archivos nuevos o modificados (queda 1 advertencia previa por variable sin usar en la prueba consolidada).
- Suite MariaDB consolidada (esquema consolidado completo; 1 archivo): **65 pruebas pasan, 1 omitida** (R08, se activa con la variable de carga). Nuevas: P0-B, D04 (ejecución controlada), J01/J05/J04, B05, A14/R03; ampliadas: E11, C02, notas.
- Playwright en CI por grupos (§1). CI con MariaDB 11.8.9 para los trabajos `*-mariadb` e `instalacion-consolidada`.
- Concurrencia, rollback e idempotencia: liquidación de anticipo (1 de 2), generación de borradores (1 de 3), aprobación (1 de 2), ejecutores D04 (exclusión), reversos de notas. Aislamiento por empresa/entidad en cada módulo nuevo. Ninguna respuesta HTTP 500 se aceptó como rechazo funcional.
- Guardas intactas: `fel/dominio`, `sin-fel-fase1`, `cobros`, `reportes` (ExcelJS solo dinámico), `esLaboratorioTx`.

## 6. Matriz (evidencia verificable, sin reclasificación artificial)

Línea base MIL-CONSOL-13: cobertura 158/195 = 81,0 %; implementación completa 28 = 14,4 %; integración efectiva 24 = 12,3 %.
**Ahora: cobertura (clases 1–4) 162/195 = 83,1 %; implementación completa 28/195 = 14,4 % (sin cambio); integración efectiva 24/195 = 12,3 % (sin cambio).**

Subieron de clase 10 → 3 (J01, J05, J04, B05; precisión de MIL-CONSOL-15: en B05 la GENERACIÓN del borrador no asienta, pero la APROBACIÓN independiente SÍ contabiliza el asiento con el escritor existente): código + API + pantalla + MariaDB + Playwright acreditado en CI; siguen sin confirmación de uso real ni política contable. Evidencia añadida sin cambio de clase: D13, D04, C02, E11, A14, R03, B19 (corrección documental). **No se alcanza el 85 %** (faltarían 4 filas) y no se fuerza: las filas restantes de clases 4–7 están bloqueadas por A+B1 no aprobado (C11, D02, O09, Q01), por servicios o datos reales (D07, D09, O03, O08, P02, P04, S01, S03, S06, S07, S09, R11) y no se reclasifican.

## 7. Limitaciones pendientes

- Las notas de CxC desglosan IVA en un subauxiliar fiscal; el reparto del IVA en el Mayor y la política de notas son de Contabilidad. En el navegador `MIL_CXC_NOTAS_CONTABLES_LAB` no está activo: la consistencia del Mayor de notas se prueba solo en MariaDB.
- Notas de débito de proveedor: sin escritor; se mantiene el rechazo.
- D04: sin planificador automático (ejecución manual controlada). D11: proveedor SIMULADO, sin homologación INFILE.
- E11: el recorrido de navegador es híbrido (sin custodia/consignación/desreconciliación por pantalla; cubiertas en MariaDB).
- J01/J05/J04: subauxiliares sin asientos ni política contable (la integración financiera se aborda en MIL-CONSOL-15); no cubren reembolsos a terceros ni anticipos de viáticos TMS.
- A14/R03: diagnóstico, no configuración de niveles de autorización.
- Fallos de vitest preexistentes en flota/tms/compras/app-shell/programacion (§2).

## 8. Decisiones estrictamente de negocio

Confirmar el uso real de caja chica, arqueos, anticipos y partidas recurrentes en Milenium; política contable de diferencias de arqueo, del fondo y de las notas (reparto del IVA); montos/niveles de autorización por operación y política de segregación y de permisos por entidad (A14/R03); tasas y redondeos oficiales por entidad (A10/D13); uso o no de notas de débito de proveedor; planificación automática de la facturación recurrente; aprobación de A+B1.
