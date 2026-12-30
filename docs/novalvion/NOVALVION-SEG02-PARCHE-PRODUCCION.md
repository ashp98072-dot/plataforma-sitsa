# NOVALVION SEG-02 — Parche independiente de seguridad para producción

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE. NO desplegado, NO fusionado a `main`.** A+B1 sigue NO APROBADO.

## 1. Entregables (SHAs)
| Elemento | Rama | SHA |
|---|---|---|
| **Parche de producción** (base `8266dac0`, PR #713, desplegado 03/12/2026) | `claude/novalvion-seg02-parche-produccion` | `97e73c1fd30bf880fec80b99a6f72097854eaa1e` |
| Rama auxiliar de CI (NO desplegable; añade solo el workflow de regresión) | `claude/novalvion-seg02-ci` | `cba8514e` |
| **SEG-01 actualizado** (B10 + flatted/js-yaml) | `claude/novalvion-seg01-dependencias` | `9c6e0e6ec480e214e4aae1cbdfe03da20caa76b3` (+ commits solo de documentación) |

El parche modifica **exclusivamente** `package.json` y `package-lock.json` (verificado en CI con `git diff --name-status 8266dac0`). Sin migraciones, sin cambios de código, sin funcionalidades de Milenium/B10. No parte de B10.

## 2. Cambios del parche (package.json)
- `next` 16.4.6 → **16.5.3**, `eslint-config-next` → 16.5.3, `sharp` 0.35.5 → 0.35.6, `mysql2` ^3.23.2 → **^3.27.0** (resuelve 3.27.0), `zod` ^4.4.3 → ^4.6.7.
- `overrides`: `vite` 8.2.6 (reemplaza `vitest.vite` 8.2.4), `ws` ^8.23.4, `cross-spawn` ^7.1.2, `flatted` ^3.6.1, `js-yaml` ^4.3.3, `exceljs.unzipper` ^0.12.5 (+ `uuid` ^11.1.1 ya existente), `sharp.semver` ^7.8.6, `typescript-eslint`/`@typescript-eslint/parser` ^8.79.0 (arrastran minimatch 11.x). `semver` 6.3.2/7.8.6 vía `npm update semver` (sin `--force`).
- Lockfile: 119 paquetes cambian de versión (lista completa reproducible con el diff); desaparecen dependencias antiguas de `unzipper` (bluebird, fstream, etc.).

## 3. Matriz de los 38 avisos de Hostinger (escaneo 29-dic-2026, lectura vía conector)
Origen: `hosting_nodejs_list-vulnerabilities` (solo lectura; 3 críticos, 21 altos, 11 moderados, 3 sin clasificar; 19 directos). «Corregida en» es la versión que indica Hostinger; «Parche» es la resuelta en el lockfile del parche; «Alcance» se tomó del lockfile de `main` (producción = dependencia de runtime; desarrollo = herramientas/pruebas).

| # | GHSA / CVE | Sev. | Paquete | Directa | Desplegada | Corregida en | Alcance | Parche (SEG-02) | Aplicabilidad real | Estado |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | GHSA-ghv9-86vm-4v8m / CVE-2026-137199 | critical | cross-spawn | no | 7.0.6 | 7.1.0 | desarrollo | 7.1.2 | Transitivo de herramientas (eslint/vitest); riesgo específico de Windows. Se corrige igualmente. | CORREGIDO |
| 2 | GHSA-jxvc-9hcf-fw42 | critical | mysql2 | sí | 3.23.2 | 3.26.0 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 3 | GHSA-p4f5-76q4-ffq7 / CVE-2026-140097 | critical | vite | no | 8.2.4 | 8.2.5 | desarrollo | 8.2.6 | Solo desarrollo/pruebas (vitest); el servidor de desarrollo no corre en producción. Se corrige igualmente. | CORREGIDO |
| 4 | GHSA-w3gc-668g-rf8f / CVE-2026-137197 | high | cross-spawn | no | 7.0.6 | 7.1.1 | desarrollo | 7.1.2 | Transitivo de herramientas (eslint/vitest); riesgo específico de Windows. Se corrige igualmente. | CORREGIDO |
| 5 | GHSA-m6qr-m48x-3xhh / CVE-2026-137198 | high | cross-spawn | no | 7.0.6 | 7.1.0 | desarrollo | 7.1.2 | Transitivo de herramientas (eslint/vitest); riesgo específico de Windows. Se corrige igualmente. | CORREGIDO |
| 6 | GHSA-362p-2g6x-jgj9 | high | flatted | no | 3.4.4 | 3.5.0 | desarrollo | 3.6.1 | Transitivo de eslint (file-entry-cache); no se carga en producción. El aviso Go Parse() no aplica a npm. | CORREGIDO |
| 7 | GHSA-2pmx-fqfh-7m9p | high | flatted | no | 3.4.4 | 3.5.0 | desarrollo | 3.6.1 | Transitivo de eslint (file-entry-cache); no se carga en producción. El aviso Go Parse() no aplica a npm. | CORREGIDO |
| 8 | GHSA-2xrw-5p2q-h55j | high | js-yaml | no | 4.3.2 | 4.3.3 | desarrollo | 4.3.3 | Transitivo de eslint; no se carga en producción. | CORREGIDO |
| 9 | GHSA-f763-mv98-7rv9 / CVE-2026-139877 | high | mysql2 | sí | 3.23.2 | 3.25.0 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 10 | GHSA-v93x-5vhm-8mm2 | high | mysql2 | sí | 3.23.2 | 3.26.2 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 11 | GHSA-g674-6p6p-289q | high | mysql2 | sí | 3.23.2 | 3.26.2 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 12 | GHSA-mxg9-wm8p-75g7 | high | mysql2 | sí | 3.23.2 | 3.26.0 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 13 | GHSA-7v27-pfr2-q832 / CVE-2026-154799 | high | next | sí | 16.4.6 | 16.5.2 | producción | 16.5.3 | Aplica: App Router autohospedado en Hostinger (imagen/HEAD/Server Actions); el aviso de middleware no se usa como frontera de autorización (permisos se validan en servidor). | CORREGIDO |
| 14 | GHSA-8887-pcm3-cj28 / CVE-2026-154800 | high | next | sí | 16.4.6 | 16.5.2 | producción | 16.5.3 | Aplica: App Router autohospedado en Hostinger (imagen/HEAD/Server Actions); el aviso de middleware no se usa como frontera de autorización (permisos se validan en servidor). | CORREGIDO |
| 15 | GHSA-88fg-wmqf-r2vf / CVE-2026-154801 | high | next | sí | 16.4.6 | 16.5.2 | producción | 16.5.3 | Aplica: App Router autohospedado en Hostinger (imagen/HEAD/Server Actions); el aviso de middleware no se usa como frontera de autorización (permisos se validan en servidor). | CORREGIDO |
| 16 | GHSA-rq6j-fh97-5944 / CVE-2026-154808 | high | next | sí | 16.4.6 | 16.5.2 | producción | 16.5.3 | Aplica: App Router autohospedado en Hostinger (imagen/HEAD/Server Actions); el aviso de middleware no se usa como frontera de autorización (permisos se validan en servidor). | CORREGIDO |
| 17 | GHSA-4f2j-f7g9-g3gf / CVE-2026-154798 | high | next | sí | 16.4.6 | 16.5.2 | producción | 16.5.3 | Aplica: App Router autohospedado en Hostinger (imagen/HEAD/Server Actions); el aviso de middleware no se usa como frontera de autorización (permisos se validan en servidor). | CORREGIDO |
| 18 | GHSA-2756-j7rr-9464 / CVE-2026-59972 | high | unzipper | no | 0.10.14 | 0.12.5 | producción | 0.12.5 | Aplica solo a lectura de ZIP vía exceljs (carga de archivos .xlsx); Zip Slip afecta a extracción a disco. | CORREGIDO |
| 19 | GHSA-8862-65x6-997w | high | ws | no | 8.22.0 | 8.23.4 | desarrollo | 8.23.4 | Transitivo de herramientas de prueba (happy-dom/vitest); no se ejecuta en el servidor de producción. Se corrige igualmente. | CORREGIDO |
| 20 | GHSA-25qv-j4h4-x525 | high | ws | no | 8.22.0 | 8.23.4 | desarrollo | 8.23.4 | Transitivo de herramientas de prueba (happy-dom/vitest); no se ejecuta en el servidor de producción. Se corrige igualmente. | CORREGIDO |
| 21 | GHSA-w7p6-25gg-jppr | high | ws | no | 8.22.0 | 8.23.2 | desarrollo | 8.23.4 | Transitivo de herramientas de prueba (happy-dom/vitest); no se ejecuta en el servidor de producción. Se corrige igualmente. | CORREGIDO |
| 22 | GHSA-rx28-c24h-x234 | high | ws | no | 8.22.0 | 8.23.2 | desarrollo | 8.23.4 | Transitivo de herramientas de prueba (happy-dom/vitest); no se ejecuta en el servidor de producción. Se corrige igualmente. | CORREGIDO |
| 23 | GHSA-37g9-w4hg-h9qr / CVE-2026-140009 | high | ws | no | 8.22.0 | 8.23.0 | desarrollo | 8.23.4 | Transitivo de herramientas de prueba (happy-dom/vitest); no se ejecuta en el servidor de producción. Se corrige igualmente. | CORREGIDO |
| 24 | GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404 | high | zod | sí | 4.4.3 | 4.6.6 | producción | 4.6.7 | Aplica: validación de entradas en runtime (memoria con colecciones grandes). | CORREGIDO |
| 25 | GHSA-c859-jr93-m5j4 / CVE-2026-140006 | moderate | minimatch | no | 10.2.6 | 11.0.8 | desarrollo | 11.0.31, 3.1.5, 5.1.9 | Transitivo de eslint/typescript-eslint; solo desarrollo. | CORREGIDO |
| 26 | GHSA-g3hv-75wg-m249 / CVE-2026-118764 | moderate | minimatch | no | 10.2.6 | 11.0.1 | desarrollo | 11.0.31, 3.1.5, 5.1.9 | Transitivo de eslint/typescript-eslint; solo desarrollo. | CORREGIDO |
| 27 | GHSA-c6cg-h79r-5wjp | moderate | mysql2 | sí | 3.23.2 | 3.26.5 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 28 | GHSA-c9h3-m48x-p3gh | moderate | mysql2 | sí | 3.23.2 | 3.26.3 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 29 | GHSA-mccj-fxgw-vqw2 | moderate | mysql2 | sí | 3.23.2 | 3.26.0 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 30 | GHSA-cc6q-ch5m-cffx | moderate | mysql2 | sí | 3.23.2 | 3.26.0 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |
| 31 | GHSA-ccxq-p9j9-rxm5 / CVE-2026-154807 | moderate | next | sí | 16.4.6 | 16.5.2 | producción | 16.5.3 | Aplica: App Router autohospedado en Hostinger (imagen/HEAD/Server Actions); el aviso de middleware no se usa como frontera de autorización (permisos se validan en servidor). | CORREGIDO |
| 32 | GHSA-v3w4-h9c5-whmh / CVE-2026-154809 | moderate | next | sí | 16.4.6 | 16.5.2 | producción | 16.5.3 | Aplica: App Router autohospedado en Hostinger (imagen/HEAD/Server Actions); el aviso de middleware no se usa como frontera de autorización (permisos se validan en servidor). | CORREGIDO |
| 33 | GHSA-v7pf-f7p7-pj9g / CVE-2026-154810 | moderate | next | sí | 16.4.6 | 16.5.2 | producción | 16.5.3 | Aplica: App Router autohospedado en Hostinger (imagen/HEAD/Server Actions); el aviso de middleware no se usa como frontera de autorización (permisos se validan en servidor). | CORREGIDO |
| 34 | GHSA-rfgr-cjwv-66j6 / CVE-2026-137201 | moderate | semver | no | 6.3.1 | 6.3.2 | desarrollo | 7.8.6, 6.3.2 | Transitivo (sharp / eslint); ReDoS en parseo de rangos con entrada controlada: no aplica a entradas de usuario. | CORREGIDO |
| 35 | GHSA-rfgr-cjwv-66j6 / CVE-2026-137201 | moderate | semver | no | 7.8.5 | 7.8.6 | desarrollo | 7.8.6, 6.3.2 | Transitivo (sharp / eslint); ReDoS en parseo de rangos con entrada controlada: no aplica a entradas de usuario. | CORREGIDO |
| 36 | GHSA-w3xw-5r53-33f3 | unknown | flatted | no | 3.4.4 | 3.6.1 | desarrollo | 3.6.1 | Transitivo de eslint (file-entry-cache); no se carga en producción. El aviso Go Parse() no aplica a npm. | CORREGIDO |
| 37 | GHSA-rpvg-j7px-h4mj | unknown | flatted | no | 3.4.4 | 3.5.0 | desarrollo | 3.6.1 | Transitivo de eslint (file-entry-cache); no se carga en producción. El aviso Go Parse() no aplica a npm. | CORREGIDO |
| 38 | GHSA-c9xp-j7v3-465c | unknown | mysql2 | sí | 3.23.2 | 3.26.4 | producción | 3.27.0 | Aplica: driver único de BD en runtime. La app usa consultas parametrizadas; se corrige igualmente (SQLi por charset/modo SQL, MITM de autenticación, parsers). | CORREGIDO |

**Resultado: 38/38 con versión instalada ≥ versión corregida de su línea.** semver 6.3.2 y 7.8.6 son las correcciones de sus respectivas líneas mayores; minimatch 3.1.5 y 5.1.9 quedan fuera del rango afectado (7.0.0–11.0.7) y 11.0.31 es posterior. La GitHub Advisory Database (contraste por rangos, 629 paquetes) da **0 avisos** y `npm audit` 0/0 (total y producción).

Notas por aviso solicitado:
- **mysql2 GHSA-jxvc-9hcf-fw42 (crítico)**: SQLi en `query()` con varios charsets no UTF-8, corregido en 3.26.0 (fuente de terceros consultada: Patchstack «< 3.26.0 … 3.26.0 patched»). Instalada 3.27.0; el mayor requisito de la serie mysql2 es 3.26.5 (GHSA-c6cg-h79r-5wjp) → cumplido. Complemento operativo: la app no usa `NO_BACKSLASH_ESCAPES` como requisito; confirmar `sql_mode` del servidor MySQL de producción (solo lectura) antes del despliegue.
- **vite GHSA-p4f5-76q4-ffq7 (crítico)** y **cross-spawn (crítico/altos)**: transitivos de desarrollo (vitest/eslint); corregidos igualmente (vite 8.2.6, cross-spawn 7.1.2).
- **flatted GHSA-2pmx-fqfh-7m9p, -362p-2g6x-jgj9, -rpvg-j7px-h4mj, -w3xw-5r53-33f3**: versión corregida según Hostinger 3.5.0 / 3.6.1; instalada **3.6.1** (publicada en el registro npm, última de la serie). No encontré en fuentes abiertas el texto íntegro de estos cuatro avisos: se verificó por versión y por la GitHub Advisory DB de CI. -w3xw (Go `Parse()`) no aplica al paquete npm. flatted es transitivo de eslint (solo desarrollo).
- **js-yaml GHSA-2xrw-5p2q-h55j**: corregido en 4.3.3 (fuente consultada: Patchstack «Patched version 4.3.3»); instalada 4.3.3, transitivo de eslint.

## 4. Residuales y observaciones
- **js-yaml 4.x y GHSA-5p4m-2wfm-xmqj** (CPU cuadrática en `!!omap`; la corrección solo existe en la rama 5.x, sin backport a 3.x/4.x según GitLab Advisory DB). **No está en los 38** de Hostinger y la GitHub Advisory DB del lockfile da 0; js-yaml es transitivo de eslint (no corre en producción). Subir a js-yaml 5.x sería un cambio mayor ajeno al parche mínimo: queda como riesgo residual aceptado/por decidir.
- Deprecadas sin aviso: `glob@7.2.3`, `lodash.isequal`.
- Anidados/duplicados efectivos en el árbol final: semver 6.3.2 (×5) y 7.8.6; minimatch 3.1.5, 5.1.9, 11.0.31; todos fuera de rango afectado. No quedan copias de next/mysql2/vite/ws/cross-spawn/flatted/js-yaml/unzipper/zod por debajo de la versión corregida.
- Los avisos de bases públicas se publican con retraso: repetir `npm audit` + `scripts/ci/seguridad/avisos-github.mjs` justo antes de desplegar.

## 5. Verificación (VERIFICADO TÉCNICAMENTE; no PROBADO en producción)
| Verificación | Resultado |
|---|---|
| Instalación limpia `npm ci` | OK (local y CI) |
| `tsc --noEmit` | OK |
| `NODE_ENV=production npm run build` | OK (local y CI) |
| `npm audit` / `--omit=dev` | 0 / 0 |
| GitHub Advisory DB | 0 avisos |
| Diff vs `8266dac0` | solo `package.json` y `package-lock.json` (CI) |
| Suite vitest completa, base `8266dac0` vs parche (mismo entorno) | **idénticos**: 15,763 pasan / 111 fallan / 17,269 en ambos; **0 fallos nuevos, 0 corregidos** |
| CxP MariaDB 11.8.9 (workflow existente de `main`, run 52771167153) | success |
| Regresión SEG-02 en CI (run 52771356206) | pasos de diff, audit, GitHub DB, tsc, build y paquete Hostinger OK; la suite se comparó localmente (fila anterior) porque el paso de CI enmascaró el código de salida |
| Paquete Hostinger (`npm run pack:hostinger`) | genera `plataforma-sitsa.zip` (13.2 MB) |

**Hallazgo (preexistente, NO corregido, fuera de alcance):** `8266dac0` ya tiene 111 pruebas fallando en 23 archivos (TMS planes/gastos/programación, flota, compras, `next-config-build-workers`, etc.), idénticas con y sin parche. Convendría que Dirección Técnica decida si son dependientes de fecha/entorno.

Autenticación, permisos, aislamiento por empresa, operaciones activas, carga de archivos (exceljs/unzipper) e integraciones quedan cubiertas por la suite de regresión de la versión desplegada (resultado idéntico) y por el workflow CxP+E2E autenticado de `main`; **no** se ejecutaron pruebas contra novalvion.com ni datos reales. Probar carga de `.xlsx` en un entorno desechable antes del despliegue (unzipper 0.10→0.12 por exceljs).

## 6. Procedimiento de actualización (requiere autorización explícita de Dirección Técnica)
Hostinger despliega desde `main`: **no se ha fusionado ni se fusionará sin autorización.**
1. **Pre-checks (lectura)**: confirmar SHA desplegado = `8266dac0`; revisar `sql_mode` MySQL productivo y variables de entorno (sin mostrar valores); repetir auditoría de avisos.
2. **Respaldo**: backup de BD (dump desde hPanel/Hostinger) y copia del despliegue actual; anotar el ID del despliegue vigente (`hosting_get-deployment`).
3. **Actualización**: PR `claude/novalvion-seg02-parche-produccion` → `main` (solo 2 archivos), revisión de Dirección Técnica, merge autorizado; Hostinger construye (`npm ci`/build, Node 22). Alternativa sin tocar `main`: construcción desde la rama (`hosting_nodejs_start-build` source git, branch del parche) previa autorización.
4. **Post-checks**: build completado; `/login` 200; inicio de sesión con usuario de prueba; permisos por rol y aislamiento entre empresas (usuario de otra empresa recibe 403/404); operación de lectura y de escritura de bajo riesgo; carga de un `.xlsx` de prueba; revisar `runtime-logs`; reescanear vulnerabilidades en Hostinger (los datos del escáner pueden tardar en refrescar).
5. **Rollback**: redeploy del commit `8266dac0` (revert del merge en `main` o reconstrucción desde ese SHA) y restaurar el respaldo solo si hubo escritura incompatible; el parche no cambia esquema ni datos, por lo que la reversión de código es suficiente.

## 7. Estado de los controles
No se modificaron laboratorio B10, PriceSmart, RRHH, SKAS, bases ni credenciales. No se ejecutaron pruebas de explotación sobre novalvion.com.
