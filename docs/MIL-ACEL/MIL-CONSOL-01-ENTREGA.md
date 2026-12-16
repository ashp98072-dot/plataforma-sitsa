# MIL-CONSOL-01 — Consolidación técnica integral de NOVALVION (entrega de laboratorio)

Rama: `claude/milenium-consolidacion-lab` · Bases fijas: Claude `0d042517` · Codex `f43aba8d` (merge-base `6f67ca51`). Ambas ramas originales quedan intactas.
**A+B1 sigue NO APROBADO.** Sin merge a main, despliegues, migraciones reales ni datos productivos. Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio**; no PROBADO por el negocio ni APROBADO PARA PRODUCCIÓN.

## 1. SHA y CI
- SHA de código verificado: `0149c1b998bcf8b84b973616094dce591f3b3d66` — MIL integración amplia (49918155543) **success** y MIL-ACEL CxC (49918155548) **success**, ambos en MariaDB 11.8.9 (imagen fijada por digest).
- Incidencias de CI resueltas sin debilitar nada: (a) `FEL-2A` marcó la prueba consolidada que usa el MockFelProvider → excepción EXACTA por archivo de prueba (mismo precedente que MIL-ACEL-15), ningún módulo productivo puede importar FEL; (b) un timeout de 5 s en la prueba fail-closed 3) del puerto de vínculos (DDL en MariaDB 11.8 bajo carga) pasó al reintento del mismo job; **no se tocó la prueba**. Si reaparece conviene fijarle un timeout explícito (hallazgo para Codex).

## 2. Bloques
- **A/B** Guarda `exigirLab` compatible: tres perfiles declarados y excluyentes (Claude `ci-desechable`, Codex `github-actions-linux`, Windows). Mezclas o valores desconocidos se rechazan; 53 pruebas.
- **C** Instalación consolidada (`scripts/ci/integracion/arnes-consolidado.mjs`, manifiesto `ci/integracion/esquema-consolidado.json`) con FK activas, sin desactivarlas: 67 archivos, 244 tablas, 513 FK, 342 CHECK, 69 triggers, 0 FK ausentes, 0 índices duplicados (local 10.11; job `instalacion-consolidada` en 11.8.9 verde). TES-T6 en una sola versión (la de Codex, con `uq_tesing_ambito`). Repetición controlada: 34 archivos idempotentes, 13 no repetibles (rechazan limpiamente).
- **D** 38 archivos de CxC de Codex incorporados textualmente desde `f43aba8d` (escritores CxC intactos, sin escritores paralelos).
- **E** Seis recorridos con escritores reales sobre UN esquema (`recorridos-consolidados.db.test.ts`, en CI 11.8.9): E1 compra→recepción→factura→CxP→pago→conciliación→Mayor; E2 viaje→factura→FEL(mock)→emisión→cobro→conciliación→Mayor; E3 anticipo→aplicación→devolución→conciliación→reversos; E4 migración neutral→promoción→cobro→estado de cuenta→reversión (entidad B); E5 notas NC/ND→efectos en cartera→cobro→reversión; E6 precierre→cierre→estados con huella→reversión→nuevo cierre. Dos empresas/tres entidades. Los datos base (empresas, cuentas, usuarios, permisos B1, requerimiento) son fixtures sintéticos; las recepciones/facturas/cobros ejecutados provienen de los escritores reales, no de SQL.
- **F** Coexistencia financiera (F1): pago a proveedor, cobro, anticipo, devolución, conciliación y reversiones independientes; ningún proceso altera los saldos de otro dominio; partida doble por asiento y un asiento por evento; auxiliar CxP = Mayor 2101; auxiliar de anticipos = Mayor 2205; aislamiento por empresa.
- **G** Auditoría por lote de migración y exportación CSV del historial (`auditoria-lotes.ts`, ruta `/migracion-neutra/auditoria[?formato=csv]`, pestaña «Auditoría de lotes»): solo lectura, aislada por empresa y entidad, detecta incoherencias sin corregirlas, CSV sin inyección de fórmulas (prueba G1).

## 3. Resultados monetarios acreditados
Compra 1000.00 (base 892.86 + IVA 107.14) pagada y conciliada; factura de venta 1120.00 cobrada; notas: saldo 1120→920→1070, tras cobro parcial 500 y reversión 770.00; F1: pago 500.00 y cobro 336.00 revertidos dejan los saldos del Mayor como al inicio.

## 4. Requisitos
Sin reclasificación de clase (126/195 = 64.6 % en clases 1–4, sin cambio). Se agregó evidencia de integración (bloque `_A21`) a B12, D08, B21 y S08. Lo que falta son políticas de Contabilidad (D-01…D-07 siguen siendo respuestas preliminares NO formales) y datos reales, no integración técnica.

## 5. Hallazgos y bloqueos restantes
1. **Efectos de notas sin asiento**: el auxiliar de cartera difiere del Mayor 1201 exactamente en los efectos netos de NC/ND (aseverado en F1). Requiere política contable.
2. `sql/schema.sql` tiene una línea de comentario RRHH sin `--` (defecto previo); el arnés lo neutraliza y lo informa sin modificar el archivo.
3. `migrate-2026-10-contabilidad-infraestructura-a.sql` se excluye del instalador consolidado: su guarda `DETENER` es de producción y sus tablas ya las crea `schema.sql`. La guarda NO se evadió.
4. El DDL de anticipos de cliente solo existía en un script del laboratorio Windows → `sql/mil-fact-anticipos-cliente-lab.sql` (transcripción fiel e idempotente).
5. 13 SQL de laboratorio no son repetibles (rechazan limpiamente).
6. E2: la parte Programación→Reportes Semanales es un fixture de plan de viaje; REP-SEM→factura se acredita en el job F7.
7. Los recorridos consolidados no tienen aún cobertura Playwright propia (la UI está cubierta por los jobs de navegador existentes).
8. La auditoría de lotes (G) tiene prueba de biblioteca/DB; falta prueba de navegador de la nueva pestaña.
