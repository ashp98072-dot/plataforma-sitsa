# Auditoría independiente CB2 Shell — PR #704 y #714

**Fecha:** 2026-11-30. **Dictamen: NO APTO PARA MERGE todavía.** Ambos PR permanecen Draft. El resultado corresponde exclusivamente a los SHA examinados, no a cambios posteriores.

- [PR #704](https://github.com/ashp98072-dot/plataforma-sitsa/pull/704): head `e020580d28f7b3d7951357ad90c2886f1f832d81`, base de PR `5fd0b0ab1bb5329c600dbd06c96d9c333c69e744`.
- [PR #714](https://github.com/ashp98072-dot/plataforma-sitsa/pull/714): head `57a220c76fe9d44b6b5a9edefba3d2e02d3cbc60`, base exacta #704 `e020580d28f7b3d7951357ad90c2886f1f832d81`. Esta rama de auditoría parte del head auditado #714 y añade solamente este documento; no actualiza las ramas de los PR.
- `main` verificado durante la auditoría: `40dad7ec675d984bff4432f2e23f7ac57890c897`, nueve commits por delante de la base histórica de #704. Ambos tocan `scripts/ci/pricesmart-homologation/bundle.mjs`; revisar la integración de ese archivo y repetir las pruebas al actualizar la base.
- La revisión utilizó una copia aislada de #704 y los cinco archivos de #714 recuperados por SHA desde GitHub; sus hashes Git coinciden con los blobs remotos. No se modificaron ramas de los autores.

## Hallazgos

### Alto — la prueba MariaDB del SHA auditado falla por el esquema sintético

[resumen-mensual.ts:59](https://github.com/ashp98072-dot/plataforma-sitsa/blob/57a220c76fe9d44b6b5a9edefba3d2e02d3cbc60/src/lib/flota/cb2/resumen-mensual.ts#L59) consulta `precio_por_galon`, pero [pilotos-reportados-importacion.db.test.ts:236](https://github.com/ashp98072-dot/plataforma-sitsa/blob/57a220c76fe9d44b6b5a9edefba3d2e02d3cbc60/src/lib/flota/cb2/pilotos-reportados-importacion.db.test.ts#L236) crea y llena `precio_galon`. En MariaDB 11.8.9 desechable, el test original falla con `ER_BAD_FIELD_ERROR: Unknown column 'c.precio_por_galon'`; 10 de 11 pruebas pasan. La afirmación de que el esquema real contiene `precio_por_galon` procede de la verificación del propietario en phpMyAdmin; esta auditoría no accedió a esa base y no deduce un fallo productivo a partir del fixture.

Como comprobación diagnóstica adicional, se cambió **solo la definición y el INSERT del fixture en la copia aislada** a `precio_por_galon`: 11/11 pruebas pasaron, incluido el resumen real. El fixture original se restauró tras la prueba. Esta segunda ejecución **no es una prueba aprobada del SHA sin modificar**. Corregir el fixture en el PR y repetir la suite sobre su nuevo SHA.

### Medio — controles de equivalencia fuera del panel de unidad

[preview-vista.tsx:160-175](https://github.com/ashp98072-dot/plataforma-sitsa/blob/57a220c76fe9d44b6b5a9edefba3d2e02d3cbc60/src/components/flota/cb2/preview-vista.tsx#L160) ubica `revisionExtra` en la sección «Empleado y combustible». [asignacion.tsx:64-65](https://github.com/ashp98072-dot/plataforma-sitsa/blob/e020580d28f7b3d7951357ad90c2886f1f832d81/src/components/flota/cb2/asignacion.tsx#L64) contiene allí la justificación de unidad y «Recordar esta equivalencia». Se muestra un aviso en el panel de unidad, pero los controles solicitados no están en ese panel. Reubicar ambos controles y agregar una prueba DOM que compruebe su **contenedor accesible**, además de presencia y envío.

### Medio — falta validación de integración continua y navegador con datos reales sintéticos

No se encontró ejecución de workflow asociada a `57a220c76fe9d44b6b5a9edefba3d2e02d3cbc60` al auditar. Las pruebas DOM usan un entorno simulado; no sustituyen un recorrido de navegador conectado a MariaDB. El PR #704 indica que no existe CI específico para CB2 y reporta 10 fallos en `edicion-vehiculos-multiempresa.test.ts` también presentes en su base; esa comparación no se reprodujo en esta auditoría. Antes de proponer merge, corregir la regresión del fixture, ejecutar el conjunto focalizado completo y asegurar CI para el SHA actualizado.

## Verificación funcional

| Punto | Evidencia y alcance |
|---|---|
| Columna histórica | #714 cambia a `c.precio_por_galon AS precio` y añade una prueba de cadena SQL. La verificación independiente de phpMyAdmin no fue posible. |
| 125 CCN → C-125CCM | La [prueba de estado](https://github.com/ashp98072-dot/plataforma-sitsa/blob/57a220c76fe9d44b6b5a9edefba3d2e02d3cbc60/src/components/flota/cb2/unidades-shell-estado.test.ts#L35) exige selección y justificación, conserva el texto original y llega a LISTO. La prueba MariaDB verifica persistencia de la placa original y la unidad seleccionada. |
| Equivalencias | [placas-equivalencias.ts](https://github.com/ashp98072-dot/plataforma-sitsa/blob/e020580d28f7b3d7951357ad90c2886f1f832d81/src/lib/flota/cb2/placas-equivalencias.ts#L24) limita consulta por empresa y proveedor, valida vehículo disponible, conflictos y revocación. La prueba MariaDB original de aislamiento, conflicto, reintento y revocación pasó. |
| Registro externo | [unidad-shell-vale.tsx](https://github.com/ashp98072-dot/plataforma-sitsa/blob/57a220c76fe9d44b6b5a9edefba3d2e02d3cbc60/src/components/flota/cb2/unidad-shell-vale.tsx#L28) permite mostrar la casilla para valor vacío o `0`, condicionado al catálogo y configuración; el caso de placa similar muestra bloqueo. Probado en DOM, no en navegador real. |
| Duplicados | [terceros.ts](https://github.com/ashp98072-dot/plataforma-sitsa/blob/e020580d28f7b3d7951357ad90c2886f1f832d81/src/lib/flota/cb2/terceros.ts#L48) reutiliza referencia coincidente y verifica Flota en servidor; el bloqueo de coincidencia exacta/abreviada es independiente de la confirmación. Los casos aproximados admiten confirmación explícita en el servidor; no se afirma prevención absoluta fuera de ese protocolo. #704 documenta que escritores SQL externos no participan del bloqueo. |
| Evidencia Excel | [service.ts:317](https://github.com/ashp98072-dot/plataforma-sitsa/blob/e020580d28f7b3d7951357ad90c2886f1f832d81/src/lib/flota/cb2/service.ts#L317) persiste por separado `placa_original` y vehículo; la prueba real verifica `125 CCN` tras confirmación. No se examinó un Excel productivo. |
| Totales | [resumen-mensual.ts](https://github.com/ashp98072-dot/plataforma-sitsa/blob/57a220c76fe9d44b6b5a9edefba3d2e02d3cbc60/src/lib/flota/cb2/resumen-mensual.ts#L20) usa Decimal, separa moneda y marca ambiguos como provisionales; hay pruebas de exclusión y subtotales. MariaDB solo pasó después de la corrección diagnóstica del fixture indicada arriba, por lo que el SHA original no acredita integración aprobada. |

## Pruebas realizadas

- TypeScript global `--noEmit --incremental false`: aprobado tras copiar a la copia aislada `fake-indexeddb` desde una instalación local; los dos lockfiles tienen SHA-256 `2b19b18d782d6b06baae2b579f2f4ce917753bcb49ea6c4fc28b8bc1be7d835a`. Se usaron dependencias locales, no se ejecutó `npm ci` en esta copia.
- ESLint dirigido sobre los archivos JS/TS modificados de ambos PR: aprobado.
- Vitest focalizado: 30 pruebas, 5 archivos, aprobadas; incluye DOM de unidad y asignación, caso 125 CCN y resumen. Se usó Vitest 4.1.12 de la instalación local compartida por lectura.
- MariaDB 11.8.9 aislada por named pipe sin red: original 10/11; con ajuste diagnóstico del fixture 11/11. En ambas corridas el ejecutor notificó `shutdown 0`. El ejecutor validó el SHA del ZIP oficial. Los datos fueron sintéticos.
- No se ejecutó navegador completo ni consultas SQL productivas. Ningún resultado anterior certifica producción.

## Dependencias y secuencia propuesta para revisión posterior

1. Resolver los hallazgos y auditar nuevos SHA; confirmar estado de main y conflictos. #714 está apilado sobre #704, por lo que no debe integrarse antes de su dependencia. Tras aprobar #704 y su integración, actualizar la base de #714 y volver a ejecutar verificaciones antes de decidir su integración.
2. Inventariar en el destino, con autorización y consultas de lectura, las tablas CB2 existentes, proveedores, Flota, permisos y la columna `precio_por_galon`; revisar la política de terceros directos y sus migraciones/activación existentes, sin asumir que están instaladas.
3. Para la persistencia de equivalencias, revisar el [preflight](https://github.com/ashp98072-dot/plataforma-sitsa/blob/e020580d28f7b3d7951357ad90c2886f1f832d81/sql/preflight-2026-11-cb2-equivalencias-placas.sql), especialmente InnoDB, tipos y signo compatibles, índice único completo de proveedor `(empresa_id,id)`, nombres de restricciones y ausencia previa de la tabla. El preflight devuelve datos para revisión; no certifica automáticamente la compatibilidad.
4. Solo con aprobación posterior y por operador autorizado: instalar [migración de equivalencias](https://github.com/ashp98072-dot/plataforma-sitsa/blob/e020580d28f7b3d7951357ad90c2886f1f832d81/sql/migrate-2026-11-cb2-equivalencias-placas.sql), ejecutar [postcheck](https://github.com/ashp98072-dot/plataforma-sitsa/blob/e020580d28f7b3d7951357ad90c2886f1f832d81/sql/postcheck-2026-11-cb2-equivalencias-placas.sql) de lectura y verificar integridad antes de habilitar funciones que recuerdan equivalencias. La migración no es idempotente; no repetirla sin diagnóstico. #714 no incluye una migración nueva para renombrar la columna histórica.
5. No se autorizan merge, despliegue ni SQL de producción en esta auditoría. #704 incluye cambios a un guardián de alcance de PriceSmart, que también deben revisarse en su contexto antes de integrar; esta auditoría no los modificó.
