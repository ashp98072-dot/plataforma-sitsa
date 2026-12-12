# REP-SEM-08-02 — Rama de integración de laboratorio Reportes ↔ Milenium

Rama `claude/reportes-integracion-milenium`. Ascendencia exacta: Reportes `1db1b880cb979377b164460a3f73f1f80475d6fe` (rama `claude/reportes-semanales-auditoria`) + Milenium `c560c73dbd6a917a83d8577ce4edc329a0adb939` (rama de Codex, **no modificada**; fusiones sin conflictos desde `907bf7d8…`). Experimental: no habilita producción, no hace merge a main, no ejecuta migraciones reales; PriceSmart y el PR #719 intactos. **A+B1 permanece NO APROBADO.**

Contenido propio de esta rama:
- `fiscal-milenium-lab.ts`: adaptador del puerto de Reportes sobre las primitivas publicadas por Codex (`conTransaccionFiscal`, `autorizarFiscalB1Tx`, `bloquearEstadoReportesFiscalTx`, `tms_planes_viaje.entidad_fiscal_id`). No es otro proveedor ni otro helper; **no** está conectado a `resolverProveedorFiscal` (producción sigue bloqueada).
- `protocolo-viajes.ts › viaFiscal`: las siete operaciones de escritura corren dentro del helper compartido (una conexión, sin anidar) cuando el proveedor lo ofrece.
- `integracion-milenium.db.test.ts` (7) e `integracion-milenium-aprobacion.db.test.ts` (7): pruebas conjuntas con esquemas reales.
- Workflow `rep-sem-mariadb.yml` ampliado a esta rama (MariaDB 11.8.9, módulo completo, 234 mutaciones + base).

Estado de verificación: ver `REP-SEM-09-01-CIERRE-F6.md`. Reproducir localmente: `REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=<socket> npx vitest run src/lib/reportes-semanales --no-file-parallelism`.
