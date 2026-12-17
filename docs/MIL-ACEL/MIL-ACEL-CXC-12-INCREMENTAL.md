# MIL-ACEL-CXC-12 — Entrega incremental para consolidación

Corte incorporado inicialmente: `f43aba8d398e524111aa23c75c3584f1dcae4758`. Corte inventariado: `e1ee5cb734c47868fe05c3f3a2155c023c562fd8`, CI `50074511422` satisfactorio en siete jobs. Comparación del destino: `claude/milenium-consolidacion-lab` observado en `ef0eba82676af9f17583c7e4fd679ce7c35eae7d`; puede avanzar, por lo que hay que volver a comparar antes de integrar. No se ha fusionado ninguna rama.

## Integración selectiva

- Los tres endpoints nuevos `abiertos-lab`, `devoluciones-lab` y `notas-lab`, los componentes CxC correspondientes y la prueba Excel son nuevos respecto al corte inicial. Conservar sus permisos, B1, transacciones y uso de los escritores existentes.
- `cxc-client`, el selector de cuenta bancaria de cobros y anticipos, estado de cuenta y Excel, consultas de cobros y antigüedad, y pruebas financieras son modificaciones compartidas: comparar y fusionar manualmente.
- El workflow consolidado ya agrega su propia rama como disparador. Preservarla al incorporar la instalación de Playwright y `PLAYWRIGHT_MODULE`; no sustituir el workflow consolidado por el de CxC.
- No hay SQL adicional en la diferencia desde `f43aba8d`; el manifiesto consolidado observado ya incluye `mil-cxc-abierto-anticipo-lab.sql`, el esquema de abiertos, notas y reserva. Reutilizar el instalador consolidado y mantener FK activas. Las definiciones oficiales FACT-1, FACT-2, FACT-3 y FACT-4 figuran en ese manifiesto. La coexistencia debe repetirse en la rama consolidada después de incorporar el incremento.
- La cuenta restringida y la guarda de laboratorio deben adaptarse al perfil consolidado de tres entornos, sin reemplazarlo. Mantener nueve casos de fallo cerrado CxP y el escritor propietario de proveedores.
- La prueba nueva `src/lib/contabilidad/cxc/consolidado-esquema.db.test.ts` se ejecuta con `CXC_CONSOLIDADO_CI=si` después del instalador consolidado y bajo la guarda auténtica y cuenta restringida compatibles con dicho entorno. Comprueba versión, claves foráneas activas, columnas y FK oficiales; no crea esquema ni sustituye las pruebas financieras conjuntas. Está preparada, pero aún no se ha ejecutado contra la base consolidada.
- A la cabeza observada del destino, el workflow de CxC presenta cambios en ambas ramas y requiere fusión manual. Los tres endpoints, los tres componentes nuevos, la prueba Excel, la prueba de esquema consolidado y este inventario no existen aún en el destino. Los restantes archivos del listado coinciden allí con el corte inicial; volver a comparar antes de incorporar.
- Cambio de contrato del estado de cuenta: `totales.anticiposDisponibles` pasa a incluir solo anticipos con ingreso acreditado; `anticiposCalculados` incluye los históricos sin evidencia, que se identifican en `anticiposNoAcreditados`. La pantalla y Excel separan ambos valores. Revisar consumidores del campo antes de integrar.
- En `bb480a75def311b13eac950dd50b534cdc4520b1`, `listarAnticiposLab` y su variante paginada marcan `acreditado` y devuelven disponible cero para registros sin ingreso acreditado. `aplicarAnticipoLab` y `reservarDevolucionLab` rechazan esos registros con `ANTICIPO_NO_ACREDITADO`; los ingresos integrados siguen requiriendo evidencia vigente de Tesorería. Comparar también `anticipos-lab.ts`, `aplicaciones-anticipo-lab.ts`, `devolucion-reserva-lab.ts` y las pruebas de protocolo y financieras antes de incorporar.

## Estado de requisitos

| Capacidad | Implementación laboratorio | Evidencia de integración | Navegador / política |
| --- | --- | --- | --- |
| Cobros bancarios y múltiples | Completa para los recorridos sintéticos acreditados | MariaDB con Tesorería, Mayor y rollback | Factura Q1000, cobro Q250, saldo Q750, conciliación, bloqueo y reversión desde Playwright y escritores reales; CI 50072989202 |
| Anticipos y aplicación a documento migrado | Completa para el caso sintético Q500/Q300 | CI 50061741022: Q200 disponibles, Q700 pendientes, Mayor e idempotencia | HTTP y Playwright con persistencia |
| Devolución de anticipo | Recorrido de laboratorio implementado | CI 50073845736: anticipo Q500, aplicación Q300, devolución Q100; Mayor tras liquidar: Bancos Q400, Clientes −Q300, tránsito Q0 y anticipos −Q100; disponible Q100 hasta reversión, luego Q200 | HTTP y Playwright con autorización por otro actor, emisión, conciliación, desconciliación y reversión; repetir coexistencia tras integración |
| Notas de crédito y débito | Efectos y reversiones de cartera en laboratorio | Pruebas MariaDB; el auxiliar cambia sin asiento contable | Aplicación y reversión en navegador, CI 50063481699; contrato contable y aprobación pendientes |
| Cartera, antigüedad y exportación | Saldos actuales de facturas incorporan notas, cobros y anticipos | CI 50072752188: caso Q550 compartido entre estado de cuenta, pendientes, cartera, antigüedad y exportaciones | Cartera migrada se consulta con identidad diferenciada; no afirmar saldo histórico |
| Estado de cuenta | Movimientos y saldos actuales con exportación | MariaDB y navegador de estado | Completar validación transversal y distinguir diferencia contra Mayor |

La política de contabilización de notas y la homologación empresarial siguen pendientes por separado de la implementación. A+B1 permanece NO APROBADO. No ejecutar migraciones reales ni certificar FEL.

## Archivos cambiados desde el corte inicial

```text
M	.github/workflows/mil-acel-cxc.yml
M	docs/MIL-ACEL/MIL-ACEL-CXC-10-INVENTARIO-INTEGRACION.md
A	docs/MIL-ACEL/MIL-ACEL-CXC-12-INCREMENTAL.md
M	scripts/ci/mil-cont05d/navegador.mjs
A	src/app/api/empresas/[slug]/contabilidad/cxc/abiertos-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/devoluciones-lab/route.ts
A	src/app/api/empresas/[slug]/contabilidad/cxc/notas-lab/route.ts
M	src/components/contabilidad/anticipos-cxc-lab.tsx
M	src/components/contabilidad/cobros-aplicados-panel.tsx
A	src/components/contabilidad/cxc-abiertos-lab.tsx
M	src/components/contabilidad/cxc-client.tsx
A	src/components/contabilidad/cxc-devoluciones-lab.tsx
M	src/components/contabilidad/cxc-estado-cuenta-lab.tsx
A	src/components/contabilidad/cxc-notas-lab.tsx
M	src/lib/contabilidad/cxc/ajustes-notas-lab.ts
M	src/lib/contabilidad/cxc/cobro-integrado.db.test.ts
M	src/lib/contabilidad/cxc/condiciones.db.test.ts
A	src/lib/contabilidad/cxc/consolidado-esquema.db.test.ts
M	src/lib/contabilidad/cxc/devolucion-reserva-lab.ts
A	src/lib/contabilidad/cxc/estado-cuenta-excel.test.ts
M	src/lib/contabilidad/cxc/estado-cuenta-excel.ts
M	src/lib/contabilidad/cxc/estado-cuenta-lab.ts
M	src/lib/facturacion/anticipos-lab.ts
M	src/lib/facturacion/anticipos-protocolo.db.test.ts
M	src/lib/facturacion/antiguedad-cxc.ts
M	src/lib/facturacion/aplicaciones-anticipo-lab.ts
M	src/lib/facturacion/cobros.ts
M	src/lib/facturacion/cuentas-por-cobrar-excel.ts
M	src/lib/facturacion/cuentas-por-cobrar-shared.test.ts
M	src/lib/facturacion/cuentas-por-cobrar-shared.ts
M	src/lib/facturacion/cuentas-por-cobrar.ts
```
