# MIL-ACEL-02-05 — Tesorería T1 (laboratorio)

Base: [MIL-TES-01](../MIL-TES/MIL-TES-01-00-PROPUESTA.md). T1 está **implementada y verificada técnicamente en laboratorio**; **no está aprobada para producción** y no hay migración en ninguna base real.

## Qué incluye

| Capacidad | Implementación | Archivos |
|---|---|---|
| Cuentas bancarias: alta, edición (banco, alias, referencia), activar/desactivar | Sobre `cont_cuentas_bancarias` existente (sin alterarla). Moneda y cuenta contable inmutables; no se desactiva con chequeras abiertas | `src/lib/tesoreria/cuentas.ts` |
| Chequeras y rangos | Alta con serie y rango; **sin traslapes** (también entre solicitudes concurrentes, bloqueando la cuenta); incluye chequeras cerradas (un correlativo nunca se reutiliza); máximo 100 000 por rango; estados ACTIVA/SUSPENDIDA/AGOTADA/CERRADA con versión optimista y motivo | `chequeras.ts` |
| Control de numeración | `consumirNumero` (política provisional **AL_EMITIR**), `inutilizarNumero` (cheque dañado, con motivo), `anularNumero`; `UNIQUE(cuenta, serie, número)`; idempotencia por clave | `chequeras.ts`, `tes_cheque_numeros` |
| Historial append-only | Toda operación inserta un evento con usuario, estado anterior/nuevo y motivo | `tes_eventos`, `listarEventos` |
| Política por entidad | `numeracion_cheque` **NULL = no configurada → numerar falla con 409 `POLITICA_NO_CONFIGURADA`**; segunda firma y vigencia quedan en NULL (sin inventar valores); siempre marcada provisional | `politica.ts` |
| Permisos | `tes_bancos`, `tes_chequeras`, `tes_numeros`, `tes_politica`, `tes_bitacora`; sin concesión por rol (solo Admin); `requireTenantTes` sin fallback a `contabilidad:editar` | `permisos-shared.ts`, `permisos-catalogo.ts`, `tenant.ts` |
| API | `/api/empresas/[slug]/contabilidad/tesoreria/{cuentas,chequeras,numeros,politica,eventos}` | `src/app/api/.../tesoreria/**`, `http.ts` |

## Aislamiento por empresa y entidad

Toda consulta y escritura filtra `(empresa_id, entidad_id)`; las claves foráneas son compuestas (una chequera no puede apuntar a la cuenta bancaria de otra entidad: el motor lo rechaza). La empresa y el usuario salen de la sesión del servidor; el único dato del cliente es la entidad pedida, validada contra la empresa de la sesión. La autorización fiscal B1 por entidad **no se usó** porque A+B1 sigue **NO APROBADO**: cuando Codex la cierre, `proteger()` en `http.ts` es el único punto a conectar.

## Reglas de negocio pendientes (configurables o bloqueadas, no asumidas)

| Regla | Estado en T1 |
|---|---|
| Momento de numeración del cheque | Solo `AL_EMITIR`, como política **provisional de laboratorio**; sin configurar, bloquea |
| Segunda firma / monto | `NULL`, no se usa |
| Vigencia del cheque | `NULL`, no se usa |
| Segregación de funciones | `ESTRICTA` por defecto; aún no se aplica porque no hay desembolsos (T2) |
| Número de voucher | No existe aún (T3) |
| Formatos de impresión | Tabla creada, sin datos ni lógica (necesita cheque físico de muestra) |

## Verificación

| Verificación | Resultado |
|---|---|
| `tsc --noEmit` | Sin errores |
| Pruebas contra MariaDB desechable | **9/9** en 10.11.14 local (alta/duplicado/entidad ajena, política, rangos y traslape concurrente con 8 solicitudes → 1 éxito, numeración, idempotencia, **60 emisiones concurrentes sobre 40 números → 40 únicos consecutivos y 20 rechazos**, estados, restricciones del motor, historial) |
| MariaDB **11.8.9** | Job `tesoreria-mariadb` (imagen `mariadb:11.8.9`) en la corrida 49300369626 del CI: **28 pruebas en verde** (9 de base de datos + 19 HTTP). Local solo hay 10.11 |
| Pruebas HTTP y permisos | 19 HTTP + 4 de permisos (permiso por ruta, sesión como fuente de identidad, entidad inválida, errores sin SQL) |
| Interfaz | **No hay pantalla en T1**; falta el recorrido de UI (bloque T1-UI, ≈ 3 días) |

## Qué falta para cerrar T1 como entregable de producto

1. Pantalla de Tesorería (cuentas, chequeras, numeración, historial) y recorrido Playwright.
2. Conectar la autorización fiscal por entidad cuando B1 esté aprobado.
3. Triggers de inmutabilidad de `tes_eventos` (requiere privilegio TRIGGER en Hostinger; verificar en el preflight).
4. Preflight y migración real: **requiere tu autorización explícita** y no se ejecutó.

## Cambio respecto al borrador MIL-TES-01

Se agregó `tes_cheque_numeros` como única fuente del control de correlativos en T1 (el borrador lo ponía en `tes_cheques`, que depende de desembolsos). En T3 `tes_cheques` referenciará `numero_id`. También se amplió `tes_eventos.objeto` (CUENTA, POLITICA, NUMERO) y `tes_politica_entidad.numeracion_cheque`.
