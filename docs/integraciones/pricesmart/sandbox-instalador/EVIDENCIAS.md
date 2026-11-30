# Evidencias del instalador del host — CI real en x86-64 y ARM64

**Corrida de referencia del código (congelación):** GitHub Actions `pricesmart-sandbox-host.yml`, run **46468596489**.
- Cabeza de la rama: `4adc55a335b4b896dfcb31724dee3448e8f4033d`. Para un PR, GitHub prueba el merge con `main`: `673f136f…`, que figura en `sha.txt` de los artefactos.
- Los artefactos de esta corrida se conservan, sin secretos, en [`evidencias/run-46468596489/`](evidencias/run-46468596489/).
- Los **cuatro** trabajos terminaron en verde: instalador x86-64, instalador ARM64, imagen mínima x86-64 e imagen mínima ARM64.
- El laboratorio E2E de PriceSmart (`pricesmart-lab.yml`) también quedó en verde sobre el mismo SHA.
- El SHA final del PR (este documento) y sus corridas figuran en la descripción del PR #709.

Todos los pasos corren con `bash -Eeuo pipefail`. Una **prueba negativa** demuestra que un postcheck con fallas pone el paso en rojo, y cada postcheck se valida además con `"fallas":0`. Las pruebas están versionadas en `infra/pricesmart-sandbox/host/pruebas/`.

## Resultados (idénticos en x86-64 y ARM64: 101 comprobaciones OK, 0 fallas)
| Área | Qué se probó | Resultado |
|---|---|---|
| Preflight negativo | El runner (con apache2, mysql-server, docker, podman, php-fpm/postgresql y unidades systemd propias) se **rechaza** sin instalar nada | ✓ 10 hallazgos en x86-64, 7 en ARM64 |
| Instalación | Compilación limitada a 1 CPU / 6 GB; firewall **real** cargado | ✓ 225 s / 280 s |
| Postcheck | 25 comprobaciones; también tras reinstalar, tras recuperar `ABSENT` y `APPLIED`, y tras restaurar | `fallas: 0` en todos |
| CI detecta fallas | Paso con postcheck fallido (restauración pendiente) → `failure`; el siguiente paso lo exige | ✓ |
| Idempotencia | Segunda ejecución sin recompilar | ✓ |
| Firewall: orígenes | SSH desde el origen autorizado (10.201.0.2/32) sí; desde otro origen, no | ✓ |
| Firewall: puertos | 80, 443, 3100 y 3306 inaccesibles desde ambos orígenes | ✓ |
| Firewall: reglas previas | Reglas iptables al estilo de Oracle (incluido REJECT) y una tabla nftables ajena: **intactas**, y conviven con la del sandbox | ✓ |
| Firewall: control negativo y recuperación | `desbloquear-firewall` devuelve el acceso; las sondas detectan accesos reales; `reactivar-firewall` lo cierra de nuevo | ✓ |
| Firewall: persistencia | Se vacían **todas** las reglas (estado de un arranque) y la unidad propia vuelve a cargar la tabla; unidad habilitada en `sysinit.target` | ✓ (**sin** reinicio real: no es posible en CI) |
| Cuentas administrativas | Tras una interrupción simulada (marca + cuenta desbloqueada): la unidad de arranque las vuelve a bloquear, el monitoreo alerta y la siguiente ejecución las recupera | ✓ |
| Respaldo | Base y cargas (subcarpetas, nombre con espacio, binario de 200 KB). Unidad programada por systemd. La app se reanuda siempre | ✓ |
| Restauración | Base y cargas **exactas** (un archivo intruso se retira), permisos 0600, privilegios sin cambios | ✓ |
| Respaldos rechazados sin detener la app ni tocar la base | Corrupto (suma original); corrupto con suma recalculada (cifrado autenticado); alterado sin clave de procedencia; con `GRANT`; con comando del cliente `\!`; ruta que escapa; enlace simbólico; miembro extra; de otra instalación | ✓ 9 casos |
| Restauración con la app sin respuesta | La app se simula colgada (no responde en loopback). `restaurar` restaura base y cargas, agota la espera (8 s en la prueba, 120 s por omisión) y **termina con error explícito**, sin éxito silencioso. Al retirar la simulación, postcheck limpio | ✓ |
| Restauración interrumpida | `kill -9` a mitad de la importación → marca de restauración incompleta, app detenida, `instalar` se niega a arrancarla → repetir `restaurar` completa todo | ✓ |
| Exportación | Copia por SSH de solo lectura (`rrsync -ro`, `restrict`), sumas verificadas. Escritura, shell, reenvío de puertos y lectura fuera del directorio, rechazados | ✓ |
| Monitoreo | Cuenta `monitor` y salud del host, sin alertas | ✓ |
| Exclusión mutua (`flock`) | Con una restauración REAL en curso (pausada y con la cuenta de restauración desbloqueada), estas siete operaciones se rechazan de inmediato y no tocan nada: `instalar`, `respaldo`, `restaurar`, `estado`, `bloquear-admin`, `reactivar-firewall` y `habilitar-exportacion`. La cuenta en uso no se altera. El postcheck informa `SIN_OPERACION_EN_CURSO=false` sin interferir, y el monitoreo detecta la operación sin alertas falsas | ✓ |
| Arranque condicionado | Con la marca de restauración incompleta: `systemctl start` no arranca la app (`ConditionResult=no`), tampoco tras `daemon-reexec` (equivalente sin reiniciar). Sin la marca, arranca | ✓ (**sin** reinicio real) |
| Sesiones privilegiadas | Cliente de la cuenta de restauración muerto con una consulta en curso: **la sesión SIGUE abierta en el servidor** (riesgo reproducido). Al recuperar las cuentas se cierra; tras una restauración interrumpida no queda ninguna sesión administrativa | ✓ |
| Desastre: preparación | Canario y cargas → respaldo → **exportación por SSH** de solo lectura a una custodia externa, junto con la clave age y la clave HMAC | ✓ |
| Desastre: desinstalación | Desinstalación **completa**: servicios, datos, configuración, secretos, usuarios, firewall y respaldos locales. Solo queda la custodia externa | ✓ |
| Desastre: instalación nueva | Instalación nueva con secretos **distintos**: postcheck limpio y sin los datos ni las cargas | ✓ |
| Desastre: negativos | Sin la clave HMAC custodiada, sin `--servidor-nuevo`, con otra clave age y con otra clave HMAC → rechazados sin tocar la app ni la base | ✓ 4 casos |
| Desastre: recuperación | Datos (canario y marcadores) y cargas exactos. Permisos (dueño, 0600, 0700). Se conservan los secretos nuevos. Identidad `homolog-ci1`, `DISABLED`, interruptor `OFF`, secretos 0600 root, 503 y postcheck limpio | ✓ |
| Imagen mínima | Contenedor `ubuntu:24.04` limpio → `instalar.sh dependencias`: 35 herramientas verificadas | ✓ en ambas arquitecturas |

## Matriz de compatibilidad
| Componente | Versión | x86-64 | ARM64 (aarch64) | Observaciones |
|---|---|---|---|---|
| Ubuntu | 24.04.5 LTS (noble) | ✓ | ✓ | Runner (Server completa) y contenedor `ubuntu:24.04` (más reducido que la imagen *Minimal* de Oracle) |
| CPU de prueba | — | Intel Xeon 6975P-C | Neoverse-N2 | Ampere A1 es Neoverse-N1: **no** probado |
| Node.js | v22.23.5 (SHA-256 fijado) | ✓ | ✓ | |
| Next.js | 16.4.6 | ✓ build + start | ✓ build + start | Dependencias nativas del lockfile ejercitadas en el build |
| `sharp` | 0.35.5 | instalado | instalado | No ejercitado |
| MariaDB | 11.8.9 (`ubu2404`, huella fijada) | ✓ | ✓ | Instancia dedicada; `apt-mark hold` |
| nginx | 1.24.0 | ✓ | ✓ | |
| nftables + iptables-nft | Ubuntu 24.04 | ✓ **cargado** | ✓ **cargado** | Unidad propia; convivencia con iptables probada |
| OpenSSH + rrsync | Ubuntu 24.04 | ✓ | ✓ | Exportación de solo lectura |
| age | Ubuntu 24.04 | ✓ | ✓ | |
| systemd | 255 | ✓ | ✓ | Unidades de app, firewall, cuentas, respaldo y monitoreo ejecutadas |

## Consumo de recursos (run 46448683515, compilación a 1 CPU / 6 GB; sin cambios en la run 46462573137: `next build` 140 s / 185 s, pico 3,4 GB)
| Medida | x86-64 | ARM64 |
|---|---|---|
| `npm ci` | 12,0 s; pico 432 MB | 15,7 s; pico 431 MB |
| `next build` (heap 4096 MB) | 137 s; pico 3,28 GB | 184 s; pico 3,27 GB |
| App en reposo / pico tras 600 solicitudes | 82 / 111 MB | 81 / 112 MB |
| MariaDB en reposo / pico | 178 / 179 MB | 180 / 181 MB |
| Disco: app / datos | 1053 / 188 MB | 1038 / 188 MB |

**Conclusión de recursos:** sin cambios respecto de la auditoría anterior. 1 OCPU / 6 GB alcanzan para compilar (con el heap de 4 GB; el instalador añade 2 GB de swap como margen en hosts de menos de 8 GB) y para operar en `DISABLED`. La carga con el runtime habilitado no es medible hasta D02, KMS y D06.

## Defectos encontrados por el CI en la ronda de cierre y corregidos
1. **Un comando rechazado por el cerrojo bloqueaba la cuenta que usaba la operación en curso.** Su trampa de salida veía la marca de cuentas de la otra operación. Ahora solo el proceso que tiene el cerrojo actúa sobre las cuentas.
2. `restaurar` arrancaba la app sin esperar a que estuviera lista; ahora espera y, si se agota el plazo, **devuelve error explícito** (ajuste de la congelación).
3. Sesiones privilegiadas abiertas tras la muerte del cliente (riesgo reproducido): ahora se cierran al bloquear las cuentas.

## Defectos encontrados por el CI en la ronda anterior y corregidos
1. `@@server_uuid` no existe en MariaDB: la identidad de la instancia ahora es un identificador propio que nace con el directorio de datos.
2. Las unidades de arranque y de respaldo invocaban `/usr/local/sbin/pricesmart-sandbox`, un enlace a un script sin bit de ejecución (`100644`), y fallaban por systemd. Ahora invocan `bash` explícitamente; además, el bit de ejecución queda versionado.
3. Avisos de shellcheck en los scripts de prueba.

## No verificado (pendiente de la VM real)
- Ampere A1 (Neoverse-N1) y la imagen Oracle Ubuntu 24.04 **Minimal** completa, con systemd y cloud-init. Se probó una imagen aún más reducida (contenedor), pero solo hasta la instalación de dependencias.
- Un **reinicio real** con el firewall, la unidad de cuentas y la condición de arranque (se probaron la recarga de la unidad y `daemon-reexec`); las reglas iptables reales de Oracle (se probaron reglas equivalentes); DHCP al arrancar con el firewall cargado.
- Security List / NSG de la VCN, DNS, TLS definitivo, allowlist con las IPs de PriceSmart.
- Exportación desde el equipo del propietario a través de Internet (se probó por loopback).
