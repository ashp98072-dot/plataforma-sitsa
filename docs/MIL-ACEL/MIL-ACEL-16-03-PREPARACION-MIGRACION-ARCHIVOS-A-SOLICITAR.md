# MIL-ACEL-16 §F — Preparación de migración desde Milenium: estado técnico y archivos a solicitar

Alcance: laboratorio, datos SINTÉTICOS. Ninguna conexión a Milenium, ningún dato productivo, ningún formato real aprobado.
Preparación técnica ≠ aprobación de negocio: este documento NO aprueba migrar nada.

## 1. Capacidad técnica existente (importador `src/lib/contabilidad/migracion/importador.ts`)

Probada con MariaDB (tests `migracion*.db.test.ts`): inventario de fuente (huella), mapeo de campos, previsualización, rechazos con motivo, duplicados, idempotencia por huella, conciliación pre/post, reversión controlada, aislamiento empresa–entidad, concurrencia, trazabilidad por lote.

## 2. Clases de datos: estado

| Clase | Formato sintético | Estado | Dependencia |
|---|---|---|---|
| Catálogo de cuentas | SINT-CUENTAS-1 | Implementado y probado | Formato real + mapa de tipos (Contabilidad) |
| Saldos iniciales / partidas | SINT-PARTIDAS-1 | Implementado y probado (cuadre, cuentas existentes, fecha) | Fecha de corte y política de saldo inicial |
| Clientes | — | NO implementado | Importación vía contrato con Codex (no se crean escritores CxC paralelos) |
| Documentos abiertos CxC | — | NO implementado | Idem; depende de decisiones de vencimiento/anticipos |
| Proveedores | — | NO implementado | Definir identidad (NIT/código) y duplicados |
| Documentos abiertos CxP | — | NO implementado | Política IVA/descuentos/recepciones (sin decidir) |
| Saldos bancarios | — | NO implementado | Decidir si el saldo inicial es asiento o dato de conciliación |
| Entidades | — | NO implementado | Estructura multiempresa/entidad definida por Contabilidad |
| Períodos | — | NO implementado | Estado histórico de cierres a respetar |
| Centros de costo | — | NO implementado | Catálogo y su vigencia |

No se amplió el importador en este bloque: cada formato nuevo exige una decisión de negocio previa (ver dependencias) y se rechazó inventarla.

## 3. Archivos que Walter debe solicitar a Contabilidad

Para cada uno: exportación original sin modificar, fecha de corte, empresa/entidad, delimitador y codificación, y una muestra de ≥20 filas con casos límite.

1. Catálogo de cuentas completo (código, nombre, tipo/naturaleza, nivel, activa, centro de costo requerido).
2. Balance de comprobación a la fecha de corte (para conciliar contra los saldos importados).
3. Libro diario del período vigente (para validar cuadre y numeración).
4. Listado de clientes (código, NIT, nombre, estado, condición de pago).
5. Listado de proveedores (código, NIT, nombre, estado, condición de pago).
6. Cartera abierta por cliente (documento, fecha, vencimiento, saldo, moneda) y su conciliación al mayor.
7. Cuentas por pagar abiertas por proveedor, con la misma estructura.
8. Anticipos de clientes y de proveedores abiertos.
9. Saldos y conciliaciones bancarias por cuenta (cheques pendientes incluidos).
10. Catálogo de centros de costo y asignaciones vigentes.
11. Períodos: cuáles están cerrados y quién los cerró.
12. Documentación de campos TIPOTR del libro de bancos (sigue pendiente).

## 4. Controles exigidos antes de cualquier importación real (no ejecutados)

Validación de formato → previsualización aprobada → mapeo de ids → conciliación pre/post contra el reporte original → reporte de diferencias (no se ocultan) → reversión controlada probada → manifiesto de evidencias → aprobación de Contabilidad por escrito.

## 5. Estado

IMPLEMENTADO (2 formatos sintéticos) · VERIFICADO TÉCNICAMENTE en laboratorio · NO PROBADO con datos reales · NO APROBADO PARA PRODUCCIÓN.
