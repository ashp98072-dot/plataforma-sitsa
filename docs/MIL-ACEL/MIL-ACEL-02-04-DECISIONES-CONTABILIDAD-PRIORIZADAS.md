# MIL-ACEL-02-04 — Decisiones de Contabilidad: lista consolidada y priorizada

Reemplaza las listas dispersas (MIL-ACEL-01-08, MIL-TES-01 D-01…D-11, FEL-INFILE-DATOS-FALTANTES §A, BAN-Q01…Q10, CXP-Q08, PLA-Q13/Q14). Criterio de prioridad: **qué bloquea la ruta crítica y desde cuándo**. No se solicitan credenciales ni contraseñas. Cada respuesta debe quedar por escrito con fecha y responsable.

## Nivel 1 — Bloquean desarrollo en curso (responder esta semana)

| ID | Decisión | Qué desbloquea | Si no hay respuesta |
|---|---|---|---|
| DC-01 | ¿El valor de la tarifa de los viajes **incluye IVA**? ¿hay exentos? Redondeo y frases FEL por régimen | Mapeo FEL, póliza de venta, libros | Se mantiene IVA «incluido» solo en laboratorio |
| DC-02 | ¿Una línea por viaje? ¿qué texto lleva la descripción y la adenda? | DTO FEL, borradores desde Reportes (F7) | Bloqueado |
| DC-03 | Tipos de documento a emitir al inicio (cambiaria, NC, NA, especial) y reglas de refacturación y NC cuando hay pagos | FEL-4/5, CxC | Solo cambiaria |
| DC-04 | Fecha de corte y emisor piloto (propuesta: Mónaco) y criterio para marcar viajes ya facturados en Milenium | Piloto FEL, anti-doble facturación | Sin fecha no hay piloto |
| DC-05 | **Numeración**: ¿el cheque se numera al emitir o al preparar? Regla de voucher, póliza y anulaciones | Cierra la política provisional de T1 | Se opera con la política provisional de laboratorio |
| DC-06 | Segregación de funciones: ¿quién prepara, quién autoriza, quién emite, límite de segunda firma? | T2 | T2 no puede ser real |
| DC-07 | ¿Se opera en USD? ¿Quién publica la tasa y cómo se registran las diferencias? | CxC USD (ya existe), bancos, estados | CxC en USD queda sin contabilizar |

## Nivel 2 — Bloquean el modelo contable (antes de fin de año)

| ID | Decisión | Desbloquea |
|---|---|---|
| DC-08 | Catálogo definitivo por entidad (exportación de `co01`), jerarquía e imputabilidad | Migración de saldos, estados |
| DC-09 | Roles contables faltantes: ventas de bienes, compras, pagos, bancos, planilla (cuenta por rol y entidad) | Partidas automáticas |
| DC-10 | Clasificación de **balance y estado de resultados** y formato de cada reporte oficial | Estados financieros |
| DC-11 | ¿Centros de costo/proyecto en contabilidad? estructura | Reportes por centro, SKAS |
| DC-12 | Tratamiento contable de cobros: ¿cuándo se reconoce (confirmación bancaria, depósito)? ¿cuenta de tránsito? | `COBRO_CONFIRMADO` |
| DC-13 | Eventos de TMS/combustibles/canecas/viáticos que generan partida | Integración operativa |
| DC-14 | Cierre mensual y anual: responsable, lista de verificación, cuentas de resultado | Cierre y apertura 2027 |
| DC-15 | Historia contable: ¿migrar completa o solo saldos iniciales? | Plan de migración |

## Nivel 3 — Fiscales y operativos (antes de febrero)

| ID | Decisión |
|---|---|
| DC-16 | Libros de IVA: formato, resoluciones, ASISTE LIBROS vigente y un mes de referencia ya aceptado por la SAT |
| DC-17 | ¿Retención de IVA como agente? ¿Constancias de retención? |
| DC-18 | Papel de **SKAS** frente al módulo de planillas de NOVALVION y formato de importación |
| DC-19 | Autorización por entidad (#555): ¿qué usuarios ven qué entidades? |
| DC-20 | Plazo legal de conservación y archivo de XML/PDF e historial `f61` |

## Declaraciones de uso (sí/no por empresa; aceleran la decisión de diferir)
Activos fijos · inventarios y kárdex · presupuestos · proyectos · facturación recurrente · límite de crédito · cheques posfechados · contratos en cuotas · compensaciones · caja chica y arqueos · órdenes de compra · partidas recurrentes.

## Muestras (anonimizadas)
Un cheque físico y un extracto por banco; archivo de SKAS; libro de ventas y compras y ASISTE LIBROS de un mes aceptado; balance de comprobación de referencia por entidad; lista de reportes realmente usados (de 764 definiciones).

## Reglas de respuesta
Una persona responsable por área; respuesta escrita; fecha de vigencia; «no aplica» es una respuesta válida y desbloquea.
