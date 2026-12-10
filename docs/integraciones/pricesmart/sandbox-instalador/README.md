# Sandbox PriceSmart — instalador automatizado del host

Estado: **IMPLEMENTADO + VERIFICADO TÉCNICAMENTE EN CI** (máquinas Ubuntu 24.04 limpias de GitHub, x86-64 y **ARM64 nativo**). **No** se instaló en Oracle Cloud ni en ningún servidor propio: la VM Ampere A1 todavía no está disponible. No se tocó Hostinger ni producción, no hay credenciales reales y **`PRICESMART_RUNTIME_MODE` permanece `DISABLED`**.

Resultados, matriz de compatibilidad y consumo de recursos: ver [EVIDENCIAS.md](EVIDENCIAS.md). Primera instalación en una VM real: [PRIMERA-INSTALACION.md](PRIMERA-INSTALACION.md). Auditoría independiente del laboratorio local y cierre previo al merge: ver [EVIDENCIAS.md](EVIDENCIAS.md#laboratorio-local-del-propietario-y-auditoría-independiente-2026-12-01).

## Qué hace y qué reutiliza
`infra/pricesmart-sandbox/host/instalar.sh` es la capa del **sistema operativo**. Todo lo demás lo hace el código que ya existía, sin duplicarlo:

| Pieza | Fuente (reutilizada) | Qué añade el instalador |
|---|---|---|
| Esquema, cuentas `app`/`worker`/`monitor` de mínimo privilegio, marcadores de aprovisionamiento | `provision.mjs apply/finalize/status` (API-26) | Desbloquea la cuenta administrativa solo durante el aprovisionamiento y la **vuelve a bloquear** |
| Secretos internos y manifiesto `isolation.json` | `provision.mjs init-secrets` | Los guarda en `/etc/pricesmart-sandbox` (0600 root) y no los sobrescribe nunca |
| nginx (TLS, allowlist, 3 rutas), unidad systemd de la app, `mariadb.cnf`, plantilla de entorno, `monitoring.json` | `provision.mjs plan` | Instala esos archivos tal cual y compone `runtime.env` a partir de la plantilla |
| Comprobación previa a exponer | `provision.mjs verify-exposure` | La ejecuta en el postcheck |
| Arranque y compuerta del runtime | `src/instrumentation.ts` → `homologation/boot.ts` (#703) | Nada: el runtime arranca en `DISABLED` |
| — | — | Paquetes fijados y verificados: MariaDB 11.8.9 del repositorio oficial con huella fijada, y Node 22 con SHA-256 fijado |
| — | — | Usuarios y directorios, instancia MariaDB dedicada en loopback, compilación aislada |
| — | — | TLS provisional, firewall, respaldos cifrados, monitoreo, preflight y postcheck |

Las plantillas S03 (`infra/pricesmart-sandbox/*.conf`, `systemd/novalvion-ps-*`) son una propuesta anterior con otros nombres. **No** se usan: la ruta vigente es la de API-26, que es la que valida `verify-exposure` y la que arranca #703.

**Corrección incluida.** La unidad systemd que generaba `provision.mjs plan` declaraba `ReadWritePaths=/opt/pricesmart-sandbox/uploads`, pero el sandbox escribe en `/opt/pricesmart-sandbox/sandbox/uploads` (`UPLOAD_DIR`/`SANDBOX_ROOT`). Con `ProtectSystem=strict`, la carpeta real de cargas habría quedado sin escritura, y la ruta inexistente impide arrancar el servicio. Se corrigió en `bundle.mjs` (`renderSystemd`).

## Diseño de seguridad
- **Identidades.**
  - `pricesmart-sandbox` ejecuta la app: sin shell ni home, y sin escritura sobre el código, salvo `sandbox/uploads`.
  - `pricesmart-build` compila: con entorno vacío, sin acceso a `runtime.env`, a la base ni a los secretos.
  - `root` solo instala.
- **Código publicado.** `root:pricesmart-sandbox`, `u=rwX,g=rX,o=`; sin `.env*` (lo exige además `sandbox-config.mjs`).
- **MariaDB.**
  - Instancia dedicada en `/var/lib/pricesmart-sandbox-mysql`, solo en `127.0.0.1:3306`, con `skip-name-resolve` y `local-infile=0`.
  - `root` solo por socket Unix.
  - Dos cuentas administrativas, ambas **bloqueadas** salvo mientras se usan:
    - `pricesmart_instalador@127.0.0.1`, que exige `provision.mjs`;
    - `pricesmart_restaurador@127.0.0.1`, que solo tiene privilegios sobre el esquema del sandbox más `SET USER`, sin `GRANT OPTION`.
  - Al terminar de usarlas se vuelven a bloquear **siempre**, y se verifica el estado final.
  - Una interrupción abrupta (corte de energía, `kill -9`) deja una marca en disco. La recuperan:
    - la siguiente ejecución del instalador;
    - la unidad `pricesmart-sandbox-cuentas.service` al arrancar;
    - el monitoreo, que además alerta.
- **Secretos.** Viven en `/etc/pricesmart-sandbox` con modo 0600 root: `secretos.env`, `worker.secret`, `monitor.secret`, `instalador-admin.secret` y `runtime.env`. Nunca van por argumentos ni a registros, y el CI aborta si aparecen en las evidencias.
- **Runtime.**
  - Nace con `PRICESMART_RUNTIME_MODE=DISABLED`, sin decisiones ratificadas y con el interruptor de emergencia en `OFF`.
  - Las rutas de PriceSmart responden **503 `DISABLED`**; el postcheck lo comprueba.
  - Encenderlo **no** es parte de la instalación: exige D02, D06 y un KMS revisado (ver `homologacion-final/ARRANQUE-RUNTIME.md`).
- **Red.**
  - La app escucha solo en `127.0.0.1:3100`.
  - nginx tiene allowlist `127.0.0.1/32` por defecto, así que nadie de fuera pasa aunque el puerto se abriera.
  - Firewall del host (`nftables`, tabla propia): entrada solo SSH desde el CIDR indicado, más las respuestas DHCP; **80, 443, 3100 y 3306 inaccesibles** desde fuera.
  - El firewall se carga con su **propia unidad** (`pricesmart-sandbox-firewall.service`). No usa `nftables.service`, cuyo `/etc/nftables.conf` empieza con `flush ruleset` y borraría las reglas iptables que traen las imágenes de Oracle.
  - Las reglas ajenas quedan intactas; probado en CI con reglas equivalentes.
  - En Oracle, además, la Security List o NSG debe mantener 443 cerrado.
  - Exponer el sandbox exige la aprobación humana de `evaluateSandboxExposure` y `verify-exposure`, más el certificado definitivo.
- **TLS.** Mientras no haya dominio, se genera un certificado **autofirmado provisional de 30 días**, marcado como tal en el postcheck. Antes de exponer se reemplaza por el definitivo.
- **Exclusión mutua.** Instalar, estado, respaldo, restaurar, exportación, bloqueo de cuentas, reactivar el firewall y dependencias comparten **un** cerrojo (`flock` en `/run/lock/pricesmart-sandbox.lock`).
  - Si otra operación está en curso, el comando se detiene de inmediato con «otra operación del sandbox está en curso (pid · operación · desde)» y no toca nada.
  - El respaldo programado espera hasta 30 minutos.
  - `postcheck` y `verificar-respaldo` son de solo lectura: no toman el cerrojo y, durante una operación, no alteran nada.
  - `desbloquear-firewall` queda libre a propósito: es la vía de emergencia.
  - El cerrojo está en `/run`, así que nunca queda tomado tras un reinicio.
- **Arranque condicionado.** Un drop-in de systemd (`pricesmart-sandbox.service.d/10-restauracion-incompleta.conf`, `ConditionPathExists=!…/restauracion-en-curso`) impide arrancar la aplicación mientras exista la marca de restauración incompleta. systemd lo evalúa en cada arranque, también tras reiniciar el servidor.
- **Sesiones privilegiadas.** Bloquear una cuenta no cierra sus sesiones abiertas. Por eso, al bloquear las cuentas administrativas también se cierran (`KILL CONNECTION`) sus sesiones y se verifica que no quede ninguna; el postcheck y el monitoreo lo comprueban.
- **Servidor dedicado.** El preflight **se niega** si encuentra otro uso en el servidor:
  - paneles o hosting compartido;
  - paquetes de servicio (apache2, postgresql, docker, php-fpm…);
  - puertos en escucha inesperados;
  - sitios de nginx, contenido web o bases de datos existentes;
  - configuración de MariaDB, unidades systemd o tareas cron que no vengan de un paquete.

  El instalador cambia servicios globales (nginx, MariaDB, firewall), así que nunca se ejecuta en un servidor compartido. Revisa la lista que muestra el preflight.
- **Respaldos.**
  - Se cifran con `age` usando una **clave pública**; la privada no debe estar en el servidor.
  - Incluyen la base (sin `CREATE DATABASE` ni `USE`) y **las cargas**, con un manifiesto SHA-256 por archivo.
  - Durante el respaldo la app se detiene, para que base y cargas sean coherentes, y se reanuda siempre.
  - Sin destinatario configurado no se generan respaldos: no hay respaldos en claro.
  - **Procedencia:** un HMAC con la clave `/etc/pricesmart-sandbox/respaldo-procedencia.key` cubre `SHA256SUMS`, que a su vez cubre todos los archivos. Sin esa clave no se puede alterar un respaldo sin que se note. **Guárdala fuera del servidor junto a la clave privada age**: sin ella no se puede restaurar en un servidor reinstalado.
- **Restauración.** Primero valida todo y solo después detiene la app. Comprueba:
  - suma del archivo y cifrado autenticado;
  - que el tar contenga **exactamente** los archivos esperados: regulares, sin rutas, enlaces ni extras (se inspecciona antes de extraer);
  - la procedencia HMAC;
  - la identidad: sandbox, esquema, directorio de datos, instancia de datos y máquina (`--servidor-nuevo` solo para recuperar tras reinstalar);
  - el volcado: sin cuentas, privilegios, otras bases, archivos ni comandos del cliente;
  - las cargas: solo archivos bajo `uploads/`, coincidentes con su manifiesto.

  La base se importa con la cuenta restringida y el cliente en modo `--sandbox`. Al terminar se exige que los privilegios de las cuentas no hayan cambiado. Si se interrumpe, queda la marca `restauracion-en-curso`: la app no arranca hasta repetir `restaurar`. Para validar un respaldo sin restaurar: `verificar-respaldo`.

## Procedimiento del propietario (Oracle Cloud Always Free)
**Antes, en tu equipo** (no en el servidor): genera la clave de respaldos con `age-keygen -o respaldo-sandbox.key`. Guarda el archivo `.key` fuera del servidor; al servidor solo va la línea `Public key: age1…`.

1. **Crear la instancia.**
   - Imagen Ubuntu 24.04 Minimal (aarch64), forma VM.Standard.A1.Flex con 1 OCPU y 6 GB, disco de arranque de 47 GB.
   - En la VCN/Security List, ingreso **solo TCP 22 desde tu IP pública**; 80 y 443 cerrados.
   - Habilitar la consola serie (recuperación si el firewall bloquea SSH).
2. **Conectarse y preparar.** `sudo apt-get update && sudo apt-get install -y git`. Clonar el repositorio y situarse en el **SHA aprobado** (`git checkout <sha>`).
3. **Preflight** (solo lectura):
   ```bash
   sudo bash infra/pricesmart-sandbox/host/instalar.sh preflight --ssh-desde <TU_IP>/32
   ```
4. **Instalar.** Tarda ~15–40 minutos; la compilación es la parte larga.
   ```bash
   sudo bash infra/pricesmart-sandbox/host/instalar.sh instalar --ssh-desde <TU_IP>/32 --respaldo-destinatario age1...
   ```
   Opcionales: `--n` (id del sandbox) y `--hostname` (cuando exista el dominio; por defecto `sandbox-pricesmart.invalid`).
   Con menos de 8 GB de RAM y sin swap, el instalador crea 2 GB de swap; `--swap 0` lo desactiva.
5. **Postcheck.** Debe terminar con `"fallas":0`:
   ```bash
   sudo bash infra/pricesmart-sandbox/host/instalar.sh postcheck
   ```
6. **Estado y respaldo.**
   - `sudo pricesmart-sandbox estado` y `sudo pricesmart-sandbox respaldo` (el respaldo también corre a diario a las 03:30 UTC).
   - Guarda **fuera del servidor**, junto a `respaldo-sandbox.key`, una copia de `/etc/pricesmart-sandbox/respaldo-procedencia.key`.
7. **Exportar los respaldos fuera del servidor** (gratis, sin servicios de pago).
   - En tu equipo: `ssh-keygen -t ed25519 -f ~/.ssh/pricesmart-export`.
   - Copia el archivo `.pub` al servidor (la clave privada no sale de tu equipo) y, en el servidor:
     ```bash
     sudo pricesmart-sandbox habilitar-exportacion --clave-ssh "<contenido de pricesmart-export.pub>"
     ```
   - Desde tu equipo, cuando quieras:
     ```bash
     rsync -av -e "ssh -i ~/.ssh/pricesmart-export" pricesmart-export@<IP>: ./respaldos-sandbox/
     ```
   - La cuenta solo puede **leer** el directorio de respaldos: no tiene shell, ni reenvíos, ni escritura. Los archivos viajan ya cifrados.
8. **No hacer.**
   - No abrir 443 en Oracle ni en el firewall.
   - No cambiar `PRICESMART_RUNTIME_MODE`.
   - No copiar `runtime.env` ni los `.secret` a ningún lado.
   - No ejecutar SQL de producción en esta máquina.

**Arranque del servidor y actualización puntual (API-18G):** el orden de las unidades de arranque, la compuerta que impide arrancar la app con el bloqueo de cuentas fallido, el postcheck por unidad y el procedimiento `actualizar-host` para un VPS ya instalado están en [`API-18G-ARRANQUE-VPS.md`](API-18G-ARRANQUE-VPS.md).

Volver a ejecutar `instalar` es seguro: reanuda lo pendiente y no recompila si el SHA no cambió. Las opciones de la primera instalación (`--n`, `--hostname`, `--allow`, `--ssh-desde`, `--club`) quedan fijadas en `/etc/pricesmart-sandbox/instalador.conf`.

## Instalación incompleta: recuperación
| Situación | Qué hacer |
|---|---|
| Corte de red o de energía durante la instalación | Volver a ejecutar `instalar`: las fases son idempotentes (paquetes con marca, compilación por SHA, aprovisionamiento según `provision.mjs status`). |
| Aprovisionamiento `ABSENT` (por ejemplo, tras `destroy`) | `instalar` aplica y finaliza de nuevo con los **mismos** secretos (probado en CI). |
| Aprovisionamiento `APPLIED` (cortado entre `apply` y `finalize`) | `instalar` ejecuta solo `finalize` (probado en CI). |
| `BOOTSTRAP_PARTIAL`, `FINALIZE_FAILED` o `FOREIGN` | El instalador **se detiene** sin destruir nada. Revisar `pricesmart-sandbox estado` y, con autorización, `provision.mjs destroy` (ACK de destrucción) y luego `instalar` (`sandbox-preparacion/README.md` §6–7). |
| Base o cargas dañadas | `pricesmart-sandbox verificar-respaldo <archivo.age> --identidad <respaldo-sandbox.key>`, luego `restaurar` con los mismos argumentos (copiar la clave temporalmente y borrarla después) y `postcheck`. |
| Restauración interrumpida | Repetir `restaurar` con el mismo respaldo: completa base y cargas y retira la marca (probado en CI con `kill -9`). |
| Servidor perdido o reinstalado (desastre) | Ver «Recuperación ante desastre» más abajo. |
| Cuenta administrativa desbloqueada tras un corte | Se recupera sola al arrancar (`pricesmart-sandbox-cuentas.service`) o con `sudo pricesmart-sandbox bloquear-admin`; el monitoreo alerta mientras tanto. |
| SSH bloqueado por el firewall | Consola serie de Oracle → `sudo pricesmart-sandbox desbloquear-firewall` → corregir `SSH_DESDE` en `/etc/pricesmart-sandbox/instalador.conf` y volver a ejecutar `instalar`; o `reactivar-firewall` si el origen era correcto. |

## Recuperación ante desastre (probada en CI)
Requisitos, custodiados **fuera** del servidor:
- el respaldo exportado (`*.tar.age` y su `.sha256`);
- `respaldo-sandbox.key` (clave privada age);
- una copia de `respaldo-procedencia.key` (clave HMAC).

1. Instalar en la máquina nueva con las **mismas** opciones de identidad (`--n`, y `--hostname` si aplica). Se generan secretos nuevos.
2. Verificar sin restaurar nada:
   ```bash
   sudo pricesmart-sandbox verificar-respaldo <respaldo.tar.age> --identidad respaldo-sandbox.key --servidor-nuevo --clave-procedencia respaldo-procedencia.key
   ```
3. Restaurar con los mismos argumentos (`restaurar …`) y luego ejecutar `postcheck`.
4. Borrar del servidor las copias temporales de las claves.

Con `--servidor-nuevo` se exige la **misma identidad** del sandbox (entorno, id y base en `isolation.json`), pero se conservan los secretos **nuevos** de la instalación: los del respaldo no se reintroducen. Sin la clave HMAC custodiada, sin `--servidor-nuevo` o con otra clave age, no se restaura nada.

## Bloqueos que no resuelve este instalador
- **Externos (PriceSmart):**
  - D02: verificador M2M e IPs de origen para la allowlist.
  - D06: contrato.
  - D08, D09 y D12.
  - Referencia real del club de origen; hoy `CLUB-SINTETICO-01`.
  - Pruebas conjuntas.
- **Externos (SITSA):**
  - Capacidad de Oracle Always Free en Ashburn (error de capacidad al crear la VM).
  - Dominio y certificado definitivo.
  - KMS/HSM revisado.
  - Aprobación humana de exposición.
- **Técnicos:**
  - Hasta que exista un adaptador revisado (`REVIEWED_ADAPTERS`), el runtime no puede abrirse: no hay prueba de carga con el runtime habilitado en este host.
  - Las cifras de recursos se midieron en runners de GitHub (ARM64: Neoverse-N2, no Ampere A1/Neoverse-N1), con la compilación limitada a 1 CPU y 6 GB. Son una estimación; la medición definitiva se hace en la VM real con `postcheck` y `monitoreo`.
  - Sin probar en CI: un reinicio real, la imagen Oracle Minimal completa (solo se probaron sus dependencias en un contenedor aún más reducido), las reglas iptables reales de Oracle (se probaron equivalentes) y DHCP al arrancar con el firewall cargado.
