# Contrato de coordinación: eventos contables y Facturación

Estado: transferencia formalizada por autorización del responsable del proyecto el 14 de diciembre de 2026. Claude asume el motor contable según este contrato. No autoriza habilitar procesos productivos ni modifica el estado NO APROBADO de A+B1.

## Base verificable

- Rama fiscal: `codex/mil-fiscal-fact-cierre-01`, base de esta transferencia `60d488978f483e56795648d2745053febccebd9c`.
- Rama de integración de Claude consultada: `claude/milenium-integracion-principal`, `c8badbd4831fd0c108f69e7cfc117ddb94ebf692`.
- `src/lib/contabilidad/eventos.ts` y `src/lib/contabilidad/evento-snapshot.ts` son idénticos en ambas bases; su último cambio en la rama fiscal es `9f73cb78b268626fe977ae23113d3d2437e85d14`. No hay cambios locales en esos archivos en los worktrees fiscal y `mil-cont06-integrado`.
- Claude asume esos dos archivos, la generalización de origen de eventos, reversos y contra-asientos. El trabajo fiscal no modifica esos componentes. Facturación, autorización fiscal B1, CxC y CxP permanecen bajo responsabilidad fiscal. Coordinar cualquier cambio de interfaz antes de conectar consumidores; no crear un segundo servicio de eventos.

## Contrato existente

`registrarEventoContableTx(conn, empresaId, usuario, ambito, input)` exige una transacción externa: cualquier error requiere rollback del llamador. El input actual contiene `facturaId`, `tipo`, `eventoOrigenId`, `snapshot` y `asiento`. La función limita factura y evento origen por empresa y entidad, bloquea el ámbito, verifica idempotencia por clave y huella, y escribe asiento, evento y auditoría en la misma transacción. `COBRO_CONFIRMADO` está expresamente bloqueado. No existen callers productivos autorizados por este contrato.

El snapshot versión 1 es cerrado y canónico; admite origen tipado, cuentas por rol e importes/impuestos validados. La huella usa SHA-256 de JSON canónico versionado. Los reintentos con igual clave y contenido deben devolver el evento existente; una clave con contenido económico distinto debe fallar. No incorporar secretos ni datos bancarios en el snapshot.

## Integración futura

La generalización de origen debe identificar tipo e ID, mantener aislamiento por empresa y entidad, procedencia verificable, atomicidad de asiento/evento/auditoría e idempotencia. Reversos y contra-asientos deben conservar vínculos trazables y evitar dobles aplicaciones; sus reglas específicas y tipos se definirán en la implementación de Claude antes de conectar Facturación o CxC/CxP. Ninguna reserva de tipo, documento o prueba autoriza habilitar la contabilización productiva. El contrato fiscal de lectura y autorización está en `CONTRATO-LECTURA-REPORTES-FISCAL.md`.
