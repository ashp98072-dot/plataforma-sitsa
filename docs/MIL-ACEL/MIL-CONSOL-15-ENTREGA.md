# MIL-CONSOL-15 — Cierre de brechas técnicas e integración financiera (entrega parcial)

Rama `claude/milenium-consolidacion-lab`. SHA de partida funcional `02a1aa44`, documental `c45e76be`. Laboratorio sintético; sin merge a main, despliegues, migración, DBF, históricos, proveedores reales ni cambios a PriceSmart. **A+B1 permanece NO APROBADO; nada APROBADO PARA PRODUCCIÓN.**

## Hecho
- **P0-A**: CI de `c45e76be` verificado (CxC verde); advertencia ESLint pendiente eliminada; precisión documental de B05 (generar borrador NO asienta; la aprobación independiente sí asienta). Commit `fe1cca7c`.
- **P0-B** (IMPLEMENTADO + VERIFICADO TÉCNICAMENTE; navegador en corrección): E11 reescrito para recorrerse desde pantallas (registro, custodia, consignación, acreditación por otra persona, cobro, conciliación, desconciliación, anulación y restauración exacta de saldos); E07 con `MIL_CXC_NOTAS_CONTABLES_LAB` (efecto contable, Mayor Clientes, reverso autorizado, idempotencia). Primer CI (`43fcec7b`): contab verde; fallaron pasos nuevos (carrera al registrar cheque, doble cobro buscando una fila ya cobrada) → corregidos en `1e20719f`.
- **P0-C** (A14/A15/R03): políticas sintéticas versionadas (`sql/mil-politicas-autorizacion-lab.sql`, `politicas-autorizacion-lab.ts`, panel «Políticas de autorización», rutas `operaciones/politicas-autorizacion`). Por entidad/operación (B14, F06, C02)/rango de importes exigen 2 o 3 autorizaciones distintas; solo añaden requisitos (mínimo A15 intacto, sin conceder permisos); activación por A15 `A14_POLITICA_AUTORIZAR` de otra persona; validación al ejecutar dentro de la misma transacción; historial inmutable; revocación; solape de rango rechazado; diagnóstico `AUTORIZADORES_INSUFICIENTES`; esquemas sin la tabla no exigen nada. Pruebas MariaDB locales: suite consolidada 66 pasadas + 1 omitida (tsc 0, ESLint limpio). Defecto corregido: `cxp-mariadb` fallaba en esquema restringido (`610ce412`).
- **P0-E**: se verificó que el recorrido viaje→reporte semanal→revisión/aprobación independiente→factura borrador idempotente→certificación simulada→emisión/CxC→cobro→conciliación→Mayor ya existe y pasa en la prueba consolidada (sin duplicar facturación ni viajes entre reportes, aislamiento por empresa). No se rehizo Reportes Semanales.
- **Matriz**: bloque CONSOL-15 (evidencia A14/A15/R03, sin cambio de clase) y CSV/XLSX regenerados.

## NO hecho (bloqueos reales / pendiente)
- **P0-D**: no se integró J01/J04/J05 con fondos de TMS/Tesorería/Contabilidad: no existe contrato contable sintético seguro (cuentas, tratamiento de diferencias de arqueo = decisión de negocio); no se crearon auxiliares ni desembolsos paralelos. Bloque conservado.
- **P0-E** en pantalla (Playwright) y anulación/reverso tras facturar: pendientes.
- **P1** (A09, H12, D04 UI, K01/K02/M01): no iniciados por falta de tiempo/CI.
- Fallos del CI primario en consol11 (P0-C sin edición de 92, corregido) y facturación/tesorería (arriba) corregidos en `1e20719f`; su confirmación depende del CI en curso.

## Estado de verificación
IMPLEMENTADO: P0-B, P0-C. VERIFICADO TÉCNICAMENTE: tsc, ESLint, Vitest MariaDB local. PROBADO en navegador: solo lo que confirme el CI de `1e20719f` (ver resumen final). APROBADO PARA PRODUCCIÓN: nada.
