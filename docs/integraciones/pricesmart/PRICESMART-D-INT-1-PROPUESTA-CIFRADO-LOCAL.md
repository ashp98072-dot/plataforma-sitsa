# D-INT-1 — Propuesta: cifrado con clave local para el sandbox de homologación (solo datos sintéticos)

**Estado:** **APROBADA CONCEPTUALMENTE** por el propietario el 2026-12-01 (cifrado local solo para datos sintéticos). **Implementación NO autorizada todavía.** No cambia código, instalador, aprovisionamiento ni runtime. Runtime `DISABLED`, interruptor OFF.

**Revisión 2 (2026-12-01).** La rotación conserva las versiones de clave mientras existan respaldos recuperables que dependan de ellas (§5). Los datos reales recibidos por accidente siguen un procedimiento de **gestión de incidentes autorizado**, nunca una purga automática (§7).

**Qué decide.** Si el sandbox de homologación puede cifrar las cargas de PriceSmart con una **clave maestra local custodiada** en lugar de un KMS/HSM. Hoy `REVIEWED_KMS_ADAPTERS` está vacío (`kms-provider-selection.ts:15`), por lo que el runtime no puede instalarse sin un KMS (H7 de [CIERRE-01](PRICESMART-CIERRE-01-AUDITORIA-INTEGRAL.md)).

**Qué no decide.** Nada de producción: producción sigue exigiendo un KMS/HSM revisado. No sustituye a D02 ni a D06, y no autoriza exponer ni activar nada.

## 1. Alcance estricto
| Permitido | Prohibido |
|---|---|
| Sandbox de homologación verificado (`homologationGate`: `NOVALVION_ENV=sandbox`, `SANDBOX_ID=homolog-*`, BD en loopback, nombres `sandbox_api02_*`) | Cualquier entorno `production`, el hosting de producción (Hostinger) y cualquier base que no sea `sandbox_api02_*` |
| Destino de clave **`LAB`** (prefijo de referencia `lab.`), el que ya existe en `provider-cipher.ts` | Destino `PRODUCTION` (prefijo `prod.`) |
| Datos **sintéticos o de prueba** acordados por escrito con PriceSmart | Datos reales de clientes, socios o personas |

**Límite honesto.** El código **no puede demostrar** que un dato es sintético. Esa garantía es organizativa: acuerdo escrito con PriceSmart, credenciales de prueba emitidas solo para el sandbox y retirada controlada al cerrar. La separación técnica garantiza que la clave local **no puede** usarse fuera del sandbox ni con destino `PRODUCTION`. Si se detectaran datos reales en el sandbox, se activa el **procedimiento de incidente** de §7.2: contención inmediata (interruptor OFF) y, después, decisiones autorizadas. **Nunca** una purga automática. Mientras el incidente no se cierre, la base del cifrado local queda en entredicho.

## 2. Diseño propuesto
**Encaje.** Se reutiliza el cifrado de sobre existente (`createProviderCipher`, `provider-cipher.ts:90`): cada carga lleva una clave de datos (DEK) aleatoria AES-256-GCM, y solo se guarda la DEK envuelta. Se añade **un** proveedor `ExternalKeyProvider` con `target: 'LAB'` cuya clave maestra (KEK) es un archivo local.
- `currentKeyReference()` → `lab.homolog-<n>.k<versión>`.
- `wrapKey` / `unwrapKey` → AES-256-GCM con la KEK de esa versión y el `aad` recibido; falla con una referencia desconocida o retirada, o con otro `aad`.

**Registro revisado.**
- La entrada se declara solo para `targets: ['LAB']`.
- La selección se rechaza si `homologationGate(env)` no es `ok` o si el entorno de los contratos no es `sandbox`.
- Una prueba estática impide registrarlo para `PRODUCTION`.
- El adaptador debe pasar el kit `kms-client-conformance.ts`: `ROUNDTRIP`, `NO_PLAINTEXT_IN_CIPHERTEXT`, `NON_DETERMINISTIC`, `CONTEXT_BINDING`, `ALIAS_BINDING` y cancelación.

**Lo que esto no cambia.** Los proveedores sintéticos de prueba (`homologation/synthetic-providers.ts`) siguen siendo solo para pruebas locales y rechazados en `next start`. Este proveedor es distinto: un adaptador **revisado** con material de clave real del sandbox, no una clave de prueba.

## 3. Separación de producción (controles acumulativos)
1. Destino `LAB` con prefijo `lab.`: `provider-cipher.ts` rechaza referencias de otro destino.
2. `homologationGate` obligatorio al seleccionarlo.
3. Entorno de contratos `sandbox` (`environment.ts`) y separación de identidades de BD (`database-identity.ts`).
4. `production-preflight.ts` y `kms-provider-selection.ts` no aceptan un adaptador LAB para `PRODUCTION` (prueba existente que se amplía).
5. La KEK solo existe en el host del sandbox; nunca en el repositorio, en Hostinger ni en variables de entorno de despliegue.

## 4. Gestión de claves
| Aspecto | Propuesta |
|---|---|
| Generación | 32 bytes de `openssl rand` **en el host del sandbox**, por el operador, una por versión. Nunca en el repositorio ni por chat |
| Almacenamiento | Archivo por versión bajo `/etc/pricesmart-sandbox/` (`root`, 0600). Se entrega al proceso con `LoadCredential=` de systemd, para que la cuenta de la app no lo lea del disco. **Requiere cambiar la unidad o el aprovisionamiento (PR #709 congelado): necesita autorización expresa** |
| Custodia | Copia fuera del servidor, **separada** de la clave age de los respaldos y de la clave HMAC de procedencia: dos custodias independientes, igual que pide el informe del laboratorio local |
| Acceso | Solo el operador del sandbox. Sin acceso de PriceSmart ni del personal de producción |
| Registro | Versión vigente, fechas de creación, rotación y retiro en el inventario del sandbox (sin el material) |

## 5. Rotación
- **Periodicidad:** al iniciar cada ciclo de homologación y, como máximo, cada 90 días (**valor a confirmar**). Inmediata ante sospecha de exposición.
- **Procedimiento:**
  1. Crear la versión `k<n+1>` y marcarla vigente.
  2. Las versiones anteriores quedan solo para desenvolver (`allowedAliases`).
  3. **Re-envolver** las DEK existentes de la base **activa**; `provider-cipher.ts` ya documenta el re-envoltorio sin descifrar la carga.
  4. Verificar que ninguna fila de la base activa usa la versión anterior. La versión pasa entonces a **«solo recuperación»**: no envuelve ni se usa en la base activa, pero **se conserva** (en el host y en la custodia).
  5. **Retención por dependencia de respaldos.** Una versión solo puede destruirse cuando **ningún respaldo recuperable** depende de ella. El re-envoltorio no alcanza a los respaldos ya tomados: siguen conteniendo DEK envueltas con las versiones vigentes en su fecha.
     - **Inventario de dependencias:** cada respaldo registra (en su manifiesto o en el inventario del sandbox) las versiones de KEK que referencian sus filas. Se registran referencias, nunca material de clave.
     - **Regla de destrucción:** se destruye la versión `k<x>` solo si todos los respaldos que la referencian ya caducaron según la política de retención **y** fueron eliminados de **todas** las ubicaciones: local, exportación y custodia externa.
     - **Antes de destruir:** comprobar con una restauración de prueba que el respaldo más antiguo **conservado** se lee con las versiones restantes.
     - **Constancia:** fecha, versión, respaldos que dependían de ella y quién autorizó.
  6. Ante duda sobre si un respaldo sigue existiendo, la versión **se conserva**.
- Se valida con la prueba de conformidad, con una prueba de lectura de órdenes anteriores a la rotación y con la restauración de un respaldo anterior a la rotación.

## 6. Respaldo y recuperación
- Los respaldos del PR #709 (age + HMAC) contienen la base con las cargas **cifradas**. **Sin la KEK no se pueden leer.** Por eso la KEK entra en el inventario de custodia de la recuperación ante desastre, como tercera clave junto a la age y la HMAC.
- Recuperación en un servidor nuevo: restaurar el respaldo (`--servidor-nuevo`), instalar **todas las versiones de la KEK que ese respaldo referencia** (incluidas las que están en «solo recuperación»), comprobar con la prueba de conformidad y con la lectura de una orden de control.
- Esto **amplía el procedimiento** de `sandbox-instalador/README.md` y `PRIMERA-INSTALACION.md`: requiere autorización, porque es documentación del instalador congelado.
- Pérdida de la KEK sin copia: las cargas cifradas quedan irrecuperables. Aceptable solo porque los datos son sintéticos. Se documenta como riesgo asumido.

## 7. Retención, cierre e incidentes

### 7.1 Cierre ordinario de la homologación (solo datos sintéticos)
Retirada **planificada y autorizada**, no automática:
1. Aprobación del cierre por el responsable.
2. Decidir qué respaldos se conservan como evidencia y por cuánto tiempo.
3. Retirar órdenes, eventos y cargas del sandbox con el procedimiento autorizado.
4. Destruir las versiones de la KEK solo según la regla de §5, paso 5: ningún respaldo conservado depende de ellas.
5. Registrar cada paso.

Si la homologación se reanuda, se empieza con claves nuevas.

### 7.2 Datos reales recibidos por accidente: gestión de incidentes
Un dato real en el sandbox es un **incidente de seguridad y privacidad**. **No** se purga automáticamente ni se borra por iniciativa del operador: borrar sin autorización destruye evidencia y puede incumplir obligaciones de notificación o de conservación.
1. **Contención inmediata** (sin borrar nada): interruptor OFF, revocar la credencial de PriceSmart afectada y suspender las exportaciones de respaldos.
2. **Registro del incidente:** hora de detección, quién detectó, alcance estimado (órdenes y respaldos afectados, por referencia y sin copiar los datos) y acciones de contención.
3. **Escalamiento** al responsable de seguridad y privacidad y al responsable de la relación con PriceSmart. Ellos deciden las obligaciones de notificación (a PriceSmart y a quien corresponda).
4. **Decisión autorizada** sobre los datos: conservación como evidencia, eliminación del sandbox **y de los respaldos que los contengan**, y si las versiones de KEK implicadas se conservan o se destruyen. Cada eliminación la ejecuta y verifica una persona autorizada y queda registrada.
5. **Cierre del incidente:** causa (contrato, credencial o error de envío), corrección acordada con PriceSmart y condición para reanudar. Hasta el cierre, el cifrado local deja de considerarse adecuado para ese sandbox.

El procedimiento detallado (responsables, plazos y canal) es una **decisión organizativa pendiente** (decisión 5 de §9). Esta propuesta no lo define en su nombre.

## 8. Riesgos
| Riesgo | Valoración | Mitigación |
|---|---|---|
| Root del host puede leer la KEK y la base | Igual que el resto de los secretos del sandbox | Aceptable solo con datos sintéticos (§1) |
| Uso accidental en producción | Bajo con los controles de §3 | Pruebas estáticas y de selección en CI |
| Llegada de datos reales | Organizativo | Acuerdo escrito, credenciales de prueba y gestión de incidentes autorizada (§7.2); nunca purga automática |
| Pérdida de la KEK | Datos sintéticos irrecuperables | Custodia separada; prueba de recuperación |
| Destrucción prematura de una versión de KEK | Respaldos conservados ilegibles | Retención por dependencia de respaldos y restauración de prueba antes de destruir (§5, paso 5) |
| Deriva respecto de un futuro KMS | Baja | El mismo contrato `ExternalKeyProvider`; el KMS real sustituye al adaptador sin cambiar el formato |

## 9. Decisiones solicitadas al propietario
1. ~~¿Se aprueba el concepto?~~ **Aprobado conceptualmente (2026-12-01).** La implementación no está autorizada.
2. Custodios de la KEK y lugar de la custodia, separado de las claves age y HMAC.
3. Periodicidad de rotación (propuesta: por ciclo y como máximo 90 días) y retención de respaldos, que determina cuánto se conservan las versiones en «solo recuperación».
4. Autorización para modificar la unidad o el aprovisionamiento del sandbox (`LoadCredential=`) y su documentación cuando se implemente. Afecta al instalador congelado.
5. Procedimiento de gestión de incidentes (responsables, plazos, canal de escalamiento) y política de cierre ordinario de la homologación.

Cuando se autorice, la implementación será un PR propio (**CIERRE-06**, después de CIERRE-02), con su revisión de seguridad y sin activar nada.
