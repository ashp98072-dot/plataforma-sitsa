# REP-SEM-08-02 — Rama de integración de laboratorio Reportes ↔ Milenium

Referencias exactas: Reportes `5de2ec3a64c1e8fc100bf807934fb0bd3e6a006b` (rama `claude/reportes-semanales-auditoria`) + Milenium `907bf7d88d025ce900913e45a358d5c83bd7a797` (rama de Codex, **no modificada**), fusión limpia sin conflictos. Experimental; no habilita producción, no hace merge a main, no ejecuta migraciones reales; PriceSmart intacto.

Contenido añadido sobre la fusión (solo en esta rama):
- `src/lib/reportes-semanales/fiscal-milenium-lab.ts`: adaptador del puerto transaccional de Reportes a `autorizarFiscalB1Tx` y `tms_planes_viaje.entidad_fiscal_id` de Codex. No es otro proveedor ni otro helper; **no** se conecta a `resolverProveedorFiscal` (producción sigue bloqueada).
- `src/lib/reportes-semanales/integracion-milenium.db.test.ts`: prueba conjunta en MariaDB desechable con esquema real de main + modelo Reportes + las cuatro migraciones fiscales de Milenium, usando `conTransaccionFiscal` y `asignarEntidadFiscalViaje` reales: atribución real decide crear/incorporar; Codex rechaza reclasificar con línea vigente; carrera «reclasificación en curso ⇒ Reportes espera y rechaza»; carrera inversa coherente en cualquier orden.

Estado: 4/4 en MariaDB 10.11 local (arnés de Reportes); **falta ejecutarlas en MariaDB 11.8.9** (workflow conjunto) y sustituir el cuerpo transaccional de las operaciones de Reportes por `conTransaccionFiscal` (TX-01C). Ver `REP-SEM-08-01` §6.

Reproducir: `REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=<socket> npx vitest run src/lib/reportes-semanales/integracion-milenium.db.test.ts`.
