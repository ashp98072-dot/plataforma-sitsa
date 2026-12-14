# MIL-ACEL-02-01 — Estabilización de la base: clasificación de las pruebas fallidas

Medido el 2026-12-14 sobre la suite **completa sin base de datos** (excluye `*.db.test.ts`, `*.local.test.ts` y `*.integration.test.ts`; esas las corren los workflows con MariaDB).

| Rama | SHA | Pruebas | Pasan | Fallan |
|---|---|--:|--:|--:|
| `main` | `8266dac0` | 15 958 | 15 755 | **84** |
| Integración (Codex + Reportes + TES + ACEL) | `eba7674e` (antes de T1) | 16 452 | 16 203 | **130** |

**Resultado:** las 84 fallas de `main` también fallan en la integración (ninguna se corrigió ni empeoró); las **46 restantes aparecen solo con los cambios de Codex**. No hay ninguna falla de `main` que la integración haya arreglado ni una prueba que pase en `main` y falle por Reportes Semanales o por mis documentos.

## 1. Las 84 fallas heredadas de `main` (no son de Codex)

Flota/combustible (≈ 56: `combustible-04a-secuencias` 25, `edicion-vehiculos-multiempresa` 10, `combustible-autorizacion-http` 7, `cb2/*` 9, otras), TMS (≈ 23: `gastos/catalogos/route` 9, `programacion-tc` 7, `regreso-opcional` 6, otras), Compras (2), `next-config-build-workers` (2), navegación y exportación de programación (3). **Fuera del alcance de Milenium**; no se tocan. Quedan listadas en `ci/integracion/fallas-conocidas.tsv` con origen `main` para que nadie las confunda con regresiones.

## 2. Las 46 fallas atribuibles a Codex: causa y clasificación

Reproducidas en la integración (46 de 46). Archivos: `borradores-fase1.test.ts` 31, `facturas.test.ts` 12, `cuentas-por-cobrar-shared.test.ts` 1, `sin-fel-fase1.test.ts` 1, `cxp/facturas-integridad.dom.test.ts` 1.

| Clase | N | Causa verificada en el código | ¿Regresión real? |
|---|--:|---|---|
| **A. Contrato nuevo deliberado no reflejado en el simulacro** | 14 | `crearFactura` ahora abre la transacción con `autorizarFiscalB1Tx` y exige una **entidad fiscal destino** (`datos.entidadId` o la de la cuenta bancaria) incluida en las entidades autorizadas; si no, devuelve 403 (`facturas.ts` ~L1348-1360). Los simulacros no envían entidad ni responden las consultas de autorización. | No es regresión: es un endurecimiento de seguridad. **Falta** una prueba nueva que fije el contrato (403 sin entidad/sin autorización; 200 con ambas) |
| **B. Secuencia de consultas/SQL cambiada** | 15 | Lecturas ahora van por `conConexionFiscalLectura`, con `JOIN … empresa_id`, anticipos aplicados (`sqlAnticipadoFacturaLab`) y KPIs por moneda; los simulacros esperan el SQL y el número de consultas anteriores («Consulta inesperada», `params` indefinido). | No demostrada. El comportamiento nuevo **no tiene aún prueba unitaria**; debe validarse con MariaDB (`cobros.db`, CxC) o con simulacros reescritos |
| **C. Aserción de texto o forma desactualizada** | 15 | Mensaje de anulación reescrito («…cobros, pagos o anticipos aplicados…» en lugar de «nota de crédito»); KPIs pasaron de `valorFacturado/cobrado` a `porMoneda`; saldo ahora resta anticipos; moneda vacía se muestra «SIN MONEDA» (el fixture del listado CxP no trae moneda). | Cambio de contrato de API consumido por la UI. `tsc` compila, así que los consumidores TypeScript ya se adaptaron; falta verificar visualmente |
| **D. Invariante de arquitectura contradicho** | 2 | (1) `sin-fel-fase1`: `facturas.ts` lee `process.env.MIL06_ESTADOS_LAB` (interruptor de laboratorio dentro de código de producción). (2) `cuentas-por-cobrar-shared`: la ruta de CxC importa `@/lib/contabilidad/autorizacion-fiscal-b1`, que la regla M-2a prohibía. | **Sí, son decisiones de diseño con consecuencia**: (1) un modo de laboratorio activable por variable de entorno en el código de facturación real debe eliminarse o aislarse antes de producción; (2) la regla M-2a debe actualizarse de forma explícita si la dependencia es intencional |

Verificación del diagnóstico: aprobando la autorización en los simulacros (sin modificar el repositorio) **no** cambia el resultado de los 43 casos de Facturación, porque, con toda probabilidad, los datos de prueba tampoco traen la entidad destino que ahora se exige (no revisé caso por caso). Es decir, la clase A no se resuelve con un mock genérico: requiere reescribir los fixtures con entidad y consultas de autorización. Eso es trabajo de Codex sobre sus archivos.

## 3. Qué se hizo y qué no

- **No se modificó ninguna prueba** ni código de Facturación para obtener verde (instrucción MIL-ACEL-02 §3). `src/lib/facturacion/**`, `src/app/api/**/facturacion/**` y `cxp/` siguen bajo responsabilidad de Codex.
- **Se agregó CI amplio** (`.github/workflows/mil-integracion-amplio.yml`): corre toda la suite sin BD y compara contra la lista de fallas conocidas. Falla ante cualquier falla **nueva**, informa las **corregidas** para retirarlas de la lista y conserva todos los workflows especializados. Se verificó localmente en positivo (sin fallas nuevas) y en negativo (inyectando una falla ficticia: sale con error).
- No se detuvo el desarrollo: Tesorería T1 avanzó en paralelo con archivos propios.

## 4. Solicitud a Codex (entregable de su lado)

1. Reescribir los simulacros de las clases A y B con entidad fiscal y secuencia actual, **agregando** pruebas del contrato (403/200).
2. Actualizar aserciones de la clase C (mensaje, KPIs por moneda, anticipos) y confirmar que la UI muestra bien los importes por moneda.
3. Decidir y documentar la clase D: eliminar `MIL06_ESTADOS_LAB` de `facturas.ts` (o moverlo a un módulo de laboratorio) y actualizar la regla M-2a.
4. Retirar de `ci/integracion/fallas-conocidas.tsv` cada prueba corregida (el CI las señala).

## 5. Primera corrida real del CI amplio (GitHub, corrida 49300369626, `5a4be099`)

16 475 pruebas · 16 184 pasan · **128 fallan** (82 de origen `main` + 46 de Codex) · 163 omitidas · **sin fallas nuevas** (job en verde). Dos de las 84 fallas heredadas **pasan en el CI** y fallan en el laboratorio local (dependen del entorno); el comparador las reporta como «corregidas» pero **no se retiran** de la lista hasta confirmar que no dependen del entorno. Job `tesoreria-mariadb` (MariaDB 11.8.9): 28/28 en verde.
