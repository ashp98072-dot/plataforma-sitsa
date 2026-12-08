# Homologación externa PriceSmart (pruebas conjuntas) — índice

Estado: **PREPARADA, sin sandbox desplegado, sin credenciales**. D13 y las decisiones D02/D06/D07/D08/D09 siguen **pendientes**. Runtime `DISABLED`, interruptor `OFF`.

| Entregable | Archivo |
|---|---|
| OpenAPI 3.1 del contrato recibido | `openapi.pricesmart.json` |
| Documentación técnica externa | `DOCUMENTACION-TECNICA.md` |
| Colección Postman exclusiva para PriceSmart (18 requests, solo las 3 rutas del contrato) | `postman_collection.pricesmart.json` |
| Environment sin secretos | `postman_environment.pricesmart.json` |
| Matriz de homologación | `MATRIZ-HOMOLOGACION.md` |
| Preparación del sandbox Oracle ARM64 | `SANDBOX-ORACLE-ARM64.md` |
| Diseño independiente de la API de los 11 KPI | `KPI-API-DISENO.md` |

Verificación automática: `src/lib/integrations/pricesmart/lab-demo/homologacion-externa.test.ts` (ata el OpenAPI y la colección al esquema del código; sin secretos ni rutas internas) y `scripts/ci/pricesmart-demo/homologacion-externa.e2e.ts` (ejecuta la colección contra la app real y MariaDB 11.8.9 desechable). Los documentos anteriores (`api25/`, `api12/`) se conservan: el OpenAPI de api25 describe el contrato de laboratorio `lab-demo-1`; este describe el contrato recibido. **El contrato recibido y las decisiones pendientes se mantienen separados**: lo pendiente está marcado en cada documento.
