# PRICESMART-CIERRE-02 — Diseño técnico: operación de PriceSmart en el sandbox de homologación (H1)

**Estado:** DISEÑO para revisión. **Sin implementar.** No autoriza cambios funcionales, SQL, merge, despliegue ni activación. Runtime `DISABLED`, interruptor OFF. Instalador del PR #709 congelado (no se toca).

Base: `main` `7f2e037b`. Hallazgo de origen: H1 de [PRICESMART-CIERRE-01](PRICESMART-CIERRE-01-AUDITORIA-INTEGRAL.md).

## 1. Problema
La bandeja de Operaciones (`obtenerBandejaPriceSmart`), «Reconocer» (`reconocerVinculacion`) y la resolución de cancelaciones (`resolverCancelacionPriceSmart`) usan `pricesmartBandejaHabilitada() = labDemoGate(process.env).ok` (`lab-demo/ops-view.ts:22`). `labDemoGate` exige las banderas de laboratorio, y el sandbox de homologación las prohíbe en dos sitios: `bundle.mjs:167` y `homologationGate` (`homologation/runtime.ts:115`, `LAB_VARIABLES_PRESENT`).

Resultado en homologación:
- la bandeja no muestra el origen PriceSmart;
- los vínculos bloqueados no se pueden reconocer;
- las cancelaciones quedan en `PENDING` sin vía de resolución.

## 2. Objetivo y no objetivos
**Objetivo.** Que Operaciones pueda **ver** y **actuar internamente** (reconocer, resolver) sobre datos de PriceSmart en el sandbox de homologación verificado, con las mismas garantías que en el laboratorio.

**No objetivos.**
- No instala el runtime, no cambia `PRICESMART_RUNTIME_MODE` ni el interruptor, y no abre rutas M2M.
- No habilita nada en producción.
- No cancela solicitudes, planes ni viajes: «resolver» sigue siendo una constancia, igual que hoy.
- No cambia el comportamiento del laboratorio.
- No toca CB2, Milenium, Canecas ni Programación más allá de reutilizar sus guardas de permisos existentes.

## 3. Principio: la existencia de tablas **no** autoriza
El KPI decide hoy con el patrón del esquema y `ER_NO_SUCH_TABLE` (`kpi-entry.ts:9-18`). **Ese criterio no se reutiliza para operar.** Para Operaciones, la ausencia de tablas solo sirve como **segunda** barrera (fallo cerrado), nunca como autorización.

## 4. Compuerta propuesta: `operacionPriceSmart`
Módulo nuevo, puro en su parte síncrona, fuera de `lab-demo/` (ver H2). Devuelve `{ ok: true; modo: 'LAB' | 'HOMOLOGACION'; sandboxId }` o `{ ok: false; motivo }`, sin valores de entorno ni mensajes de terceros. **Todas** las condiciones son obligatorias.

| # | Condición | Mecanismo (reutilizado) | Falla → |
|---|---|---|---|
| G1 | **Modo único**: exactamente uno de `labDemoGate(env).ok` o `homologationGate(env).ok` | `lab-demo/gate.ts`, `homologation/runtime.ts:115`. `homologationGate` ya exige `NOVALVION_ENV=sandbox`, `SANDBOX_ID=homolog-*`, BD en `127.0.0.1`, nombres `sandbox_api02_*` coherentes, `PRICESMART_RUNTIME_ENVIRONMENT=sandbox` y **ninguna** variable `PRICESMART_LAB_*` | `MODO_AMBIGUO` / `ENTORNO_NO_VERIFICADO` |
| G2 | **Nunca producción**: `PRICESMART_RUNTIME_ENVIRONMENT` y el entorno de los contratos (`environment.ts`) deben ser `sandbox` | `environment.ts` (`sameEnvironment`) | `PRODUCCION` |
| G3 | **Identidad de la base verificada**: el pool de la app es un pool sandbox verificado y `novalvion_environment` (fila `id=1`) coincide con `DB_NAME`, `environment='sandbox'` y `SANDBOX_ID` | `isSandboxVerifiedPool(getPool())` y la verificación por sentencia de `sandbox-db.ts:50-62` | `IDENTIDAD_BD` |
| G4 | **Tablas presentes** (`ps_api12_tms_links`, `ps_api13_link_jobs`): solo como fallo cerrado | `ER_NO_SUCH_TABLE` → deshabilitado, sin error visible | `SIN_TABLAS` |
| G5 | **Sin operación administrativa en curso** (restauración o instalación): la marca `restauracion-en-curso` existe → solo lectura | Lectura de la marca del instalador (solo lectura; el instalador no cambia) | escrituras → `OPERACION_EN_CURSO` |

El resultado se evalúa **en cada solicitud**, sin caché de proceso, para que un cambio de entorno o una restauración no deje la compuerta abierta.

## 5. Autorización del usuario y aislamiento de empresa
- **Lectura** (bandeja): la guarda existente `requireTenantProgramacionOTms(slug)`.
- **Escritura** (reconocer, resolver): la guarda existente `requireTenantProgramacion(slug, 'editar')`.
- La **empresa** sale siempre de la sesión (`guard.empresaId`), nunca del cuerpo ni de la URL. Todas las sentencias filtran por `empresa_id = ?`, como hoy (`ops-view.ts:28-35, 54`; `cancellation-resolution.ts`).
- El **usuario** de la auditoría sale de la sesión.
- **Decisión O-2 (del propietario):** reutilizar los permisos de Programación (recomendado: no amplía el modelo de roles) o crear un permiso específico de PriceSmart. Un permiso nuevo tocaría la administración de roles y requiere autorización.

## 6. Auditoría
- **Resolver cancelación**: ya registra en **la misma transacción** (`cancellation-resolution.ts:20-47`, `registrarAuditoriaTx`). Sin cambios.
- **Reconocer**: hoy hace el `UPDATE` y **después** `registrarAuditoria` fuera de la transacción (`ops-view.ts:52-56`). **Hallazgo H13**: si la auditoría falla, el reconocimiento queda sin constancia. CIERRE-02 lo pasa a una transacción con `registrarAuditoriaTx`, igual que la resolución.
- Cada registro añade el **modo** (`LAB`/`HOMOLOGACION`) y el `sandboxId`, para distinguir la evidencia del laboratorio de la de homologación.
- Una solicitud rechazada por la compuerta **no** escribe auditoría de negocio. Responde `{ enabled: false }` en lectura y `409 DESHABILITADO` en escritura, igual que hoy.

## 7. Protecciones vigentes del runtime
| Protección | Relación con CIERRE-02 |
|---|---|
| `PRICESMART_RUNTIME_MODE` / `installControlledRuntime` | **No se modifica ni se consulta para autorizar.** Operar sobre datos ya recibidos no instala el runtime ni acepta tráfico de PriceSmart |
| Interruptor (`fileKillSwitch`) | Detiene la **entrada** de tráfico. **Decisión O-1** (abajo) |
| Rutas M2M `503 DISABLED` | Sin cambios |
| Cuentas de BD (app, worker, monitor) | Se usa la cuenta de la **app** con sus privilegios actuales: `UPDATE` de columnas acotadas en `ps_api12_tms_links` (`bundle.mjs:40`). Verificado en el repositorio: también tiene `UPDATE(… ack_by, ack_at …)` en `ps_api13_link_jobs` (`bundle.mjs:41`) e `INSERT` en `auditoria` (`bundle.mjs:46`). **No hace falta ampliar privilegios.** Si la prueba E2E mostrara lo contrario, se detiene y se pide autorización, porque cambiar privilegios toca `bundle.mjs` (aprovisionamiento del PR #709) |
| Proveedores sintéticos | Sin relación: CIERRE-02 no resuelve proveedores |

**Decisión O-1 (del propietario).** Con el interruptor OFF o el runtime `DISABLED`, ¿Operaciones puede seguir reconociendo y resolviendo lo ya recibido?
- **Recomendado: sí.** Es trabajo interno sobre datos existentes y es justo lo que se necesita durante un incidente.
- La alternativa es limitarlo a solo lectura mientras el interruptor esté OFF.

## 8. Cambios previstos (para el PR, no ahora)
| Archivo | Cambio |
|---|---|
| Nuevo `src/lib/integrations/pricesmart/operacion/gate.ts` (nombre a confirmar) | Compuerta §4 |
| `lab-demo/ops-view.ts` | Usar la compuerta nueva; reconocimiento transaccional (H13); modo y `sandboxId` en la auditoría |
| `lab-demo/cancellation-resolution.ts` | Recibir el modo y el `sandboxId` para la auditoría (sin cambiar las reglas) |
| Rutas `tms/solicitudes-clientes/pricesmart/{route,reconocer,cancelacion}` | Sin cambios de guarda; solo propagan el resultado |
| `docs/integraciones/pricesmart/sandbox-preparacion/README.md` y `cierre-operativo/README.md` | Alinear con el comportamiento real |
| **No se tocan** | `homologation/runtime.ts` y `boot.ts` (salvo exportar lo que ya es público), `bundle.mjs`, `provision.mjs`, `infra/pricesmart-sandbox/host/**`, `kpi-entry.ts` |

El traslado del código de `lab-demo/` a un módulo neutral (H2) va **después**, en CIERRE-03, para no mezclar un movimiento de archivos con un cambio de comportamiento.

## 9. Pruebas requeridas
**Unitarias (matriz de la compuerta):**
- solo laboratorio, solo homologación, ambos (ambiguo), ninguno;
- `production` en cualquier variable de entorno;
- `SANDBOX_ID` no `homolog-*`, BD fuera de loopback, nombres incoherentes;
- pool no verificado, `novalvion_environment` distinto;
- sin tablas;
- marca de restauración (lectura sí, escritura no).

**E2E con MariaDB 11.8.9, en modo homologación** (arnés `homologation-runtime`, sin banderas de laboratorio):
- bandeja visible;
- «Reconocer» con auditoría en la misma transacción;
- resolver `EXECUTED` / `NOT_EXECUTED` con nota;
- otra empresa → `NO_ENCONTRADA`;
- usuario sin permiso → 403;
- con el interruptor OFF, según la decisión O-1.

**Regresión:** `CR.1–CR.6`, `NM.*`, `DEMO.*` en modo laboratorio, idénticos.

**Negativas:** cualquier variable `PRICESMART_LAB_*` en homologación → cerrado; esquema sin el patrón → cerrado; un proceso de producción (sin `NOVALVION_ENV=sandbox`) → `{enabled:false}` sin consultar nada de PriceSmart.

**Estáticas:** la compuerta no importa `lab-crypto`, `composition` ni `autoinstall`; ninguna ruta llama a `labDemoGate` directamente.

**Prueba manual (laboratorio L2):** la UI de la bandeja en modo homologación.

## 10. Criterios de aceptación
1. En el sandbox de homologación verificado, Operaciones ve la bandeja PriceSmart, reconoce y resuelve, con auditoría transaccional que incluye el modo y el sandbox.
2. En producción y en cualquier entorno no verificado: `{enabled:false}` / `DESHABILITADO`, sin consultas a tablas de PriceSmart.
3. El laboratorio se comporta igual que hoy.
4. Ninguna bandera de laboratorio es necesaria ni aceptada en homologación.
5. Sin cambios en el instalador, el aprovisionamiento, los privilegios ni el runtime.
6. CI de PriceSmart en verde (unitarias + E2E) y `tsc --noEmit` limpio.

## 11. Riesgos
| Riesgo | Mitigación |
|---|---|
| Abrir por error la operación en producción | G1 + G2 + G3, todas obligatorias; prueba negativa en el CI |
| Privilegios de la app insuficientes en el sandbox | Concedidos según `bundle.mjs:40-46`; la prueba E2E en modo homologación lo confirma con la cuenta real. Si fallara: detenerse y pedir autorización |
| Confusión de evidencias laboratorio/homologación | Modo y `sandboxId` en la auditoría |
| Doble mecanismo (laboratorio y homologación) divergente | Una sola compuerta con dos modos y las mismas funciones de negocio |
