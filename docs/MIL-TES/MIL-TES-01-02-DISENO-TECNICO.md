# MIL-TES-01 · 02 — Diseño técnico y funcional de Bancos y Tesorería

Estado: **PROPUESTA para revisión. No hay código de aplicación, ni migración aplicada, ni datos reales.** Base de lectura: rama de Codex en `f9a46189`. Esquema borrador: [`borrador-sql/TES-01-propuesta-esquema.sql`](borrador-sql/TES-01-propuesta-esquema.sql). Inventario: [`MIL-TES-01-01`](MIL-TES-01-01-INVENTARIO-Y-BRECHAS.md).

## 1. Principios

1. **Un solo evento económico.** El pago a proveedor ya existe como `cxp_pagos` (obligación saldada). Tesorería no lo duplica: crea el **instrumento** (cheque o transferencia) que lo respalda y lo vincula. Un pago, un cheque, un asiento: nunca tres fuentes sumables.
2. **Reutilizar, no reemplazar.** Catálogo `cont_cuentas_bancarias`, `registrarAsientoTx`, `cuentas-rol`, Mayor bancario, núcleo comparador de conciliación, `pdf-lib`/`pdfkit`, monto en letras, patrón de confirmaciones (idempotencia + anulación con motivo).
3. **Nada inventado.** Formatos de cheque, reglas de vigencia, asientos de egreso, segregación y numeración de vouchers son **parámetros o decisiones** (documento 00, §4); mientras no estén configurados, la operación que dependa de ellos **falla cerrada**.
4. **Todo ámbito por `(empresa_id, entidad_id)`** con FK compuestas; empresa, entidad y usuario salen de la sesión del servidor, nunca del cliente.
5. **Sin borrado.** Todo se anula con motivo y queda en historial; las tablas usan `ON DELETE RESTRICT`.

## 2. Modelo de datos propuesto (prefijo `tes_`, solo tablas nuevas)

| Tabla | Propósito | Claves e invariantes (verificadas en el ensayo §9) |
| --- | --- | --- |
| `tes_politica_entidad` | Política por entidad: modo de segregación, segunda firma desde un monto, vigencia de cheque. `NULL` = no configurado. | PK (empresa, entidad); `CHECK` de valores positivos. |
| `tes_formatos_impresion` | Formato de impresión por cuenta bancaria, versionado (ancho/alto mm, `layout` JSON, huella). Un formato APROBADO no se modifica: se crea otra versión. | UNIQUE (cuenta, nombre, versión); FK a `cont_cuentas_bancarias` del mismo ámbito. |
| `tes_chequeras` | Rango de correlativos por cuenta (serie opcional, inicial, final, siguiente). Estados `ACTIVA/SUSPENDIDA/AGOTADA/CERRADA`. | `CHECK` de rango; los traslapes los impide el servicio bajo bloqueo de la cuenta (no hay restricción de rangos en MariaDB). |
| `tes_desembolsos` | **Voucher / comprobante de egreso.** Instrumento `CHEQUE` o `TRANSFERENCIA`, beneficiario, monto, moneda, concepto, `cxp_pago_id` (opcional), `asiento_id` (opcional). | UNIQUE por clave de idempotencia y por número de voucher; FK compuesta a `cxp_pagos` y `cont_asientos`; `CHECK` monto > 0. |
| `tes_cheques` | Cheque físico de un desembolso (0..1). Número asignado al emitir. | **UNIQUE (cuenta, serie, número)**: imposible duplicar correlativos (varios `NULL` pendientes sí); `CHECK` de coherencia estado/número y de motivo obligatorio al anular. |
| `tes_impresiones` | Una fila por impresión: `secuencia` 1 = original, >1 = reimpresión (exige motivo), formato y su huella. | UNIQUE (cheque, secuencia). |
| `tes_eventos` | Historial append-only de toda transición (chequera, formato, desembolso, cheque) con usuario, motivo y detalle. | Índice por objeto. Inmutabilidad por trigger (patrón REP-SEM-08-002) solo si se autoriza. |

Relaciones: `cont_entidades 1─N cont_cuentas_bancarias 1─N tes_chequeras 1─N tes_cheques N─1 tes_desembolsos N─0..1 cxp_pagos`; `tes_desembolsos N─0..1 cont_asientos`; `tes_cheques 1─N tes_impresiones N─1 tes_formatos_impresion`.

**Fases posteriores (sin DDL todavía, por depender de formatos/decisiones no acreditados):** `tes_extracto_lineas`, `tes_conciliaciones`, `tes_conciliacion_vinculos` (T5); `tes_lotes_pago`, `tes_lote_pago_lineas` (T6, SKAS).

**Monedas.** El cheque y el desembolso toman la moneda de la cuenta bancaria (`GTQ`/`USD`). Aplicar a facturas de otra moneda se bloquea en las fases iniciales; la conversión depende de la política que Codex y Contabilidad definan en CxC/CxP.

## 3. Máquinas de estados

### 3.1 Desembolso (voucher)

```
BORRADOR ──solicitar──▶ SOLICITADO ──autorizar──▶ AUTORIZADO ──emitir──▶ EMITIDO ──liquidar──▶ LIQUIDADO
   ▲  │                    │  │                      │                      │
   │  └────anular──────────┼──┴──────anular──────────┴────anular────────────┘      (LIQUIDADO no se anula: se reversa)
   └──────devolver─────────┘                                                         ANULADO (terminal, con motivo)
```

| Transición | Quién (permiso) | Condiciones | Efectos |
| --- | --- | --- | --- |
| BORRADOR→SOLICITADO | `tes_desembolso_preparar` | Cuenta activa; monto/moneda coherentes; si hay `cxp_pago_id`: pago `REGISTRADO`, mismo proveedor y entidad, sin otro desembolso vigente, monto = total del pago | Congela huella. |
| SOLICITADO→BORRADOR | autorizador | Motivo obligatorio | Devuelve al preparador. |
| SOLICITADO→AUTORIZADO | `tes_desembolso_autorizar` | Distinto del preparador (segregación); segunda firma si monto ≥ umbral configurado; asigna `numero_voucher` | Evento. |
| AUTORIZADO→EMITIDO | `tes_cheque_emitir` / `tes_transferencia_ejecutar` | Cheque: ver 3.2. Transferencia: se registra **referencia bancaria** y fecha de ejecución (manual, con evidencia opcional; sin archivo bancario) | Evento. |
| EMITIDO→LIQUIDADO | `tes_cheque_cobrado` o confirmación de transferencia / conciliación | Cheque COBRADO o transferencia confirmada | Cierra pendientes. |
| *→ANULADO | `tes_desembolso_anular` | Estado ≠ LIQUIDADO; motivo obligatorio; cheque numerado → cheque ANULADO (número consumido); si hay asiento → contra-asiento (no se borra) | Evento; libera el vínculo CxP. |
| LIQUIDADO→reverso | `tes_desembolso_reversar` | Solo con contra-asiento y política de Contabilidad (D-06) | Evento. |

### 3.2 Cheque

```
PENDIENTE (sin número) ──emitir (asigna número + 1.ª impresión)──▶ EMITIDO ──entregar──▶ ENTREGADO ──cobrado──▶ COBRADO
        │                                                             │                      │
        └────────────────────── anular (motivo) ───────────────────────┴──────────────────────┴─▶ ANULADO (el número queda consumido)
```

- **Numeración atómica:** al emitir, en una transacción: bloquear la cuenta bancaria → chequera `ACTIVA` con número disponible → asignar `siguiente_numero` → registrar impresión 1 → avanzar la chequera (y `AGOTADA` si corresponde). Duplicados imposibles por `UNIQUE (cuenta, serie, número)` además del bloqueo.
- **Reimpresión:** mismo número, `secuencia` +1, motivo y permiso `tes_cheque_reimprimir`; si el papel se arruinó físicamente se **anula** el cheque (el número se consume) y se emite otro con número nuevo.
- **Anulación:** motivo obligatorio, usuario y fecha; nunca borra; el número anulado no se reutiliza.
- **Pendientes:** *por entregar* = `EMITIDO`; *por cobrar* = `ENTREGADO`. *Vencido* es un **indicador informativo** derivado de `vigencia_cheque_dias` (si está configurada); no es un estado ni cambia saldos (D-04).
- Cheque `PENDIENTE` no tiene número ni chequera; los `CHECK` de la tabla lo imponen.

### 3.3 Chequera y formato

Chequera: `ACTIVA ⇄ SUSPENDIDA`, `ACTIVA → AGOTADA` (automático) y `→ CERRADA` (manual; los números sin usar se registran como inutilizados en el evento). Formato: `BORRADOR → APROBADO → RETIRADO`; solo `APROBADO` imprime.

## 4. Permisos y segregación de funciones

Permisos nuevos en `permisos-catalogo.ts` siguiendo el patrón de CxP; **ningún rol por defecto**:

`tes_ver`, `tes_bancos_gestionar`, `tes_chequeras_gestionar`, `tes_formatos_gestionar`, `tes_formatos_aprobar`, `tes_desembolso_preparar`, `tes_desembolso_autorizar`, `tes_cheque_emitir`, `tes_cheque_reimprimir`, `tes_cheque_entregar`, `tes_cheque_cobrado`, `tes_transferencia_ejecutar`, `tes_desembolso_anular`, `tes_desembolso_reversar`, `tes_contabilizar`, `tes_conciliar`, `tes_conciliacion_cerrar`, `tes_politica_gestionar`.

Matriz de incompatibilidades **propuesta** (la política real está **pendiente de ratificación administrativa**; por defecto `ESTRICTA` y falla cerrada):

| Un mismo usuario no puede… | …y además |
| --- | --- |
| preparar | autorizar el mismo desembolso |
| autorizar | emitir/imprimir el cheque, ni ejecutar la transferencia |
| emitir/imprimir | marcarlo cobrado ni cerrar la conciliación que lo incluye |
| entregar | autorizar el mismo cheque |
| solicitar la anulación | ser el único aprobador de una anulación de un cheque ya entregado |
| gestionar chequeras/formatos | emitir con ellos (aprobar un formato ≠ crearlo) |

`segregacion_modo = CONFIGURADA` permite al administrador relajar pares concretos (cada relajación queda en `tes_eventos`); no se activa hasta que se ratifique. Los controles se aplican **en el servidor, dentro de la transacción**, comparando `preparado_por`/`autorizado_por` guardados; la UI solo oculta botones. Sin permiso efectivo vigente (incluida revocación concurrente, releyendo permisos dentro de la transacción como hizo F6) la operación se deniega.

## 5. Concurrencia y orden de bloqueos

Orden global propuesto (a validar con Codex en laboratorio): **(1)** objetos CxP si participan (`cxp_pagos`, luego `cxp_facturas` por id ascendente, como hoy) → **(2)** `cont_cuentas_bancarias` de la cuenta → `tes_chequeras` por id → `tes_desembolsos` → `tes_cheques` → `tes_impresiones` → **(3)** ámbito y cuentas contables por id ascendente (lo que ya hace `registrarAsientoTx`) → escritura de `tes_eventos`. Todas las operaciones usan `READ COMMITTED`, revalidan estado y `version` bajo bloqueo (control optimista) y tienen idempotencia (`clave_idempotencia` + `huella`; misma clave con otro contenido ⇒ 409).

## 6. Contratos de integración con los componentes de Codex

| # | Componente de Codex | Lo que Tesorería **consume** (sin modificarlo) | Lo que se **solicita** a Codex (decisión suya) |
| --- | --- | --- | --- |
| C1 | **CxP** `cxp/pagos.ts` | `obtenerPago`, saldos y estado del pago; FK a `cxp_pagos(empresa, entidad, id)`. | (a) Variante con conexión del llamador de la validación del pago (`…Tx`) para leerlo bajo el mismo bloqueo; (b) un **puerto** para que `reversarPago` se niegue si el pago tiene un desembolso `EMITIDO`/`LIQUIDADO` (mismo patrón que `ProveedorFiscalTx`: Tesorería provee la implementación, CxP no importa tablas `tes_*`). |
| C2 | **Núcleo contable** `asientos.ts`, `cuentas-rol.ts`, períodos | `registrarAsientoTx` dentro de la transacción de Tesorería; control de período ya incluido; auditoría. | Nuevos **roles** de egreso (proveedores por pagar, cheques emitidos no cobrados) y el esquema de contra-asiento; **clave de origen idempotente** para el asiento (hoy el origen se revisa en C3C-9/10 a posteriori). No se contabiliza nada hasta que Contabilidad acredite las cuentas (D-02). |
| C3 | **Autorización fiscal / acceso por entidad** | El guard `requireTenant…` y el ámbito de entidad vigentes. | Si Codex define una autorización individual por entidad (#555), Tesorería la adopta con el mismo puerto; hasta entonces hereda la política por módulo/empresa y **no** la refuerza por su cuenta. |
| C4 | **CxC / confirmaciones bancarias** | Patrón de idempotencia/anulación/evidencia; la cuenta bancaria como catálogo común. | Ninguna. Cobros y egresos permanecen separados. |
| C5 | **Facturación/FEL, TMS fiscal (B1)** | — | Ninguna: Tesorería no usa el helper `conTransaccionFiscal` (es para viajes). |
| C6 | **Mayor bancario** (`bancos-mayor.ts`) | Líneas contables de la cuenta para conciliar. | Ninguna. |

## 7. Impresión

- Motor propio mínimo sobre `pdf-lib` (ya dependencia): lee un formato `APROBADO` de `tes_formatos_impresion` y pinta campos en coordenadas milimétricas: fecha, beneficiario, monto numérico, **monto en letras** (reutilizar `numero-letras`), concepto, número, y talón/voucher.
- **Los formatos de banco no se inventan.** Tesorería sube/calibra el layout con una **hoja de calibración** (cuadrícula y marcas generadas con datos sintéticos) sobre un cheque físico de muestra; un formato requiere aprobación de otra persona antes de poder imprimir cheques reales.
- Fail-closed: la impresión registra primero la fila de `tes_impresiones`; si no puede registrarse no se entrega el archivo. Cada PDF lleva marca visible «REIMPRESIÓN n» cuando `secuencia > 1`.
- Sin marcas de agua ni datos bancarios completos en pantalla; la referencia bancaria completa nunca se expone (regla de BAN-01).

## 8. Propuesta de interfaz (rutas bajo `/e/[slug]/contabilidad/tesoreria`)

| Pantalla | Contenido |
| --- | --- |
| **Resumen** | Tarjetas: por autorizar, por emitir/imprimir, por entregar, por cobrar, vencidos (si hay vigencia), chequeras por agotarse; filtro por entidad y cuenta. |
| **Cuentas** | Extiende la pantalla actual de bancos: alta/edición/inactivación y formato de impresión asociado (solo con `tes_bancos_gestionar`). |
| **Chequeras** | Lista, alta (cuenta, serie, rango), suspender/cerrar, consumo y números inutilizados. |
| **Desembolsos / Vouchers** | Lista con filtros por estado; detalle con línea de tiempo (`tes_eventos`); acciones según permiso y estado; PDF del voucher. |
| **Bandeja de autorización** | Solo `SOLICITADO`; muestra monto, beneficiario, facturas CxP vinculadas y por qué no puede autorizar (segregación). |
| **Cola de impresión** | `AUTORIZADO` y `EMITIDO` con vista previa; botón Emitir/Imprimir; reimpresión con motivo. |
| **Pendientes** | Por entregar / por cobrar con antigüedad; marcar entregado y cobrado. |
| **Formatos** | Editor de layout con hoja de calibración y flujo borrador→aprobado. |
| **Conciliación** (T5) | Extracto vs libro; vínculos, ambiguos y diferencias; cierre y deshacer. |
| **Política** | Segregación, segunda firma, vigencia (solo administrador). |

Se mantiene la apariencia y navegación contables, estados de carga/vacío/error y respuestas `private, no-store`.

## 9. Ensayo del esquema (únicamente la propuesta de DDL)

Esquema probado en MariaDB **10.11.14** local y desechable (no 11.8.9; la validación en 11.8.9 queda para T1 en CI), con tablas padre mínimas sintéticas y el `CREATE TABLE` real de `cont_cuentas_bancarias`. Resultado: las 7 tablas se crean y las restricciones rechazan: chequera con cuenta de otra entidad (1452), rango inválido (4025), **número de cheque duplicado (1062)**, cheque emitido sin número (4025), anulación sin motivo (4025), reimpresión sin motivo (4025), borrar una cuenta con chequera (1451), segunda firma negativa (4025) y voucher duplicado (1062); y permiten varios cheques pendientes sin número y una anulación con motivo. Base eliminada, 0 residuales. No se ejecutó nada en una base real. **Esto valida la forma del esquema, no el comportamiento del servicio (no existe todavía).**

## 10. Integración posterior con SKAS (evaluación; sin implementar)

SKAS sigue siendo el motor de planillas; Tesorería **no calcula nómina**. Opciones, de menor a mayor acoplamiento: **(A)** partida/pago consolidado manual por planilla; **(B)** importación Excel/CSV de un *resumen de pago* (empleado, neto, forma de pago) generado por SKAS; **(C)** importación de partidas ya generadas por SKAS; **(D)** API solo si el proveedor confirma una interfaz autorizada. Requisitos comunes para cualquiera: clave de idempotencia por (empresa, entidad, período, origen, huella del archivo); lote atómico con rechazo total ante una línea inválida; vínculo `lote → desembolsos/cheques` y `lote → asiento`; reverso del lote completo; cuadre a centavo contra el total de SKAS; y segregación entre quien importa y quien autoriza. La tabla `rrhh_planilla_lineas` (`forma_pago`, `estado_pago`, `ref_pago`) de la plataforma es un posible consumidor, pero **no se sabe** si convive con SKAS o lo sustituye parcialmente. Se necesita una **muestra anonimizada y el canal actual** (D-08) antes de diseñar el contrato.

## 11. Estrategia de pruebas

Unitarias puras (máquinas de estado, segregación, monto en letras, layout); HTTP con guard real y permisos revocados; **MariaDB 11.8.9 desechable** con esquemas reales: correlativos con N emisiones concurrentes (sin duplicados ni saltos no registrados), emisión vs agotamiento de chequera, anulación vs entrega concurrentes, doble autorización, idempotencia, vínculo CxP vs reverso de pago concurrente, rollback ante fallo de auditoría, aislamiento entre empresas/entidades, y mutaciones de código con la misma disciplina de F2–F6. Evidencia en el CI de la rama con su propio workflow.
