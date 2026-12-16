# MIL-ACEL-19-01 — Puerto de desembolsos de origen (CxC) y reversa de pagos vinculados (CxP)

**Para Codex.** Incorporación SELECTIVA (no se modifica su rama). Base común con `codex/mil-acel-cxc`: `6f67ca51`; cabeza observada: `d6794d72`. Datos y reglas SINTÉTICOS de laboratorio.

## 1. Qué cambió y por qué
`desembolsos.ts` y `cheques.ts` llamaban a `reversarPagoVinculadoTx` desde `cxp/pago-tesoreria.ts`, que arrastra todo el escritor de CxP (pagos, saldos, anticipos, vínculos de compra, motor). Se separaron responsabilidades con **puertos transaccionales explícitos**, sin eliminar ni sustituir el escritor de CxP:
- `cxp/reversa-vinculada.ts` (nuevo): contiene SIN CAMBIO DE LÓGICA `reversarPagoVinculadoTx` y `desembolsoVigenteDePagoTx`; única dependencia: auditoría. `pago-tesoreria.ts` los re-exporta (API de CxP intacta).
- `tesoreria/puertos-vinculos.ts` (nuevo): `PuertoVinculoDesembolso { nombre, reversarTx, vigenteTx }`, `PUERTO_VINCULO_CXP`, `PUERTOS_VINCULO_DEFECTO = [CXP]`, `reversarVinculosTx(c, a, usuarioId, desembolsoId, motivo, puertos = DEFECTO)`.
- **Fallo cerrado:** sin puertos → `PUERTOS_VINCULO_AUSENTES`; si tras reversar un vínculo sigue vigente → `VINCULO_SIN_REVERSA` y la transacción se deshace. No existe ruta que omita la reversa en silencio; el puerto de CxP está por defecto.
- `desembolsos.ts` (anular) y `cheques.ts` (anular cheque) llaman a `reversarVinculosTx`.

## 2. Inventario exacto de archivos (cierre transitivo de `desembolsos.ts`, `cheques.ts`, `desembolsos-origen.ts`)
| Archivo | Acción en la base de Codex |
|---|---|
| `src/lib/contabilidad/cxp/reversa-vinculada.ts` | NUEVO |
| `src/lib/tesoreria/puertos-vinculos.ts` | NUEVO |
| `src/lib/tesoreria/desembolsos-origenes.ts` | NUEVO (catálogo de orígenes; hoy `CXC_DEVOLUCION_ANTICIPO`) |
| `src/lib/tesoreria/desembolsos-origen.ts` | NUEVO (puerto de CxC: preparar/autorizar/emitir/anular/consultar con la conexión del llamador) |
| `src/lib/tesoreria/desembolsos.ts`, `cheques.ts`, `nucleo.ts`, `src/lib/contabilidad/evento-snapshot.ts` | REEMPLAZO directo (Codex no los modificó desde `6f67ca51`) |
| `src/lib/tesoreria/contabilizacion.ts` | FUSIÓN MANUAL: Codex y este puerto añaden el MISMO cambio en `contabilizarIngreso` (`tipoEvento?`); este puerto añade además `tipo: string` en `contabilizarDesembolso` |
| `src/lib/contabilidad/cxp/pago-tesoreria.ts` | Opcional (solo si Codex lo trae): re-exporta desde `reversa-vinculada.ts`. **No hace falta traerlo** para CxC |
Las 25 dependencias restantes del cierre ya son idénticas en su rama. Sin dependencias nuevas de CxP completas (no se necesitan `pagos.ts`, `vinculos-compra.ts` ni `operaciones.ts` adicionales).

## 3. SQL requerido
- `src/lib/tesoreria/sql/tes-t8-desembolsos-origen-laboratorio.sql` (repetible; crea `tes_desembolso_origen_lab`; requiere T1–T4). **No** altera `tes_desembolsos`.
- `tes_desembolsos.cxp_pago_id` ya existe en T2/T3 (su rama lo tiene). Si la base no tiene tablas de CxP, el puerto de CxP tolera la ausencia (`ER_NO_SUCH_TABLE`/`ER_BAD_FIELD_ERROR` ⇒ sin vínculo).
- Solo laboratorio/bases desechables; sin DDL real.

## 4. Contrato de permisos
El llamador (CxC) toma B1 y su propio ámbito; el puerto reutiliza las funciones de Tesorería, que exigen `conTxTes` + autorización de contabilización B1 del actor para emitir/anular (probado: el usuario sin B1 recibe rechazo sin efectos). El puerto de CxP no abre permisos nuevos: opera dentro de la transacción de anulación ya autorizada.

## 5. Orden de bloqueos
empresa → entidad → (B1, cartera/anticipo/devolución: **llamador**) → cuenta bancaria → desembolso → vínculo de origen (`tes_desembolso_origen_lab`) → [puerto CxP: pago vinculado] → motor/evento → asiento → bitácora. Ningún puerto toma bloqueos de facturas ni de cartera.

## 6. Pruebas de integración (esquema compartido CxC + CxP)
`src/lib/contabilidad/cxp/pagos-tesoreria.db.test.ts` (7/7), prueba «MIL-ACEL-19 A»: en el MISMO esquema se crean un pago vinculado de CxP y devoluciones CxC emitidas; (A) anular una devolución CxC no toca el pago ni los eventos de CxP; (B) anular el desembolso de CxP reversa su pago y no altera una devolución CxC vigente; (C) puerto sin vínculo no hace nada, sin puertos falla cerrado, un puerto inerte aborta con `VINCULO_SIN_REVERSA` sin dejar efectos a medias; (D) ámbito ajeno sin efecto y ruta normal reversa. Regresión: `src/lib/tesoreria` + `src/lib/contabilidad/cxp` → 53 archivos, 685 pruebas pasan (10 omitidos por entorno).

## 7. SHA de incorporación selectiva
Ver el commit publicado de MIL-ACEL-19 (primer commit; se indica en el informe). Para traerlo sin tocar su historia: `git checkout <SHA> -- <archivos NUEVOS y REEMPLAZO de la tabla §2>` y fusionar a mano `contabilizacion.ts`.
