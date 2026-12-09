# PRICESMART CIERRE-04 — rama consolidada, demostración integrada y medición

Rama `claude/pricesmart-integracion-consolidada` (desde `main` 8266dac0c). **Estado: VERIFICADO TÉCNICAMENTE EN CI DE LABORATORIO (datos sintéticos). NO probado con PriceSmart. NO aprobado para producción.** Runtime `DISABLED`, interruptor `OFF`; ningún sistema externo.

## 1. Qué contiene la rama (orden de incorporación y verificación)
| Paso | Incorporado | Verificación de ancestros / conflictos |
|---|---|---|
| 1 | #715 `906d4d536` | `main` no es ancestro de #715 (main avanzó); merge sin conflictos |
| 2 | #716 `8b9f45ab3` | #715 ancestro de #716 ✔; sin conflictos |
| 3 | #717 `736acc086` | #716 ancestro de #717 ✔; `bundle.mjs` se fusionó automáticamente con cambios de `main` |
| 4 | CIERRE-03 `3de4ff171` | sin conflictos de texto; las guardas SÍ reaccionaron como se había previsto (§3) |
Las ramas originales no se modificaron. Sin merge a `main`.

## 2. Qué se hizo sobre la integración
- **F717-01B** (`instalar.sh`, `pruebas/indicador.sh`): `cuenta_bloqueada` exige la definición EXACTA y completa (una línea, cabecera ``CREATE USER `cuenta`@`127.0.0.1` ``, cláusulas conocidas, comillas balanceadas, sin truncar); cualquier otra cosa devuelve 2 (se mantiene la denegación y las marcas). Pruebas negativas (cuentas, hosts, truncadas, varias líneas, ambiguas) con `sql_root` simulado y con el cliente `mariadb` interpuesto en la reconciliación real.
- **Desacoplamiento E3–E6** (§3 del documento CIERRE-03-DESACOPLAMIENTO): `tms-link/`, `operacion/`, `kpi/` salen de `lab-demo/` (renombres con solo ajuste de imports); `synthetic-providers` pasa a `lab-demo/`; el predicado de modo vive en `lab-gate.ts`; el runtime y los proveedores llegan al laboratorio por **ganchos registrados al arrancar** (`lab-registration` → `lab-demo/lab-entry`). **P2 se conserva**: la instalación sigue siendo perezosa, en la primera solicitud, con las mismas condiciones.
- **Guardas**: manifiesto de contratos regenerado en dos commits explícitos, cada uno con SOLO los archivos que cambian a propósito (11 de #716/#717; 2 de F717-01B). Deuda de límites reducida (§3).
- **Demostración integrada** (`integracion-completa.e2e.ts`) y **dorado** contra tres bases.
- **Artefacto compilado** (`pricesmart-artefacto.yml`): inspección tras `next build`.

## 3. Desacoplamiento: resultado medido
| | Antes (CIERRE-03 inicial) | Ahora |
|---|---|---|
| Violaciones R1/R5 directas OP→laboratorio | 6 (+ 2 descubiertas) | **1** (`tms-link` → `lab-demo/contract`: el enlace al TMS implementa el contrato `lab-demo-1`; se inyectará cuando exista el contrato D06) + el único punto autorizado R2 (`lab-registration` → `lab-entry`) |
| Ciclo `runtime ↔ autoinstall` | 1 | 0 |
| Archivos operativos dentro de `lab-demo/` | 6 | 0 |
| R1i (indirectas) | 18 | 3 (todas por el contrato de la fila anterior) |
| R7 (bandera en código operativo) | 5 guardas | 5 guardas que la *rechazan* + `lab-gate.ts` (único archivo que la define, autorizado); `runtime.ts` ya no la menciona |
**Contratos externos sin cambios:** guarda de huellas (rutas M2M, SQL, OpenAPI/Postman, aprovisionamiento) verde salvo los 13 archivos autorizados; E2E dorado idéntico en `main`, en el CIERRE-03 previo y en la consolidada previa a E3–E6.
**E8/P7 — artefacto compilado (ACREDITADO):** tras `next build` el artefacto SIGUE conteniendo componentes exclusivos del laboratorio: `createLabDemoHandler` (2 chunks), `x-lab-evidence` (2), `createSyntheticProviders` (2), contrato `lab-demo-1` (5), bandera `SINTETICO-LOCAL-SIN-PRODUCCION` (7), `PRICESMART_LAB_KEY` (5). Están inertes en producción (503 `DISABLED` verificado con `next start`, también con la bandera presente), pero **no se excluyen**: excluirlos exige cambiar el empaquetado y se decide aparte (P7 pendiente, sin cambio de arranque).

**P7 — RESUELTO (VERIFICADO TÉCNICAMENTE, no APROBADO PARA PRODUCCIÓN):** `lab-registration.ts` importa el laboratorio solo bajo `if (process.env.NODE_ENV !== 'production')`; `next build` sustituye la constante y elimina la rama. Antes → después en el artefacto real: `createLabDemoHandler` 2→0 chunks, `x-lab-evidence` 2→0, `createSyntheticProviders` (definición) 1→0, marcadores exclusivamente sintéticos 6→0 (`inspect-artifact.mjs --enforce`, ahora en CI). Quedan solo marcadores operativos/guardas que rechazan: `lab-demo-1` (contrato usado por `tms-link` hasta D06), bandera y `PRICESMART_LAB_KEY`. Pruebas: `lab-registration.test.ts` (producción ⇒ sin hooks; desarrollo ⇒ hooks; forma del código) y excepción acotada en `environment-contract.test.ts` (única lectura de entorno permitida: `NODE_ENV`). Comportamiento en producción sin cambios: las guardas ya rechazaban producción. Runtime DISABLED, interruptor OFF.

## 4. Matriz de capacidades (evidencia: `integracion-completa.e2e.ts` en el lab y suites enlazadas)
| Capacidad | Clasificación | Evidencia |
|---|---|---|
| Recepción M2M, autenticación obligatoria, validación, idempotencia, conflicto 409 | OPERATIVA | INT.1 |
| Persistencia transaccional, orden cifrada, evento y outbox únicos, auditoría | OPERATIVA | INT.2 |
| Outbox + trabajadores + vinculación con solicitud del TMS (una por orden) | OPERATIVA | INT.3, `api13*`, `pricesmart-flow`, contención F7c |
| Consulta de estado sin afirmar entrega | OPERATIVA | INT.4 |
| Aislamiento entre empresas e identidades | OPERATIVA | INT.5, dorado, cuentas de mínimo privilegio (`homologation-runtime`) |
| Cancelación pedida → resolución por PERSONA, nada automático | OPERATIVA | INT.6/7, `cancellation-resolution` |
| Bandeja, reconocimiento transaccional, KPI interno, permisos | OPERATIVA | INT.7/8, `operacion-homologacion`, `kpi` |
| Procesos separados (M2M / Operaciones), monitoreo, indicador de restauración, recuperación ante interrupciones, actualización desde #709, firewall, respaldos | OPERATIVA (instalador) | `pricesmart-sandbox-host.yml` (x86-64 y ARM64) |
| Privilegios efectivos y herencia de PUBLIC | OPERATIVA | `pricesmart-public-privileges.yml` (MariaDB 11.8.9) |
| Arranque real `next start` DISABLED (con y sin bandera de laboratorio) | OPERATIVA | lab, `prod-disabled`/`prod-lab-flag` |
| Verificador de evidencia/firma, KMS, contrato de la orden, método de cancelación, KPI definitivos | **PENDIENTE de PriceSmart** (D02, D06, D09, D13) | el arnés usa HMAC y cifrado de laboratorio |
| Transporte real hacia PriceSmart, tráfico real, volumen real | **PENDIENTE de homologación** | no existe |
**Comparación con Milenium:** la matriz usa las mismas cuatro dimensiones de la §5 para que sea comparable; no se leyó ni se modificó ninguna estrategia de Milenium (el único documento de Milenium en el repositorio es la auditoría del sistema legado, que no define indicadores comparables). La columna de Milenium la completa su propietario.

## 5. Medición (cada indicador separado y justificado; sin porcentajes inventados)
1. **Madurez técnica — alta en laboratorio (evidencia, no porcentaje):** `tsc` y 66 archivos de pruebas unitarias (1244 pruebas); 12 archivos E2E de la fase de laboratorio (91 pruebas) más las fases de homologación, aprovisionamiento, trabajador y arranque real, sobre MariaDB 11.8.9 real; contención F7c (0 rechazos, una solicitud por orden); instalador x86-64 y ARM64; actualización desde #709; recuperación ante interrupciones; privilegios y PUBLIC; guardas de límites y contratos; dorado contra 3 bases; arranque real DISABLED. Lo que NO prueba: carga real, observabilidad productiva, seguridad externa.
2. **Integración funcional — completa en el laboratorio:** 10 capacidades OPERATIVAS y 5 PENDIENTES (rotuladas, no simuladas como resueltas) en un solo ciclo de vida de orden (INT.1–8), más las familias cubiertas por el instalador; 0 capacidades de laboratorio sin rotular (las simulaciones están rotuladas: HMAC/cifrado de laboratorio, contrato `lab-demo-1`).
3. **Preparación para homologación — técnicamente lista, bloqueada por decisiones externas:** existen sandbox instalable, OpenAPI/Postman de homologación, registro de decisiones y paquete de preguntas. Faltan decisiones de PriceSmart (D02, D06, D07, D08, D09, D12, D13 y otras del registro) para cerrar contrato y autenticación: sin ellas la homologación no puede iniciar con contenido definitivo.
4. **Preparación productiva — NO MEDIBLE AÚN.** No hay base: no existe verificador D02, KMS revisado, contrato D06 ni transporte; no hay infraestructura de producción aprobada ni pruebas de carga, restauración con datos reales, ni revisión de seguridad independiente. Cualquier porcentaje sería inventado.

## 6. Pendientes
- **Internos implementables sin PriceSmart:** inyectar el contrato en `tms-link` (cuando exista D06) para borrar la última deuda R1; pruebas de carga sintéticas; limpiar comentarios obsoletos en `bundle.mjs` (archivo protegido: requiere cambio de contrato explícito).
- **Dependientes de PriceSmart:** D02 autenticación/verificador, D06 contrato, D07 zona horaria, D08 estados, D09 cancelación, D12 transporte, D13 entrega/KPI.
- **Infraestructura:** KMS real, host de producción, respaldos y monitoreo productivos, 11.8.9 en el host.
- **Decisiones del propietario:** activación (interruptor), alcance de la homologación.

## 7. Intermitencias y límites
- Dos corridas intermedias fallaron por errores míos de prueba (YAML, auditoría esperada), no por el producto; se corrigieron y se rerrodaron (ver el informe de la rama con enlaces).
