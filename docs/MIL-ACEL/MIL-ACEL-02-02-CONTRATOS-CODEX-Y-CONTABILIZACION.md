# MIL-ACEL-02-02 — Propiedad de archivos, contratos con Codex y contrato común de contabilización

## 1. Inventario de propiedad exclusiva (vigente desde este documento)

**Regla:** quien no es dueño de un archivo no lo edita. Un cambio necesario se pide por escrito al dueño con el SHA base; el dueño lo entrega o autoriza una **transferencia ordenada** (SHA + entrega de trabajo).

| Dueño | Archivos y carpetas |
|---|---|
| **Codex** | `src/lib/facturacion/**`, `src/app/api/empresas/[slug]/facturacion/**`, `src/app/api/empresas/[slug]/contabilidad/cxc*/**`, `src/lib/contabilidad/cxc/**`, `src/lib/contabilidad/cxp/**`, `src/app/api/empresas/[slug]/contabilidad/cxp*/**`, `src/lib/compras/**`, `src/lib/contabilidad/{fiscal-transaccion,autorizacion-fiscal-b1,conexion-fiscal-lectura}.ts`, `src/lib/contabilidad/{asientos,eventos,evento-snapshot,cuentas-rol,factura-emitida,periodos*}.ts`, `src/lib/tms/atribucion-fiscal-*`, `docs/MIL-CONT-0*/**`, workflows `mil-cont*`, `mil-fiscal-fuente` |
| **Claude** | `src/lib/tesoreria/**`, `src/app/api/empresas/[slug]/contabilidad/tesoreria/**`, `src/lib/fel/**` (incluye adaptador INFILE y conservación de documentos), `src/lib/reportes-semanales/**` y sus rutas/UI, `docs/MIL-TES/**`, `docs/MIL-ACEL/**`, `docs/reportes-semanales/**`, `scripts/ci/integracion/**`, `ci/integracion/**`, workflow `mil-integracion-amplio.yml`, `rep-sem-mariadb.yml`, futuros libros fiscales y migración (`scripts/migracion-milenium/**`) |
| **Compartidos con turno** (un solo editor a la vez, anunciado antes) | `src/lib/permisos-shared.ts`, `permisos-catalogo.ts`, `tenant.ts`, `.github/workflows/**` (cada workflow tiene su dueño), `sql/` |

Excepción registrada: en T1 agregué las filas `tes_*` a `permisos-shared.ts`, `permisos-catalogo.ts` y `tenant.ts` (cambios aditivos, probados con `tenant-tes.test.ts` y las 137 pruebas de permisos/tenant). Codex debe incorporarlos al integrar.

## 2. Contratos entre agentes

| ID | De → A | Contrato | Estado |
|---|---|---|---|
| C-01 | Facturación (Codex) → FEL (Claude) | `certificarFactura(facturaId)` idempotente: estados y resultados de `src/lib/fel/provider.ts`; Facturación llama dentro de su protocolo `conTransaccionFiscal` **solo para marcar estado**, la llamada de red ocurre **fuera** de transacciones con bloqueos | Propuesto |
| C-02 | Núcleo contable (Codex) → todos | **Contabilización común** (ver §3) | Por decidir por Codex |
| C-03 | CxP (Codex) ↔ Tesorería (Claude) | `reservarPago`, `confirmarPago`, `reversarPago`; orden de bloqueos: autorización → entidad → factura/pago CxP → cuenta bancaria → chequera → número. Un pago CxP nunca se reversa si su cheque está ENTREGADO/COBRADO (T3) | Propuesto en MIL-TES-01 |
| C-04 | Fiscal B1 (Codex) → todos | `conTransaccionFiscal`/`autorizarFiscalB1Tx`: **A+B1 NO APROBADO**; Tesorería solo se conecta cuando se apruebe (`proteger()` en `tesoreria/http.ts`) | Vigente |
| C-05 | Migración (Claude) → núcleo contable (Codex) | Importación de saldos de apertura como asientos de tipo APERTURA mediante C-02 | Por definir |
| C-06 | Facturación/CxP (Codex) → libros fiscales (Claude) | Vistas de solo lectura: documento, fecha, base, IVA, retenciones, estado, entidad | Por definir |
| C-07 | Codex → CI (Claude) | Cada corrección de prueba retira su línea de `ci/integracion/fallas-conocidas.tsv`; el CI avisa cuáles ya pasan | Vigente |

## 3. Contrato común de contabilización (preparado, sin código nuevo)

**Hallazgo clave:** Codex ya tiene la infraestructura que el contrato necesita y no debe duplicarse: `cont_eventos` + `registrarEventoContableTx` (idempotencia por `clave_evento`, huella canónica, asiento en la misma transacción, orden de bloqueos de ámbito). Hoy está **atada a facturas** (`factura_id` FK; `TIPOS_EVENTO = FACTURA_EMITIDA | COBRO_CONFIRMADO | RETENCION_NO_EMITIDA`; `COBRO_CONFIRMADO` bloqueado) y **sin llamadores productivos**. Por eso no escribí un segundo mecanismo.

### 3.1 Qué hay que decidir (Codex, dueño)
Generalizar el origen: `origen_tabla` + `origen_id` (con FK lógica validada por servicio o columnas nulas por tipo) en lugar de `factura_id` exclusivo, y ampliar `TIPOS_EVENTO`. Dos opciones: **(a)** una tabla puente `cont_evento_origenes` para orígenes nuevos sin tocar el esquema existente (recomendada: aditiva, no requiere ALTER de `cont_eventos`); **(b)** ALTER de `cont_eventos`. Ambas exigen migración en lab primero.

### 3.2 Contrato (interfaz propuesta)
```
EventoEconomico = { tipo, origen: {tabla, id}, empresaId, entidadId, fecha, moneda, importes (decimal string), snapshot }
ReglaContable   = { tipo, version, estado: SINTETICA | PROPUESTA | APROBADA, lineas: [{ rol | cuentaId, lado, importe }] }
contabilizarTx(conn, ambito, evento, regla) -> { asientoId, repetido }   // misma transacción del evento, idempotente por clave
reversarEventoTx(conn, ambito, eventoId, motivo) -> contra-asiento vinculado (hoy no existe: fila B15)
```
Reglas: (1) **una regla `APROBADA` por tipo y entidad es obligatoria en producción**; `SINTETICA` solo se acepta en bases de laboratorio (bandera de entorno de laboratorio, nunca en el servidor real); (2) la regla se versiona y la versión queda en el evento; (3) sin cuenta resuelta por rol → 409 y **no** se registra nada; (4) el período debe estar abierto (`comprobarPeriodoAsiento`); (5) montos con `Decimal`, cuadre exacto; (6) sin llamadas externas dentro de la transacción.

### 3.3 Reglas sintéticas para desarrollar sin esperar a Contabilidad
Un juego de reglas claramente marcado como sintético, con cuentas ficticias de laboratorio (nunca códigos reales de Milenium), para los cuatro recorridos pedidos:

| Recorrido | Eventos | Estado actual |
|---|---|---|
| Compra → obligación → pago → banco → partida | `CXP_FACTURA_REGISTRADA`, `CXP_PAGO_APLICADO` (+ `TES_DESEMBOLSO_EMITIDO` en T3) | Ningún evento existe; CxP no genera asientos |
| Factura → CxC → cobro → partida | `FACTURA_EMITIDA` (existe), `COBRO_CONFIRMADO` (**bloqueado**) | Solo propuesta en `poliza-venta.ts` |
| Voucher → desembolso → movimiento bancario → partida | `TES_DESEMBOLSO_*` | Depende de T2/T3 |
| Partidas → Mayor → balance → estados | Existen Mayor y balance; estados son de laboratorio | Parcial |

### 3.4 Qué haré yo una vez decidida la opción (a) o (b)
Entrego en mi lado, sin editar archivos de Codex: reglas sintéticas y su validador, pruebas de recorrido en MariaDB 11.8.9 (eventos → asiento → Mayor → balance), y los adaptadores de Tesorería. A Codex le solicito: la generalización del origen, los eventos de CxP/CxC y el reverso.

## 4. Solicitudes concretas a Codex (en orden)
1. Elegir (a) o (b) para el origen del evento y publicar su SHA.
2. Cerrar B1 con todos los escritores y avisar el SHA (bloquea la conexión fiscal de Tesorería).
3. Corregir las 46 pruebas (documento 01) y decidir la clase D.
4. Liberar `COBRO_CONFIRMADO` y definir sus reglas con Contabilidad.
5. Confirmar la propiedad de archivos de §1 o proponer cambios.

## 5. Transferencias que recomiendo evaluar
Ninguna por ahora. La única candidata es el **reverso/contra-asiento** (B15), que Codex puede entregar junto con el evento; si no cabe en su calendario, pediría la transferencia ordenada de `reversarEventoTx` con SHA.
