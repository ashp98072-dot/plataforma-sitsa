# MIL-ACEL-03 — Desarrollo funcional acelerado: resumen de entrega

Rama de integración de Claude: `claude/milenium-integracion-principal`. Codex `f9a4618972ca` sin cambios. `main` `8266dac0c765`. A+B1 sigue **NO APROBADO**. Sin migraciones reales, sin despliegues, sin credenciales productivas, sin merge a main.

Niveles: IMPLEMENTADO / VERIFICADO TÉCNICAMENTE / PROBADO (laboratorio, MariaDB desechable) / APROBADO PARA PRODUCCIÓN (**ninguno**).

| Bloque | Estado | Evidencia |
|---|---|---|
| T1-UI cuentas, chequeras, numeración, historial | PROBADO en laboratorio | Recorrido de navegador (Playwright) en CI, MariaDB 11.8.9 |
| T2 desembolsos, vouchers, estados, autorizaciones | PROBADO en laboratorio (política provisional) | 6 pruebas DB + 7 HTTP + navegador |
| T3 cheques: emitir, imprimir (formato SINTÉTICO), entregar, anular | PROBADO en laboratorio | idem; números nunca reutilizados |
| T4 conciliación persistente (extractos SINTÉTICOS) | PROBADO en laboratorio | 5 DB + 7 HTTP + navegador (35 pruebas, 20 capturas) |
| FEL-3a/3b artefactos con hash + reconciliación (MOCK) | PROBADO en laboratorio | 8 pruebas DB; no hay INFILE real |
| Libros de ventas/compras | IMPLEMENTADO, formato interno sintético | 3 pruebas DB. **ASISTE LIBROS no homologado** |
| Contabilización automática | SOLICITUD enviada (MIL-ACEL-03-02) + lado Tesorería puro | Hallazgo: la tabla puente no basta |

## Decisiones provisionales (no son política contable)
Anular un cheque anula su desembolso; cheque debe estar ENTREGADO para cobrarse; cruce automático solo con monto + referencia inequívocos; sin tolerancias de monto; ventas sin desglose de IVA se marcan y no suman base.

## Hallazgos
- Un CHECK con NULL dejaba pasar filas inválidas (`ck_tes_con_deshecha`); corregido con `COALESCE`. Revisar CHECKs equivalentes en otros módulos.
- `fact_facturas` no tiene `entidad_id`: el libro de ventas se aísla por empresa.
- `cont_eventos` exige `factura_id` (ver 03-02).

## Pendiente
Parser de extractos reales y formato de cheque real (requieren muestras); contabilización de T2–T4 (requiere transferencia/contrato); especificación ASISTE LIBROS; INFILE real; UI de FEL; migraciones reales (requieren autorización).
