# REP-SEM-01 — Resumen ejecutivo (auditoría y diseño preliminar)

Solicitud: Administración, 2026-12-09. Rama: `claude/reportes-semanales-auditoria`, creada desde `main` `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf`.

**Estado: IMPLEMENTADO = nada.** Esta fase solo contiene documentación. Sin código funcional, SQL ejecutado, merge ni despliegue. No se modificaron las ramas de PriceSmart ni de Milenium (lectura únicamente).

## Documentos
1. `REP-SEM-01-01-AUDITORIA-EXCEL.md` — comparación detallada, matriz de campos y fuentes, hallazgos numéricos.
2. `REP-SEM-01-02-AUDITORIA-SISTEMA.md` — inventario, reutilización, brechas, dependencias con Milenium/PriceSmart.
3. `REP-SEM-01-03-DISENO-PRELIMINAR.md` — arquitectura, pantallas, modelo de datos borrador, seguridad/concurrencia, decisiones, riesgos y fases.

## Conclusiones principales
- Ambos reportes comparten un núcleo (fecha, vehículo, piloto, puntos, monto); lo demás debe ser plantilla por cliente, no un módulo por cliente.
- `main` ya cubre facturación, IVA, CxC, idempotencia y candado anti doble facturación; **faltan**: el concepto de reporte semanal, tarifa por km facturable, edición con valor original/ajustado, tarifas con vigencia, y la vista facturado/pendiente por cliente.
- El Excel de Quedely tiene errores verificados: dos totales con rango corrido (−Q 2 640.00), 6 filas a 8.37 en vez de 9.37 (Q 2 678.00), dos filas con costo inconsistente con los km (Q 2 248.80 y Q 2 361.24), la semana 9–13 nov ausente (la hoja trae fechas del 16–20), y la semana 7–11 dic copiada de la anterior. Se reportan, **no se corrigen**; su validez comercial la decide Administración.
- Hay 12 decisiones de negocio abiertas (§8 del diseño) que bloquean cualquier implementación: semana, IVA, regla fijo vs km, tamaño de camión, categoría, liquidación firmada, entidad emisora, facturación parcial/consolidada.
- Integración con CxC/anticipos de Milenium: posponer hasta su merge; ANT-39/ANT-40 siguen abiertos allí.

## Verificación realizada
- Cifras de los Excel: calculadas por script. Hechos del sistema: lectura de `main`.
- Compilación, lint y pruebas: **no aplican** (solo Markdown).
- Pendiente: revisión independiente de la auditoría y respuesta a las decisiones.
