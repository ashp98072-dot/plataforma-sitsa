# REP-SEM-02 · 03 — Contratos de servicios, endpoints propuestos e integración

Propuesta; no hay código. Ubicación prevista del código: `src/lib/reportes-semanales/` (servicios) y `src/app/api/empresas/[slug]/reportes-semanales/` (rutas, misma convención que `…/[slug]/facturacion/facturas`).

## 1. Reglas comunes de borde HTTP
- Empresa y usuario **siempre** de la sesión (`requireTenantReportesSemanales`, ver 04); ningún `empresaId`/`usuarioId` en el cuerpo.
- Validación de forma con `zod` (como `entrada-fact4.ts`); montos y totales **nunca** se aceptan del cliente: el servidor recalcula con `decimal.js`.
- `Idempotency-Key` (cabecera, 16–64 caracteres, `CLAVE_ENVIO_REGEX`) **obligatoria** en `POST` que crean o cambian estado; misma clave + misma huella = misma respuesta; misma clave + otra huella = `409 CLAVE_REUTILIZADA`.
- Escrituras de línea/reporte llevan `versionFila`; desajuste = `409 VERSION_OBSOLETA`.
- Respuestas sin números de cuenta, NIT ni montos en logs. Errores con `{ error, codigo }`.

## 2. Códigos de error

| Código | HTTP | Significado |
|---|---|---|
| `SIN_PERMISO` / `SIN_AUTORIZACION_FISCAL` | 403 | Falta permiso individual o autorización de entidad |
| `NO_ENCONTRADO` | 404 | No existe **en esa empresa** (no se distingue de «de otra empresa») |
| `CLAVE_REUTILIZADA` | 409 | Misma clave con contenido distinto |
| `VERSION_OBSOLETA` | 409 | Alguien modificó la fila |
| `VIAJE_YA_EN_REPORTE` | 409 | El viaje está vigente en otro reporte |
| `VIAJE_FACTURADO` | 409 | Ya hay factura vigente |
| `VIAJE_NO_VALIDO` | 409 | Cancelado, otro cliente o moneda no GTQ |
| `TARIFA_NO_ENCONTRADA` / `TARIFA_TRASLAPADA` | 422 / 409 | Sin tarifa vigente / el cierre-apertura traslapa |
| `REQUISITO_PENDIENTE` | 422 | Evidencia, categoría o tamaño exigidos por la plantilla |
| `ESTADO_NO_PERMITIDO` | 409 | Acción no válida en el estado actual |
| `OPERACION_INCIERTA` | 202 | Resultado desconocido; se reconcilia, no se reintenta |
| `ESQUEMA_PENDIENTE` | 503 | Falta la migración (mismo criterio que FACT-4: no degrada) |

## 3. Contratos de servicios (firmas propuestas)

```ts
type Actor = { empresaId: number; usuarioId: number; usuario: string }; // de la sesión

// Lectura (sin bloqueos, una conexión)
buscarViajesCandidatos(actor, { clienteTmsId, desde, hasta, incluirNoCerrados }): Promise<Candidato[]>
listarReportes(actor, filtros): Promise<Pagina<ReporteResumen>>            // montos solo con ver_montos
obtenerReporte(actor, reporteId): Promise<ReporteDetalle>                  // incluye estados DERIVADOS
matrizControlCliente(actor, { clienteTmsId?, desde, hasta }): Promise<Celda[]> // semanas × cliente: facturado / pendiente de facturar / pendiente de cobrar

// Escritura (una transacción, una conexión, READ COMMITTED)
crearReporteBorrador(actor, clave, { clienteTmsId, plantillaId, desde, hasta, entidadId?, planIds[] })
agregarViajes(actor, reporteId, versionFila, planIds[])
retirarLinea(actor, lineaId, versionFila, motivo)
ajustarLinea(actor, lineaId, versionFila, { campo, valorNuevo, motivo })   // KM | TAMANO | PUNTOS | CATEGORIA | MONTO | IVA
recalcularLineas(actor, reporteId, lineaIds[]|todas)                         // explícito, muestra diff, guarda tarifa y snapshot
sincronizarConProgramacion(actor, reporteId): Promise<DiffProgramacion[]>    // lectura + diff; aplicar es otra llamada
enviarARevision(actor, clave, reporteId, versionFila)
devolverABorrador(actor, clave, reporteId, versionFila, motivo)
aprobarReporte(actor, clave, reporteId, versionFila, acuses[])               // congela total + huella + advertencias
anularReporte(actor, clave, reporteId, versionFila, motivo)                  // línea.vigente = 0 con motivo; falla si hay líneas facturadas

// Plantillas, tarifas, catálogos (permisos de configuración)
publicarPlantilla(actor, clave, datos) / retirarPlantilla(...)
cerrarYAbrirTarifa(actor, clave, { alcance, montoNuevo, desde })             // UPDATE fin + INSERT en UNA transacción; 409 TARIFA_TRASLAPADA

// Integración (ver §5)
prepararFacturacion(actor, clave, reporteId, lineaIds[])  // T-A del diseño 01 §9
registrarResultadoFacturacion(actor, operacionId, resultado) // T-C
reconciliarOperaciones(actor, { limite })                  // idempotente, por empresa

// Exportación
exportarReporte(actor, reporteId, { formato: 'XLSX'|'PDF', conMontos })      // exige permiso fiscal si conMontos
```

Todas devuelven `{ ok: true, … } | { ok: false, error, codigo, status }` (como `ResultadoFactura`); nunca lanzan por reglas de negocio. Un `throw` solo por fallos de infraestructura; el `tx()` del módulo replica el patrón existente (rollback con `destroy` de la conexión si el rollback falla) y **marca como no reintentable** cualquier error durante `COMMIT`.

### 3.1 Resolución de tarifa (determinista)
Para una línea con `modo_calculo` y fecha de servicio `F`: entre `rep_tarifas` del cliente con `vigente_desde ≤ F < vigente_hasta_excl` y mismo `modo`, se elige la **más específica** (ruta y tamaño exactos > ruta > tamaño > general). Si no hay: `TARIFA_COMERCIAL_PLAN` (para `TARIFA_FIJA`, solo si `tarifa_comercial > 0`); si tampoco, `TARIFA_NO_ENCONTRADA` (la línea queda marcada para ajuste manual autorizado). La línea **congela** `tarifa_id`, `tarifa_unitaria` y `monto_calculado`; un cambio posterior de tarifa no altera líneas existentes salvo `recalcularLineas` explícito. `POR_KM`: `monto = redondear2(km_final × tarifa_unitaria)` (km nulo ⇒ requisito pendiente).

## 4. Endpoints propuestos (`/api/empresas/[slug]/reportes-semanales/…`)

| Método y ruta | Servicio | Permiso (04) |
|---|---|---|
| `GET /candidatos?clienteId&desde&hasta` | `buscarViajesCandidatos` | `ver` |
| `GET /` | `listarReportes` | `ver` (+`ver_montos`) |
| `POST /` | `crearReporteBorrador` | `crear` |
| `GET /{id}` | `obtenerReporte` | `ver` (+`ver_montos`) |
| `POST /{id}/lineas` | `agregarViajes` | `editar` |
| `PATCH /lineas/{lineaId}` | `ajustarLinea` (según campo) | `editar` / `ajustar_monto` |
| `DELETE /lineas/{lineaId}` | `retirarLinea` (cuerpo con motivo) | `editar` |
| `POST /{id}/sincronizar` · `/recalcular` | sincronizar / recalcular | `editar` |
| `POST /{id}/revision` · `/devolver` | enviar / devolver | `editar` · `aprobar` |
| `POST /{id}/aprobar` | `aprobarReporte` | `aprobar` + autorización fiscal de entidad |
| `POST /{id}/anular` | `anularReporte` | `anular` |
| `POST /{id}/facturacion/preparar` | `prepararFacturacion` | `vincular_factura` + `facturacion:crear` |
| `POST /operaciones/{opId}/reconciliar` | `reconciliarOperaciones` | `vincular_factura` |
| `GET /{id}/exportar?formato&montos` | `exportarReporte` | `exportar` (+`exportar_montos`) |
| `GET /control` | `matrizControlCliente` | `ver` (+`ver_montos`) |
| `GET/POST /plantillas`, `/tarifas`, `/categorias` | configuración | `configurar` / `gestionar_tarifas` |

El paso «crear la factura» **no** es un endpoint de REP-SEM: la pantalla invoca `prepararFacturacion` y, con su resultado, el flujo **existente** de facturación (`POST …/facturacion/facturas`); luego llama a `registrarResultadoFacturacion` con la factura creada. Así no existe un segundo camino de facturación.

## 5. Contratos de integración (puertos) — lo único que toca módulos en disputa

### 5.1 `AdaptadorFacturacion` (CI-FACT-0)
Envuelve `crearFactura` y los lectores de factura, sin modificarlos.
```ts
construirEntradaFacturaDesdeLineas(lineas: LineaReporteAprobada[]): DatosFactura   // planes[] con montoAsignado y precioIncluyeIva; lineas FACT-4 (planIds, cantidad, precioUnitario, SERVICIO)
leerLineasFacturadas(empresaId, planIds[]): Promise<{planId, facturaId, montoAsignado}[]>   // lectura de fact_factura_viajes
```
Dependencia: forma de `DatosFactura` y de `fact_factura_viajes`. Si Milenium cambia cualquiera de las dos, solo cambia este adaptador.

### 5.2 `PuertoCxcLectura` (CI-CXC-0)
```ts
saldosDeFacturas(empresaId, facturaIds[]): Promise<{facturaId, total, aplicado, saldo, estadoCobro}[]>
```
Implementación inicial sobre `cuentas-por-cobrar.ts`/`fact_pagos`/`fact_cobro_aplicaciones` **solo en lectura**. REP-SEM no escribe cobros ni anticipos.

### 5.3 `PuertoAutorizacionFiscal` (CI-FISCAL-0)
```ts
exigir(conn, actor, entidadId): Promise<void>   // lanza SIN_AUTORIZACION_FISCAL
```
Implementación inicial (en `main`): permiso `autorizar_entidad` del usuario **y** entidad ∈ `rep_plantilla_entidades`. Sustituible por la autorización fiscal individual de Milenium cuando se integre, sin tocar los servicios. No se importa `anticipos-lab` ni `autorizacionFiscalLabTx`.

### 5.4 **CI-FACT-1** (pendiente de acuerdo con facturación)
Facturar viajes sin `tarifa_comercial > 0` (por km/manual). Ver 01 §8. Sin acuerdo: solo F7a.

## 6. Matriz de dependencias con las ramas paralelas

| Punto de contacto | Módulo en disputa | Riesgo | Mitigación |
|---|---|---|---|
| `crearFactura`, `DatosFactura` | `facturas.ts` (Milenium cambia facturación) | Alto | Adaptador único; pruebas de contrato (05 §6) que fallan si la forma cambia |
| `fact_factura_viajes` | esquema FACT | Medio | Solo lectura; verificación V3/V4 |
| Saldos/cobros | `cuentas-por-cobrar.ts`, `cobros.ts` | Alto | Puerto de lectura; sin escrituras |
| Km y estados por viaje | `reportes-viajes.ts` | Medio | Reutilizar funciones puras; no alterar |
| Autorización fiscal | Milenium ANT-39/40 | Medio | Puerto sustituible |
| Importación/lote de Programación | `programacion-import.ts`, `programacion-lote.ts` | Bajo | No se invocan; deuda de adquisición anidada ya transferida |
| PriceSmart (congelada) | solicitudes-cliente, código de plan | Ninguno directo | Sin dependencia; `plan_id` es suficiente |

Condición explícita de **no dependencia**: F1–F6 solo requieren tablas `rep_*` y lecturas de `main`; no esperan ningún merge de Milenium.
