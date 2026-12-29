# B08 — Lista exacta de archivos y documentación a solicitar (sin acceder a datos reales)

Regla: se solicita **estructura, muestras anonimizadas y documentación**, nunca credenciales productivas ni datos reales sin autorización expresa. Cada ítem indica qué requisito desbloquea.

## 1. A Milenium (sistema legado; solo lectura)
| # | Entregable | Formato | Desbloquea |
|---|---|---|---|
| M1 | Inventario de tablas DBF por empresa/carpeta: nombre, campos, tipos, longitud, clave, conteo de filas | CSV/PDF | S01, B21, A12, A13 |
| M2 | Diccionario de datos del catálogo contable (tipos/clases de cuenta, niveles, imputabilidad) y reglas de código | PDF/XLSX | B02, B21, A09 |
| M3 | Muestra ANONIMIZADA (≥20 registros) de: catálogo, clientes, proveedores, saldos iniciales, CxC abiertas, CxP abiertas, cheques pendientes, saldos bancarios | CSV | P4 (formatos neutros) |
| M4 | Códigos/series de partidas y comprobantes, y su regla de numeración y reinicio | texto | A08, I04 |
| M5 | Un cheque físico en blanco (o escaneo 300 dpi) por banco con las medidas de impresión | PDF/imagen | H12 |
| M6 | Formato impreso de comprobante de ingreso/egreso y libro de bancos vigentes | PDF | H05, G08 |
| M7 | Estructura (no contenido) de los XML/f61 históricos y el procedimiento de respaldo | texto | O08, S07 |
| M8 | Plan de respaldo/restauración vigente y volumen mensual (facturas, cobros, pagos, partidas) | texto | R08, R09 |

## 2. A INFILE (certificador FEL)
| # | Entregable | Desbloquea |
|---|---|---|
| I1 | Documentación técnica vigente del API (certificación, anulación, consulta por UUID) | D07, D11 |
| I2 | Esquema y reglas de FCAM (factura cambiaria) y FESP (factura especial) | D07, D09 |
| I3 | Credenciales de **sandbox** y entorno de pruebas (nunca producción) | D07, D11 |
| I4 | Modelo de series y correlativos por emisor/establecimiento y cómo se consulta el rango | D12 |
| I5 | Códigos de error y política de reintento/idempotencia (qué ocurre con una respuesta perdida) | D11 |
| I6 | Formato del XML certificado y de la anulación, con ejemplos | O08 |

## 3. A SAT / Contabilidad fiscal
| # | Entregable | Desbloquea |
|---|---|---|
| S1 | Formato oficial vigente del archivo ASISTE LIBROS y su validador | O03 |
| S2 | Tasas y reglas de retención IVA/ISR aplicables por régimen (confirmadas por Contabilidad) | A10, C10, D14, O05 |

## 4. A Contabilidad (decisiones y datos)
| # | Entregable | Desbloquea |
|---|---|---|
| C1 | Las 7 decisiones del documento `B08-DECISIONES-EJECUTIVO-CONTABILIDAD.md` firmadas | ver cada una |
| C2 | Catálogo definitivo de cuentas por entidad y asignación de roles (cuenta por rol) | A09 |
| C3 | Fecha de corte y criterio de apertura 2027 | S03 |
| C4 | Lista final de empresas/entidades y establecimientos fiscales | A01, A02 |
| C5 | Formato oficial del estado de cuenta por cliente y tramos de antigüedad | E09, E02 |
| C6 | Régimen fiscal y retenciones de cada proveedor (para promover PROVEEDOR) | A13, P4 |
| C7 | Contrato de documentos de apertura (cheques pendientes y CxP abiertas) | P4 |

## 5. A SKAS / RRHH (solo para decidir alcance; no se interviene)
Formato neutral de resultados de planilla (P01, P03, P05): únicamente decisión de alcance y muestra anonimizada.
