# NOVALVION — SEG-04 Preparación del despliegue controlado del parche de seguridad

Fecha: 2026-12-30 · Estado: **preparación; NO se fusionó, NO se desplegó, NO se tocó ninguna BD.**
Parche: PR #720 (borrador) · rama `claude/novalvion-seg02-parche-produccion` · SHA `97e73c1fd30bf880fec80b99a6f72097854eaa1e` · solo `package.json` y `package-lock.json`.

## 1. Estado verificado hoy en Hostinger (solo lectura)

| Elemento | Hallazgo |
|---|---|
| Sitio | novalvion.com, tipo Node.js, plan CloudLinux (addon) |
| Despliegue activo | build `01a23c40…` completado 2026-12-03 14:16 UTC; origen Git `ashp98072-dot/plataforma-sitsa` rama `main`, commit `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf` (PR #713) |
| `main` hoy | `8266dac0…` (idéntico a lo desplegado; no ha avanzado) |
| Configuración de build | **Node 20**, app_type `next`, directorio de salida `.next`, script `build`, gestor `npm`, sin root_directory |
| Auto-despliegue Git | **ACTIVO** sobre `main`: fusionar a `main` = desplegar a producción |
| Variables de entorno (solo nombres) | CB2_TERCEROS_DIRECTOS_APROBADA, CB2_TERCEROS_D2_APROBADA, FLOTA_PROPIEDAD_EXTERNA, PORTAL_CREDENTIALS_KEY, DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, AUTH_SECRET, UPLOAD_DIR (valores no consultados) |
| SSL / CDN | SSL activo (vence 2027-02-28), redirección HTTPS activa, CDN activo, caché de servidor desactivada |
| Monarx (malware) | protección activa, estado `good`, 0 detecciones maliciosas/comprometidas; último escaneo terminó 2026-12-30 02:51 UTC |
| Respaldos | diarios (01:50 UTC) de archivos y de dos BD (`…_Plataforma` ≈6.9 MB, `…_Joyeria`); 23 instantáneas de cada tipo (≈23 días en el listado); el más reciente es de 2026-12-30 01:50 UTC; restauraciones recientes: ninguna |
| Conexión remota a BD | una regla de acceso remoto a `…_Plataforma` desde una IP concreta (revisar si sigue siendo necesaria; ver §6) |

## 2. Hallazgo que cambia la validación: Node 20 vs Node 22

SEG-03 validó build y recorridos con Node 22.23.5. Producción compila y ejecuta con **Node 20**. `engines` exige `^20.19.0 || ^22.12.0 || >=24`. Next 16.5.3, sharp 0.35.6, mysql2 3.27.0 y vite 8.2.6 declaran compatibilidad con Node 20 (≥20.19), pero eso no sustituye la prueba. Se agregó el job `node20-hostinger` (commit `6bb71b0c`, solo workflow en la rama de validación) que repite con Node 20.19.0 y 20.x: build optimizado, XLSX/unzipper (Zip Slip bloqueado), recorridos y comparación exacta vitest base vs parche. Resultado: ver §8.

## 3. Base de datos (limitación)

La API de Hostinger no expone versión del servidor ni `sql_mode`; la única vía es una consulta directa, que requiere credenciales o shell en producción y no se hizo (restricción: no tocar BD; no exponer secretos). **Pendiente de confirmar por Walter** (solo lectura, desde phpMyAdmin/hPanel): `SELECT VERSION(), @@sql_mode;`.
Evidencia indirecta: el parche solo sube `mysql2` 3.x→3.27.0 (misma línea mayor); no cambia SQL ni el esquema. Suite completa contra MariaDB 11.8.9 (CI) y 10.11 (local) sin diferencias base vs parche. Riesgo residual: un servidor/`sql_mode` no representados por esas versiones. Mitigación: post-chequeo de §5 y reversión de §6.

## 4. Auditoría de dependencias previa al despliegue

Se repite con el auditor estricto + contraste Hostinger + `npm audit` (job `auditoria` del CI, ejecutado el 2026-12-30 sobre el mismo SHA de parche). Resultado: ver §8. El estado vigente que reporta Hostinger (`hosting_nodejs_list-vulnerabilities`) corresponde al despliegue actual y solo cambiará tras el nuevo build.

## 5. Procedimiento exacto de despliegue (SOLO con autorización explícita de Walter)

Pre-condiciones (todas deben cumplirse el mismo día):
1. Autorización escrita de Walter y de Dirección Técnica.
2. `main` sigue en `8266dac0` (`git ls-remote`); PR #720 con exactamente 2 archivos y head `97e73c1f`.
3. Respaldo fresco: pedir a Walter un respaldo manual en hPanel (archivos + BD) inmediatamente antes, o confirmar que el diario de 01:50 UTC del día es suficiente tolerando la pérdida de datos posteriores. Anotar fecha/hora.
4. Ventana de bajo uso; avisar a usuarios. Nadie hace commits a `main` durante la ventana.
5. Anotar el SHA de reversión: `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf`.

Pasos:
1. Marcar el PR #720 como listo y fusionar **con "Squash/Merge" una sola vez**; la fusión dispara el auto-despliegue de Hostinger. (No fusionar ni empujar nada más a `main`.)
2. Monitorear `hosting_get-deployment` (solo lectura) hasta `state=completed`; confirmar que el commit desplegado es el nuevo y que el build usó Node 20.
3. Si el build falla: no reintentar a ciegas; ir a §6.

Post-chequeos (en los 15 min siguientes):
- `/` y `/login` responden 200; login con usuario de prueba real y cierre de sesión.
- Rutas protegidas sin sesión → 401/403 (no 500).
- Navegación de módulos principales (TMS, facturación, contabilidad, RRHH) sin errores de renderizado; imágenes de `/_next/image` cargan.
- Exportación/importación de un XLSX pequeño (ExcelJS/unzipper) y subida de un documento.
- Runtime logs (`hosting_nodejs_runtime-logs`, 1h): buscar `ER_`, `ECONNRESET` anómalos, `Error:` nuevos; comparar con la línea base (§7).
- `hosting_nodejs_list-vulnerabilities` tras el siguiente escaneo (puede tardar): debe bajar de 38 a lo residual.
- Variables de entorno intactas (solo nombres).

Criterio de reversión inmediata: login/rutas fallando, 5xx sostenidos, error de conexión a BD, build fallido o regresión funcional.

## 6. Reversión

El parche no cambia esquema ni datos; la reversión es de código:
1. Crear en GitHub un PR de reversión (`git revert` del merge del PR #720) hacia `main` y fusionarlo, lo que dispara el auto-despliegue del árbol anterior (`8266dac0` equivalente). Alternativa: en hPanel, redeploy de la compilación previa si Hostinger conserva el historial.
2. Verificar con `hosting_get-deployment` y repetir los post-chequeos.
3. Restauración de archivos o BD desde respaldo solo si hubiese corrupción (no esperada); requiere autorización explícita, porque sobrescribe datos posteriores al respaldo.
4. Reportar el incidente a Dirección Técnica antes de reintentar.

Nota: el reintento tras revertir exige nuevo ciclo SEG (causa raíz) y nueva autorización.

## 7. Revisión de registros por posible explotación previa (solo lectura, sin pruebas de explotación)

Fuentes disponibles: registros de ejecución Node (3-dic → 30-dic, 4 246 entradas), registro de errores del servidor web (vacío), Monarx. **No hay registros de acceso HTTP** (rutas/IP/estado) accesibles por la API, por lo que patrones como HEAD anómalos al optimizador de imágenes, SSRF o intentos de inyección **no pueden descartarse por esta vía**.
Hallazgos:
- 546 reinicios por inactividad (`lsnode: no request in N seconds, exit`) ≈ 20/día, constantes: comportamiento normal de Hostinger, no indicio de ataque.
- 2 `write ECONNRESET` (23-dic) en renderizado: cortes de cliente.
- 1 error de negocio TMS (19-dic) controlado.
- 0 coincidencias de errores SQL (`ER_*`, sintaxis), `information_schema`, `../`, `UNION SELECT`, 401/403, rutas de escáneres, `zip/xlsx`, agotamiento de memoria.
- Los eventos de aplicación (`copiar-programacion`, `POST documentos — subida completada`) tienen forma y volumen consistentes con uso interno.
- Monarx: 0 detecciones.
Conclusión: **sin indicios de explotación en lo observable**; ausencia de evidencia ≠ evidencia de ausencia dado que faltan logs de acceso. Recomendación: pedir a Walter, si es posible, los logs de acceso del 1-dic al 30-dic desde hPanel para revisar `/_next/image`, Server Actions y subidas.

## 8. Resultados de CI y veredicto

Ejecución 52790679192 (SHA de validación `6bb71b0c`, parche `97e73c1f`), 2026-12-30:
- `auditoria`: éxito. 278 avisos consultados, 0 pendientes (crítico/alto/moderado/bajo = 0); `npm audit` total y de producción = 0; 38/38 de Hostinger corregidos (26 solo por versión de Hostinger).
- `node20-hostinger` con **Node 20.19.0 y 20.20.2**: build optimizado correcto; ExcelJS + unzipper 0.12.5 correcto y Zip Slip bloqueado; recorridos 14/14 sin fallas; vitest completo base vs parche con Node 20: 119 fallos comunes, 1 006 omitidas comunes, **0 diferencias** (los fallos son preexistentes e idénticos en la base desplegada).
- `build-optimizado` (Node 22), `xlsx-unzipper`, `suites`: éxito.

Nivel de evidencia: VERIFICADO TÉCNICAMENTE (CI, BD desechable). No PROBADO en producción. No APROBADO PARA PRODUCCIÓN hasta autorización de Walter.

Pendientes que no puede cerrar Claude: versión/`sql_mode` reales de la BD de producción (§3); logs de acceso HTTP (§7); respaldo manual inmediato previo (§5).
