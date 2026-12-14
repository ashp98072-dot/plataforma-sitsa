# MIL-ACEL-01-06 — Distribución de trabajo entre Claude y Codex

## Principios

1. **Propiedad exclusiva por archivo/carpeta.** Nadie edita lo que pertenece al otro; los cambios van por solicitud con contrato.
2. **Rama de integración independiente** `integracion/milenium-sustitucion` (creada por ti o con tu autorización), con un solo gate de CI amplio. Cada agente trabaja en su rama y entrega **incrementos completos** (código, pruebas, documento corto de contrato), no checkpoints.
3. **Contratos primero.** Los contratos de abajo se firman antes de escribir código dependiente.
4. **Un cambio protocolar transversal a la vez** (p. ej., B1). Mientras B1 no cierre, nadie más cambia el orden de bloqueos.
5. Nada a `main` sin tu autorización.

## Propiedad propuesta

| Módulo | Dueño | Archivos principales (hoy) | Notas |
|---|---|---|---|
| Fiscal B1, helper transaccional, atribución de viajes | **Codex** | `src/lib/contabilidad/fiscal-transaccion.ts`, `autorizacion-fiscal-b1.ts`, `src/lib/tms/atribucion-fiscal-viaje.ts` | Cierra escritores; congela el contrato |
| Facturación interna (borradores, emisión, cobros), CxC | **Codex** | `src/lib/facturacion/**`, `src/app/api/facturacion/**`, `contabilidad/cxc*` | Repara las 46 pruebas |
| Asientos automáticos CxC/CxP/ventas, cuentas por rol | **Codex** | `src/lib/contabilidad/asientos.ts`, `cuentas-rol.ts`, `factura-emitida.ts` | Define la API de "contabilizar" |
| CxP, Compras | **Codex** | `src/lib/contabilidad/cxp/**`, `src/lib/compras/**` | Solicita a Claude la API de pago/cheque |
| **FEL real / INFILE** | **Claude** | `src/lib/fel/**` (proveedor real, XML, anulación, recuperación) | Consume el contrato de emisión del dueño de Facturación |
| **Tesorería** (bancos, conciliación, cheques, vouchers) | **Claude** | `src/lib/tesoreria/**`, `docs/MIL-TES/**`, tablas `tes_*` | Según MIL-TES-01 |
| **Libros fiscales** (ventas, compras, ASISTE LIBROS) | **Claude** | `src/lib/contabilidad/libros-iva/**` (nuevo) | Lee asientos y facturas |
| **Migración** (extractor, mapeo, importación, conciliación) | **Claude** | `scripts/migracion-milenium/**`, `src/lib/contabilidad/importacion*` | Solo lectura de Milenium |
| Reportes y estados financieros | **Claude** | `src/lib/contabilidad/reportes/**` | Con formatos que apruebe Contabilidad |
| Reportes Semanales F1–F7 | **Claude** | Rama original cerrada | F7 sigue en pausa |
| Cierre/apertura de ejercicio | **Codex** (diseño existente) con revisión de Claude | `regularizacion*.ts`, `periodos*.ts` | |
| Seguridad transversal, sesiones | quien lo toque, con aviso | `src/lib/session.ts` | PR #708 existente |

## Contratos entre ambos

| ID | Productor → Consumidor | Contenido | Estado |
|---|---|---|---|
| C-01 | Facturación (Codex) → FEL (Claude) | `emitirDocumento(facturaId)` idempotente, estados FEL, reintento | Por definir en T0 |
| C-02 | Asientos (Codex) → todos | `contabilizar(evento, empresa_id, entidad_id, origen)` idempotente + reverso | Por definir |
| C-03 | CxP (Codex) ↔ Tesorería (Claude) | `reservarPago`, `confirmarPago`, `reversarPago` con orden de bloqueos TX-01 | Propuesto en MIL-TES-01 §contratos C1–C6 |
| C-04 | Fiscal B1 (Codex) → todos | `conTransaccionFiscal(...)`; cambios solo vía solicitud | Vigente (TX-01A) |
| C-05 | Migración (Claude) → Asientos (Codex) | Importación de saldos como asientos de apertura | Por definir |
| C-06 | Libros (Claude) ← Facturación/CxP (Codex) | Vistas de lectura con impuestos por documento | Por definir |

## Reglas para evitar ediciones simultáneas

- El `.github/workflows` y los archivos de permisos (`permisos-catalogo.ts`) tienen **un solo editor por vez** (turno anunciado en el documento de coordinación).
- Los cambios SQL se numeran con prefijo por agente y se revisan por el otro.
- Cada entrega cita el SHA base de la rama de integración.

## Qué espero de ti

Autorizar la rama de integración, las propiedades y el orden de los contratos. No inicio ningún trabajo de código por este plan hasta tu confirmación.
