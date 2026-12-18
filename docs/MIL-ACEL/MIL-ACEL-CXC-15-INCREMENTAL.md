# MIL-ACEL-CXC-15 — Incrementos de laboratorio

Base `c942637f55df5059592032e5f73446f65f55ab99`: CI 50362790454, siete jobs y 33 pruebas financieras satisfactorias. A+B1 permanece **NO APROBADO**. No aplicar SQL a bases reales ni ejecutar FEL.

## E04: evidencia del rechazo

El candidato `29e6ad1e666626439916164ee2a191480fb889fc` pasó el CI `50363775267`: la prueba del escritor real compara el contenido completo de las tablas seleccionadas de factura, cartera, libro, certificación y auditoría antes y después del rechazo; también exige que las decisiones anteriores permanezcan iguales y que la única decisión nueva sea el bloqueo. La comparación cubre el esquema sintético de la suite, no acredita por sí sola el esquema consolidado. La emisión, advertencia, bloqueo, liberación por cobro y consulta de decisiones ya tienen cobertura parcial acreditada en CXC-14. Continúan pendientes el recorrido completo de emisión en Playwright y la recuperación idempotente del resultado original; el reintento actual devuelve 409. Cualquier modificación del escritor de Facturación requiere coordinación con su propietario.

Archivo: `src/lib/contabilidad/cxc/cobro-integrado.db.test.ts`.

## Contratos y dependencias

Consultado `docs/MIL-ACEL/MIL-CONSOL-06-CONTRATOS-CODEX.md` en `0e5a4a882e2362ecb8a8d239ab028f072a3612e7`. E08 requiere coordinar el orden de bloqueos antes de integrar: el contrato publicado exige documentos CxC antes de empresa y entidad, mientras el control de crédito E04 toma empresa y entidad antes de bloquear la factura. E11, E12 y E08 requieren incorporación selectiva de los contratos propietarios y pruebas conjuntas; su publicación no acredita su integración con cartera CxC. E13 y E07 permanecen pendientes.

## E13: cálculo de distribución

Primer incremento candidato: `distribucion-cuotas.ts` calcula aplicaciones en centavos por vencimiento u orden indicado, valida saldos, fechas e identificadores y rechaza sobreaplicación. La política es explícita; no añade intereses ni penalizaciones. La prueba cubre tres cuotas de Q400 y cobros parciales. Es un cálculo aislado: aún no se conecta al escritor de cobros y no acredita persistencia, reversión, API, pantalla ni exportación. Archivos: `src/lib/contabilidad/cxc/distribucion-cuotas.ts`, `src/lib/contabilidad/cxc/distribucion-cuotas.test.ts`, `.github/workflows/mil-acel-cxc.yml`.

El candidato `9be31aea318882c96118de570b4a3d1111b47e35` pasó CI `50366071621`: `sql/mil-cxc-cuotas-lab.sql`, `cuotas-cobro-lab.ts` y `cobros.ts` preparan creación de plan y distribución dentro de la transacción existente. Exige explícitamente el perfil sintético y `MIL_CXC_CUOTAS_LAB=si`; no hay ruta ni pantalla. La prueba integrada prepara Q1,200, aplica Q550 y revierte. No hay cobertura completa de fuentes alternativas de cartera ni garantías frente al cambio de perfil mientras existen planes; no utilizar fuera del CI desechable ni considerar cerrado E13. Persisten API, pantalla, exportación, concurrencia y Playwright.

El candidato `49ff1d8308e9a62d2d25866ea31d7673b6b82765` pasó CI `50367267074`: rechaza cobro o reversión si existe plan y el perfil se desactiva; rechaza pagos individuales, anulación de factura, aplicación/reversión de anticipos y efectos de notas con plan. La creación consulta historial de pagos, cobros, anticipos y efectos de notas, incluso revertidos. Se agregan FK de ámbito para factura y cobro en instalaciones nuevas; `CREATE TABLE IF NOT EXISTS` no actualiza instalaciones previas, que requieren migración de laboratorio separada y verificada. No se ha acreditado protección de todos los escritores ni integración de compensaciones, y E13 sigue abierto.

El candidato `44d2404f66e5c9664060def7e6b393479140e7f8` pasó CI `50367907265`: API de creación y consulta con permisos y B1, pantalla de planes y exportación Excel. La prueba ejecutó creación y consulta desde navegador y lectura de Excel; no acredita aún el recorrido de cobro y reversión completos por interfaz. Archivos `src/app/api/empresas/[slug]/contabilidad/cxc/cuotas-lab/route.ts`, `src/components/contabilidad/cxc-cuotas-lab.tsx`, `src/components/contabilidad/cxc-client.tsx` y `src/lib/contabilidad/cxc/cobro-integrado.db.test.ts`.

El candidato `eb8dd952570d5c9e0251e080a27dbd6d53602ac6` pasó CI `50373654985`: descarta respuestas tardías al cambiar factura y exige que la revisión del Excel coincida con el plan consultado; el CI verifica rechazo tras un cobro y el cambio de factura con respuesta retenida. El cobro y la reversión de esa prueba se ejecutan mediante HTTP, no por la pantalla de cobros. E13 sigue pendiente de migración de instalaciones anteriores, protección completa de escritores y acreditación de concurrencia, aislamiento, rollback, conciliación y recorrido de cobro y reversión por navegador.

Claude publicó el protocolo actualizado en `e0996f5219889284782a0f206a5d80b2b90385ca`: el historial describe orden CxP → empresa/entidad → CxC y una corrección de lecturas anteriores al bloqueo. Su CI CxC `50373000126` pasó; el de integración amplia figuraba en ejecución al consultar. No se incorporaron contratos sin verificar su compatibilidad conjunta.
