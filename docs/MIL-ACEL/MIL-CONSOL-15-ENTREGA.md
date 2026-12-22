# MIL-CONSOL-15 — Cierre de brechas técnicas e integración financiera (entrega parcial)

Rama `claude/milenium-consolidacion-lab`. SHA de partida funcional `02a1aa44`, documental `c45e76be`. Laboratorio sintético; sin merge a main, despliegues, migración, DBF, históricos, proveedores reales ni cambios a PriceSmart. **A+B1 permanece NO APROBADO; nada APROBADO PARA PRODUCCIÓN.**

## Hecho
- **P0-A**: CI de `c45e76be` verificado (CxC verde); advertencia ESLint pendiente eliminada; precisión documental de B05 (generar borrador NO asienta; la aprobación independiente sí asienta). Commit `fe1cca7c`.
- **P0-B** (PROBADO en navegador de laboratorio): E11 reescrito para recorrerse desde pantallas (registro, custodia, consignación, acreditación por otra persona, cobro, conciliación, desconciliación, anulación y restauración exacta de saldos); E07 con `MIL_CXC_NOTAS_CONTABLES_LAB` (efecto contable, Mayor Clientes, reverso autorizado, idempotencia). Pasos de navegador corregidos tras fallos del CI hasta `5dd24c99` (verde).
- **P0-C** (A14/A15/R03): políticas sintéticas versionadas (`sql/mil-politicas-autorizacion-lab.sql`, `politicas-autorizacion-lab.ts`, panel «Políticas de autorización», rutas `operaciones/politicas-autorizacion`). Por entidad/operación (B14, F06, C02)/rango de importes exigen 2 o 3 autorizaciones distintas; solo añaden requisitos (mínimo A15 intacto, sin conceder permisos); activación por A15 `A14_POLITICA_AUTORIZAR` de otra persona; validación al ejecutar dentro de la misma transacción; historial inmutable; revocación; solape de rango rechazado; diagnóstico `AUTORIZADORES_INSUFICIENTES`; esquemas sin la tabla no exigen nada. Pruebas MariaDB locales: suite consolidada 66 pasadas + 1 omitida (tsc 0, ESLint limpio). Defecto corregido: `cxp-mariadb` fallaba en esquema restringido (`610ce412`).
- **P0-E**: se verificó que el recorrido viaje→reporte semanal→revisión/aprobación independiente→factura borrador idempotente→certificación simulada→emisión/CxC→cobro→conciliación→Mayor ya existe y pasa en la prueba consolidada (sin duplicar facturación ni viajes entre reportes, aislamiento por empresa). No se rehizo Reportes Semanales.
- **Matriz**: bloque CONSOL-15 (evidencia A14/A15/R03, sin cambio de clase) y CSV/XLSX regenerados.

## NO hecho (bloqueos reales / pendiente)
- **P0-D**: no se integró J01/J04/J05 con fondos de TMS/Tesorería/Contabilidad: no existe contrato contable sintético seguro (cuentas, tratamiento de diferencias de arqueo = decisión de negocio); no se crearon auxiliares ni desembolsos paralelos. Bloque conservado.
- **P0-E** en pantalla (Playwright) y anulación/reverso tras facturar: pendientes.
- **P1** (A09, H12, D04 UI, K01/K02/M01): no iniciados por falta de tiempo/CI.
- Defectos hallados y corregidos por el CI: 92 sin edición en P0-C; la ruta de ajustes perdía `autorizacionId ?? 0` y enviaba adicionales `0` (defecto real, `e1d280d2`); selector de la fila del cobro; carrera al registrar cheque; doble cobro E11 (fila ya cobrada).

## Estado de verificación
**CI de `5dd24c99` (SHA funcional): «MIL integración amplia» 12/12 jobs verdes y «MIL-ACEL CxC» verde**, incluidos los 5 grupos de navegador (contab, tesorería, facturación, cxp, consol11). PROBADO en navegador de laboratorio: E11 completo desde pantallas, E07 con efecto contable de notas y P0-C. VERIFICADO TÉCNICAMENTE: tsc, ESLint, Vitest MariaDB. APROBADO PARA PRODUCCIÓN: nada; A+B1 NO APROBADO.
