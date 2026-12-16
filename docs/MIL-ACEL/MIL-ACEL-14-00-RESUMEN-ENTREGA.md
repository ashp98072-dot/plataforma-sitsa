# MIL-ACEL-14 — Resumen de entrega

Rama `claude/milenium-integracion-principal`. Todo en laboratorio; ninguna migración real, credencial productiva ni cambio en ramas o escritores de Codex.

## Entregado
- **Anticipos A2 (bloque 3)**: el rol `ANTICIPOS_PROVEEDORES` entra al motor como rol SINTÉTICO. Fuera del laboratorio está deshabilitado: el CHECK `ck_cont_rol_valido` lo rechaza hasta aplicar `sql/lab-2026-12-anticipos-proveedores-rol-migrate.sql` (probado). Con escritores y motor reales (`anticipos-a2.db.test.ts`, 9 casos): registro, aplicación, devolución (por el ingreso real de Tesorería con regla A2), reversión en orden, Mayor de Proveedores (700), cuenta de anticipos (0) y auxiliar conciliados paso a paso. **A1/A2 no son política**: la decisión #15 es de Contabilidad.
- **Ingresos de clientes (bloque 2)**: ver MIL-ACEL-14-02.
- **Estabilización (bloque 4)**: corregido el error ESLint de `tesoreria-conciliacion.tsx` sin cambio de comportamiento. El timeout "Número consumido." del recorrido no se reprodujo en 3 corridas locales y 1 de CI; no se aumentó el tiempo ni se añadieron reintentos: el paso ahora espera la respuesta real del POST y, si el servidor falla, el error nombra estado y cuerpo, de modo que una falla futura quede diagnosticada.
- **Prioritarios (bloque 5)**: el resumen de conciliación muestra depósitos en tránsito (ingresos sin respaldo del extracto) junto a los desembolsos en tránsito (G12).

## Bloque 1 (Facturación/CxC): sin incorporar
Codex publicó correcciones (`11271f1e`, CI verde): los escritores CxC toman empresa → entidad → B1 antes de la factura, compatible con lo observado en Facturación (ámbito → B1 → viajes → factura), y declara el aislamiento READ COMMITTED. No existe aún un acuerdo explícito del orden ni autorización para incorporar; no se tocó nada. Las 10 pruebas de aceptación de MIL-ACEL-13-03 quedan pendientes de esa confirmación.

## Matriz
113/195 implementadas (G12 pasa de clase 5 a 3); completas 28 e integradas 24, sin cambio; preparación productiva 0 %. C08 y E14 solo actualizan evidencia.

## Distinción de estados
IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (tsc, ESLint, pruebas en MariaDB 10.11 local; CI 11.8.9 a confirmar para el último commit). PROBADO en navegador: recorrido Tesorería local. NO aprobado para producción.
