# REP-SEM-09-02 — Preparación de F7: borradores de factura desde reportes aprobados

**Solo diseño. F7 NO está implementada.** Se publica para revisión conjunta; no se escribe código de F7 hasta acreditar el cierre de F6/REP-SEM-09 y revisar este contrato con Contabilidad y Codex.

## 1. Alcance (cerrado)
- F7 **solo crea borradores** (`fact_facturas.estado_admin = 'Borrador'`) con el servicio existente de Facturación (`crearFactura(actor, datos)` y `fact_factura_viajes`). **Nunca** llama a `emitirFactura`, FEL ni certificación; **nunca** emite automáticamente.
- Origen: un reporte **APROBADO** cuya huella e integridad se verifican en ese momento (`aprobacionVerificada`) y cuya entidad fiscal coincide con la del borrador y con la atribución actual de cada viaje.
- No se duplica el módulo de Facturación ni su numeración; el borrador nace sin número ni fecha de emisión.

## 2. Cuatro magnitudes distintas (no se mezclan)
1. **Importe aprobado del servicio** (`aprobado_total`, congelado por la huella; moneda única).
2. **Base imponible** y 3. **IVA** (incluido o agregado) — se **derivan** del importe aprobado con la regla de IVA **configurada explícitamente**; nunca se infieren.
4. **Total de la factura** (lo que cobra Facturación).
`precio_incluye_iva` por línea y `rep_plantillas.iva_tratamiento` (INCLUIDO / AGREGADO / POR_LINEA) ya existen; falta la **tasa y la regla de redondeo**, que serán configuración explícita por entidad fiscal y vigencia, con quién y cuándo la fijó (Contabilidad). **Sin configuración vigente ⇒ no se crea el borrador** (`IVA_NO_CONFIGURADO`). No se asume 12 % ni ningún valor por defecto. Retención de IVA: la define Facturación (campos FACT-4 existentes); F7 solo la propaga si el llamador la autoriza.

## 3. Protocolo y concurrencia
Mismo orden común (`REP-SEM-08-01`): autorización viva (acción propia de F7, permiso nuevo e independiente) → estado del módulo → viajes `FOR UPDATE` ↑ id → vínculos → cabeceras (la factura nueva y el reporte) → `fact_factura_viajes` → líneas del reporte → vínculos reporte↔factura → revalidar (estado APROBADO, huella, atribución, viajes sin factura vigente) → escribir → commit. Ejecutada con `conTransaccionFiscal` (Codex), sin transacciones anidadas ni conexiones aparte. `fact_factura_viajes.UNIQUE(plan_id)` y un `UNIQUE` reporte↔factura son la defensa final. Idempotencia por (empresa, clave). Un reporte anulado después NO borra la factura borrador: queda marcado para revisión (decisión de negocio pendiente).

## 4. Impedimentos (cada uno con código propio)
Reporte no aprobado o huella/integridad distintas; viaje ya facturado o con otra factura vigente; atribución cambiada; moneda mixta o desconocida; IVA no configurado; entidad no acreditada; usuario sin permiso de F7 sobre la entidad; estado del módulo no habilitado; Facturación con esquema incompleto (falla cerrada).

## 5. Pruebas previstas (MariaDB 11.8.9, esquemas reales)
Creación feliz con los cuatro importes cuadrando al centavo; IVA no configurado; reclasificación ‖ facturar y anular ‖ facturar (ambos órdenes); dos facturaciones simultáneas del mismo reporte ⇒ una; rollback sin vínculos huérfanos; aislamiento de empresa; revocación; verificación de que ninguna ruta emite ni certifica.

## 6. Dependencias antes de implementar
Cierre de REP-SEM-09 acreditado; definición de IVA/redondeo por Contabilidad; adaptación de los escritores de Facturación al helper compartido (Codex); autorización explícita para cualquier SQL nuevo (tabla de vínculos y de configuración de IVA).
