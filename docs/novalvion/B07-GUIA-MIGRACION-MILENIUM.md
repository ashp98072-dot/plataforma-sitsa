# B07 — Guía definitiva de migración de Milenium (preparación; NO se ejecuta ninguna migración real)

**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE con datos EXCLUSIVAMENTE sintéticos en MariaDB desechable. No está PROBADO con datos reales ni APROBADO PARA PRODUCCIÓN. No se conoce el formato real de las tablas DBF de Milenium (S01 depende de ello).

## 1. Qué existe (verificado)
| Necesidad | Herramienta | Verificación |
|---|---|---|
| Formatos neutros (10): cuentas, centros, períodos, clientes, proveedores, saldos bancarios, saldos contables, cheques pendientes, CxP abiertos, CxC abiertos | `src/lib/contabilidad/migracion/formatos-neutros.ts`, plantillas CSV/XLSX (`plantillaNeutra`) | `motor-neutro.db.test.ts` |
| Previsualización sin escritura, rechazos con motivo, duplicados, referencias cruzadas | `previsualizarNeutro` | ídem (ensayo 1 con DOS entidades) |
| Conciliación de totales por lote | `conciliarNeutro`, `manifiestoNeutro` | ídem |
| Reporte de rechazados (CSV: clave_origen, filas, estado, motivo) | `import-errores.ts` / motor | ídem |
| Idempotencia y trazabilidad (misma fuente ⇒ mismo lote; huella SHA-256; manifiesto) | `importarNeutro` | ídem + concurrencia (5 importaciones, 1 escritura) |
| Reversibilidad | `revertirNeutro` (bloquea con dependientes/movimientos; orden inverso devuelve el estado inicial) | ídem |
| Promoción controlada de PREPARADOS a tablas reales (PERIODO, CLIENTE, SALDO_BANCARIO, CXC_ABIERTO) y conciliación auxiliar-apertura | `promocion.ts` | `promocion.db.test.ts` |
| Respaldo/restauración | `scripts/hostinger/homologacion-servidor.mjs` (`respaldar`, `probar-restauracion`, `verificar-restauracion`) | CI `hostinger-homologacion` |

Ejecución local de B07: 17/17 pruebas (motor neutro + promoción) pasan en MariaDB 10.11 desechable.

## 2. No promovibles hoy (decisión de Contabilidad pendiente; NO se inventan)
`PROVEEDOR` (régimen fiscal y retenciones), `CHEQUE_PENDIENTE` (contrato de documentos de apertura de Tesorería), `DOC_CXP` (duplicaría el asiento del saldo inicial). Ver `B07-DECISIONES-CONTABILIDAD-CONSOLIDADAS.md`.

## 3. Procedimiento definitivo (a ejecutar solo con autorización y datos aprobados)
1. **Congelar** el candidato y la versión (SHA) y registrar fecha de corte y criterio de apertura 2027 (decisión S03).
2. **Respaldar** el destino (`respaldar`) y comprobar `probar-restauracion` ANTES de importar.
3. **Extraer** de Milenium a los 10 formatos neutros (S01: requiere acceso a DBF; no autorizado hoy). Verificar encabezados con la plantilla.
4. **Previsualizar** cada formato por entidad en el orden de dependencias (cuentas → centros → períodos → clientes → proveedores → saldos → abiertos). Resolver rechazados y duplicados en origen; no editar el lote.
5. **Conciliar** totales origen vs lote (manifiesto): conteo, suma de debe/haber, saldos por cuenta/cliente/proveedor/banco.
6. **Importar** (todo o nada). Repetir debe ser un no-op.
7. **Promover** solo clases promovibles, con autorización explícita; conciliar auxiliar-apertura contra Mayor.
8. **Ensayo de reversión** en el entorno de homologación antes del real; ante diferencia: `revertirNeutro` en orden inverso o restaurar el respaldo.
9. **Aceptación humana** (guion de homologación) y firma de Contabilidad antes de cualquier uso productivo.

## 4. Criterios de parada
Total de origen ≠ total de lote; rechazados sin explicar; duplicado no resuelto; diferencia en conciliación auxiliar-apertura; respaldo sin restauración verificada; cualquier requerimiento de dato real sin autorización.
