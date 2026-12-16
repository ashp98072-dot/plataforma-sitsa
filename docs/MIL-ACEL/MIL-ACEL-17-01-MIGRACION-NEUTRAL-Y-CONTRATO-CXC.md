# MIL-ACEL-17 §A — Migración técnica neutral (laboratorio)

Todo es PROVISIONAL y SINTÉTICO. No hay datos productivos ni formato real de Milenium. A+B1 sigue NO APROBADO.

## Arquitectura
- **Adaptadores de archivo** (`adaptadores.ts`): CSV y Excel → `Tabla` normalizada (NFC, espacios, BOM). CSV y Excel equivalentes dan la misma huella. No conocen formatos de negocio.
- **Definiciones** (`formatos-neutros.ts`): 9 formatos `NEUTRO-*-1` con campos, obligatoriedad, ejemplo y dependencias. Fuente de las plantillas CSV/Excel.
- **Motor** (`motor-neutro.ts`): mapeo, validación, referencias cruzadas, previsualización, importación transaccional, conciliación, reversión y manifiesto. Reutiliza `cont_mig_lotes/registros` y la rutina de partidas de SINT-PARTIDAS-1.
- Cuando lleguen los archivos reales de Milenium solo se escribe un adaptador que los convierta a estas columnas; el motor no cambia.

## Formatos y destino
| Formato | Destino | Controles propios |
|---|---|---|
| NEUTRO-CUENTAS-1 | `cont_cuentas` + `cont_cuentas_jerarquia_lab` | padre existente, ciclos, padre imputable rechazado, nivel ≤ 8, duplicados |
| NEUTRO-CENTROS-1 | `cont_centros_costo` | padre, ciclos, nivel ≤ 6 |
| NEUTRO-SALDOS-CONTABLES-1 | `cont_asientos` en BORRADOR (uno por fecha de corte) | cuadre, cuentas imputables, período cerrado |
| NEUTRO-PERIODOS-1, CLIENTES, PROVEEDORES, SALDOS-BANCARIOS, CHEQUES-PENDIENTES, CXP-ABIERTOS | `cont_mig_preparados_lab` (PREPARADOS, no contabilidad) | traslapes, NIT repetido, cuenta bancaria existente e imputable, proveedor/cuenta preparados, solo GTQ |

Los PREPARADOS los promoverá el escritor propietario de cada módulo cuando se apruebe; no se crean escritores paralelos.

## Garantías probadas (MariaDB, `motor-neutro.db.test.ts`)
Ensayo integral con **dos entidades** y su **repetición** con la misma huella de contenido por entidad y formato; previsualización sin escribir en el destino; idempotencia (misma fuente → mismo lote; reimportar no escribe); conciliación por registros, importes, debe y haber; destino modificado entre previsualización e importación → nada se escribe; 5 importaciones concurrentes → una escritura; reversión bloqueada por dependientes (proveedores↔CxP, bancos↔cheques, cuentas↔partidas) o partidas fuera de Borrador; reversión en orden inverso devuelve el destino exacto; aislamiento empresa–entidad; las rutas heredadas no operan lotes neutrales.

## Contrato propuesto para documentos abiertos de CxC (Codex)
No implementado aquí. Propuesta `NEUTRO-CXC-ABIERTOS-1`: `cliente, documento, fecha, vencimiento, saldo, moneda(GTQ)`; el cliente debe estar preparado (NEUTRO-CLIENTES-1). Codex expondría un puerto `promoverCxcAbiertoTx(c, ambito, actor, {clienteCodigo, documento, fecha, vencimiento, saldo})` en la misma transacción, idempotente por (cliente, documento), sin commits internos. Tesorería/Migración solo prepara y concilia. Pendiente de aceptación de Codex.

## Límites
Sin pantalla ni ruta HTTP para el motor neutral (solo biblioteca y pruebas); sin formatos reales; moneda única GTQ; sin política de IVA/descuentos para CxP; el estado histórico de cierre de períodos no se importa.
