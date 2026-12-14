# MIL-ACEL-01-03 — Auditoría independiente de la rama de Codex

Rama: `codex/milenium-integracion-consolidada` @ `f9a4618972ca37ef48b53d9d6df065882712edbd` (2026-12-12). Respecto a `main` (`8266dac0`): 147 commits, 352 archivos, +11 893/−800 líneas (src +6 791, scripts +3 150, docs +1 290, sql +238; ~3 261 líneas son pruebas). No se modificó nada de la rama.

## 1. Qué construyó

| Bloque | Estado | Evidencia |
|---|---|---|
| Núcleo transaccional, CxP piloto (facturas, pagos, ISR, antigüedad, estado de cuenta, integridad) | Sólido; clase 1 | Workflow MIL-CONT-05A en verde (MariaDB 11.8.9, sintético) |
| Contabilidad general: reportes Diario/Mayor/balance, calendario, períodos, regularización, expedientes | Sólido en lectura y simulación; cierre real no acreditado | MIL-CONT-05B y MIL-CONT-04 en verde |
| Bancos: catálogo y Mayor por cuenta; conciliación sintética | Solo lectura y laboratorio | MIL-CONT-05C en verde |
| CxC: cobros multifactura, antigüedad, monedas | Funcional; falta autorización fiscal completa | MIL-CONT-05D en verde |
| Fiscal B1 + helper `conTransaccionFiscal` | **En curso**, 14 commits WIP del 11–12 dic. | MIL-fiscal-fuente en verde; docs de Codex declaran que no habilita producción |
| Endurecimiento TMS/Programación, atribución fiscal de viajes | En curso; cierra rutas con 503 | `atribucion-fiscal-viaje.ts` |

## 2. Qué verifiqué yo

- `npx tsc --noEmit` en la rama: **sin errores**.
- Pruebas unitarias sin base de datos (contabilidad, facturación, compras, FEL): **146 archivos pasan, 7 fallan; 48 pruebas fallan de 2 455** (2 305 pasan, 102 omitidas).
- Las mismas 7 pruebas sobre `main`: **solo fallan 2** (Compras: "no modifica RRHH, credenciales ni esquema SQL" y otra de ajuste transversal, ya rotas antes).
- Por lo tanto **46 fallas son regresiones de la rama de Codex**: `borradores-fase1.test.ts` (31), `facturas.test.ts` (12), `sin-fel-fase1.test.ts`, `cuentas-por-cobrar-shared.test.ts` y `cxp/facturas-integridad.dom.test.ts` (1 cada uno); las 2 restantes son las de Compras que ya fallan en `main`. Patrón: secuencias de consultas simuladas desactualizadas ("Consulta inesperada"), `conConexionFiscalLectura` ausente en simulacros, y un caso donde se espera 409 y se recibe 403.
- Las pruebas contra base de datos las ejecuta el CI de Codex (seis workflows verdes); **no las reejecuté todas** en el laboratorio 10.11 local. No revisé línea por línea las 62 rutas de API tocadas; revisé la estructura, el helper y los documentos de contrato.

**Qué significa:** no hay evidencia de que la lógica esté mal; lo que está roto son simulacros que no se actualizaron tras cambiar el protocolo de bloqueo. Pero hoy nadie sabe si la lógica real de facturación funciona, porque su única red (esas pruebas) está en rojo y ningún workflow la ejecuta.

## 3. Por qué hay tantas entregas parciales (diagnóstico)

1. **El CI solo corre subconjuntos elegidos a mano.** Cada workflow lista archivos de prueba concretos; la suite de Facturación no está en ninguno. El "verde" certifica lo que Codex eligió mirar.
2. **Se cambió un protocolo transversal (autorización fiscal + orden de bloqueos) mientras se seguía agregando funciones.** Cada ruta tocada exige reescribir simulacros y casos; 62 rutas de API cambiaron en diez días.
3. **Checkpoints WIP en lugar de entregas cerradas.** Los 14 commits "WIP" son todos del 11–12 de diciembre y cubren una sola capacidad (B1). Cada uno deja la rama con piezas sin consumir (el helper existe, los escritores no lo usan).
4. **La definición de "terminado" no incluye "suite completa en verde + escritores integrados".** Los documentos de Codex lo reconocen (A+B1 no aprobado).
5. **Decisiones de negocio abiertas empujan a cerrar con 503.** Compras→CxP y viajes→factura se cierran por seguridad, correctamente, pero dejan el recorrido incompleto.
6. **Un solo agente en el camino crítico** de contabilidad, facturación, fiscal y TMS a la vez.

## 4. Solución concreta

1. **Un solo gate de CI amplio** en la rama de integración: `vitest` de todo `src/lib/{contabilidad,facturacion,compras,fel,tms}` sin base de datos, más los tests con base ya existentes. Ningún merge a la rama con rojo. Costo: ≈1 día. (Fila R12.)
2. **Arreglar primero los 46 simulacros** (ya identificados y atribuidos) antes de seguir con B1. Costo: 2–4 días (fila D01).
3. **Congelar el alcance de B1**: lista cerrada de escritores (facturas, cobros, viajes, reportes) y orden fijo de bloqueos; una entrega única "B1 completo" con definición de terminado: escritores integrados, suite completa y pruebas con 11.8.9 en verde, y el contrato TX-01 sin cambios.
4. **Entregar verticales completas**, no capas: "viaje→factura borrador→emisión simulada→cobro→asiento" como un solo incremento.
5. **No dos agentes en el mismo archivo** ([06](MIL-ACEL-01-06-DISTRIBUCION-CLAUDE-CODEX.md)).
6. **Resolver ya las decisiones que cierran rutas** (#555 y autorización por entidad, filas R03/O09).

## 5. Qué conservar, qué revisar, qué no repetir

- **Reutilizar sin reescribir:** núcleo CxP, reportes contables, calendario/períodos, ámbito por entidad, regularización (simulación), conciliación sintética, cuentas por rol, modelo FEL y estados, helper `conTransaccionFiscal` (con su contrato).
- **Revisar con atención:** el 503 de `viajes-pendientes` y `origen-compra` (correcto pero bloquea ingresos); la ausencia de asientos automáticos en CxP/CxC/facturación; `cont_cxp` legado frente a `cxp_*`; el uso de USD en CxC frente a un negocio solo en GTQ.
- **No requiere más auditorías:** CxP M3A/M3B1, reportes de laboratorio MIL-CONT-05B y Reportes Semanales F1–F6 (cerrados por tu aceptación).
- **No descartar nada:** no hay justificación para reescribir; los problemas son de cierre e integración, no de diseño.

## 6. Limitaciones de esta auditoría

No ejecuté los workflows con base de datos en local (solo consulté su resultado en GitHub); no hay validación con datos reales; el laboratorio local es MariaDB 10.11 (el CI es 11.8.9). Estas mismas limitaciones se aplican a mi propio trabajo.
