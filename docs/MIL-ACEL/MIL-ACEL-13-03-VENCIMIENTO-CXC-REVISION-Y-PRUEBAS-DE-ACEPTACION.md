# MIL-ACEL-13-03 — Facturación ⇄ vencimientos de CxC: revisión del contrato y pruebas de aceptación (2026-12-16)

**Estado: BLOQUEADO a la espera de Codex. No se incorporó ni se ejecutó código local de Codex ni se modificó ningún servicio de CxC.** A+B1 NO APROBADO.

## 1. Qué se revisó (solo lectura)
Solo la rama pública de Codex `codex/mil-acel-cxc` (último commit `f0d57d2b`, mensajes «WIP»): su documento `MIL-ACEL-CXC-03-CONTRATO-EMISION-BORRADOR.md` y la firma de `acreditarVencimientoEnEmisionTx`. Está declarado en desarrollo y «pendiente de pruebas reales e integración». No se acepta como acreditado: no hay SHA de CI verde para esa función.

## 2. Coincidencia con la solicitud MIL-ACEL-12-03
| Punto de la solicitud | Borrador de Codex | Estado |
|---|---|---|
| Recibe la conexión de la transacción del emisor; no abre ni confirma | Sí | Coincide |
| Idempotente por factura | Unicidad (empresa, entidad, factura) en `cxc_emision_vencimiento_lab`; reintento devuelve la instantánea de emisión | Coincide |
| Sin condición: la factura se emite sin vencimiento y se ve «sin vencimiento» | Resultado `SIN_CONDICION`; la marca de ausencia se guarda para que un reintento no aplique una condición creada después | Coincide (mejora la solicitud) |
| No inventar plazos | «No hay retroactividad ni plazo predeterminado» | Coincide |
| Errores tipificados | `FECHA_INVALIDA`, `CLIENTE_NO_DISPONIBLE`, `VENCIMIENTO_YA_ACREDITADO` | Coincide |
| Orden de bloqueos probado | **«Falta comprobar el orden completo de todos los escritores de Facturación»** | **Abierto** |

## 3. Hallazgo de Facturación sobre el orden de bloqueos (no corregido; a coordinar)
Orden real de la emisión en laboratorio (`emitirFactura` → `conEscrituraFiscalFactura` → `conTransaccionFiscal`): **empresa → entidad → autorización fiscal B1 → viajes → factura**.
Orden del borrador de Codex (también en su acreditación manual): **factura → empresa → entidad → autorización → cliente → condición**.

- Llamada **dentro** de la emisión: no genera inversión (la emisión ya tiene empresa, entidad, B1 y factura; la función solo añade cliente → condición al final).
- Riesgo real: **emisión concurrente con la acreditación manual de la misma factura** — la emisión sostiene empresa/entidad y espera la factura; la manual sostiene la factura y espera empresa/entidad (ciclo). MariaDB lo resolvería con un deadlock (una transacción abortada), no con corrupción, pero no es aceptable como diseño.
- Propuesta (a acordar con Codex antes de integrar): que la acreditación manual tome **empresa → entidad → B1 → factura → cliente → condición**, es decir, el mismo orden de Facturación. Cambiarlo es decisión de Codex (es su servicio); el orden de Facturación no se cambia aquí porque las demás rutas fiscales dependen de él.

## 4. Pruebas de aceptación que Facturación exigirá (MariaDB 11.8.9, CI)
1. **Una acreditación por factura**: emitir con condición vigente acredita una vez; 8 emisiones concurrentes del mismo documento → un vencimiento.
2. **Contado/crédito sin inventar**: contado vence el día de emisión; crédito suma exactamente los días registrados; sin condición → «sin vencimiento».
3. **Condición cambiada durante la emisión**: la factura conserva la versión vigente al momento de emitir; la rectificación posterior no cambia la instantánea.
4. **Revocación fiscal B1 a mitad**: emisión y acreditación se deshacen juntas (la factura sigue en Borrador, sin vencimiento, sin asiento).
5. **Rollback**: un fallo posterior a la acreditación (p. ej. contabilización) deshace la acreditación; reintentar vuelve a acreditar una sola vez.
6. **Idempotencia del reintento tras éxito parcial**: reintentar una emisión que ya acreditó devuelve la misma instantánea, sin segunda fila.
7. **Aislamiento**: cliente de otra empresa o entidad rechazado (`CLIENTE_NO_DISPONIBLE`), sin efectos.
8. **Históricas intactas**: las facturas emitidas antes no cambian (comparación antes/después).
9. **Carreras entre escritores**: emisión ⇄ acreditación manual de la misma factura y emisión ⇄ cambio de condición, sin deadlock ni doble acreditación.
10. **Sin tocar CxC**: el diff de Facturación no modifica ningún archivo de `src/lib/contabilidad/cxc/`.

## 5. Cuándo se conecta
Solo cuando Codex publique la función con su SHA y CI verde en MariaDB 11.8.9 y se cierre el punto del orden de bloqueos. La conexión será una llamada dentro de `emitirFactura`, en la misma transacción, después de marcar la factura «Emitida» y antes de contabilizar, con la política de qué hacer ante `SIN_CONDICION` pendiente de respuesta de negocio (la solicitud 12-03 propone emitir y mostrar «sin vencimiento»).

## 6. Mientras tanto
Nada cambia en Facturación. El resto de los bloques no depende de esto.
