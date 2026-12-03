# PRICESMART-CIERRE-03 — Desacoplamiento del laboratorio y el runtime (DISEÑO)

Complementa [CIERRE-03-SEPARACION-OPERATIVO-LAB.md](CIERRE-03-SEPARACION-OPERATIVO-LAB.md) (inventario, estructura objetivo, etapas). **Documento definitivo de diseño del desacoplamiento (§9 inventario completo, §10 arquitectura, §11 etapas, §12 garantía de contratos). No se movió código de producto en este documento.** Runtime `DISABLED`, interruptor OFF; sin merge, despliegue ni SQL.

Base: `main` `8266dac0c`. Los archivos citados se leyeron en esa base; `runtime.ts`, `runtime-state.ts`, `readiness-diagnostic.ts`, `lab-demo/{autoinstall,composition,gate}.ts` son **idénticos** en el árbol combinado `affea5c43` en lo que afecta a este diseño (verificado con `git diff --stat` solo para los módulos de outbox/tms-link/flow; para el resto, ver «Limitaciones»).

## 1. Problema, con precisión

Hoy el módulo que **toda ruta M2M** importa para atender solicitudes (`runtime.ts`) contiene código que instala una composición de laboratorio:

```ts
// runtime.ts (líneas 5 y 16-19)
import { autoInstallLabDemo } from './lab-demo/autoinstall';
...
if (!state.handler) { state.lab ??= autoInstallLabDemo().catch(() => false); await state.lab; }
```

`autoInstallLabDemo` (solo con `PRICESMART_LAB_DEMO=SINTETICO-LOCAL-SIN-PRODUCCION` y `NODE_ENV≠production`) importa dinámicamente `composition.ts`, que arrastra `lab-crypto` (verificador HMAC y cifrado de prueba), `lab-kms-client`, `contract` (`lab-demo-1`), `tms-link`, `link-retry`… Consecuencias:

| # | Hecho verificado | Riesgo |
|---|---|---|
| H1 | `runtime.ts → lab-demo/autoinstall` (estático) y `autoinstall → ../runtime` (valor `installPriceSmartHandler`): **ciclo** de importación. `composition.ts → ../runtime` es solo `import type` (se borra al compilar; no es ciclo real) | Ciclos frágiles ante reordenamientos; dificultan mover archivos |
| H2 | El código de laboratorio está en el **grafo de módulos** de las rutas M2M (el empaquetador lo incluye aunque no se ejecute) | Superficie de producción mayor de la necesaria; una futura regresión de la bandera tendría el código presente |
| H3 | `readiness-diagnostic.ts → lab-demo/gate` (solo lectura de entorno; módulo puro) | Menor: no ejecuta nada de laboratorio, pero rompe la regla «OP no importa lab» |
| H4 | La guarda real es **doble**: bandera `PRICESMART_LAB_DEMO` + `NODE_ENV≠production` en `autoinstall`, y la compuerta completa (`NOVALVION_ENV=sandbox`, DB loopback, patrón `sandbox_api02_*`, clave ≥32) en `composition` | Hoy es defensa suficiente en tiempo de ejecución; el desacoplamiento es **defensa en profundidad**, no corrección de una fuga activa |
| H5 | `homologation/synthetic-providers.ts` importa `lab-crypto` y `contract`; `providers.ts` lo carga de forma diferida | Misma lógica: el lab dentro de `homologation/` |
| H6 | `runtime-state.ts` ya es un módulo **puro** con singleton en `globalThis` (`Symbol.for('novalvion.pricesmart.handler')`) compartido por rutas, instrumentación y recarga en caliente | Es la costura natural para invertir la dependencia |

No se afirma que haya un defecto explotable hoy; con la bandera ausente y `NODE_ENV=production`, `autoInstallLabDemo()` devuelve `false` antes de importar nada y las rutas responden 503 `DISABLED`.

## 2. Opciones de desacoplamiento

| Opción | Idea | Pros | Contras |
|---|---|---|---|
| **A (recomendada, mínima)** | `autoinstall.ts` importa `installPriceSmartHandler` de `../runtime-state` en vez de `../runtime` | Rompe el ciclo (H1) sin cambio de comportamiento | No retira el lab del grafo |
| **B (recomendada, etapa siguiente)** | Inversión de dependencia: `runtime-state.ts` añade `state.lazyInstaller: (() => Promise<boolean>) \| null`; `runtime.ts` solo lo invoca si existe y **no importa nada de `lab-demo/`**. El punto de registro es un único módulo `lab-demo/lab-entry.ts` cargado por **`instrumentation.ts`** con el mismo patrón ya usado para `homologation/boot` (importación dinámica tras la condición `NOVALVION_ENV=sandbox` y la bandera) | El grafo de las rutas queda libre de lab (H2); `instrumentation.ts` pasa a ser el **único** importador permitido (excepción R2) | Cambia el momento de instalación: de perezoso (primera solicitud) a **al arrancar**; toca `instrumentation.ts` (colisiona con #716) |
| C (endurecimiento posterior) | Exclusión en tiempo de compilación (alias de webpack que sustituye `lab-entry` por un módulo vacío cuando no se declara el build de laboratorio) | El artefacto de producción **no contiene** el código de lab | Toca `next.config`; Next.js 16 difiere de versiones conocidas: leer `node_modules/next/dist/docs/` antes; mayor riesgo de build |
| D (descartada) | Precarga con `NODE_OPTIONS=--import` desde el arnés | Sin tocar `instrumentation.ts` | La composición es TypeScript con alias `@/` que solo resuelve el empaquetador de Next: inviable |
| E (descartada) | Duplicar `runtime.ts` en lab | — | Duplica lógica (CLAUDE.md §1) |

Recomendación: **A y B** en dos etapas separadas; **C** solo si se decide (P2/P7).

## 3. Diseño detallado de A + B

### 3.1 Contratos nuevos (mínimos)
- `runtime-state.ts`: añadir `lazyInstaller: (() => Promise<boolean>) | null` al estado (singleton `globalThis`), con `setLazyInstaller(fn | null)` y sin lógica de laboratorio. Debe seguir sin importar BD, TMS ni lab.
- `runtime.ts`: reemplazar `autoInstallLabDemo()` por `state.lab ??= (state.lazyInstaller?.() ?? Promise.resolve(false)).catch(() => false)`. Sin variables de entorno, sin importaciones de lab. El 503 `DISABLED` por defecto no cambia.
- `lab-demo/lab-entry.ts` (nuevo): `export function registerLabDemo(env = process.env) { if (condición de autoinstall) setLazyInstaller(() => autoInstallLabDemo(env)); }`. Conserva exactamente las condiciones de hoy; no añade ninguna nueva.
- `instrumentation.ts`: bloque gemelo al de homologación: si `NOVALVION_ENV==='sandbox'` **y** `PRICESMART_LAB_DEMO===<bandera>` **y** `NODE_ENV!=='production'` → `await import('./lib/integrations/pricesmart/lab-demo/lab-entry')` y `registerLabDemo()`. Fuera de esas condiciones **no se importa nada de PriceSmart**.

### 3.2 Compatibilidad con homologación (CIERRE-02/02B/02C)
- Homologación y laboratorio son **modos exclusivos** (`MODO_AMBIGUO` en #715). El bloque de lab y el de homologación en `instrumentation.ts` deben ser **mutuamente excluyentes por construcción** (una identidad `homolog` con bandera de lab ya se rechaza en #715; la prueba de ese caso debe seguir en verde).
- `instrumentation.ts` ya lo modifican #716/#717 (arranque por rol `OPERACIONES`: «no arranca con un rol desconocido ni con variables del worker, del runtime habilitado, de proveedores sintéticos o del laboratorio»). **El proceso de Operaciones nunca debe registrar el instalador de lab**: la rama de lab va después de esa guarda y solo en rol M2M. **Por eso la etapa B se ejecuta tras integrar #716/#717, nunca antes.**

### 3.3 Archivos afectados (por etapa)

| Etapa | Archivos | Tipo |
|---|---|---|
| A | `lab-demo/autoinstall.ts` (1 línea de import) | cambio mínimo |
| A | prueba nueva de fronteras (ver §5) | nuevo |
| B | `runtime-state.ts`, `runtime.ts`, `lab-demo/lab-entry.ts` (nuevo), `instrumentation.ts` | cambio funcional de arranque |
| B | `readiness-diagnostic.ts` (recibe `labActive` por parámetro, o se mueve la lectura del gate a `lab-entry`) y `route.ts` de readiness | desacople H3 |
| B | pruebas: `lab-demo.test.ts`, `readiness-diagnostic.test.ts`, `runtime-assembly.test.ts` (si inspecciona `runtime.ts`), `scripts/ci/pricesmart-demo/demo-static.test.ts`, `e2e-cobertura-ci.test.ts` | actualizar |
| B | `scripts/ci/pricesmart-demo/run-linux.mjs` (`startApp`: sin cambios si el arranque por `instrumentation` basta; verificar) | revisar |
| C | `next.config.ts` (alias) | opcional |

### 3.4 Qué NO cambia
Rutas HTTP, formato de respuestas, SQL, privilegios, `provision.mjs`, `bundle.mjs`, instalador, variables de entorno, el contrato de la API M2M, ni el estado `DISABLED` por defecto.

## 4. Riesgos del desacoplamiento

| Riesgo | Prob./impacto | Mitigación |
|---|---|---|
| **Cambio de momento de instalación** (perezosa → al arrancar): si `instrumentation` no corre en un modo (p. ej. `next dev` con `NEXT_RUNTIME≠nodejs`) el lab queda sin manejador y las E2E reciben 503 | Media / alto en CI | Mantener el instalador perezoso como **respaldo de laboratorio** solo dentro de `lab-entry` hasta demostrar en CI que el arranque basta; E2E completas obligatorias; prueba «sin bandera → 503 DISABLED» |
| Hot reload / varias evaluaciones del módulo | Baja | Ya mitigado por el singleton en `globalThis` (`runtime-state.ts`); `setLazyInstaller` idempotente |
| Colisión con #716/#717 en `instrumentation.ts` | Alta si se anticipa | Etapa B solo tras integrar; antes únicamente A |
| La bandera de lab se activa por error en el proceso de Operaciones | Baja / alto | La guarda de #716 (lista cerrada de variables) + prueba negativa nueva: rol `OPERACIONES` + bandera de lab → no registra |
| Regresión de aislamiento de empresa/permiso | Muy baja | No se toca ninguna consulta ni ruta; E2E OP.4/OP.5 deben seguir verdes |
| Falsa seguridad: separar no es una barrera de despliegue | — | Se documenta; la barrera real sigue siendo bandera + entorno + cuentas SQL; C es la única que retira el código del artefacto |
| Pruebas basadas en regex de rutas se rompen | Media / bajo | Actualizarlas en el mismo cambio |

## 5. Plan de pruebas

**Local (ligero, sin instalar dependencias nuevas ni MariaDB):**
1. `boundaries.test.ts` (vitest): recorre `src/**`, resuelve importaciones estáticas y dinámicas, y comprueba R1–R7 del documento principal; la lista de excepciones es explícita (`instrumentation.ts → lab-demo/lab-entry`).
2. Prueba de ausencia de ciclo `runtime ↔ lab-demo` (etapa A).
3. Pruebas unitarias de `runtime.ts` con el instalador simulado: sin instalador → 503 `DISABLED`; con instalador `false` → 503; con instalador que lanza → 503 (nunca 500, nunca filtra el error); instalación única bajo 20 solicitudes simultáneas (`state.lab`).
4. `npx tsc --noEmit` y vitest de los archivos tocados.

**GitHub Actions (pesado, obligatorio por etapa):**
- `pricesmart-lab.yml` completo (MariaDB 11.8.9): mismo conjunto en verde que la base (80/80 en el run 46972679121 del árbol combinado, intento 2), más **F7c** estable (ver [CIERRE-03-F7C-CAUSA-RAIZ.md](CIERRE-03-F7C-CAUSA-RAIZ.md)) para no confundir un fallo intermitente con una regresión del desacople.
- Prueba negativa de arranque real (HTTP): `next start` con `NODE_ENV=production`, sin bandera → 503 `DISABLED`; con bandera de lab y `NODE_ENV=production` → 503 y `lab-entry` **no** se importa (comprobable con un contador/marca de carga de módulo en la prueba).
- `pricesmart-sandbox-host.yml` solo si se tocaron `host/`, `bundle.mjs` o `provision.mjs` (no previsto).

## 6. Criterios de aceptación (por etapa)

**Etapa A:** (1) no existe ciclo `runtime ↔ lab-demo`; (2) cero cambio de comportamiento: lab E2E idéntico a la base; (3) `tsc` limpio.
**Etapa B:** (1) `runtime.ts` y `readiness-diagnostic.ts` **no importan** nada de `lab-demo/` (estático ni dinámico), comprobado por `boundaries.test.ts`; (2) el único importador de `lab-demo/lab-entry` es `instrumentation.ts`, y solo tras la triple condición; (3) rol `OPERACIONES` + bandera de lab → no registra; (4) sin bandera o con `NODE_ENV=production` → 503 `DISABLED` y no se importa lab; (5) lab E2E completo en verde, mismo número de pruebas que la base; (6) cero cambios en SQL, privilegios, instalador, variables, `bundle.mjs`; (7) reversible con un `git revert`.
**Etapa C (si se aprueba):** el artefacto de producción compilado no contiene `lab-crypto`/`lab-kms-client`/`contract` de lab (comprobado con una búsqueda en `.next` en CI).

## 9. Inventario COMPLETO de dependencias a separar (verificado con `grep` sobre `main`)

| # | Dependencia | Dirección | Naturaleza | Acción |
|---|---|---|---|---|
| D1 | `runtime.ts` → `lab-demo/autoinstall` (valor) y `autoinstall` → `../runtime` | OP → LAB y LAB → OP (ciclo) | instalación perezosa del manejador de laboratorio en el módulo que atienden las 3 rutas M2M | E2 corta el ciclo; E6 invierte la dependencia |
| D2 | `readiness-diagnostic.ts` → `lab-demo/gate` | OP → LAB | lectura pura de entorno | E6: `labActive` por parámetro / registro |
| D3 | `homologation/synthetic-providers.ts` → `lab-demo/lab-crypto`, `lab-demo/contract` | OP (carpeta) → LAB | proveedores sintéticos dentro de `homologation/` | E5: mover a `lab-demo/` |
| D4 | `homologation/runtime.ts` → `lab-demo/{link-retry,tms-link,outbox-link-handler}` | OP → «lab» | **código operativo con nombre de lab** | E3: mover a `tms-link/` |
| D5 | 4 rutas `empresas/[slug]/tms/solicitudes-clientes/pricesmart/*` → `lab-demo/{ops-view,kpi-entry}` | OP → «lab» | **código operativo con nombre de lab** (`ops-view` a su vez usa `cancellation-resolution`) | E4: `operacion/` y `kpi/` |
| D6 | `decision-registry.ts` cita `lab-demo/contract.ts` y `lab-demo/tms-link.ts` | cadenas (no importaciones) | «seams» validados por `decision-registry.test.ts` | actualizar con E3 |
| D7 | `kpi/kpi-model.ts`, `order-contract-dictionary.ts` mencionan `lab-demo-1` | **identificador de contrato**, no ruta | dato (`schemaVersion`) | **no cambia** (es el contrato) |
| D8 | Pruebas unitarias que importan `lab-demo/*`: `contract`, `environment-contract`, `kms-adapter`, `kms-client-conformance`, `order-contract-dictionary`, `port-conformance`, `provider-cipher`, `readiness-diagnostic`, `kpi.test`, `homologation/{boot,provisioning}.test` | TEST → LAB/«lab» | importaciones y regex de rutas | actualizar en la etapa del archivo movido |
| D9 | Arnés CI: `scripts/ci/pricesmart-demo/*.e2e.ts` + `e2e-support.ts` (contract, lab-crypto, tms-link, link-retry, outbox-link-handler, cancellation-resolution), `pricesmart-api11/{api11.lab.ts,api11-static.test.ts}` (lab-key-provider, lab-kms-client, autoinstall) | CI → LAB/«lab» | importaciones relativas | actualizar en la etapa del archivo movido |
| D10 | Pruebas «ancla» por regex que fijan nombres: `provisioning.test.ts` (`labImports == ['link-retry','outbox-link-handler','tms-link']`), `boot.test.ts`, `demo-static.test.ts`, `api11-static.test.ts`, `e2e-cobertura-ci.test.ts` | TEST | fallan si cambia el nombre/ruta | actualizar en el mismo cambio |
| D11 | Documentación: `api12`–`api27` (READMEs, `openapi.homologation.json`, `postman_collection*.json`) nombran `lab-demo` | DOC | casi todo es el id de contrato `lab-demo-1`, no la carpeta | revisar solo las rutas de archivo citadas |
| D12 | Workflows: `pricesmart-lab.yml`, `pricesmart-sandbox-host.yml` filtran por `src/lib/integrations/pricesmart/**` completo | CI | un cambio en lab dispara el instalador de host (x86-64 + ARM64) | E7: filtros finos |
| D13 | `instrumentation.ts` | OP | punto de arranque; #716/#717 lo modifican | E6 tras integrar |

No existen más importadores (comprobado: `grep -rlE "lab-demo" src scripts vitest*.mts`). Los archivos de `scripts/ci/pricesmart-homologation/` (`provision.mjs`, `bundle.mjs`) **no** importan `lab-demo`.

## 10. Arquitectura definitiva (opción B del documento principal, con nombres ya usados por #715)

```
src/lib/integrations/pricesmart/
  (raíz)            contratos, puertos, servicio, seguridad M2M, persistencia, outbox, runtime.ts, runtime-state.ts     [OP]
  tms-link/         tms-link.ts, link-retry.ts, outbox-link-handler.ts                                                   [OP]  ← de lab-demo/
  operacion/        ops-view.ts, cancellation-resolution.ts   (#715 añade aquí entorno.ts y reconocimiento.ts)           [OP]  ← de lab-demo/
  kpi/              kpi-model.ts, kpi-source.ts, kpi-entry.ts                                                            [OP]  ← kpi-entry de lab-demo/
  homologation/     boot.ts, providers.ts, runtime.ts                                                                    [OP]
  lab-demo/         autoinstall.ts, composition.ts, contract.ts, gate.ts, lab-crypto.ts, lab-key-provider.ts,
                    lab-kms-client.ts, synthetic-providers.ts (← homologation/), lab-entry.ts (nuevo)                   [LAB]
```
Reglas (se imponen con `boundaries.test.ts`, E0/E1): R1 ningún OP importa `lab-demo/` (ni dinámicamente) salvo `instrumentation.ts → lab-demo/lab-entry` tras la triple condición; R3 `lab-demo/` puede importar OP, nunca al revés; R5 las rutas HTTP solo importan de `operacion/`, `kpi/` y la raíz; R7 ningún archivo OP contiene `SINTETICO-LOCAL-SIN-PRODUCCION` ni `PRICESMART_LAB_*`. Registro: `runtime-state.ts` gana `lazyInstaller` (singleton `globalThis`); `runtime.ts` solo lo invoca. La opción C (excluir `lab-demo/` del artefacto de producción) queda como endurecimiento opcional (P7).

## 11. Secuencia de implementación (cada etapa = 1 cambio pequeño y reversible con `git revert`)

| Etapa | Qué | ¿Se puede hacer YA? | Depende de |
|---|---|---|---|
| E0 | `boundaries.test.ts` en modo **solo informe** (R1–R7) | **Sí** | nada (aditivo) |
| E1 | Misma prueba **bloqueante** para violaciones nuevas; D1 y D2 en lista de deuda explícita | **Sí** | E0 |
| E2 | `autoinstall.ts` importa `installPriceSmartHandler` de `../runtime-state` (rompe el ciclo D1; 1 línea) | **Sí** | nada |
| E3 | Mover `tms-link`, `link-retry`, `outbox-link-handler` a `tms-link/` (D4, D6, D8–D10) | Tras integrar #715–#717 (tocan `homologation/runtime.ts` y `provisioning.test.ts`) | integración, **no** PriceSmart |
| E4 | Mover `ops-view`, `cancellation-resolution` a `operacion/` y `kpi-entry` a `kpi/` (D5) | Tras integrar #715 (crea `operacion/`) | integración |
| E5 | Mover `synthetic-providers.ts` a `lab-demo/` (D3) | Tras E3 | E3 |
| E6 | `lazyInstaller` + `lab-entry` + `instrumentation.ts`; `labActive` por parámetro (D1, D2, D13) | Tras integrar #716/#717 | integración; decisión P2 |
| E7 | Filtros finos de rutas en los dos workflows + job ligero `pricesmart-boundaries` (D12) | Sí (independiente), mejor tras E1 | nada |
| E8 | (Opcional, P7) exclusión de `lab-demo/` del artefacto | Decisión | P7 |

**Ninguna etapa depende de respuestas de PriceSmart.** Las decisiones D02–D15 afectan al *contenido* del contrato (campos, estados, autenticación), no a la estructura de carpetas ni a quién importa a quién. Lo que sí espera integración interna de #715–#717 son E3–E6.

### Estado de implementación (rama `pricesmart-cierre-03-diseno`; ver SHA final en el informe de la rama)
Estados según CLAUDE.md §10: IMPLEMENTADO ≠ VERIFICADO TÉCNICAMENTE ≠ PROBADO ≠ APROBADO PARA PRODUCCIÓN. Ninguna etapa está aprobada para producción.

| Etapa | Estado | Qué se implementó (archivos) |
|---|---|---|
| E0 | IMPLEMENTADO, verificado técnicamente en CI | `scripts/ci/pricesmart-boundaries/scan.mjs`: inventario automatizado (76 archivos, 184 aristas) con informe JSON como artefacto. Encontró 2 dependencias que el análisis manual no había listado: **D14** `lab-demo/ops-view.ts → composition.ts` (la vista operativa que usan las rutas importa `labDemoGate`) y **D15** `lab-demo/tms-link.ts → contract.ts`. |
| E1 | IMPLEMENTADO, verificado técnicamente | `src/lib/integrations/pricesmart/boundaries.test.ts`: bloquea violaciones NUEVAS de R1/R3/R5/R6/R7; la deuda existente (D1–D3, D14, D15 y 5 menciones de bandera R7) está enumerada con motivo y etapa; una entrada obsoleta también falla (la deuda solo baja). |
| E2 | IMPLEMENTADO, verificado técnicamente | `lab-demo/autoinstall.ts` importa `installPriceSmartHandler` de `../runtime-state` (mismo singleton en `globalThis`): el ciclo `runtime ↔ autoinstall` desaparece (la entrada R3 de la deuda se borró en el mismo cambio). |
| E7 | IMPLEMENTADO | `.github/workflows/pricesmart-boundaries.yml` (job ligero: inventario, guarda, huellas, runtime DISABLED, pruebas unitarias de PriceSmart, `tsc`); `pricesmart-sandbox-host.yml` ya no se dispara por `*.test.ts` ni `__tests__/` de PriceSmart (no entran en el artefacto que construye el instalador); `pricesmart-lab.yml` también se dispara por `scripts/ci/pricesmart-boundaries/**`. Los cambios de código de producción, incluido `lab-demo/`, siguen disparando ambos (el lab se compila en el artefacto; P7). |
| E3–E6, E8 | NO implementadas | Esperan la integración interna de #715–#717 (E3–E6) y la decisión P7 (E8). |

**Garantías de contrato implementadas (§12):**
- **Guarda de rutas y contratos:** `scripts/ci/pricesmart-boundaries/contract-guard.mjs` + `contract-manifest.json` (sha256 con saltos de línea normalizados de 71 archivos: rutas M2M y de diagnóstico, OpenAPI, Postman, SQL, `infra/pricesmart-sandbox/**`, `scripts/ci/pricesmart-homologation/**`, DDL de api06a/api11; y los métodos HTTP de las 8 rutas). `contract-guard.test.ts` falla si algo cambia; un cambio intencional regenera el manifiesto y queda visible en el diff. El manifiesto se generó sobre el contenido idéntico al de `main` (`git diff 8266dac0c` vacío en esas rutas).
- **Runtime DISABLED por HTTP:** `runtime-disabled.test.ts` invoca los manejadores REALES de las tres rutas M2M con `Request`/`Response` reales: sin bandera, con `NODE_ENV=production`, con la bandera de laboratorio **en producción** y con un valor incorrecto de la bandera → 503 `DISABLED`, cuerpo exacto `{code, correlationId}`, cabeceras `no-store`/`nosniff`, sin instalar manejador; un manejador que falla no filtra detalle.
- **E2E dorado:** `scripts/ci/pricesmart-demo/golden-responses.e2e.ts` (en `DEFAULT_FILES` de `run-linux.mjs`) envía 11 solicitudes fijas a las rutas reales y compara las respuestas normalizadas con `golden/responses.golden.json`. **Limitación:** el archivo dorado se generó con el código de ESTA rama (ejecución 47183367594), no con `main`; las únicas diferencias de código de producción respecto de `main` son el almacén de la outbox (solo difiere ante fallos) y el import de E2. Lo que protege es el desacoplamiento futuro (E3–E6) frente a este punto de partida.

Decisiones recibidas: **P2** se conserva la instalación existente (perezosa); **P7** sigue pendiente (no se excluye el laboratorio del artefacto hasta acreditar impacto); **P9** MariaDB 11.8.9 es el objetivo, no se añade errno 1959 ni se modifica #717.

## 12. Garantía de que los contratos actuales NO cambian y cómo se comprueba

Contratos que no pueden alterarse: (a) API M2M (`/api/integrations/pricesmart/v1/orders…`: rutas, métodos, códigos, cabeceras, cuerpos, `503 DISABLED` por defecto); (b) esquema de laboratorio `lab-demo-1` y el diccionario; (c) rutas de Operaciones y KPI (`empresas/[slug]/tms/solicitudes-clientes/pricesmart/*`); (d) OpenAPI/Postman de homologación; (e) esquema SQL y privilegios (`ROLE_POLICY`).

Comprobaciones (todas automatizables; se exigen en cada etapa):
1. **Movimientos puros:** `git diff --find-renames=100% -M` — cada archivo movido debe aparecer como renombre al 100 %; el único diff permitido son líneas `import`/cadenas de ruta. Un paso de CI falla si, además, cambia cualquier archivo de `src/app/api/integrations/pricesmart/**`, `sql/**`, `docs/**/openapi*.json`, `docs/**/postman*.json` o `scripts/ci/pricesmart-homologation/**` (guarda de rutas en el job `pricesmart-boundaries`).
2. **Pruebas de contrato existentes, sin modificar su contenido** (solo rutas de importación): `contract.test.ts`, `http-contract.test.ts`, `order-contract-dictionary.test.ts`, `lab-demo/homologation-openapi.test.ts`, `lab-demo/homologation-postman.test.ts`, `port-conformance.test.ts`, `kpi/kpi.test.ts`, `lab-demo/contrato-no-mapeado.test.ts`.
3. **E2E de laboratorio idénticos a la base:** mismos archivos y mismo número de pruebas en verde (`pricesmart-lab.yml`; hoy 80 + la nueva de contención). Un E2E «dorado» (E0) registrará respuestas normalizadas (estado, cabeceras estables, forma del cuerpo sin ids ni marcas de tiempo) de POST/GET/cancelación M2M y de las 4 rutas de Operaciones, y se compara antes/después de cada etapa; criterio: hash idéntico.
4. **Arranque cerrado:** prueba HTTP real (`next start`, `NODE_ENV=production`, sin bandera) → 503 `DISABLED` en las tres rutas M2M, antes y después de E2/E6; y `lab-entry` no se importa (marca de carga de módulo).
5. **Esquema y privilegios:** `alcance-esquema.test.ts` y la prueba de deriva `ROLE_POLICY` sin cambios.

## 15. Secuencia de consolidación de #715, #716, #717 y CIERRE-03 (SOLO PREPARADA; no se ejecuta hasta el dictamen de #717)
Los tres PR están **apilados** (`main` ← #715 ← #716 ← #717); el contenido de #717 ya incluye #715 y #716. Rama de integración propuesta: `pricesmart-integracion-02-03` creada desde `main` (nunca sobre las ramas de los PR; sin push a `main`).

| Paso | Acción | Conflictos esperados | Comprobación al terminar el paso |
|---|---|---|---|
| 1 | `merge --no-ff` de la cabeza de #717 (trae #715+#716+#717; si se auditan por separado, en orden #715 → #716 → #717) | Ninguno con `main` (los tres figuran MERGEABLE) | `tsc`; unitarias de PriceSmart; `pricesmart-lab.yml` y `pricesmart-sandbox-host.yml` completos sobre la rama |
| 2 | `merge --no-ff` de `pricesmart-cierre-03-diseno` | **Texto:** `scripts/ci/pricesmart-demo/run-linux.mjs` (#715/#716 y CIERRE-03 tocan `DEFAULT_FILES`, fases y escenarios `next start`); `.github/workflows/pricesmart-lab.yml` y `pricesmart-sandbox-host.yml` (listas `paths` de #716/#717 y de E7). Resolver conservando ambas listas y todos los archivos de `DEFAULT_FILES` (`operacion-homologacion` + `outbox-contention` + `golden-responses`). **Sin conflicto de texto pero SÍ de guardas:** ver pasos 3–4 | `git diff --check`; `tsc` |
| 3 | `contract-guard`: regenerar el manifiesto **solo para los archivos que #715–#717 cambian a propósito** (`infra/pricesmart-sandbox/host/**`, `scripts/ci/pricesmart-homologation/**`, `instrumentation`/rutas si aplica) y revisar el diff del manifiesto línea por línea contra la lista de archivos de los PR | Fallará a propósito (huellas de infra y aprovisionamiento) | El diff del manifiesto debe coincidir **exactamente** con los archivos de la tabla de archivos de #716/#717; cualquier otra línea es un cambio de contrato inesperado |
| 4 | `boundaries.test.ts`: #715 crea `operacion/` y modifica `ops-view.ts`, `cancellation-resolution.ts`, `homologation/{gate,runtime}.ts`; #716 modifica `runtime.ts` e `instrumentation.ts`. Se esperan **entradas de deuda nuevas o cambiadas** (R1/R1i/R7) | Fallos de guarda (violaciones nuevas) | Cada entrada nueva se analiza: si es deuda real se enumera con motivo; si es una violación que se puede evitar, se corrige en el PR de origen. No se silencia con comodines |
| 5 | **E2E dorado**: puede diferir legítimamente en los pasos de Operaciones (#715 cambia el reconocimiento transaccional H13 y la bandeja). Se ejecuta primero `pricesmart-golden-baseline.yml` apuntando a la base de la integración; **cada diferencia se explica por un cambio documentado de #715**, y solo entonces se actualiza el archivo dorado en un commit aparte con esa justificación | Posibles diferencias en pasos 20–28 | Los pasos de la API M2M (01–11) NO deben cambiar |
| 6 | Revalidar: `pricesmart-lab.yml` (incluye `next start` con y sin bandera), `pricesmart-boundaries.yml`, `pricesmart-sandbox-host.yml` (x86-64 y ARM64), `pricesmart-public-privileges.yml` contra el `bundle.mjs` integrado, y la repetición F7c (`pricesmart-f7c-repro.yml`) | — | Todos en verde **sobre el SHA final de la rama de integración**; ninguna ejecución de SHA previos cuenta |
| 7 | Solo entonces E3–E6 (mover `tms-link/`, `operacion/`, `kpi/`, `synthetic-providers`; `lab-entry`), un commit por etapa, con guarda de rutas y dorado verdes | Renombres sobre archivos que #715 modificó (Git los sigue si el contenido cambia poco) | Diff de renombres al 100 % (§12) |

Orden de decisión: dictamen de #717 → paso 1–6 → E3–E6. **Fuera de alcance:** merge a `main`, despliegue, SQL productivo, activación del runtime.

## 13. Preguntas abiertas
- **P2.** ¿Se acepta el cambio de instalación perezosa → al arrancar (opción B)? Alternativa: conservar perezoso detrás de `lab-entry`.
- **P7.** ¿Se desea la opción C (retirar el lab del artefacto de producción)? Cambia `next.config` y el proceso de build.
- **P8.** ¿`readiness-diagnostic` debe seguir informando `LAB_COMPOSITION` (hoy lo hace leyendo `labDemoGate`)? Si sí, el estado de lab debe llegar por parámetro/registro, no por importación.

## 14. Limitaciones
- Análisis estático de `main` (lectura de `runtime.ts`, `runtime-state.ts`, `readiness-diagnostic.ts`, `lab-demo/{autoinstall,gate,composition}.ts`, `instrumentation.ts`). **Nada se compiló ni ejecutó**: ningún cambio de este diseño está VERIFICADO TÉCNICAMENTE ni PROBADO.
- Los cambios de #716/#717 sobre `instrumentation.ts` se conocen por sus descripciones, no por el diff; la etapa B debe rediseñarse sobre el archivo real cuando se integren.
- No se evaluó el efecto en el tamaño/contenido del artefacto de producción (necesario para decidir C).
