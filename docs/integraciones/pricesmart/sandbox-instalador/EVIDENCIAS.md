# Evidencias del instalador del host — CI real en x86-64 y ARM64

**Corrida de referencia:** GitHub Actions `pricesmart-sandbox-host.yml`, run **46434997374**, código en el SHA `8af52cc3a39a115d512467bf320dfd3cccc90c04`.
- Los dos trabajos terminaron en verde.
- Los artefactos `evidencias-sandbox-host-x86-64` y `evidencias-sandbox-host-arm64` se conservan 30 días.
- El laboratorio E2E de PriceSmart (`pricesmart-lab.yml`) también quedó en verde sobre el mismo SHA.

Cada trabajo parte de una máquina Ubuntu 24.04 de GitHub **limpia** (se elimina el MySQL preinstalado) y ejecuta el instalador real como root. La compilación corre limitada con systemd a `CPUQuota=100% MemoryMax=6G MemorySwapMax=0`, lo que equivale a 1 CPU y 6 GB sin swap.

## Qué se ejecutó y su resultado (ambas arquitecturas)
| Paso | x86-64 | ARM64 |
|---|---|---|
| Preflight | ✓ | ✓ (`arm64, 4 CPU (Neoverse-N2)`) |
| Instalación completa: paquetes, MariaDB dedicada, compilación, aprovisionamiento, entorno, servicios, firewall (validado), respaldo y monitoreo | ✓ 239 s | ✓ 284 s |
| Postcheck: 20 comprobaciones (21 en un host real: también la carga del firewall), incluida `verify-exposure` (`ok: true`, `authorizesExposure: false`) | `fallas: 0` | `fallas: 0` |
| Idempotencia: segunda ejecución sin recompilar | ✓ 3,2 s, `fallas: 0` | ✓ 4,3 s, `fallas: 0` |
| Monitoreo con la cuenta `monitor` y salud del host | `alertas: []` | `alertas: []` |
| Respaldo cifrado `age` → daño controlado → postcheck lo detecta (`fallas: 1`) → restauración → postcheck | ✓ `fallas: 0` | ✓ `fallas: 0` |
| Restauración de un respaldo de OTRA instalación | rechazada ✓ | rechazada ✓ |
| Recuperación de `ABSENT` (tras `destroy`) y de `APPLIED` (cortado antes de `finalize`) | ✓ ambas `fallas: 0` | ✓ ambas `fallas: 0` |
| Ruta PriceSmart con el runtime `DISABLED` | 503 `DISABLED` ✓ | 503 `DISABLED` ✓ |
| Evidencias sin secretos (el CI aborta si aparecen) | ✓ | ✓ |

## Matriz de compatibilidad
| Componente | Versión | x86-64 | ARM64 (aarch64) | Observaciones |
|---|---|---|---|---|
| Ubuntu | 24.04.5 LTS (noble) | ✓ | ✓ | Imagen de runner (Server completa), **no** la imagen *Minimal* de Oracle |
| Node.js | v22.23.5 (binario oficial, SHA-256 fijado) | ✓ | ✓ | `engines` del proyecto: `^22.12.0` |
| Next.js | 16.4.6 (Turbopack) | ✓ build + start | ✓ build + start | SWC `linux-arm64-gnu` del lockfile |
| Dependencias nativas de la compilación (`@next/swc`, `lightningcss`, `@tailwindcss/oxide`) | lockfile | ✓ | ✓ | Ejercitadas en `next build` |
| `sharp` (`@img/sharp-linux-arm64`) | 0.35.5 | instalado | instalado | **No ejercitado** (la optimización de imágenes no se probó) |
| MariaDB | 11.8.9 (`ubu2404`, repositorio oficial, huella fijada) | ✓ | ✓ | Instancia dedicada; `apt-mark hold` |
| nginx | 1.24.0 (Ubuntu) | ✓ `nginx -t` y proxy | ✓ | TLS autofirmado provisional |
| nftables | Ubuntu 24.04 | sintaxis ✓ (`nft -c`) | sintaxis ✓ | **No cargado en CI**: cortaría la conexión del runner |
| age | Ubuntu 24.04 | ✓ | ✓ | Cifrado y descifrado de respaldos |
| systemd (unidad endurecida, temporizadores) | 255 | ✓ | ✓ | Monitoreo ejecutado a mano; temporizadores habilitados |

**ARM64 SÍ se validó de forma nativa**, en el runner `ubuntu-24.04-arm` (CPU Neoverse-N2). **No** se validó en Ampere A1 (Neoverse-N1) ni en la imagen Minimal de Oracle; queda para la primera instalación real.

## Consumo de recursos (medido)
| Medida | x86-64 | ARM64 |
|---|---|---|
| `npm ci` (1 CPU / 6 GB) | 11,7 s; pico 436 MB | 15,7 s; pico 434 MB |
| `next build` (1 CPU / 6 GB, heap 4096 MB) | 139 s; pico **3,13 GB** | 177 s; pico **3,18 GB** |
| App `next start`, reposo (memoria del servicio) | 81 MB | 83 MB |
| App, pico tras 600 solicitudes (400 POST a la ruta DISABLED + 200 páginas de login, 8–16 en paralelo) | 110 MB | 114 MB |
| MariaDB, reposo / pico | 180 / 180 MB | 182 / 182 MB |
| Disco: aplicación publicada / datos MariaDB | 1052 / 188 MB | 1038 / 188 MB |

**Hallazgo de recursos.** Con el heap de V8 por omisión (~2 GB en un host de este tamaño), `next build` falló por falta de memoria durante la verificación de tipos, en **ambas** arquitecturas (corrida 46427126260). El instalador ahora compila con `--max-old-space-size=4096` (`PS_HOST_BUILD_HEAP_MB`) y el pico medido es ~3,2 GB, dentro de 6 GB sin swap.

### ¿Alcanzan 1 OCPU y 6 GB?
- **Compilación:** sí, con 4 GB de heap. El pico de ~3,2 GB deja ~2,8 GB para MariaDB (~0,2 GB), el sistema y nginx. Por margen, el instalador crea **2 GB de swap** en hosts de menos de 8 GB.
- **Tiempo de compilación:** 1 OCPU de Ampere A1 (Neoverse-N1) es más lento que el núcleo Neoverse-N2 del runner. Estimación: **~4–6 min** (medido: 3 min en el runner), no un bloqueo.
- **Operación en reposo y con el runtime DISABLED:** ~0,3 GB entre app y MariaDB, muy por debajo de 6 GB. `MemoryMax=1G` de la unidad de la app deja margen sobre los ~115 MB observados.
- **Disco:** ~1,3 GB más paquetes, frente a 47 GB.
- **No medido:** carga con el runtime **habilitado**. No es posible hasta que exista un adaptador revisado (D02, KMS y D06). Al habilitarlo hay que medir de nuevo con el monitoreo instalado.

## Defectos reales encontrados por el CI del host y corregidos (en código reutilizado, no duplicado)
1. **`ReadWritePaths` de la unidad systemd** (`bundle.mjs`, `renderSystemd`): apuntaba a `/opt/pricesmart-sandbox/uploads`. Las cargas viven en `…/sandbox/uploads`, y esa ruta inexistente impide arrancar el servicio.
2. **`secure-file-priv=NULL`** (`renderMariaDbConfig`): MariaDB no lo admite («Failed to normalize the argument for --secure-file-priv»). Ahora apunta a un directorio dedicado y vacío de root.
3. **`provision.mjs apply` por la CLI nunca completaba:** abría la conexión administrativa con `multipleStatements: false`, y el esquema del TMS agrupa `PREPARE; EXECUTE; DEALLOCATE`, lo que daba `TMS_SCHEMA_INCOMPLETE`. El E2E no lo veía porque llama a `executeBundle` con su propia conexión. La CLI ahora también muestra el diagnóstico (sin secretos).
4. **nginx rechazaba la plantilla:** las `location ~` con `{0,119}` sin comillas fallaban (`nginx -t`: «unknown directive "0,119}$"»). Ahora van entre comillas.
5. **Permisos tras el aprovisionamiento:** `node_modules/.vite-temp` quedaba con escritura amplia; el instalador vuelve a endurecer el código tras `provision.mjs`.

Cada corrección tiene su prueba de regresión en `src/lib/integrations/pricesmart/homologation/instalador-host.test.ts`.

## Seguridad: resumen verificado por el postcheck
- **MariaDB:** versión exacta 11.8.9, solo en `127.0.0.1`, directorio de datos dedicado, y cuenta administrativa **bloqueada** fuera del aprovisionamiento.
- **Aprovisionamiento:** `COMPLETE` (`bootstrap`, `finalize` y cuentas).
- **Aplicación:**
  - corre como `pricesmart-sandbox`, no como root, y escucha solo en loopback;
  - el código no es escribible por el runtime;
  - no hay `.env` en el directorio de la app.
- **Entorno:** `runtime.env` 0600 root, `DISABLED`, sin decisiones ratificadas, interruptor de emergencia en `OFF`.
- **Proxy:** solo 3 rutas, el resto 404 o 403.
- **Exposición:** `verify-exposure` `ok`; el informe dice explícitamente que **no autoriza exponer**.

## No verificado (pendiente de la VM real)
- Ampere A1 (Neoverse-N1) y la imagen Ubuntu 24.04 **Minimal** de Oracle.
- Carga real del firewall `nftables`, su convivencia con las reglas `iptables` que traen las imágenes de Oracle, y SSH restringido por `--ssh-desde`.
- Creación de swap.
- Ejecución de los temporizadores en su horario.
- TLS definitivo, DNS, allowlist con las IPs reales de PriceSmart y la Security List de la VCN.

## Limitaciones del propio CI (mejora pendiente, requiere un token con permiso `workflow`)
- En el workflow, los pasos «Postcheck» y «Monitoreo» usan `| tee` sin `pipefail`: un postcheck con fallas **no** pondría el paso en rojo. Esta verificación se hizo revisando los JSON de los artefactos (todos `fallas: 0`).
- Añadir `set -o pipefail` (y `lscpu` a las evidencias) es un cambio del workflow que la sesión no pudo publicar: el token disponible no tiene el permiso `workflow` de GitHub.
