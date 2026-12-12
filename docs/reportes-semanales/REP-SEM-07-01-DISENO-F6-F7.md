# REP-SEM-07-01 — Diseño de F6 (revisión, autorización y aprobación) y F7 (integración con Facturación)

Estado: **SOLO DISEÑO. No hay código, SQL ejecutado ni permisos nuevos de F6/F7.** La aprobación definitiva y la generación de facturas **no están implementadas** y requieren autorización expresa. Base: F5 (`REP-SEM-07-00`). Sin merge, sin despliegues, sin migraciones de producción; no modifica PriceSmart ni las ramas de Codex.

## 0. Lo que ya existe y se reutiliza (no se rediseña)
- `rep_reportes`: `estado ENUM('BORRADOR','EN_REVISION','APROBADO','ANULADO')`, `version_fila` (versión optimista), `aprobado_total`, `aprobado_huella`, `aprobado_por`, `aprobado_en` con `CHECK` (un APROBADO exige huella, usuario y total), `anulado_*`, `reemplaza_reporte_id` (reemplazo del mismo cliente), `rep_plantillas.segregacion_funciones` (D-SEG-2, desactivada hasta decisión de Administración) e `iva_tratamiento`.
- Importes registrados por línea (`monto_calculado`, `monto_final`, `ajustada`) con historial de ajustes y cálculo (F4c) y detección de información desfasada.
- Exportación con traza (`rep_exportaciones`) y marca «PRELIMINAR» mientras el reporte no esté APROBADO (F5): el Excel de un reporte aprobado y limpio sale sin banner.
- Patrón de servicios (transacción READ COMMITTED + reintento, idempotencia por clave + huella, esquema incompleto ⇒ 503, autorización por **intersección** de entidades).

## 1. F6 — Revisión, autorización y aprobación

### 1.1 Máquina de estados
```
BORRADOR ──enviar a revisión──▶ EN_REVISION ──aprobar──▶ APROBADO
    ▲                              │                         │
    └────────── devolver ──────────┘                         └─▶ (anular con motivo) ─▶ ANULADO ─▶ reemplazo (nuevo BORRADOR con reemplaza_reporte_id)
BORRADOR / EN_REVISION ──anular──▶ ANULADO
```
- **Enviar a revisión** (`gestionar_borradores`): exige **cero** bloqueos, ningún viaje sin cerrar, **todas** las líneas vigentes con importe y moneda determinada, ninguna línea desfasada (si la hay, se recalcula o se ajusta antes), y al menos una línea. Fija una **huella de contenido** (ver 1.3) y congela el borrador: no se incorporan/retiran viajes, no se calcula ni se ajusta (el servidor devuelve `ESTADO_NO_EDITABLE`, ya existente).
- **Devolver a borrador** (permiso de revisión, motivo obligatorio): vuelve a editable y descarta la huella de envío.
- **Aprobar** (permiso nuevo propuesto `aprobar_reportes`): exige reportes `EN_REVISION`, versión esperada, y que la huella recalculada **coincida** con la de envío (nada cambió desde la revisión). Fija `aprobado_total` (centavos exactos), `aprobado_huella`, `aprobado_por`, `aprobado_en`.
- **Anular**: con motivo; si el reporte está facturado, la anulación está **bloqueada** hasta anular/liberar la factura (F7). Un APROBADO es **inmutable**; una corrección es anular + reemplazar (el reemplazo conserva `reemplaza_reporte_id`).

### 1.2 Permisos y segregación
| Acción | Permiso propuesto | Notas |
|---|---|---|
| Enviar a revisión | `gestionar_borradores` | + `ver_tarifas` (valida importes) |
| Devolver / aprobar | `aprobar_reportes` (expreso) | + `ver_tarifas`; alcance = **intersección** de entidades |
| Anular un APROBADO | `anular_reportes_aprobados` (expreso) | motivo; no si está facturado |
- **Segregación de funciones (decisión de Administración, hoy desactivada):** con `segregacion_funciones=1` quien aprueba **no** puede ser quien creó el reporte ni quien registró ajustes manuales o cortesías en él (se obtiene de `rep_linea_eco_historial`). Un ajuste/cortesía puede exigir un **segundo aprobador** (pendiente de decidir).
- Autorización fiscal real sigue **`NO_INTEGRADO`** (deniega por defecto); F6 solo agrega acciones al contrato con el proveedor de Milenium (ver `REP-SEM-07-02`).

### 1.3 Huella de contenido (anti-alteración)
`sha256` de la serialización canónica de: id del reporte, cliente, plantilla (id y versión), entidad, período y, por cada línea vigente ordenada por (`orden`, `id`): `plan_id`, fecha, `km` efectivo, tamaño, `tarifa_id`, `modo`, `monto_calculado`, `monto_final`, `ajustada`, moneda y estado de cálculo. Es la misma función que usará la exportación para marcar «aprobado», y es la que valida la aprobación y, después, la factura (F7). **No** incluye datos de presentación (títulos de columnas).

### 1.4 Esquema aditivo propuesto (solo en bases desechables hasta autorización)
- `rep_aprobaciones` (APPEND-ONLY): `empresa_id`, `reporte_id`, `accion ENUM('ENVIAR','DEVOLVER','APROBAR','ANULAR')`, `version_antes/despues`, `huella`, `total`, `motivo`, `usuario_id`, `clave` (idempotencia `UNIQUE(empresa_id, clave)`), `creado_en`.
- Protección de inmutabilidad: además de la guarda de aplicación, un disparador o `CHECK` que impida `UPDATE` de importes en líneas de un reporte APROBADO (a evaluar con DBA; la alternativa es solo la guarda de aplicación + prueba MariaDB + mutación).
- Sin columnas nuevas en tablas existentes (el modelo ya tiene los campos de aprobación).

### 1.5 IVA
La aprobación **no** resuelve el IVA. Mientras `iva_tratamiento = 'POR_LINEA'` (pendiente de definición por Contabilidad) se puede aprobar el **importe**, pero F7 **no** genera factura (`IVA_NO_DEFINIDO`). Nunca se infiere «incluido» ni «agregado».

### 1.6 Pruebas de F6 (a implementar tras autorización)
Máquina de estados completa y transiciones inválidas; envío con cada impedimento (bloqueo, sin importe, moneda no determinada, desfase); huella cambiada entre envío y aprobación ⇒ rechazo; versión obsoleta ⇒ 409; idempotencia por clave; concurrencia (dos aprobaciones simultáneas, aprobación vs. ajuste); segregación de funciones; aislamiento por entidad/empresa e intersección de permisos; inmutabilidad del aprobado (SQL directo con el disparador, si se adopta); 503 con esquema incompleto; mutaciones; Playwright con capturas.

## 2. F7 — Integración con Facturación (importes aprobados, sin duplicar)

### 2.1 Qué hace
«Generar factura» desde un reporte **APROBADO** crea un **borrador de factura** en el módulo de Facturación existente (no emite ni certifica nada) con los **importes aprobados** (`monto_final` congelado), sin recalcular y sin consultar `rep_tarifas`.

### 2.2 Precondiciones (todas verificadas en la misma transacción, con bloqueo del reporte)
1. Estado `APROBADO` y huella recalculada = `aprobado_huella` (ningún cambio posterior).
2. Moneda GTQ en todas las líneas; `iva_tratamiento` ∈ {`INCLUIDO`,`AGREGADO`} (no `POR_LINEA`).
3. Ningún viaje del reporte ya facturado o en otro borrador (`fact_factura_viajes` tiene `UNIQUE(plan_id)`; además se revalida el estado en Programación como hace hoy `obtenerReporte`).
4. Autorización fiscal vigente sobre la **entidad** del reporte (intersección de `facturar_reportes` + `aprobar`-lectura + `ver_tarifas`); proveedor `NO_INTEGRADO` ⇒ deniega.
5. Cliente comercial vinculado (`clientes.tms_cliente_id`) y entidad coherentes con la del reporte.

### 2.3 Cómo se evita la facturación duplicada (defensa en profundidad)
- **Un solo vínculo activo por reporte**: tabla puente `rep_reporte_facturas` (`empresa_id`, `reporte_id`, `factura_id`, `estado ENUM('ACTIVA','LIBERADA')`, `clave`, `huella`, `creado_por`) con `UNIQUE(empresa_id, reporte_id, activa_flag)` (columna generada que vale el id solo si ACTIVA).
- **Idempotencia** por (`empresa_id`, `clave`) + huella: repetir la misma petición devuelve la misma factura; la misma clave con otro contenido ⇒ `CLAVE_REUTILIZADA`.
- **A nivel de viaje**: `fact_factura_viajes.UNIQUE(plan_id)` ya impide asignar el mismo viaje a dos facturas; F7 inserta las N filas en la misma transacción que el vínculo y falla completo si una choca (sin facturas parciales).
- **Bloqueo**: `SELECT … FOR UPDATE` del reporte y de sus líneas; READ COMMITTED + reintento por deadlock (patrón vigente).
- **Liberación**: anular el borrador de factura marca el vínculo `LIBERADA` y devuelve el reporte a «aprobado, sin facturar»; nunca se re-factura un reporte con vínculo ACTIVA.
- **Importes**: `monto_asignado` = `monto_final` por viaje; el total de la factura debe igualar `aprobado_total` (comprobado antes del commit; si no coincide, se aborta).

### 2.4 Coordinación con Codex (CxC y proveedor fiscal)
- F7 **solo crea borradores** con importes decimales exactos (DECIMAL(14,2)); la integridad monetaria de CxC (trabajo de Codex) es un contrato de entrada/salida, no se reimplementa aquí. Antes de implementar F7 se hace **revisión conjunta** del contrato de importes y redondeo.
- Las acciones nuevas (`aprobar_reportes`, `anular_reportes_aprobados`, `facturar_reportes`) se agregan al contrato del puerto fiscal (`REP-SEM-07-02`); ninguna se implementa contra el proveedor real hasta su integración.

### 2.5 Pruebas de F7 (a implementar tras autorización)
Factura con importes aprobados exactos (golden, total = `aprobado_total`); doble clic/reintento concurrente ⇒ una sola factura; dos reportes con el mismo viaje ⇒ el segundo falla sin parciales; viaje facturado por otra vía ⇒ rechazo; reporte modificado tras aprobar (SQL directo) ⇒ huella distinta ⇒ rechazo; IVA `POR_LINEA` ⇒ `IVA_NO_DEFINIDO`; liberar y re-facturar; aislamiento por empresa/entidad; esquema incompleto ⇒ 503; mutaciones; recorrido Playwright; Programación y Facturación existentes sin cambios (checksums).

## 3. Decisiones pendientes (no se asumen)
1. **Contabilidad**: tratamiento de IVA por cliente (Quedely «IVA incluido» impreso en su formato; Ultrus sin dato) — bloquea F7, no F6.
2. **Administración**: ¿se activa la segregación de funciones? ¿quién aprueba (Contabilidad, Gerencia)? ¿las cortesías/ajustes requieren segundo aprobador?
3. **Operación**: ¿un reporte aprobado y no facturado puede reabrirse o solo anularse y reemplazarse? (propuesta: anular + reemplazar).
4. **Formato**: campos de los originales que hoy no tienen origen de datos (Quedely: «Marca» y «Fecha» del reporte; Ultrus: casillas de categoría de servicio) — se agregarán a la plantilla solo si se confirma su fuente.
5. **Fiscal**: numeración/certificación de facturas queda fuera de F7 (la maneja Facturación existente).

## 4. Orden propuesto
F6a (máquina de estados, huella, `rep_aprobaciones`, permisos y pruebas) → revisión → F6b (UI y recorrido) → revisión conjunta con Codex del contrato de importes → F7. **No se avanza a la siguiente fase sin autorización expresa.**

---

## 5. Actualización tras F6 (2026-12-12)

**F6 está IMPLEMENTADA y VERIFICADA TÉCNICAMENTE** (ver `REP-SEM-08-00`). Lo descrito en §1 se materializó con estas precisiones: seis permisos expresos e independientes por entidad fiscal; política de segregación configurable, propuesta y **pendiente de ratificación**; la huella cubre además la **atribución fiscal** de cada viaje; las correcciones de un aprobado son anulación + reemplazo trazable.

### 5.1 F7 — importes que NO deben confundirse (diseño actualizado)
El importe aprobado del reporte es el **importe del servicio** (`aprobado_total`). F7 **no** asume que sea el total con IVA. El diseño distingue cuatro magnitudes, cada una con su origen:

| Magnitud | Origen | Nota |
|---|---|---|
| Importe aprobado del servicio | `aprobado_total` (congelado en F6) | lo que Reportes aprueba |
| Base imponible | derivada del importe aprobado según el tratamiento de IVA | si el precio **incluye** IVA, base = importe / (1 + tasa); si **se agrega**, base = importe |
| IVA | tasa vigente que define Contabilidad | nunca se infiere; sin definición ⇒ `IVA_NO_DEFINIDO` |
| Total de la factura | base + IVA | no necesariamente igual al importe aprobado |

Sustituye la regla anterior «el total de la factura debe igualar `aprobado_total`» (§2.3, última viñeta) por: *la base imponible calculada o el importe aprobado (según el tratamiento) debe reconciliarse con la suma de las líneas del borrador, con redondeo exacto en DECIMAL(14,2), y el total de factura se calcula con la tasa definida por Contabilidad.*

F7 solo crea **borradores** en Facturación: no emite, no certifica, no firma. **No se implementa** hasta revisar los contratos publicados por Codex (atribución fiscal, proveedor de autorización, CxC) y cerrar F6.
