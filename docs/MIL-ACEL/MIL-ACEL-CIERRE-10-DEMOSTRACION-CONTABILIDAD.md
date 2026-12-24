# MIL-ACEL-CIERRE-10 — Guía de demostración para Contabilidad (datos 100 % sintéticos)

Esta guía permite a Contabilidad comprobar los efectos empresariales y financieros de NOVALVION **sin leer código**. Cada bloque dice qué se demuestra, en qué pantalla se ve, qué cifra debe coincidir y dónde queda la evidencia. Todo corre sobre bases de laboratorio desechables con datos inventados: no hay migraciones reales, extracción DBF, FEL real, despliegue ni merge a main. Las políticas contables que aparecen son **propuestas sintéticas pendientes de su aprobación**.

**Cómo se ejecuta.** Los recorridos los ejecuta el CI (workflow «MIL integración amplia») sobre MariaDB 11.8.9 con un navegador real. Cada recorrido termina con capturas de pantalla y un resultado verificable en los *artifacts* de la corrida. No requiere instalar nada. Si Contabilidad quiere verlo en vivo, se prepara una sesión guiada sobre una base sintética local; eso es decisión de ustedes y de Walter, y no se despliega nada.

## 1. Programación y Reportes Semanales → Facturación → Cuentas por Cobrar → Bancos
- **Recorrido:** viaje → reporte semanal aprobado → factura (pantalla) → certificación simulada → condición de crédito → emisión con partida y vencimiento → cobro → conciliación bancaria → Mayor → desconciliación → reversión del cobro → anulación fiscal simulada con reversión contable → refacturación.
- **Pantallas:** Reportes semanales, Facturación, Cuentas por cobrar, Tesorería, Mayor.
- **Cifras de control:**
  - Emitir contabiliza la venta: Clientes (1201) sube el total de la factura sin ingresar dinero.
  - El vencimiento es la fecha de emisión más 30 días (2026-12-14 → 2027-01-13).
  - El cobro lleva Clientes de vuelta al saldo inicial y Bancos (1101) sube lo cobrado.
  - Repetir el cobro con la misma clave no duplica nada.
  - Al terminar, la cartera contra el Mayor de Clientes y el libro de bancos contra el Mayor de Bancos quedan con **residuo no explicado Q0.00**, y consultarlos no escribe asientos.
- **Evidencia:** job `rep-sem-integrado-navegador` (verificaciones I1–I34; I31–I34 son la conciliación final de CIERRE-10).

## 2. Compras y Cuentas por Pagar
- **Recorrido:** registrar la factura del proveedor (base 892.86 + IVA 107.14 = **Q1,000.00**) → contabilizar la obligación → programar y autorizar el pago → desembolso de Tesorería → pago contabilizado.
- **Qué mirar:** el reporte «Proveedores vs Mayor» clasifica cada pago en contabilizado, administrativo sin contabilizar, vinculado inconsistente o revertido. Un pago solo es «contabilizado» si hay **un** desembolso al proveedor correcto y un asiento registrado, no revertido, de la misma entidad y por el importe exacto.
- **Evidencia:** job `navegador-consolidado (cxp)` y el reporte de pagos en la pantalla de Proveedores.
- **Pendiente de Contabilidad:** ratificar las 24 desviaciones históricas de Compras (el job `historial-completo-compras` sigue rojo por diseño).

## 3. Bancos y Tesorería
- **Recorrido:** importar el extracto sintético → conciliar ingresos → desconciliar con motivo (autorizado) → ver que el Mayor no cambia.
- **Cifra de control:** el residuo bancario es Q0.00 y no hay eventos de Tesorería duplicados.
- **Evidencia:** jobs `tesoreria-navegador` y `navegador-consolidado (tesoreria)`.

## 4. Fondos y liquidaciones
- **Fondo 1:** entregado Q500 y comprobado Q600 → reintegro de **Q100** mediante desembolso de Tesorería. La entrega, el reintegro y su autorización los hacen personas distintas (segregación); repetir el reintegro no duplica el desembolso.
- **Fondo 2:** Q1,000 entregado, Q850 comprobado, Q150 devuelto → saldo por liquidar Q0. Conciliar la devolución con el extracto impide reversar la liquidación (409 `INGRESO_CONCILIADO`); al desconciliar con motivo, el ingreso vuelve a pendiente.
- **Exportaciones:** los CSV de fondos y retenciones declaran su **alcance** (límite de pantalla 200 y 500) y lo rotulan PARCIAL si se alcanza. Los totales de conciliación y el cierre usan agregados completos.
- **Evidencia:** job `navegador-consolidado (contab)`, sección «CIERRE-09 P1-A fondos y exportaciones».

## 5. Contabilidad y estados financieros
- **Estados:** Estado de Resultados, Balance General y Balance de comprobación con clasificación configurable.
- **Cierre acreditable (laboratorio):** el expediente reúne movimientos, balanza, estados, configuración, conciliaciones y autorizaciones, cada uno con su huella.
  - Una partida nueva o un cambio de clasificación **invalida** el expediente pendiente (con la causa).
  - El período solo se cierra con un expediente vigente y deja constancia con su huella.
  - Con el período cerrado, la evidencia queda congelada y los movimientos de períodos posteriores no la invalidan.
  - La reapertura autorizada conserva la evidencia anterior y exige un expediente nuevo.
- **Límite honesto:** los saldos históricos de Fondos, Cartera y Proveedores no se reconstruyen sin información suficiente. Con actividad posterior al corte (incluidos movimientos administrativos sin asiento) ese alcance se bloquea con `SALDO_HISTORICO_NO_RECONSTRUIBLE`.
- **Evidencia:** pruebas deterministas del arnés consolidado («CIERRE-10 P0-A/P0-B/P0-C») y job `contabilidad-cierre-navegador`.

## 6. Inventario, activos y presupuestos
- **Canecas (alternativa sintética, FIFO no aprobado como política):** 101 recepciones de Q100.01 cada una conciliadas contra el Mayor de inventario por **Q10,100.99** (101 × 10001 centavos), con 101 salidas FIFO sintéticas y su costo en el Mayor de costo de ventas.
- **Activos y presupuestos:** depreciación, baja, ejecución presupuestaria y estados con las cuentas sintéticas de la entidad.
- **Evidencia:** arnés de operaciones (21 pruebas) y job `contabilidad-laboratorio-navegador`. El recorrido de navegador de canecas sobre el esquema real instalado queda como prueba funcional pendiente.

## Cómo interpretar un resultado
| Estado | Significado |
|---|---|
| CONCILIADO | Auxiliar y Mayor coinciden exactamente (Q0.00). |
| NO_APLICABLE | Sin saldo ni movimientos; se acredita con evidencia, no por omisión. |
| DIFERENCIA_EXPLICADA | Diferencia explicada por movimientos en tránsito acreditados. |
| CONFIGURACION_INCOMPLETA | Falta una cuenta/rol o el saldo histórico no es reconstruible: **bloquea**. |
| INCIDENTE | Diferencia real o evento sin asiento: **bloquea**. |

Nada de lo anterior es una política contable aprobada ni una aprobación para producción.
