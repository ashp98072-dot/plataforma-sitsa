# MIL-ACEL-01-09 — Criterios verificables para autorizar la sustitución de Milenium

Cada criterio debe cumplirse **con evidencia archivada** (SHA, corrida de CI, acta firmada). Se distingue IMPLEMENTADO / VERIFICADO TÉCNICAMENTE / PROBADO / APROBADO PARA PRODUCCIÓN: aquí se exige llegar al último.

## 1. Técnicos

| # | Criterio | Evidencia |
|---|---|---|
| T1 | Suite completa (no subconjuntos) sin pruebas rojas, incluidas las de Facturación | CI en rama de integración |
| T2 | Pruebas con base de datos en MariaDB 11.8.9 y mutaciones en verde | CI |
| T3 | `tsc --noEmit` y lint sin errores nuevos | CI |
| T4 | Autorización fiscal B1 con todos los escritores integrados y probados en concurrencia | Reporte de pruebas |
| T5 | Preflight de migraciones en el entorno real (versión, privilegios, TRIGGER) | Acta de TI |
| T6 | Pruebas de carga con volumen equivalente al de KT | Informe |
| T7 | Respaldo y restauración ensayados con tiempos medidos | Acta de TI |
| T8 | Revisión de seguridad: sesiones, permisos, aislamiento entre empresas, rotación de llaves | Informe |

## 2. Funcionales (P0 de la matriz)

| # | Criterio |
|---|---|
| F1 | Factura certificada con FEL real en sandbox y luego en piloto, con NC y anulación |
| F2 | Recuperación ante respuesta perdida, sin duplicados |
| F3 | Asientos automáticos de venta, cobro, factura de proveedor, pago, banco y planilla, con reversos |
| F4 | Cierre mensual y apertura de ejercicio ensayados |
| F5 | Conciliación bancaria mensual y cheques/vouchers operativos |
| F6 | Libros de ventas y compras y archivo ASISTE LIBROS comparados con el mes de referencia |
| F7 | Estados financieros comparados con Milenium sin diferencias |
| F8 | Recorrido completo servicio→factura→cobro→banco→asiento con usuario real |

## 3. Datos y migración

| # | Criterio |
|---|---|
| M1 | Dos ensayos completos con cuadre a centavo y reversión probada |
| M2 | XML/PDF certificados y `f61` archivados con hash verificado |
| M3 | Saldos de apertura iguales al balance de Milenium al 31-dic |

## 4. Negocio

| # | Criterio |
|---|---|
| N1 | Todas las decisiones de clase 8 resueltas por escrito |
| N2 | Declaración de uso/no uso de cada módulo diferido, firmada |
| N3 | UAT por área con acta de aceptación de Contabilidad |
| N4 | Capacitación de usuarios y operación en paralelo ≥ 1 ciclo mensual sin diferencias no explicadas |
| N5 | Plan de contingencia y reversión aprobado, con responsable |

## 5. Autorización

La sustitución solo se propone cuando T1–T8, F1–F8, M1–M3 y N1–N5 estén cumplidos. Quien decide eres tú; yo presento el informe de cumplimiento con evidencias. Mientras tanto, Milenium permanece como sistema oficial.
