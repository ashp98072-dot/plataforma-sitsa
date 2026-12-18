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

El candidato `72103666a326635df729307cade8a581e0ce4acf` pasó CI `50381217160`. El recorrido de navegador crea el plan Q1,200, registra Q550, consulta Q650, exporta y anula el cobro. MariaDB acredita creación y cobros concurrentes, rechazo de una sobreaplicación en carrera, reversión concurrente, rollback provocado y conciliación del ingreso y sus asientos de Q550 y su reverso. `migrar-cuotas-ci.ts` comprueba huérfanos y restaura las dos claves faltantes en un esquema sintético anterior, dos ejecuciones; está restringido estrictamente al CI desechable. No acredita instalación sobre el esquema consolidado, todas las restricciones o todos los escritores; no utilizar para migración real. Sigue pendiente acreditar aislamiento y protección exhaustiva de escritores y el contrato de migración completo. E13 no está cerrado.

El candidato `885401596fb52aeca33329b3abb7b2fbefb42543` pasó CI `50382719346`: comprueba aislamiento de empresa y entidad en consulta, exportación y creación, denegación B1, códigos de rechazo de la carrera y ausencia de cambios en eventos, asientos y detalle ante rollback. La actualización de CI valida índices únicos, CHECK y claves existentes además de las dos restauradas. La compatibilidad con el instalador consolidado y la protección exhaustiva de futuros escritores siguen sin acreditarse; E13 no debe considerarse cerrado por este corte.

## E11: contrato propietario

Se incorpora selectivamente `src/lib/tesoreria/cheques-recibidos.ts` y `src/lib/tesoreria/sql/tes-e11-cheques-recibidos-laboratorio.sql` desde `0e5a4a882e2362ecb8a8d239ab028f072a3612e7`, CI integrado `50344013470`. Esos dos archivos no difieren del corte `c50851f1d08b984a31d4fd56a312fbd00b39ef8c`. Todavía no existe consumidor CxC ni prueba conjunta en esta rama; E11 no está acreditado. El CI integrado de Claude `50380659900` del corte posterior falló, por lo que no se considera acreditación conjunta.

Claude publicó el protocolo actualizado en `e0996f5219889284782a0f206a5d80b2b90385ca`: el historial describe orden CxP → empresa/entidad → CxC y una corrección de lecturas anteriores al bloqueo. Su CI CxC `50373000126` pasó; el de integración amplia figuraba en ejecución al consultar. No se incorporaron contratos sin verificar su compatibilidad conjunta.

## Continuación local: E11 aún sin acreditar

El worktree contenía cambios sin confirmar para conectar el cheque al cobro y su reversión. Sobre ellos se endureció el rechazo de evidencia vacía o formada solo por espacios y de acreditación sin solicitante o por el mismo solicitante; se añadieron casos a la prueba integrada existente. `npx.cmd tsc --noEmit --pretty false` terminó correctamente y `git diff --check` no informó errores. La prueba de MariaDB añadida no se ejecutó: el arnés exige GitHub Actions Linux y un servidor desechable identificado; los servidores locales no se utilizaron. Tampoco se ejecutó el recorrido Playwright de E11. Estos cambios locales no acreditan concurrencia, rollback ni ausencia de duplicados y no están publicados.

Se consultó en GitHub el archivo vigente `MIL-CONSOL-06-CONTRATOS-CODEX.md` de `claude/milenium-consolidacion-lab` (blob `ef985c92912904102ff8d765b75a426cc93f3332`): confirma el orden de CONSOL-07, CxP → empresa/entidad → B1 → CxC, con callback `bloquearCxc` para E08; E12 debe consumir el motor propietario. La consulta no equivale a integrar ni acreditar esos contratos. A+B1 permanece **NO APROBADO**.

## E12: incorporación del contrato propietario

Se incorporan sin cambios `src/lib/contabilidad/diferencia-cambiaria.ts` y `sql/mil-cont-diferencia-cambiaria-lab.sql` de `a7240937c0007b2aed80fffb1a1158beb3414c1e`, y la extracción idéntica de `calcularDiferenciaCambioTx` en `monedas.ts`. TypeScript y ESLint pasaron localmente. Todavía no hay consumidor desde cartera ni prueba conjunta en esta rama: E12 no está acreditado. El SQL es exclusivamente de laboratorio y no se ejecutó en bases reales.

La liquidación de una factura en moneda extranjera requiere además conciliar el importe funcional del cobro: `tesoreria/contabilizacion.ts` pasa la moneda y el importe del ingreso directamente al motor, y `motor.ts` rechaza monedas distintas de GTQ. Llamar solo a `liquidarDiferenciaCambiariaTx` no resolvería ese rechazo ni acreditaría el valor del principal en Mayor. Hay que coordinar el contrato de valoración con los propietarios de Tesorería y del motor, conservando el rechazo seguro y sin crear otro escritor.

## E11: candidatos publicados y evidencia

`021b803f1034370ac7349ae8f26359ec062f4a25` publicó el primer consumidor del contrato de Tesorería. El CI `50388461635` falló antes de iniciar sus 37 pruebas financieras porque el SQL propietario tenía marca UTF-8 al inicio. `56ee91b8019aebf8cbcb68e3a5728f1054a81cb6` corrige la carga del arnés sin alterar el contrato, y amplía pruebas: CI `50388922051` pasó sus siete jobs, incluida la aplicación y reversión de cheque por navegador, idempotencia, carrera por un cheque, evidencia y autorización independiente, vínculo con cuotas y comprobación del Mayor. Esta evidencia corresponde al esquema sintético de la suite; no demuestra instalación consolidada ni cobertura exhaustiva de aislamiento o de todos los estados. `babb4271bedfdd5e08694d4f2ecbf0dd081025f0` añade rechazo por moneda y rollback forzado después del ingreso y contabilización; CI `50389337890` pasó sus siete jobs. E11 sigue abierto hasta cerrar la cobertura restante y acreditar el esquema consolidado.

## E08: contrato propietario y dependencia de saldo CxP

Se incorporan `compensaciones.ts`, `anticipos-saldo-lab.ts`, `operaciones/vinculos-compra.ts` y `mil-cxp-compensacion-lab.sql` del corte `6f47f04bf1529ca33422971432998ddf334f1e6d`. El ajuste de saldo CxP es necesario para que sus escritores descuenten notas y compensaciones vigentes. TypeScript y ESLint pasaron; las pruebas locales `saldo-lectura.test.ts` y `pagos-invariantes.test.ts` pasaron (12 casos), tras adaptar el mock de tablas de laboratorio ausentes. No existe todavía consumidor CxC, API, pantalla ni acreditación conjunta: E08 permanece abierto. No se ejecutó SQL en bases reales.
