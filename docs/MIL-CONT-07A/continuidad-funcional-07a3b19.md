# Continuidad funcional de Milenium — 07A.3B.19

Este inventario es de preparación y no declara equivalencia con Milenium ni autorización para producción. Conserva los hallazgos de `docs/MIL-CONT-06-CONSOLIDACION.md`; los párrafos de ese expediente describen avances en el momento en que se escribieron, no todos el estado actual.

| Área | Evidencia disponible | Pendiente prioritario |
|---|---|---|
| Anticipos CxC y CxP | Registro, aplicaciones y reversos sintéticos; DEMO-TMS15 demostró Q300 → Q700 → Q300; ANT-14 funcional en laboratorio. | ANT-39/40 y demás controles fiscales; concurrencia y CI específicos pendientes de acreditar; no atribuir a anticipos entradas o salidas de efectivo adicionales. |
| Notas de crédito CxC y CxP | Su existencia y variantes en Milenium constan en `docs/AUDITORIA-MILENIUM-CONTABILIDAD-FACTURACION.md`. | Especificar documento origen, certificación, autorización, reversión e integración en saldos; no implementarlas antes de completar las prioridades abiertas de anticipos. |
| Vencimientos y cartera | Vistas CxC/CxP y reportes actuales sintéticos, con separación por moneda. | Cortes históricos acreditados, moneda de desembolsos y tipo de cambio, revocación, conciliación y regresiones entre vistas. No presentar saldos actuales como históricos. |
| Saldos iniciales | La auditoría identifica cartera abierta y saldos de períodos como datos a migrar. | Fecha de corte, inventario por documento y moneda, origen de evidencia, vista previa y conciliación; evitar cargar simultáneamente el saldo inicial y su historia. |
| Integración contable de compras y ventas | Existen bases contables y pruebas sintéticas; Milenium genera pólizas de ventas según cuentas parametrizadas. | Definir reglas y cuentas con el responsable contable, documentos fuente, trazabilidad y reversión. No inventar pólizas fiscales o contables definitivas. |
| Pólizas y conciliación | Existen capacidades y pruebas de laboratorio en el repositorio. | Contrastar tipos, períodos, numeración, conciliación bancaria y reportes con casos aprobados; no inferir cobertura productiva de las pruebas sintéticas. |
| Equivalencia funcional | El inventario y la auditoría de Milenium identifican flujos y datos de referencia. | Matriz por operación con casos verificados por el propietario, fuentes, permisos, moneda, excepciones y evidencia; no declarar reemplazo hasta conciliarla. |

## Riesgos compartidos de conexiones

La auditoría AST de la rama de Claude identificó F1 (`flota/servicios`, candado de compra) y F2 (`tms/planes`, segunda adquisición). En esta rama se protegen las salidas por excepción y existen pruebas de fallo controlado. La corrección de F2 se limita a liberar la primera conexión si falla la segunda, conservando la contención fiscal del GET de planes. La comunicación entre ramas debe comprobarse antes de integrar cambios futuros: no se ha realizado merge ni se presupone que Claude haya incorporado estas modificaciones.

La corrección F1 se limita al ciclo de vida de la conexión: la ruta heredada continúa sin verificar el resultado 0/NULL de `GET_LOCK` y continúa tras un fallo al adquirirlo. Por tanto, **no acredita exclusión mutua ni idempotencia de compras**. Esa conducta requiere una corrección funcional separada y pruebas de concurrencia antes de declarar segura la operación.

El registro global de pools verificados se protege contra sustitución y alteración accidental, pero no constituye una frontera contra código hostil que ya se ejecute dentro del mismo proceso. La comprobación de identidad de base por sentencia sigue siendo necesaria.

## Identidad de clientes del escenario

`clientes.tms_cliente_id` es el puente oficial; la igualdad numérica de claves de ambos catálogos no demuestra identidad. El cliente administrativo de DEMO-TMS15 es compartido por otras 81 facturas sintéticas y se conserva sin vincular. Por decisión de Walter, DEMO-TMS19 utiliza dos clientes nuevos exclusivos con un vínculo explícito y un registro de auditoría. El preparador compara la huella del escenario anterior y sus facturas compartidas, y nunca elimina ni modifica esos registros.
