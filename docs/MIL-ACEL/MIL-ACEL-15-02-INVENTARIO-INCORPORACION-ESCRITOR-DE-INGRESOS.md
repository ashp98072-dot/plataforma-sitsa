# MIL-ACEL-15-02 — Inventario para incorporar el escritor de ingresos de Tesorería

Origen: **SHA de incorporación `80d88849`** (incluye la referencia bancaria en la huella; sustituye al `01e2de60` citado antes) (rama `claude/milenium-integracion-principal`). Comparado con la base común de la rama de Codex (`6f67ca51`). Solo laboratorio; no modifica escritores de CxC. Codex es quien decide cuándo y cómo incorporarlo a su rama (`git checkout <SHA> -- <rutas>`, sin merge).

## 1. Archivos a incorporar (todos NUEVOS o MODIFICADOS respecto de la base de Codex)
| Capa | Ruta | Tipo |
|---|---|---|
| Escritor genérico | `src/lib/tesoreria/ingresos.ts` | nuevo |
| Catálogo de orígenes (evento + regla sintética) | `src/lib/tesoreria/ingresos-origenes.ts` | nuevo |
| Caso devolución de proveedor (envoltorio con el contrato MIL-CONT-07A intacto) | `src/lib/tesoreria/ingresos-devolucion.ts` | modificado |
| Adaptador al motor (parámetro `tipoEvento`) | `src/lib/tesoreria/contabilizacion.ts` | modificado |
| Conciliación de ingresos (crédito ↔ ingreso) | `src/lib/tesoreria/conciliacion-ingresos.ts` | nuevo |
| Resumen y `cuentaDeExtractoTx` exportada, depósitos en tránsito | `src/lib/tesoreria/conciliacion.ts` | modificado |
| HTTP + permisos | `src/lib/tesoreria/http.ts` | modificado |
| Rutas | `…/contabilidad/tesoreria/ingresos/route.ts`, `conciliaciones-ingreso/route.ts`, `conciliaciones-ingreso/[id]/deshacer/route.ts`, `extractos/[id]/conciliar-ingresos/route.ts` | nuevos |
| Pantalla (opcional) | `src/components/contabilidad/tesoreria-conciliacion.tsx` | modificado |
| SQL laboratorio T6 (conciliación de ingresos) | `src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql` | nuevo |
| SQL laboratorio T7 (orígenes de cliente) | `src/lib/tesoreria/sql/tes-t7-ingresos-clientes-laboratorio.sql` | nuevo |
| Pruebas | `ingresos-clientes.db.test.ts`, `conciliacion-ingresos.db.test.ts`, `ingresos-devolucion.db.test.ts`, `http-t4.test.ts` (en `src/lib/tesoreria/`) | nuevos/modificados |

NO incorporar: `cheques.ts` y `desembolsos.ts` (su diferencia es el reverso de pagos de CxP, MIL-ACEL-11, ajena a ingresos).

## 2. Dependencias que Codex ya tiene en su base (no copiar)
`nucleo.ts`, `errores.ts`, `politica.ts`, `cuentas.ts`, T1–T5 SQL (T5 crea `tes_ingresos_lab`), `src/lib/contabilidad/motor.ts` (`contabilizarTx`, `reversarEventoTx`, `definirReglaTx`), `ambito.ts`, `cuentas-rol.ts` (roles `CLIENTES`, `ANTICIPOS`, `BANCOS`), migraciones de laboratorio del motor y de roles (`lab-2026-12-motor-contable-migrate.sql`, `lab-2026-12-roles-unificados-migrate.sql`, `lab-2026-12-motor-marca-laboratorio.sql`) y la autorización fiscal B1.

## 3. Orden de instalación SQL en un laboratorio desechable
motor/roles → T1 → T2T3 → T4 → **T5** → **T6** → **T7** (T7 ampliado el CHECK del origen; repetible). Sin T7 los orígenes `CXC_*` se rechazan: es el interruptor de laboratorio.

## 4. Motor y reglas sintéticas (las define quien prueba, con `definirReglaTx`, estado `SINTETICA`)
| Evento | Líneas |
|---|---|
| `TES_INGRESO_COBRO_CXC` | Dr BANCOS / Cr CLIENTES |
| `TES_INGRESO_ANTICIPO_CXC` | Dr BANCOS / Cr ANTICIPOS |
| `TES_INGRESO_DEVOLUCION_CXP` | Dr BANCOS / Cr PROVEEDORES |
Roles requeridos por entidad: `BANCOS` (motor, `asignarRolMotorTx`), `PROVEEDORES` (motor), `CLIENTES` y `ANTICIPOS` (roles contables: fila en `cont_cuentas_rol`). Política de Tesorería `contabilizacion = 'LABORATORIO'`.

## 5. Permisos
Lectura y conciliación usan el recurso `tes_conciliacion` (`ver` / `editar`) y el ámbito de entidad; el escritor no recibe identidad del cliente: usa actor y ámbito de la sesión. B1 se exige dentro del motor (probado: con B1 revocada no hay efectos).

## 6. Contrato de uso para CxC
Ver MIL-ACEL-14-02: identidad `(empresa, entidad, origenTipo, origenId)`, misma conexión, empresa antes que entidad, sin transacciones propias, idempotente, reversa con contra-asiento vinculado.

## 7. Verificación de la incorporación
`TES_ARNES_DESTRUCTIVO=SI TES_DB_PORT=… npx vitest run src/lib/tesoreria` (CI: job `tesoreria-mariadb`, MariaDB 11.8.9) y `npx tsc --noEmit`.
