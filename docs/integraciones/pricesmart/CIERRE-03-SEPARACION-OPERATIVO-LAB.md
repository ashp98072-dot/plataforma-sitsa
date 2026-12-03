# PRICESMART-CIERRE-03 — Separación del código operativo y del código de laboratorio/demo (DISEÑO DOCUMENTAL)

**Estado: DISEÑO. No hay código movido ni modificado.** Sin merge, despliegue, SQL, activación del runtime (permanece `DISABLED`, interruptor OFF) ni contratación de servicios. No toca CB2, Milenium, Canecas ni Programación.

- Base del inventario: `origin/main` = `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf` (PR #713 incluido).
- Rama de este documento: `pricesmart-cierre-03-diseno` (independiente; **no** descansa sobre #715/#716/#717).
- Alcance de lectura: PRs #715 (`906d4d536`), #716 (`8b9f45ab3`), #717 (`f1d4838e7`), todos Draft y congelados durante la auditoría independiente. **No se modificaron.**
- Nivel de evidencia de este documento: análisis estático de `main` (listados de archivos, `grep` de importaciones, lectura de `gate.ts`, `autoinstall.ts`, `runtime.ts`, `instrumentation.ts`, cabeceras de los workflows). **No se compiló, no se ejecutó ninguna prueba.** Es un diseño, no una verificación.

## 1. Relación con #715 / #716 / #717 (no contradecirlos)

Esos PR **no están en `main`**. Introducen, entre otros, `operacion/entorno.ts` (compuerta de modo), `src/lib/proceso-rol.ts` (rol `OPERACIONES`), el proceso/cuenta `ops`, el instalador con el indicador de restauración y `pruebas/operaciones.sh`. Consecuencias de diseño:

1. Este diseño **no propone mover nada de lo que esos PR tocan** hasta que se integren. Cualquier movimiento sobre `lab-demo/ops-view.ts`, `homologation/*`, `provision.mjs`, `bundle.mjs`, `infra/pricesmart-sandbox/host/**` o `instrumentation.ts` colisionaría con ellos (los PR declaran explícitamente que no tocan el instalador de #709, `bundle.mjs` ni privilegios).
2. Se respetan las decisiones allí vigentes: sandbox ≠ producción; runtime `DISABLED`; la cuenta M2M no cambia; H14 sigue en CIERRE-04; las rutas de Operaciones usan una **lista cerrada** (404 para el resto); el proceso de Operaciones nunca arranca el runtime ni workers.
3. Los archivos que esos PR añaden se clasifican aquí solo **por regla** (§3.4), no por inventario; la clasificación definitiva se hace al rebasar sobre `main` ya integrado.
4. La limitación bloqueante de #715 (privilegios de la cuenta `app`) y los hallazgos de la auditoría **no se resuelven aquí**; CIERRE-03 es independiente de ellos.

## 2. Hallazgo central

El directorio `src/lib/integrations/pricesmart/lab-demo/` mezcla dos cosas que no son lo mismo:

| Naturaleza | Archivos (en `lab-demo/`) | Evidencia |
|---|---|---|
| **Operativo con nombre engañoso** (lo usan el runtime de homologación y las rutas de Operaciones del TMS) | `tms-link.ts`, `link-retry.ts`, `outbox-link-handler.ts`, `ops-view.ts`, `cancellation-resolution.ts`, `kpi-entry.ts` | `homologation/runtime.ts` importa `link-retry`, `tms-link`, `outbox-link-handler`; 4 rutas bajo `src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/**` importan `ops-view` y `kpi-entry`; el test `provisioning.test.ts` fija exactamente `['link-retry','outbox-link-handler','tms-link']` |
| **Laboratorio/demo puro** (criptografía, verificador y KMS sintéticos, compuerta y composición de laboratorio, contrato `lab-demo-1`) | `lab-crypto.ts`, `lab-key-provider.ts`, `lab-kms-client.ts`, `composition.ts`, `contract.ts`, `gate.ts`, `autoinstall.ts` | `homologation/synthetic-providers.ts` los importa solo de forma diferida y tras `syntheticProvidersDecision`; `boot.test.ts` prohíbe que `boot.ts`/`providers.ts` los importen |

Además hay **dos fugas de dirección** (código de la raíz que importa laboratorio), que son las que más importan al objetivo:

- `runtime.ts:5,18` importa `./lab-demo/autoinstall` y ejecuta `state.lab ??= autoInstallLabDemo()` en el módulo de runtime que es común a todos los entornos. Está protegido por bandera y `NODE_ENV`, pero el **grafo de importación** de producción alcanza código de laboratorio.
- Esa fuga forma un **ciclo**: `autoinstall.ts` y `composition.ts` importan `../runtime`. Romper el ciclo es parte natural de la etapa 5.
- `readiness-diagnostic.ts:2` importa `labDemoGate` de `lab-demo/gate` (módulo puro).
- `decision-registry.ts` cita rutas de `lab-demo/` como «seams» (cadenas, no importaciones; hay que actualizarlas si se renombra, y hay pruebas que las validan).

Y una convención **ya existente** que conviene conservar: `homologation/provisioning.test.ts` y `boot.test.ts` son pruebas «anti-importación» basadas en regex. CIERRE-03 propone generalizar ese patrón, no inventar otro.

## 3. Inventario

Leyenda: **OP** operativo (se ejecuta en el sandbox de homologación o en el servicio real), **LAB** laboratorio/demo (solo pruebas sintéticas locales), **INF** infraestructura del sandbox (operativa para el sandbox, nunca para producción), **TEST** prueba, **DOC** documentación. «Mixto» = requiere decisión por archivo.

### 3.1 `src/lib/integrations/pricesmart/` (raíz, ≈ 85 archivos con pruebas)

| Grupo | Archivos | Clase | Nota |
|---|---|---|---|
| Contrato, puertos, servicio | `contracts.ts`, `ports.ts`, `service.ts`, `transport.ts`, `http-transport.ts`, `order-contract-dictionary.ts`, `tms-contract-proposal.ts`, `tms-solicitud-draft.ts`, `tms-adaptation*.ts`, `delivery-evidence.ts`, `decision-registry.ts` | OP | Núcleo de la integración. `decision-registry.ts` solo menciona rutas de lab en cadenas |
| Seguridad M2M, cifrado, KMS | `m2m-security.ts`, `security-*.ts`, `provider-cipher.ts`, `kms-adapter.ts`, `kms-config.ts`, `kms-provider-selection.ts`, `kms-client-conformance.ts`, `registry-identity-authority.ts` | OP | Adaptadores reales/puertos. No confundir con `lab-kms-client.ts` (LAB) |
| Persistencia MariaDB | `mariadb-*.ts`, `outbox*.ts`, `adaptation-mariadb.ts`, `attestation-mariadb.ts`, `source-order-mariadb.ts`, `preflight-mariadb.ts`, `database-identity.ts`, `account-plans.ts`, `grants-audit.ts` | OP | |
| Entorno, compuertas, preflight | `environment.ts`, `installation-gate.ts`, `production-preflight.ts`, `composition-config.ts`, `composition-preflight.ts`, `runtime-config.ts`, `runtime-state.ts`, `runtime-assembly.ts`, `homologation-sandbox.ts`, `guarded-evidence-verifier.ts`, `conformance-attestation.ts`, `readiness-diagnostic.ts` | OP (mixto en 2) | `readiness-diagnostic.ts` importa `labDemoGate`; `runtime.ts` importa `autoinstall` → ver §4 |
| `runtime.ts` | | OP **con fuga a LAB** | Línea 5 y 18 |
| Pruebas de conformidad | `port-conformance.ts`, `*.test.ts`, `__tests__/*-model*.ts` | TEST | Modelos en memoria (`__tests__/`) usados por varias pruebas; no son LAB en sentido de runtime |
| `homologation/` | `boot.ts`, `providers.ts`, `runtime.ts` | OP (modo homologación) | Prohibido importar LAB salvo `link-retry`/`outbox-link-handler`/`tms-link` |
| | `synthetic-providers.ts` | **LAB** (misma carpeta) | Importa `lab-crypto` y `contract`; solo carga diferida. Debe salir de `homologation/` |
| | `*.test.ts` (alcance-esquema, e2e-cobertura-ci, exposure-verification, instalador-host, consumer, provisioning, boot) | TEST | Candidatas a base de las pruebas de frontera |
| `kpi/` | `kpi-model.ts`, `kpi-source.ts` | OP | Capa independiente; `kpi-model.ts` cita rutas lab solo como texto |
| `lab-demo/` | ver §2 | Mixto | 13 archivos fuente (1 649 líneas) + 10 pruebas |

### 3.2 Rutas HTTP y otros consumidores

| Ruta/archivo | Clase | Nota |
|---|---|---|
| `src/app/api/integrations/pricesmart/v1/orders/**` (POST, GET, cancellation-requests) | OP | Superficie M2M |
| `src/app/api/admin/pricesmart/readiness/route.ts` | OP | Diagnóstico administrativo |
| `src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/{route,reconocer,cancelacion,kpi}` | OP | Importan `lab-demo/ops-view` y `lab-demo/kpi-entry` (nombre engañoso) |
| `src/lib/tms/pricesmart-bandeja-ui.ts` | OP | UI de Operaciones; no importa laboratorio (a confirmar en la etapa 0) |
| `src/lib/tms/cliente-portal-*` | Fuera de alcance | Portal del Cliente; no se mueve en CIERRE-03 |
| `src/instrumentation.ts` | OP | Arranca solo con `NOVALVION_ENV=sandbox` y modo ≠ `DISABLED`; importa `homologation/boot` de forma diferida. **No debe tocarse** hasta integrar #716 (cambia el arranque por rol) |

### 3.3 Scripts, infraestructura y workflows

| Ruta | Clase | Nota |
|---|---|---|
| `scripts/ci/pricesmart-demo/` (20: `*.e2e.ts`, `demo.mjs`, `run-linux.mjs`, configs vitest) | **LAB (arnés CI)** | Incluye E2E de homologación (`homologation*.e2e.ts`, `sandbox-readiness`): son pruebas sobre el sandbox, aunque el directorio se llame `demo` |
| `scripts/ci/pricesmart-api06a/` (19: `lab-cipher`, `lab-setup`, `mariadb-real.lab.ts`, `netguard`, `safety`, `ddl`) | LAB (arnés CI) | Laboratorio MariaDB real y guardas de seguridad |
| `scripts/ci/pricesmart-api11/` (6) | LAB (arnés CI) | |
| `scripts/ci/pricesmart-homologation/{provision,bundle}.mjs` | **OP-INF** | Aprovisionamiento y paquete del sandbox; la carpeta de CI contiene código que se despliega (distinto de las otras tres). #716/#717 los modifican → **congelados** |
| `scripts/infra/pricesmart-{build,plan}.mjs`, `pricesmart-s03.test.mjs` | INF | |
| `infra/pricesmart-sandbox/**` (≈ 13 + `host/`, `s04/`, `s05/`, `s06a/`, `systemd/`) | INF (sandbox) | Plantillas, nftables, unidades, `host/instalar.sh` (instalador, #709/#717). Nunca producción |
| `vitest.pricesmart-api01.config.mts` | TEST | |
| `.github/workflows/pricesmart-lab.yml` | CI LAB | `on: pull_request (paths) + workflow_dispatch`; Ubuntu 24.04, 60 min |
| `.github/workflows/pricesmart-sandbox-host.yml` | CI INF | `pull_request`, `push: main` (paths), `workflow_dispatch`; matriz x86-64 + ARM64, 90/30 min |

Observación: ambos workflows se disparan con `src/lib/integrations/pricesmart/**` completo; hoy un cambio documental o de lab en `lab-demo/` lanza también el instalador de host (costoso). La separación debe permitir filtros de rutas más finos (§6, etapa 6).

### 3.4 Regla de clasificación para lo que aún no está en `main`
Archivo nuevo de #715–#717 → **OP** si lo importa el servicio real, las rutas o el instalador; **LAB** si solo lo importan pruebas o `scripts/ci/**` y contiene datos/claves sintéticas; si ambos, se parte. `operacion/entorno.ts`, `proceso-rol.ts`, cuenta `ops` y `pruebas/operaciones.sh` se esperan **OP/INF**.

### 3.5 Documentación
`docs/integraciones/pricesmart/**` (≈ 300 archivos, incl. `sandbox-instalador/evidencias/` con 76 archivos de evidencia) es **DOC**: no se mueve en CIERRE-03 salvo un índice nuevo. Los enlaces del PR #715 apuntan a rutas de esta carpeta (p. ej. el diagnóstico de privilegios), así que **no se renombran carpetas de documentación**.

## 4. Estructura objetivo y límites de importación

### 4.1 Estructura propuesta (decisión pendiente, ver §9-P1)

```
src/lib/integrations/pricesmart/
  (raíz: contratos, puertos, servicio, seguridad, persistencia — OP, sin cambios)
  operacion/            ← NUEVO destino de ops-view, cancellation-resolution, kpi-entry
  tms-link/             ← NUEVO destino de tms-link, link-retry, outbox-link-handler
  homologation/         ← boot, providers, runtime (OP); sin synthetic-providers
  kpi/                  ← sin cambios
  lab/                  ← renombre de lab-demo/ SOLO con lo LAB:
                          lab-crypto, lab-key-provider, lab-kms-client,
                          composition, contract, gate, autoinstall,
                          synthetic-providers (traído de homologation/)
scripts/ci/pricesmart-lab/   ← (opcional, etapa tardía) agrupa demo, api06a, api11
scripts/ci/pricesmart-homologation/  ← permanece (es OP-INF)
```

Alternativa de menor riesgo (P1-B): **no renombrar `lab-demo/`**, sino únicamente mover a otro sitio los 6 archivos operativos y dejar `lab-demo/` con lo LAB. Es la que se recomienda como primera ejecución, porque el renombrado de `lab-demo` → `lab` cambia rutas citadas por `decision-registry.ts`, pruebas y 3 documentos, sin beneficio funcional.

### 4.2 Reglas de importación (a imponer con pruebas, §7)

| # | Regla | Estado hoy |
|---|---|---|
| R1 | Ningún módulo OP (raíz, `operacion/`, `tms-link/`, `kpi/`, rutas `src/app/**`, `instrumentation.ts`) importa `lab/` (ni `lab-demo/` LAB), **ni siquiera de forma dinámica**, salvo la excepción R2 | **Viola**: `runtime.ts` → `autoinstall`; `readiness-diagnostic.ts` → `gate` |
| R2 | Única excepción permitida: un punto de entrada de laboratorio (`lab/entry`) invocado solo desde `scripts/ci/**` o desde un archivo de arranque que solo existe en el arnés | Por definir |
| R3 | `lab/` puede importar OP; nunca al revés | **Viola en sentido inverso/circular**: `runtime.ts` → `lab-demo/autoinstall` → `../runtime` (también `composition.ts` → `../runtime`): ciclo de importación entre la raíz y el laboratorio |
| R4 | `homologation/` no importa `lab/` **excepto** vía el cargador diferido de proveedores sintéticos, y este cargador vive en `lab/` o se inyecta | `synthetic-providers.ts` está dentro de `homologation/`: a mover |
| R5 | Rutas HTTP importan solo de `operacion/` y de la raíz | Violan por el nombre (`lab-demo/ops-view`) |
| R6 | `scripts/ci/**` puede importar todo; `src/**` no importa `scripts/**` | A comprobar |
| R7 | Ningún archivo OP contiene la cadena de bandera de laboratorio (`SINTETICO-LOCAL-SIN-PRODUCCION`, `PRICESMART_LAB_*`) | `autoinstall.ts` y `gate.ts` la tienen (LAB, correcto); `runtime.ts` la alcanza vía import |

Cómo resolver R1 sin cambiar comportamiento: invertir la dependencia. `runtime.ts` expone `installPriceSmartHandler` (ya existe); el arnés de laboratorio (no la raíz) llama a `autoInstallLabDemo()`. Para que las rutas sigan funcionando en el laboratorio actual (que depende de la instalación perezosa), se necesita un punto de enganche **del lado del arnés** (p. ej. `instrumentation` solo en `NOVALVION_ENV=sandbox` con bandera, o un `setup` de las E2E). **Esto es un cambio de comportamiento de arranque y requiere decisión explícita (§9-P2); no se asume.**

## 5. Plan de migración por etapas pequeñas y reversibles

Cada etapa = un PR pequeño, de **solo movimientos + actualización de importaciones + pruebas**, sin cambio de lógica; reversible con `git revert` (un commit por etapa). Todas dependen de que #715–#717 estén integrados o descartados (precondición, §1), salvo la etapa 0.

| Etapa | Contenido | Archivos aprox. | Reversión | Validación |
|---|---|---|---|---|
| 0 | **Inventario ejecutable**: prueba `boundaries` que **solo reporta** (no falla) violaciones R1–R7 y confirma este inventario con el grafo real. Sin movimiento | 1 prueba nueva | borrar la prueba | `tsc`, vitest local de esa prueba |
| 1 | **Congelar la frontera actual** como lista permitida: la prueba pasa a fallar para violaciones **nuevas**; las dos conocidas (`runtime.ts`, `readiness-diagnostic.ts`) quedan en una lista explícita de deuda | 1 prueba | revertir | CI PriceSmart |
| 2 | **Mover los 6 archivos OP fuera de `lab-demo/`** a `tms-link/` y `operacion/`; actualizar importaciones (4 rutas, `homologation/runtime.ts`, pruebas, `decision-registry.ts` cadenas) y los tests anti-importación (`provisioning.test.ts` regex) | 6 + 4 rutas + ~10 pruebas | revert del commit | `tsc`, vitest, **lab E2E en CI** (obligatorio) |
| 3 | Mover `synthetic-providers.ts` a `lab-demo/` y ajustar el cargador diferido de `providers.ts` | 2 | revert | pruebas de `homologation/boot`; E2E de homologación |
| 4 | Aislar `gate.ts`: el diagnóstico recibe `labActive` por inyección (parámetro) o por un módulo OP mínimo; elimina R1 en `readiness-diagnostic.ts` | 2–3 | revert | `readiness-diagnostic.test.ts`, ruta `readiness` |
| 5 | Resolver `runtime.ts` → `autoinstall` (R1) según la decisión P2. **Es la única etapa con riesgo funcional** | 2–4 | revert; sin ese commit el comportamiento previo se restablece | todo el lab E2E + `next start` con runtime `DISABLED` comprobando 503 |
| 6 | Workflows: separar filtros de rutas para que cambios solo en `lab-demo/`/`scripts/ci/pricesmart-demo` no disparen el instalador de host, y viceversa; añadir un job ligero de fronteras (§7) | 2 workflows | revert | ejecución `workflow_dispatch` en la rama |
| 7 | (Opcional) agrupar `scripts/ci/pricesmart-{demo,api06a,api11}` bajo `scripts/ci/pricesmart-lab/` | ~45 archivos | revert | lab y host en CI |
| 8 | Eliminación de lo LAB obsoleto, **solo si P3 lo autoriza** | — | — | — |

Reglas de ejecución de cada etapa: rama nueva desde `main` actualizado; no tocar ramas de #715–#717; sin cambios en SQL, privilegios, `bundle.mjs`, instalador, variables ni servicios externos; no avanzar a la siguiente etapa sin autorización (CLAUDE.md §3).

## 6. Riesgos

| Riesgo | Mitigación |
|---|---|
| Conflictos con #715/#716/#717 (tocan `homologation/*`, `provision.mjs`, `instrumentation.ts`, `host/**`) | No ejecutar etapas 2+ hasta su integración; etapa 0–1 son aditivas |
| Un rename rompe pruebas basadas en regex de rutas (`provisioning.test.ts`, `boot.test.ts`, `e2e-cobertura-ci.test.ts`, `decision-registry`) | Actualizarlas en el mismo commit; una prueba por frontera, no por nombre de carpeta |
| Cambiar `runtime.ts` altera el arranque del laboratorio y podría, por error, instalar un manejador donde no debe, o dejar el laboratorio sin manejador | Etapa 5 aislada, con E2E obligatorio y prueba negativa «sin bandera → 503 DISABLED» |
| Mover código con `@/` y rutas relativas de Next.js 16: el repo avisa que esta versión de Next difiere de lo conocido | Revisar `node_modules/next/dist/docs/` solo si se tocan rutas/`instrumentation`; etapa 2 no cambia esas convenciones |
| Falsa sensación de seguridad: separar carpetas no es una frontera de despliegue | La frontera real sigue siendo bandera + `NOVALVION_ENV` + cuentas SQL; este diseño reduce superficie de importación, no sustituye controles |
| Disparo de CI pesado (host x86-64+ARM64, 90 min) por cambios de rutas | Etapa 6; correr lab/host solo por `workflow_dispatch` en etapas intermedias |
| Aislamiento por empresa/permiso en las rutas de Operaciones al cambiar el import | Mover sin tocar lógica; las pruebas OP.4/OP.5 deben seguir verdes |
| Afirmar «probado» sin base | Este documento declara solo análisis estático |

## 7. Pruebas necesarias (priorizando GitHub Actions)

**Local, ligeras (sin dependencias nuevas, sin compilación completa):**
1. `boundaries.test.ts` (nuevo, vitest): recorre `src/**` con regex/resolución simple y comprueba R1–R7; lista de excepciones explícita y con motivo. Sigue el patrón ya usado en `homologation/provisioning.test.ts`.
2. Ajuste de las pruebas anti-importación existentes (rutas nuevas).
3. `npx tsc --noEmit` y `vitest` de los archivos modificados (CLAUDE.md §8). Distinguir en el informe: compila ≠ probado.

**GitHub Actions (pesadas, obligatorias antes de cerrar cada etapa que mueve código):**
- `pricesmart-lab.yml` (MariaDB 11.8.9 real, E2E `DEMO.*`, `API13.*`, `OP.*`, `CR.*`, `CP.*`, `K.*`) en la rama de la etapa, vía `workflow_dispatch`; el criterio es que el conjunto sea idéntico en verde al de `main`/base, **incluido** `e2e-cobertura-ci.test.ts` (todo `*.e2e.ts` en el runner).
- `pricesmart-sandbox-host.yml` solo en etapas 6–7 o si se tocó algo de `host/`/`bundle`/`provision` (no previsto en 2–5).
- Nuevo job ligero `pricesmart-boundaries` (etapa 6): solo `npm ci` + la prueba de fronteras + `tsc`; sin MariaDB. Pensado para correr en cada PR que toque `src/lib/integrations/pricesmart/**`.
- Almacenamiento: nada de instalar o compilar localmente para estas pruebas pesadas; C: libre ≈ 37 GB, laboratorios históricos permanecen archivados en D: (no se tocan).

## 8. Criterios de aceptación

CIERRE-03 (implementación, no este documento) se acepta cuando, y solo cuando:
1. Ningún archivo bajo `src/**` fuera de `lab-demo/`/`lab/` y de `scripts/ci/**` importa módulos LAB (estática o dinámicamente), verificado por `boundaries.test.ts` sin lista de deuda (o con la deuda justificada por una decisión registrada).
2. Ninguna ruta HTTP ni el servicio real contiene la bandera o variables `PRICESMART_LAB_*` (R7).
3. El conjunto de pruebas del lab E2E y las unitarias PriceSmart da el **mismo resultado** que la base, con evidencia (SHA y run de Actions) por etapa.
4. Con el runtime `DISABLED` y el interruptor OFF, las rutas M2M responden 503/`DISABLED` exactamente como antes.
5. Sin cambios de SQL, privilegios, instalador, `bundle.mjs`, variables de entorno ni servicios externos; sin cambios en CB2/Milenium/Canecas/Programación.
6. Documentos que citan rutas movidas actualizados, con el estado diferenciado (IMPLEMENTADO / VERIFICADO TÉCNICAMENTE / PROBADO / APROBADO PARA PRODUCCIÓN; ninguna etapa autoriza producción).
7. Cada etapa es reversible con un único `git revert`.

## 9. Preguntas abiertas (decisión del usuario/negocio; no se asumieron)

- **P1.** ¿Estructura A (`operacion/` + `tms-link/` + `lab/` con renombre) o B (mover solo los 6 archivos OP y conservar `lab-demo/`)? Recomendación: B primero.
- **P2.** ¿Cómo debe instalarse el manejador de laboratorio sin que `runtime.ts` lo importe? ¿Cambia el arranque del laboratorio (enganche del arnés/`instrumentation`)? Es un cambio de comportamiento de arranque; decidir antes de la etapa 5.
- **P3.** ¿Se conserva a largo plazo el contrato `lab-demo-1` y el cifrado/KMS sintéticos (necesarios para los E2E), o se retiran cuando exista un proveedor de homologación real? Hoy nada autoriza eliminarlos.
- **P4.** ¿Se acepta mover `scripts/ci/pricesmart-demo|api06a|api11` (etapa 7, ≈ 45 archivos) o basta con documentar su clasificación? El beneficio es de claridad, el coste es ruido en el historial y en `paths:` de los workflows.
- **P5.** ¿Qué hacer con los hallazgos de #715–#717 que afectan a esta frontera (cuenta `ops` y `app`, H14/CIERRE-04)? Se supone que se resuelven allí; confirmar que no entran en CIERRE-03.
- **P6.** ¿Las etapas 2+ se rebasan sobre `main` con #715–#717 integrados o se hace una rama integrada previa (como `claude/pricesmart-integracion-cierre-02`)?

## 10. Documentos hermanos y correcciones (segunda entrega)
- **Desacoplamiento laboratorio ↔ runtime** (opciones, dependencias, archivos afectados, riesgos, pruebas y criterios por etapa): [CIERRE-03-DESACOPLAMIENTO-LAB-RUNTIME.md](CIERRE-03-DESACOPLAMIENTO-LAB-RUNTIME.md). **Precisión sobre §2/R3:** el ciclo real es `runtime.ts → lab-demo/autoinstall → ../runtime` (valor `installPriceSmartHandler`); `composition.ts → ../runtime` es solo `import type` (se borra al compilar). El cierre mínimo del ciclo es importar `installPriceSmartHandler` de `../runtime-state` (que ya es un módulo puro).
- **Causa raíz del fallo intermitente `F7c`**: [CIERRE-03-F7C-CAUSA-RAIZ.md](CIERRE-03-F7C-CAUSA-RAIZ.md).
- **Prueba real de privilegios heredados de PUBLIC** (incluye un hallazgo sobre #717 en servidores < 10.11): [CIERRE-03-PRUEBA-PUBLIC.md](CIERRE-03-PRUEBA-PUBLIC.md).
- Preguntas abiertas añadidas: P7 (retirar el código de lab del artefacto de producción), P8 (cómo informa `readiness` del laboratorio), P9 (corregir la lista de errno en #717 o exigir MariaDB ≥ 10.11), P10 (incorporar la E2E de contención y revisar el cambio de `outbox-mariadb.ts`).

## 11. Limitaciones de este documento
- Basado únicamente en `main` (`8266dac0c`); #715–#717 no se inspeccionaron a nivel de archivo, solo por sus descripciones. La clasificación de lo que añaden es por regla (§3.4).
- El grafo de importaciones se obtuvo con `grep` (no con un analizador de TypeScript): puede omitir importaciones dinámicas con rutas construidas, alias distintos de `@/` o reexportaciones. La etapa 0 existe para verificarlo con una herramienta.
- Los conteos de archivos y de líneas son del árbol `main`, no de las ramas apiladas.
- No se ejecutó ninguna prueba ni compilación; nada aquí está VERIFICADO TÉCNICAMENTE ni PROBADO.
