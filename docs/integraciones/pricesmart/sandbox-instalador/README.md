# Sandbox PriceSmart — instalador automatizado del host

Estado: **IMPLEMENTADO + VERIFICADO TÉCNICAMENTE EN CI** (máquinas Ubuntu 24.04 limpias de GitHub, x86-64 y **ARM64 nativo**). **No** se instaló en Oracle Cloud ni en ningún servidor propio: la VM Ampere A1 todavía no está disponible. No se tocó Hostinger ni producción, no hay credenciales reales y **`PRICESMART_RUNTIME_MODE` permanece `DISABLED`**.

Resultados, matriz de compatibilidad y consumo de recursos: ver [EVIDENCIAS.md](EVIDENCIAS.md).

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
  - La cuenta `pricesmart_instalador@127.0.0.1` (requerida por `provision.mjs`) está **bloqueada** salvo durante el aprovisionamiento; el postcheck lo comprueba.
- **Secretos.** Viven en `/etc/pricesmart-sandbox` con modo 0600 root: `secretos.env`, `worker.secret`, `monitor.secret`, `instalador-admin.secret` y `runtime.env`. Nunca van por argumentos ni a registros, y el CI aborta si aparecen en las evidencias.
- **Runtime.**
  - Nace con `PRICESMART_RUNTIME_MODE=DISABLED`, sin decisiones ratificadas y con el interruptor de emergencia en `OFF`.
  - Las rutas de PriceSmart responden **503 `DISABLED`**; el postcheck lo comprueba.
  - Encenderlo **no** es parte de la instalación: exige D02, D06 y un KMS revisado (ver `homologacion-final/ARRANQUE-RUNTIME.md`).
- **Red.**
  - La app escucha solo en `127.0.0.1:3100`.
  - nginx tiene allowlist `127.0.0.1/32` por defecto, así que nadie de fuera pasa aunque el puerto se abriera.
  - Firewall del host (`nftables`, tabla propia): entrada solo SSH desde el CIDR indicado; **80/443 cerrados**.
  - En Oracle, además, la Security List o NSG debe mantener 443 cerrado.
  - Exponer el sandbox exige la aprobación humana de `evaluateSandboxExposure` y `verify-exposure`, más el certificado definitivo.
- **TLS.** Mientras no haya dominio, se genera un certificado **autofirmado provisional de 30 días**, marcado como tal en el postcheck. Antes de exponer se reemplaza por el definitivo.
- **Respaldos.**
  - Se cifran con `age` usando una **clave pública**; la privada no debe estar en el servidor.
  - Sin destinatario configurado no se generan respaldos: no hay respaldos en claro.
  - La restauración verifica SHA-256 y **rechaza** un respaldo de otra instalación.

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
   - Copia periódicamente `/var/backups/pricesmart-sandbox/*.age` **fuera** del servidor.
7. **No hacer.**
   - No abrir 443 en Oracle ni en el firewall.
   - No cambiar `PRICESMART_RUNTIME_MODE`.
   - No copiar `runtime.env` ni los `.secret` a ningún lado.
   - No ejecutar SQL de producción en esta máquina.

Volver a ejecutar `instalar` es seguro: reanuda lo pendiente y no recompila si el SHA no cambió. Las opciones de la primera instalación (`--n`, `--hostname`, `--allow`, `--ssh-desde`, `--club`) quedan fijadas en `/etc/pricesmart-sandbox/instalador.conf`.

## Instalación incompleta: recuperación
| Situación | Qué hacer |
|---|---|
| Corte de red o de energía durante la instalación | Volver a ejecutar `instalar`: las fases son idempotentes (paquetes con marca, compilación por SHA, aprovisionamiento según `provision.mjs status`). |
| Aprovisionamiento `ABSENT` (por ejemplo, tras `destroy`) | `instalar` aplica y finaliza de nuevo con los **mismos** secretos (probado en CI). |
| Aprovisionamiento `APPLIED` (cortado entre `apply` y `finalize`) | `instalar` ejecuta solo `finalize` (probado en CI). |
| `BOOTSTRAP_PARTIAL`, `FINALIZE_FAILED` o `FOREIGN` | El instalador **se detiene** sin destruir nada. Revisar `pricesmart-sandbox estado` y, con autorización, `provision.mjs destroy` (ACK de destrucción) y luego `instalar` (`sandbox-preparacion/README.md` §6–7). |
| Base dañada | `pricesmart-sandbox restaurar <archivo.age> --identidad <respaldo-sandbox.key>` (copiar la clave temporalmente y borrarla después), y luego `postcheck`. |
| SSH bloqueado por el firewall | Consola serie de Oracle → `sudo nft delete table inet pricesmart_sandbox` → corregir `--ssh-desde`. |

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
  - Las cifras de recursos se midieron en runners de GitHub (ARM64: Azure Cobalt 100, no Ampere A1), con la compilación limitada a 1 CPU y 6 GB. Son una estimación; la medición definitiva se hace en la VM real con `postcheck` y `monitoreo`.
