# PRICESMART-CIERRE-02 — Diseño: indicador de restauración para la aplicación (revisión 2)

**Estado:**
- **Lado aplicación:** implementado en el PR #715. Lee el indicador con fallo cerrado.
- **Lado instalador:** ampliación puntual **autorizada** (2026-12-01) una vez aprobados el diseño y el CI de #715. Se hace en un **PR Draft independiente**, limitado al indicador de restauración. No toca el firewall, los respaldos, las cuentas SQL ni las dependencias.

Mientras el instalador no publique el indicador, las **escrituras** de Operaciones quedan **bloqueadas** en el host real y la lectura funciona. **CIERRE-02 no está funcionalmente completo en el host real** hasta que ese PR se integre.

**Revisión 2.** Resuelve las observaciones de la auditoría independiente:
- **H15:** la revalidación previa al COMMIT no basta por sí sola.
- **H16:** riesgo de interbloqueo entre el cerrojo, `systemctl start` y la reconciliación.
- `fsync` y orden de publicación.
- Reconciliación nunca `LIBRE` con un estado incompleto.
- Directorio privado en 0700.

> **Revisión 3 (en curso):** la auditoría independiente pidió demostrar que no pueden abrirse sesiones **nuevas** durante la importación (H15), comprobar la durabilidad efectiva de MariaDB y probar la interacción real de arranque, reconciliación y `flock`. Las propuestas están en [PRICESMART-CIERRE-02-DIAGNOSTICO-PRIVILEGIOS.md](PRICESMART-CIERRE-02-DIAGNOSTICO-PRIVILEGIOS.md) §5–§7. El PR del instalador queda **en pausa** hasta su autorización.

## 1. Problema
- La fuente de verdad de una restauración es la marca **privada** `/var/lib/pricesmart-sandbox-instalador/restauracion-en-curso` (`instalar.sh:49, 680, 693`). Su directorio es de root con permisos **0700, que se mantienen**.
- La app corre como `pricesmart-sandbox` y no puede consultar esa marca. La **ausencia** de una marca no prueba nada.
- Por eso la app exige un **indicador público positivo** controlado por root, en una ruta fija. `PRICESMART_INSTALLER_STATE_DIR` se eliminó.

## 2. Especificación del indicador (sin cambios)
| Elemento | Valor |
|---|---|
| Directorio | `/var/lib/pricesmart-sandbox-estado`, `root:root`, **0755**, aparte del privado |
| Archivo | `restauracion`, `root:root`, **0644**, `nlink = 1`, ≤ 256 bytes |
| Contenido | `ESTADO=LIBRE|EN_CURSO` y `GENERACION=<1–12 dígitos>`, en ese orden y nada más |
| Generación | Monótona: `max(anterior + 1, segundos_epoch)`. Si la anterior no se puede leer, `segundos_epoch` |

**Lectura en la app (implementada, `operacion/indicador-restauracion.ts`).** Solo Linux y ruta fija. La cadena `/`, `/var`, `/var/lib` y el directorio debe estar formada por directorios reales de root sin escritura ajena. El archivo se abre con `O_NOFOLLOW` y se valida con `fstat` del mismo descriptor, con formato exacto. Cualquier otra cosa → **INCIERTO** → escritura bloqueada.

## 3. Persistencia: escritura duradera y orden
**Publicación atómica y duradera** (función `publicar_indicador`, siempre con el cerrojo tomado):
1. `install -d -o root -g root -m 0755` del directorio público.
2. Escribir `.nuevo` con `umask 022`, `chown root:root`, `chmod 0644`.
3. `sync .nuevo`: `fsync` del contenido.
4. `mv -f .nuevo restauracion` (`rename` atómico).
5. `sync <directorio>`: `fsync` del directorio, para que el `rename` sobreviva a un corte.
6. Releer y validar con las mismas reglas que la app; si no coincide → error.

**Marca privada duradera.** Directorio privado 0700, sin cambios.
- **Crear:** `date > marca`, `sync marca` y `sync <dir privado>`.
- **Retirar:** `rm` y luego `sync <dir privado>`.

**Cargas duraderas antes de retirar la marca.** Tras `rsync` y `chown`, `sync -f "$SBX/uploads"` (`syncfs` del sistema de archivos de las cargas). La base de datos ya es duradera: MariaDB confirma la importación con InnoDB.

### Secuencia de `restaurar`
Los pasos nuevos están en **negrita**; lo demás ya existe y no cambia.

| # | Paso | Si se corta aquí (SIGKILL o corte de energía) |
|---|---|---|
| 0 | Validación completa del respaldo (sin cambios) | Nada cambió |
| 1 | **Publicar `EN_CURSO`** (gen + 1, duradero) | `EN_CURSO` sin marca: escrituras bloqueadas. La reconciliación (§5) publica `LIBRE`, correcto porque la base y las cargas no se tocaron |
| 2 | Crear la marca privada (**ahora duradera**) | `EN_CURSO` + marca: la app no arranca (`ConditionPathExists`) y la reconciliación mantiene `EN_CURSO`. Repetir `restaurar` |
| 3 | `systemctl stop pricesmart-sandbox` (sin cambios) | Igual que 2 |
| 4 | **Coordinación de sesiones** (§4): cero sesiones de la app y del worker en MariaDB | Igual que 2 |
| 5–6 | Importación, privilegios y cargas (sin cambios) | Igual que 2 |
| 7 | **`sync -f` de las cargas** | Igual que 2 |
| 8 | **Re-verificar cero sesiones** de la app y del worker (nadie escribió durante la importación) | Igual que 2 |
| 9 | Retirar la marca (**ahora duradero**) | `EN_CURSO` sin marca, restauración **completa** y duradera: la reconciliación publica `LIBRE`, correcto |
| 10 | **Publicar `LIBRE`** (gen + 1, duradero) | Consistente |
| 11 | `systemctl start` y `esperar_app` (sin cambios) | La app arranca con `LIBRE` |

Si `restaurar` falla en 1–8, se detiene con la marca puesta, o con `EN_CURSO` si falla antes de crearla. Nunca publica `LIBRE` en una ruta de error.

## 4. H15: ninguna escritura de la app durante la importación
La revalidación dentro de la transacción (implementada en #715) reduce la ventana, pero **no se asume** que un COMMIT dure microsegundos. La garantía no depende de ella: **la importación solo empieza cuando el servidor no tiene ninguna sesión de la app ni del worker**.
1. **Paso 1 (`EN_CURSO`).** Las solicitudes nuevas se rechazan en la compuerta. Las transacciones abiertas fallan su revalidación y se revierten.
2. **Paso 3 (`systemctl stop`).** El proceso de la app (que también contiene el worker de la outbox) termina. systemd espera a que salga, y lo mata tras `TimeoutStopSec`. Con la marca presente, la unidad **no puede volver a arrancar**: `ConditionPathExists`, también tras un reinicio.
3. **Paso 4 (coordinación en el servidor).** Hay que cubrir un COMMIT que el servidor aún esté procesando, o una sesión huérfana de un cliente muerto (riesgo ya reproducido en el PR #709 con las cuentas administrativas):
   - Esperar hasta `PS_HOST_ESPERA_SESIONES_APP_S` (por omisión 30 s) a que `information_schema.PROCESSLIST` no tenga sesiones de `$SCHEMA` (app) ni de `sandbox_api02_homolog_w$N` (worker).
   - Las que queden se cierran con `KILL CONNECTION`. MariaDB revierte lo no confirmado; un COMMIT ya en curso termina **atómicamente** antes de cerrar.
   - Se **re-verifica cero**. Si no se logra, `restaurar` **falla** con la marca puesta, sin importar nada.
4. **Paso 8.** Tras la importación y las cargas se vuelve a exigir cero sesiones. Así se prueba que nadie se conectó con esas cuentas durante la importación.

**Lo que queda fuera del modelo.** Un proceso **distinto** de la app que use las credenciales de la app. Esas credenciales solo están en `runtime.env` (root 0600), y el diseño no cambia cuentas SQL (no se bloquea la cuenta de la app). El paso 8 lo **detectaría** y haría fallar la restauración.

**Resultado.** Toda escritura de la app es **anterior** a la importación, que la sobrescribe junto con su auditoría (estado consistente), o **no existe**, porque se revirtió. No hay escrituras concurrentes con la importación.

## 5. H16: reconciliación sin interbloqueo
**Descartado:** `ExecStartPre` en la unidad de la app. `restaurar` tiene el cerrojo y llama a `systemctl start`. Si la unidad ejecutara un `ExecStartPre` que pidiera el mismo cerrojo, `systemctl start` esperaría a un proceso que a su vez espera a `systemctl start`.

**Diseño:**
| Contexto | Quién reconcilia o publica | Cerrojo |
|---|---|---|
| `instalar` (`fase_servicios`) | Llamada **directa** a la función, en el mismo proceso que ya tiene el cerrojo | Ya tomado (sin recursión) |
| `restaurar` | Llamadas directas en los pasos 1 y 10 | Ya tomado |
| Arranque del sistema | Unidad nueva `pricesmart-sandbox-indicador.service` (`oneshot`): `After=local-fs.target`, `Before=pricesmart-sandbox.service`, `WantedBy=multi-user.target`. Ejecuta `instalar.sh reconciliar-indicador` | La toma con espera acotada (`PS_HOST_ESPERA_CERROJO=30`). Si no la obtiene, **falla sin publicar nada** |
| Unidad de la app | **Sin** `Wants`, `Requires` ni `ExecStartPre` hacia la unidad del indicador. Solo la ordena `Before=` en el arranque | — |
| Operador | `instalar.sh reconciliar-indicador` (subcomando con cerrojo) | Como cualquier operación |

**Sin interbloqueo.**
- `systemctl start pricesmart-sandbox` dentro de `restaurar` no arrastra la unidad del indicador: no hay dependencia, y `Before=` solo ordena unidades que ya forman parte de la misma transacción.
- En el arranque, el cerrojo está libre porque vive en `/run`.
- Un indicador sin reconciliar nunca es peligroso:
  - si es `EN_CURSO`, solo bloquea;
  - si es `LIBRE` con la marca presente, la app no puede arrancar (`ConditionPathExists`) y nadie escribe.

**Reconciliación: cuándo publica `LIBRE` (req. 4).** Solo si se cumplen **todas** estas condiciones:
1. Tiene el cerrojo, es decir, no hay ninguna operación en curso.
2. El directorio privado existe, es un directorio real de root y conserva **0700**.
3. La marca **no** existe: `stat` devuelve `ENOENT`. Cualquier otro error cuenta como estado desconocido.

En cualquier otro caso publica **`EN_CURSO`**, o no publica nada si no tiene el cerrojo, y termina con error y mensaje. El indicador público **nunca** es una entrada: solo se reutiliza su generación.

## 6. Postcheck, monitoreo y compatibilidad
- **`postcheck`:** nueva comprobación `INDICADOR_RESTAURACION_COHERENTE`:
  - el indicador existe con dueño, permisos y formato válidos;
  - `LIBRE` ⇔ sin marca;
  - el directorio privado sigue en 0700;
  - `pricesmart-sandbox-indicador.service` está habilitada.

  Con una operación en curso informa sin fallar, como `SIN_OPERACION_EN_CURSO`.
- **Monitoreo:** alerta `indicador_restauracion_incoherente`, sin falsos positivos con el cerrojo tomado.
- **Compatibilidad:**
  - **App de #715 con el instalador anterior:** escrituras bloqueadas.
  - **Instalador nuevo con una app anterior:** sin efecto.
  - **Reinstalación:** idempotente; crea el directorio y la unidad y publica según la marca.

## 7. Archivos afectados (PR del instalador)
| Archivo | Cambio |
|---|---|
| `infra/pricesmart-sandbox/host/instalar.sh` | `publicar_indicador`, `reconciliar_indicador` (+ subcomando con cerrojo), `marca_crear` / `marca_retirar` duraderas, `sesiones_app` + `esperar_sin_sesiones_app`. Pasos 1, 4, 7, 8 y 10 en `restaurar`. Publicación e instalación de la unidad en `fase_servicios`. Comprobación en `postcheck` |
| `infra/pricesmart-sandbox/host/systemd/pricesmart-sandbox-indicador.service` | Unidad nueva (§5) |
| `infra/pricesmart-sandbox/host/monitoreo.mjs` | Alerta `indicador_restauracion_incoherente` |
| `infra/pricesmart-sandbox/host/pruebas/indicador.sh` (nuevo) + workflow | Pruebas focalizadas (§8) |
| `src/lib/integrations/pricesmart/homologation/instalador-host.test.ts` | Aserciones estáticas del orden y de la ausencia de `ExecStartPre` |
| `docs/integraciones/pricesmart/sandbox-instalador/*` | Procedimiento y evidencias |

**No cambian:** firewall, respaldos, cuentas SQL y privilegios, dependencias (`sync`, `mv`, `install` y `flock` ya están), los permisos 0700 del directorio privado y `ConditionPathExists`.

## 8. Pruebas focalizadas del PR del instalador (CI x86-64 y ARM64)
1. Tras instalar: indicador `LIBRE` (root, 0644; directorio 0755), directorio privado **0700**, unidad habilitada, `postcheck` limpio.
2. Lectura del indicador con el **mismo lector que la app** (Node sobre el archivo real).
3. **Restauración pausada** (`PS_HOST_PAUSA_RESTAURACION`):
   - durante la pausa: `EN_CURSO`, marca presente, app inactiva y **cero sesiones** de la app y del worker;
   - `systemctl start pricesmart-sandbox` no arranca;
   - `reconciliar-indicador` y la unidad del indicador **no** publican `LIBRE` y **no** se bloquean indefinidamente (H16).
4. **H15:** una sesión con la cuenta de la app mantiene una transacción abierta (`UPDATE` + `SLEEP`) cuando empieza la restauración. `restaurar` la cierra, la importación ocurre con cero sesiones, el `UPDATE` no queda y la restauración termina en `LIBRE`.
5. **Interrupción:** `kill -9` de `restaurar` durante la pausa → `EN_CURSO` + marca. La reconciliación mantiene `EN_CURSO`; repetir `restaurar` lleva a `LIBRE`.
6. **Estados de la tabla de §3**, creados a mano, y reconciliación:
   - `EN_CURSO` sin marca → `LIBRE`;
   - `LIBRE` con marca → `EN_CURSO`;
   - directorio privado con permisos alterados, o marca ilegible → `EN_CURSO` y error;
   - indicador corrupto, enlace o dueño ajeno → republicado desde la marca.
7. **Reinicio simulado** (`systemctl start` de la unidad del indicador tras `daemon-reexec`) con marca y sin marca.
8. Regresión focalizada: respaldo y restauración completos (ya existentes), con el indicador al final en `LIBRE`.
