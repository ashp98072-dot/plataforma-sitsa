# REP-SEM-07-02 — Coordinación con el proveedor de autorización fiscal de Milenium (Codex)

Estado: **integración de laboratorio en la rama `claude/reportes-integracion-milenium` (REP-SEM-09; ver `REP-SEM-08-01`); producción sin integrar y A+B1 NO APROBADO.** No se tocó la rama de Codex (CxC monetaria; proveedor fiscal centralizado A+B1) ni PriceSmart. Se revisa en conjunto cuando Codex lo indique; las funciones independientes de Milenium irán en una rama exclusiva con contratos compatibles.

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

---

## 5. Protocolo transaccional y F6 (2026-12-12)

- **Firma compatible**: `ProveedorFiscalTx.autorizadoTx(c, empresa, entidad, usuario)` replica `autorizacionFiscalLabTx` (transacción abierta por el llamador, bloqueo `FOR UPDATE` de la fila de autorización). Producción usa un proveedor que **deniega todo** (`NO_INTEGRADO`) hasta la integración real; ninguna rama de Codex fue modificada.
- **Contratos propuestos, pendientes de revisión conjunta**: `entidadAcreditadaTx(c, empresa, entidad)` y `atribucionViajesTx(c, empresa, planIds)` (entidad fiscal atribuida por viaje; `null` = sin atribución). Si el mecanismo publicado de Codex difiere, solo cambia el adaptador, no el servicio.
- **Acciones nuevas en el puerto de Reportes**: `enviar_revision`, `revisar_reportes`, `aprobar_reportes`, `anular_aprobados`, `autorizar_ajustes`, `configurar_politica` (formato de laboratorio `…[:W][:R][:V][:N][:J][:C]`). Todas con alcance por entidad; las que tocan importes exigen `ver_tarifas`.
- **Huella**: la atribución fiscal de cada viaje y la configuración económica relevante (plantilla y versión, IVA, modo de cálculo, tarifa y moneda) forman parte de la huella aprobada; si cambian, la integridad aparece como DIFIERE.
- **Pendiente**: revisión del protocolo transaccional compartido (orden de bloqueos reporte → autorización → atribución) y de los contratos de atribución publicados.

## 6. Punto de control de Codex `71ade2ac` (2026-12-12)
Se leyó (solo lectura) `COORDINACION-REPORTES-CHECKPOINT.md`. Reportes adopta el orden común viajes → cabecera en todas las operaciones de F6 y documenta en `REP-SEM-08-01` las operaciones de F3/F4 que aún requieren adaptación y las pruebas de concurrencia cruzada pendientes. No se implementa proveedor fiscal propio ni se duplica el helper transaccional; `ProveedorFiscalTx` sigue siendo un contrato sintético con denegación por defecto.
