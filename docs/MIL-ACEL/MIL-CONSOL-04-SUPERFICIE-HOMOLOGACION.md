# MIL-CONSOL-04 E — Superficie de preparación de homologación para Contabilidad

**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio con datos sintéticos. **No** es homologación, **no** declara equivalencia con Milenium y **no** es aprobación. A+B1 permanece NO APROBADO. Todo corre en bases desechables; sin datos productivos, sin FEL real.

Cómo usarla: Contabilidad recorre cada área en la pantalla indicada (rutas bajo `/e/<empresa>/contabilidad/…`), compara contra su criterio y anota diferencias. La columna «Diferencias y políticas pendientes» es lo que el sistema muestra o necesita que Contabilidad defina; nada se ajusta ni se oculta.

| Área | Pantalla / ruta | Qué se puede comprobar (datos sintéticos) | Prueba que lo respalda | Diferencias y políticas pendientes |
|---|---|---|---|---|
| Diario y Mayor | `reportes` | Diario, Mayor y Balance de comprobación contra el detalle de asientos | `VAL-REP` (fuente independiente) | Formato de impresión: homologar con Contabilidad |
| Trazabilidad y reversión | `reportes-financieros` → «Trazabilidad de asiento» | Asiento → origen (evento del motor, documento, escritor propietario, reversos); reversión vinculada de partidas manuales | `B20/B15` | Reversos en períodos cerrados; formato de la glosa de reverso |
| Estados financieros | `estados`, `reportes-financieros` → «Balance jerárquico» | Balance, Resultados, Flujo, Cambios en patrimonio con huella verificable; jerarquía padre/hijo | `E6`, `B02`, `G-JER` | Clasificación de cuentas; política de cierre (D-01…D-07 son respuestas NO formales) |
| Cartera y proveedores | `cxc`, `cxp`, `reportes-financieros` → «Cartera vs Mayor», «Proveedores vs Mayor» | Auxiliar vs Mayor con diferencia y residuo visibles | `P4`, `B08`, `F1` | Diferencia conocida por notas sin asiento (se conserva, no se ajusta); política de contabilización de notas |
| Anticipos | `cxc` (anticipos), `reportes-financieros` → «Anticipos de clientes» | Anticipo → aplicación → reserva → devolución → reversión; reporte contra Mayor 2205 | `E3`, `B-anticipos` | Alternativas de contabilización de anticipos; anticipos históricos no acreditados quedan separados |
| Cuentas de control de terceros | (protección en el servidor) | Asientos manuales contra Clientes, Anticipos, Proveedores y Anticipos de proveedores se rechazan (409); solo escritores autorizados con auxiliar | `G-CTRL` | Escritores autorizados `MOTOR_EVENTOS` y `SALDOS_INICIALES` por suposición técnica: confirmar con Contabilidad |
| Conciliaciones | `bancos`, `conciliacion-lab` | Extracto, conciliación automática/manual, desconciliación, ingresos | `E1`, `F1` | Tolerancias y reglas de coincidencia |
| Cheques | `tesoreria` (chequeras, pagos, cheques) | Chequera, emisión, impresión sintética, entrega, anulación, reimpresión, obligación → cheque → pago CxP | `H11`, `E1` | Formatos físicos por banco (faltan muestras); cheque sin origen se señala |
| Disponibilidad bancaria | `tesoreria` → «Disponibilidad» | Saldo contable, bancario acreditado, tránsitos, cheques pendientes y compromisos; sin extracto no inventa | `G13` | Definición contable de «disponible» |
| Tránsitos y transferencias | `tesoreria` → «Tránsitos», «Transferencias», «Movimientos» | Depósito en tránsito, transferencia entre cuentas propias, notas/comisiones con regla | `G04`, `G07`, `G06/G08` | Reglas de contabilización de movimientos y de tránsito |
| Compras y ventas | `reportes-financieros` → «Compras y ventas» | Libros con IVA neto, por mes y tercero; documentos sin asiento señalados | `G-CV` | Libro fiscal oficial: homologar |
| Migración | `migracion`, `migracion-neutral` | Plantilla, vista previa sin escritura, errores, promoción y reversión por lote, auditoría | `E4`, `G1` | Archivos reales de Milenium: no se han comparado |

## Casos sintéticos sugeridos para la sesión con Contabilidad
1. Compra → recepción → factura → CxP → pago → conciliación → Mayor (E1).
2. Factura emitida → cobro → conciliación de ingreso → Mayor (E2).
3. Depósito de Q1,000 en tránsito → liquidación (G04); transferencia de Q1,250 entre cuentas propias (G07).
4. Intento de asiento manual contra Proveedores (rechazado) y reversión de una partida manual (B15).

## Límites declarados
- Sin archivos reales de Milenium comparados: homologación 0 filas.
- Aprobación empresarial: 0 filas. Políticas definitivas son de Contabilidad.
- No hay pantalla nueva única: la superficie es el recorrido por las pantallas existentes; este documento es la guía y el registro de diferencias.
