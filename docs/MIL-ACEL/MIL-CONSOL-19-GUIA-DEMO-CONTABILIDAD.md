# MIL-CONSOL-19 — Guía breve de demostración para Contabilidad (datos 100 % sintéticos)

Entorno de **laboratorio**, empresa sintética (slug `qa`), entidad fiscal 10. Usuarios sintéticos: 91 (Admin/gestión), 92 y 94 (aprobación fiscal, segunda persona), 93 (sin permisos). Nada de esto es información real ni afecta datos empresariales. Los importes y reglas son SINTÉTICOS; ninguno es política aprobada.

| # | Demostración | Dónde | Qué mostrar | Resultado esperado |
|---|---|---|---|---|
| 1 | Facturación manual | Facturación (`/e/qa/facturacion`) | Crear borrador con 2 líneas, editar cantidad/precio, agregar línea con IVA incluido, emitir con número | Total Q2,714.00 exacto (base + IVA); factura Emitida con vencimiento a 30 días; sin certificar **no hay partida** (explicar) |
| 1b | Factura certificada (MOCK) y anulación fiscal simulada | Facturación | Emitir una factura certificada; luego «anulación fiscal» | UN asiento (Clientes +1,120 / Ventas −1,000 / IVA −120); la anulación crea UN reverso vinculado |
| 2 | Facturación desde Reportes Semanales | Administración → Reportes semanales (`/e/qa/admin/reportes-semanales`) | Reporte cerrado → generar factura | Factura con los viajes del reporte; asiento y cartera coinciden |
| 3 | Cartera y cobros | Facturación → Cuentas por cobrar y Contabilidad → CxC (`/e/qa/contabilidad/cxc`) | Cobro parcial y total, cobro multifactura, anular un cobro, anticipo, nota de crédito | Saldos exactos por factura y cliente; antigüedad por tramo; estado de cuenta; Mayor de Clientes = cartera |
| 4 | Compras y obligaciones | Contabilidad → CxP (`/e/qa/contabilidad/cxp`) | Recepción, factura de proveedor, obligación, nota de crédito, anticipo | Obligación contabilizada una vez; CxP = Mayor de Proveedores |
| 5 | Programación y ejecución de pagos | CxP / Tesorería (`/e/qa/contabilidad/tesoreria`) | Previsión → solicitar → autorizar (otra persona) → ejecutar | El solicitante no autoriza; sin autorización no hay desembolso; el pago liquida la obligación |
| 6 | Cheques y conciliación bancaria | Tesorería, Bancos, Importación de extractos (`/e/qa/contabilidad/bancos`, `/importacion-extractos`, `/conciliacion-lab`) | Emitir y entregar cheque, importar extracto sintético, conciliar | Cheque ENTREGADO → COBRADO al conciliar; saldo contable vs bancario; tránsito en cero al liquidar |
| 7 | Diario, Mayor y estados | Contabilidad → Reportes y Estados (`/e/qa/contabilidad/reportes`, `/estados`) | Libro Diario (todos los asientos cuadran), Mayor de Clientes por mes, balance, resultados, flujo, libro de ventas | Totales del Diario con diferencia 0.00; Mayor = auxiliares; el Mayor se consulta por período (tope de 5,000 líneas) |
| 8 | Cierre y reapertura contable | Contabilidad → Estados → pestaña Cierre (`/e/qa/contabilidad/estados`) y Períodos | Precierre, cierre, intento de contabilizar en período cerrado, reapertura | Período cerrado bloquea; reapertura con motivo y trazabilidad |
| 9 (opcional) | Configuración fiscal versionada | Contabilidad → Operaciones → Reglas fiscales (`/e/qa/contabilidad/operaciones`) | Crear versión, autorización por otra persona, activar, revocar; registrar compra antes/dentro/después de la vigencia | Cada documento conserva su regla; sin regla vigente la compra se bloquea |

Notas para quien presenta: (a) decir siempre que las tasas y cuentas son sintéticas; (b) no usar datos reales ni conectar FEL/INFILE; (c) lo que falta decidir está en `MIL-CONSOL-19-PENDIENTES-REALES.md`; (d) esta demostración no es homologación ni aceptación de negocio.
