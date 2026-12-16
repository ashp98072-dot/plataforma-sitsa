# MIL-ACEL-20 — Resumen de entrega (consolidación funcional y preparación de homologación)

Inicio: `d8f61e6a`. Estado al cierre de este resumen: ver SHAs. **A+B1 permanece NO APROBADO.** Sin merge a `main`, despliegues, migraciones reales, datos productivos ni FEL real. PriceSmart, SKAS y RRHH fuera de alcance.

Niveles de evidencia usados: IMPLEMENTADO · VERIFICADO TÉCNICAMENTE (local, MariaDB 10.11 desechable) · PROBADO (CI verde en MariaDB 11.8.9) · APROBADO PARA PRODUCCIÓN (ninguno).

| Bloque | Entrega | SHA | Evidencia |
|---|---|---|---|
| P1 | `NEUTRO-CXC-ABIERTOS-1` conectado al motor neutral con el puerto de Codex (`60b61685`): promoción/reversión transaccional, identidad `CXCA:<cliente>\|<documento>`, conciliación con la apertura, API y pantalla; cobertura de navegador (preparación, rechazos, aviso, promoción bloqueada) | `74ab5044`, `55159bbb` | 46 pruebas del motor y 7 de CxC abiertos locales; navegador 35/35 local; **CI verde** (run 49907214168 sobre `55159bbb`, 6/6 jobs) |
| P2-A | Recorrido empresarial A en navegador y HTTP real, empresas A (1000.00) y B (2345.67): recepción → obligación → desembolso con segregación → emisión → pago → conciliación → Mayor/balance, con negativas (sin emisión, exceso, doble conciliación, empresa/entidad ajena, sin B1) | `23f76e25` | 3 pruebas locales; **CI verde** con el paso nuevo en `tesoreria-navegador` (run 49907755455 sobre `bf22285c`, 6/6 jobs) |
| P2-B | Recorrido F6→F7 ampliado: tras la certificación simulada, la factura emitida aparece en la cartera abierta con importe 2480.50; la anulada no; vencimiento «No disponible» (no existe en el modelo, no se inventa) | `a1577111` | 25/25 locales |
| P3 | Pantallas de numeraciones y catálogo por grupos 1–5 sobre servicios existentes, con navegador | `9f19b373` | local; CI verde (run 49907214168) |
| P4 | Cobertura de navegador de CxC abiertos. Proveedores, cheques pendientes y CxP abiertos: preparación/validación existentes; **promoción bloqueada** por políticas de Contabilidad | `55159bbb` | local |
| P5 | Inventario comparativo Claude↔Codex y arnés consolidado de esquemas | `bf22285c` | 38/38 archivos en una base; con SQL de Codex 47/49 (2 de orden) |
| P6 | Registro versionado de decisiones (D-01…D-07) y bloque `_A20` de la matriz; ninguna clase sube por respuestas generales | este commit | matriz y relación P0 regeneradas |

## Hallazgos que requieren decisión
1. **Guarda de laboratorio en conflicto** entre líneas (`exigirLab`: perfil `mil_ci_app` vs `mil06_ci`). Bloquea la integración (MIL-ACEL-20-03 §2).
2. `sql/schema.sql` no es instalable de una pasada en MariaDB limpia (FK a tablas `fact_*`).
3. El vencimiento de la cartera de Facturación no existe en el modelo (CxC de Codex lo modela aparte).
4. La coexistencia de la promoción real de CxC abiertos solo puede probarse en el perfil seguro de CI; Codex aún no publica los recorridos posteriores de esos documentos, por lo que **no se declaran operativos**.

## Limitaciones y pendientes
- **CI**: runs 49907214168 (`55159bbb`) y 49907755455 (`bf22285c`) con los seis jobs en verde en MariaDB 11.8.9. Hubo fallos transitorios de «Initialize containers» por `toomanyrequests` de Docker Hub (infraestructura), resueltos reintentando solo los jobs fallidos. La promoción real de CxC abiertos sigue sin ejercerse en CI porque exige el perfil de guarda acordado (hallazgo 1).
- Importación masiva de partidas: existen vista previa, rechazos CSV, historial, conciliación y reversión (pantallas de migración); falta una vista de auditoría del lote y exportación del historial.
- Recorrido A: la recepción y la factura de proveedor se siembran por SQL (sus escritores HTTP exigen un esquema de Compras más amplio); recepción contable, obligación, pagos, emisión, conciliación y Mayor usan escritores reales por HTTP.
- Recorrido B: la certificación es simulada y se siembra el documento fiscal; no hay cobro ni vencimiento de CxC de Codex en este recorrido.
- Políticas de Contabilidad pendientes: ver MIL-ACEL-20-02.
