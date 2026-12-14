# MIL-ACEL-01-05 — Plan acelerado y viabilidad del 1 de enero de 2027

## 1. Veredicto de viabilidad

**Sustituir Milenium el 1 de enero de 2027 en todas las funciones y todas las empresas no es viable de forma segura.** Hoy es lunes 14 de diciembre: quedan unos 12 días hábiles (descontando fin de semana y feriados de fin de año que Contabilidad deberá confirmar).

| Concepto | Cifra |
|---|--:|
| Trabajo P0 abierto (indispensable para arrancar) | 424 días-persona |
| de ellos Claude / Codex / Contabilidad / Administración / TI | 220 / 119 / 62 / 12 / 11 |
| Capacidad si Claude y Codex trabajan 12 días en paralelo | ≈ 24 días-persona de agente (no se acelera linealmente) |
| Ruta crítica con esperas externas (FEL real + piloto + 2 ensayos de migración + cierre 2026) | ≥ 6–8 semanas realistas |

Aun suponiendo que mis estimaciones sobrestimen 2×, la brecha es de un orden de magnitud. Y la ruta crítica incluye pasos que no se aceleran con más desarrollo: credenciales y documentación de INFILE, aprobación de formatos por Contabilidad, cierre contable de diciembre (solo ocurre después del 31) y ensayos de cuadre.

**No recomiendo** un arranque forzado: se perdería el único respaldo local de lo certificado, o se facturaría dos veces, o se declararía mal el IVA de enero.

## 2. Alternativas seguras (requieren tu autorización; no recorté alcance)

| Opción | Qué ocurre el 1-ene | Qué cambia | Riesgo |
|---|---|---|---|
| **A. Corte por fases (recomendada)** | Milenium sigue siendo oficial para facturación y contabilidad. NOVALVION opera en paralelo lo ya sólido (CxP, reportes, bancos de lectura) | La fecha de sustitución completa se mueve (estimación: abril–mayo 2027 si las decisiones y credenciales llegan en enero) | Bajo; doble captura temporal |
| **B. Corte por emisor** | Una entidad piloto de bajo volumen (Mónaco, ~720 facturas) pasa a NOVALVION cuando FEL, asientos, bancos y libros estén listos | Retira Milenium gradualmente | Medio; exige el corte por serie (sin doble emisión) |
| **C. Corte contable primero** | Facturación en Milenium hasta que FEL real esté certificado; contabilidad en NOVALVION desde saldos al 31-dic | Requiere asientos automáticos y apertura 2027 | Medio-alto; Milenium alimentaría manualmente a NOVALVION |
| **D. Arranque 1-ene total** | — | — | No lo recomiendo: ver §1 |

La auditoría previa (§17) ya proponía el corte gradual por emisor con simulación en paralelo; esta opción es consistente con ella.

## 3. Ruta crítica

1. **Insumos externos (empezar hoy):** documentación y credenciales de pruebas de INFILE; respuestas de Contabilidad (doc 08); muestras de cheque y extracto; formato de SKAS; decisiones D-01…D-11 de MIL-TES-01.
2. **Base técnica:** gate de CI amplio; reparar 46 pruebas; cerrar B1 con escritores integrados.
3. **FEL real:** FEL-3 (sandbox) → FEL-4 (emisión) → FEL-5 (NC/anulación) → FEL-6 (piloto).
4. **Contabilidad:** asientos automáticos (ventas, cobros, CxP, pagos, bancos) con contra-asientos; numeración; cierre/apertura.
5. **Tesorería:** T1…T6 de MIL-TES-01 (bancos, conciliación, cheques, vouchers).
6. **Fiscal:** libros de IVA, ASISTE LIBROS.
7. **Migración:** extracción, mapeo, dos ensayos con cuadre a centavo.
8. **UAT y cierre:** aceptación de Contabilidad por área.

## 4. Trabajo en paralelo

- **Claude:** FEL/INFILE (en cuanto lleguen credenciales), Tesorería T1–T6, libros fiscales, migración, conciliación persistente.
- **Codex:** cierre de B1 + escritores de Facturación, asientos automáticos CxC/CxP/ventas, CxC/CxP notas y reversos.
- **Contabilidad/Administración:** decisiones, muestras, lista de reportes, UAT.
- **TI:** versión y privilegios en Hostinger, copias de seguridad ensayadas, rotación de llaves.

## 5. Indispensable vs diferible (propuesta, sin tocar el alcance)

- **Indispensable para sustituir:** FEL real, asientos automáticos, CxC/CxP completos, bancos y conciliación, cheques y vouchers (Milenium los usa), cierre/apertura, libros IVA, estados financieros aprobados, migración, seguridad, respaldos, UAT.
- **Diferible hasta que Contabilidad declare no-uso:** activos fijos, inventarios/kárdex, presupuestos, facturación recurrente, límite de crédito, contratos en cuotas, flujo de efectivo, consolidado, FESP.
- **Diferible a decisión de negocio:** multimoneda y diferencias cambiarias.

Cualquier diferimiento requiere tu autorización expresa.

## 6. Cronograma propuesto

| Semana | Foco |
|---|---|
| 14–18 dic | Pedir insumos externos; gate CI; reparar 46 pruebas; autorizar T1; respuestas de Contabilidad |
| 21–23 dic | Cierre de B1 por Codex; Tesorería T1–T2; extractor de Milenium (solo lectura) |
| 28–31 dic | Operación de fin de año en Milenium; **ensayo 1 de migración con datos sintéticos**; respaldo y archivo de XML |
| Enero | FEL sandbox → piloto; asientos; bancos/cheques; libros; cierre 2026 en Milenium y apertura en NOVALVION |
| Feb–abr | Piloto Mónaco; ensayos 2 y 3; paralelo; UAT; decisión de corte |

## 7. Riesgos principales

1. INFILE no entrega credenciales/documentación a tiempo.
2. Contabilidad no responde a tiempo (disponibilidad en diciembre).
3. B1 se extiende otra vez sin cerrar escritores.
4. Descubrimiento de funciones de Milenium no inventariadas (el denominador crece).
5. Cuadre de saldos de apertura no cierra.
6. Hostinger no soporta algún requisito (versión, privilegios de TRIGGER).
7. Doble facturación durante el paralelo.

## 8. Disponibilidad de Contabilidad

Se asume disponibilidad parcial en diciembre (cierre de año). Necesito confirmación de quién responde, cuándo y cuánto tiempo semanal. Sin eso, no se pueden fechar las decisiones de clase 8.
