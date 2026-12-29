# B09 — Recorridos diarios de homologación por módulo (con resultado esperado y criterio objetivo)

**Alcance.** Seis recorridos (Contabilidad, Tesorería, Facturación, Compras, CxC, CxP) para ejecutarse **cada día** de la homologación con **datos sintéticos** y certificación fiscal **simulada**. Complementan `GUIA-HOMOLOGACION-POR-PERFIL-Y-MODULO.md` (perfiles y matriz módulo × perfil) y el guion de aceptación (`GUION-PRUEBAS-MANUALES.csv`, 836 pasos). **No aprueban** ninguna política contable o fiscal real ni el paso a producción (A+B1 sigue NO APROBADO).

**Perfiles** (de la guía): Contador A `u91` (empresa A, entidades 10 y 11), Autorizador `u92` (solo consulta B1), Sin B1 `u93`, Aprobador `u94` (B1 en entidad 10), Contador B `u98` (empresa B).
**Resultado de cada paso:** Aprueba / Rechaza / Bloqueado, con captura o cifra. Un «Rechaza» abre un hallazgo; no se aprueba el módulo del día con ninguno.
**Criterios objetivos transversales (valen para los seis):** (1) Σdebe = Σhaber en el Libro Diario del día (diferencia **0.00**); (2) ningún dato de la empresa B visible para `u91`, ni a la inversa; (3) `u93` recibe 403 en toda operación fiscal; (4) un reintento con la misma clave **no duplica** (respuesta «repetido»); (5) lo rechazado **no deja** asientos, eventos ni filas (conteo antes = conteo después).

## R1 — Contabilidad (cada día, 30–40 min)
| # | Paso (perfil) | Resultado esperado | Criterio objetivo |
|---|---|---|---|
| 1 | Entidades y roles de cuenta: abrir *Contabilidad → Entidades* y *Roles de cuentas* (`u91`) | Las 8 roles contables y los de motor muestran la cuenta asignada de la entidad 10 | Cero roles sin cuenta en los que usa el recorrido del día |
| 2 | Registrar una partida cuadrada de Q1,000.00 (`u91`) | Partida registrada con número consecutivo | Diario: debe = haber = 1,000.00 |
| 3 | Intentar una partida descuadrada (Q1,000.00 / Q900.00) | Rechazo con mensaje claro; nada se guarda | Conteo de partidas sin cambio |
| 4 | Partida en período **cerrado** | Rechazo; la partida pendiente en pantalla se conserva si el resultado es incierto (red/5xx) | Partida no existe en el Diario |
| 5 | Balanza y Mayor de Clientes/Proveedores | Cifras coinciden con las operaciones del día | Mayor 1201 = auxiliar CxC; Mayor 2101 vs auxiliar CxP: la diferencia es solo «pagos pendientes de aplicación» (Tesorería) y está listada |
| 6 | Moneda: *Contabilidad → Monedas* (`u91`): el catálogo por entidad y el de la **empresa con vigencia** (B09) | Monedas vigentes hoy listadas; las no declaradas se informan en la conciliación entidad↔empresa | `conciliarEntidadConEmpresa` sin faltantes, o faltantes **declarados** por Contabilidad (el sistema no los infiere) |
| 7 | Aislamiento: `u98` intenta leer/escribir en empresa A | 403/404, sin datos | Cero filas visibles |

## R2 — Tesorería (cada día, 30–40 min)
| # | Paso | Resultado esperado | Criterio objetivo |
|---|---|---|---|
| 1 | Crear cuenta bancaria y chequera (`u91`) | Cuenta con cuenta contable de la entidad; chequera con rango | Rango sin solapes |
| 2 | Desembolso a **PROVEEDOR identificado** sin factura: solicitar (`u91`), autorizar (`u94`, otra persona), emitir transferencia | Evento TES_DESEMBOLSO_EMITIDO: Dr Proveedores / Cr Tránsito bancario | Un asiento; Σdebe = Σhaber; el solicitante **no** puede autorizar el suyo |
| 3 | Desembolso a **OTRO/EMPLEADO** sin origen | Rechazo `DESEMBOLSO_SIN_CLASIFICACION_CONTABLE` (decisión C-1 pendiente) | Cero eventos, cero asientos, cero filas |
| 4 | Conciliación: importar extracto sintético, conciliar manual | Dr Tránsito / Cr Bancos | Tránsito bancario del desembolso conciliado = 0 |
| 5 | Deshacer conciliación y anular desembolso | Reversos vinculados, uno por evento | Mayor vuelve al saldo previo; segundo reverso se rechaza |
| 6 | Cheques: emitir 3 consecutivos, reimprimir uno, anular otro | Numeración consecutiva; la anulación conserva el número | Reporte de anulados/inutilizados lista el anulado; sin huecos sin explicar |
| 7 | Doble clic / reintento de emisión | Un solo desembolso emitido | Conteo de eventos = 1 |

## R3 — Facturación (cada día, 30–40 min)
| # | Paso | Resultado esperado | Criterio objetivo |
|---|---|---|---|
| 1 | Cliente con vínculo fiscal vigente a la entidad 10 y viaje cerrado clasificado | Viaje visible para facturar | Viaje con `entidad_fiscal_id` = 10 |
| 2 | Viaje **sin clasificar**: abrir bandeja «Pendiente de clasificación fiscal» | Se lista sin importes; la plataforma **no asigna sola** | `u93` no la ve (403) |
| 3 | Crear borrador, certificar con proveedor **simulado**, emitir (`u91`) | Factura emitida con UUID simulado; asiento Dr Clientes / Cr Ventas / Cr IVA | Σdebe = Σhaber; IVA = 12 % según redondeo sintético (decisión C-2 pendiente) |
| 4 | Reintentar la emisión de la misma factura | Una sola emisión | Un evento FEL, un asiento |
| 5 | Factura con **varios viajes** | Emitida (permitida en laboratorio, decisión C-5/D03) | Cada viaje vinculado una sola vez |
| 6 | Anular factura emitida | Contra-asiento vinculado y viajes liberados | Mayor 1201 vuelve al saldo previo |
| 7 | Reasignar la entidad fiscal de un viaje ya facturado | Rechazo 409 «requiere corrección formal» | Viaje e historial sin cambios |

## R4 — Compras (cada día, 25–35 min)
| # | Paso | Resultado esperado | Criterio objetivo |
|---|---|---|---|
| 1 | Requerimiento → orden de compra → recepción | Estados avanzan en orden | Recepción ≤ cantidad ordenada |
| 2 | Factura de compra desde recepción hacia CxP | Entidad fiscal asignada con regla **sintética** (decisión E-4 pendiente: sin ella responde 503 `AUTORIZACION_ENTIDAD_PENDIENTE`) | Factura CxP con proveedor y entidad |
| 3 | Devolución de compra | Ajuste en CxP con contra-asiento | Saldo del proveedor baja exactamente lo devuelto |
| 4 | Compra «al contado» | **No existe flujo atómico** (decisión E-3): se hace en dos pasos | Paso 2 y desembolso quedan enlazados |
| 5 | `u98` consulta compras de empresa A | 403/404 | Cero filas |

## R5 — Cuentas por cobrar (cada día, 25–35 min)
| # | Paso | Resultado esperado | Criterio objetivo |
|---|---|---|---|
| 1 | Cartera por antigüedad y estado de cuenta de un cliente | Concilian con el Mayor de Clientes | Diferencia = 0.00 |
| 2 | Cobro parcial de una factura (Q460.00 de Q560.00) con clave de idempotencia | Cobro registrado; saldo Q100.00 | Saldo = total − aplicado |
| 3 | Repetir el mismo cobro (misma clave) | Respuesta «repetido» | Un solo cobro en la base |
| 4 | **Sobreaplicación** (Q9,999.00) | Rechazo | Cero filas escritas |
| 5 | Anticipo aplicado a una factura | Asiento Dr Anticipos / Cr Clientes | Anticipo disponible baja lo aplicado |
| 6 | Anular un cobro | Mayor de Clientes vuelve al saldo previo | Cobro en estado ANULADO; segunda anulación rechazada |
| 7 | `u98` intenta anular un cobro de empresa A | Rechazo | Estado del cobro intacto |

## R6 — Cuentas por pagar (cada día, 30–40 min)
| # | Paso | Resultado esperado | Criterio objetivo |
|---|---|---|---|
| 1 | Registrar factura de proveedor con **moneda explícita** (GTQ) | Factura registrada; sin moneda queda «SIN MONEDA», nunca inferida | Moneda = la elegida |
| 2 | Contabilizar la obligación | Dr Gasto/Inventario + IVA / Cr Proveedores | Σdebe = Σhaber |
| 3 | Pago con desembolso vinculado | Suma aplicada = monto del desembolso | Saldo de la factura = 0; desembolso no reutilizable (`DESEMBOLSO_YA_VINCULADO`) |
| 4 | Intento de **sobreaplicar** a la factura | Rechazo `SOBREAPLICACION` | Cero filas |
| 5 | Reportes CxP: pagos pendientes, conciliación Mayor–Auxiliar, cartera | Cifras consistentes con R2 | La diferencia Mayor–Auxiliar solo contiene desembolsos sin aplicar listados |
| 6 | Seis desembolsos simultáneos a la misma factura (prueba guiada) | A lo sumo los que caben en el saldo | Σaplicado ≤ total de la factura |

## Registro y cierre del día
Una hoja por día: fecha, SHA del candidato, huella del esquema, perfil, resultado de cada paso, capturas, hallazgos abiertos. El día se **aprueba** solo si los seis recorridos tienen todos sus pasos en «Aprueba» o «Bloqueado por decisión» (con la hoja de decisión citada). «Bloqueado por decisión» **no cuenta** como aprobado de la política: solo documenta el comportamiento vigente.
