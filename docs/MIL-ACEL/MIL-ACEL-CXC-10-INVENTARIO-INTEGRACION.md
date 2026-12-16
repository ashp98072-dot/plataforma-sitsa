# MIL-ACEL-CXC-10 — Inventario para integración selectiva

Corte inventariado: c9f2e7239a977526314a9a2a2a78167425e823bd.
Base común con a2916f9a3b5a07750bc59131757e25641ac01665: 6f67ca51e50f4bf96db4324b6b6d562f49216d06.

Este inventario identifica los cambios de CxC respecto a la base común; no constituye una lista segura de reemplazos de la rama de Claude. Comparar cada archivo con la cabeza de destino. M significa modificado, A nuevo y D eliminado.

## Dependencias y orden

1. Comparar primero los contratos y migraciones SQL exclusivamente de laboratorio, junto con sus dependencias de autorización B1, motor contable y esquemas oficiales.
2. Conciliar manualmente los archivos compartidos de Tesorería: nucleo.ts, contabilizacion.ts, desembolsos.ts y cheques.ts. Conservar el puerto obligatorio de CxP y sus pruebas de fallo cerrado; no sustituir el escritor completo de CxP.
3. Incorporar los puertos transaccionales de Facturación para notas y los escritores propietarios de CxC. Compartir conexión y transacción y preservar los reintentos completos ante conflictos.
4. Incorporar el puerto de cartera abierta, sin fabricar facturas fiscales ni asientos de apertura. Su consulta solo representa saldos iniciales: cobros y aplicaciones sobre documentos migrados siguen pendientes.
5. Ejecutar los siete jobs de CxC, las pruebas de vínculos CxP y los recorridos conjuntos con la cabeza final de integración. No aplicar SQL a bases reales.

Conflictos conocidos: las lecturas históricas de Facturación aún no incorporan transversalmente los ajustes de notas; el contrato de migración todavía no conecta operaciones posteriores; los escenarios HTTP y de coexistencia con pagos reales de proveedor requieren acreditación adicional.

Contratos: MIL-ACEL-19-01 (desembolsos), MIL-ACEL-18-01 (notas), MIL-ACEL-17-01 y MIL-ACEL-CXC-09-PUERTO-ABIERTOS (migración). A+B1 permanece NO APROBADO.

## Archivos respecto a la base común

```text
A	.github/workflows/mil-acel-cxc.yml
A	docs/MIL-ACEL/MIL-ACEL-CXC-03-CONTRATO-EMISION-BORRADOR.md
A	docs/MIL-ACEL/MIL-ACEL-CXC-03-MATRIZ-Y-COORDINACION.md
A	docs/MIL-ACEL/MIL-ACEL-CXC-04-CONTRATO-DEVOLUCION-ANTICIPO.md
A	docs/MIL-ACEL/MIL-ACEL-CXC-09-PUERTO-ABIERTOS.md
A	docs/MIL-CXC-CONTRATO-CONDICIONES-LAB.md
M	scripts/ci/mil-cont05d/navegador.mjs
A	sql/lab-2026-12-notas-fiscales-migrate.sql
A	sql/mil-cxc-abiertos-neutros-lab.sql
A	sql/mil-cxc-condiciones-idempotencia-lab.sql
A	sql/mil-cxc-condiciones-lab.sql
A	sql/mil-cxc-devolucion-reserva-lab.sql
A	sql/mil-cxc-efectos-notas-lab.sql
A	sql/mil-cxc-emision-vencimiento-lab.sql
M	src/app/api/empresas/[slug]/contabilidad/cxc/anticipos-lab/route.test.ts
M	src/app/api/empresas/[slug]/contabilidad/cxc/anticipos-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/antiguedad/route.test.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/antiguedad/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/condiciones-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/estado-cuenta-lab/route.test.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/estado-cuenta-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/vencimientos-lab/route.test.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/vencimientos-lab/route.ts
A	src/components/contabilidad/cxc-antiguedad.tsx
M	src/components/contabilidad/cxc-client.tsx
A	src/components/contabilidad/cxc-condiciones-lab.tsx
A	src/components/contabilidad/cxc-estado-cuenta-lab.tsx
A	src/lib/contabilidad/cxc/abiertos-neutros-lab.ts
A	src/lib/contabilidad/cxc/ajustes-notas-lab.ts
A	src/lib/contabilidad/cxc/cobro-integrado.db.test.ts
M	src/lib/contabilidad/cxc/cobros-http.ts
A	src/lib/contabilidad/cxc/condiciones.db.test.ts
A	src/lib/contabilidad/cxc/condiciones.test.ts
A	src/lib/contabilidad/cxc/condiciones.ts
A	src/lib/contabilidad/cxc/devolucion-integrada-lab.ts
A	src/lib/contabilidad/cxc/devolucion-reserva-lab.ts
A	src/lib/contabilidad/cxc/efectos-notas-lab.ts
A	src/lib/contabilidad/cxc/estado-cuenta-excel.ts
A	src/lib/contabilidad/cxc/estado-cuenta-lab.ts
A	src/lib/contabilidad/cxc/vencimientos-excel.ts
A	src/lib/contabilidad/cxp/reversa-vinculada.ts
A	src/lib/contabilidad/reportes/estados-lab-linux.db.test.ts
M	src/lib/contabilidad/reportes/estados-lab.ts
M	src/lib/facturacion/anticipos-lab.ts
A	src/lib/facturacion/anticipos-protocolo.db.test.ts
M	src/lib/facturacion/aplicaciones-anticipo-lab.ts
M	src/lib/facturacion/cobros.test.ts
M	src/lib/facturacion/cobros.ts
A	src/lib/facturacion/notas-fiscales-lab.ts
M	src/lib/tesoreria/cheques.ts
A	src/lib/tesoreria/conciliacion-ingresos.db.test.ts
A	src/lib/tesoreria/conciliacion-ingresos.ts
M	src/lib/tesoreria/conciliacion.ts
M	src/lib/tesoreria/contabilizacion.ts
A	src/lib/tesoreria/desembolsos-origen.ts
A	src/lib/tesoreria/desembolsos-origenes.ts
M	src/lib/tesoreria/desembolsos.ts
A	src/lib/tesoreria/ingresos-clientes.db.test.ts
A	src/lib/tesoreria/ingresos-origenes.ts
A	src/lib/tesoreria/ingresos.ts
M	src/lib/tesoreria/nucleo.ts
A	src/lib/tesoreria/puertos-vinculos-fallo-cerrado.db.test.ts
A	src/lib/tesoreria/puertos-vinculos.ts
A	src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql
A	src/lib/tesoreria/sql/tes-t7-ingresos-clientes-laboratorio.sql
A	src/lib/tesoreria/sql/tes-t8-desembolsos-origen-laboratorio.sql
```
