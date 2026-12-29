# B09 — Decisiones consolidadas (archivo ejecutivo único, sin omisiones ni duplicados)

**Qué es.** Índice maestro que reúne en un solo lugar las **26 decisiones de B07** (`B07-DECISIONES-CONTABILIDAD-CONSOLIDADAS.md`), las **transversales** de B06/B07 y las hojas de B08 (`B08-DECISIONES-EJECUTIVO-CONTABILIDAD.md`: C-1…C-7, AD-1…AD-4, T-1…T-3). En B08 solo 14 de las 26 de B07 tenían hoja; las **12 restantes** (A02, E09, C05, C11, J02, J03, J06, Q02, Q03, Q04, R12, Q06) se incorporan aquí como hojas **E-1…E-9** (y E-10 para la transversal «clientes sin vínculo»). Cada decisión aparece **una sola vez**: las hojas de B08 no se copian, se referencian.

**Regla.** Ninguna política está asumida. Lo que se describe como «hoy» es el comportamiento SINTÉTICO o de rechazo vigente; no es una recomendación. La matriz `B09-MATRIZ-CORRESPONDENCIA-MILENIUM.csv` enlaza cada requisito bloqueado con su hoja (columna «Hoja de decisión») y la herramienta que la genera comprueba que ninguna decisión empresarial quede sin hoja.

## 1. Índice de las 26 decisiones de B07 (una fila = una decisión = una hoja)

| Requisito | Prioridad | Tema | Hoja | Dónde está la hoja |
|---|---|---|---|---|
| A02 | P0 | Modelo de establecimientos/sucursales fiscales | E-1 | este documento |
| A08 | P0 | Numeraciones y correlativos contables | C-6 | B08 |
| A10 | P0 | Configuración fiscal por entidad (IVA, retenciones) | C-2 | B08 |
| A14 | P0 | Segregación de funciones transversal | AD-2 | B08 |
| D03 | P0 | Facturación consolidada (varios viajes por factura) | C-5 | B08 |
| D13 | P0 | IVA y redondeo de ventas | C-2 | B08 |
| E09 | P0 | Formato oficial del estado de cuenta de clientes | E-2 | este documento |
| O09 | P0 | Aprobación de A+B1 por la administración | AD-1 | B08 |
| R03 | P0 | Permisos por entidad fiscal individual (#555) | AD-2 | B08 |
| B12 | P1 | Expediente y política de cierre mensual | C-3 | B08 (C-3 lista B12 «expediente de cierre» entre los requisitos que desbloquea; la política de cierre en sí queda a cargo de Contabilidad) |
| C05 | P1 | Compras al contado | E-3 | este documento |
| C10 | P1 | Retención de IVA a proveedores (agente retenedor) | C-2 | B08 |
| C11 | P1 | Compras → CxP: autorización fiscal por entidad | E-4 | este documento |
| J02 | P1 | Fondos y solicitudes de fondos | E-5 | este documento |
| J03 | P1 | Viáticos y liquidaciones | E-5 | este documento |
| J06 | P1 | Gastos operativos TMS que generan partida | E-6 | este documento |
| O04 | P1 | Cuadre de IVA y gastos no deducibles | C-2 | B08 |
| Q02 | P1 | TMS y Flota: gastos y mantenimiento que generan partida | E-6 | este documento |
| Q03 | P1 | Combustibles | E-7 | este documento |
| Q04 | P1 | Canecas: costeo y facturación | E-8 | este documento |
| R12 | P1 | Pruebas heredadas de Compras (guardas contra commit base) | E-9 | este documento |
| B19 | P2 | Diferencia cambiaria en partidas | C-7 | B08 |
| D14 | P2 | Retenciones sobre ventas | C-2 | B08 |
| D15 | P2 | Facturación en moneda extranjera | C-7 | B08 |
| E12 | P2 | Diferencias cambiarias en cartera | C-7 | B08 |
| Q06 | P2 | Compras, Reciclaje y Tarimas que generan partida | E-6 | este documento |

Verificación de completitud: 26 filas; 14 con hoja B08 y 12 con hoja E-n; ninguna repetida (J02/J03 y J06/Q02/Q06 comparten hoja porque la decisión de fondo es la misma, y así se indica en la hoja).

## 2. Transversales (B06/B07) y administrativas/técnicas (B08)

| Tema | Hoja | Estado hoy |
|---|---|---|
| Desembolsos sin obligación vinculada / beneficiarios OTRO y EMPLEADO | C-1 (B08) | PROVEEDOR identificado: Dr Proveedores / Cr Tránsito bancario (sintético). OTRO/EMPLEADO: se rechaza con `DESEMBOLSO_SIN_CLASIFICACION_CONTABLE` |
| H3: cobro de una factura con varios viajes | C-5 (B08) | Sin regla de distribución; no se distribuye |
| Notas de crédito/débito sobre cartera: asiento | C-4 (B08) | Efecto sobre cartera en laboratorio; asiento sin política aprobada |
| Clientes sin `tms_cliente_entidad_fiscal` | **E-10** (este documento) | Invisibles en la bandeja SIN_CLASIFICACION_FISCAL |
| A+B1, segregación y permisos por entidad | AD-1, AD-2 (B08) | A+B1 NO APROBADO |
| Operación en paralelo y contingencia | AD-3 (B08) + `B09-CONTINUIDAD-RESPALDO-RESTAURACION.md` | Procedimientos técnicos descritos; fechas y criterios sin decidir |
| UAT: usuarios, guion, criterios | AD-4 (B08) + `B09-RECORRIDOS-DIARIOS.md` | Recorridos propuestos; volumen/perfiles sin decidir |
| Capacidad objetivo, frecuencia de reconciliación, RPO/RTO | T-1, T-2, T-3 (B08) | **Sin valores**: las cifras medidas son referencia técnica, no capacidad aprobada |
| Catálogo de monedas por empresa (A03) | — (resuelta técnicamente en B09) | Las monedas de la empresa deben **declararse** por Contabilidad; el sistema no las infiere (ver sección 4) |

## 3. Hojas nuevas (solo lo que B08 no tenía)

Formato igual al de B08: decisión concreta, **hoy**, módulos afectados, requisitos que desbloquea, resolución con firma. No se proponen alternativas contables que no estén ya en los documentos de origen; donde la decisión es «qué operaciones generan partida», la elección es por operación.

### E-1 — Establecimientos y sucursales fiscales (A02)
**Tipo:** Contable/Fiscal. **Decisión:** ¿cómo se modelan los establecimientos (sucursales con código de establecimiento SAT) respecto de las entidades fiscales? **Hoy:** una entidad = un establecimiento sintético. **Módulos:** Facturación/FEL, Contabilidad, Tesorería. **Desbloquea:** A02, y la carga del emisor real en FEL (junto con la documentación de INFILE, ver `B08-SOLICITUDES-EXTERNAS.md`).
**Resolución:** ☐ Una entidad por establecimiento ☐ Varios establecimientos por entidad ☐ Otra: ______ · Aprobó: ______ Cargo: ______ Fecha: ______ · Rechazada ☐ Motivo: ______

### E-2 — Formato oficial del estado de cuenta de clientes (E09)
**Tipo:** Contable. **Decisión:** columnas, orden y leyendas del estado de cuenta que se entrega al cliente. **Hoy:** el estado de cuenta existe y **concilia con el Mayor**; el formato es una plantilla sintética. **Módulos:** CxC, Facturación. **Desbloquea:** E09.
**Resolución:** ☐ Aprobar plantilla sintética actual ☐ Formato de Milenium (adjuntar muestra) ☐ Otro: ______ · Aprobó: ______ Fecha: ______

### E-3 — Compras al contado (C05)
**Tipo:** Contable/Tesorería. **Decisión:** cuenta/medio de pago, autorización de Tesorería y tratamiento de la obligación cuando factura y pago ocurren juntos. **Hoy:** no existe flujo atómico; son dos pasos existentes (factura a CxP y desembolso) en solicitudes separadas. **Módulos:** Compras, CxP, Tesorería. **Desbloquea:** C05.
**Resolución:** ☐ Mantener dos pasos ☐ Flujo atómico con: cuenta ______ medio ______ autorización ______ · Aprobó: ______ Fecha: ______

### E-4 — Autorización fiscal por entidad en Compras → CxP (C11)
**Tipo:** Administrativa/Fiscal. **Decisión:** quién y cómo asigna la entidad fiscal cuando Compras prepara una factura hacia CxP. **Hoy:** responde 503 `AUTORIZACION_ENTIDAD_PENDIENTE`; en laboratorio se usa asignación sintética. **Módulos:** Compras, CxP. **Desbloquea:** C11.
**Resolución:** ☐ Asigna Contabilidad por proveedor ☐ Asigna Compras con aprobación ☐ Otra: ______ · Aprobó: ______ Fecha: ______

### E-5 — Fondos y viáticos: entidad y cuenta por categoría (J02, J03)
**Tipo:** Contable. **Decisión:** (a) cuenta por categoría de gasto; (b) a qué entidad se atribuye una solicitud o un viático que no la trae (`tms_viaticos` no tiene entidad); (c) anticipo vs gasto. **Hoy:** se rechazan las solicitudes sin entidad; la regla sintética está probada pero no aprobada. **Módulos:** Fondos, Viáticos, Tesorería. **Desbloquea:** J02, J03.
**Resolución:** ☐ Rechazar sin entidad (hoy) ☐ Regla de atribución: ______ ☐ Cuentas por categoría: ______ · Aprobó: ______ Fecha: ______

### E-6 — Qué gastos y operaciones generan partida (J06, Q02, Q06)
**Tipo:** Contable. **Decisión:** lista de operaciones de TMS, Flota, Compras, Reciclaje y Tarimas que generan partida, con cuenta y evento de cada una. **Hoy:** ninguna lo hace; sin decisión no se contabilizan. **Módulos:** TMS, Flota, Reciclaje, Tarimas, Contabilidad. **Desbloquea:** J06, Q02, Q06.
**Resolución (una línea por operación):** Operación ______ → ☐ Genera partida (cuenta ______ evento ______) ☐ No genera · Aprobó: ______ Fecha: ______

### E-7 — Combustibles: consumo vs factura del proveedor (Q03)
**Tipo:** Contable/Operativa. **Decisión:** criterio de conciliación entre consumo registrado y factura del proveedor, y redondeo. **Hoy:** sin criterio aprobado. **Módulos:** Combustibles, Compras, CxP. **Desbloquea:** Q03.
**Resolución:** ☐ Tolerancia ______ ☐ Redondeo ______ · Aprobó: ______ Fecha: ______

### E-8 — Canecas: costeo y facturación (Q04)
**Tipo:** Contable/Fiscal. **Decisión:** método de costeo y tratamiento de facturación FEL de la venta. **Hoy:** el costeo FIFO existe; **la venta está BLOQUEADA** hasta decidir FEL y costeo. **Módulos:** Canecas, Facturación, Contabilidad. **Desbloquea:** Q04.
**Resolución:** ☐ Costeo ______ ☐ Facturación ______ · Aprobó: ______ Fecha: ______

### E-9 — Guardas heredadas de Compras en CI (R12)
**Tipo:** Técnica (Dirección Técnica). **Decisión:** rebasar el commit de comparación de dos guardas (`src/lib/compras/contratos.test.ts` y `requerimiento-ui.test.ts`), que fallan porque comparan contra `aebfdc1e` y desde entonces hay migraciones SQL y cambios legítimos. **Hoy:** el job `historial-completo-compras` queda **rojo por diseño** y no se oculta ni se omite. **Desbloquea:** R12.
**Resolución:** ☐ Rebasar al commit ______ ☐ Mantener rojo · Aprobó: ______ Fecha: ______

### E-10 — Clientes sin vínculo `tms_cliente_entidad_fiscal`
**Tipo:** Administrativa. **Decisión:** quién crea el vínculo cliente↔entidad fiscal cuando falta. **Hoy:** esos clientes no aparecen en la bandeja SIN_CLASIFICACION_FISCAL; la plataforma no asigna. **Módulos:** TMS, Facturación, Seguimiento. **Desbloquea:** visibilidad de viajes sin clasificar de esos clientes.
**Resolución:** ☐ Contabilidad ☐ Operaciones con aprobación ☐ Otra: ______ · Aprobó: ______ Fecha: ______

## 4. Decisión cerrada técnicamente en B09: A03 (monedas por empresa con vigencia)
Ya no requiere decisión de esquema. Sí requiere **una declaración de Contabilidad**: qué monedas tiene cada empresa y desde cuándo. El sistema no infiere monedas ni tasas, no crea catálogo a partir de las entidades y no toca movimientos históricos. El informe `conciliarEntidadConEmpresa` (solo lectura) lista las monedas activas de una entidad que no tienen vigencia declarada en su empresa, para que Contabilidad las declare o las desactive.
