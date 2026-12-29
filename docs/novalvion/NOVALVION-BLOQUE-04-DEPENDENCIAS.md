# NOVALVION · Bloque 04 · P3 — Vulnerabilidades de dependencias

Reporte de Windows: `npm ci` → 17 vulnerabilidades (8 moderadas, 5 altas, 4 críticas). En el entorno de análisis (Linux, mismo `package-lock.json`): **15** (8 moderadas, 5 altas, 2 críticas); la diferencia con Windows probablemente son paquetes opcionales de plataforma o fecha de avisos distinta: **no reproducida**, hay que confirmarla con `npm audit` en el equipo de Walter. No se ejecutó `npm audit fix` (ni `--force`).

## Origen, directo/transitivo y exposición en ejecución
| Paquete | Sev. | Directo | Estado instalado | ¿En el producto (runtime)? | Aviso |
|---|---|---|---|---|---|
| `mysql2` | Alta | **Sí** | 3.23.2 | **Sí** | Inyección SQL solo con `sql_mode NO_BACKSLASH_ESCAPES` (≤3.24.6). El código de la app ya rechaza ese modo; aun así se corrige |
| `zod` | Alta | **Sí** | 4.4.3 | **Sí** | Consumo de memoria al validar colecciones enormes con restricciones (<4.6.6) |
| `exceljs` → `unzipper` | Alta | exceljs directo | unzipper 0.10.14 | **Sí** (exportaciones; lectura de ZIP/XLSX subidos aún por confirmar) | Zip Slip (≤0.12.4). `npm audit` sugiere «exceljs 1.7.0», que es una **degradación falsa**: no se aplica |
| `semver` | Moderada | No | 6.x/7.x vía `typescript-eslint`, `is-bun-module` | Mayormente herramientas | ReDoS |
| `vite` | **Crítica** | No (vía `vitest`) | 8.2.4 | **No** (solo pruebas/desarrollo) | RCE del servidor de desarrollo; corregido en ≥8.2.6 |
| `cross-spawn` | **Crítica** | No | 7.0.x–7.1.0 | **No** (herramientas) | Inyección de comandos en Windows |
| `ws` | Alta | No | 8.22.0 | **No** (pruebas, p. ej. jsdom) | DoS por memoria; corregido ≥8.23 |
| `@typescript-eslint/*`, `minimatch` | Moderada | No | — | **No** (lint) | ReDoS |

Resumen: en el **paquete de producción** hay 5 (mysql2, zod, exceljs, unzipper, semver); las 2 críticas y el resto son **solo de desarrollo/pruebas**.

## Cambios propuestos (rama independiente `claude/novalvion-deps-seguridad`, base `2a8111a4`)
Aplicados con versiones compatibles, **sin `--force`**:
- `mysql2` `^3.23.2` → `^3.27.0`; `zod` `^4.4.3` → `^4.6.7`.
- `overrides.exceljs.unzipper = ^0.12.5` (corrige Zip Slip sin degradar exceljs).
- Resultado: **15 → 11** vulnerabilidades; en producción solo queda `semver` (moderada, transitiva de herramientas).

**No resueltos:** `vite` (≥8.2.6), `ws` (≥8.23), `cross-spawn` (≥7.1.1), `minimatch`, `semver`, `typescript-eslint`. `npm` falla con un error interno («Cannot read properties of null (reading 'edgesOut')») al intentar actualizar `vite`/`ws`/`cross-spawn` sobre este lockfile, tanto con `overrides` como con `npm update`. Alternativas: regenerar el lockfile desde cero en un equipo con `node_modules` limpio, o subir `vitest`/`eslint-config-next`. Se deja pendiente y se recomienda decidirlo con dirección; todos son de desarrollo, no se instalan en el paquete de producción.

## Verificación de la rama de dependencias
`npm ci` (532 paquetes), `tsc --noEmit` y las pruebas unitarias (resultado en el reporte final). **No** se ha ejecutado la suite de base de datos completa ni CI sobre esa rama salvo lo indicado. Requiere revisión de la dirección técnica antes de cualquier fusión; no se toca `main`.
