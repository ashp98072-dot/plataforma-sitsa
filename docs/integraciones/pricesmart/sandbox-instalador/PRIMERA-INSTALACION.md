# Primera instalación real del sandbox PriceSmart (procedimiento preparado)

**Estado:** desarrollo técnico **congelado** (PR #709, Draft). Este procedimiento se ejecuta **solo** cuando exista una VM gratuita disponible y haya aprobación humana. No contrata servicios ni crea recursos facturables. No toca Hostinger, producción, Milenium, CxP ni Canecas.

Lo ejecuta el **propietario** en su propia cuenta. Nadie le pide por chat credenciales, claves privadas ni tokens. Las claves se generan y se guardan en el equipo del propietario.

El runtime queda en **`PRICESMART_RUNTIME_MODE=DISABLED`** con el interruptor en **OFF**. Esta instalación **no** habilita PriceSmart.

Procedimiento general y recuperación: [README](README.md). Resultados de CI: [EVIDENCIAS](EVIDENCIAS.md) y `evidencias/run-46468596489/`.

## 0. Condiciones previas (GO para empezar)
| # | Condición | Quién |
|---|---|---|
| P1 | Capacidad **Always Free** disponible (A1.Flex 1 OCPU / 6 GB o x86 equivalente gratuito), sin tarjeta cargada a recursos de pago | Propietario |
| P2 | SHA aprobado del PR #709 (el último con CI en verde) | Revisor |
| P3 | Aprobación humana explícita para instalar (no implica exposición pública) | Responsable |
| P4 | IP pública fija o conocida del propietario para `--ssh-desde` | Propietario |

Si falta alguna condición: **NO-GO**, no se crea nada.

## 1. Claves que nunca viven solo en el servidor (equipo del propietario)
| Archivo | Cómo | Uso |
|---|---|---|
| `respaldo-sandbox.key` | `age-keygen -o respaldo-sandbox.key` | Descifrar respaldos. Al servidor solo va la línea `age1…` |
| `~/.ssh/pricesmart-export` | `ssh-keygen -t ed25519 -f ~/.ssh/pricesmart-export` | Exportación de solo lectura. Al servidor solo va el `.pub` |
| `respaldo-procedencia.key` | Copiar de `/etc/pricesmart-sandbox/respaldo-procedencia.key` **después** de instalar (paso 4) | Recuperación ante desastre (`--clave-procedencia`) |

## 2. Crear la VM (consola de Oracle, propietario)
- Ubuntu 24.04 **Minimal** aarch64; VM.Standard.A1.Flex 1 OCPU / 6 GB; disco de arranque 47 GB.
- Security List / NSG: ingreso **solo TCP 22 desde `<TU_IP>/32`**. 80, 443, 3100 y 3306 **cerrados**.
- Habilitar la **consola serie** antes de instalar (es la vía de rescate si el firewall corta SSH).
- Sin IP reservada de pago, sin balanceador, sin volúmenes adicionales.

## 3. Instalación
```bash
sudo apt-get update && sudo apt-get install -y git
git clone <repo> plataforma-sitsa && cd plataforma-sitsa && git checkout <SHA aprobado>
sudo bash infra/pricesmart-sandbox/host/instalar.sh preflight --ssh-desde <TU_IP>/32
```
Si el preflight informa hallazgos: **detenerse** y revisarlos. No forzar.

```bash
sudo bash infra/pricesmart-sandbox/host/instalar.sh instalar --ssh-desde <TU_IP>/32 --respaldo-destinatario age1...
sudo bash infra/pricesmart-sandbox/host/instalar.sh postcheck
```
`postcheck` debe terminar con `"fallas":0`. Mantener **una segunda sesión SSH abierta** mientras se instala: si la nueva regla de firewall corta la conexión, la sesión abierta o la consola serie permiten `sudo pricesmart-sandbox desbloquear-firewall`.

## 4. Después de instalar
1. Copiar `/etc/pricesmart-sandbox/respaldo-procedencia.key` al equipo del propietario (por `scp` con la sesión del propietario). Guardarla junto a `respaldo-sandbox.key`.
2. `sudo pricesmart-sandbox respaldo` y `sudo pricesmart-sandbox habilitar-exportacion --clave-ssh "<contenido del .pub>"`.
3. Desde el equipo del propietario: `rsync -av -e "ssh -i ~/.ssh/pricesmart-export" pricesmart-export@<IP>: ./respaldos-sandbox/`.
4. `sudo pricesmart-sandbox verificar-respaldo <archivo> --identidad respaldo-sandbox.key` con una copia **temporal** de la clave, borrada al terminar.

## 5. Verificaciones que el CI no pudo hacer (obligatorias en la VM real)
| # | Verificación | Cómo | Esperado |
|---|---|---|---|
| V1 | Arquitectura real | `uname -m`, `lscpu` | `aarch64`, Neoverse-N1 (Ampere A1) |
| V2 | Imagen Minimal de Oracle | `instalar.sh dependencias` ya incluido en `instalar` | 35 herramientas verificadas, sin errores |
| V3 | Convivencia con iptables de Oracle | `sudo iptables-save` antes y después; `sudo nft list ruleset` | Reglas de Oracle **intactas**; tabla `inet pricesmart_sandbox` presente |
| V4 | **Reinicio real** | `sudo reboot`; al volver, `postcheck` | SSH accesible; firewall cargado; cuentas administrativas bloqueadas; app activa; `"fallas":0` |
| V5 | DHCP al arrancar con el firewall | Tras V4: `ip -4 addr`, `ip route` | IP y ruta por defecto presentes |
| V6 | Condición de arranque tras reinicio real | `sudo touch /var/lib/pricesmart-sandbox-instalador/restauracion-en-curso`, `sudo reboot`, `systemctl status pricesmart-sandbox`; luego retirar la marca y `systemctl start` | Con la marca **no** arranca (`ConditionResult=no`); sin la marca arranca |
| V7 | Puertos desde Internet | Desde el equipo del propietario: `nc -vz <IP> 80 443 3100 3306` | Todos cerrados; solo 22 desde `<TU_IP>` |
| V8 | SSH desde otro origen | Desde otra red (p. ej. datos móviles) | Rechazado |
| V9 | Exportación por Internet | Paso 4.3 | Archivos copiados, sumas verificadas; escritura y shell rechazadas |
| V10 | Recursos | `free -m`, `df -h`, `tiempo-instalacion` del log | Compilación completa sin OOM; disco suficiente |

V6 crea y retira una marca de prueba. Hacerlo **antes** de cargar datos reales de homologación.

## 6. Evidencias a conservar (sin secretos)
Guardar en `docs/integraciones/pricesmart/sandbox-instalador/evidencias/vm-real-<fecha>/`:
- `uname.txt`, `lscpu.txt`, `free.txt`, `df.txt`;
- `preflight.log`, `instalacion.log`, `postcheck-1.json`, `postcheck-tras-reinicio.json`;
- `iptables-antes.txt`, `iptables-despues.txt`, `nft-ruleset.txt`;
- resultado de V6, V7, V8 y V9 (salida de los comandos);
- SHA instalado (`git rev-parse HEAD`).

**Nunca** incluir: `runtime.env`, archivos `.secret`, `.key`, `respaldo-procedencia.key`, claves privadas SSH, contenido de `/etc/pricesmart-sandbox/` salvo `instalador.conf`. Antes de subir: `grep -rE "AGE-SECRET-KEY|PRIVATE KEY|homolog-ci1:[0-9a-f]{16}"` debe salir vacío.

## 7. Criterios GO / NO-GO
**GO** (instalación aceptada como sandbox operativo en `DISABLED`):
- `postcheck` con `"fallas":0` tras instalar **y** tras el reinicio real;
- V1–V10 conformes;
- respaldo exportado y verificado fuera del servidor, con las tres claves custodiadas;
- `PRICESMART_RUNTIME_MODE=DISABLED`, interruptor OFF y 503 en las rutas de PriceSmart.

**NO-GO** (cualquiera):
- hallazgos del preflight sin resolver;
- `postcheck` con fallas;
- algún puerto distinto de 22 accesible desde Internet;
- reglas de Oracle alteradas o pérdida de red tras el reinicio;
- cualquier cargo o recurso no gratuito en la cuenta.

GO **no** autoriza exposición pública, TLS, allowlist de PriceSmart ni habilitar el runtime: siguen bloqueados por D02, D06, D08, D09, D12, KMS, dominio/certificado y aprobación de exposición.

## 8. Reversión
| Situación | Acción |
|---|---|
| SSH cortado por el firewall | Consola serie → `sudo pricesmart-sandbox desbloquear-firewall` → corregir `SSH_DESDE` en `/etc/pricesmart-sandbox/instalador.conf` → `instalar` |
| Instalación detenida (`BOOTSTRAP_PARTIAL`, `FINALIZE_FAILED`, `FOREIGN`) | No destruir nada. `pricesmart-sandbox estado` y seguir el README (tabla de recuperación) |
| `restaurar` informa que la app NO respondió | La base y las cargas ya están restauradas. `journalctl -u pricesmart-sandbox`, corregir la causa y `postcheck` antes de darla por recuperada |
| NO-GO definitivo | El propietario **termina la instancia** en Oracle (sin datos reales que conservar). Conservar las evidencias y las claves |
