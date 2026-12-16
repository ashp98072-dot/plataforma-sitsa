# MIL-ACEL-13-02 — Anticipos a proveedores: alternativas de contabilización (2026-12-16)

**Estado: SINTÉTICO, solo laboratorio. Ninguna alternativa está aprobada ni conectada a los escritores.** La decisión #15 sigue sin respuesta de Contabilidad. A+B1 permanece NO APROBADO.

## 1. Qué existe hoy (alternativa A0)
- Registrar y aplicar un anticipo **no generan asiento**. La devolución sí: el ingreso de Tesorería contabiliza Bancos (Debe) / Proveedores (Haber).
- Consecuencia que conviene que Contabilidad conozca: la devolución abona Proveedores sin que el registro del anticipo lo haya cargado antes. El Mayor de Proveedores queda **por encima** del auxiliar por el monto de los anticipos registrados.

## 2. Alternativas modeladas (`src/lib/contabilidad/cxp/anticipos-alternativas.ts`)
| | Registro | Aplicación contra obligación | Devolución | Reversión |
|---|---|---|---|---|
| **A0 Sin asiento** | — | — | Bancos / Proveedores | contra-asiento de la devolución |
| **A1 Contra Proveedores** | Proveedores / Bancos | — (compensa dentro de la misma cuenta) | Bancos / Proveedores | contra-asiento exacto de cada hecho, en orden inverso |
| **A2 Activo separado** | Anticipos / Bancos | Proveedores / Anticipos | Bancos / Anticipos | contra-asiento exacto de cada hecho |

Reglas comunes: importes en centavos exactos; solo quetzales (USD se registra pero no se contabiliza); cada reverso es el contra-asiento exacto, uno por evento, idempotente.

## 3. Ejemplo numérico y resultado de laboratorio
Factura Q1,000.00 · anticipo Q500.00 · aplicación Q300.00 · devolución Q200.00 → esperado: factura Q700.00, anticipo disponible Q0.00.

| | Mayor Proveedores | Auxiliar neto (facturas − anticipos) | Diferencia |
|---|---|---|---|
| A0 | 1,200.00 | 700.00 | **500.00** (anticipo sin asiento) |
| A1 | 700.00 | 700.00 | 0.00 |
| A2 | 700.00 (y Anticipos 0.00) | 700.00 / 0.00 | 0.00 en cada cuenta |

Con reversiones (devolución → aplicación → registro) A1 y A2 siguen conciliando en cada paso: tras revertir la devolución el Mayor es 500.00 y el auxiliar neto 500.00; tras revertir la aplicación el Mayor sigue en 500.00 (factura 1,000.00 − anticipo 500.00); tras revertir el registro el Mayor vuelve a 1,000.00.

## 4. Qué se probó y con qué (reproducible)
- `anticipos-alternativas.test.ts` (7 pruebas, sin base de datos): asientos cuadrados, conciliación de A0/A1/A2 en cada paso, reversiones, centavos exactos, y que solo A2 requiere un rol inexistente.
- `anticipos-alternativas.db.test.ts` (7 pruebas, MariaDB): escritores **reales** de CxP y Tesorería más el **motor real** con una regla SINTÉTICA de registro para A1. Comprueba que el Mayor medido en la base coincide con el modelo en A0 y A1, que la contabilización del registro es idempotente y que las reversiones mantienen la conciliación. En CI corre sobre MariaDB 11.8.9 con el `exigirLab` real.
- **A2 no se ejecuta en el motor**: exige el rol `ANTICIPOS_PROVEEDORES`, que no existe en el contrato cerrado de roles ni en el CHECK de `cont_cuentas_rol`. La prueba confirma que el motor lo rechaza sin dejar rastro; A2 queda demostrada solo aritméticamente. Habilitarla es un cambio del núcleo contable que no se hace sin decisión.

## 5. Lo que NO se hizo (a propósito)
- No se conectaron los escritores de anticipos (registrar/aplicar) al motor: hacerlo antes de la respuesta de Contabilidad crearía asientos con una política no aprobada.
- No se creó el rol de anticipos en el motor ni se alteró la regla de ingreso por devolución.

## 6. Decisiones que Contabilidad debe tomar
1. ¿A0, A1 o A2? (Si A2, autorizar ampliar el contrato de roles.)
2. Si el pago del anticipo ya se hace con un desembolso de Tesorería (con su propio asiento), el asiento del registro **no** debe duplicarlo: ¿el anticipo nace del desembolso o se registra aparte?
3. ¿Cuenta global o por proveedor?
4. Con A2 la devolución dejaría de acreditar Proveedores: ¿se aprueba el cambio de la regla vigente de ingreso?
