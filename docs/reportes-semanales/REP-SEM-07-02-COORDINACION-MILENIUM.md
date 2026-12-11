# REP-SEM-07-02 — Coordinación con el proveedor de autorización fiscal de Milenium (Codex)

Estado: **propuesta de contrato, sin integrar.** No se tocó la rama de Codex (CxC monetaria; proveedor fiscal centralizado A+B1) ni PriceSmart. Se revisa en conjunto cuando Codex lo indique; las funciones independientes de Milenium irán en una rama exclusiva con contratos compatibles.

## 1. Acciones que Reportes semanales agrega al puerto `PuertoAutorizacionRepSem` (F5)
| Acción | Habilita | Requisitos |
|---|---|---|
| `exportar_reportes` | Descargar el Excel **para el cliente** de un reporte (contiene importes) | Permiso EXPRESO + `ver_tarifas` + autorización fiscal por entidad. No se infiere de `ver_reportes` |
| `configurar_plantillas` | Cambiar columnas y formato de exportación por cliente (con motivo, historial) | Permiso EXPRESO + `ver_tarifas`; se deniega a concesiones de solo lectura |
- **Exportación de uso interno** (hoja de conciliación con calculado/ajustado/final): `exportar_reportes` **y** `ajustar_montos` (existente, F4c).
- Acciones de F6/F7 **propuestas** (no implementadas): `aprobar_reportes`, `anular_reportes_aprobados`, `facturar_reportes`.
- Producción sigue con `puertoBloqueado`: toda acción responde `NO_INTEGRADO` (deniega) hasta integrar.

## 2. Reglas de alcance que el proveedor debe respetar (para evitar accesos cruzados)
1. **Intersección de entidades**: cuando una operación exige varias acciones, el alcance efectivo es la **intersección** de las entidades que cada acción autoriza; vacía ⇒ 403 y no se invoca al servicio (`http-actor.ts`, `actorInterseccion`). Un permiso sobre la entidad A y otro sobre la B no concede nada.
2. **Entidad concreta**: toda decisión con `entidadId` debe devolver `entidadIds` que **incluya** esa entidad; los indicadores de la interfaz (qué botones mostrar) se calculan sobre la entidad **del reporte**, no sobre «alguna» del usuario.
3. **Catálogo por cliente**: el acceso económico (tarifas, economía, exportación, historial) exige autorización sobre **todas** las entidades vinculadas a plantillas BORRADOR/VIGENTE del cliente (`clienteAutorizado`); con una de dos entidades ⇒ 404.
4. La empresa, el usuario y las entidades salen de la **sesión**, nunca del cuerpo ni de la URL.

## 3. Qué NO cambia
- Sin variables de entorno, credenciales, hosting ni servicios externos nuevos. Sin migraciones en bases reales.
- Los SQL aditivos (`REP-SEM-06-001/002/003`) se prueban solo en bases desechables `rep_sem_arnes_<12hex>` y **no se aplican** a ninguna base real sin autorización.
- Los datos de Milenium/CxC no se leen ni se escriben desde Reportes semanales.

## 4. Pendiente de la revisión conjunta
Mapeo de los permisos nuevos a roles reales; semántica de «autorización fiscal individual vigente» por entidad; contrato de importes decimales/redondeo con CxC antes de F7.
