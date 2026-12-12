# Revisión de candados — 07A.3B.20

La revisión cubre las llamadas GET_LOCK bajo `src` al momento de este bloque.
Es inspección de código; no sustituye pruebas concurrentes de cada operación.

| Uso | Resultado de adquisición | Liberación y estado |
| --- | --- | --- |
| Flota servicios/compra | Exige 1; sin conexión, fallo o timeout responde 503 antes de escribir. Si falla la lectura de duplicados, también responde 503. | Helper destruye ante estado incierto o liberación no confirmada. Prueba concurrente con handler y MariaDB reales; autenticación y acceso al vehículo simulados. |
| TMS planes POST/PATCH | Exige 1 cuando se necesitan recursos; sin candado aborta. | Helper en finally; destruye ante consulta incierta o liberación no confirmada. |
| TMS edición rápida, lote e importación | Exigen 1 antes de escribir. | Helper en finally; destruye ante consulta incierta o liberación no confirmada. |
| Portal viajes y Flota viajes | No comprueban el valor de GET_LOCK y continúan ante excepción. | RELEASE_LOCK no comprueba resultado; pendiente corregir y probar los flujos operativos. |
| Flota schema | No comprueba el resultado y continúa ante excepción. | No acredita liberación; revisar política de inicialización y pruebas de DDL antes de modificarla. |
| Compras facturas duplicadas | Comprueba 1, pero suprime excepción al adquirir. | Helper de múltiples candados ignora fallos de RELEASE_LOCK; revisar propietarios de conexión y orden de bloqueo. |
| RR. HH. asistencia | Comprueba 1; ante error rechaza. | Suprime error de liberación y devuelve conexión; pendiente tratar adquisición incierta y RELEASE_LOCK. |
| RR. HH. planillas | Comprueba 1. | No comprueba RELEASE_LOCK; pendiente revisar estado incierto y flujo completo. |
| RR. HH. vacaciones | Comprueba 1; destruye ante excepción de RELEASE_LOCK. | Falta comprobar valor de RELEASE_LOCK y adquisición incierta. |
| Integración PriceSmart | Identificada por búsqueda; fuera del alcance solicitado. | Sin modificar ni acreditar aquí. |

El esquema sintético consultado carecía de `flota_servicios`. La prueba creó
esa tabla desde `sql/schema.sql` y añadió únicamente las columnas de la ruta
definidas en `src/lib/flota/schema.ts`, con identidad y candado de instalación.
Usó una unidad nueva y dejó sus registros sintéticos identificables; no ejecutó
migraciones generales ni modificó las demos anteriores. La prueba no demuestra
autorización HTTP real: el actor y la comprobación de acceso se simularon.
