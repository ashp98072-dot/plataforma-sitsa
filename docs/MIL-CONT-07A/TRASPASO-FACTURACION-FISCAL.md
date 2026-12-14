# Traspaso de Facturación y autorización fiscal a Claude

Estado: paquete preparado; transferencia de propiedad **pendiente de confirmación explícita de recepción y aceptación por Claude**. A+B1 permanece **NO APROBADO**. No hacer merge a main, despliegues ni migraciones reales.

## Referencias verificadas

- Rama fiscal `codex/mil-fiscal-fact-cierre-01`, código base de este paquete: `c1dcde94a6c7135dd6e99299bd454de7305f50e1` (publicado).
- Integración original: `916ebed25b87a54f2331a956f3e61f4575ba7d2a`; rama original local `codex/milenium-integracion-consolidada`: `71ade2ac5eeaa4138f5401d1937bfac7901eabc3`.
- Referencia remota de Claude observada durante este traspaso: `1be4042fe476b40a64a2368ffbd44c43e3cdfa6c`. No se verificó la incorporación del trabajo fiscal en ella; comparar y reconciliar antes de integrar. No se modificó esa rama.
- Commits fiscales en orden: `8e47d194d`, `8e5685e21`, `bf566b912`, `60d488978`, `be2e9c9a5`, `78e9bdaa2`, `c1dcde94a`. Usar el SHA completo de la rama para seleccionar todo el conjunto; no inferir que los cambios de trabajo no confirmados también estén en él.

## Cambios locales conservados

En el worktree fiscal, `AGENTS.md` contiene un cambio generado por Next y `artifacts/fiscal-fact/` contiene resultados, registros y capturas no versionados. No se publicaron logs, configuración ni datos de entorno. Las capturas revisadas del recorrido anterior ya están versionadas en `evidencia-fact-cierre/`.

En `mil-cont06-integrado` existen 16 archivos rastreados modificados, incluidos `AGENTS.md`, `docs/MIL-CXP-08/FASE-2/evidencia-modelo.json`, el contrato de atribución, Facturación, dos archivos de TMS y su prueba. También hay cinco archivos nuevos de TMS y prueba fiscal, además de una gran carpeta `artifacts/` con copias, logs y dependencias. Nada fue borrado ni revertido.

El archivo `ORIGEN-SIN-CONFIRMAR.patch` conserva, para revisión, el diff de 14 archivos de código/documentación y cinco nuevos; excluye `AGENTS.md`, la evidencia JSON CxP y todos los artefactos. Se hizo una búsqueda automática de patrones comunes de secretos, que no garantiza exhaustividad. Es una fotografía **contra `71ade2ac5...`**, no una propuesta aplicable sin revisión a la rama actual. Parte ya fue incorporada o reemplazada. En particular, la atribución fiscal al crear planes usa una vía transaccional anterior: no aplicarla sin validar el orden común de bloqueos. El cambio de numeración TMS es independiente y no se acredita aquí. Para revisar: `git apply --stat docs/MIL-CONT-07A/ORIGEN-SIN-CONFIRMAR.patch`; aplicar únicamente en un árbol aislado después de comparar y validar, nunca sobre datos productivos.

## Fallas y reproducción

[TRASPASO-70-FALLOS.md](TRASPASO-70-FALLOS.md) enumera las 70 pruebas y su primer error. Resultado local: 29 aprobadas y 70 fallidas. Treinta y tres errores informan `rep_reporte_lineas` ausente, dos la columna `f.entidad_id` ausente y 35 son aserciones/errores encadenados o pendientes de clasificación individual. Estas categorías describen el primer síntoma, no 70 causas raíz demostradas. La suite mezcla migraciones previas a FACT-4 con escritores actuales que exigen entidad y autorización transaccional: separar bases/etapas y conservar las aserciones sobre migraciones, integridad, IVA, concurrencia y aislamiento.

Reproducir solo en una MariaDB propia y desechable: en Windows, configurar `MIL_FISCAL_MARIADB_DIR` al directorio de MariaDB 11.8.9 verificado y `MIL_FISCAL_SUITE_HISTORICA=SI`; ejecutar `node scripts/ci/mil-cont06/fact-fiscal-windows.mjs --run-isolated`. El runner exige puerto local 3407 libre, verifica SHA-256 del binario y `@@datadir`, inicializa una instancia temporal y la detiene. No dirigir `FACT_TEST_DB_PORT` a un servicio existente: la suite histórica ejecuta `DROP DATABASE IF EXISTS fact_test_fase1`. El CI usa un servicio MariaDB efímero; run 49330961549 falló en la suite histórica. La suite permanece en el workflow para mantener visible el fallo.

## Dependencias sintéticas y contratos

La suite fiscal real instala modelo de Reportes `REP-SEM-03-001`, aditivos `REP-SEM-06-001`, `-002`, `-003` y las propuestas `migrate-2026-12-fiscal-fuente-preparada.sql`, `fiscal-version-asignacion`, `fiscal-permisos-b1`, `fiscal-estado-reportes` y `tms-atribucion-fiscal`. CxC usa tablas de `migrate-2026-10-cxc-cobros-multifactura.sql`; la suite histórica conserva las fases FACT-1, FACT-2, FACT-3 y FACT-4. `fixture-fiscal-db.ts` comparte instalación fiscal y DDL CxC de lectura, pero **no instala todavía el modelo real de Reportes en la suite histórica**. El modelo REP requiere las claves compuestas de factura/entidad y sus dependencias de usuarios, clientes y TMS; conservar todas las FK. Esos SQL son propuestas o fixtures para pruebas, no autorización de aplicar migraciones reales.

Contratos: `CONTRATO-LECTURA-REPORTES-FISCAL.md` define `entidadAcreditadaTx` y `atribucionViajesTx`; `CONTRATO-EVENTOS-TRASPASO.md` formaliza la propiedad del motor y `RESPUESTA-CONTRATO-MOTOR-CLAUDE.md` recoge cuestiones de coordinación. El primer contrato contiene texto de estado anterior a las pruebas dirigidas: usar la evidencia y las limitaciones descritas en este documento para el estado actual, sin interpretar las pruebas como aprobación productiva.

## Escritores y validación

`crearFactura`, `actualizarFacturaBorrador`, `emitirFactura` y `anularFactura` usan `conTransaccionFiscal` con revalidación de viajes, entidad, cliente y cabeceras. La edición descubre y bloquea viajes anteriores y nuevos, reintenta como máximo tres veces tras cambios del conjunto y fuerza rollback ante error; la unicidad del viaje y validación de duplicados siguen siendo necesarias. La serialización depende de que todos los demás escritores cooperen con el mismo protocolo. La vista previa requiere conexión fiscal viva; no reserva viajes tras finalizar. Las pruebas específicas en MariaDB 11.8.9 fueron 7/7 de escritores y 6/6 de lectura/autorización; no sustituyen la suite histórica ni acreditan todos los escritores de CxC/CxP. El recorrido Playwright acreditó selección, previsualización, creación, edición y persistencia sintética, no emisión ni operación productiva.

Pendientes: finalizar la suite histórica, validar comportamiento vigente y migraciones por separado, revisar autorización y carreras de todos los escritores relacionados, reconciliar las 35 fallas no clasificadas y acreditar Reportes con sus escritores. No presentar el cierre como aprobado hasta resolverlas.

## Integración segura

El orden del helper es autorización B1 → estado de Reportes → viajes ordenados → vínculos cliente–entidad → cabeceras factura/reporte → relaciones económicas. El callback revalida los conjuntos después de bloquear, sin transacciones anidadas ni efectos externos; errores de esquema/autorización fallan cerrados. `entidadAcreditadaTx` no autoriza por sí sola y `atribucionViajesTx` no sustituye el bloqueo ni valida pertenencia/cliente. Mantener 503 productivo de viajes pendientes, adaptadores de laboratorio cerrados en producción y la separación entre autorización de módulo y fiscal.

Al integrar motor contable, acordar primero el orden conjunto de bloqueos, unificación de roles y reglas; conectar en la misma transacción del escritor, con rollback completo y sin duplicar la contabilización de pagos que corresponde a Tesorería. El motor y su contrato actual pertenecen a Claude; no crear otro. Ningún estado sintético constituye una aprobación contable o fiscal.
