# REP-SEM-03-01 — REP-H02 (diario y reconciliación) y evaluación CI-FACT-1

Estado: **DISEÑO / PROPUESTA**. Nada instalado ni implementado. La facturación desde reportes (F7) permanece **BLOQUEADA** hasta coordinar este contrato con Codex. No bloquea F1 ni F2.

## 1. Problema
`crearFactura` (`src/lib/facturacion/facturas.ts`) no tiene clave de idempotencia ni identidad de origen. Si el reporte llama a `crearFactura` y la respuesta se pierde, la única forma de saber «qué factura corresponde a esta operación» sería adivinar por planes y montos: **prohibido** (dos operaciones legítimas distintas pueden coincidir; una factura manual fuera del reporte también).

## 2. Identidad compartida de operación (propuesta)
Una clave `operacion_clave` generada por el reporte (UUID/ULID del servidor, guardada en `rep_operaciones` **antes** de llamar a facturación) y recibida por facturación como dato **interno** (nunca de un cliente HTTP). Facturación la persiste **en la misma transacción que la factura**:

```sql
-- PROPUESTA PARA CODEX — NO INSTALAR. Lado facturación.
CREATE TABLE fact_factura_origen (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  empresa_id    INT NOT NULL,
  entidad_id    INT NOT NULL,
  factura_id    BIGINT UNSIGNED NOT NULL,
  origen_tipo   VARCHAR(30)  NOT NULL,          -- 'REPORTE_SEMANAL'
  clave         VARCHAR(64)  NOT NULL,          -- operacion_clave
  huella        CHAR(64)     NOT NULL,          -- hash de contenido (cliente, planes, montos)
  creado_en     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_factorigen_factura (factura_id),
  UNIQUE KEY uq_factorigen_clave (empresa_id, origen_tipo, clave),
  CONSTRAINT fk_factorigen_factura FOREIGN KEY (empresa_id, entidad_id, factura_id)
    REFERENCES fact_facturas (empresa_id, entidad_id, id)
) ENGINE=InnoDB;
```
Efecto: la atribución factura↔operación es **atómica** (o existen ambas o ninguna), y la reconciliación consulta por clave, nunca por planes/montos. Misma clave + misma huella ⇒ `crearFactura` devuelve la factura existente (idempotencia real); misma clave + huella distinta ⇒ error de conflicto. Es compatible con el patrón existente `src/lib/idempotencia/clave-envio.ts`.

## 3. Máquina de estados de `rep_operaciones`
`PENDIENTE → COMPLETADA | INCIERTA | FALLIDA | REVISION_MANUAL`. Flujo: T-A (tx REP: inserta operación PENDIENTE con clave, entidad, huella) → llamada a facturación → T-C (tx REP: vincula líneas, COMPLETADA).

| Escenario | Tratamiento |
|---|---|
| Operación PENDIENTE aún corriendo | Un reconciliador **no** actúa sobre PENDIENTE reciente (`creado_en` < umbral, p. ej. 10 min); solo la consulta. |
| Dos solicitudes concurrentes iguales | `UNIQUE(empresa_id, entidad_id, clave)` en `rep_operaciones`; la segunda recibe la operación existente (probado en T5/T12). No se llama dos veces a facturación. |
| Facturación fuera del reporte | Sin fila en `fact_factura_origen` ⇒ jamás se atribuye al reporte; los planes ya facturados bloquean por `UNIQUE(plan_id)` (T13) y se muestra «facturado fuera del reporte». |
| Caída entre transacciones (factura creada, T-C no ejecutada) | Reconciliación: `SELECT … FROM fact_factura_origen WHERE (empresa, tipo, clave)` ⇒ si existe, completar T-C con esa factura. |
| COMMIT incierto | Se trata como INCIERTA: nunca reintentar a ciegas; reconciliar por clave. La clave única hace seguro el reintento controlado de `crearFactura`. |
| Factura creada, respuesta perdida | Igual: se recupera por clave. |
| Reconciliación simultánea | `SELECT … FOR UPDATE` de la fila de operación; `intentos_reconciliacion`/`ultima_reconciliacion_en`; la segunda espera y ve COMPLETADA. |
| Revocación de autorización fiscal a mitad | **Dos actores distintos.** (a) *Proceso interno de reconciliación*: corre como identidad de servicio autorizada y acotada (solo lee `fact_factura_origen` y completa vínculos de operaciones ya iniciadas; nunca crea, emite ni modifica facturas). Cumple D-SEG-1 porque lo ejecuta una identidad con permiso propio, no un usuario. Registra el usuario que originó la operación y que su autorización estaba vigente al iniciarla. (b) *Usuario que consulta resultados*: ve el estado de una operación solo si su autorización fiscal individual está vigente **en ese momento**; si fue revocada, no puede ver montos ni disparar acciones aunque la operación siga reconciliándose. La reconciliación **no es una vía para eludir** la autorización individual ni su revocación: no inicia operaciones nuevas, y una operación PENDIENTE de un usuario revocado pasa a REVISION_MANUAL para decisión de un autorizado. Crear una factura nueva exige autorización vigente en ese instante. |
| Consulta que no encuentra la factura | **No** pasa a FALLIDA por un fallo momentáneo: INCIERTA hasta ≥ N verificaciones negativas separadas en el tiempo **y** antigüedad mayor que el umbral; luego REVISION_MANUAL (no FALLIDA automática). FALLIDA solo si facturación confirma explícitamente que no creó nada (error definitivo previo al COMMIT con la misma conexión). |

## 4. CI-FACT-1 — Evaluación
Objetivo: que FACT-4 use un monto aprobado de un reporte semanal (por km o manual autorizado) **sin modificar Programación** y sin saltar `evaluarPlanFacturable`.

Hallazgo: `evaluarPlanFacturable` exige `tarifaComercial > 0`. Viajes con tarifa fija válida (F7a) funcionan **sin cambio alguno**. Los de tarifa por km/manual (F7b) necesitan que facturación acepte un monto aprobado, y no puede ser un parámetro libre del cliente (la ruta HTTP acepta `montoAsignado` por plan; el servidor recalcula totales).

### Contrato propuesto
1. Función **interna** de servidor (no ruta HTTP), p. ej. `crearFacturaDesdeReporte({ operacionId, conn, … })`, que usa la conexión recibida (sin adquirir otra) dentro de su transacción.
2. Facturación **lee por sí misma** de `rep_*`: reporte APROBADO, línea vigente, entidad, cliente, moneda GTQ, `monto_final`, categoría; verifica autorización fiscal individual (D-SEG-1) del usuario de la operación.
3. Solo esa función sustituye el criterio `tarifa_comercial > 0` por el monto aprobado, conservando: misma empresa, mismo cliente TMS, viaje `Cerrado`, sin vínculo activo, moneda GTQ, ruta o destino.
4. Bloqueo en el orden global ya definido (`rep_reportes` → `tms_planes_viaje` ids ascendentes → lecturas → inserciones) y `READ COMMITTED` como en `crearFactura`.
5. Inserta `fact_factura_origen` en la misma transacción; el reporte completa T-C después.
6. Cálculo fiscal (IVA 12 %, redondeo), auditoría y emisión siguen en el código existente; no se importa la rama de reportes a Codex. El contrato se publica como interfaz + SQL propuesto.
7. **Prohibido**: parámetro de cliente que omita `evaluarPlanFacturable`; recalcular por coincidencia; escribir Programación.

### Riesgos / puntos para Codex
- `facturas.ts` difiere ~99 líneas entre `main` y la rama de Milenium; la integración debe hacerse sobre la versión que prevalezca.
- Facturación con `entidad_id` NULL no puede vincularse (ver H01).
- Decisión de negocio pendiente (Administración): monto manual y quién lo autoriza.

## 5. Estado
F7a: viable sin cambios (cuando se autorice). F7b y cualquier llamada a `crearFactura` desde reportes: **bloqueados** hasta aprobar este contrato. No se interrumpen los flujos contables prioritarios de Milenium.
