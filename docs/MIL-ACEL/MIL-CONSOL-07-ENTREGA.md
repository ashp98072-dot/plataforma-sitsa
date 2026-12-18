# MIL-CONSOL-07 — Entrega

Fecha 2026-12-18 · Rama `claude/milenium-consolidacion-lab` · Base `0e5a4a88` · CI «MIL integración amplia» **50384791464** (a7240937, 8/8 jobs verdes tras reintentar dos fallas de infraestructura del navegador de desarrollo) y «MIL-ACEL CxC» 50384791496 verde. `next build --webpack` completo y `tsc --noEmit` sin errores en el estado local; ESLint sin hallazgos en los archivos tocados.

**Avance histórico (clases 1–4): 139/195 = 71,3 %** (antes 137/195 = 70,3 %). **No se alcanzó la meta indicativa de 75 %**: solo I04 y H13 cumplieron el criterio de evidencia (API + pantalla + prueba MariaDB + navegador). A+B1 sigue **NO APROBADO**. Sin fusión a main, despliegue, migración real ni FEL real.

| Bloque | Resultado | Estado |
|---|---|---|
| A. CXC-14 | Incorporado de forma selectiva (límites y decisión de crédito, SQL en el manifiesto; mis contratos, COLLATE, guardas y B1 intactos). Prueba consolidada de E04 con emisión real | IMPLEMENTADO + VERIFICADO TÉCNICAMENTE; E04 **no reclasificada** (pantalla y navegador pendientes de Codex) |
| B. Orden de bloqueos | Protocolo canónico y E08 con callback `bloquearCxc`; prueba cruzada en MariaDB; regla de snapshot isolation 11.x | VERIFICADO TÉCNICAMENTE (CI 11.8.9) — ver `MIL-CONSOL-07-TRANSFERENCIA-CODEX.md` |
| C. I04 vouchers | Series configurables, generación, autorización independiente, anulación, reimpresión, historial, auditoría, CSV, API y pantalla | clase 3; numeración oficial pendiente (D-04) |
| D. H13 emitidos | Política configurable, autorización, entrega condicionada, cobro anticipado, rechazo, cancelación, reposición, API y pantalla | clase 3; política definitiva pendiente; sin «DESDE_FECHA» |
| E. P0 | No se inició otra funcionalidad P0 (A14, N09, O03, G02): ninguna se construyó ni se reclasificó | NO HECHO |
| F. Migración | `MIL-CONSOL-07-MIGRACION-PREPARACION.md`: instalación limpia (81 archivos, 266 tablas, 542 FK, 0 FK ausentes, 0 índices duplicados), 46 idempotentes / 14 no repetibles, secuencia, preflight/postcheck, recuperación | PREPARADO; **no** se probó una actualización sobre datos reales |
| G. Entrega | Matriz e indicadores regenerados; este documento y la transferencia a Codex | — |

## Hallazgos
1. Mi primer protocolo (empresa/entidad primero para todos) era incorrecto: rompía la familia CxP. Se revirtió; el orden canónico no cambia ningún escritor existente.
2. MariaDB 11.8 (snapshot isolation) produce errno 1020 si hay lecturas simples antes del bloqueo serializador; corregido en E08; regla para escritores nuevos.
3. Con el control de crédito habilitado la emisión sin política aprobada se rechaza (falla cerrado).
4. Un cheque posfechado se contabiliza con la fecha del cheque (período abierto necesario).

## No acreditado
Homologación con Milenium, aprobación empresarial, política contable definitiva (D-01…D-07 siguen preliminares), pantalla y navegador de E04, actualización de una base real, ninguna ejecución contra producción.
