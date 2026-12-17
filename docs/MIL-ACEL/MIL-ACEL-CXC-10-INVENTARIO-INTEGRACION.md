# MIL-ACEL-CXC-11 — Inventario para integración selectiva

Corte inventariado: eeae5feef18084a2e24f19fc8bb078513d390382.
Base común con la línea de Claude: 6f67ca51e50f4bf96db4324b6b6d562f49216d06. La diferencia se calculó desde esa base hasta el corte indicado; este documento se incorpora en un commit posterior.

M = modificado, A = nuevo, D = eliminado. Comparar cada archivo contra la cabeza de destino: esta lista no autoriza reemplazos indiscriminados.

## Orden y dependencias

1. Comparar los contratos MIL-ACEL-17-01, 18-01, 19-01, 20-01 y MIL-ACEL-CXC-09-PUERTO-ABIERTOS con la cabeza de integración; conservar las identidades estables de migración.
2. Revisar SQL y dependencias de autorización B1, esquemas oficiales, motor contable y Tesorería. Aplicar los SQL únicamente en MariaDB desechable; no ejecutar migraciones reales.
3. Fusionar manualmente los cambios compartidos de Tesorería en nucleo.ts, contabilizacion.ts, desembolsos.ts y cheques.ts. Mantener el puerto obligatorio de CxP y los nueve casos de fallo cerrado.
4. Incorporar puertos transaccionales de Facturación para notas y escritores de CxC, preservando conexión compartida, orden de bloqueos y reintentos completos donde corresponda.
5. Para abiertos neutrales, instalar primero cxc_abiertos_neutros_lab y después cxc_abierto_cobro_lab. El cobro usa fact_cobros como identidad única de Tesorería y vínculo diferenciado al documento migrado; no fabrica facturas ni asientos de apertura.
6. Ejecutar los siete jobs y pruebas conjuntas sobre la cabeza final. La coexistencia con escritor real de pagos de proveedores y los recorridos HTTP de las funciones nuevas quedan pendientes.

## Matriz de evidencia

| Funcionalidad | Implementación | Pruebas técnicas | Navegador | Consolidada |
| --- | --- | --- | --- | --- |
| Cobro bancario sobre documento migrado | Parcial y reversión en laboratorio | MariaDB: Q1000 → Q750 → Q1000; ingreso, evento, bloqueo de reversión y aislamiento | Pendiente | Pendiente |
| Aplicación de anticipos a migrados | Escritor y reversión en laboratorio | MariaDB: Q1000 − Q300 = Q700; anticipo Q500 − Q300 = Q200; concurrencia y B1 | HTTP y Playwright con persistencia: CI 50061741022 | Pendiente integración selectiva |
| Consulta y estado de cuenta de migrados | Saldo actual por cobros y antigüedad | MariaDB | Pendiente | Pendiente |
| Notas en cartera | Escritores y estado de cuenta | MariaDB: Q1000 − Q250 − Q200 = Q550; reversión Q750 | Pendiente para notas | Pendiente: otras lecturas y escritores |
| Devolución bancaria de anticipo | Recorrido de laboratorio | MariaDB: reserva, emisión, conciliación, desconciliación y reversión | Pendiente | Pendiente coexistencia con CxP real |

A+B1 permanece NO APROBADO.

## Continuacion CxC: estado de validacion

- SHA publicado de aplicaciones a cartera migrada: f43aba8d398e524111aa23c75c3584f1dcae4758. CI 49905141984: siete jobs satisfactorios, incluyendo el caso financiero MariaDB.
- Las rutas y pantallas de abiertos, devoluciones y notas, los movimientos migrados en estado de cuenta y Excel y la prueba HTTP y Playwright están publicados. La corrección del recorrido está en eeae5feef18084a2e24f19fc8bb078513d390382: CI 50061741022 satisfactorio en siete jobs, con 21 pruebas financieras MariaDB y recorrido HTTP y Playwright de aplicación migrada. Las pantallas de devolución y notas aún requieren pruebas de navegador completas.
- ESLint general, comparacion con base comun sin cambios de configuracion: 61 errores en archivos sin cambios en esta rama (18 de esos errores estan en archivos de laboratorio o pruebas), 0 errores en archivos modificados de la rama; 103 advertencias, 17 en archivos modificados y 86 en archivos sin cambios. Estas categorias de laboratorio se superponen con la clasificacion por cambios.
- Siguen pendientes las lecturas transversales de Facturacion, los esquemas oficiales restantes y la coexistencia con el escritor real de CxP.

## Archivos respecto a la base común

```text
A	.github/workflows/mil-acel-cxc.yml
A	docs/MIL-ACEL/MIL-ACEL-CXC-03-CONTRATO-EMISION-BORRADOR.md
A	docs/MIL-ACEL/MIL-ACEL-CXC-03-MATRIZ-Y-COORDINACION.md
A	docs/MIL-ACEL/MIL-ACEL-CXC-04-CONTRATO-DEVOLUCION-ANTICIPO.md
A	docs/MIL-ACEL/MIL-ACEL-CXC-09-PUERTO-ABIERTOS.md
A	docs/MIL-ACEL/MIL-ACEL-CXC-10-INVENTARIO-INTEGRACION.md
A	docs/MIL-CXC-CONTRATO-CONDICIONES-LAB.md
M	scripts/ci/mil-cont05d/navegador.mjs
A	sql/lab-2026-12-notas-fiscales-migrate.sql
A	sql/mil-cxc-abierto-anticipo-lab.sql
A	sql/mil-cxc-abierto-cobro-lab.sql
A	sql/mil-cxc-abiertos-neutros-lab.sql
A	sql/mil-cxc-condiciones-idempotencia-lab.sql
A	sql/mil-cxc-condiciones-lab.sql
A	sql/mil-cxc-devolucion-reserva-lab.sql
A	sql/mil-cxc-efectos-notas-lab.sql
A	sql/mil-cxc-emision-vencimiento-lab.sql
A	src/app/api/empresas/[slug]/contabilidad/cxc/abiertos-lab/route.ts
M	src/app/api/empresas/[slug]/contabilidad/cxc/anticipos-lab/route.test.ts
M	src/app/api/empresas/[slug]/contabilidad/cxc/anticipos-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/antiguedad/route.test.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/antiguedad/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/condiciones-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/devoluciones-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/estado-cuenta-lab/route.test.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/estado-cuenta-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/notas-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/vencimientos-lab/route.test.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/vencimientos-lab/route.ts
M	src/components/contabilidad/anticipos-cxc-lab.tsx
M	src/components/contabilidad/cobros-aplicados-panel.tsx
A	src/components/contabilidad/cxc-abiertos-lab.tsx
A	src/components/contabilidad/cxc-antiguedad.tsx
M	src/components/contabilidad/cxc-client.tsx
A	src/components/contabilidad/cxc-condiciones-lab.tsx
A	src/components/contabilidad/cxc-devoluciones-lab.tsx
A	src/components/contabilidad/cxc-estado-cuenta-lab.tsx
A	src/components/contabilidad/cxc-notas-lab.tsx
A	src/lib/contabilidad/cxc/abiertos-neutros-lab.ts
A	src/lib/contabilidad/cxc/ajustes-notas-lab.ts
A	src/lib/contabilidad/cxc/anticipos-abiertos-lab.ts
A	src/lib/contabilidad/cxc/anticipos-migrados-saldo-lab.ts
A	src/lib/contabilidad/cxc/cobro-integrado.db.test.ts
A	src/lib/contabilidad/cxc/cobros-abiertos-lab.ts
M	src/lib/contabilidad/cxc/cobros-http.ts
A	src/lib/contabilidad/cxc/condiciones.db.test.ts
A	src/lib/contabilidad/cxc/condiciones.test.ts
A	src/lib/contabilidad/cxc/condiciones.ts
A	src/lib/contabilidad/cxc/devolucion-integrada-lab.ts
A	src/lib/contabilidad/cxc/devolucion-reserva-lab.ts
A	src/lib/contabilidad/cxc/efectos-notas-lab.ts
A	src/lib/contabilidad/cxc/estado-cuenta-excel.test.ts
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
M	tsconfig.json
```
