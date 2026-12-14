# MIL-ACEL-01-08 — Información requerida a Contabilidad

Lista consolidada y mínima, solo lo necesario para cerrar brechas concretas. **No se pide ninguna contraseña ni credencial por chat.** Si un trámite requiere acceso (INFILE, bancos), se gestiona por el canal seguro que defina TI. Ejemplos y muestras deben venir **anonimizados** (sin NIT reales, sin números de cuenta completos).

## A. Decisiones (bloquean diseño)

| ID | Pregunta | Filas |
|---|---|---|
| DC-01 | ¿Se opera algo en dólares? Si sí, ¿quién publica el tipo de cambio y cómo se contabilizan las diferencias? | A04, B19, D15, E12 |
| DC-02 | IVA en ventas (12 % incluido): redondeo, frases FEL y tratamiento de retenciones | D13, D14 |
| DC-03 | Numeración de pólizas, vouchers y cheques (por entidad, tipo, ejercicio) | A08, I04 |
| DC-04 | Segregación de funciones: quién prepara, revisa y autoriza pagos y cierres | A14, F06 |
| DC-05 | Estados financieros: formato y clasificación aprobados (balance, resultados) | N01, N02 |
| DC-06 | ¿Se usa centro de costo/proyecto en contabilidad? ¿Con qué estructura? | A06, N06, P05 |
| DC-07 | Papel de SKAS frente al módulo de planillas de NOVALVION | P06 |
| DC-08 | Qué eventos de TMS/combustibles/canecas generan partidas | J06, Q02–Q06 |
| DC-09 | Retención de IVA como agente: ¿aplica? | C10 |
| DC-10 | Autorización fiscal por entidad (#555) | R03 |

## B. Declaraciones de uso (sí/no, por empresa)

Activos fijos · inventarios y kárdex · presupuestos · proyectos · facturación recurrente · límite de crédito · cheques posfechados recibidos y emitidos · contratos en cuotas · compensaciones · caja chica y arqueos · órdenes de compra · partidas recurrentes · declaraciones de impuestos desde Milenium.

## C. Muestras y listas

| ID | Qué | Para |
|---|---|---|
| M-01 | ¿Migrar historia contable completa o solo saldos iniciales? | S06 |
| M-02 | Lista de opciones de menú de Milenium realmente usadas | Inventario |
| M-03 | Lista de reportes usados en los últimos 12 meses (de los 764 del diccionario) | N09 |
| M-04 | Una muestra anonimizada por banco: cheque físico, extracto y formato de transferencia | H12, G11 |
| M-05 | Plazo legal de conservación de la información (confirmado por su asesor) | Retención |
| M-06 | Libro de ventas y compras de un mes reciente, y un archivo ASISTE LIBROS ya aceptado por la SAT | O01–O03 |
| M-07 | Balance de comprobación al cierre de un mes reciente por entidad, para comparar | N01, S03 |
| M-08 | Muestra anonimizada del archivo de SKAS (planilla y pagos) | P01 |
| M-09 | Estados de cuenta y antigüedad de cartera de un cliente grande, de Milenium | E02, E09 |
| M-10 | Respuestas a BAN-Q01…Q10, CXP-Q08, PLA-Q13/Q14 pendientes | G, F, P |

## D. Cuentas y catálogos

Catálogo definitivo de cuentas por entidad (exportación de `co01`); mapeo a los roles contables faltantes (compras, pagos, bancos, planilla, VENTAS_BIENES); lista de bancos y cuentas activas.

## E. Trámites externos (TI/Administración)

Solicitud a INFILE de documentación y credenciales **de pruebas** (por el canal oficial); versión y privilegios de MariaDB en Hostinger; ensayo de restauración de respaldos; rotación de llaves expuestas.

## F. Disponibilidad

Nombre de la persona responsable, horas semanales para dudas y fechas de entrega comprometidas.
