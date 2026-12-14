# MIL-TES-01 — Bancos y Tesorería: propuesta para revisión y autorización

Estado: **PROPUESTA. No implementada.** Rama `claude/milenium-tesoreria` creada desde `codex/milenium-integracion-consolidada` (`f9a4618972ca37ef48b53d9d6df065882712edbd`), sin enlace de empuje a la rama de Codex. Documentos: [01 Inventario y brechas](MIL-TES-01-01-INVENTARIO-Y-BRECHAS.md) · [02 Diseño técnico](MIL-TES-01-02-DISENO-TECNICO.md) · [esquema borrador](borrador-sql/TES-01-propuesta-esquema.sql).

Restricciones respetadas: sin F7, sin tocar la rama de Codex, PriceSmart ni el PR #719, sin merge a main, sin despliegues ni migraciones de producción, sin duplicar CxP ni el núcleo contable, sin SQL contra bases reales, sin consultar SKAS ni Milenium.

## 1. Resumen

Hoy Novalvion tiene el **catálogo bancario** (lectura), el **Mayor** de la cuenta bancaria (lectura), **pagos administrativos de CxP**, **asientos manuales**, un **laboratorio de conciliación** sin persistencia y la infraestructura de PDF. **No existe** nada de cheques, chequeras, correlativos, vouchers, impresión por banco, vínculo instrumento–obligación ni conciliación persistente.

La propuesta añade solo 7 tablas `tes_*` (sin alterar ninguna existente) y un módulo `lib/tesoreria` que **consume** CxP, el núcleo contable y el catálogo bancario mediante contratos explícitos. El eje del diseño: un pago CxP se respalda con **un desembolso** (voucher) que se materializa en **un cheque o una transferencia**; la contabilización y la conciliación se añaden después y solo cuando Contabilidad acredite las reglas.

## 2. Qué cubre cada objetivo solicitado

| Objetivo | Cómo se resuelve | Fase |
| --- | --- | --- |
| Administrar bancos y cuentas | Reutiliza `cont_cuentas_bancarias`; se añade escritura, vigencia y formato asociado | T1 |
| Registrar y controlar chequeras; correlativos; sin duplicados | `tes_chequeras` + `UNIQUE (cuenta, serie, número)` + asignación atómica bajo bloqueo | T1–T2 |
| Preparar y autorizar cheques | Desembolso `BORRADOR→SOLICITADO→AUTORIZADO` con segregación y segunda firma configurable | T2 |
| Emitir e imprimir; reimpresiones controladas | `tes_impresiones` (secuencia, motivo, huella del formato); sin registro no hay archivo | T2 |
| Anular con motivo e historial | Estado `ANULADO` con motivo obligatorio (CHECK) + `tes_eventos`; el número queda consumido | T2 |
| Vouchers y comprobantes de egreso | `tes_desembolsos` + PDF | T3 |
| Vincular con CxP | `cxp_pago_id` (FK compuesta al pago existente); reverso de pago protegido por puerto | T3 |
| Pendientes de entrega y cobro | Estados `EMITIDO` / `ENTREGADO`; vencido solo informativo | T2–T3 |
| Integrar con conciliación | Reutiliza Mayor y el núcleo comparador; persistencia y cierre nuevos | T5 |
| Trazabilidad contable completa | `asiento_id` + contra-asiento; contabilización por `registrarAsientoTx` | T4 |
| Formatos de impresión por banco | `tes_formatos_impresion` versionado, calibrable y aprobado por otra persona | T2 |
| Multiempresa, entidades, cuentas y monedas | Ámbito `(empresa, entidad)` con FK compuestas; moneda de la cuenta (`GTQ`/`USD`) | todas |
| SKAS | Evaluado; no se implementa; requiere muestra y canal | T6 |

## 3. Plan por fases (cada una se detiene para tu autorización)

| Fase | Alcance | Salida verificable | Depende de |
| --- | --- | --- | --- |
| **T0** | Resolver las decisiones de §4 que bloquean T1–T2; revisión de contratos con Codex (diseño §6) | Decisiones D-01, D-03, D-05, D-09 respondidas | Tú, Contabilidad, Codex |
| **T1** Fundamentos | Migración candidata `tes_*` (preflight/postcheck), permisos `tes_*`, política por entidad, alta/edición de cuentas bancarias, chequeras, formatos en borrador, `tes_eventos`; pantallas Cuentas y Chequeras | Pruebas unitarias + MariaDB 11.8.9 en CI; sin aplicar a base real | Aprobación del esquema |
| **T2** Cheques | Preparar/autorizar/emitir/imprimir/reimprimir/entregar/cobrado/anular; numeración atómica; PDF con hoja de calibración **sintética**; segregación | Concurrencia de correlativos, mutaciones, recorrido en navegador | T1, D-03, D-05, D-09 (muestra de cheque) |
| **T3** Vouchers y transferencias | Desembolsos de cheque o transferencia, vínculo con CxP, PDF de voucher, pendientes | Pruebas de vínculo vs reverso concurrente de pago | T2, contrato C1 con Codex, D-01 |
| **T4** Contabilización | Asiento y contra-asiento vía núcleo de Codex; idempotencia | Cuadre a centavo, períodos cerrados, rollback | D-02, D-06, contrato C2 |
| **T5** Conciliación | Persistencia, importación del extracto en el formato **acreditado**, cierre/deshacer | Pruebas con extractos sintéticos y casos reales anonimizados | D-04, formato de extracto |
| **T6** Planillas | Lotes de pago a partir de resultados de SKAS | Pruebas de idempotencia y cuadre | D-08, D-10 |

No se avanza de una fase a otra sin tu autorización. T1 es la primera implementación propuesta.

## 4. Decisiones que realmente requieren tu autorización

Las decisiones técnicas menores (nombres, índices, ubicación de archivos, detalles de FK) las resuelvo yo y las documento. Estas **no** puedo decidirlas:

| ID | Decisión | Recomendación | Bloquea |
| --- | --- | --- | --- |
| **D-01** | ¿El pago a un proveedor nace en **CxP** (se registra el pago y luego Tesorería emite el instrumento) o en **Tesorería** (se arma el cheque y se registra el pago en CxP)? (BAN-Q02 pendiente en Milenium) | **CxP primero** en T3: menor acoplamiento, reutiliza `registrarPago` tal cual; Tesorería-primero exige que Codex exponga el pago con conexión del llamador | T3 |
| **D-02** | Contabilización del egreso: ¿en qué momento (emisión, entrega o cobro) y con qué cuentas (proveedores, banco, cheques emitidos no cobrados)? | Decide Contabilidad; no contabilizar automáticamente hasta acreditarlo | T4 |
| **D-03** | Momento de asignar el número de cheque: al **emitir/imprimir** (propuesto) o al preparar; tratamiento del papel dañado | Al emitir; el papel dañado se anula y consume el número | T2 |
| **D-04** | Reglas documentales: numeración de vouchers (por entidad/año/cuenta), vigencia o caducidad del cheque, cheques posfechados emitidos | Parámetros por entidad, vacíos hasta que los definan | T2–T3 |
| **D-05** | Política de segregación y segunda firma (pares incompatibles, umbral por monto) | Modo `ESTRICTA` por defecto, configurable y **pendiente de ratificación administrativa** como en F6 | T2 |
| **D-06** | Reverso de un egreso ya liquidado/conciliado: ¿se permite y con qué asiento? | Solo con contra-asiento y permiso expreso | T4 |
| **D-07** | Moneda: ¿cuentas y cheques en USD ahora? ¿se aplican a facturas de otra moneda? | Solo misma moneda hasta que Contabilidad defina conversión | T1–T3 |
| **D-08** | SKAS: muestra anonimizada del resultado, canal actual (archivo/API) y quién lo entrega | Opción B (Excel/CSV de resumen de pago) si es lo disponible | T6 |
| **D-09** | Formatos físicos: una muestra por banco y datos bancarios a configurar (alias, moneda, últimos 4) | Calibración con tu muestra; sin formatos inventados | T2 |
| **D-10** | Histórico y apertura: cheques en tránsito, chequeras en uso y sus correlativos actuales; fuente y fecha de corte | Fuente actualizada autorizada; sin importar de la copia histórica | T6/cierre |
| **D-11** | Autorización para aplicar el esquema `tes_*` en una base de laboratorio y, después, en una real | Laboratorio en T1; base real solo con tu autorización expresa | T1 / puesta en marcha |

## 5. Lo que se pide a Codex (sin modificar su rama)

1. **CxP:** versión con conexión del llamador del acceso al pago y un puerto para que `reversarPago` respete desembolsos emitidos (C1).
2. **Núcleo contable:** roles de egreso y contra-asiento; clave de origen idempotente para asientos (C2).
3. **Acceso por entidad (#555):** si se define autorización individual, el mismo puerto para Tesorería (C3).
4. **Orden de bloqueos común:** validar en laboratorio conjunto el orden CxP → Tesorería → contabilidad (diseño §5).

Hasta recibir respuesta, T1 no depende de ninguno: usa solo el catálogo bancario y permisos.

## 6. Verificación realizada en esta entrega

- Lectura de la rama de Codex y de la documentación existente (listada arriba). **Sin** cambios de código de aplicación, **sin** TypeScript que verificar.
- Esquema propuesto ensayado en MariaDB **10.11.14** desechable local con padres sintéticos: creación correcta y 11 casos de restricción (9 rechazos esperados y 2 permisos esperados) — ver diseño §9. Pendiente: 11.8.9 en CI (T1).
- **Sin** pruebas de comportamiento, navegador ni concurrencia: aún no hay servicio. Nada está PROBADO ni APROBADO PARA PRODUCCIÓN.

## 7. Riesgos principales

Doble efecto contable (pago CxP + cheque + asiento como fuentes independientes) → se evita con vínculo 1:1 y un único evento; correlativos duplicados o saltos por concurrencia → `UNIQUE` + bloqueo + pruebas; impresión de cheques con formato no calibrado → aprobación por otra persona y hoja de calibración; reglas de Milenium no acreditadas → parámetros fail-closed; autorización por entidad no resuelta (#555) → se hereda la política vigente sin reforzarla por cuenta propia.
