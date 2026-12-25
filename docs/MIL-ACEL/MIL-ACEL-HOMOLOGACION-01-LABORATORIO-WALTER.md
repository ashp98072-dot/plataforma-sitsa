# MIL-ACEL-HOMOLOGACION-01 — Levantar el candidato en el laboratorio local de Walter (Windows, PowerShell 5.1)

**Candidato:** rama `claude/milenium-consolidacion-lab`, SHA funcional `95af4be5` (CIERRE-11 aceptado por ChatGPT como candidato técnico de laboratorio). Esta guía solo agrega herramientas de laboratorio (`scripts/lab/homologacion/`) y documentación; **no cambia ninguna funcionalidad, guarda ni política**. A+B1 sigue NO APROBADO. Todo es **sintético**: sin migraciones reales, DBF, FEL real, merge ni despliegue.

> **Estado de verificación (honesto).** Las herramientas se probaron en Linux contra MariaDB 10.11 (siembra por el arnés, traslado, usuarios con contraseña, arranque de Next, inicio de sesión y apertura de 25 pantallas con 200, y detención). **No** se han ejecutado en Windows ni contra su MariaDB 11.8.9: la primera ejecución en su equipo es la verificación real. El comando `preflight` (solo lectura) dice qué falta antes de tocar nada. Si algo falla, no improvise: envíe `.lab-homologacion\sembrado.log` y la salida del comando a ChatGPT/Claude.

## 0. Qué toca y qué no toca
- Toca **solo**: (a) la carpeta nueva del candidato, (b) en su MariaDB del laboratorio sintético (127.0.0.1:3407) la base `mil06_sintetico` y, durante unos minutos, una base temporal `mil04_lab_<hex>` que el propio arnés crea y borra, (c) un proceso web local en `http://127.0.0.1:3171`.
- **No toca**: su carpeta de trabajo principal (`plataforma-sitsa-limpio`), servidores ni bases de producción, Hostinger, variables del sistema ni credenciales. **Detener** el laboratorio solo cierra el proceso web (PID guardado); **nunca** detiene ni modifica MariaDB.
- La guarda de laboratorio del producto se respeta tal cual: el perfil «Windows» (MIL-06) exige MariaDB **11.8.9**, escuchando solo en 127.0.0.1:**3407**, datadir `D:\Desarrollo\Novalvion\Milenium-Laboratorio\datos-sinteticos`, base `mil06_sintetico` y usuario `mil06_app`. Si su laboratorio no cumple esa identidad, el `preflight` falla y las pantallas de laboratorio responderían «Laboratorio no disponible» (no se evita la guarda).

## 1. Requisitos (una sola vez)
1. Node.js 22 o superior y Git. 2. El MariaDB 11.8.9 del laboratorio sintético **iniciado** (puerto 3407). 3. Usuarios `root` y `mil06_app` **sin contraseña** (convención del laboratorio; si tienen, defina `$env:LAB_DB_ROOT_PASSWORD` / `$env:LAB_DB_PASSWORD`). 4. `mariadb.exe` y `mariadb-dump.exe` en el PATH o `$env:LAB_MARIADB_BIN = '<carpeta bin de ese MariaDB>'`. 5. Unos 4 GB de RAM libres y 3–6 GB de disco.

## 2. Preparar la copia del candidato (una sola vez)
```powershell
cd D:\Desarrollo\Novalvion
git clone --branch claude/milenium-consolidacion-lab --single-branch https://github.com/ashp98072-dot/plataforma-sitsa.git homologacion-cierre11
cd homologacion-cierre11
# quedarse en la punta de la rama (solo agrega herramientas y documentación sobre el SHA funcional 95af4be5)
git log --oneline -1          # debe mostrar el commit de HOMOLOGACION-01 (o uno posterior solo documental)
npm ci --no-audit --no-fund
```
Si pide credenciales de GitHub, use las que ya usa. No cambie nada dentro de esa carpeta.

## 3. Comprobar, sembrar y crear usuarios
```powershell
.\scripts\lab\homologacion\laboratorio.ps1 preflight        # solo lectura: versión, datadir, puerto, usuarios, base
.\scripts\lab\homologacion\laboratorio.ps1 sembrar          # arnés existente + traslado a mil06_sintetico (varios minutos)
.\scripts\lab\homologacion\laboratorio.ps1 usuarios         # contraseña sintética, módulos y lista de entidades
```
- Si `mil06_sintetico` ya existe con tablas, `sembrar` se niega; con `-Reiniciar` pide **escribir el nombre de la base** antes de borrarla y recrearla (solo esa base sintética). Haga antes su respaldo si hay algo que quiera conservar.
- `usuarios` imprime y guarda `.lab-homologacion\usuarios.txt`. Contraseña de todos: **`Demo-Lab-2026!`** (sintética; el servidor solo escucha en 127.0.0.1).

## 4. Iniciar y detener
```powershell
.\scripts\lab\homologacion\laboratorio.ps1 iniciar          # http://127.0.0.1:3171/login
.\scripts\lab\homologacion\laboratorio.ps1 estado
.\scripts\lab\homologacion\laboratorio.ps1 detener          # solo el proceso web; MariaDB sigue como estaba
```
La primera visita a cada pantalla tarda (modo desarrollo compila al vuelo). Si una pantalla se recarga sola y pierde la selección de entidad, repita la selección: es el servidor de desarrollo, ya conocido. Bitácora: `.lab-homologacion\next.log`.

## 5. Usuarios de demostración (empresa A, slug `qa`)
| Usuario | Para qué |
|---|---|
| `u91` Contador A | Operador principal de Contabilidad: gestión, cierre, reapertura (solicita), Operaciones, CxC/CxP, Tesorería. |
| `u92` Autorizador A | Segunda persona independiente: emite autorizaciones desde su propia sesión. |
| `u94` Aprobador | Tercera persona: autoriza cierres y aprueba reaperturas (`reabrir_aprobar`). |
| `u93` Sin B1 | Caso negativo: sin autorización fiscal; debe ser rechazado. |
| `u98` Contador B | Otra empresa (slug `qb`): comprueba aislamiento. |
| `admin_lab` | Administrador sintético, solo para el módulo de Canecas. |

## 6. Mapa de pantallas por caso (guía `MIL-ACEL-CIERRE-10-DEMOSTRACION-CONTABILIDAD.md`)
Prefijo `http://127.0.0.1:3171/e/qa/`. Todas respondieron 200 en la prueba de disponibilidad.
| Caso de la guía | Pantalla | Usuario |
|---|---|---|
| 1. Facturación → CxC → Bancos | `facturacion`, `contabilidad/cxc`, `contabilidad/tesoreria`, `contabilidad/bancos`, `contabilidad/reportes-financieros` (Mayor), `admin/reportes-semanales` | u91 (u94 aprueba) |
| 2. Compras y CxP | `compras`, `compras/proveedores`, `contabilidad/cxp` (reporte «Proveedores vs Mayor») | u91 |
| 3. Bancos y Tesorería | `contabilidad/tesoreria`, `contabilidad/bancos`, `contabilidad/conciliacion-lab` | u91, u94 |
| 4. Fondos y liquidaciones | `contabilidad/tesoreria` y `contabilidad/operaciones` (Documentos) | u91 |
| 5. Estados y cierre acreditable | `contabilidad/estados` (pestaña Cierre), `contabilidad/estados-lab`, `contabilidad/periodos`, `contabilidad/calendario` | u91, u92, u94 |
| 6. Inventario, activos, presupuestos, **canecas** | `contabilidad/operaciones` (Documentos → recepciones/salidas de canecas), `contabilidad/activos-presupuestos`, `canecas` | u91; `admin_lab` para el módulo |

## 7. Casos listos para probar a mano (preparados por el arnés; ver entidades con `usuarios`)
- **Cierre acreditable y reapertura (entidad 36 «P12», intacta):** en `contabilidad/estados` elija la entidad 36 → pestaña Cierre → mensual, rango de **febrero 2029** (`2029-02-01` a `2029-02-28`). Verá la diferencia «ordinario / acreditable», los requisitos (política de **dos** autorizaciones), las seis conciliaciones (solo lectura) y el contenido a autorizar. `u94` y `u92` abren la misma pantalla, «Autorizar como segunda persona», pegan el contenido y emiten; `u91` escribe el nº de una en «Autorización» y el de la otra en «Adicionales» y pulsa generar cierre acreditable. Luego `contabilidad/periodos` (libro P12) → cerrar el período → el expediente pasa a **ACREDITADO** con su vínculo. Reapertura: `u91` solicita, `u94` aprueba y ejecuta. Un período CERRADO sin ese vínculo **no** se muestra como acreditado.
- **Canecas (entidad 37 «P13»):** existen dos compras sintéticas (`NAV-CAN-A` 6 uds a Q125.00 + Q0.03 de gastos y `NAV-CAN-B` 4 uds a Q130.00). Con `admin_lab`: `canecas` → recepciones → confirmar → salida FIFO; con `u91` en `contabilidad/operaciones` → entidad 37 → Documentos → «Recepciones de canecas» / «Salidas de canecas», marcar «Confirmo que el documento pertenece a esta entidad» y Contabilizar. Debe cuadrar: inventario (1401) = valor de las capas; costo de ventas (5401) = costo FIFO exacto (compra A es primera en entrar). FIFO es una **alternativa sintética pendiente de su ratificación**.
- **Negativos que conviene probar:** `u93` entrando a una entidad; autorización usada dos veces; autorización revocada; cerrar período sin expediente; `u98` intentando ver datos de la empresa A.
- Lo demás de la guía (facturas, cobros, conciliaciones, fondos) está sembrado por el arnés en las entidades A y B; las cifras de control están en la guía. Los recorridos completos con navegador automático son evidencia de CI (artifacts de «MIL integración amplia»).

## 8. Qué comunicar al terminar (resultado de la homologación)
Para cada caso de la sección 6: **funciona / no funciona / difiere de Milenium**, con captura si falla, y las decisiones de Contabilidad que usted tome (niveles de autorización, reglas de cierre y presentación, FIFO, snapshots por fecha, 24 desviaciones de Compras). Nada de esto aprueba una política: el candidato sigue IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio, **no** PROBADO por Contabilidad ni APROBADO PARA PRODUCCIÓN.

## 9. Problemas frecuentes
| Síntoma | Qué hacer |
|---|---|
| `preflight` marca versión/datadir/puerto | No es el laboratorio sintético de MIL-06. No continúe; avise. |
| `sembrar` falla en `mariadb-dump` | Defina `$env:LAB_MARIADB_BIN`. |
| `sembrar` falla en el arnés | Envíe `.lab-homologacion\sembrado.log`; la base temporal queda para diagnóstico. |
| Pantallas de laboratorio dicen «Laboratorio no disponible» | La identidad de MariaDB no es la exigida por la guarda (se muestra en `preflight`). |
| Puerto 3171 ocupado | `$env:LAB_WEB_PORT = '3181'` antes de `iniciar`. |
