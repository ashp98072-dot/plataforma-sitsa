# Homologación externa PriceSmart (pruebas conjuntas) — índice

Estado: **PREPARADA, sin sandbox desplegado, sin credenciales**. D13 y las decisiones D02/D06/D07/D08/D09 siguen **pendientes**. Runtime `DISABLED`, interruptor `OFF`.

| Entregable | Archivo |
|---|---|
| OpenAPI 3.1 del contrato recibido | `openapi.pricesmart.json` |
| Documentación técnica externa | `DOCUMENTACION-TECNICA.md` |
| Colección Postman exclusiva para PriceSmart (18 requests, solo las 3 rutas del contrato) | `postman_collection.pricesmart.json` |
| Environment sin secretos | `postman_environment.pricesmart.json` |
| Matriz de homologación | `MATRIZ-HOMOLOGACION.md` |
| Preparación del sandbox Oracle ARM64 (instancia existente `pricesmart-sandbox`) | `SANDBOX-ORACLE-ARM64.md` |
| Verificación de la instancia Oracle desde Windows (SSH, solo lectura, PowerShell 5.1) y F0–F3 | `ORACLE-VERIFICACION-WINDOWS.md` |
| Diseño independiente de la API de los 11 KPI | `KPI-API-DISENO.md` |

Niveles de avance (N0 coordinación → N4 aprobación productiva): `MATRIZ-HOMOLOGACION.md` §3; **D13 no impide N0–N3**, solo N4. **H29 (conexiones MariaDB)** bloquea N2 (exposición externa y homologación ejecutable) hasta cerrar la estabilidad prolongada: `contrato-recibido/API-16-H29-CAUSA-RAIZ.md`.

Verificación automática: `src/lib/integrations/pricesmart/lab-demo/homologacion-externa.test.ts` (ata el OpenAPI y la colección al esquema del código; sin secretos ni rutas internas) y `scripts/ci/pricesmart-demo/homologacion-externa.e2e.ts` (HX.1: ejecuta la colección con un ejecutor mínimo contra la app real y MariaDB 11.8.9 desechable; HX.2: aislamiento entre empresas; HX.3: la misma colección con **Newman 6.2.3**, el ejecutor oficial de Postman, mediante `scripts/ci/pricesmart-demo/newman-lab.mjs`). Los documentos anteriores (`api25/`, `api12/`) se conservan: el OpenAPI de api25 describe el contrato de laboratorio `lab-demo-1`; este describe el contrato recibido. **El contrato recibido y las decisiones pendientes se mantienen separados**: lo pendiente está marcado en cada documento.
