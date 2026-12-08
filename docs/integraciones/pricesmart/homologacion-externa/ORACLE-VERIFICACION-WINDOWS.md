# Verificación de la instancia Oracle existente (`pricesmart-sandbox`) desde Windows — SOLO LECTURA

Estado: **procedimiento preparado; NO ejecutado por Claude.** Según el propietario existe una instancia Oracle Cloud `pricesmart-sandbox` (región Ashburn, Ampere A1 ARM64, Ubuntu 24.04, 1 OCPU, 6 GB de RAM). **Su disponibilidad actual y su configuración real no están verificadas**: este documento es la forma de verificarlas.

Reglas (vigentes mientras no haya autorización expresa de Walter para instalar): no crear otra instancia · no contratar ni cambiar la cuenta a un plan de pago · no instalar nada · no abrir puertos públicos (443 sigue cerrado) · no iniciar el runtime (`PRICESMART_RUNTIME_MODE=DISABLED`) · no tocar Hostinger ni producción. **La Parte A solo lee.** La Parte B (F1–F3) modifica el servidor y **requiere autorización expresa de Walter**.

Todos los comandos son para **Windows PowerShell 5.1** (sin `&&`, `||` ni `?.`). Requieren el cliente OpenSSH de Windows (`ssh -V`).

## Parte A — Verificación de solo lectura (sin autorización adicional)

### A0. Preparar la sesión (una sola vez por ventana de PowerShell)
```powershell
$Ip   = '<IP_PUBLICA_DE_LA_INSTANCIA>'          # la que muestra la consola de Oracle (no la escriba en documentos compartidos)
$User = 'ubuntu'                                  # usuario por omisión de la imagen Ubuntu de Oracle
$Key  = "$env:USERPROFILE\.ssh\<su_clave_privada>"
$Out  = "$env:USERPROFILE\Desktop\oracle-verificacion-$(Get-Date -Format 'yyyyMMdd-HHmm').txt"
function R([string]$Cmd) { "`n### $Cmd" | Tee-Object -FilePath $Out -Append; ssh -i $Key -o BatchMode=yes -o ConnectTimeout=15 "$User@$Ip" $Cmd 2>&1 | Tee-Object -FilePath $Out -Append }
```
`R '<comando>'` ejecuta UN comando remoto y lo agrega a `$Out` (evidencia). Use solo comillas simples alrededor del comando remoto. **No pegue en el archivo claves, tokens ni la clave privada.**

### A1. Identidad del servidor (antes de confiar en él)
1. Huella publicada por el propio servidor (desde Windows, sin iniciar sesión):
```powershell
ssh-keyscan -t ed25519 $Ip 2>$null | Out-File "$env:TEMP\hostkey.txt" -Encoding ascii
ssh-keygen -lf "$env:TEMP\hostkey.txt"
```
2. Compare esa huella (`SHA256:...`) **por otro canal** con la que da el propio servidor: abra una *Cloud Shell* o una *conexión de consola* de la instancia en la consola de Oracle y ejecute allí `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Si no coinciden: **deténgase** (puede ser otra máquina u otra IP).
3. Primera conexión: `ssh -i $Key -o StrictHostKeyChecking=ask "$User@$Ip" 'hostname'` y acepte solo si la huella coincide.
4. Confirme en la consola de Oracle que la IP pertenece a la instancia `pricesmart-sandbox` (detalles de la instancia → VNIC → IP pública) y que su estado es *Running*. Si la IP o el estado no coinciden con lo esperado, regístrelo y no continúe.
```powershell
R 'hostname'
R 'cat /etc/machine-id'
```

### A2. Arquitectura y sistema operativo
```powershell
R 'uname -m'
R 'cat /etc/os-release'
R 'uname -r'
R 'systemctl is-system-running'
R 'ps -p 1 -o comm='
```
Esperado: `aarch64`; `VERSION_CODENAME=noble` (Ubuntu 24.04); systemd (`ps -p 1` → `systemd`).

### A3. CPU, RAM y disco
```powershell
R 'lscpu'
R 'nproc'
R 'free -m'
R 'swapon --show'
R 'df -h /'
R 'df -Pm /'
R 'lsblk'
```
El instalador exige **RAM ≥ 3500 MB** y **disco libre en `/` ≥ 15000 MB**; con 6 GB de RAM y sin swap recomienda `--swap 2048` (la compilación de Next.js usa más de 2 GB en picos). Esperado: `Neoverse-N1`, 1 CPU (`nproc` = 1), ~6 GB de RAM.

### A4. Servicios y puertos existentes (la máquina debe estar DEDICADA)
```powershell
R 'systemctl list-units --type=service --state=running --no-pager'
R 'systemctl list-unit-files --state=enabled --no-pager'
R 'ss -ltnp'
R 'dpkg -l apache2 nginx mariadb-server mysql-server postgresql docker.io docker-ce nodejs php-fpm redis-server'
R 'ls /etc/nginx/sites-enabled /etc/nginx/conf.d /var/www /var/lib/mysql'
R 'ls /etc/cron.d'
R 'pgrep -a node'
```
(`ss -ltnp` puede pedir `sudo`: use `R 'sudo -n ss -ltnp'`.) (`dpkg -l` marca «no packages found» para lo que NO está instalado; interesa lo que aparezca con `ii`.) Esperado en una máquina nueva: solo SSH (puerto 22) y resolución local (`127.0.0.53/54:53`), sin nginx/MariaDB/nodejs/Docker ni sitios o bases existentes. **Cualquier otro servicio o puerto hará FALLAR el preflight** (el instalador no reemplaza servicios ajenos).

### A5. Requisitos del instalador (comprobación manual equivalente al preflight)
| Requisito (`instalar.sh preflight`) | Cómo ver | Esperado |
|---|---|---|
| Ubuntu 24.04 (`noble`) | A2 | sí |
| arm64 o x86-64 | A2 | `aarch64` |
| systemd como init | A2 | sí |
| RAM ≥ 3500 MB | A3 | ~6000 MB |
| Disco libre ≥ 15000 MB | A3 | ver `df -Pm /` |
| Sin hosting/panel previos, sin paquetes de servicio ajenos, sin puertos ajenos, sin sitios nginx, sin bases, sin servicios systemd/cron propios, sin procesos `node` | A4 | vacío |
| `--ssh-desde <su IP>/32` conocida y estable | su proveedor de Internet | **suya** (condición P4) |
Servicios propios de la imagen de Oracle (agente de Oracle Cloud, `snap.*`, `iscsid`) los trata el instalador como propios de la imagen; si el preflight informa otros, se **detiene** y se revisan uno a uno: no se fuerza.

### A6. Reglas de seguridad existentes
En el servidor (solo lectura):
```powershell
R 'sudo -n iptables-save'
R 'sudo -n nft list ruleset'
R 'sudo -n ufw status'
R 'sudo -n systemctl is-enabled nftables'
R 'cat /etc/ssh/sshd_config.d/*.conf'
R 'sudo -n sshd -T'
```
Guarde la salida de `iptables-save`: las reglas de Oracle de la imagen **deben seguir intactas** después de instalar (verificación V3). En la **consola de Oracle** (no por SSH) revise y anote: *Security List* y *Network Security Groups* de la subred (hoy solo debe estar permitido SSH/22; **443 cerrado**), tabla de rutas y si la subred es pública. No cambie nada.

### A7. Disponibilidad de recursos gratuitos y costos (consola de Oracle; no se puede ver por SSH)
Anote, sin modificar nada: (a) tipo de cuenta (Always Free / prueba gratuita con créditos / de pago); (b) que la forma de la instancia sea `VM.Standard.A1.Flex` y que figure como elegible para **Always Free** (los nombres de menú de la consola pueden variar: busque *Governance & Administration → Limits, Quotas and Usage* y *Billing → Cost Analysis*); (c) tamaño del volumen de arranque y que el total de A1 (OCPU/memoria) y de almacenamiento esté dentro de los límites gratuitos; (d) que el costo acumulado sea 0. **Si hay cualquier cargo o recurso no gratuito: NO-GO** (criterio de `PRIMERA-INSTALACION.md`). Verifique también que la instancia no haya sido reclamada por inactividad (Oracle puede reclamar instancias Always Free inactivas): si está *Stopped* o fue recuperada, no la reinicie sin decidirlo con Walter.

### A8. Conexión de consola de emergencia (prepararla ANTES de la Parte B)
Cree en la consola de Oracle una *Console Connection* (consola serie) para la instancia y pruebe que abre. Es la vía de recuperación si el firewall del instalador cortara SSH (`sudo pricesmart-sandbox desbloquear-firewall`). Sin ella, **no** pase a la Parte B.

### A9. Entregable de la Parte A
Envíe `$Out` (revíselo antes: sin claves ni tokens) y las anotaciones de la consola de Oracle (A1.4, A6, A7). Con eso se decide GO/NO-GO para pedir autorización de la Parte B. Resultado esperado de la Parte A: **ninguna modificación en el servidor**.

## Parte B — Preparación F0–F3 (REQUIERE autorización expresa de Walter; modifica el servidor)
No ejecutar sin esa autorización. El runtime queda `DISABLED`, el interruptor `OFF`, 443 cerrado; no hay exposición pública ni credenciales de PriceSmart.

| Fase | Qué se hace | Compuerta de salida |
|---|---|---|
| F0 | Parte A completa y sin hallazgos; consola de emergencia probada; SHA aprobado con CI en verde (hoy **el SHA vigente al momento de instalar**, no el de `PRIMERA-INSTALACION.md`); claves de respaldo creadas en el equipo del propietario | GO escrito de Walter |
| F1 | `sudo apt-get update && sudo apt-get install -y git`; clonar y `git checkout <SHA>`; `sudo bash infra/pricesmart-sandbox/host/instalar.sh preflight --ssh-desde <SU_IP>/32` (solo lectura, pero requiere el repositorio en el servidor). Si hay hallazgos: **detenerse** | `preflight correcto` |
| F1 | `instalar ... --respaldo-destinatario age1...` y `postcheck` (con **segunda sesión SSH abierta**); luego **reinicio real** y `postcheck` otra vez | `"fallas":0` antes y después del reinicio (V4) |
| F2 | Copiar `respaldo-procedencia.key` al equipo del propietario; `pricesmart-sandbox respaldo`; exportación de solo lectura; `verificar-respaldo` con la clave del propietario | respaldo exportado y verificado fuera del servidor |
| F3 | Verificaciones V1–V10 de `PRIMERA-INSTALACION.md` §5 (arquitectura real, imagen mínima de Oracle, iptables intactas, reinicio, puertos desde Internet, recursos) | todas conformes |
Los comandos exactos están en `sandbox-instalador/PRIMERA-INSTALACION.md` §3–§5 (son Linux; se ejecutan dentro de la sesión SSH). Después de F3 el sandbox sigue cerrado: F4 (dominio, TLS, allowlist de PriceSmart) y F5–F6 dependen de D02 y de las demás decisiones y de una autorización aparte.

## Respaldo, recuperación y reversión
| Situación | Acción |
|---|---|
| Antes de la Parte B | Los datos del sandbox son **sintéticos y reproducibles**: no hay datos reales que respaldar. Si el límite gratuito lo permite, tome un respaldo del volumen de arranque desde la consola (verifique en la consola que no genera cargo) |
| SSH cortado por el firewall del instalador | Conexión de consola (A8) → `sudo pricesmart-sandbox desbloquear-firewall` → corregir `SSH_DESDE` en `/etc/pricesmart-sandbox/instalador.conf` → `instalar` |
| Instalación detenida (`BOOTSTRAP_PARTIAL`, `FINALIZE_FAILED`, `FOREIGN`) | No destruir nada: `pricesmart-sandbox estado` y la tabla de recuperación del README de `sandbox-instalador` |
| Reglas de Oracle alteradas o red perdida tras el reinicio | NO-GO: restaurar desde la consola de emergencia con las reglas guardadas en A6 |
| Cargo o recurso no gratuito | NO-GO: detener y decidir con Walter |
| NO-GO definitivo | Decisión del propietario: conservar evidencias y claves y terminar la instancia en la consola (sin datos reales que conservar). Claude no la termina |
Respaldos de la aplicación: cifrados con `age` (clave pública en el servidor, privada solo en el equipo del propietario), exportables por `rsync` con una clave SSH de solo lectura.
