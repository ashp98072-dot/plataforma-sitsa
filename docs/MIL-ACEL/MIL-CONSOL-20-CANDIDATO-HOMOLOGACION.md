# Candidato de homologación — actualización MIL-CONSOL-20

Continúa `MIL-CONSOL-19-CANDIDATO-HOMOLOGACION.md`. **Nada está APROBADO PARA PRODUCCIÓN. A+B1 sigue NO APROBADO. R08 no homologado. No se declara 100 % de Milenium.**

## Cifras (sin inflar)
Las 195 funcionalidades y su clasificación de CONSOL-19 **no cambian**: 128 terminados técnicamente · 26 decisión empresarial · 13 homologación · 14 migración postergada · 8 dependencia externa · 6 fuera de alcance. Cobertura histórica 162/195 = 83.1 % sin cambio. CONSOL-20 no suma funcionalidades: **cierra tres defectos de integridad** y deja reservas sobre requisitos ya marcados «terminado técnicamente».

## Reservas sobre requisitos (hallazgos CONSOL-20)
| Requisito | Reserva | Tratamiento |
|---|---|---|
| D01 Facturación manual / D05 contado y crédito | Una factura emitida sin certificar no puede certificarse después (solo anular/re-facturar) | Decisión D-1; la cartera la separa como exposición pendiente |
| E01–E02 Cartera y antigüedad, E09 Estado de cuenta | La cartera podía incluir documentos sin asiento | Clase contable única + reporte `cartera-contable`; las vistas M-2a no se enriquecen (guarda de contrato) |
| E03–E05 Cobros / anticipos / notas | Podían liquidar documentos no contabilizados; notas sin asiento | Guarda opt-in + `NOTA_SIN_POLITICA` (D-3, D-4, D-5) |
| A10/D13 Reglas fiscales | Versión abierta retroactiva podía truncar la anterior | Protección con evidencia (D-6) |
| R12 Pruebas CI Facturación | 2 fallas conocidas (guardas Compras) | Candidato de guarda por commit; ratificación D-7 |

La clasificación numérica de esos requisitos **no se baja** (el mecanismo técnico existe y está acreditado); se registran como «terminado técnicamente con reserva» hasta que Contabilidad decida D-1…D-6.

## Dependencias reales (revisadas, no asumidas)
- **R01 / PR #708** (límite de intentos de login, Codex): abierto, borrador, rama `fix/auth-intentos-login`, 17 archivos con migración SQL. Es **dependencia interna de revisión** (Codex/Walter), **no externa**. Sin trabajo de laboratorio posible sin importar su código; no se fusiona.
- INFILE/FEL real, formato ASISTE LIBROS, versión de MariaDB y privilegio TRIGGER del hosting: externas, sin cambio.

## Configuraciones preparadas (apagadas por defecto)
`MIL_CXC_EXIGIR_CONTABILIZADA_LAB`, `MIL_CXC_NOTAS_EXIGIR_ASIENTO`, regularización explícita `POST …/facturas/[id]/contabilizar`, reporte `cartera-contable`. Detalle en `MIL-CONSOL-20-INTEGRIDAD-FINANCIERA.md`.

## Riesgos abiertos
1. Pagos legados (`fact_pagos`) no generan asiento: diferencia explicada, no resuelta (D-3).
2. Facturas migradas sin evento: la guarda no puede encenderse sin decidir D-5.
3. Sin política de excepción retroactiva (D-6): cualquier corrección retroactiva queda bloqueada.
4. Comportamiento distinto 10.11 vs 11.8.9 (1020/deadlock): la evidencia válida es solo CI 11.8.9.
5. Playwright no ejecutable localmente; evidencia de navegador = CI.
