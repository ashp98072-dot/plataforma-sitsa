# MIL-CONSOL-18 — Cierre de verificaciones funcionales y seguridad

Rama `claude/milenium-consolidacion-lab`. SHA funcional verificado en CI: **bc0b749b** (MIL integración amplia, 13/13 trabajos; MIL-ACEL CxC en verde). Commits posteriores: R12 TMS (`ba2077d2`, solo pruebas/lista de fallas conocidas) y documental; su CI se confirma en la corrida siguiente. **A+B1 continúa NO APROBADO. Nada está APROBADO PARA PRODUCCIÓN.** Sin migraciones reales (ni R04), sin DBF/históricos, sin FEL/INFILE real, sin tocar PriceSmart/RRHH/SKAS.

Decisiones de Walter respetadas: R04 solo en laboratorio; migraciones empresariales postergadas; las 82 fallas heredadas tratadas después de los recorridos financieros.

## P0-A Seguridad A11/R04 — IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (laboratorio)
- B1 exigida por entidad en inventario A11 y bitácora; la pertenencia de la entidad a la empresa no sustituye B1. Consultas multi-entidad: solo entidades expresamente autorizadas; no se implementó excepción de auditoría global (requeriría permiso y contrato explícitos).
- Bitácora PERMITIDO/DENEGADO (insert-only) integrada en Facturación, CxC, CxP, Tesorería y reportes contables; identidad de sesión, filtros/paginación validados (400), diagnóstico de persistencia sin secretos.
- `exigirFiscalEscrituraTx`: una instalación consolidada incompleta ya no omite B1 ni en CI (marcas de instalación). Pruebas negativas unitarias y MariaDB (`acceso-log.db`, `puerto-compartido-b1.db`, `parametros-http.test`).

## P0-B Pendientes funcionales (36 de CONSOL-17)
**Cerrados funcionalmente (evidencia en `MIL-CONSOL-18-INVENTARIO-EVIDENCIA.csv`):** G04, G06, G07, G08, G09, G12, G13, H06, H07, C03, C07, F07, C08, F05, R06, D25, D05, E05, A15. Nuevo bloque G08 (comisión/interés) en el recorrido consolidado; el resto reutiliza pruebas ya acreditadas en CI.
**Reclasificados como no ejecutables sin decisión/alcance:**
- Fuera del alcance activo: B04
- Decisión empresarial indispensable: C05, E09, E12, B19, A08, B12, O04, J02, J03, Q04
- Migración postergada: B16, G02, S02, S05, S08

Detalle y motivo por requisito en `MIL-CONSOL-18-TAREAS-PENDIENTES.csv`. Se conservan: notas de débito de proveedor bloqueadas, restricciones USD, reglas contables SINTÉTICAS.

## P0-C Validación de evidencia
- D05: criterio completo (crédito y contado con cobro y asiento) acreditado en consolidado + f8 → se mantiene cerrado.
- E05: parcial, total, multifactura (cobro-integrado.db, UI) y reversión → se mantiene cerrado con evidencia ampliada.
- **D01 REABIERTO**: f8 solo acredita factura desde reporte; la factura manual con líneas solo la cubre `bitacora.db.test.ts`, que no corre en CI vigente (workflow manual `mil-cont05d-cxc` falla hoy en `cobros.db` y `bitacora.db` por deriva del esquema B1; verificado en la corrida 51237974256). No se modificó ese workflow.

## Verificaciones realmente pendientes (ejecutables)
D01 (recorrido manual en el consolidado o reparar la suite legada), E01 y R05 (volumen/paginación sintéticos), O07 (vigencias fiscales e historial en navegador), R12 (39 fallas heredadas restantes).

## R12 — fallas heredadas
82 → 39 (43 corregidas, sin eliminar pruebas ni reducir aserciones, commits independientes):
- 32 Flota CB2: mocks desactualizados ante detecciones de esquema opcional y contratos vigentes (consulta de históricos, conteo de consultas).
- 11 TMS: pruebas dependientes del reloj (fixtures de septiembre 2026 frente a la regla «no reprogramar a fecha pasada»).
Restantes (39): mocks con cola ordenada de consultas en rutas de Flota/TMS (catálogos de gastos y combustible, edición de vehículos), 4 de contrato de UPDATE en `programacion-tc` (requiere confirmar con TMS si el orden de columnas es intencional), 2 por versión fija de Next (16.4.6 vs 16.4.1), y varias guardas de arquitectura de Compras/Flota/AppShell. Requieren decisión operativa de Flota/TMS/Compras antes de tocar.

## Decisiones empresariales indispensables
Política cambiaria (E12, B19); formato oficial de estado de cuenta (E09); numeraciones (A08); expediente de cierre (B12); gastos no deducibles (O04); compras al contado (C05); fondos/viáticos (J02, J03); costeo de canecas (Q04); definición de «disponible» y reglas contables aprobadas de tránsito/movimientos; decisión sobre excepción de auditoría global.

## Cobertura
La cobertura histórica no cambia (162/195 = 83,1 %): no se aumenta artificialmente. Estado refinado: ver `MIL-CONSOL-18-RUTA-CRITICA.md` (Terminado técnicamente 124, Prueba funcional pendiente 4, Programación pendiente 1, Decisión empresarial 25, Homologación 13, Migración postergada 14, Dependencia externa 8, Fuera de alcance 6).
