# MIL-ACEL-13 — Resumen de entrega (2026-12-16)

Rama `claude/milenium-integracion-principal`. Estado de cada bloque con la escala del proyecto: IMPLEMENTADO / VERIFICADO TÉCNICAMENTE / PROBADO / APROBADO PARA PRODUCCIÓN. **Nada está aprobado para producción; A+B1 NO APROBADO.**

| Bloque | Resultado | Nivel |
|---|---|---|
| 1. Pruebas TMS con fecha fija | Causa confirmada (`FECHA=2026-12-15` ya es pasada y el servidor responde 400); 4 archivos usan hoy+10 días; sin tocar validaciones de producción; las pruebas de rechazo de fecha pasada (`route-patch-equivalencia` 3/3b) se conservan; commit separado `63de99e5`; CI general verde (run 49822806079) | VERIFICADO TÉCNICAMENTE (CI) |
| 2. Conciliación bancaria de ingresos | Ver `MIL-ACEL-13-04` | VERIFICADO TÉCNICAMENTE en laboratorio |
| 3. Alternativas de contabilización de anticipos | Ver `MIL-ACEL-13-02`; ninguna aprobada | VERIFICADO TÉCNICAMENTE (A0, A1 con motor; A2 solo aritmética) |
| 4. Facturación ⇄ vencimientos CxC | Ver `MIL-ACEL-13-03`; **bloqueado por Codex**; hallazgo de orden de bloqueos | NO IMPLEMENTADO (a propósito) |
| 5. Matriz | G10 y F10 estaban desactualizadas (evidencia previa ya entregada) y pasan a clase 3 con el mismo criterio; C08 actualizada | Ver nota de la matriz |
| 6. Preparación empresarial | Decisiones consolidadas con anexo numérico (#15) y filas de conciliación bancaria; esenciales / antes de producción / posteriores | Documento |

## Matriz
Con el mismo criterio de clases: implementación en laboratorio/producción 112 de 195 (57.4 %, antes 110 y 56.4 %); implementación completa 28 (14.4 %) e integración 24 (12.3 %) **sin cambio**; preparación productiva 0 %. Los +2 provienen de reclasificar G10 y F10, filas que ya debían estar en clase 3 por evidencia entregada en MIL-ACEL-03 y MIL-ACEL-11/12; no de nuevo trabajo ni de cambiar criterios.

## Cómo verificar
- Local (MariaDB 10.11): `TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=<socket> npx vitest run src/lib/tesoreria src/lib/contabilidad/cxp`.
- CI: `tesoreria-mariadb`, `cxp-mariadb` (MariaDB 11.8.9, `exigirLab` real), `tesoreria-navegador` (Playwright, 43 comprobaciones), `suite-completa`.
- Límites: conciliación con extracto SINTÉTICO; sin tolerancias; USD no se contabiliza; A2 no ejecutable en el motor.
