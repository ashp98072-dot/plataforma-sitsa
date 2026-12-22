# MIL-CONSOL-16 — Decisiones de negocio y bloqueos externos (PJ-05 / PJ-08)

Estado: documento de decisión. **Nada de lo siguiente se programó ni se asumió.** Cada decisión indica el ejemplo numérico, las opciones, la consecuencia contable y qué queda bloqueado. Los importes son SINTÉTICOS (ilustran el efecto, no son políticas).

## A. Decisiones de Contabilidad / Administración

| # | Decisión | Ejemplo numérico | Opciones y consecuencia | Bloquea |
|---|---|---|---|---|
| D-01 | Posteo contable de **caja chica** (J01) | Fondo Q2,000; gastos liquidados Q1,850 (IVA incluido Q198.21) | (a) Reposición = hecho económico: Debe gasto Q1,651.79 + IVA crédito Q198.21 / Haber Bancos Q1,850.00. (b) Cada vale al liquidar contra «Fondo de caja chica». La opción (a) pospone el gasto hasta la reposición; (b) lo reconoce al gasto. Define cuenta del fondo y quién autoriza la reposición | Adaptador contable de J01 |
| D-02 | **Diferencia de arqueo** (J05) | Saldo sistema Q500.00, contado Q497.50 → faltante Q2.50 | (a) Gasto «faltantes de caja» Q2.50; (b) cuenta por cobrar al custodio Q2.50; (c) tolerancia hasta Q5 al gasto y mayor a CxC. Cambia el estado de resultados y la responsabilidad del custodio | Posteo de arqueos |
| D-03 | **Anticipos a colaboradores y reembolsos** (J04) | Anticipo Q1,000; liquidación Q850 con factura, Q150 se devuelve | Define cuenta «Anticipos a colaboradores», plazo para liquidar y si el saldo no devuelto se descuenta de planilla (depende de SKAS: fuera de alcance) | J04 posteo; P02 |
| D-04 | **IVA y redondeo en ventas** (D13/A10) | Línea Q100.00 + IVA 12 %: Q12.00; 3 líneas de Q33.33 → IVA por línea Q4.00×3=Q12.00 vs IVA sobre total Q99.99×12 % = Q12.00 (Q11.9988) | Redondear por línea o por documento cambia centavos en el libro de ventas y en el Mayor. El motor usa un valor sintético por versión de regla | A10, D13, ratificación fiscal |
| D-05 | **Retención de IVA** (C10/D14) | Factura proveedor Q1,120 (IVA Q120): agente retenedor retendría Q18 (15 %) | Si ninguna entidad es agente retenedor, queda fuera del alcance; si alguna lo es, se define cuenta y constancia | C10, D14, O05 |
| D-06 | **Política única de segregación de funciones** (A14) | Pago Q10,000: quien registra ≠ quien aprueba ≠ quien emite | Ratificar umbrales de segunda firma (hoy sintéticos) y roles por rol de negocio | A14, A15, H03 |
| D-07 | **Autorización fiscal por entidad individual** (R03, C11, O09) | Compras→CxP responde 503 hasta resolverla | Decidir quién autoriza B1 por entidad y por cliente/proveedor; sin ello A+B1 sigue NO APROBADO | C11, O09 |
| D-08 | **Sucursales/establecimientos fiscales** (A02) | Una entidad con 2 establecimientos y series distintas | Modelo de establecimiento por entidad vs entidad por establecimiento | A02, D12 |
| D-09 | Gastos TMS/Flota/combustibles/Compras especiales (J06,Q02,Q03,Q06) | Vale de combustible Q500 vs factura del proveedor Q500 | Definir si el hecho económico es el consumo o la factura para evitar duplicar el gasto | Adaptadores correspondientes |
| D-10 | **Tramos de antigüedad** (E02) | Tramos 0-30/31-60/61-90/>90 vs 1-15/16-30/… | Un saldo de Q1,000 con 45 días cae en un tramo distinto según la elección | Homologación de E02 |
| D-11 | **Facturación consolidada** (D03) | 3 viajes Q1,000 c/u en una factura de Q3,000 | Aprobación del negocio y regla de anulación parcial | D03 |
| D-12 | **Moneda extranjera** (D15, E12, B19) | Factura US$100 a Q7.75: Q775.00; cobro a Q7.80: Q780.00 → diferencia cambiaria Q5.00 | Fuente oficial de tipo de cambio y cuenta de diferencias | D15, E12 |
| D-13 | **Depreciación** (K02) | Activo Q12,000, 5 años, valor residual Q0: Q200/mes línea recta | Confirmar método, vida útil por categoría y valor residual (reglas actuales SINTÉTICAS) | Reglas reales de K02 |
| D-14 | **Formato de cheque por banco** (H12) | — | Cheque físico de muestra por banco | Impresión real |
| D-15 | **Cierre anual** (B13/B17) | Resultado del ejercicio Q85,000 a utilidades acumuladas | Cuenta destino y momento del traslado | Cierre real |

## B. Dependencias externas

| Dependencia | Qué falta | Bloquea |
|---|---|---|
| INFILE / certificador FEL | Documentación y sandbox | D06, D07, D09, D10 real, D22 |
| SAT | Formato vigente de ASISTE LIBROS | O03 |
| Codex | PR #708 de límite de intentos de login | R01 |
| Hostinger | Versión de MariaDB y privilegio TRIGGER | R10 |
| Bancos | Formatos reales de extracto | G11 (importación real) |

## C. Fuera del alcance por instrucción

Recursos Humanos / SKAS (P02, P04, P06, Q05), extracción DBF e importación de históricos (S01, S03, S04, S06, S07, S09, B01 real, F12, O08), PriceSmart.

## D. Cómo se usa este documento

1. Contabilidad/Administración responde cada decisión con una opción (o una alternativa).
2. Con la respuesta se programa el adaptador y se crea la prueba MariaDB + Playwright correspondiente.
3. Hasta entonces los adaptadores NO se escriben (principio: no inventar políticas contables ni fiscales).
