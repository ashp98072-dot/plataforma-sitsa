# MIL-ACEL-CXC-03 — matriz y coordinación de Tesorería

Estado de laboratorio; A+B1 **NO APROBADO**. La comparación se hizo contra Tesorería `01e2de600bb9a19d46e94f6e87fed5eb4600968e` y CxC `11271f1e761b28f2192ccdecf57b79dc0dbe5666`. No supone una integración aprobada ni cambios en bases reales.

| Función | Estado | Límite |
|---|---|---|
| Condiciones y vencimiento en emisión | Implementación CxC y CI MariaDB previos | Falta integración y prueba con escritor real de Facturación. |
| Reporte de vencimientos | Consulta y exportación Excel de laboratorio | Saldos actuales; no acredita saldo histórico. El Excel requiere CI del commit que lo contiene. |
| Estado de cuenta | Borrador de laboratorio | Faltan devoluciones, período, Excel y conciliación integral; no acredita disponible real. |
| Cobros y aplicaciones | Funcionalidad previa de CxC | Falta conectar y probar ingreso de Tesorería con el escritor real. |
| Anticipos | Registro, aplicación y reversión sintéticos previos | Falta ingreso bancario integrado, devolución y disponible que la incluya. |
| Conciliación bancaria | Contrato de Tesorería disponible | Falta incorporación coordinada y prueba con CxC real. |
| Notas de crédito | Pendiente | No se han aprobado políticas fiscales ni comerciales. |
| Playwright de componentes nuevos | Pendiente | No se presenta como validación realizada. |

## Coordinación solicitada a Tesorería

1. La rama de Tesorería contiene el escritor genérico y cambios en `contabilizacion.ts`, conciliación, rutas y scripts T6/T7. Debe acordarse el conjunto exacto de dependencias antes de incorporarlas selectivamente; no se sustituirán archivos propios sin comparación.
2. `registrarIngresoTx` conserva la referencia bancaria, pero su huella en el SHA indicado no la incluye y recorta referencias superiores a 120 caracteres. Solicitud: confirmar si un reintento con referencia distinta debe rechazarse y si el límite debe validarse antes de invocar el puerto. La conciliación usa monto, moneda y referencia; no se debe fingir que el cambio de referencia quedó aplicado.
3. Una devolución de anticipo al cliente es una **salida**. Solicitud: contrato de desembolso de cliente, trazabilidad, reversión y tratamiento de conciliación. No representa una reversión automática del ingreso original.
4. La integración de CxC debe compartir transacción, comprobar B1 y mantener el orden empresa → entidad → autorización → documentos CxC → cuenta bancaria → ingreso → motor. Hay que verificar los bloqueos y claves foráneas de ambos lados con MariaDB real y asegurar rollback integral. Los asientos del ingreso los crea Tesorería; CxC no crea otro para el mismo hecho.

Las pruebas de contrato aisladas de Tesorería no sustituyen carreras, revocación, conciliación ni rollback del escritor real de CxC conectado a Tesorería.
