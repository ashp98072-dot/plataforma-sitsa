# MIL-ACEL-12-04 — Recorrido demostrativo para Contabilidad y casos de validación (2026-12-16)

Todo con **datos sintéticos** en un laboratorio desechable; reglas SINTÉTICAS; nada se aprueba en nombre de Contabilidad. Pantalla: Contabilidad → Operaciones → Contabilidad (pestañas «Compras», «Cuentas por pagar», «Programación de pagos», «Reportes CxP») y Tesorería.

## Recorrido
| # | Paso | Dónde | Resultado esperado | Evidencia automática |
|---|---|---|---|---|
| 1 | Compra y recepción de un bien aceptado | Compras | Un asiento por línea contra «recepciones por facturar» | `operaciones.db.test.ts`; recorrido de navegador (MIL-ACEL-10) |
| 2 | Obligación (factura del proveedor) | Cuentas por pagar → Contabilizar | 1 evento, asiento cuadrado Dr Gasto o Recepciones / Cr Proveedores; sin confirmación explícita de «sin recepción» se bloquea | `obligacion-bloqueos.db.test.ts`; capturas 30–32 |
| 3 | Anticipo y aplicación parcial/total | API de anticipos (laboratorio) | Disponible = monto − aplicado − devuelto; la aplicación reduce el saldo de la factura **sin asiento** (decisión #4/#15) | `anticipos-recorrido.db.test.ts` (perfil CI real de `exigirLab`) |
| 4 | Nota de crédito | Cuentas por pagar → Registrar nota | 1 evento Dr Proveedores / Cr Gastos; excedente de saldo, retención o recepción → bloqueado | `nc-retencion.db.test.ts`; captura 31 |
| 5 | Pago | Tesorería emite el desembolso; CxP aplica | Aplicar no crea asientos; Tesorería ya contabilizó la salida | `pagos-tesoreria.db.test.ts`; captura 32 |
| 6 | Programación de pagos | Programación de pagos | Previsión sin movimientos; quien programa no autoriza | `programacion-pagos.db.test.ts`; captura 33 |
| 7 | Conciliación bancaria del pago | Tesorería | Desembolso LIQUIDADO; no toca Proveedores | `pagos-tesoreria.db.test.ts`, `anticipos-recorrido.db.test.ts` |
| 8 | Devolución de anticipo e ingreso | API de anticipos + Tesorería | 1 ingreso, 1 evento, 1 asiento Dr Bancos / Cr Proveedores | `anticipos-recorrido.db.test.ts`, `devolucion-tesoreria.db.test.ts` |
| 9 | Reversión | Reversar obligación / nota / aplicación / devolución | Orden obligatorio; contra-asiento único; disponibilidad restaurada; un ingreso conciliado impide revertir | idem |
| 10 | Reportes y conciliación contable | Reportes CxP | Cartera con saldo actual vs. al corte; conciliación Mayor ⇄ auxiliar con partidas explicadas; Excel e impresión | `reportes-cxp.db.test.ts`; captura 34 |
| 11 | Mayor y estados financieros | Estados financieros | Gastos y Pasivo cambian solo por lo vigente | recorrido de navegador (delta de estados) |

## Casos de validación para Contabilidad (resultado esperado en pesos del laboratorio)
| Caso | Datos | Esperado |
|---|---|---|
| V1 Obligación y pago parcial | Factura 600; pago por Tesorería 200 | Saldo 400; Mayor Proveedores 400 |
| V2 Anticipo aplicado | Anticipo 1000; aplicar 200 a factura 600 | Disponible 800; saldo factura 400; **Mayor no cambia** (explicado como partida conciliatoria) |
| V3 Nota de crédito | Factura 200; nota 50 | Saldo 150; Mayor −50 |
| V4 Nota que excede | Nota 400 sobre saldo 300 | Rechazada (`NC_EXCEDE_SALDO`), sin efectos |
| V5 Devolución | Remanente 500 devuelto al banco | Dr Bancos 500 / Cr Proveedores 500; disponible 0 |
| V6 Reversión de devolución | Revertir V5 | Disponible 500; ingreso REVERTIDO; un contra-asiento |
| V7 Programación doble | Programar 300 y luego 400 sobre saldo 600 | La segunda excede lo no programado: rechazada |
| V8 Histórico acreditado | Corte antes del pago | La cartera al corte conserva el saldo de entonces aunque un reverso posterior cambie el actual |
| V9 USD | Factura en USD | Se registra; no se contabiliza, paga, acredita ni programa (sin tasa aprobada) |
| V10 B1 revocada | Revocar la autorización fiscal | Toda escritura y consulta se rechaza sin efectos |

## Lo que este laboratorio NO prueba
No hay homologación contra Milenium, datos reales, aprobación de reglas ni preparación productiva (A+B1 NO APROBADO). Tesorería todavía no concilia créditos (ingresos): la guarda «ingreso conciliado impide revertir» se prueba marcando el estado como lo hace su propio arnés.
