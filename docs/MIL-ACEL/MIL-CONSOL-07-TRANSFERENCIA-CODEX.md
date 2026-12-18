# MIL-CONSOL-07 — Transferencia para Codex

Rama `claude/milenium-consolidacion-lab`, CI «MIL integración amplia» 50384791464 (a7240937) verde tras dos reintentos de fallas de infraestructura del navegador de desarrollo (ocurrieron en secciones anteriores a las nuevas y no repitieron); CxC verde.

## 1. Protocolo de bloqueos (cierra la incompatibilidad E04 ↔ E08)
Orden canónico: **documentos CxP (id ascendente) < empresa → entidad (`bloquearAmbito`) < B1 < documentos CxC < regla/roles del motor < período y cuentas.**
- **E04 (emisión, cobro, límites)**: ya lo cumple (empresa/entidad → `fact_facturas`). **No requiere cambios.**
- **Familia CxP** (nota de crédito, obligación, programación, pago de Tesorería, anticipos): ya lo cumple (factura CxP → empresa/entidad). No requiere cambios. Un intento de reordenar estos escritores a «empresa/entidad primero» rompió `nc-retencion.db.test.ts` y `obligacion-bloqueos.db.test.ts` y se revirtió.
- **E08 (`aplicarCompensacionCxpTx`)** cruza ambas familias: toma facturas CxP → empresa/entidad → B1 y luego ejecuta el callback **`bloquearCxc(c)`** que le pasa el llamador (debe bloquear las facturas CxC y devolver `{ clienteNit }`). **El llamador NO debe tomar empresa/entidad ni documentos CxC antes de llamar a E08.** `clienteNit` directo sigue aceptado pero no recomendado (no protege el documento CxC).
- **E11/E12**: los invoca quien ya tomó empresa/entidad antes de su documento CxC (igual que E04).
- Prueba cruzada en MariaDB (`recorridos-consolidados.db.test.ts`, «B (MIL-CONSOL-07)»): 4 llamadores de E08 + 4 emisiones tipo E04 + 3 simuladores de la familia CxP + E12 + E11 en paralelo sin 1213/1205; 12 compensaciones concurrentes sobre 600.00 de saldo → exactamente 6 aplican y el resto `SOBREAPLICACION`; el orden inverso (documento CxC antes de empresa/entidad) produce exactamente un 1213 revertido sin escrituras.
- Límite de la prueba: las notas de crédito reales no se pudieron incluir en esa carrera (`OPERACION_NO_HABILITADA` en esa entidad), por lo que la familia CxP se simula con su mismo orden de bloqueos; la concurrencia real nota↔pago de Tesorería sigue cubierta por `nc-retencion.db.test.ts`.

## 2. Regla nueva para MariaDB ≥ 11.6 (`innodb_snapshot_isolation=ON`)
Una lectura consistente (SELECT sin `FOR UPDATE`) antes de ganar el bloqueo que serializa a los escritores deja la instantánea anterior al commit del escritor previo; el `FOR UPDATE` posterior sobre una fila ya modificada (p. ej. `cont_control_libro` dentro de `contabilizarTx`) falla con **errno 1020**. **Primero los bloqueos, después las lecturas simples.** E08 se corrigió (la guarda de laboratorio va después de `bloquearAmbito`). Los escritores de E04/E13 deben respetarlo; no se auditaron todos los escritores existentes con esta variable.

## 3. E04 — coexistencia acreditada (pantalla y navegador siguen siendo de Codex)
Prueba consolidada «E04 (MIL-CONSOL-07 A)» con emisión REAL (borrador → certificación simulada → emisión): control habilitado sin política aprobada rechaza (409 «No hay política de crédito aprobada.», sin asiento); política BLOQUEAR con aprobación de otra persona; emisión dentro del límite; emisión que excede rechazada sin asiento, FEL ni cambio de estado y con decisión `BLOQUEAR`; cobro que libera crédito y permite emitir; 3 emisiones concurrentes por un margen para 2 (exactamente 2 pasan); exposición ≤ límite; variación del Mayor de Clientes = variación de exposición; aislamiento por moneda (USD), entidad (B) y empresa (2); revocación que vuelve a rechazar; historial BORRADOR→SOLICITADA→APROBADA→REVOCADA. **No se reclasifica E04**: faltan pantalla y recorrido de navegador. Observación: el control habilitado **falla cerrado** sin política (decisión de Codex; se documenta, no se cambió).

## 4. Contratos nuevos en Tesorería (escritores propios; Codex solo los consume)
- **I04 `tesoreria/vouchers.ts`**: `generarVoucher(a, actor, d, existente?)` acepta la conexión de otro escritor; idempotente por `clave`+huella; un voucher vigente por origen y tipo; numeración sintética consecutiva por serie (bloqueo de serie). No contabiliza.
- **H13 `tesoreria/cheques-posfechados.ts`**: superpone sobre `tes_cheques`. Guardas llamadas desde los escritores propietarios: `exigirPosfechadoEntregableTx` en `entregarCheque` y `exigirCobroNoAnticipadoTx` en la conciliación. `anularCheque` acepta ahora la conexión existente (`existente?`) para que la cancelación de un posfechado anule el cheque en la misma transacción. Sin política configurada no se permite posfechar. La emisión de un cheque posfechado se contabiliza con la **fecha del cheque** (escritor existente, sin cambiar): esa fecha debe caer en un período abierto.
- No existe regla de disponibilidad «DESDE_FECHA»: hoy el cheque resta desde la emisión (G13 sin cambios).

## 5. Pendiente de Codex (según instrucción del usuario)
E13 y los pendientes de navegador de E04. Las pantallas nuevas están en las pestañas «Series y vouchers» y «Cheques posfechados» de Tesorería.

## 6. Reglas de prueba descubiertas
- El Diario pagina a 100 asientos: los recorridos de navegador deben consultar por `numero` exacto (B15 se ajustó).
- Los cheques de apoyo de pruebas deben anularse al final o contaminan el reporte H11 («sin origen acreditado»).
- Autorizar/cancelar usan permisos distintos (`tes_autorizar` vs `tes_cheques`): el usuario 92 solo autoriza.
