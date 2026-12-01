# D-INT-1 — Propuesta: cifrado con clave local para el sandbox de homologación (solo datos sintéticos)

**Estado:** PROPUESTA DOCUMENTAL para decisión del propietario. **No implementada.** No cambia código, instalador, aprovisionamiento ni runtime. Runtime `DISABLED`, interruptor OFF.

**Qué decide.** Si el sandbox de homologación puede cifrar las cargas de PriceSmart con una **clave maestra local custodiada** en lugar de un KMS/HSM. Hoy `REVIEWED_KMS_ADAPTERS` está vacío (`kms-provider-selection.ts:15`), por lo que el runtime no puede instalarse sin un KMS (H7 de [CIERRE-01](PRICESMART-CIERRE-01-AUDITORIA-INTEGRAL.md)).

**Qué no decide.** Nada de producción: producción sigue exigiendo un KMS/HSM revisado. No sustituye a D02 ni a D06, y no autoriza exponer ni activar nada.

## 1. Alcance estricto
| Permitido | Prohibido |
|---|---|
| Sandbox de homologación verificado (`homologationGate`: `NOVALVION_ENV=sandbox`, `SANDBOX_ID=homolog-*`, BD en loopback, nombres `sandbox_api02_*`) | Cualquier entorno `production`, el hosting de producción (Hostinger) y cualquier base que no sea `sandbox_api02_*` |
| Destino de clave **`LAB`** (prefijo de referencia `lab.`), el que ya existe en `provider-cipher.ts` | Destino `PRODUCTION` (prefijo `prod.`) |
| Datos **sintéticos o de prueba** acordados por escrito con PriceSmart | Datos reales de clientes, socios o personas |

**Límite honesto.** El código **no puede demostrar** que un dato es sintético. Esa garantía es organizativa: acuerdo escrito con PriceSmart, credenciales de prueba emitidas solo para el sandbox y purga al cerrar. La separación técnica garantiza que la clave local **no puede** usarse fuera del sandbox ni con destino `PRODUCTION`. Si se detectaran datos reales en el sandbox: se detiene el runtime (interruptor OFF), se purga y la propuesta queda sin efecto.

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
  3. **Re-envolver** las DEK existentes; `provider-cipher.ts` ya documenta el re-envoltorio sin descifrar la carga.
  4. Verificar que ninguna fila usa la versión anterior.
  5. Retirarla y destruirla, dejando constancia.
- Se valida con la prueba de conformidad y con una prueba de lectura de órdenes anteriores a la rotación.

## 6. Respaldo y recuperación
- Los respaldos del PR #709 (age + HMAC) contienen la base con las cargas **cifradas**. **Sin la KEK no se pueden leer.** Por eso la KEK entra en el inventario de custodia de la recuperación ante desastre, como tercera clave junto a la age y la HMAC.
- Recuperación en un servidor nuevo: restaurar el respaldo (`--servidor-nuevo`), instalar las versiones de la KEK custodiadas, comprobar con la prueba de conformidad y con la lectura de una orden de control.
- Esto **amplía el procedimiento** de `sandbox-instalador/README.md` y `PRIMERA-INSTALACION.md`: requiere autorización, porque es documentación del instalador congelado.
- Pérdida de la KEK sin copia: las cargas cifradas quedan irrecuperables. Aceptable solo porque los datos son sintéticos. Se documenta como riesgo asumido.

## 7. Retención y purga
Al cerrar la homologación: purgar órdenes, eventos y cargas del sandbox, retirar todas las versiones de la KEK y registrar la destrucción. Si la homologación se reanuda, se empieza con claves nuevas.

## 8. Riesgos
| Riesgo | Valoración | Mitigación |
|---|---|---|
| Root del host puede leer la KEK y la base | Igual que el resto de los secretos del sandbox | Aceptable solo con datos sintéticos (§1) |
| Uso accidental en producción | Bajo con los controles de §3 | Pruebas estáticas y de selección en CI |
| Llegada de datos reales | Organizativo | Acuerdo escrito, credenciales de prueba, procedimiento de detención y purga |
| Pérdida de la KEK | Datos sintéticos irrecuperables | Custodia separada; prueba de recuperación |
| Deriva respecto de un futuro KMS | Baja | El mismo contrato `ExternalKeyProvider`; el KMS real sustituye al adaptador sin cambiar el formato |

## 9. Decisiones solicitadas al propietario
1. ¿Se aprueba el concepto (clave local, destino `LAB`, solo datos sintéticos) para el sandbox de homologación?
2. Custodios de la KEK y lugar de la custodia, separado de las claves age y HMAC.
3. Periodicidad de rotación (propuesta: por ciclo y como máximo 90 días).
4. Autorización para modificar la unidad o el aprovisionamiento del sandbox (`LoadCredential=`) y su documentación cuando se implemente. Afecta al instalador congelado.
5. Política de retención y purga al cerrar la homologación.

Si se aprueba, la implementación sería un PR propio (**CIERRE-06**, después de CIERRE-02), con su revisión de seguridad y sin activar nada.
