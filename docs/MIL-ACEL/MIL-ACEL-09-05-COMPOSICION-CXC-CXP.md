# MIL-ACEL-09 §5 — Composición con CxC/CxP (rama de Codex)

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio (MariaDB desechable)**. No hay integración productiva, no se modificó ninguna rama ni escritor de Codex y **A+B1 sigue NO APROBADO**.

## 1. SHA inspeccionado (solo lectura)

- `df061877d170935082d35198d6d08dc28066c386` = `refs/heads/codex/milenium-cxc-cxp-cierre` (verificado con `git ls-remote` y `git fetch`).
- Base común con esta rama: `1be4042f` (MIL-ACEL-05). El delta de Codex son 16 archivos: devoluciones y reversiones **sintéticas** de anticipos CxP (`sql/mil-cxp-anticipo-devolucion-lab.sql`, `sql/mil-cxp-reversion-devolucion-lab.sql`, `src/lib/contabilidad/cxp/anticipos-lab.ts`, pantalla, pruebas y un workflow propio). No contabiliza, no mueve bancos y exige `MIL07_CXP_ANTICIPOS_LAB=si` y la base de laboratorio fija `mil06_sintetico` en el puerto 3407 (`exigirLab`).
- No se asumió ninguna funcionalidad adicional. Lo que sigue se deduce del código publicado en ese SHA.

## 2. Hallazgos y qué se hizo

| # | Hallazgo | Evidencia | Acción en esta rama | Pendiente de Codex / negocio |
|---|---|---|---|---|
| H1 | **Orden de bloqueos invertido.** Los escritores (`bloquearAmbito` y el escritor de CxP: entidad → usuario → usuario_empresa → usuario_modulo → autorización) toman la **entidad antes que el usuario**; B1 con entidad concreta tomaba **usuario → entidad**. Dos solicitudes del mismo usuario formaban un ciclo y se abortaban. | `composicion.db.test.ts` reproduce con SQL la secuencia publicada del escritor de CxP contra nuestros lectores/escritores del mismo usuario: **72 de 96 operaciones terminaban en conflicto** antes; **0 de 96** después. | `autorizarFiscalB1Tx` bloquea primero la entidad cuando recibe una concreta (`autorizacion-fiscal-b1.ts`). Prueba unitaria del orden, prueba de BD y regresión en la suite de composición. Suite B1/fiscal/J-K intacta. | Ninguna acción obligatoria: CxP ya sigue el orden global. |
| H2 | **Dos autorizaciones fiscales independientes.** CxP usa `cont_fiscal_autorizacion_lab` + `autorizacionFiscalLabTx`; el resto usa B1 (`cont_fiscal_asignaciones`). Revocar en una **no** revoca en la otra. | Prueba «autorización»: con la asignación B1 dada de baja nuestras operaciones se cortan de inmediato mientras CxP lab sigue `vigente=1`. | Lectura de solo lectura `divergenciaAutorizacion` (`composicion/contrato.ts`) que lista usuarios `SOLO_CXP_LAB`, `SOLO_B1` o `GRADO_DISTINTO`. Exige B1 consulta. | **Decisión:** CxP debe llamar a `autorizarFiscalB1Tx` (acción `gestion`; `aprobacion` para reversar) o fijarse una equivalencia aprobada. Mientras no, A+B1 no puede aprobarse. |
| H3 | **Consulta de autorización con JOIN y `FOR UPDATE`.** `autorizacionFiscalLabTx` une cuatro tablas en una sola sentencia bloqueante: el orden de bloqueo queda al optimizador (el mismo defecto que causó el deadlock real en MariaDB 11.8.9 y que corrigió el commit `43677db1` en B1). | Lectura del código; la emulación usa la sentencia tal cual. | Ninguna (código ajeno). | Separar en una sentencia por tabla en orden fijo (usuarios → usuario_empresa → entidad → autorización). |
| H4 | **Moneda.** CxP restringe a `GTQ`/`USD` con `CHECK`; el catálogo contable (`cont_monedas`) es por entidad. No hay vínculo. | Prueba «moneda». | `monedasCxpSinCatalogo`: lista monedas de las tablas de CxP que no existen o están inactivas en la entidad. No convierte ni corrige. | Decidir catálogo/moneda funcional; si un documento cruza moneda, usar `cont_conversiones` (contrato 09-02), nunca conversión automática. |
| H5 | **Período cerrado y motor.** Anticipos y devoluciones de CxP no generan asiento (correcto para laboratorio). Cuando lo hagan deben pasar por el motor con reglas aprobadas y respetar períodos. | Prueba «período cerrado»: el importador rechaza fechas de períodos cerrados en la vista previa y deja las partidas en Borrador. | Ninguna sobre CxP. | Reglas y cuentas aprobadas para producción (el contrato de Codex ya lo exige). |
| H6 | **Centros de costo.** La asignación es por línea de asiento (`detalle_id`). Los documentos de CxP no tienen líneas. | `centros.ts` (`asignarLinea`, `copiarAsignacionesAReverso`). | Ninguna. | Al contabilizar, asignar en las líneas del asiento generado; el reverso copia las asignaciones. |
| H7 | **Tesorería.** El contrato pendiente de Codex pide un ingreso idempotente por `(empresaId, entidadId, origenTipo, origenId)` que acepte la conexión del escritor. | Ya existen `registrarIngresoDevolucionTx(c, …)` y `reversarIngresoDevolucionTx(c, …)` (`src/lib/tesoreria/ingresos-devolucion.ts`, `ORIGEN_DEVOLUCION_CXP`) con 14 pruebas de BD. | Sin cambios. | Codex decide si su escritor llama a esas funciones dentro de su transacción (orden abajo). |

## 3. Orden global de bloqueos (contrato vigente)

`documento` → `empresa` → `entidad` → `autorización fiscal` (usuarios → usuario_empresa → asignaciones) → `permisos de módulo / reglas / roles` → `período` → `cuentas / asiento / evento`.

Reglas: (1) nunca volver a un nivel anterior; (2) saltarse un nivel está permitido (CxP no bloquea `empresas`); (3) un conflicto de concurrencia (`ER_LOCK_DEADLOCK`, `ER_LOCK_WAIT_TIMEOUT`) **nunca** es una denegación: se reintenta o se informa como 409 `CONFLICTO` (`http-comun.ts` ya lo traduce así); (4) una sentencia bloqueante por tabla, sin JOIN con `FOR UPDATE`. La constante `ORDEN_BLOQUEOS_GLOBAL` (`composicion/contrato.ts`) es la fuente y una prueba valida su orden.

Para una devolución conectada a Tesorería: factura → anticipo → devolución (documentos) → entidad → autorización → `registrarIngresoDevolucionTx` (Tesorería, misma transacción) → período → motor. La reversión usa el mismo orden y el contramovimiento confirmado antes de restaurar saldo.

## 4. Pruebas

`src/lib/contabilidad/composicion/composicion.db.test.ts` (5 pruebas, en el job MariaDB 11.8.9): contrato del orden; autorización divergente y revocación; monedas sin catálogo; bloqueos mezclados (12 rondas × 8 operaciones del mismo usuario, **0 conflictos**, sin denegaciones falsas, sin estados parciales, sin transacciones en espera); período cerrado. La secuencia de Codex es una **emulación con SQL** de su código publicado (no se importa ni se ejecuta su código; su `exigirLab` está atado a su base de laboratorio) y las tablas de CxP son una réplica mínima.

## 5. Límites

- No se probó contra el código real de Codex ni con CxC (la rama no publica cambios de CxC en este SHA).
- Cuando Codex publique un SHA nuevo debe repetirse esta verificación; no se asume compatibilidad futura.
- Nada de esto aprueba A+B1, la contabilización de CxP ni su paso a producción.
