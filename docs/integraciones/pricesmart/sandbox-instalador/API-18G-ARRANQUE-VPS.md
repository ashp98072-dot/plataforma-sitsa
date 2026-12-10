# PRICESMART API-18G — corrección del arranque real del VPS (H01 y H02)

Corrección **excepcional** originada en la primera instalación real (Hostinger KVM 2, Ubuntu 24.04.5, MariaDB 11.8.9, Node v22.23.5, SHA instalado `b0b59eb3e7db2a683cd867f67e5a76cda01404fb`, postcheck inicial 39/39). No reabre el desarrollo funcional de PriceSmart: runtime `DISABLED`, killswitch `OFF`, sin exposición externa.

Cierre de auditoría independiente (hallazgos G01, G02 y G03): ver §2.1–§2.3 y §4. Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en CI** (systemd real en runners x86-64 y ARM64, sin reiniciar la máquina). **NO PROBADO en un reinicio real**: esa validación la hará Walter en Hostinger (ver §6).

## 1. Hallazgos y causa raíz

**H01.** `pricesmart-sandbox-cuentas.service` terminó `failed` tras el primer reinicio: «otra operación del sandbox está en curso (pid 983 · reconciliar-indicador)». Auditoría de las unidades (SHA `b0b59eb`):

| Unidad | Orden respecto de las demás | Espera del cerrojo |
|---|---|---|
| `cuentas` | `After=mariadb`, `Before=` la app (no Operaciones, no `indicador`) | **0 s** (sin espera) |
| `indicador` | `After=mariadb local-fs`, `Before=` app y Operaciones | 30 s |
| `respaldo` (timer `Persistent=true`) | `After=mariadb` | 1800 s |

`cuentas` e `indicador` no tenían orden entre sí y ambas arrancan en `multi-user.target`: systemd las lanzó en paralelo, ganó `indicador` y `cuentas` (que no esperaba) falló. Además la app **solo** tenía `Before=` desde `cuentas`: ni dependencia ni condición, así que con `cuentas` fallida **la app arrancaba igual** con las cuentas administrativas sin verificar.

**H02.** El postcheck comprobaba `BLOQUEO_CUENTAS_AL_ARRANCAR` con `systemctl is-enabled`, que solo dice que la unidad está habilitada: aprobó 39/39 con la unidad `failed`.

## 2. Qué cambia

**Secuencia determinista de arranque:** `mariadb → cuentas → indicador`; la app y Operaciones van **después de `cuentas`** (`Before=` de `cuentas`); el respaldo va **después de `cuentas` e `indicador`**, sin orden respecto de la app ni de Operaciones (el respaldo espera a las dos unidades de seguridad, no necesariamente a la app).
- `cuentas`: `Before=` app, Operaciones, `indicador` y `respaldo`. `indicador`: `After=cuentas`. `respaldo`: `After=cuentas indicador` (su timer es `Persistent`: tras un arranque nunca les quita el cerrojo). Es ordenación, no dependencia.
- Así, en el arranque normal **no hay competencia**: cada una toma el cerrojo cuando la anterior ya terminó.

**Espera acotada del cerrojo (evaluada):** `cuentas` e `indicador` esperan **90 s** (`TimeoutStartSec=150`). Un cerrojo `/run` desaparece en cada reinicio, así que en el arranque solo lo puede retener una operación manual lanzada en los primeros segundos. Por qué 90 s y no más ni menos: cubre `bloquear_cuentas` (cierre de sesiones, hasta ~10 s) con margen; una espera mayor retrasaría innecesariamente el fallo visible; **no** hay espera infinita ni `Restart=` (un reintento ilimitado ocultaría la causa). Vencida la espera, la unidad **falla** con «otra operación … en curso; no se hizo nada».

**La app no arranca en condiciones inseguras (H01.4).** `cuentas` publica, solo si lo verifica por sí misma, la **compuerta** `/run/pricesmart-sandbox-arranque/cuentas-admin-bloqueadas` (root, `/run`: desaparece en cada arranque; contiene origen, hora y `boot_id`). Verifica que cada cuenta administrativa existente esté **confirmada** como bloqueada (existencia y bloqueo por lectura exacta; «desconocido» ⇒ no), que no exista la marca de «desbloqueada» y que no haya sesiones administrativas. La app y Operaciones llevan, mediante un *drop-in* instalado por el instalador, `AssertPathExists=<compuerta>`: **sin compuerta, systemd rechaza el arranque** (`AssertResult=no`, `systemctl start` devuelve error). La compuerta se retira antes de verificar (se cierra en falso) y un fallo de verificación la deja retirada; no obtener el cerrojo **no** la toca (no prueba nada sobre las cuentas).

**Sin interbloqueos (H01.5).** La compuerta es una *aserción*, no `Requires=`/`Wants=`: con una dependencia, `restaurar` (que tiene el cerrojo) llamando a `systemctl start pricesmart-sandbox` lanzaría `cuentas`, que espera ese mismo cerrojo. Subsiste, y se prueba, un caso límite: si una restauración retiene el cerrojo mientras `cuentas`/`indicador` están en espera dentro de su ventana de arranque, el `systemctl start` de la app espera por orden a que terminen (como máximo la espera acotada, 90 s); luego `restaurar` termina y esas unidades quedan `failed` (visible en el postcheck) hasta relanzarlas. Es un retraso acotado, no un bloqueo mutuo.

**No se ocultan errores:** sin `reset-failed`, sin prefijo `-` en `ExecStart`, sin `Restart=`, sin espera infinita (guardas estáticas en `instalador-host.test.ts` y en `arranque.sh`). Una unidad fallida se recupera **corrigiendo la causa y volviéndola a ejecutar** (una ejecución correcta sustituye el estado fallido). El cerrojo no se elimina ni se rodea.

**Postcheck (H02).** Distingue, por unidad de seguridad: **habilitada** (`*_UNIDAD_HABILITADA`), **sin fallo** (`UNIDADES_SEGURIDAD_SIN_FALLO`: cuentas, indicador, app, Operaciones, firewall), **ejecución correcta en este arranque** (`BLOQUEO_CUENTAS_UNIDAD_EJECUCION`, `INDICADOR_UNIDAD_EJECUCION`: `Result=success`, `ExecMainStatus=0`, con marca de salida en este arranque) y **estado efectivo** (`CUENTAS_ADMIN_BLOQUEADAS`, `SIN_SESIONES_ADMIN_ABIERTAS`, `ARRANQUE_SEGURO_COMPUERTA_VALIDA`, `INDICADOR_RESTAURACION_COHERENTE`, aserción y orden instalados). Una unidad `failed` o con resultado distinto de `success` **falla**. Una unidad habilitada pero **aún no ejecutada en este arranque** (recién instalada, sin reiniciar) **no es un éxito verificado ni una falla**: se informa como `aviso` (`NO_EJECUTADA_EN_ESTE_ARRANQUE`, campo `"avisos"` del JSON) y su efecto se comprueba por el estado efectivo. Tras un reinicio real, el postcheck debe mostrar **cero avisos de ese tipo**.

Otras comprobaciones de systemd auditadas: `FIREWALL_PERSISTENTE` (solo `is-enabled`) ahora se acompaña de `FIREWALL_UNIDAD_ACTIVA`; `MONITOREO_PROGRAMADO` de `MONITOREO_TIMER_ACTIVO`; el timer de respaldo (si hay destinatario) de `RESPALDO_PROGRAMADO` y `RESPALDO_TIMER_ACTIVO`. Se excluyeron a propósito del control de «sin fallo» el servicio de monitoreo (falla por diseño ante una alerta) y el de respaldo (tiene su propio seguimiento).

### 2.1 G01 — vigencia de la compuerta

Problema: la compuerta es un archivo en `/run`; una operación que desbloquea una cuenta administrativa de forma temporal (restauración, aprovisionamiento, `estado`) dejaba la compuerta publicada, y una interrupción abrupta (SIGKILL, corte) dejaba además la cuenta desbloqueada: un arranque de la app en ese intervalo estaba autorizado por una compuerta **anterior**.

Diseño (sin cerrojos anidados, sin dependencias de systemd):
1. **Invalidación antes de desbloquear.** `con_cuenta_desbloqueada` (único camino por el que el instalador desbloquea una cuenta administrativa) **retira la compuerta antes** de desbloquear. Con la cuenta desbloqueada **no existe compuerta**: una interrupción abrupta deja «sin compuerta», nunca «compuerta con la cuenta abierta».
2. **Republicación solo tras verificar.** Al terminar, tras `bloquear_cuentas` correcto, publica de nuevo (`ORIGEN=operacion`) **verificando** otra vez las cuentas y las sesiones (`admin_bloqueadas_confirmadas`). Si no se verifica, queda sin compuerta y un aviso. Reutiliza el cerrojo que la operación **ya tiene** (no toma otro). `recuperar_cuentas` (que ejecutan `estado`, `actualizar-host` y otros comandos con el cerrojo) republica con `ORIGEN=recuperacion` tras volver a bloquear.
3. **Vigencia comprobada en CADA arranque.** El *drop-in* de la app y Operaciones, además de `AssertPathExists=<compuerta>`, lleva `ExecStartPre=+/usr/bin/bash …/instalar.sh compuerta-vigente`: comprobación de **solo lectura, sin cerrojo** (no puede interbloquearse con `restaurar`, que tiene el cerrojo y arranca la app) que exige que el archivo exista **y** que, en ese instante, no exista la marca de «desbloqueada», cada cuenta administrativa esté confirmada como bloqueada y no haya sesiones administrativas. Una compuerta antigua con una cuenta desbloqueada a mano, una sesión abierta o un fallo de consulta **no autoriza** el arranque. El postcheck lo comprueba (`COMPUERTA_NO_VIGENTE_SI_CUENTA_DESBLOQUEADA`, `ARRANQUE_SEGURO_VERIFICA_VIGENCIA`).
4. **Qué no cubre:** una app **ya en marcha** no se detiene porque alguien desbloquee una cuenta administrativa a mano fuera del instalador (la compuerta rige arranques, no procesos vivos; las cuentas administrativas no son las de la app). Esa situación la detecta el postcheck.

Pruebas: `pruebas/compuerta.sh` (jobs `instalar` y `actualizar-host`).

### 2.2 G02 — reconciliación fallida

La compuerta prueba **solo** que las cuentas administrativas están bloqueadas; no prueba que la reconciliación del indicador haya tenido éxito, y **no se añade ninguna dependencia** de systemd para ello (provocaría el interbloqueo con `restaurar` descrito en H01.5). La seguridad de las **escrituras** no depende de la compuerta sino del **indicador positivo de root**:

- Operaciones solo escribe si `compuertaOperacion('ESCRITURA')` lee `LIBRE` (`leerIndicadorRestauracion`); `EN_CURSO`, `INCIERTO`, ausente, corrupto, enlace, permisos abiertos u otro propietario ⇒ `ESCRITURA_BLOQUEADA`; la generación se vuelve a comprobar antes de confirmar (`entorno.test.ts`).
- El indicador pasa a `EN_CURSO` **antes** de que cualquier operación haga inseguro el estado (`restaurar` lo publica primero, bajo el cerrojo) y la reconciliación, ante cualquier inconsistencia o fallo de consulta, publica `EN_CURSO` y **nunca** `LIBRE`. Un `LIBRE` obsoleto solo podría coexistir con un estado inseguro manipulando archivos de root a mano.
- La app y Operaciones además se niegan a arrancar con la marca de restauración incompleta (`ConditionPathExists=!marca`), la app M2M y el worker siguen `DISABLED` con el interruptor `OFF`.
- Alcance: tras una reconciliación fallida la app **puede estar en marcha** (la compuerta es independiente), pero **no puede escribir**: el indicador no es `LIBRE`, y el postcheck lo informa (`INDICADOR_RESTAURACION_COHERENTE`, `INDICADOR_UNIDAD_EJECUCION`).

Pruebas negativas reales: `pruebas/reconciliacion-fallida.sh` (estado inconsistente real con la unidad `failed`; fallo de consulta SQL estando `LIBRE`; indicador ausente o corrupto con reconciliación fallida; restauración interrumpida sin reconciliar: la app y Operaciones no arrancan y el indicador es `EN_CURSO`), con el lector real de la app ejecutado como el usuario de Operaciones.

### 2.3 G03 — reversión puntual

`instalar.sh actualizar-host` ahora **captura antes de cambiar** y `instalar.sh revertir-host [<captura>]` restaura **solo** lo capturado:
- **Qué se captura:** los scripts de `/opt/pricesmart-sandbox/host`, las unidades `pricesmart-sandbox-{cuentas,indicador,respaldo,monitoreo}.{service,timer}`, los *drop-ins* `20-arranque-seguro.conf` (anotando los que **no existían**) y el enlace `/usr/local/sbin/pricesmart-sandbox`. **Nunca** `/etc/pricesmart-sandbox` (configuración, secretos, claves), base de datos, firewall, respaldos ni app compilada.
- **Dónde:** `/var/lib/pricesmart-sandbox-instalador/host-previo/<UTC>/` (root, 0700, creada de forma atómica y con `manifiesto.sha256`, verificado antes de continuar; si la captura no verifica, no se actualiza).
- **Reversión:** toma el cerrojo; elige la captura más reciente (o la indicada); verifica permisos y **manifiesto SHA-256 antes de cambiar nada** (una captura alterada se rechaza); restaura scripts, unidades, retira los *drop-ins* que no existían y restaura el enlace; `daemon-reload`; retira la compuerta (las unidades anteriores no la usan); **valida byte a byte** cada archivo contra el manifiesto, las ausencias y que no sobren archivos. No reinicia la app ni Operaciones.
- **Actualización a medias:** una marca (`host-actualizacion-en-curso`) indica que quedó incompleta (el postcheck la informa: `ACTUALIZACION_HOST_SIN_PENDIENTES`). Se puede **completar** volviendo a ejecutar `actualizar-host` (no toma otra captura: conserva la de esa ejecución) o **revertir** con `revertir-host`. Una reversión interrumpida se repite desde la copia nueva del repositorio.
- No se usa la restauración del VPS completo como reversión ordinaria.

Pruebas: `pruebas/revertir-host.sh` (job `actualizar-host`): captura y manifiesto; rechazos (nombre inválido, captura inexistente, manifiesto alterado, permisos laxos) sin efectos; reversión **idéntica** a la instalación del SHA congelado (huella de scripts, unidades, *drop-ins*, enlace y habilitación) y postcheck del SHA congelado con `fallas=0`; configuración, claves, respaldos, firewall, tablas, cuentas y PID de la app sin cambios; ida y vuelta; actualización interrumpida tras copiar scripts y tras instalar unidades (revertir y completar); reversión interrumpida y repetida.

## 3. Pruebas (CI: `.github/workflows/pricesmart-sandbox-host.yml`, x86-64 y ARM64)

| Prueba | Qué demuestra |
|---|---|
| `estado-oneshot.sh` | Clasificación de la última ejecución (ok / fallida / no ejecutada / en curso / sin respuesta) con salidas simuladas de `systemctl`. |
| `arranque.sh` A (control) y A2 | A: con la espera de la configuración **anterior** (0 s) y el cerrojo retenido por una operación equivalente a la reconciliación, `cuentas` falla «otra operación … en curso» (el estado exacto de H01) y la app no arranca. A2: con la configuración nueva la misma situación termina bien (espera acotada). La carrera literal unidad-contra-unidad no se reproduce de forma determinista en CI; se cubre con el orden (B) y con este par. |
| `arranque.sh` B | Mismo escenario con la configuración nueva: ambas terminan, en orden (marcas monotónicas), la app y Operaciones arrancan después; compuerta con `ORIGEN=unidad`; postcheck sin fallas. |
| `arranque.sh` C | Fallo deliberado del bloqueo (cerrojo retenido más que la espera): `cuentas` `failed`, **la app NO arranca** (`AssertResult=no`), **postcheck NEGATIVO** (con la unidad aún *habilitada*), recuperación sin `reset-failed`. |
| `arranque.sh` D | Fallo deliberado de la reconciliación (estado inconsistente): unidad `failed`, indicador `EN_CURSO` (nunca `LIBRE`), postcheck negativo, recuperación. |
| `arranque.sh` E | Restauración reteniendo el cerrojo con las unidades en espera: la restauración termina, sin interbloqueo, en tiempo acotado; luego todo se recupera. |
| `compuerta.sh` (G01) | Vigencia: compuerta antigua + cuenta desbloqueada, marca, sesión administrativa abierta y fallo de consulta ⇒ el arranque se niega y se recupera con `bloquear-admin`; restauración pausada ⇒ sin compuerta mientras dura y republicada (`operacion`) al terminar; SIGKILL con la cuenta desbloqueada ⇒ sin compuerta ni arranque, recuperación con cerrojo, repetir `restaurar`. |
| `reconciliacion-fallida.sh` (G02) | Pruebas negativas de la reconciliación fallida (ver §2.2). |
| `revertir-host.sh` (G03) | Reversión puntual, actualización a medias y ida y vuelta (ver §2.3). |
| `arranque.sh` F | Guardas estáticas (sin `reset-failed`, sin `-`, sin `Restart=`, aserciones y orden instalados, sin `Requires=` hacia la app) y `systemd-analyze verify`. |
| Pasos existentes (sin cambios) | Respaldos, restauración, actualización desde #709, interrupciones, idempotencia y navegación siguen en el mismo workflow. |
| Job `actualizar-host` | Instala con el instalador del **SHA congelado `b0b59eb`**, aplica `actualizar-host` y compara con una instantánea: configuración/claves, firewall (archivo y reglas cargadas), respaldos, tablas (CHECKSUM), cuentas, `app.sha`/BUILD_ID y **PID de la app y Operaciones** idénticos; rechazos sin efectos; idempotencia; arranque simulado. |
| `instalador-host.test.ts` (vitest) | Invariantes estáticos (expectativas antiguas actualizadas de forma explícita: lista de comandos con cerrojo, espera de 30 → 90 s y el único `ExecStartPre` permitido —`compuerta-vigente`, de solo lectura y sin cerrojo—; pruebas nuevas de H01/H02 y de G01/G03). |
| MariaDB 11.8.9 | El instalador la fija (`versiones.env`); el postcheck exige la versión exacta. |

**Qué NO se demuestra:** las unidades se ejercitan con systemd real, pero **la máquina no se reinicia** en CI: el «arranque» se simula quitando la compuerta de `/run`, parando la app y lanzando las unidades en una sola transacción (`systemctl start --no-block`). La secuencia exacta de un `multi-user.target` real (otras unidades, tiempos del VPS) solo la prueba un reinicio real.

## 4. Procedimiento de actualización puntual del VPS existente (sin reinstalar)

`instalar.sh actualizar-host` actualiza **solo** los scripts del host (`/opt/pricesmart-sandbox/host`), las unidades systemd (`cuentas`, `indicador`, `respaldo`, `monitoreo`) y los *drop-ins* de la compuerta; **antes captura** lo que va a cambiar (§2.3), publica la compuerta y reconcilia el indicador. **No toca** la base de datos, `/etc/pricesmart-sandbox` (configuración, secretos y claves), el firewall, los respaldos ni la app compilada, y **no reinicia** la app ni Operaciones (no recompila: el SHA de la app instalada no cambia). Toma el cerrojo, exige una instalación completa y una copia **nueva** del repositorio, y se niega con una restauración incompleta.

En el VPS (por SSH como administrador; **no lo ejecuta Claude**):

1. **Antes (solo lectura).** `sudo bash /opt/pricesmart-sandbox/host/instalar.sh postcheck` (anota el resultado) y `systemctl --failed`. Confirma una copia reciente: `sudo pricesmart-sandbox respaldo` (o el último de `/var/backups/pricesmart-sandbox`) y que lo exportaste fuera del servidor.
2. **Obtener el SHA nuevo** en el repositorio clonado del VPS: `git fetch origin claude/pricesmart-api18g-arranque-vps && git checkout <SHA_PUBLICADO>` y verificar `git rev-parse HEAD` contra el SHA de la entrega (no `git pull` sobre otra rama).
3. **Actualizar:** `sudo bash infra/pricesmart-sandbox/host/instalar.sh actualizar-host`. Debe terminar con «captura previa: /var/lib/pricesmart-sandbox-instalador/host-previo/<UTC> (N archivos…)» y «host actualizado». **Anota el nombre de la captura.** Si falla o se interrumpe (SSH cortado, etc.): **no improvises**; el postcheck informa `ACTUALIZACION_HOST_SIN_PENDIENTES=false`. Opciones: volver a ejecutar el mismo `actualizar-host` (completa la actualización a medias sin tomar otra captura) o revertir (paso 7). Compuerta no publicada ⇒ revisar las cuentas administrativas con `sudo pricesmart-sandbox bloquear-admin`.
4. **Verificar:** `sudo bash /opt/pricesmart-sandbox/host/instalar.sh postcheck` ⇒ `"fallas":0`. Es normal ver `avisos` (`NO_EJECUTADA_EN_ESTE_ARRANQUE`) hasta el reinicio.
5. **Reinicio real (validación pendiente de Walter):** `sudo reboot`; al volver, `systemctl --failed` (debe estar vacío), `systemctl status pricesmart-sandbox-cuentas pricesmart-sandbox-indicador` (ambas `Result=success`, `cuentas` terminó antes de que `indicador` empezara), `systemctl is-active pricesmart-sandbox pricesmart-sandbox-ops` y `postcheck` con `fallas:0` **y `avisos:[]`**. Guardar esas salidas como evidencia.
6. **Si algo falla en el arranque:** `journalctl -u pricesmart-sandbox-cuentas -u pricesmart-sandbox-indicador -b`. Con `cuentas` fallida, o con una cuenta administrativa desbloqueada, la app **no arrancará** (diseño): corregir la causa (p. ej. otra operación en curso o `sudo pricesmart-sandbox bloquear-admin`), ejecutar `sudo systemctl start pricesmart-sandbox-cuentas` y luego `sudo systemctl start pricesmart-sandbox pricesmart-sandbox-ops`. No usar `reset-failed` para «limpiar». Con el indicador no `LIBRE` la app puede estar activa pero **no escribe**: revisar `postcheck` y `sudo systemctl start pricesmart-sandbox-indicador`.
7. **Reversión puntual (no restaura el VPS).** Desde el VPS, con la copia instalada: `sudo pricesmart-sandbox revertir-host` (usa la captura más reciente; `revertir-host <UTC>` para elegir una; listarlas con `sudo ls /var/lib/pricesmart-sandbox-instalador/host-previo`). Debe terminar con «reversión completa: N archivos verificados contra el manifiesto». Después: `sudo bash <repo en el SHA b0b59eb…>/infra/pricesmart-sandbox/host/instalar.sh postcheck` (el postcheck de la versión anterior) ⇒ `"fallas":0`. No usar `git checkout` ni `instalar.sh instalar` para revertir. Si la propia reversión se interrumpe, volver a ejecutarla **desde la copia nueva del repositorio** (`sudo bash infra/pricesmart-sandbox/host/instalar.sh revertir-host`), porque la copia instalada puede ser ya la anterior. Una captura alterada o con permisos distintos de root 0700 se rechaza sin cambiar nada: en ese caso **detenerse** y avisar. La reversión no reinicia la app ni Operaciones.

## 5. Archivos modificados

`infra/pricesmart-sandbox/host/instalar.sh` · `systemd/pricesmart-sandbox-{cuentas,indicador,respaldo}.service` · `pruebas/{arranque,estado-oneshot,actualizar-host,compuerta,reconciliacion-fallida,revertir-host}.sh` (nuevas) · `.github/workflows/pricesmart-sandbox-host.yml` · `src/lib/integrations/pricesmart/homologation/instalador-host.test.ts` · `scripts/ci/pricesmart-boundaries/contract-manifest.json` (huellas regeneradas: el guardián protege `infra/pricesmart-sandbox/`) · este documento.

## 6. Limitaciones y pendientes

- **Reinicio real no probado** (ver §3 y §4.5): lo valida Walter en Hostinger. CI no reinicia la máquina.
- La vigencia de la compuerta (G01) rige **arranques**, no procesos vivos (§2.1.4).
- La reversión puntual (G03) no deshace habilitaciones de unidades (`systemctl enable`) ni el estado de `/run`; en la instalación real las unidades ya estaban habilitadas y las pruebas lo comparan con la instalación del SHA congelado.
- El caso límite restauración + unidades de arranque en espera (§2) es un retraso acotado, no un bloqueo; deja `cuentas`/`indicador` `failed` hasta relanzarlas.
- Un arranque en el que `cuentas` falle deja la app **detenida** (más seguro que antes, menos disponible): requiere intervención.
- Sin cambios en la lógica de PriceSmart, la app, el firewall, `main` ni producción. No se hizo merge ni se conectó al VPS.
