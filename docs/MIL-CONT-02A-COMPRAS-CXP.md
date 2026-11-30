# MIL-CONT-02A — diseño de integración Compras → CxP

Base `main`: `40dad7ec675d984bff4432f2e23f7ac57890c897`, actualizada el 2026-11-30. Diseño para auditoría; no hay cambios funcionales ni SQL ejecutado. La propuesta depende de decisiones expresas de Contabilidad y pruebas de motor. No afirma instalación ni datos en producción.

## Flujo real observado

```mermaid
flowchart LR
  P[Proveedor comercial] --> L[Línea de requerimiento: proveedor, serie, número, total]
  L --> R[Pendiente: creación y edición]
  R -->|decisión firmada| A[Autorizada]
  R -->|decisión y motivo| X[Rechazada]
  L --> D[Adjuntos de línea]
  A -. no hay enlace observado .-> F[Factura CxP REGISTRADA]
  P --> C[Configuración fiscal por empresa y entidad]
  C --> F
  F -->|aplicaciones parciales o totales| G[Pago REGISTRADO]
  G -->|reverso completo| V[Pago REVERSADO]
  F -->|sin pagos vigentes| N[Factura ANULADA]
  F -. sin asiento automático observado .-> M[Mayor contable]
  G -. sin asiento automático observado .-> M
```

**Recepción:** los estados de `requerimiento-schema.ts` solo son Pendiente/Autorizada/Rechazada. `linea-documentos.ts` adjunta documentos; no demuestra recepción física, aceptación de mercancía ni un hito de pago. No se identificó un servicio de recepción dentro de `src/lib/compras` y sus rutas; esto no descarta otro módulo. La autorización no se debe interpretar como recepción, factura válida o desembolso. La línea puede contener factura antes de autorizarse y el número es opcional; no existe un disparador automático observado a CxP.

## Matriz de trazabilidad y prueba del comportamiento

| Paso | Fuente y vínculo | Acción / estado y permiso | Evidencia de código y pruebas |
| --- | --- | --- | --- |
| Proveedor | `compras_proveedores (empresa_id,id)` | Alta/edición comercial; identidad nombre/NIT normalizados | `src/lib/compras/{proveedores,proveedor-identidad,proveedor-api}.ts`; `proveedores.test.ts`, `proveedores-unicidad-sql.test.ts`; `sql/migrate-2026-09-compras-proveedores-unicidad.sql`. |
| Crear/editar | `compras_requerimientos` → `compras_requerimiento_lineas` mediante `(empresa_id,requerimiento_id)`; línea → proveedor con `(empresa_id,proveedor_id)` | POST/PUT `/api/empresas/[slug]/compras/requerimientos[/[id]]`; `compras_requerimientos:crear/editar`; editar solo Pendiente y versión esperada | `requerimiento-api.ts:31`, `requerimientos.ts:79`, `requerimiento-schema.ts`; `requerimiento-api.test.ts`, `requerimientos.test.ts`. |
| Aprobar/rechazar | Cabecera guarda versión, actor y firma; detalle conserva datos | POST `/compras/requerimientos/[id]/estado`; `compras_autorizar:editar`; `FOR UPDATE`, versión y firma; actual endpoint fija `permitirAutoautorizacion: true` | `requerimiento-estado-api.ts:28`, `requerimientos.ts:334,389,509`; `requerimiento-estado-api.test.ts`, `requerimiento-estado.test.ts`. No inferir segregación incompatible con esa excepción. |
| Documentos | `compras_linea_documentos` → línea por `(empresa,requerimiento,linea)`; metadatos/adjuntos | `/compras/requerimientos/[id]/lineas/[lineaId]/documentos`; no equivale a validar fiscalmente | `linea-documentos.ts`, `linea-documentos-api.ts`, pruebas homónimas; contrato exacto de tipos sujeto a migración `compras-documentos-linea-tipo`. |
| Configuración fiscal | `cxp_proveedor_fiscal` referencia **el mismo** `compras_proveedores`; clave empresa/entidad/proveedor, cuentas por entidad | `PUT /contabilidad/cxp/proveedores/[id]/fiscal?entidad=`; `cxp_proveedor_fiscal:editar`; listado filtra datos fiscales por permiso | `cxp/proveedor-fiscal.ts:35,41,78`, `cxp/http.ts:96`; pruebas `mil-cxp07-h01.test.ts`. No duplicar maestro y no deshacer MIL-CXP-07. |
| Factura CxP | `cxp_facturas`, FK fiscal por empresa/entidad/proveedor; sin referencia a línea de compra | `POST /contabilidad/cxp/facturas?entidad=` con `cxp_facturas:editar`; `registrarFactura` valida entidad, proveedor, total, IVA, ISR, unicidad y audita | `cxp/http.ts:54`, `cxp/facturas.ts:59,79,123`; `cxp-m3a.db.test.ts`, `cxp-http.test.ts`. Su `obtenerFactura` ocurre después del commit. |
| Pago/reverso | `cxp_pagos` → `cxp_pago_aplicaciones` → `cxp_facturas`, FK por empresa/entidad | `POST /cxp/pagos` con `cxp_pagos:editar`, hasta 50 aplicaciones, un proveedor; reverso completo con `cxp_reversar_pago:editar` y motivo | `cxp/pagos.ts:47,131,201`, `cxp/http.ts:149,172`; `cxp-m3b1.db.test.ts`, `pagos-invariantes.test.ts`. Condición/método de una línea de Compras no prueba pago. |
| Anulación | `cxp_facturas.estado_admin`; identidad se reserva incluso anulada | `POST /cxp/facturas/[id]/anular`, `cxp_anular:editar`, solo sin pagos vigentes; no hay edición de factura CxP identificada | `cxp/facturas.ts:171,204`, `cxp/http.ts:86`; `cxp-m3b1.db.test.ts`. Compra autorizada no se edita mediante `guardarRequerimiento`. |
| Asiento | `cont_asientos` + detalle → reportes | Registro manual `POST /contabilidad/asientos`; infraestructura de evento requiere `fact_facturas` de venta | `src/app/api/empresas/[slug]/contabilidad/asientos/route.ts:34`, `contabilidad/asientos.ts:82`, `contabilidad/eventos.ts:16`, `factura-emitida.ts:8`, `reportes/reportes.ts`. Búsqueda de llamadas a `registrarEventoContableTx` en código no test: solo declaración; no hay llamada productiva identificada. Evaluador de venta es puro e inerte. No afirmar pólizas de compra o pago automáticas. |

Los paths de CxP están bajo `/api/empresas/[slug]/contabilidad`; empresa proviene de sesión y entidad del guard/ámbito. La autorización por entidad individual no queda demostrada por esos filtros. `cxp/antiguedad.ts` y `estado-cuenta.ts` ya activan lectura repetible MIL-CXP-08; no se modifican.

## Identidad, duplicados y brechas

1. Compras normaliza serie/número por `normalizarFacturaCompra` (`src/lib/compras/factura-compra.ts`): proveedor+empresa+serie+número; sin número no hay clave. Valida en payload y servidor; `uq_compras_factura_proveedor` protege carreras **solo si la migración está instalada**. Compras admite serie/número hasta 100 caracteres cada uno; CxP usa `documentoNormalizado` con límites 40/60 y exige número. CxP reutiliza la misma normalización y su UNIQUE `uq_cxpf_documento` cubre empresa+proveedor+serie_norm+numero_norm entre entidades y estados. Son restricciones separadas, no un vínculo entre tablas.
2. Crear requerimiento admite `clave_idempotencia` opcional, huella y UNIQUE por empresa. `requerimientos.ts` documenta fallback legado sin protección si falta la migración. Un reintento de factura CxP no es idempotente: `registrarFactura` responde duplicado; no interpreta una coincidencia como prueba de origen.
3. Línea contiene `fecha`, `total`, condición, método y descripción; CxP exige `fechaDocumento`, `baseNeto` e `ivaMonto` y calcula ISR/neto según configuración vigente. No consta que `fecha` sea fecha fiscal ni que el total permita inferir base/IVA, moneda, vencimiento o recepción. No copiar condición/método como prueba de pago ni asumir que cada línea equivale a una factura completa sin confirmación.
4. `entidad_requirente_id` referencia una entidad de la empresa, pero no está demostrado que sea el libro fiscal acreedor. Exigir elección y confirmación por el usuario autorizado; sin equivalencia aprobada no convertirla automáticamente.
5. Falta una referencia persistente de origen, huella de solicitud y reconciliación de facturas CxP anteriores. Un match de claves es **candidato**: estado, entidad, total y procedencia pueden diferir; nunca fusionar o vincular automáticamente un existente, especialmente uno anulado. Múltiples operaciones simultáneas y ediciones previas al enlace requieren serialización.
6. Factura y pago CxP registran auditoría transaccional, no un asiento en Mayor. No introducir asiento ni contabilización de compra, IVA, retención o banco hasta aprobar política, fecha, cuentas, reversos y reconciliación. El evento de venta actual exige `fact_facturas`, por lo que no es un adaptador genérico CxP.

## Primera integración propuesta — PR funcional futuro, no autorizado aquí

**Alcance recomendado:** preparación y registro explícito de una factura CxP a partir de una línea elegida por una persona con permisos de lectura de Compras y de registro CxP. No modificar autorización de requerimientos. Desacoplar el reconocimiento contable y el pago. Requiere resolver D1–D5 antes de implementar.

### Contrato de extremo a extremo

1. GET de preparación bajo CxP, por `requerimientoId` y `lineaId`, con tenant y `compras_requerimientos:ver` + `cxp_facturas:ver`; consulta scoped por empresa y comprueba permisos de entidad vigentes. Devuelve solo los campos necesarios, sin metadatos bancarios ni fiscal sensible no permitido. Propone proveedor, serie/número y total como referencia; fecha documento, base e IVA son confirmados desde documento por el usuario. La entidad se selecciona explícitamente; no se infiere de entidad requirente. Validar longitudes y mostrar discrepancias, sin truncar.
2. PREVIEW y POST requieren además `cxp_facturas:editar`. El cliente envía ids de origen, versión esperada, entidad explícita, fecha fiscal, base e IVA, vencimiento opcional y clave estable de operación; nunca empresa ni actor. Servidor relee línea/cabecera, proveedor y configuración; calcula con `previsualizarFactura`/reglas de CxP y exige igualdad exacta del total con el dato de origen **solo si D2 lo aprueba**. Datos incompletos o diferencia ⇒ bloqueo explicativo, sin escritura.
3. POST bloquea origen con `FOR UPDATE`, verifica empresa, versión, estado autorizado solo si D1 lo confirma y que línea/documento aún coinciden con el preview; bloquea configuración fiscal y crea la factura, enlace y auditoría en **una única transacción**. Orden de bloqueos debe quedar fijo entre todos los escritores. Si cambia el origen o configuración después del preview, rechazar y requerir nuevo preview; no confiar en un token no implementado.
4. Refactor futuro de `cxp/facturas.ts`: extraer `registrarFacturaTx(conn, …)` que reutilice validación, locks, cálculo, unicidad e inserción/auditoría; wrapper `registrarFactura` conserva semántica HTTP actual y hace commit una vez. No llamar el wrapper actual dentro de otra transacción: abre su propia conexión y hace commit antes de releer. No duplicar fórmulas fiscales.
5. Trazabilidad propuesta: añadir a `cxp_facturas` columnas de origen opcionales `(origen_requerimiento_id, origen_linea_id)` y huella de integración, con CHECK de nulidad conjunta, FK compuesta `(empresa_id,origen_requerimiento_id,origen_linea_id)` a `compras_requerimiento_lineas` y UNIQUE sobre esa tupla; confirmar primero compatibilidad de índices/tipos, collation y migración existente. No se propone tabla nueva: los registros actuales no guardan vínculo autoritativo, y auditoría textual o matching por número no garantizan trazabilidad ni unicidad de origen. DDL real, migración y controles de compatibilidad requieren PR posterior y auditoría; D5 puede exigir otro modelo. Toda factura manual conserva origen NULL.
6. El reintento busca vínculo por origen tras autorización y bloqueo: misma huella/ámbito ⇒ devolver factura vinculada aunque la respuesta anterior se perdió; distinta ⇒ 409 sin cambiar datos. Una colisión de documento manual o anulada ⇒ 409 con información mínima autorizada, sin asociación automática. El UNIQUE de origen y `uq_cxpf_documento` resuelven carreras; tras conflicto releer en nueva instantánea y comprobar huella/ámbito. Anulación y reverso se mantienen explícitos con APIs CxP; no reactivar ni crear nueva factura por reintento. Un cambio de compra posterior al enlace requiere política D4 y controles en todos los escritores, no una actualización silenciosa.

### Archivos previstos para implementación

| Archivo | Cambio mínimo propuesto |
| --- | --- |
| `src/lib/contabilidad/cxp/facturas.ts` | Extraer núcleo transaccional sin cambiar respuestas ni reglas existentes; wrapper compatible. |
| Nuevo `src/lib/contabilidad/cxp/origen-compra.ts` | Lectura scoped, bloqueo, validación origen/version, huella y resolución de idempotencia; reutilizar normalizador y cálculo. |
| `src/lib/contabilidad/cxp/http.ts` y nuevas rutas bajo `src/app/api/empresas/[slug]/contabilidad/cxp/` | Guardas de ambos módulos y contratos preview/registro; no confiar en ids de empresa/actor del cuerpo. |
| `src/components/contabilidad/cxp-client.tsx` o componente hijo nuevo | Selección y confirmación de origen, datos faltantes y conflictos; conservar permisos y vistas fiscales existentes. |
| `src/lib/compras/requerimientos.ts` | Solo si D4 exige protección del origen enlazado; cubrir edición/borrado de línea y sus otras vías. Evitar cambio del flujo de autorización. |
| `sql/schema.sql`, migración/preflight/postcheck futuros | Columnas, CHECK/FK/UNIQUE y detección de instalaciones parciales, después de decisión; no crear SQL de escritura en esta fase. |

### Decisiones obligatorias

- D1: qué hito de Compras habilita registro CxP y si exige evidencia de recepción; autorización actual no la prueba.
- D2: significado del total y de la fecha de línea, tratamiento de discrepancias y relación línea/factura; no inventar base, IVA, moneda ni vencimiento.
- D3: quién puede elegir entidad fiscal y registrar, incluyendo política de usuarios por entidad y acceso cruzado a Compras/CxP.
- D4: corrección de origen o documento vinculado, anulación, pagos vigentes y vínculo manual de CxP preexistente; no sobrescribir registros históricos.
- D5: confirmar cardinalidad, conservación de procedencia y migración. El diseño de dos columnas supone como máximo una línea por factura CxP y una factura por línea; si negocio requiere N:M, documentar y justificar una tabla de enlace antes de diseñarla.

## Criterios de aceptación y pruebas

- Datos de proveedor, serie y número se reutilizan desde origen; campos fiscales faltantes se confirman, nunca se inventan. Previsualización no escribe. Fecha y entidad distintas al origen quedan visibles y sujetas a D1–D3.
- Usuario sin alguno de los permisos, empresa ajena, entidad inválida o origen inaccesible ⇒ sin información sensible ni escritura. Revocación entre preview y POST vuelve a comprobarse en servidor. Mantener MIL-CXP-07/08.
- Reintento misma huella/origen ⇒ una factura y una auditoría; origen/huella distinto, coincidencia manual, entidad diferente o documento anulado ⇒ conflicto. No asociación automática. Recepción y reconocimiento contable no se simulan como completados.
- Fuentes modificadas concurrentemente o fallo entre inserción/enlace/auditoría ⇒ rollback completo; número largo o ausente, proveedor inactivo, fiscal ausente y esquema incompleto ⇒ bloqueo. Cambio de configuración entre preview y confirmación ⇒ revisión nueva.
- Probar unitarias de normalización, longitudes, huella y diferencias; HTTP con guards reales y sesiones dobladas; DOM para permisos, datos obsoletos y doble clic. Conservar regresiones `requerimiento-idempotencia*.test.ts`, `factura-compra.test.ts`, `cxp-http.test.ts`, `mil-cxp07-h01.test.ts`, `mil-cxp08-instantanea.test.ts`.
- **MariaDB real aislada con datos sintéticos:** migración limpia/repetida/parcial/divergente, FK y UNIQUE, NULL, colaciones/acento/espacios, dos conexiones para misma línea/distintas claves y líneas/mismo documento, respuesta perdida tras commit, rollback de auditoría, edición concurrente, cambio de fiscal, cross-tenant/entidad, anulación frente a pago, pagos parciales y reverso. Usar arnés propio identificado sin producción; no se ejecutó en esta fase. Comprobar política para factura manual preexistente y falla de relectura tras commit.

## Dependencias y diagnóstico

`sql/preflight-2026-09-compras-base.sql`, migraciones de Compras base, proveedor único, factura única, documentos e idempotencia; `sql/preflight-2026-10-compras-idempotencia-requerimientos.sql`; `sql/preflight-2026-11-cxp-m3a-base.sql` y M-3B1, con sus postchecks; `sql/preflight-2026-10-contabilidad-infraestructura-a.sql`. La existencia de archivos no demuestra instalación. Preflights existentes pueden usar variables o lógica de control: revisar cada uno antes de autorizar cualquier ejecución.

Se entrega `sql/diagnostico-mil-cont02a-dependencias.sql`, exclusivamente consultas de metadatos: versión/esquema, tablas, columnas, índices, FK y triggers. No consulta registros de negocio ni muta datos; no se ejecutó. Exige comparar manualmente objetos y definiciones completas con los SQL versionados (en particular `uq_compras_factura_proveedor`, `uq_compras_req_empresa_clave`, `uq_cxpf_documento`, `uq_cxpf_ambito`, `uq_cxpp_clave`, `uq_cxpa_pago_factura` y FK de ámbito). Un nombre presente no certifica definición ni datos; privilegios incompletos pueden ocultar objetos. No habilita migración ni diagnostica duplicados entre módulos.

## Verificación y límites de esta fase

Se revisaron rutas, servicios, guardas, DDL y pruebas indicadas. Las pruebas DB nombradas son archivos y evidencia histórica, no una ejecución de motor en esta fase. La búsqueda de llamadas se limita al árbol actual y no descarta triggers o escritores externos; los metadatos del entorno real no fueron consultados. Ningún cambio a #581, PriceSmart, Canecas, funcionalidades o bases productivas.

Verificación actual sin BD: Vitest sobre `factura-compra`, `requerimiento-idempotencia`, `requerimiento-estado-api`, `cxp-http` y `pagos-invariantes`: **5 archivos, 87 pruebas aprobadas**. El mensaje `[cxp] { code: 'desconocido' }` corresponde al caso que prueba el error inesperado. El diagnóstico SQL se revisó estáticamente: solo contiene seis sentencias `SELECT`; no se probó sintácticamente contra un motor ni se ejecutó. `git diff --check`: sin errores.
