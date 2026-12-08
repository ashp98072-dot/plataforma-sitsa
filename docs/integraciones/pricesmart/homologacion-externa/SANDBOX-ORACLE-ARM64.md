# Preparación del sandbox de homologación en Oracle Cloud (ARM64 Ampere A1)

> **Actualización API-18B:** Oracle rechazó los seis intentos de crear la instancia por falta de capacidad. La preparación es independiente del proveedor y de la arquitectura (ARM64 y x86-64): ver `INSTALACION-INDEPENDIENTE-PROVEEDOR.md`. Este documento conserva el detalle específico de Oracle.

Estado: **PREPARADO en el código y verificado en CI; NO instalado.** Según el propietario **ya existe** en Oracle Cloud una instancia `pricesmart-sandbox` (región Ashburn, Ampere A1 ARM64, Ubuntu 24.04, 1 OCPU, 6 GB de RAM). **Claude no ha verificado su disponibilidad ni su configuración actual**: la guía `ORACLE-VERIFICACION-WINDOWS.md` indica cómo comprobarlo por SSH en solo lectura. Claude no creó ninguna cuenta, VM, dominio ni certificado, no se contrató nada y no se tocó Hostinger ni producción. `PRICESMART_RUNTIME_MODE` permanece `DISABLED`. Este documento ordena lo que ya existe y lo que falta; no sustituye a `sandbox-instalador/PRIMERA-INSTALACION.md` (procedimiento) ni a `sandbox-preparacion/README.md` (plantillas y verificación de exposición).

## 1. Qué está listo (VERIFICADO TÉCNICAMENTE)
| Pieza | Evidencia |
|---|---|
| Instalador del host (`infra/pricesmart-sandbox/host/instalar.sh`: preflight, instalar, postcheck, respaldo, desbloqueo de firewall) | CI en Ubuntu 24.04 limpia **x86-64 y ARM64 nativo**; workflow `Sandbox PriceSmart — instalador del host`; evidencias en `sandbox-instalador/evidencias/` |
| MariaDB 11.8.9 oficial (huella de clave fijada), Node 22 con SHA-256 fijado, cuentas `app`/`worker`/`monitor` de mínimo privilegio | `provision.mjs` P1–P15 (CI con MariaDB real) |
| nginx con solo 3 rutas, TLS 1.2/1.3, allowlist + `deny all`, límites de cuerpo y tasa; systemd endurecido; MariaDB solo en loopback | `provision.mjs plan` + `verify-exposure` (30 reglas) |
| Convivencia con iptables/nftables de las imágenes de Oracle (unidad propia, sin `flush ruleset`) | evidencia `firewall-iptables-antes/despues` en CI; **V3 se repite en la VM real** |
| Respaldo cifrado (`age`), exportación de solo lectura, desastre y recuperación | evidencias de CI |
| Kill switch por archivo (falla cerrado), modos `DISABLED` → `READ_ONLY` → `ENABLED` | pruebas de runtime |
| Colección Postman, OpenAPI y matriz para la fase conjunta | esta carpeta |

## 2. Qué NO existe todavía (bloquea las pruebas conjuntas)
1. **Verificar la instancia existente** (identidad, estado *Running*, arquitectura, SO, recursos, servicios y puertos, reglas de seguridad y que siga dentro de lo gratuito): `ORACLE-VERIFICACION-WINDOWS.md`, Parte A. No se crea otra instancia.
2. **Dominio y certificado TLS públicos** (hoy el instalador usa TLS provisional).
3. **Allowlist de IP de PriceSmart** (D02-6) en el proxy **y** en la Security List/NSG de Oracle (443 sigue cerrado hasta entonces).
4. **D02**: mecanismo de autenticación y verificador externo (`evaluateSandboxExposure` exige `verifier.kind=EXTERNAL`; el verificador sintético de laboratorio no se usa para acceso externo).
5. **KMS/HSM** revisado y seleccionado (`REVIEWED_KMS_ADAPTERS` vacío).
6. Decisiones D06/D07/D08/D09 ratificadas; D13 sigue pendiente.
7. **SHA aprobado:** el procedimiento de instalación debe usar un SHA con CI en verde aprobado por el revisor (condición P2). El mencionado en `PRIMERA-INSTALACION.md` es anterior; hay que fijar el vigente al momento de instalar.

## 3. Secuencia propuesta (cada paso con compuerta; ninguno se ejecuta sin autorización)
| Fase | Qué | Compuerta de salida |
|---|---|---|
| F0 | **Verificar la instancia existente** (Parte A de `ORACLE-VERIFICACION-WINDOWS.md`, solo lectura) y probar la consola de emergencia | Parte A sin hallazgos; V1: `aarch64`, Neoverse-N1; GO escrito de Walter para F1 |
| F1 | `preflight` → `instalar` (modo `DISABLED`) → `postcheck` | `"fallas":0`; **reinicio real** y `postcheck` otra vez (V4) |
| F2 | Respaldo exportado y verificado; claves custodiadas fuera del servidor | `verificar-respaldo` con la clave del propietario |
| F3 | Verificaciones V1–V10 que el CI no puede hacer (puertos desde Internet, reglas de Oracle intactas, recursos) | todas conformes |
| F4 | Dominio, certificado público y allowlist de PriceSmart | `verify-exposure` sin fallas; 443 solo para las IP acordadas |
| F5 | Ratificar D02 (verificador externo) y KMS; aprobación humana de `evaluateSandboxExposure` | sin bloqueantes |
| F6 | `READ_ONLY` → verificar → `ENABLED` solo con ACK y decisiones ratificadas | matriz de homologación ejecutada con PriceSmart |

F0–F3 pueden hacerse sin PriceSmart y dejan el sandbox cerrado (503): **D13 no los bloquea** (ver niveles en `MATRIZ-HOMOLOGACION.md` §3). Cada paso que modifica el servidor (F1 en adelante) requiere autorización expresa de Walter. F4–F6 dependen de decisiones externas.

## 4. Riesgos y controles
| Riesgo | Control existente | Pendiente |
|---|---|---|
| Capacidad ARM no disponible en la región | instalador también verificado en x86-64 | decisión del propietario si hay que cambiar de forma |
| Reglas de red de Oracle alteradas por el firewall del instalador | unidad propia; `desbloquear-firewall` por consola serie | repetir V3/V4 en la VM real |
| Exposición accidental | 443 cerrado, runtime `DISABLED`, kill switch, `verify-exposure` | revisión humana antes de F4 |
| Costos | solo Always Free; NO-GO ante cualquier cargo | confirmar en la consola (propietario) |
| Datos reales en el sandbox | datos sintéticos y reproducibles; sin respaldo de datos reales | — |

## 5. Conexiones a MariaDB (H29)
Con 1 OCPU y 6 GB, `max-connections=40` (`infra/pricesmart-sandbox/mariadb.cnf`). La aplicación usa **un solo pool de 15** por proceso (corrección de H29), el trabajador de homologación 5 y se reservan 10 para administración, respaldo y monitor: **30 ≤ 40** (comprobado por una prueba estática). No se sube `max-connections` para «arreglar» saturaciones: una saturación es un hallazgo. La verificación de la instancia (`ORACLE-VERIFICACION-WINDOWS.md`) no requiere conexiones a la base.

## 6. Autenticación y exposición (D02)
D02 sigue **pendiente**. La firma de laboratorio (`x-lab-evidence`, HMAC con la clave del run) existe solo para el laboratorio local y para la copia temporal que usa Newman en las pruebas; **nunca** se usa ni se configura en este sandbox ni en cualquier exposición externa. Sin un verificador externo ratificado (`verifier.kind=EXTERNAL`), `evaluateSandboxExposure` no autoriza la exposición y 443 permanece cerrado; la instancia solo puede quedar en `DISABLED` y sin acceso de PriceSmart.

## 7. Cobertura de la preparación solicitada (API-17) — estado por requisito
Estado: **PREPARADO y VERIFICADO TÉCNICAMENTE en CI; NADA ejecutado en la instancia real** (lo ejecuta Walter, F0 solo lectura). «Pendiente VM» = solo comprobable en la instancia Oracle.
| Requisito | Dónde está | Evidencia hoy | Pendiente VM |
|---|---|---|---|
| Recursos disponibles | `ORACLE-VERIFICACION-WINDOWS.md` A3/A7 (RAM ≥ 3500 MB, disco ≥ 15000 MB, swap 2048 recomendado con 6 GB) | `preflight` del instalador (CI) | medir en la VM; confirmar en la consola que sigue dentro de Always Free |
| Compatibilidad ARM64 | instalador y `verificar` con binarios ARM64 (Node 22 SHA-256 fijado, MariaDB 11.8.9 oficial) | workflow del instalador: x86-64 **y ARM64 nativo** en verde | V1: `aarch64` / Neoverse-N1 |
| Instalación reproducible de Next.js y MariaDB | `instalar.sh` (`next build` con heap de V8 acotado, `app.sha`, `versiones.env`) y `provision.mjs` | idempotencia y reinstalación verificadas en CI (`app.sha`) | primera instalación real con SHA aprobado; **medir la compilación con 1 OCPU/6 GB** (`medida-next-build.txt`) |
| HTTPS | `nginx.conf` (TLS 1.2/1.3, 3 rutas, allowlist) | `verify-exposure` (30 reglas) | dominio y certificado públicos (F4; hoy TLS provisional) |
| Firewall y aislamiento de BD | `nftables.conf`, `isolation.json`, MariaDB solo en loopback, cuentas `app`/`worker`/`monitor` | `provision.mjs` P1–P15 con MariaDB real; convivencia con iptables de Oracle | V3: puertos vistos desde Internet; Security List/NSG de Oracle |
| Servicios persistentes | unidades systemd endurecidas (`infra/pricesmart-sandbox/systemd`, `host/systemd`) | reinicio simulado y `postcheck` | **reinicio real** (V4) |
| Monitoreo | `host/monitoreo.mjs` (cuenta `monitor`) | prueba en CI | alertas/cron en la VM |
| Respaldos | `backup.sh` cifrado con `age`, exportación de solo lectura, `verificar-respaldo` | desastre y recuperación en CI | clave del propietario; primer respaldo y restauración reales (F2) |
| Procedimiento de recuperación | `ORACLE-VERIFICACION-WINDOWS.md` «Respaldo, recuperación y reversión»; `desbloquear-firewall` por consola serie | evidencia `firewall-*` en CI | probar la consola de emergencia (A8) ANTES de F1 |
| Instrucciones PowerShell 5.1 para Walter | `ORACLE-VERIFICACION-WINDOWS.md` (Parte A solo lectura; Parte B con autorización) | revisadas sin `&&`, `||` ni `?.` | ejecución por Walter |
**Límite de capacidad (relevante para el dimensionamiento):** la instancia es de 1 OCPU y 6 GB; es un entorno de homologación y pruebas, **no** de producción definitiva. Las cifras del plan de capacidad (`PLAN-CAPACIDAD-VPS.md`) no se extrapolan a esta instancia.

## 8. Lo que este documento no hace
No contrata, no provisiona, no abre puertos, no registra DNS y no habilita el runtime. Todo eso requiere autorización expresa del propietario.
