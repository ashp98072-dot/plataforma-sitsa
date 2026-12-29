# B08 — Decisiones pendientes para Contabilidad y Dirección (documento ejecutivo)

> **Nota B09:** las 12 decisiones de B07 sin hoja aquí (A02, E09, C05, C11, J02, J03, J06, Q02, Q03, Q04, R12, Q06) y la transversal de clientes sin vínculo se incorporan en `B09-DECISIONES-EJECUTIVO-CONSOLIDADO.md` (hojas E-1…E-10). El índice único está allí.

**Uso:** una hoja por decisión. Los ejemplos usan cifras SINTÉTICAS; las alternativas se presentan sin recomendación: **ninguna política está asumida** y hoy el sistema usa los valores sintéticos indicados. Lo que no se resuelva sigue bloqueado (no se «inventa» una política). A+B1 permanece NO APROBADO.

**Índice por tipo de decisión.** Contables: C-1 a C-7. Administrativas: AD-1 a AD-4. Técnicas: T-1 a T-3. Proveedores externos: ver `B08-SOLICITUDES-EXTERNAS.md`.

## A. Decisiones CONTABLES

### C-1 — Clasificación de desembolsos a proveedor SIN factura y a beneficiarios OTRO/EMPLEADO

**Tipo:** Contable  
**Decisión concreta:** ¿Con qué cuenta se registra el egreso cuando no hay obligación vinculada?

| Alternativa | Descripción |
|---|---|
| A | Anticipo a proveedores (cuenta de activo): Dr Anticipos a proveedores / Cr Tránsito bancario |
| B | Cargo a Proveedores (hoy, SINTÉTICO, solo para beneficiario PROVEEDOR identificado): Dr Proveedores / Cr Tránsito bancario |
| C | Cuenta transitoria «Pagos por clasificar»: Dr Pagos por clasificar / Cr Tránsito; se reclasifica al aplicar |
| D | No permitir el desembolso sin origen (hoy para OTRO/EMPLEADO: error `DESEMBOLSO_SIN_CLASIFICACION_CONTABLE`) |

**Ejemplo numérico (sintético):** Desembolso de Q1,000.00 sin factura. Mayor de Proveedores antes: Q−5,000 (saldo acreedor). Auxiliar CxP: Q5,000.

**Efecto contable de cada alternativa:**
- **A:** Proveedores queda en −5,000 = auxiliar (sin diferencia); el anticipo aparece en el activo; al aplicar a factura se reclasifica.
- **B:** Proveedores pasa a −4,000 y el auxiliar sigue en 5,000: diferencia de Q1,000 explicada como partida conciliatoria «pagos pendientes de aplicación» (así funciona hoy).
- **C:** Proveedores y auxiliar sin diferencia; el saldo vive en la transitoria hasta clasificarse.
- **D:** Sin asiento ni egreso: el usuario debe vincular factura/anticipo antes.

**Módulos afectados:** Tesorería, CxP, Contabilidad (Mayor–Auxiliar), Conciliación bancaria  
**Requisitos que desbloquea:** H11 (cheques sin origen), F06, G01 (uso real), cierre de conciliación Mayor–Auxiliar

**Resolución:** ☐ Alternativa A ☐ B ☐ C ☐ D ☐ Otra: ____________  
**Aprobó:** ______________ **Cargo:** __________ **Fecha:** ________  **Rechazada:** ☐ Motivo: ________________

---

### C-2 — IVA y redondeo de ventas

**Tipo:** Contable  
**Decisión concreta:** ¿El IVA (12 %) se redondea por línea o por documento? ¿Hay retención de IVA/ISR en ventas?

| Alternativa | Descripción |
|---|---|
| A | Redondeo por línea y suma |
| B | Redondeo sobre el total del documento |
| C | Otro método fiscal: ____ |

**Ejemplo numérico (sintético):** Tres líneas de base Q10.04. Por línea: 1.2048→1.20 ×3 = **Q3.60**. Por documento: 30.12×12 % = 3.6144→**Q3.61**. Diferencia de Q0.01 por documento.

**Efecto contable de cada alternativa:**
- **A:** IVA por pagar acumula 3.60; total factura 33.72.
- **B:** IVA por pagar 3.61; total 33.73.
- **C:** Según método.

**Módulos afectados:** Facturación, CxC, Contabilidad (IVA por pagar), libros fiscales, FEL  
**Requisitos que desbloquea:** A10, D13, D14, O04, C10 y toda emisión fiscal real (hoy valores sintéticos)

**Resolución:** ☐ Alternativa A ☐ B ☐ C ☐ D ☐ Otra: ____________  
**Aprobó:** ______________ **Cargo:** __________ **Fecha:** ________  **Rechazada:** ☐ Motivo: ________________

---

### C-3 — Fecha del contra-asiento al anular o reversar

**Tipo:** Contable  
**Decisión concreta:** ¿En qué fecha se registra el reverso cuando el período original está cerrado?

| Alternativa | Descripción |
|---|---|
| A | Fecha del documento original (si el período lo permite) |
| B | Fecha de la anulación |
| C | Primer día del siguiente período abierto |

**Ejemplo numérico (sintético):** Factura de 2026-12-10 por Q1,120 anulada el 2027-01-05; diciembre cerrado.

**Efecto contable de cada alternativa:**
- **A:** Rechazada por período cerrado: exige reapertura autorizada.
- **B:** Reverso con fecha 2027-01-05: diciembre no cambia; enero absorbe Q1,120 de ventas negativas.
- **C:** Reverso el 2027-01-01.

**Módulos afectados:** Motor contable, Facturación, CxP, Tesorería  
**Requisitos que desbloquea:** B15, B12 (expediente de cierre), anulación fiscal

**Resolución:** ☐ Alternativa A ☐ B ☐ C ☐ D ☐ Otra: ____________  
**Aprobó:** ______________ **Cargo:** __________ **Fecha:** ________  **Rechazada:** ☐ Motivo: ________________

---

### C-4 — Asiento de notas de crédito/débito sobre cartera

**Tipo:** Contable  
**Decisión concreta:** ¿Las notas generan asiento siempre, o solo mueven la cartera?

| Alternativa | Descripción |
|---|---|
| A | Siempre generan asiento (perfil estricto) |
| B | Solo con bandera por entidad |
| C | Solo cartera (sin Mayor) |

**Ejemplo numérico (sintético):** Nota de crédito Q112 (base 100 + IVA 12) sobre factura de Q1,120.

**Efecto contable de cada alternativa:**
- **A:** Dr Devoluciones de ventas 100, Dr IVA por pagar 12 / Cr Clientes 112; cartera y Mayor coinciden.
- **B:** Igual a A solo si la entidad está habilitada.
- **C:** Cartera −112; Mayor sin cambio: aparece diferencia cartera–Mayor.

**Módulos afectados:** CxC, Facturación, Contabilidad  
**Requisitos que desbloquea:** E07, D-notas, conciliación cartera–Mayor

**Resolución:** ☐ Alternativa A ☐ B ☐ C ☐ D ☐ Otra: ____________  
**Aprobó:** ______________ **Cargo:** __________ **Fecha:** ________  **Rechazada:** ☐ Motivo: ________________

---

### C-5 — Cobro de una factura con varios viajes

**Tipo:** Contable  
**Decisión concreta:** ¿Cómo se reparte un cobro entre los viajes de una factura consolidada?

| Alternativa | Descripción |
|---|---|
| A | Proporcional al monto de cada viaje |
| B | Primero el viaje más antiguo |
| C | Manual por el usuario con evidencia |

**Ejemplo numérico (sintético):** Factura de 3 viajes: Q1,000, Q1,500, Q500 (total 3,000). Cobro de Q2,000.

**Efecto contable de cada alternativa:**
- **A:** Viajes cobrados: 666.67 / 1,000.00 / 333.33
- **B:** 1,000.00 / 1,000.00 / 0.00
- **C:** Según captura.

**Módulos afectados:** Facturación consolidada, CxC, Reportes Semanales  
**Requisitos que desbloquea:** D03, H3 (hoy sin regla: no se distribuye)

**Resolución:** ☐ Alternativa A ☐ B ☐ C ☐ D ☐ Otra: ____________  
**Aprobó:** ______________ **Cargo:** __________ **Fecha:** ________  **Rechazada:** ☐ Motivo: ________________

---

### C-6 — Numeración contable y de vouchers

**Tipo:** Contable  
**Decisión concreta:** ¿La numeración reinicia por ejercicio? ¿Se reutilizan números anulados? ¿Formato legal?

| Alternativa | Descripción |
|---|---|
| A | Correlativo continuo sin reinicio ni reutilización (hoy) |
| B | Reinicia cada ejercicio, sin reutilizar |
| C | Reinicia y permite reutilizar anulados |

**Ejemplo numérico (sintético):** Voucher EGR-0099 anulado el 2026-12-30; primer voucher de 2027.

**Efecto contable de cada alternativa:**
- **A:** Siguiente: EGR-0100 en 2027.
- **B:** Siguiente: EGR-0001 en 2027; EGR-0099 queda anulado.
- **C:** Puede reasignarse EGR-0099 (riesgo de ambigüedad de auditoría).

**Módulos afectados:** Tesorería, motor contable  
**Requisitos que desbloquea:** A08, I04 (regla D-04)

**Resolución:** ☐ Alternativa A ☐ B ☐ C ☐ D ☐ Otra: ____________  
**Aprobó:** ______________ **Cargo:** __________ **Fecha:** ________  **Rechazada:** ☐ Motivo: ________________

---

### C-7 — Diferencias cambiarias y moneda extranjera

**Tipo:** Contable  
**Decisión concreta:** ¿Cuándo y con qué cuentas se reconoce ganancia/pérdida cambiaria?

| Alternativa | Descripción |
|---|---|
| A | Al cobro/pago |
| B | Al cierre mensual (revaluación) |
| C | Ambas |

**Ejemplo numérico (sintético):** Factura USD 100 a Q7.80 = Q780; se cobra a Q7.75 = Q775.

**Efecto contable de cada alternativa:**
- **A:** Pérdida cambiaria Q5 al cobrar.
- **B:** Revaluación mensual y ajuste final.
- **C:** Reconoce en ambos momentos.

**Módulos afectados:** CxC, CxP, Contabilidad, Facturación  
**Requisitos que desbloquea:** B19, E12, D15 (hoy restricciones USD)

**Resolución:** ☐ Alternativa A ☐ B ☐ C ☐ D ☐ Otra: ____________  
**Aprobó:** ______________ **Cargo:** __________ **Fecha:** ________  **Rechazada:** ☐ Motivo: ________________

---

## B. Decisiones ADMINISTRATIVAS

| ID | Decisión | Alternativas | Requisitos | Resolución |
|---|---|---|---|---|
| AD-1 | Aprobación de A+B1 por la administración (hoy NO APROBADO) | Aprobar / aprobar con reservas / mantener | O09 | ☐ ☐ ☐ ____ |
| AD-2 | Política única de segregación de funciones y permisos por entidad fiscal individual | Una persona distinta por etapa / matriz por entidad | A14, R03 | ☐ ☐ ____ |
| AD-3 | Plan de operación en paralelo y contingencia (fechas, criterio de apertura 2027) | Paralelo N meses / corte único | S09, S03, R11 | ☐ ☐ ____ |
| AD-4 | Usuarios, guion y criterios de la UAT | Perfiles y volumen a probar | R11 | ☐ ____ |

## C. Decisiones TÉCNICAS (Dirección Técnica)

| ID | Decisión | Alternativas | Resolución |
|---|---|---|---|
| T-1 | Capacidad objetivo (usuarios simultáneos y volumen mensual) para aceptar el rendimiento | Cifras de Contabilidad/Operaciones | ☐ ____ |
| T-2 | Frecuencia de la reconciliación fiscal programada (D11) | Diaria / horaria / manual | ☐ ____ |
| T-3 | Retención y RPO/RTO de respaldos del servidor | Valores por definir | ☐ ____ |

## D. Proveedores externos
Ver `B08-SOLICITUDES-EXTERNAS.md` (INFILE, SAT, Milenium, SKAS).
