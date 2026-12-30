# NOVALVION SEG-03 — Validación final del parche de seguridad de producción

Estado: **VERIFICADO TÉCNICAMENTE** (CI + entorno desechable). **No PROBADO en producción, no desplegado, no fusionado.** A+B1 sigue NO APROBADO.

## 1. SHAs y ejecuciones
| Elemento | Rama | SHA |
|---|---|---|
| Parche de producción (sobre `8266dac0`; solo `package.json` + `package-lock.json`) | `claude/novalvion-seg02-parche-produccion` | `97e73c1fd30bf880fec80b99a6f72097854eaa1e` |
| PR en borrador (2 archivos, **no fusionar**) | #720 `claude/novalvion-seg02-parche-produccion` → `main` | cabeza `97e73c1f` |
| Rama de validación (parche + herramientas de CI; NO desplegable) | `claude/novalvion-seg03-validacion` | `745fe320085a26cd749d8f25a69d246bde6dcbc7` |
| SEG-01 (código de dependencias) | `claude/novalvion-seg01-dependencias` | `9c6e0e6ec480e214e4aae1cbdfe03da20caa76b3` (+ commits de herramientas/docs) |

**CI de validación del parche — run 52779542020 (SHA 745fe320): success**, jobs:
| Job | Resultado |
|---|---|
| `auditoria` (diff, regresiones, `npm audit`, GitHub Advisory DB, contraste 38, control negativo) | success |
| `suites` (vitest completo base vs parche, MariaDB 11.8.9) | success (comparación sin diferencias) |
| `xlsx-unzipper` (parche y control sobre la base) | success |
| `build-optimizado` (Node 22, tsc, build, recorridos, paquete) | success |

## 2. P0 — Auditor fortalecido
Archivos: `scripts/ci/seguridad/auditor.mjs` (núcleo puro), `avisos-github.mjs` (CLI), `auditor.test.mjs`, `excepciones.json`, `fixtures/hostinger-38.json`.
- **Defecto corregido:** el auditor anterior usaba `lote.find()` y solo evaluaba la *primera* entrada de cada paquete del lote; con varias versiones instaladas (p. ej. minimatch 3.1.5 / 5.1.9 / 10.2.6) podía no ver la vulnerable. Ahora se consultan los avisos por nombre y se evalúan **todas** las versiones instaladas.
- **Rangos inválidos:** un rango o versión instalada ilegible ya no se descarta ni se da por seguro: se informa como infracción (`rango-ilegible`, `version-instalada-ilegible`). Los rangos parciales de GitHub (`>= 13.0`) se interpretan (hallazgo real durante esta validación: `GHSA-3h52-269p-cp9r` hizo fallar el auditor hasta que se normalizó el formato).
- **Falla de verdad:** código de salida 1 con cualquier hallazgo no exceptuado; 2 ante error de consulta. Excepciones solo si nombran GHSA + paquete, tienen motivo y vigencia futura (y versión si se indica). `excepciones.json` está **vacío**.
- **Regresiones (12 pruebas `node:test` del auditor + 5 del comparador de suites):** versión vulnerable no primera, varias vulnerables, 7 formas de rango inválido, versión instalada ilegible, operadores/límites, exit code con/sin hallazgos, excepciones válidas/expiradas/sin motivo/otro GHSA/otro paquete/otra versión, avisos retirados, contraste base/parche, rangos parciales, caso sin aviso oficial con varias líneas mayores, conversión de OSV.
- **Control negativo en CI:** el mismo auditor sobre el lockfile de la base desplegada **falla** con 12 hallazgos (2 críticos, 6 altos; 4 en producción: mysql2, unzipper, zod, semver). Sobre el parche: 0 pendientes; `npm audit` 0/0 (total y producción).

### Contraste de los 38 avisos de Hostinger (fixture `hostinger-38.json`)
Resultado CI: **38/38 corregidos, 0 pendientes**.
- **12 con rango oficial recuperable** (GitHub Advisory DB): vite, cross-spawn ×3, mysql2 GHSA-f763, unzipper, ws GHSA-37g9, zod, semver ×2, minimatch ×2. Para los 12, el auditor **detectó el aviso en el lockfile base** (detectado_en_base = true) y no lo detecta en el parche.
- **26 sin rango oficial recuperable** desde CI: GitHub devuelve 403 (`Resource not accessible by integration`) y OSV 404 para: mysql2 (9, incluido el crítico GHSA-jxvc), next (8), ws (4), flatted (4), js-yaml (1). Se verifican **únicamente por la versión corregida que declara Hostinger** (instalada ≥ corregida y una sola línea mayor instalada). Fuentes públicas adicionales consultadas a mano: nota oficial de Next.js del 15-dic-2026 (corregidos en 16.5.2) y bases de terceros para mysql2/js-yaml (ver SEG-02). **Esto es una limitación real de la validación:** la confirmación independiente definitiva de esos 26 es el reescaneo de Hostinger tras desplegar.

## 3. P1 — Validación funcional
- **Workflow sin enmascarar:** `seg03-validacion.yml` no usa `| tail` sobre vitest; registra `CODIGO_VITEST_BASE/PARCHE` (ambos 1: hay fallos preexistentes) y exige informe JSON no vacío; el veredicto lo da la comparación.
- **Comparación exacta base vs parche** (`comparar-vitest.mjs`, 5 regresiones): en CI con MariaDB 11.8.9, **base y parche idénticos: 16,144 pasan / 119 fallan / 1,006 omitidas (17,269)**; 119 fallos y 1,006 omitidas comunes; **0 diferencias** (ni nuevas, ni desaparecidas, ni cambios de estado). Local (MariaDB 10.11): 15,763 / 111 / 1,395 igualmente idénticas. Los fallos son preexistentes en `8266dac0` (el recuento varía con el entorno: dependen de DB/fechas) y no se corrigieron.
- **XLSX reales y unzipper** (`xlsx-unzipper.mjs`, 11 pruebas, ExcelJS 4.4.0 + unzipper 0.12.5, Node 22): escritura a archivo/buffer/streaming con 20 000 filas, fórmulas, fechas, acentos/emoji, celdas combinadas, 30 000 caracteres; lectura por `readFile`, `load(buffer)` y `WorkbookReader` en streaming; idempotencia releer→reescribir; entradas defectuosas (no-ZIP, ZIP truncado, vacío) rechazadas sin colgarse; listado con `unzipper.Open`; **Zip Slip por prefijo hermano bloqueado** en 0.12.5. **Control:** las mismas pruebas sobre la base (unzipper 0.10.14) pasan y confirman que ese Zip Slip **sí escribía fuera del destino** → la prueba es significativa.
- **Entorno desechable + build optimizado (Node 22.23.5)** (`recorridos-desechable.mjs`, 14 pruebas, MariaDB 11.8.9 con base creada y eliminada por la prueba, solo datos sintéticos): `/login` 200; `/api/auth/me` 401 sin sesión; credenciales malas 401 y cuerpo inválido 400; login de 3 roles; sesión forjada con otro secreto y token alterado → 401; 9 rutas empresariales sin sesión → 401/403; usuarios de la empresa A no acceden a la empresa B en ninguna ruta; slug inexistente no autoriza ni al administrador; el administrador no recibe 401/403 en su empresa; el rol restringido (predios) es rechazado en RRHH/contabilidad/facturación; **revocación inmediata** al desactivar el usuario en BD; logout; sin excepciones no capturadas. Además `tsc` y el build de producción en CI y el e2e autenticado de `main` (workflow CxP 11.8.9, run 52771167153) con permisos y aislamiento CxP.
  **Alcance honesto:** el `schema.sql` completo no se aplica limpio en MariaDB 11.8 (error de FK), por lo que el entorno desechable usa el esquema mínimo de autenticación/autorización; las rutas de negocio responden 500/400 por tablas ausentes y solo se valida **control de acceso**, no los recorridos operativos completos. Estos quedan cubiertos por la suite (idéntica a la base, incluidas las pruebas `.db` con MariaDB) y deben confirmarse con una prueba de humo post-despliegue (§5).
- **Paquete Hostinger** generado en CI con el parche (artefacto `seg03-paquete-hostinger`, retención 14 días). El ZIP no es reproducible byte a byte (marcas de tiempo): el SHA-256 difiere entre ejecuciones; lo verificable es el `package-lock.json` interno (idéntico al del parche).

## 4. P2 — Lista de comprobación previa al despliegue (todo requiere autorización de Dirección Técnica)
1. Autorización escrita de Dirección Técnica para fusionar el PR #720 (**la fusión a `main` despliega automáticamente en Hostinger**).
2. Confirmar que lo desplegado sigue siendo `8266dac0` (`hosting_get-deployment`, solo lectura) y que `main` no avanzó; si avanzó, rebasar el parche sobre el nuevo `main` y repetir CI.
3. Reejecutar `seg03-validacion.yml` sobre el SHA final y repetir el auditor justo antes (las bases de avisos cambian a diario).
4. Verificar `sql_mode` del MySQL de producción (solo lectura; mysql2 3.27 corrige SQLi bajo `NO_BACKSLASH_ESCAPES`/charsets, pero conviene conocerlo) y que las variables de entorno existen (sin leer sus valores).
5. Ventana de cambio comunicada; usuarios internos de prueba (nunca datos reales para pruebas destructivas).
6. Respaldo realizado y comprobado (§ siguiente).
7. Probar subida/lectura de un `.xlsx` real en un entorno desechable con el esquema completo (limitación de §3).

### Respaldo
- Dump lógico de la base de datos de producción desde hPanel (o `mysqldump` autorizado) con verificación de tamaño y restauración de prueba en entorno desechable.
- Registrar el ID/commit del despliegue vigente y conservar el ZIP/commit `8266dac0` (rama y etiqueta de respaldo, p. ej. `respaldo-pre-seg02`, creadas **solo** con autorización).
- Exportar (sin valores) la lista de variables de entorno del sitio para compararla después.

### Verificación posterior
Build completado sin errores (`hosting_get-deployment`); `/login` 200; login con usuario de prueba; usuario de otra empresa recibe 403/404; una lectura y una escritura de bajo riesgo en un módulo activo; carga y descarga de un `.xlsx` de prueba; `runtime-logs` sin excepciones nuevas; reescaneo de vulnerabilidades en Hostinger (puede tardar en refrescar) y comparación con los 38 avisos.

### Reversión
Redesplegar el commit `8266dac0` (revertir la fusión en `main` o reconstruir desde ese SHA/ZIP). El parche **no cambia esquema ni datos** (verificado: solo dependencias), por lo que no hace falta restaurar la base salvo daños ajenos al parche. Criterios de reversión: build fallido, login/permisos degradados, errores 5xx sostenidos o fallo de carga de archivos. Tras revertir, repetir las comprobaciones de §«Verificación posterior».

## 5. Riesgo residual de js-yaml (sin actualización mayor)
- Instalado **4.3.3** (corrige GHSA-2xrw-5p2q-h55j, el de Hostinger). Persiste **GHSA-5p4m-2wfm-xmqj** (CPU cuadrática en `!!omap`) cuya corrección solo existe en la rama 5.x (no se retroportó a 3.x/4.x según GitLab Advisory DB); no figura entre los 38 y el auditor GitHub da 0.
- Exposición: js-yaml llega solo como dependencia transitiva de eslint (**no está en el bundle ni se ejecuta en producción**); el riesgo es un DoS al analizar YAML no confiable en la máquina de desarrollo/CI.
- Decisión: aceptar y documentar; subir a js-yaml 5.x implicaría un cambio mayor ajeno al parche mínimo. Si el aviso entra en la base GitHub o el escáner de Hostinger lo lista, registrarlo en `excepciones.json` con motivo y vigencia (el control fallará hasta entonces, de forma deliberada).

## 6. Otros hallazgos (no corregidos)
- `8266dac0` tiene fallos de prueba preexistentes (111 local / 119 en CI con MariaDB 11.8.9), idénticos con el parche.
- `scripts/init-db.mjs` + `sql/schema.sql` fallan en MariaDB (FK mal formada en `fact_pago_confirmaciones`): no permite levantar un entorno completo desechable.
- Avisos de la base GitHub pueden tardar; 26/38 de Hostinger no son recuperables en GitHub/OSV (ver §2).

## 7. Alcance
No se fusionó nada a `main`; no se desplegó; no se tocaron datos reales, B10, PriceSmart, RRHH ni SKAS; no se ejecutaron pruebas contra novalvion.com.
