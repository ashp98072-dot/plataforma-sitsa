# NOVALVION — OPERACIONES ACEL-2027 — BLOQUE 03

Rama `claude/novalvion-operaciones-acel-2027`. Candidato congelado `791eec50` intacto. A+B1 sigue **NO APROBADO**.
Estado de cada punto: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (MariaDB real local, pruebas unitarias, `tsc`); Playwright y CI se registran abajo. Nada está PROBADO por personas ni APROBADO PARA PRODUCCIÓN.

## P0 — Seguridad e integridad
- `ver_tarifas` se aplica ahora también a: trazabilidad (pasos, facturas, cobrado, saldos), controles de consistencia (importes y ids de documentos), lista de reportes y su CSV (importes aprobado/facturado = null por entidad sin permiso) y el seguimiento/Centro de control. `montos`: COMPLETOS | PARCIALES | NINGUNO.
- Documentos de entidades no autorizadas (factura, cobro, solicitud): no se revelan id, número, referencia ni importe; solo se cuentan (`vinculosFueraDeAlcance`). Los controles enmascaran el id del documento ajeno.
- Seguimiento: una fila por viaje (última línea vigente y última factura no anulada **de entidades en alcance**), sin multiplicar viajes, servicios ni importes con facturas históricas, anuladas o con varios vínculos. Hallazgo corregido durante la verificación: el seguimiento sumaba una factura cuya entidad estaba fuera del alcance; la prueba negativa lo detectó y se cerró.
- Efecto conocido: si la factura de un viaje pertenece a una entidad fuera del alcance de la persona, ese viaje aparece como «aprobado sin facturar» para ella (no se le revela la factura); el control correspondiente lo señala a quien sí tiene alcance.

## P1 — Consistencia financiera
- `saldo-cxc.ts`: saldos por factura con las **mismas expresiones que la antigüedad de CxC** (`SQL_COBRADO` = `fact_pagos` legados + aplicaciones de cobros vigentes, anticipos, notas, compensaciones).
- Trazabilidad incorpora los pagos legados (`PAGO_LEGADO`) sin duplicar; `facturas[]` distingue saldo de factura (total − cobrado) y saldo de cartera (− anticipos − notas − compensaciones).
- Cobrado agrupado por moneda de la FACTURA; un cobro en otra moneda se señala (`COBRO_MONEDA_DISTINTA`), no se mezcla.
- Cobro de factura multiviaje: no se reparte entre viajes (no hay regla aprobada); `NO_ATRIBUIBLE_MULTIVIAJE`.
- Facturas con viajes de otros períodos: `conViajesOtroPeriodo` y `otrosPeriodos` por moneda, con advertencia en la pantalla.
- Fecha de corte solo afecta la antigüedad (el saldo es el vigente, como CxC). Filtro de moneda excluye la factura completa.
- Prueba de coherencia con la antigüedad de CxC (`saldoPendiente`) tras inyectar un pago legado.

## P1 — Centro de control operativo
`GET …/reportes-semanales/seguimiento?vista=control` y pestaña inicial «Centro de control». Siete indicadores, cada uno con enlace al documento/pantalla responsable, reutilizando las consultas existentes: viajes pendientes de ejecución, ejecutados sin reportar, reportes pendientes de revisión/autorización, aprobados sin facturar, facturas pendientes de certificación, cartera pendiente de cobro (cohorte del período; la cartera completa está en CxC) e inconsistencias. Sin indicadores, plazos ni políticas nuevos. Sin `ver_tarifas` no se muestra ningún importe.

## Evidencia
- MariaDB real local: `recorridos-consolidados.db.test.ts` 122 passed | 3 skipped (omisiones por diseño). Nuevas aserciones: gating por permiso, factura de otra entidad, pago legado, coherencia con CxC, viaje sin multiplicación, filtro de moneda, Centro de control (coherencia con vistas enlazadas, sin permiso, otra entidad, otra empresa).
- Unitarias `src/lib/reportes-semanales` 259 passed; `src/lib/hostinger` 91 passed; `tsc --noEmit` limpio.
- Playwright F8: I46–I49 nuevas (Centro de control UI/API, lector sin importes, aislamiento entre empresas); I44/I45 ajustadas a la pestaña. Guion de aceptación: 813 pasos.

## Pendientes reales
- No existe regla aprobada para repartir cobros entre los viajes de una factura multiviaje.
- La cartera del Centro de control es de la cohorte del período; la cartera completa vive en CxC.
- Pruebas humanas y medición de capacidad de producción pendientes. IVA/redondeo, D-1…D-6, N-1…N-5 y emisión fiscal real siguen bloqueados.

## CI (código `69d7e594`)
- Integración amplia **15/16** (run 52532225767): solo `historial-completo-compras` rojo, por diseño (sin excepciones).
- Homologación Hostinger 52532234341, CxC 52532230019 y paquete 52532239252: verdes (Playwright F8 con I44–I49 incluido en el recorrido integrado).
