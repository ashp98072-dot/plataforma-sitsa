# MIL-TES-01 · 01 — Inventario funcional y brechas de Tesorería

Base: `codex/milenium-integracion-consolidada` en `f9a4618972ca37ef48b53d9d6df065882712edbd` (lectura). Rama de trabajo: `claude/milenium-tesoreria`.
Alcance: solo Bancos y Tesorería. Se reutilizan las auditorías ya publicadas ([MIL-CONT-05](../MIL-CONT-05-INVENTARIO-PLAN-SUSTITUCION.md), [MIL-BAN-01](../MIL-BAN-01-CATALOGO-BANCARIO.md), [MIL-BAN-03](../MIL-BAN-03-MOVIMIENTOS-MAYOR.md), [MIL-CONT-05C](../MIL-CONT-05C-LABORATORIO-BANCARIO.md), [roles y bancos](../CONTABILIDAD-PARAMETRIZACION-ROLES-BANCOS.md), [M1B](../MILENIUM-M1B-CALIBRACION-PROCESOS.md), [CxP M-3B1](../CXP-M3B1-PAGOS-ISR.md), [matriz CxP](../MIL-CXP-06/02-MATRIZ-MILENIUM.md)). No se repitió ninguna auditoría general ni se consultó Milenium, SKAS, producción ni datos reales.

Lectura de los estados: **EXISTE** = código presente en esta rama; **PARCIAL** = existe una parte reutilizable; **NO EXISTE** = no se encontró en las rutas revisadas (no prueba que no exista en otro lugar); **NO ACREDITADO** = falta una regla, formato o decisión de negocio. Un archivo en la rama no demuestra que esté desplegado, migrado ni en uso.

## 1. Inventario por componente

| Componente solicitado | Estado | Qué existe y dónde | Qué se reutiliza / qué falta |
| --- | --- | --- | --- |
| Bancos y cuentas bancarias | PARCIAL | `cont_cuentas_bancarias` (FACT-4): empresa, entidad, cuenta contable, banco, alias, referencia, moneda, activa; UNIQUE por cuenta y FK compuestas. Lectura en `lib/contabilidad/bancos.ts`, API `GET …/contabilidad/bancos`, pantalla `/e/[slug]/contabilidad/bancos` (BAN-01). | Se reutiliza tal cual como **catálogo maestro**; no se crea otro. Falta escritura (alta/edición/inactivación), vigencia y datos acreditados por banco (alias, moneda, últimos 4 dígitos: pendientes de confirmar por el responsable según el documento de roles y bancos). No se expone la referencia completa. |
| Movimientos bancarios | PARCIAL | `bancos-mayor.ts` (BAN-03): líneas del Mayor de la cuenta contable enlazada, con procedencia `LIBRO_MAYOR`, sin saldos ni tipo bancario. | Se reutiliza como **fuente de movimientos contables**. No es un libro de bancos: no hay tipo de movimiento, fecha efectiva, estado de cobro ni conciliado (BAN-Q01/02/03/05/07 siguen pendientes). |
| Conciliaciones | PARCIAL (laboratorio) | `conciliacion-sintetica.ts` y `conciliacion-lab.ts` + UI laboratorio: núcleo puro, sin persistencia, formato `LAB-1` sintético, límites y ambigüedad explícitos. Combustibles tiene su propia conciliación (otro dominio). | Se reutiliza el núcleo comparador. Falta: persistencia, formato real de extracto (no acreditado), cierre de conciliación, deshacer, permisos. Se declaró como no apto para producción. |
| Pagos a proveedores | EXISTE (administrativo) | `cxp_pagos` + `cxp_pago_aplicaciones` (M-3B1): un proveedor, 1–50 facturas, idempotencia, reverso total, auditoría, permisos `cxp_ver_pagos` / `cxp_registrar_pago` / `cxp_reversar_pago`. `medio_pago` y `referencia` son texto libre. | Se reutiliza como **la obligación saldada**. El pago CxP no es un cheque, ni una transferencia efectiva, ni una póliza (ya documentado). Falta vincularlo a un instrumento bancario. |
| Confirmaciones bancarias | EXISTE (cobros) | `fact_pago_confirmaciones` y `confirmaciones-bancarias.ts` (PR B): confirma el **ingreso** bancario de un cobro de factura de contado por cuenta bancaria. | Es el lado de **cobros**; no se toca. Sirve de patrón (idempotencia, anulación con motivo, evidencia con hash). No cubre egresos. |
| Partidas contables | EXISTE | `registrarAsiento` / `registrarAsientoTx` (`asientos.ts`): cuadre exacto, cuentas activas del ámbito, control de períodos dentro de la misma transacción, auditoría. `cuentas-rol.ts` resuelve cuentas por rol (hoy: ANTICIPOS, CLIENTES, DEVOLUCIONES_VENTAS, IVA_POR_PAGAR, RETENCION_IVA, TRANSITO_BANCARIO, VENTAS_*). | Se reutiliza **sin cambios**. Ni facturas ni pagos CxP generan asiento hoy (documentado). Faltan roles de egreso (proveedores por pagar, cheques emitidos no cobrados) y su regla: **no acreditados**. |
| Cheques | NO EXISTE | Solo el texto libre `medio_pago` en CxP y `metodo_pago`/`forma_pago` en fondos, viáticos y planillas. | Todo el ciclo. |
| Chequeras y correlativos | NO EXISTE | — | Todo. |
| Vouchers / comprobantes de egreso | NO EXISTE | Los viáticos y fondos tienen constancias de entrega y exportaciones; no hay un documento de egreso bancario. | Todo. |
| Impresión de documentos | PARCIAL (otra materia) | `pdf-lib` y `pdfkit` ya son dependencias; `documentos-encabezado.ts`, `factura-demo-pdf.ts`, `numero-letras` (monto en letras), `reporte-viaje-pdf.ts`. | Se reutilizan la infraestructura de PDF y el monto en letras. Falta el motor de formatos de cheque por banco; los formatos reales **no están acreditados**. |
| Pagos de planillas | PARCIAL | `rrhh_planilla_lineas` (`forma_pago`, `estado_pago`, `ref_pago`) y migraciones de autorización de planilla: control de pago por línea. | El motor de nómina es SKAS (no se sustituye). Cómo llegan los resultados a Novalvion/Milenium: **desconocido** (PLA-Q13/Q14 y MIL-CONT-05). |
| Cheques recibidos / posfechados (cobro) | NO EXISTE | Milenium documenta cheques posfechados `cc30` (95 en Mónaco): son de **CxC**. | Fuera de este proyecto; se anota para no mezclarlo con cheques emitidos. |
| Multiempresa / entidad / moneda | EXISTE (base) | Ámbito `(empresa_id, entidad_id)` con FK compuestas en todo el módulo contable; moneda `GTQ`/`USD` en cuentas bancarias; Codex trabaja moneda en CxC. | Moneda de cheque = moneda de la cuenta bancaria; sin conversión hasta que Contabilidad la defina. |
| Permisos | PARCIAL | Catálogo `permisos-catalogo.ts` con permisos granulares por acción (p. ej. `cxp_*`, `contabilidad_*`); política contable vigente por módulo/empresa, sin asignación individual por entidad (#555). | Se reutiliza el catálogo; faltan los permisos `tes_*`. La asignación individual por entidad sigue como decisión transversal. |

## 2. Funcionalidades faltantes para sustituir Milenium en Tesorería

Ordenadas por dependencia (cada una indica qué bloquea).

1. **Administración de bancos y cuentas** (escritura, vigencia, formato de impresión asociado). Bloquea todo lo demás.
2. **Chequeras y correlativos** sin duplicados ni traslapes, con control de agotamiento y suspensión.
3. **Ciclo de vida del cheque**: preparar → autorizar → numerar/imprimir → entregar → cobrado / anular, con historial y motivos.
4. **Reimpresión controlada** y registro de cada impresión antes de entregar el archivo.
5. **Impresión por banco** con formatos calibrables y versionados.
6. **Documento de egreso (voucher)** para cheques y transferencias, con numeración propia y PDF.
7. **Vínculo con CxP** (obligaciones saldadas) sin duplicar `cxp_pagos` ni sus saldos.
8. **Pendientes**: cheques por entregar, por cobrar y vencidos (según la política que se acredite).
9. **Contabilización** del egreso y de su reverso mediante el núcleo contable de Codex.
10. **Conciliación bancaria** con persistencia, cierre y deshacer; depende de un formato de extracto real.
11. **Planillas (SKAS)**: lotes de pago e importación del resultado; depende de la muestra y el canal de SKAS.
12. **Saldos de apertura e histórico** (chequeras en uso, cheques en tránsito): depende de la fuente y del corte (MIL-CONT-05, P2).

## 3. Reglas de Milenium que NO se asumen (siguen pendientes de acreditar)

`BAN-Q01…Q10` y `CXP-Q08` de la calibración M1B: dónde nace un pago a proveedor (CxP o Bancos), semántica de `TIPOTR`, quién autoriza y cómo queda constancia, fecha efectiva, reverso/anulación de cheque y su póliza, cheques en tránsito en la conciliación (la fórmula `saldo banco − cheques en tránsito + depósitos en tránsito = saldo libros` es una **estructura observada**, no una regla aprobada), y la mecánica del pago de planillas. Este diseño las convierte en **parámetros o decisiones explícitas**; no las codifica.

## 4. Riesgos detectados al revisar (se reportan, no se corrigen)

- `cxp_pagos.medio_pago` es texto libre: no distingue cheque de transferencia ni referencia al instrumento. El vínculo se hace por tabla nueva, sin tocar CxP.
- `reversarPago` de CxP no sabe de instrumentos bancarios: hoy se podría reversar un pago ya entregado con cheque. Requiere un contrato con Codex (ver diseño §6).
- El catálogo bancario admite una sola fila por cuenta contable y entidad (UNIQUE): un segundo alias para la misma cuenta no es posible (documentado en BAN-01).
- `cont_entidad_usuarios` es legado y no autoriza por entidad; el acceso a Tesorería hereda la política vigente por empresa/módulo hasta que se resuelva #555.
