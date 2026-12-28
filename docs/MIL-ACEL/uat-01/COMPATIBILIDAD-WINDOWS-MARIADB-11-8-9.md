# MIL-ACEL-UAT-01 · P2 — Compatibilidad Windows / MariaDB 11.8.9

Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (Vitest). No probado en el equipo del usuario; no es APROBADO PARA PRODUCCIÓN.

## 11. `schema.sql` con finales de línea CRLF
- Causa: Windows con `core.autocrlf=true` entrega `sql/schema.sql` con CRLF y el analizador de instalación buscaba `\n)` y `;\n`; con CRLF no encontraba ninguna tabla.
- Corrección: `scripts/ci/lib/leer-sql.mjs` (`normalizarEol`, `leerSql`, `bloquesSchema`, `tablaSchema`) normaliza a LF antes de analizar; lo usan el instalador consolidado y los arneses que extraen tablas. El contenido SQL no cambia. `.gitattributes` fija `sql/schema.sql text eol=lf`.
- Pruebas: `src/lib/hostinger/schema-sql-eol.test.ts` (mismos bloques y residuo con LF y CRLF; demuestra que sin normalizar CRLF no coincide).

## 12. Autenticación GSSAPI y mysql2
- Hallazgo: una cuenta con plugin `gssapi` (SSPI/Kerberos de Windows) conecta con `mariadb.exe` pero no con `mysql2` (JavaScript puro, sin plugin cliente GSSAPI).
- Decisión: NO se debilita ni se cambia ninguna cuenta. Para la plataforma se recomienda una cuenta dedicada con `mysql_native_password`, creada por el administrador de la base.
- `clasificarPluginAutenticacion` (solo lectura) devuelve `GSSAPI_INCOMPATIBLE_MYSQL2`.

## 12b. PUBLIC sobre el esquema `test`
- MariaDB 11.8 puede conceder privilegios a `PUBLIC` sobre `test`. Es una concesión del servidor, no de la plataforma.
- `detectarPublicSobreTest` (solo lectura) lista los grants y devuelve `REVOKE` como texto SUGERIDO, nunca ejecutado (`ejecutaCambios: false`). La decisión es del administrador.
- Pruebas: `src/lib/hostinger/compat-mariadb-windows.test.ts` (incluye guarda de que el módulo no ejecuta consultas).
