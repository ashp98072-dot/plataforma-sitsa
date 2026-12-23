# MIL-CONSOL-16 — Ejecución de la ruta crítica y cierre técnico

Rama `claude/milenium-consolidacion-lab`. Base: funcional `4c150542`, documental `a326d6a1`. SHA funcional de esta entrega: `b454aa75`. Estado: **ENTREGA PARCIAL** — nada está «APROBADO PARA PRODUCCIÓN»; **A+B1 sigue NO APROBADO**. La cobertura de la matriz histórica no cambia (162/195 = 83.1 %); no se reclasificó nada para subirla.

## 1. Qué se hizo

| Bloque | Resultado | Nivel |
|---|---|---|
| P0-D R02/R07 | B1 transaccional en **todas** las escrituras de Tesorería (`conTxTes`, ~79 escritores) y en los escritores CxP legados (`registrarFactura`, `anularFactura`, `registrarPago`, `reversarPago`) mediante `exigirFiscalEscrituraTx`; error 403 `SIN_AUTORIZACION_FISCAL`. Nueva prueba MariaDB (usuarios sin B1, solo consulta, otra entidad, revocados, otra empresa → sin efectos; 92 con aprobación basta; duplicado idempotente) | VERIFICADO TÉCNICAMENTE (MariaDB local + CI) |
| P0-D D16/D18 | Auditoría de escritores de `fact_facturas/fact_cobros/rep_linea_facturas/tms_viajes`: los 3 archivos escritores usan B1/transacción fiscal. Guarda estática `auditoria-escritores-fiscales.test.ts` impide escritores nuevos sin protocolo | VERIFICADO TÉCNICAMENTE |
| P0-B K01/K02/M01 | Pantallas nuevas (conciliar contra el Mayor, trazabilidad de la ejecución) y sección Playwright: registro de activo, vínculo a la factura CxP de adquisición (idempotente, sin asientos/facturas/desembolsos), reporte por categoría y ubicación, CSV, conciliación con el Mayor, rechazo 403 sin B1, aislamiento entidad/empresa; presupuesto vigente vs ejecución, trazabilidad con suma exacta, variaciones por período/cuenta/centro, CSV, comparativo por entidad | PROBADO en navegador (CI, SHA `aacc017d`, grupo contab 67 pruebas) |
| P0-C | Nueva ruta crítica con registro explícito de evidencia y 8 estados (`herramientas/ruta_critica_16.py`) y lista de 127 tareas concretas | IMPLEMENTADO |
| PJ-05/PJ-08 | `MIL-CONSOL-16-DECISIONES-NEGOCIO.md`: 15 decisiones con ejemplos numéricos y consecuencias, dependencias externas | Documento |
| CI | Corrección de fixtures por B1 (usuario 92 con aprobación; perfil restringido explícito `MIL_PERFIL_RESTRINGIDO_SIN_B1` en 11 pruebas/arneses de esquema mínimo) | — |

## 2. P0-A (PJ-06): bloqueo técnico verificado — NO se implementó el arnés único

Se diseñó y probó localmente el instalador integrado (`scripts/ci/rep-sem/lib/integrado.mjs`, `instalar-integrado.mjs`: aplica solo las migraciones oficiales/laboratorio faltantes sobre `rep_sem_arnes_<hex>`, con identidad + marcador + token; 17 oficiales + 82 laboratorio, 0 fallas). **Está preparado pero NO cableado a CI** porque el recorrido de cobro es imposible en esa base sin modificar una guarda:

* `laboratorioVerificado` (Reportes Semanales) exige `DB_NAME` = `rep_sem_arnes_<12 hex>` + marcador `rep_arnes_identidad` (`src/lib/reportes-semanales/autorizacion.ts`).
* `exigirLab` (perfil Claude, usado por `registrarCobro` con cuenta bancaria `cobros.ts:183`, emisión `facturas.ts:330`, conciliaciones, etc.) exige `DB_NAME=mil_ci_sintetico`, `DB_USER=mil_ci_app`, puerto 3407, marcas `cont_lab_desechable`/`cont_motor_laboratorio` (`reportes/estados-lab.ts`).

Una misma base no puede tener ambos nombres. Unificarlos exige **cambiar una guarda**, lo que está prohibido. Cobertura real del recorrido de 14 pasos por tramos:

| Pasos | Dónde queda acreditado |
|---|---|
| 1–3 viaje, reporte semanal, revisión/aprobación independiente | Playwright REP-SEM F3–F6 (CI) + MariaDB P2 |
| 4–5 factura idempotente, certificación simulada, 12 anulación fiscal simulada, 13 refacturación, 14 vínculos históricos | Playwright REP-SEM F7 (`facturacion-f7-navegador`, CI verde) + MariaDB 15B |
| 6–11 vencimiento, cobro, conciliación, Mayor, desconciliación, reversión del cobro, reversión contable | MariaDB 11.8.9 con escritores REALES de punta a punta (P2 y 8b de 15B) + Playwright del perfil consolidado (cobro/conciliación/Mayor/anulación sobre facturas emitidas) |
| Recorrido ÚNICO en un solo navegador y una sola base | **No acreditado**: requiere decisión del dueño de la guarda (opciones: perfil combinado en `exigirLab` / mover el modelo REP al nombre de perfil consolidado) |

## 3. Estado real de las tareas (195 requisitos aplicables)

| Estado | Requisitos |
|---|---|
| Terminado técnicamente en laboratorio | 68 |
| Programación pendiente | 3 (A11 inventario de parámetros, R04 bitácora de accesos, R12 pruebas heredadas) |
| Prueba funcional pendiente | 74 (la mayoría clase 3: backend y MariaDB acreditados, falta Playwright por grupo; más recorridos integrados PJ-06) |
| Homologación pendiente | 13 |
| Decisión empresarial indispensable | 15 |
| Dependencia externa | 8 |
| Migración postergada | 9 |
| Fuera del alcance activo | 5 |

«Terminado técnicamente en laboratorio» ≠ aprobado ni probado con usuarios reales. Las 74 «Prueba funcional pendiente» incluyen filas clase 3 cuya evidencia de navegador no está registrada en los scripts (puede existir parcialmente); el registro es explícito y conservador.

## 4. Bloqueos de negocio y externos
Ver `MIL-CONSOL-16-DECISIONES-NEGOCIO.md` (15 decisiones: caja chica, arqueos, anticipos, IVA/redondeo, retención de IVA, segregación de funciones, autorización B1 por entidad, sucursales, gastos TMS, tramos de antigüedad, facturación consolidada, moneda extranjera, depreciación, formatos de cheque, cierre anual) y dependencias externas (INFILE, SAT, PR #708 de Codex, Hostinger, formatos bancarios).

## 5. Verificaciones
* `npx tsc --noEmit --incremental false`: exit 0 (tras P0-D y UI de P0-B).
* ESLint: sin errores nuevos en archivos modificados (los 240 avisos y un `prefer-const` son preexistentes en otros archivos de prueba).
* Vitest/MariaDB local: Tesorería 15 archivos/170 pruebas; CxP 41 archivos; contabilidad 100 archivos; consolidada 71 + 1 omitida; guarda estática 2.
* CI SHA funcional `b454aa75`: «MIL integración amplia» 12/12 trabajos verdes (incluye K01/K02/M01 en el grupo contab, F7, tesorería, CxP, consol11) y «MIL-ACEL CxC» verde. Fallos intermedios corregidos: `cxp-mariadb` y `tesoreria-navegador` por fixtures sin B1 (`7a8b9fe8`, `b454aa75`).
* No ejecutado: Playwright local (solo en Actions); pruebas con puerto fijo 3399/3407 en MariaDB 11.8.9 solo en CI.

## 6. Restricciones respetadas
Sin merge a main, despliegues, migraciones de datos empresariales, extracción DBF, FEL/INFILE reales, cambios a PriceSmart, RRHH/SKAS; guardas, permisos y aserciones sin debilitar; el perfil restringido `MIL_PERFIL_RESTRINGIDO_SIN_B1` solo permite omitir B1 cuando las tablas B1 no existen en esquemas mínimos de prueba y por declaración explícita (en producción las tablas existen y falla cerrado).
