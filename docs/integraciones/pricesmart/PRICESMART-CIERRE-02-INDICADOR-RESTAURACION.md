# PRICESMART-CIERRE-02 — Propuesta: indicador de restauración para la aplicación

**Estado:** PROPUESTA para autorización específica.
- **Lado instalador (PR #709 congelado): NO implementado.**
- **Lado aplicación: implementado en el PR #715.** Lee el indicador con fallo cerrado.

Mientras el instalador no publique el indicador, las **escrituras** de Operaciones quedan **bloqueadas** en el host real y la lectura funciona. Por eso **CIERRE-02 no está funcionalmente completo en el host real** hasta que se autorice e implemente esta propuesta.

## 1. Problema
- La fuente de verdad de una restauración es la marca `/var/lib/pricesmart-sandbox-instalador/restauracion-en-curso` (`instalar.sh:49, 680, 693`). Su directorio es de root con permisos 0700. La app corre como `pricesmart-sandbox` y no puede consultarla.
- La **ausencia** de una marca no prueba nada: un directorio vacío, ajeno o inaccesible es indistinguible de «no hay restauración».
- Por eso la app exige un **indicador positivo** controlado por root. La variable `PRICESMART_INSTALLER_STATE_DIR` de la primera versión de #715 **se eliminó**: la ruta es fija.

## 2. Especificación del indicador
| Elemento | Valor |
|---|---|
| Directorio | `/var/lib/pricesmart-sandbox-estado`, `root:root`, **0755**. Solo contiene el indicador y su temporal |
| Archivo | `restauracion`, `root:root`, **0644**, un solo enlace, ≤ 256 bytes |
| Contenido exacto | `ESTADO=LIBRE` o `ESTADO=EN_CURSO`, luego `GENERACION=<1–12 dígitos>`, cada uno en su línea (salto final opcional). Nada más |
| Escritura | **Atómica**: `.nuevo` en el mismo directorio, `fsync`, `rename` sobre `restauracion` y `fsync` del directorio. Siempre con el cerrojo `flock` del instalador tomado |
| Generación | Monótona: `max(generación_anterior + 1, segundos_epoch)`. Cambia en **cada** publicación |

**Lectura en la app (implementada: `src/lib/integrations/pricesmart/operacion/indicador-restauracion.ts`).** Cualquier condición distinta da **INCIERTO** y la escritura se bloquea:
- Solo Linux.
- Ruta fija y normalizada, sin variable de entorno.
- `/`, `/var`, `/var/lib` y el directorio deben ser directorios **reales** (no enlaces), de root, sin escritura para grupo ni otros. Así se protege contra la sustitución del directorio y contra rutas alternativas.
- El archivo se abre con `O_NOFOLLOW` y se valida con `fstat` del **mismo** descriptor, sin carrera entre comprobar y leer: archivo regular, de root, sin escritura para grupo/otros, `nlink = 1`, tamaño acotado y leído completo, formato exacto.

## 3. Protocolo en el instalador (propuesto)
| Momento | Acción (todas con `flock`) |
|---|---|
| `instalar` / `fase_servicios` | Crear el directorio. Publicar **`LIBRE`** solo si **no** existe la marca; si existe, **`EN_CURSO`** |
| `restaurar`, antes de crear la marca | **1)** publicar `EN_CURSO` (gen +1) → **2)** crear la marca → **3)** `systemctl stop` → importación y cargas (como hoy) |
| `restaurar`, al terminar | **4)** retirar la marca → **5)** publicar `LIBRE` (gen +1) → **6)** `systemctl start` y `esperar_app` (como hoy) |
| Arranque del sistema | Reconciliación (root, antes de la app): marca presente → `EN_CURSO`; marca ausente → `LIBRE`. Nunca publica `LIBRE` con la marca presente |
| `postcheck` | Nueva comprobación `INDICADOR_RESTAURACION_COHERENTE`: el indicador existe con dueño, permisos y formato correctos, y concuerda con la marca |
| Monitoreo | Nueva alerta `indicador_restauracion_incoherente` (ausente, mal protegido o contradictorio con la marca), sin alerta falsa durante una operación con el cerrojo tomado |

### Carreras entre escrituras y el comienzo de una restauración
La app lee `LIBRE` con generación *g* al entrar. **Dentro** de la transacción, justo antes de confirmar, vuelve a exigir `LIBRE` con la **misma** *g* (`antesDeConfirmar`, implementado). Si no se cumple, se revierte todo (marca, resolución y auditoría).

| Orden de los hechos | Resultado |
|---|---|
| El commit de la app ocurre **antes** de `EN_CURSO` | La escritura queda confirmada. Después, la restauración detiene la app e **importa** el respaldo, que sobrescribe la base: la escritura y su auditoría desaparecen **juntas**, sin estado inconsistente. Es el mismo efecto que hoy tiene cualquier dato posterior al respaldo |
| `EN_CURSO` se publica **antes** de la re-comprobación | Rollback; la app responde 409 |
| `EN_CURSO` se publica entre la re-comprobación y el commit (microsegundos) | El commit ocurre antes del `systemctl stop`, y este, antes de importar: el caso es el de la primera fila |
| La restauración termina mientras la app tiene una transacción abierta (generación distinta) | Rollback; la operación se repite |

### Persistencia ante SIGKILL o reinicio
| Corte | Estado | Efecto |
|---|---|---|
| Tras publicar `EN_CURSO`, antes de crear la marca | `EN_CURSO`, sin marca, base intacta | Bloqueado hasta la reconciliación o el siguiente `restaurar`/`instalar`, que publica `LIBRE` (no hubo cambios) |
| Con la marca creada (importación a medias) | `EN_CURSO` y marca | Bloqueado; la app ni siquiera arranca (`ConditionPathExists`, ya existente). Repetir `restaurar` |
| Tras retirar la marca, antes de publicar `LIBRE` | `EN_CURSO`, sin marca, restauración completa | Bloqueado hasta la reconciliación, que publica `LIBRE` (seguro: la marca solo se retira con base y cargas restauradas) |
| Reinicio en cualquier punto | El indicador está en `/var/lib` (persistente) | Se conserva; la reconciliación al arrancar lo hace coherente con la marca |

### Compatibilidad
- **App de #715 con el instalador actual:** sin indicador → escrituras bloqueadas (fallo cerrado) y lectura disponible. Es el estado actual.
- **Instalador nuevo con una app anterior:** la app anterior no lee el indicador; no cambia nada.
- **Instalación ya hecha:** al volver a ejecutar `instalar` (idempotente), se crea el directorio y se publica el estado según la marca.
- El indicador **no** sustituye a la marca ni a `ConditionPathExists`: se añade a ellos.

## 4. Archivos afectados (requieren autorización: PR #709 congelado)
| Archivo | Cambio |
|---|---|
| `infra/pricesmart-sandbox/host/instalar.sh` | Función `publicar_indicador_restauracion` (escritura atómica, generación monótona, verificación posterior). Llamadas en `fase_servicios`, `restaurar` (pasos 1 y 5) y un subcomando `reconciliar-indicador`. `postcheck`: `INDICADOR_RESTAURACION_COHERENTE`. `HERRAMIENTAS` sin cambios (`sync`, `mv` y `install` ya están) |
| `infra/pricesmart-sandbox/host/systemd/` | Drop-in de la app (`10-restauracion-incompleta.conf`, ya existente): `ExecStartPre=+/usr/bin/bash /opt/pricesmart-sandbox/host/instalar.sh reconciliar-indicador`. Alternativa: la unidad de arranque `pricesmart-sandbox-cuentas.service` |
| `infra/pricesmart-sandbox/host/monitoreo.mjs` | Alerta `indicador_restauracion_incoherente` (solo lectura) |
| `infra/pricesmart-sandbox/host/pruebas/respaldos.sh`, `concurrencia.sh`, `desastre.sh` | Indicador `EN_CURSO` durante la restauración y `LIBRE` al terminar; `kill -9` en cada punto de la tabla anterior → estado esperado; reinicio simulado (`daemon-reexec`) con reconciliación; permisos y dueño |
| `src/lib/integrations/pricesmart/homologation/instalador-host.test.ts` | Aserciones estáticas del protocolo (orden `EN_CURSO` → marca → stop … marca fuera → `LIBRE` → start) |
| `docs/integraciones/pricesmart/sandbox-instalador/README.md`, `EVIDENCIAS.md`, `PRIMERA-INSTALACION.md` | Procedimiento, evidencias y verificación V11 en la VM real (reinicio con el indicador) |

**No cambian:** permisos de `/var/lib/pricesmart-sandbox-instalador` (sigue 0700), la marca, `ConditionPathExists`, cuentas, firewall ni respaldos.

## 5. Pruebas ya implementadas en #715 (lado app)
- **Unitarias** (`operacion/indicador-restauracion.test.ts`, sistema de archivos simulado): LIBRE/EN_CURSO; ausencia de indicador o de directorio; sustitución del directorio o de antecesores (enlace, otro dueño, escritura de grupo/otros, *sticky*); archivo enlace, ajeno, escribible, con varios enlaces, FIFO, vacío o enorme; formato o estado desconocido; lectura incompleta; fuera de Linux; ruta no normalizada; generación distinta.
- **E2E** (`scripts/ci/pricesmart-demo/operacion-homologacion.e2e.ts`, runner de CI con `sudo` y la ruta **real** `/var/lib/pricesmart-sandbox-estado`): OP.8 (EN_CURSO, ausente, otro dueño, 0666, 0664, estado desconocido, enlace simbólico, directorio 0777 → 409; LIBRE de root → 200) y OP.9 (carrera: restauración que empieza o termina dentro de la transacción → rollback, con la cuenta restringida real).

## 6. Decisión solicitada
Autorizar la modificación de los archivos de §4, con su CI de x86-64 y ARM64, en un PR propio sobre el instalador. Hasta entonces, CIERRE-02 queda **completo en código y en CI**, pero **no operativo para escrituras en el host real**.
