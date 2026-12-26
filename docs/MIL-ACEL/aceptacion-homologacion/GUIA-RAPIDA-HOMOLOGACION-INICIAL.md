# Guía rápida de homologación inicial — 15 recorridos prioritarios

**Alcance:** primera ronda de aceptación empresarial sobre el artefacto de homologación (datos **sintéticos**, certificación fiscal **simulada**). **No sustituye** al guion completo: los 15 recorridos son un **subconjunto ordenado de `GUION-PRUEBAS-MANUALES.csv` (770 pasos)**; cubren 371 pasos (48 %). Los criterios de aprobación y rechazo de `PAQUETE-ACEPTACION.md` §6 **siguen íntegros** y aplican a cada recorrido; los 770 pasos y sus cifras de control no se eliminan ni se reducen. Aprobar esta guía **no** aprueba el módulo completo ni la producción. A+B1: **NO APROBADO**; matriz 177/195 = 90,8 % sin cambios.

## Cómo usarla
1. Una sola persona prepara el servidor de pruebas (ver `INFORME-HOSTINGER-03.md`) y entrega las credenciales de `hom-usuarios.txt` por canal seguro.
2. Se ejecuta **en este orden** (R01 → R15); cada recorrido corresponde a las filas indicadas del CSV, en su orden, con el rol sugerido. En el CSV se anota «Resultado obtenido» y «Aprueba / Rechaza» fila por fila.
3. Un recorrido se aprueba solo si **todas** sus filas están en Aprueba y las cifras coinciden al centavo. Una divergencia detiene ese recorrido (se anota, no se corrige a mano en la base).
4. Al terminar los 15 recorridos, la decisión es: **continuar** con el resto del guion (los pasos no cubiertos), **corregir** (si hay rechazos) o **detener**.

## Recorridos
| N.º | Recorrido | Rol(es) | Filas del guion | Pasos | Cifras de control que deben coincidir |
|---|---|---|---|---|---|
| R01 | Facturación manual (borrador → emisión → asiento → anulación) | u91 Contador A | FAC-171…FAC-200 | 30 | Borrador Q1,680.00 (1,500.00 + IVA 180.00); edición 2,464.00; un solo asiento y un solo reverso al anular |
| R02 | Venta de contado y a crédito → cobro | u91 Contador A | FAC-146…FAC-170 | 25 | Crédito: Clientes +1,120; cobro parcial 420.00 deja saldo 700.00; cobro de 700.00 deja cartera en 0 |
| R03 | Cuotas y cobro parcial | u91 Contador A | CXC-001…CXC-007 | 7 | Cobro parcial 550.00; saldos por cuota 0.00 / 196.67 / 373.33 |
| R04 | Control de crédito del cliente | u91 Contador A | CXC-017…CXC-029 | 13 | Exceso de Q0.01 sobre el límite se rechaza; llegar exacto a 112.00 se permite; el cobro libera el crédito |
| R05 | Compensación cliente ↔ proveedor | u91 Contador A | CXC-008…CXC-016 | 9 | Mayor de Clientes −400.00 y de Proveedores −400.00, sin movimiento bancario |
| R06 | Solicitudes de pago a proveedores (Compras y CxP) | u91 Contador A / u92 Autorizador A | CXP-005…CXP-027 | 23 | u91 solicita y u92 revisa; la autorización se consume una sola vez (el reuso se rechaza); otra empresa no ve las solicitudes |
| R07 | Devoluciones de compra | u91 Contador A | CXP-068…CXP-086 | 19 | Devolución parcial 4 de 10 = Q240.00; una sola nota; pasivo −Q240.00 una vez |
| R08 | Retenciones y constancias | u91 Contador A | CXP-028…CXP-045 | 18 | Constancias Q250.00 / Q300.00; con las tres constancias la diferencia es 0.00 |
| R09 | Tesorería: bancos, conciliación y cheque recibido | u91 Contador A | TES-001…TES-004; TES-013…TES-021; TES-034…TES-047 | 27 | Disponibilidad: contable 3000.00, bancario 3250.00; cobro con cheque: Bancos +1,120 / Clientes −1,120 |
| R10 | Caja chica, fondos y liquidaciones | u91 Contador A / u92 Autorizador A | CAJ-001…CAJ-012; CAJ-041…CAJ-072 | 44 | Fondo Q1,000 → Q850 liquidados → Q150 devueltos; entrega Q500, respaldo Q600, reintegro Q100; arqueo que no cuadra registra diferencia y no ajusta |
| R11 | Inventario de canecas (FIFO) | u91 Contador A | CAN-001…CAN-054 | 54 | Costo FIFO exacto de las capas; salida de 5 canecas que cruza capas |
| R12 | Notas fiscales (crédito/débito) sobre factura | u91 Contador A / u94 Aprobador | FIS-051…FIS-064 | 14 | Nota aplicada: cartera Q820.00 y Mayor de Clientes −Q100.00 una sola vez; reversa autorizada Q1,020.00 / Q200.00 |
| R13 | Seguridad: permisos, B1 y segregación de funciones | u91, u92, u93 Sin B1, u94, u98 Contador B | SEG-001…SEG-013; SEG-059…SEG-074 | 29 | Sin segunda persona no se registra el ajuste (rechazo 4xx, nunca 5xx); reenviar la misma clave no duplica; la autorización emitida por quien ejecuta se rechaza; la entidad B se diagnostica aparte |
| R14 | Estados entre entidades (informativos) | u91 Contador A | EST-001…EST-017 | 17 | Ventas comunes 1,000.00 y 700.00; suma informativa 1,700.00 rotulada «no consolidada» |
| R15 | Reportes Semanales → Facturación → CxC → Cobro → Conciliación → Mayor → Reversión → Refacturación | lab.admin / lab.aprobador | REP-001…REP-042 | 42 | Factura idempotente (4 reintentos = una); residuo contable 0.00; conciliaciones de solo lectura |

## Por qué estos 15
- **Dinero que entra** (R01–R05, R15): emisión, crédito, cuotas, compensaciones y el recorrido de Reportes Semanales hasta Mayor y refacturación.
- **Dinero que sale** (R06–R08, R10): pagos, devoluciones, retenciones, fondos y liquidaciones.
- **Bancos e inventario** (R09, R11) y **cumplimiento fiscal** (R12).
- **Controles** (R13): permisos, B1 y segregación — sin esto ninguna cifra es confiable.
- **Presentación** (R14): estados informativos, rotulados como no consolidados.

## Fuera de esta guía (siguen en el guion completo)
Cierre acreditable (CIE), reglas y vigencias fiscales (FIS-001…050), envío de documentos y facturación recurrente (FAC-116…145), importación de extractos y flujo de efectivo (TES-005…033), activos y presupuestos (CAJ-013…040), gastos operativos y órdenes de compra (CXP-046…067, 087…111), recuperación de certificación (REC), pantallas (EST-018…028, SEG-014…058) y el resto de FAC (FAC-001…115). Funcionalidad **excluida** del primer alcance: ver `PAQUETE-ACEPTACION.md` §7.

## Decisión al cierre de la guía
| Resultado | Qué sigue |
|---|---|
| 15 recorridos aprobados | Completar el guion (pasos pendientes) y registrar decisiones de `REGISTRO-DIFERENCIAS-MILENIUM.csv` |
| Algún rechazo | Se corrige el defecto (nuevo candidato) y se repite **solo** el recorrido rechazado más los que dependan de él |
| Cifras que no coinciden o dato no sintético | Se detiene la homologación y se informa a ChatGPT/Walter |
