# Sandbox de homologación independiente del proveedor (ARM64 y x86-64)

Estado: **PREPARADO; NO ejecutado en ningún proveedor.** Oracle Cloud rechazó los seis intentos de crear la instancia por falta de capacidad; existe un Stack de Terraform guardado en la consola de Oracle (**solo referencia de configuración**: aquí no se usa, no se crea ni se aplica nada). Este documento fija qué necesita el instalador del host, de modo que cualquier VPS con Ubuntu 24.04 sirva igual. **No se contrata ningún recurso ni se ejecuta aprovisionamiento.** El destino es homologación y pruebas, **no producción definitiva**; el runtime permanece `DISABLED` y 443 cerrado hasta D02 y las decisiones pendientes.

## 1. Qué es independiente del proveedor (VERIFICADO TÉCNICAMENTE en CI)
| Pieza | Evidencia |
|---|---|
| Instalador del host `infra/pricesmart-sandbox/host/instalar.sh` (`preflight` → `instalar` → `postcheck`, idempotente) | workflow «Sandbox PriceSmart — instalador del host» en Ubuntu 24.04 limpia, **x86-64 y ARM64 nativo** |
| Selección de arquitectura (`uname -m`: `aarch64`/`arm64` → `arm64`; `x86_64`/`amd64` → `x64`), Node 22 con SHA-256 fijado **por arquitectura** (`versiones.env`) y MariaDB 11.8.9 oficial por `dpkg --print-architecture` | `instalar.sh` + CI en ambas arquitecturas |
| Firewall propio (`nftables`, unidad aparte, sin `flush ruleset`) que convive con las reglas del proveedor; SSH solo desde `--ssh-desde` | evidencias `firewall-*` |
| MariaDB solo en loopback con cuentas de mínimo privilegio; nginx con 3 rutas; systemd endurecido; respaldos cifrados (`age`); monitoreo | `provision.mjs`, `verify-exposure` |

Nada del instalador nombra a Oracle: lo específico de un proveedor es **solo la red de la nube** (grupos de seguridad) y el acceso de emergencia.

## 2. Perfil mínimo del servidor (cualquier proveedor)
| Requisito | Valor | Observación |
|---|---|---|
| SO | Ubuntu **24.04 LTS** | el `preflight` falla en otro |
| Arquitectura | ARM64 (aarch64) **o** x86-64 | misma instalación; elegir la que el proveedor tenga disponible |
| RAM | ≥ 3 500 MB (el preflight); **6 GB o más recomendado** | con ≤ 8 GB sin swap el instalador recomienda `--swap 2048` (la compilación de Next.js usa > 2 GB en picos) |
| Disco libre en `/` | ≥ 15 000 MB | |
| CPU | 1 vCPU funciona (compilación lenta); 2 vCPU o más recomendado | medir `medida-next-build.txt` en la primera instalación |
| Servidor dedicado | sin otras aplicaciones, bases ni servicios | el `preflight` falla si los encuentra (no se instala sobre algo ajeno) |
| Salida a Internet | repositorios de apt, `archive.mariadb.org` (clave con huella fijada), descarga de Node con SHA-256 fijado, el repositorio Git del proyecto | si un firewall de salida lo impide, el preflight lo informa |
| Entrada | SSH solo desde la IP del administrador; **443 cerrado** hasta F4 | |

## 3. Qué cambia por proveedor (lista de comprobación)
| Tema | Oracle Cloud | VPS genérico (Hostinger u otro) |
|---|---|---|
| Red de la nube | Security List/NSG: SSH solo desde la IP del administrador; 443 cerrado | panel del proveedor o `ufw`/`nftables` del host: igual política |
| Reglas existentes de la imagen | las imágenes traen iptables propias: el instalador convive (V3/V4 se repiten en la VM real) | normalmente vacías |
| Acceso de emergencia | consola serie / de emergencia de Oracle | consola VNC/serie o modo rescate del proveedor: **probarla ANTES de instalar** |
| Datos y respaldos | volumen de arranque (respaldo del volumen si es gratuito) | instantánea del proveedor (verificar si tiene costo) |
| Costo | solo Always Free; cualquier cargo = NO-GO | **no se contrata**: la decisión de comprar es del propietario |
| Terraform | Stack guardado: reutilizable como referencia de forma/imagen/red | no aplica |

## 4. Procedimiento (idéntico en cualquier proveedor; lo ejecuta Walter, no Claude)
1. **Solo lectura**: verificar arquitectura, SO, recursos y que el servidor esté dedicado (Parte A de `ORACLE-VERIFICACION-WINDOWS.md`; los comandos son de Linux y valen para cualquier proveedor; solo cambia cómo se obtiene la IP y la clave).
2. Probar el acceso de emergencia del proveedor.
3. `preflight` (solo lectura) → corregir hallazgos.
4. `instalar` en modo `DISABLED` con un **SHA aprobado de CI en verde** → `postcheck` → reinicio real → `postcheck`.
5. Respaldo exportado y verificado; claves custodiadas fuera del servidor.
6. Dominio, certificado y allowlist de PriceSmart (F4) y D02/KMS (F5): fuera de este documento.
Las instrucciones paso a paso para **PowerShell 5.1** (sin `&&`, `||` ni `?.`) están en `ORACLE-VERIFICACION-WINDOWS.md`.

## 5. Si el proveedor no tiene capacidad (como Oracle ARM)
No se improvisa: opciones, de menor a mayor decisión del propietario —
1. Reintentar en otra hora o dominio de disponibilidad con la misma forma (no cuesta).
2. Usar la misma instalación en **x86-64** de cualquier proveedor con Ubuntu 24.04 y el perfil de §2 (el instalador está verificado en x86-64).
3. Medir primero con las pruebas de capacidad (`PLAN-CAPACIDAD-VPS.md`) para saber qué perfil hace falta antes de elegir.
Cualquier opción con costo o contratación requiere decisión y autorización expresa del propietario; Claude no contrata ni aprovisiona.

## 6. Qué NO cubre
No habilita el runtime, no abre puertos, no registra DNS, no emite certificados, no sustituye D02 ni la revisión humana de `evaluateSandboxExposure`, y no convierte este sandbox en producción.
