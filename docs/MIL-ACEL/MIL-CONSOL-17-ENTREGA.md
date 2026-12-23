# MIL-CONSOL-17 — Laboratorio integrado y cierre acelerado (ENTREGA)

**SHA funcional:** `ef7e5d1f` (rama `claude/milenium-consolidacion-lab`) · CI «MIL integración amplia» **13/13 jobs en verde** (incluye el job nuevo `rep-sem-integrado-navegador`) y «MIL-ACEL CxC» en verde.
**SHA documental:** el commit que contiene este archivo (solo documentación, matrices, `fallas-conocidas.tsv` y generadores; sin código de aplicación).
**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en CI sobre MariaDB 11.8.9 desechable. **Nada está APROBADO PARA PRODUCCIÓN. A+B1 permanece NO APROBADO.** Sin merge a main, sin despliegues, sin migraciones de datos empresariales, sin DBF/históricos, sin FEL/INFILE real, sin tocar PriceSmart, sin RRHH/SKAS.

## P0-A — Laboratorio integrado REP-SEM + MILENIUM
- **Perfil nuevo** `MIL_LAB_PERFIL=rep-sem-integrado-ci` en `exigirLab` (`src/lib/contabilidad/reportes/estados-lab.ts`), independiente de los tres perfiles existentes (Windows/Claude/Codex), que conservan TODAS sus comprobaciones. Exige a la vez: Linux; GitHub Actions + CI; modo sintético; NODE_ENV≠production; BD `rep_sem_arnes_<12 hex>`; usuario exclusivo `rep_int_<8 hex>`; host 127.0.0.1 y puerto 3416; **MariaDB 11.8.9**; identidad declarada = identidad SQL real (`DATABASE()`, `VERSION()`, `CURRENT_USER()`); marcador REP-SEM válido con token (comparación en tiempo constante); marca contable `cont_lab_desechable` id=2 con el token exclusivo de la corrida integrada; marca del motor `cont_motor_laboratorio`; autorizaciones B1 reales vigentes; y declaraciones de perfil mutuamente excluyentes. Cualquier fallo → 404 «Laboratorio no disponible».
- **Pruebas negativas obligatorias** (`estados-lab-perfil-integrado.test.ts`, ~40 casos): producción, BD equivocada/arbitraria, usuario equivocado/privilegiado, versión equivocada (10.11, 11.8.8), ausencia de cualquier marcador, token equivocado/duplicado, declaraciones simultáneas, identidad SQL ≠ configuración, sin B1, y exclusividad frente a los otros tres perfiles. Acceso cruzado empresa/entidad y usuario sin B1 se prueban también en el recorrido de navegador (I2, I3, I15, I19).
- **Instalador estricto** (`scripts/ci/rep-sem/lib/integrado.mjs`): ya no basta un contador de fallas en cero. Analiza cada archivo SQL y verifica contra `information_schema` que existen **todas** las tablas, columnas, índices, restricciones y disparadores declarados (descontando lo que un archivo posterior elimina). Resultado en CI: oficial 17 · laboratorio 83 · **6 071 objetos verificados · 0 faltantes · 0 fallas**. Con prueba unitaria del analizador.
- **Recorrido único integrado** (`scripts/ci/rep-sem/capturas-f8.mjs` + `recorrido-f8.sh`, job `rep-sem-integrado-navegador`): en UNA base desechable y con los escritores reales, **38/38 verificaciones**: viaje ejecutado → reporte semanal → revisión → autorización → factura (idempotente, 4 reintentos simultáneos) → certificación simulada (servicio FEL real + proveedor MOCK, sin red) → política de crédito (solicita una persona, aprueba otra) → emisión con partida y vencimiento (+30 días) → cobro (idempotencia, sobreaplicación, sin permiso, entidad ajena) → extracto + conciliación → Mayor de Clientes y Bancos → rechazos con cobro vigente → desconciliación → reversión del cobro → anulación fiscal simulada con contra-asientos → refacturación autorizada con vínculos históricos. Los cinco grupos del navegador consolidado y los demás jobs siguen en verde.
- **Guarda FEL** `src/lib/fel/dominio.test.ts`: se añadió UNA excepción exacta por archivo de prueba (`fel-rep-sem-integrado.db.test.ts`), mismo patrón que CONSOL-01/E2; la guarda sigue idéntica para todo módulo no-prueba.

## P0-B — B1 en el puerto compartido de Tesorería
- `conTxTes(..., existente)` **ya no delega** B1 en el llamador: exige `exigirFiscalEscrituraTx` dentro de la MISMA transacción, tras bloquear empresa y entidad (orden canónico), sin transacciones independientes. Llamadores revisados: desembolsos de origen (CxP), cheques recibidos/anulación de cheque (CxC) y los escritores de Tesorería.
- `MIL_PERFIL_RESTRINGIDO_SIN_B1=SI` ya no basta: solo se respeta en Vitest o GitHub Actions con CI y nunca con NODE_ENV=production. En una instalación consolidada con el esquema B1 incompleto falla cerrado aunque la variable esté puesta.
- Pruebas (`puerto-compartido-b1.db.test.ts`, `perfil-restringido-sin-b1.test.ts`): sin asignación, revocada, otra entidad, otra empresa → 403 con reversión total del llamador; revocación entre operaciones; fallo posterior → rollback; concurrencia (3 llamadores); esquema ausente en producción con variable accidental → rechazo.

## P0-C
- **A11** inventario de parámetros (`/e/<slug>/contabilidad/parametros`, API `contabilidad/parametros-inventario`): solo lectura, generado desde la configuración real por entidad (11 parámetros: libro, ejercicio/períodos, roles de cuenta, reglas, numeraciones, política de Tesorería, condiciones y crédito de CxC, emisor FEL **sin credenciales**, B1, estado de reportes fiscales). Muestra estado, alcance, vigencia y faltantes; consultas acotadas por empresa/entidad.
- **R04** bitácora de accesos de lectura (`cont_acceso_log`, `sql/lab-2026-12-acceso-log-migrate.sql`, solo laboratorio): insert-only por disparadores (UPDATE/DELETE rechazados), registra usuario, empresa, entidad, módulo, recurso, acción y resultado, sin datos del documento; consulta solo para Administradores y acotada a la empresa; el registro nunca rompe la lectura. Cableada a Libro Diario/Mayor/Balance y a las dos pantallas nuevas. La retención es parámetro de la organización (la aplicación no purga). **Pendiente:** cablear el resto de módulos financieros y aplicar la migración en bases reales (requiere autorización).
- **R12** medido en CI (suite completa sin BD, 16 656 pruebas): **0 fallas de Codex** en Facturación (las 2 filas «codex» de la lista eran obsoletas; ambas pruebas pasan y se retiraron) y **82 fallas heredadas de `main`** en Flota/TMS/Compras (mocks de SQL desactualizados, p. ej. consulta a `flota_cb2_placas_equivalencias` no prevista). No son del alcance Milenium; no se tocan sin autorización de su dueño y siguen listadas en `ci/integracion/fallas-conocidas.tsv`. No se ocultó ni eliminó ninguna prueba.

## P0-D — Cierre de las 74 pruebas funcionales pendientes
Se contrastó la asignación genérica por clase con la evidencia real ya acreditada en CI (scripts de navegador de Tesorería, estados/cierre, laboratorio, migración/notas y recorrido empresarial A no estaban registrados) y con el nuevo recorrido integrado. **38 requisitos pasan a «Terminado técnicamente en laboratorio»** con archivo, aserciones, job y SHA en `MIL-CONSOL-17-INVENTARIO-EVIDENCIA.csv`:
D01 D02 D05 D08 D17 E03 E05 E06 E10 E14 Q01 · G03 G05 G10 H01 H02 H03 H04 H08 H10 I01 I02 N07 · N01 N02 N03 N04 B13 B17 B08 · A04 A06 N06 O01 O02 · C12 F10 F11 — más A11 y R04 (Programación pendiente → terminado técnicamente).

| Estado refinado | CONSOL-16 | **CONSOL-17** |
|---|---|---|
| Terminado técnicamente en laboratorio | 68 | **108** |
| Programación pendiente | 3 | **1** (R12) |
| Prueba funcional pendiente | 74 | **36** |
| Homologación pendiente | 13 | 13 |
| Decisión empresarial indispensable | 15 | 15 |
| Dependencia externa | 8 | 8 |
| Migración postergada | 9 | 9 |
| Fuera del alcance activo | 5 | 5 |

La cobertura histórica mantiene su criterio y no cambia (162/195 = 83,1 %); la evidencia se añadió sin cambio de clase.

**Recorridos compartidos:** (1) Facturación→CxC→cobro→Mayor ✔ (integrado). (2) Compras→CxP→pago→Tesorería→Mayor ✔ (recorrido empresarial A). (3) Cheques→conciliación→reversión: cheque emitido, impresión, anulación y conciliación ✔; faltan entrega/cobro (H06/H07), confirmación bancaria (G09) y partidas en tránsito/ingresos varios (G04, G06–G08, G12, G13). (4) Anticipos→aplicación→devolución: anticipo y aplicación ✔ (E06); falta la devolución en navegador y C08. (5) Cierre mensual y estados financieros: cierre anual y estados ✔; falta cierre mensual (B12) y saldos iniciales (B16). (6) Multimoneda y diferencias cambiarias: pendiente (B19, E12).

## Pendientes y bloqueos que quedan
- **36 pruebas funcionales** agrupadas por recorrido en `MIL-CONSOL-17-PENDIENTES-POR-RECORRIDO.csv`; ninguna depende de decisión de negocio salvo los datos reales de migración (S02, S05, S08, G02, B16 con formato real de Milenium).
- P1 (catálogos, exportaciones, permisos, trazabilidad documental, activos fijos, presupuestos): sin cambios; ya tienen evidencia de navegador (K01/K02/M01 en CONSOL-16).
- R12: 82 fallas heredadas de Flota/TMS/Compras (decisión del dueño de esos módulos).
- R04: cablear los demás módulos y aplicar la migración en una base real (autorización explícita).
- Siguen NO aprobados: A+B1, aprobación empresarial, preparación productiva, formatos oficiales, FEL/INFILE real.

## Archivos principales
`estados-lab.ts`, `estados-lab-perfil-integrado.test.ts`, `scripts/ci/rep-sem/{laboratorio-f2.mjs,instalar-integrado.mjs,lib/integrado.mjs,capturas-f8.mjs,recorrido-f8.sh}`, `src/lib/contabilidad/consolidacion/{preparar-rep-sem-integrado.db.test.ts,fel-rep-sem-integrado.db.test.ts,instalador-integrado.test.ts}`, `src/lib/tesoreria/nucleo.ts`, `src/lib/contabilidad/autorizacion-fiscal-b1.ts`, `parametros-inventario.ts`, `parametros-http.ts`, `acceso-log.ts`, `.github/workflows/mil-integracion-amplio.yml`; documentación: `MIL-CONSOL-17-RUTA-CRITICA.{csv,md}`, `MIL-CONSOL-17-TAREAS-PENDIENTES.csv`, `MIL-CONSOL-17-INVENTARIO-EVIDENCIA.csv`, `MIL-CONSOL-17-PENDIENTES-POR-RECORRIDO.csv`, matriz CSV/XLSX/JSON (`generar_matriz.py` + `evidencia_17.py`).
