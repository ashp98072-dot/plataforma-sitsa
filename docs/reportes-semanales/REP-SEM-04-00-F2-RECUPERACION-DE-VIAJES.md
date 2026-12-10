# REP-SEM-04 — F2: Recuperación de viajes desde Programación (solo lectura)

Rama `claude/reportes-semanales-auditoria`. Continúa desde `cf680fb9dd261953db24a30b087db24fcbd3aea8`.
Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE** (MariaDB sintética, ver §6). No está PROBADO con datos reales ni APROBADO PARA PRODUCCIÓN. No se inició F3 ni F7. Sin merge, despliegue, SQL productivo ni cambios a PriceSmart/Milenium/Programación/Flota/Facturación/CxC.

## 1. Qué hace
Pantalla **Administración → Reportes semanales** (`/e/[slug]/admin/reportes-semanales`): empresa autorizada, cliente por **nombre** (no por id), rango de fechas, estado operativo, filtros de reporte y facturación, buscador (código, ruta, placa, piloto), paginación de servidor (25/50/100), indicadores de estado y **selección preliminar** (solo en memoria; no persiste ni genera nada). Por viaje muestra: placa (propia/externa), piloto (propio/externo), piloto extra, auxiliares, vehículo solicitado, ruta, paradas ordenadas, kilómetros, estado de facturación derivado y si ya está en un reporte.

- **Kilómetros**: `REGISTRADO` (0 km es un valor real), `SIN_REGISTRO`, `INCOMPLETO`, `INCONSISTENTE` (llegada < salida) y `NO_DISPONIBLE` (instalación sin vínculo). Nunca se convierte la ausencia en 0.
- **Cancelados**: nunca se listan (ni cuentan). **No cerrados**: visibles para borradores, `seleccionable` pero **no facturables** (indicador, F2 no factura).
- **Reportes previos**: `EN_REPORTE` / `SIN_REPORTE` / `DESCONOCIDO`. Si el modelo `rep_*` no está instalado (hoy en cualquier base real) el estado es «No verificable»; no se afirma «Sin reporte».
- No hay botones de operaciones no implementadas.

## 2. Archivos (todos nuevos salvo los indicados)
- `src/lib/reportes-semanales/`: `autorizacion.ts`, `validacion.ts`, `viajes-consulta.ts`, `http.ts`, `presentacion.ts` y sus pruebas (`*.test.ts`, `viajes-consulta.db.test.ts`).
- Rutas (solo `GET`): `src/app/api/empresas/[slug]/reportes-semanales/{viajes,clientes}/route.ts`, `src/app/api/reportes-semanales/empresas/route.ts`.
- Pantalla: `src/app/e/[slug]/admin/reportes-semanales/{page.tsx,viajes-client.tsx}`.
- Laboratorio/CI: `scripts/ci/rep-sem/{laboratorio-f2.mjs,mutaciones-f2.mjs}`; modificados `scripts/ci/rep-sem/lib/entorno.mjs` (esquema real sintético ahora incluye `tms_plan_auxiliares`, `tms_plan_pilotos_adicionales`, `flota_viajes.plan_id`) y `.github/workflows/rep-sem-mariadb.yml`.
- Docs: este archivo, `evidencia-f2/` (capturas), correcciones en `REP-SEM-03-00` (V9) y `REP-SEM-03-01` (reconciliación).
- **No modificados**: `tenant.ts`, `permisos-catalogo.ts`, `app-shell.tsx`, servicios de Programación/Flota/Facturación/CxC, ni código de Codex.

## 3. Seguridad (D-SEG-1)
- **Puerto de autorización** (`autorizacion.ts`): permiso explícito **y** autorización fiscal individual, evaluados en **cada petición** (revocación inmediata, sin caché), falla cerrado ante cualquier excepción. **No existe ninguna excepción por `rol === "Admin"`**.
- **Producción: acceso real BLOQUEADO** (`puertoBloqueado` deniega siempre, `NO_INTEGRADO`) hasta contar con el adaptador real de Milenium (ANT-39/ANT-40).
- **Proveedor sintético solo en laboratorio**: exige `REP_SEM_LABORATORIO=SI` **y** (`NOVALVION_ENV=sandbox` **o** `DB_NAME` = base sintética del arnés `rep_sem_arnes_<12 hex>`); concesiones explícitas por usuario/empresa en `REP_SEM_LAB_AUTORIZADOS`. `fijarPuertoParaPruebas` solo existe con `NODE_ENV=test`.
- Empresa siempre del slug autenticado (`requireTenant` en modo solo lectura; no reescribe la cookie). Cliente inexistente y cliente de otra empresa dan el **mismo 404**; los conteos solo se calculan tras validar el cliente. Todo filtro se valida en servidor y se **rechaza** (400), no se corrige. Errores internos: 500 genérico sin texto SQL. `Cache-Control: private, no-store`.
- **Campos de salida explícitos (ANT-39/40)**: sin tarifas, montos, costos, totales, NIT ni números de factura; la facturación sale solo como estado derivado (misma regla que `derivarEstadoFacturacion`, con prueba de paridad).

## 4. Rendimiento y solo lectura
Una conexión del pool (sin adquisiciones anidadas; pool 15/cola 50 intactos), sesión `TRANSACTION READ ONLY` con límites de sentencia y restablecimiento (o destrucción) al devolverla. Sentencias constantes: cliente, sondeo de esquema, conteo, página y ≤5 consultas en lote (paradas, auxiliares, piloto extra, km); no crece con las filas (probado con páginas de 1 y 100). Sin `GROUP BY`; uniones 1:1 garantizadas por `UNIQUE(plan_id)`.

## 5. Pantalla — evidencia visual (datos sintéticos)
`evidencia-f2/`: `01` Admin sin autorización fiscal (panel «Acceso no habilitado»), `05` paradas expandidas, `06` selección preliminar, `08` filtros cerrado + facturado, `13` vista móvil. Verificación automatizada con Chrome (22 comprobaciones: autorización, selector de empresa, paginación 1–25 de 58, 0 km vs sin registro, sin montos en pantalla, ausencia de botones no implementados, selección persistente entre páginas, filtros, vacío, rango inválido, error 500 simulado con reintento, carga, cliente de otra empresa no visible). Defectos encontrados y corregidos en la revisión: el bloqueo no era evidente (ahora panel explícito) y la barra de selección no quedaba visible (`sticky` anulado por `overflow-x:hidden` del layout; ahora flotante).

## 6. Resultados de pruebas
- `tsc --noEmit` y ESLint dirigido: sin errores.
- Vitest del módulo: **78 pruebas, 0 fallidas, 0 omitidas** (autorización 20, validación, presentación, HTTP, y **20 contra MariaDB**: empresas/clientes distintos, cancelados, no cerrados, reportados, facturados, faltantes, km cero, paginación sin repetir ni omitir, filtros, `%`/`_` literales, no-filtración por conteos, campos permitidos, ausencia de escritura vía `CHECKSUM TABLE`, error 1792 en sesión de lectura, sesión READ ONLY dentro del código de F2).
- **Mutaciones de aplicación**: 18/18 detectadas (cancelados, empresa, unidad ajena, km 0, solo lectura, tarifa expuesta, Admin automático, puerto que autoriza, falla abierta, laboratorio sin base sintética, rangos, tope de página, empresa por URL, sin guard, SQL filtrado). Durante el desarrollo 3 mutaciones sobrevivieron por mala aplicación mía y por una prueba débil de solo lectura; se corrigió la prueba.
- Locales sobre MariaDB 10.11.14. **El workflow `rep-sem-mariadb.yml` ejecuta todo lo anterior sobre `mariadb:11.8.9`** (ver el run del SHA publicado en el mensaje de entrega).

## 7. Cómo verlo en laboratorio
```
# 1) MariaDB local desechable con TCP (p. ej. 127.0.0.1:3410) y socket
REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock node scripts/ci/rep-sem/laboratorio-f2.mjs --accion=crear --salida=/tmp/rep-lab
#    crea base rep_sem_arnes_*, datos sintéticos, usuario de BD acotado y /tmp/rep-lab/laboratorio-f2.json (credenciales aleatorias, fuera del repo)
# 2) Exportar las variables de "env" de ese JSON y arrancar:  npx next dev --webpack -p 3111 -H 127.0.0.1
# 3) Entrar con lab.admin (autorizado) o lab.admin.sin-fiscal (bloqueado) → /e/lab-uno/admin/reportes-semanales
# 4) Limpieza:  node scripts/ci/rep-sem/laboratorio-f2.mjs --accion=eliminar --salida=/tmp/rep-lab
```
Notas: con Turbopack Next rechaza `node_modules` enlazado fuera de la raíz; usar `--webpack` en ese caso. **`next dev` reescribe `AGENTS.md`** (efecto lateral de Next 16); no se confirma ese cambio. La ruta no se enlazó en el menú lateral (`app-shell.tsx` es compartido y el acceso sigue bloqueado en producción); se accede por URL hasta que exista la autorización real.

## 8. Limitaciones y dependencias pendientes
1. **Autorización real** (Milenium ANT-39/40): hasta entonces la pantalla está bloqueada en producción por diseño.
2. Enlace en el menú y permiso en `permisos-catalogo.ts`: pendientes de decisión (archivos compartidos).
3. Modelo `rep_*` no instalado en bases reales (SQL solo borrador): «Reporte» queda «No verificable». Comparar `information_schema` real (solo lectura, con autorización) antes de instalar.
4. «Km» usa el `flota_viajes` vinculado por `plan_id` (cerrado primero, más reciente); si hay varios viajes de flota por plan se muestra uno, igual que el reporte existente.
5. Vínculo factura↔viaje cuya factura es de otra empresa se trata como «sin factura» (mismo criterio que el reporte existente); conviene la verificación V8 periódica.
6. Pruebas locales en 10.11; la 11.8.9 se acredita solo con el run de Actions.
7. Rango máximo 92 días y página máxima 100 son decisiones técnicas ajustables, no de negocio.
