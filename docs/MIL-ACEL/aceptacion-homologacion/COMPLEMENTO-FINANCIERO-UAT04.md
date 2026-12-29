# UAT-04 · Carga complementaria financiera sintética (base ya poblada y sellada)

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE** (MariaDB real 10.11 local y workflow en 11.8.9). **No PROBADO** aún en Windows. No aprueba ninguna política contable ni fiscal real. A+B1 sigue **NO APROBADO**.

## Qué resuelve
La emisión del desembolso autorizado (#1, GTQ 100.00, voucher UAT04-000001) se rechazaba con «No existe una regla aprobada ni sintética para TES_DESEMBOLSO_EMITIDO». El complemento crea, **solo si no existe**, la configuración SINTÉTICA ya verificada en CI (`cierre-operaciones-reales`, `REGLAS_TES_SINTETICAS`):
| Elemento | Contenido (por entidad 10, 11 y 20) |
|---|---|
| Moneda | `GTQ` y configuración funcional/operativa `GTQ/GTQ` |
| Roles contables | `PROVEEDORES`→2101, `BANCOS`→1101, `TRANSITO_BANCARIO`→1105 (cuentas sintéticas ya presentes) |
| Reglas (estado `SINTETICA`, GTQ) | `TES_DESEMBOLSO_EMITIDO`: Dr PROVEEDORES / Cr TRANSITO_BANCARIO · `TES_DESEMBOLSO_LIQUIDADO`: Dr TRANSITO_BANCARIO / Cr BANCOS |
No toca: política de Tesorería (la define quien prueba), usuarios y credenciales, asientos, eventos, desembolsos, proveedores, sello, manifiesto, privilegios, triggers ni claves foráneas. No crea cuentas contables ni la marca de laboratorio (`cont_motor_laboratorio`): si falta, se bloquea.

## Reglas de seguridad
- Cada elemento se clasifica **NUEVO / IGUAL / CONFLICTO**. Con cualquier CONFLICTO (rol apuntando a otra cuenta, regla vigente con otra definición, moneda inactiva, configuración monetaria distinta) **no se escribe nada** y se lista cada conflicto.
- Una sola transacción, solo `INSERT`; postcondiciones (todo `IGUAL`, tablas de Tesorería/contabilidad sin variación, FK activas) o ROLLBACK.
- `--ensayo` hace todo y deshace. Segunda ejecución: 0 elementos nuevos, no espera latido.
- Mismas validaciones de identidad/sello que la carga inicial. Códigos de salida: 0 confirmada y latido válido (o sin cambios), 3 latido inválido, 4 verificación pendiente, 2 bloqueo.

## Estado que se conserva (verificado en prueba con MariaDB real)
GTQ funcional de Entidad A, política de Tesorería, asientos `UAT04-001` y `REV-UAT04-001`, desembolso #1 AUTORIZADO, usuarios y contraseñas, esquema/sello/privilegios. Además se verifica que una **emisión rechazada no deja** eventos, asientos, movimientos ni cambios parciales, y que **tras el complemento** la emisión del desembolso #1 genera Dr 2101 / Cr 1105.

## PowerShell 5.1 (instalación actual; ajuste las rutas)
```powershell
cd D:\Desarrollo\Novalvion\cargador-hom          # carpeta independiente (ver CARGA-DATOS-SINTETICOS-WINDOWS.md §5a)
git fetch origin claude/hom-carga-complementaria
git checkout <SHA-publicado>
$env:HOM_DB_PORT='3417'
$env:HOM_SECRETOS='D:\Desarrollo\Novalvion\secretos-791eec50'
$env:HOM_LATIDO_RUTA='D:\Desarrollo\Novalvion\latido-791eec50\latido.json'
node scripts/hostinger/sembrar-complemento-financiero.mjs --ensayo
node scripts/hostinger/sembrar-complemento-financiero.mjs
```
Después, en la aplicación: abrir el desembolso #1 y emitirlo. Debe generarse el asiento Dr 2101 / Cr 1105 por GTQ 100.00 y conservarse el voucher UAT04-000001. `--entidades=10` limita la carga a la Entidad A.

## Pendiente / límites
Las reglas son sintéticas; la aprobación contable real de `TES_DESEMBOLSO_EMITIDO` sigue pendiente de Contabilidad. No incluye reglas de ingresos/cobros ni de otros orígenes. La corrección de «SIN MONEDA» en CxP y otras de UX son cambios de aplicación para un candidato nuevo (rama aparte).
