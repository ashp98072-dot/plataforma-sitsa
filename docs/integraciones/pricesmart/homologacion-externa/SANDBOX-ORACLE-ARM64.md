# Preparación del sandbox de homologación en Oracle Cloud (ARM64 Ampere A1)

Estado: **PREPARADO en el código y verificado en CI; NO instalado.** No se creó ninguna cuenta, VM, dominio ni certificado, no hay costos, no se tocó Hostinger ni producción. `PRICESMART_RUNTIME_MODE` permanece `DISABLED`. Este documento ordena lo que ya existe y lo que falta; no sustituye a `sandbox-instalador/PRIMERA-INSTALACION.md` (procedimiento) ni a `sandbox-preparacion/README.md` (plantillas y verificación de exposición).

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
1. **VM Ampere A1** y capacidad Always Free disponible (decisión y cuenta del propietario; sin tarjeta cargada a recursos de pago, ver condición P1).
2. **Dominio y certificado TLS públicos** (hoy el instalador usa TLS provisional).
3. **Allowlist de IP de PriceSmart** (D02-6) en el proxy **y** en la Security List/NSG de Oracle (443 sigue cerrado hasta entonces).
4. **D02**: mecanismo de autenticación y verificador externo (`evaluateSandboxExposure` exige `verifier.kind=EXTERNAL`; el verificador sintético de laboratorio no se usa para acceso externo).
5. **KMS/HSM** revisado y seleccionado (`REVIEWED_KMS_ADAPTERS` vacío).
6. Decisiones D06/D07/D08/D09 ratificadas; D13 sigue pendiente.
7. **SHA aprobado:** el procedimiento de instalación debe usar un SHA con CI en verde aprobado por el revisor (condición P2). El mencionado en `PRIMERA-INSTALACION.md` es anterior; hay que fijar el vigente al momento de instalar.

## 3. Secuencia propuesta (cada paso con compuerta; ninguno se ejecuta sin autorización)
| Fase | Qué | Compuerta de salida |
|---|---|---|
| F0 | Autorizar y crear la VM (propietario, consola de Oracle) | V1: `aarch64`, Neoverse-N1 |
| F1 | `preflight` → `instalar` (modo `DISABLED`) → `postcheck` | `"fallas":0`; **reinicio real** y `postcheck` otra vez (V4) |
| F2 | Respaldo exportado y verificado; claves custodiadas fuera del servidor | `verificar-respaldo` con la clave del propietario |
| F3 | Verificaciones V1–V10 que el CI no puede hacer (puertos desde Internet, reglas de Oracle intactas, recursos) | todas conformes |
| F4 | Dominio, certificado público y allowlist de PriceSmart | `verify-exposure` sin fallas; 443 solo para las IP acordadas |
| F5 | Ratificar D02 (verificador externo) y KMS; aprobación humana de `evaluateSandboxExposure` | sin bloqueantes |
| F6 | `READ_ONLY` → verificar → `ENABLED` solo con ACK y decisiones ratificadas | matriz de homologación ejecutada con PriceSmart |

F0–F3 pueden hacerse sin PriceSmart y dejan el sandbox cerrado (503). F4–F6 dependen de decisiones externas.

## 4. Riesgos y controles
| Riesgo | Control existente | Pendiente |
|---|---|---|
| Capacidad ARM no disponible en la región | instalador también verificado en x86-64 | decisión del propietario si hay que cambiar de forma |
| Reglas de red de Oracle alteradas por el firewall del instalador | unidad propia; `desbloquear-firewall` por consola serie | repetir V3/V4 en la VM real |
| Exposición accidental | 443 cerrado, runtime `DISABLED`, kill switch, `verify-exposure` | revisión humana antes de F4 |
| Costos | solo Always Free; NO-GO ante cualquier cargo | confirmar en la consola (propietario) |
| Datos reales en el sandbox | datos sintéticos y reproducibles; sin respaldo de datos reales | — |

## 5. Lo que este documento no hace
No contrata, no provisiona, no abre puertos, no registra DNS y no habilita el runtime. Todo eso requiere autorización expresa del propietario.
