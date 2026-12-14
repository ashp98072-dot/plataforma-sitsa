# REP-SEM-05-01 — Contrato de autorización fiscal para Reportes Semanales

Estado: **PROPUESTA TÉCNICA para coordinar con Milenium/Novalvion.** No se ha modificado ninguna rama de Codex ni ningún código de contabilidad/facturación. Producción sigue **bloqueada** (el puerto real devuelve `NO_INTEGRADO`).

## 1. Qué se necesita y por qué
Reportes Semanales prepara información que luego alimenta facturación. Por eso el acceso no puede depender del rol (`Admin` no basta), de una variable de entorno ni del nombre de la base de datos. Hace falta una **autorización fiscal individual** por **usuario + empresa + entidad fiscal**, revocable y verificable en el servidor.

## 2. Contrato (interfaz ya implementada del lado de Reportes Semanales)
`src/lib/reportes-semanales/autorizacion.ts` define `PuertoAutorizacionRepSem.autorizar(solicitud)`:

| Entrada | Significado |
|---|---|
| `usuarioId`, `rol`, `empresaId` | Siempre de la **sesión** del servidor, nunca del cliente. |
| `accion` | `ver_viajes` (consulta de Programación), `ver_reportes` (lista/detalle de borradores), `gestionar_borradores` (crear/editar/retirar). |
| `entidadId?` | Entidad fiscal concreta; si falta, se devuelven **todas** las que el usuario puede gestionar. |

Salida: `{ permitido: true, entidadIds }` o `{ permitido: false, motivo }` con motivos `NO_INTEGRADO`, `SIN_PERMISO_EXPLICITO`, `SIN_AUTORIZACION_FISCAL`, `SIN_AUTORIZACION_ENTIDAD`, `AUTORIZACION_REVOCADA`, `SOLO_LECTURA`.

Reglas que el proveedor real debe cumplir:
1. **Falla cerrado**: cualquier error, tiempo agotado o dato ausente ⇒ denegar.
2. **Revocación efectiva de inmediato**: sin cachés de autorización con vigencia mayor a la de una petición.
3. **Aislamiento**: una autorización de la empresa A no vale en B; una entidad no concedida no aparece ni como dato ni en conteos.
4. **Sin excepción por rol**: `Admin` también necesita concesión explícita.
5. La concesión de `gestionar_borradores` es distinta de `ver_reportes` (solo lectura posible).
6. El puerto **no ensancha** el alcance: si se pide una entidad concreta, solo puede responder por ella.

## 3. Datos que Milenium debe confirmar / proveer (pendiente de acuerdo)
- ¿Dónde vive hoy la relación usuario ↔ entidad fiscal (tabla/función) y quién la administra?
- Campos mínimos: `usuario_id`, `empresa_id`, `entidad_id`, vigencia (desde/hasta), `revocada_en`, nivel (`ver`/`gestionar`).
- Ruta de auditoría: ¿quién concede/revoca y dónde queda el registro?
- Si el contrato fiscal de Milenium ya impone separación de funciones (quién crea ≠ quién aprueba), debe reflejarse en F4 (aprobación), no en F3.

**Acción acordada:** Reportes Semanales publica este contrato; Milenium decide el proveedor real y lo conecta reemplazando únicamente `puertoBloqueado` (el puerto de producción) en `autorizacion.ts`. Nada de Codex se toca desde esta rama.

## 4. Qué está probado en laboratorio (proveedor sintético)
- Concesión por usuario + empresa + entidad; entidad no concedida ⇒ 403; revocación total y por entidad (`autorizacion.test.ts`, 32 pruebas).
- Un **laboratorio** solo se activa con prueba de identidad de base desechable: `REP_SEM_LABORATORIO=SI` **y** `NODE_ENV≠production` **y** `DB_NAME` con forma `rep_sem_arnes_<12 hex>` **y** `REP_SEM_LAB_TOKEN` igual al token de la fila única de `rep_arnes_identidad`. La bandera sola, el nombre solo o `isSandbox` **no** bastan (pruebas y mutación F13).
- De extremo a extremo en Chrome real: admin sin autorización fiscal ⇒ pantalla bloqueada y API 403; entidad no autorizada no se ofrece y se rechaza en el servidor; reporte de entidad ajena ⇒ 404 indistinguible de inexistente.

## 5. Qué NO está probado
Ningún proveedor real; ninguna conexión con datos fiscales reales; no hay rotación/expiración de concesiones reales.
