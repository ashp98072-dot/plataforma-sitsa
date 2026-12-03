# PRICESMART-CIERRE-03 — Desacoplamiento del laboratorio y el runtime (DISEÑO)

Complementa [CIERRE-03-SEPARACION-OPERATIVO-LAB.md](CIERRE-03-SEPARACION-OPERATIVO-LAB.md) (inventario, estructura objetivo, etapas). **Solo diseño: no se movió ni cambió código de producto en este documento.** Runtime `DISABLED`, interruptor OFF; sin merge, despliegue ni SQL.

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

## 7. Preguntas abiertas
- **P2.** ¿Se acepta el cambio de instalación perezosa → al arrancar (opción B)? Alternativa: conservar perezoso detrás de `lab-entry`.
- **P7.** ¿Se desea la opción C (retirar el lab del artefacto de producción)? Cambia `next.config` y el proceso de build.
- **P8.** ¿`readiness-diagnostic` debe seguir informando `LAB_COMPOSITION` (hoy lo hace leyendo `labDemoGate`)? Si sí, el estado de lab debe llegar por parámetro/registro, no por importación.

## 8. Limitaciones
- Análisis estático de `main` (lectura de `runtime.ts`, `runtime-state.ts`, `readiness-diagnostic.ts`, `lab-demo/{autoinstall,gate,composition}.ts`, `instrumentation.ts`). **Nada se compiló ni ejecutó**: ningún cambio de este diseño está VERIFICADO TÉCNICAMENTE ni PROBADO.
- Los cambios de #716/#717 sobre `instrumentation.ts` se conocen por sus descripciones, no por el diff; la etapa B debe rediseñarse sobre el archivo real cuando se integren.
- No se evaluó el efecto en el tamaño/contenido del artefacto de producción (necesario para decidir C).
