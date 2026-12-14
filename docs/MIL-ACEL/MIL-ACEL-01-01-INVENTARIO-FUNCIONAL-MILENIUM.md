# MIL-ACEL-01-01 — Inventario funcional de Milenium

## Qué se sabe y de dónde

No tengo acceso a Milenium ni a su carpeta de datos desde esta sesión; no usé credenciales ni datos reales. Este inventario consolida **solo lo ya documentado en el repositorio** por auditorías anteriores (análisis estático de una copia de Milenium2000, sin código fuente; la lógica de negocio está dentro de un ejecutable compilado) y lo marca por nivel de certeza. Donde no hay evidencia, lo digo en vez de suponer.

Fuentes: `docs/AUDITORIA-MILENIUM-CONTABILIDAD-FACTURACION.md`, `MILENIUM-INVENTARIO-FUNCIONAL.md`, `MILENIUM-M1B-CALIBRACION-PROCESOS.md`, `MIL-CONT-05-INVENTARIO-PLAN-SUSTITUCION.md`, `MIL-CXP-06/02-MATRIZ-MILENIUM.md`, `FEL-INFILE-PLAN.md`, `CONTABILIDAD-HOMOLOGACION-*`.

## Plataforma

Aplicación de escritorio Visual FoxPro 9 con archivos DBF, una carpeta por empresa (12 en la copia), ejecutable ofuscado y posible llave de hardware (inferido, sin verificar). La facturación electrónica va por INFILE.

## Módulos y opciones de menú (según la auditoría)

| Módulo | Opciones de menú | Uso observado en la copia | Certeza |
|---|--:|---|---|
| Contabilidad | 43 | Catálogo de 658 cuentas, 196 002 líneas de póliza en KT, partidas automáticas, libros de IVA, ASISTE LIBROS, centros de costo/proyecto, presupuestos | Alta (datos) / Media (reglas) |
| Bancos | 29 | 29 366 movimientos; flujo HECHOP/REVP/AUTP; formatos de cheque preimpresos con coordenadas (imp01–imp06) | Alta (datos) |
| Facturación | 39 | KT: 12 529 facturas; factura cambiaria (FCAM), NC, NABN, FESP; facturación automática | Alta |
| Cuentas por cobrar | 31 | Cobros, anticipos, NC, cheques posfechados (95 en Mónaco), límite de crédito, contratos en cuotas | Alta (campos) / Media (uso) |
| Cuentas por pagar | 23 | Facturas, pagos, retenciones; contraseñas de pago por confirmar | Media |
| Inventarios | n/d | Sin uso en KT | Media |
| Activos fijos | n/d | Uso mínimo en KT (4 ubicaciones) | Media |
| Planilla | n/d | **SKAS** es el sistema real de planilla; Milenium no calcula | Media |
| Producción, Mercadeo, Proyectos | n/d | Sin datos | Media |
| Requisiciones y órdenes de compra | n/d | Menú existe, uso no medido | Baja |
| Utilitarios | 20 | Correcciones de documentos | Media |

**Limitación:** la lista nominal de las 43+29+39+31+23+20 opciones de menú no está en el repositorio. La matriz se construyó por proceso, no por opción de menú, y por eso el denominador puede crecer.

## Datos maestros y volumen conocidos

KT: 12 529 facturas, 9 499 eventos FEL, 16 713 líneas de cobro, 196 002 líneas de póliza. Mónaco actual: 721 facturas, 867 eventos FEL. Resto del grupo (empresas 02–07 y 09): ~42 000 facturas. El historial FEL `f61` (49 601 registros) es el único respaldo local de los documentos certificados.

Clientes: 214 en `cc01`; catálogo de cuentas `co01`: 658. Diccionario de reportes: `rcr` 317 y `rcf` 447 definiciones (se desconoce cuáles se usan).

## Procesos confirmados con Contabilidad (calibración M1B)

Fórmula y redondeo de ISR proveedor; mapeo de 7 roles contables de ventas/anticipos/tránsito para KT y Mónaco; homologación de 18 cuentas (10 KT, 8 Mónaco). Pendientes de respuesta: BAN-Q01…Q10 (bancos), CXP-Q08 (contraseñas de pago), PLA-Q13/Q14 (planilla).

## Reglas que viven en el ejecutable (no verificables hasta que Contabilidad las confirme)

Póliza automática de factura, correlativos, IVA incluido y redondeo, comisiones, cálculo de cartera, tratamiento de tipos de póliza. Todo lo que dependa de esto se marca "Pendiente de validación" y no se copia por inferencia.

## Hechos relevantes para la sustitución

- Todo se factura en quetzales; multimoneda está configurada pero sin uso. NOVALVION ya registra cobros en USD (conflicto a decidir).
- No existe viaje→factura en Milenium; ese proceso es nuevo en NOVALVION.
- Serie y tipos de documento: FCAM (series FE/F3), NCRE (NF), NABN (NA), FESP (ES), anulación, y series sin FEL históricas (0A, FL).
- Se encontraron credenciales de FEL en texto claro en la carpeta de Milenium: no se reproducen aquí; rotarlas sigue pendiente.

## Qué falta para completar este inventario

1. Exportación de la lista de opciones de menú por módulo, con indicación de las que se usan.
2. Lista de reportes (de los 764 del diccionario) usados en los últimos 12 meses.
3. Declaración de uso por empresa de activos fijos, inventarios, presupuestos, proyectos, cheques posfechados, facturación automática, límite de crédito y contratos en cuotas.
4. Muestras (anonimizadas) de cheque físico por banco, extracto bancario por banco y reporte de SKAS.

Todo está en [08](MIL-ACEL-01-08-INFORMACION-REQUERIDA-CONTABILIDAD.md).
