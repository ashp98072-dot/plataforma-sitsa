# MIL-ACEL-HOMOLOGACION-02B — Levantar el candidato en el laboratorio local de Walter (Windows, PowerShell 5.1)

Reemplaza a la guía de HOMOLOGACION-01 (retirada: permitía recrear bases, aceptaba variables que redirigían el laboratorio y publicaba una contraseña fija). **Candidato:** rama `claude/milenium-consolidacion-lab`; el SHA definitivo lo informa el mensaje de entrega. Solo hay herramientas de laboratorio (`scripts/lab/homologacion/`), ninguna funcionalidad contable nueva.

> **Estado de verificación (honesto).** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en Linux con MariaDB 10.11 (ciclo completo sembrar → usuarios → iniciar → inicio de sesión → detener; 43 pruebas, 18 de ellas contra una base local desechable). **No** se ha ejecutado en Windows ni con MariaDB 11.8.9: ese es precisamente el objetivo de la primera corrida de Walter. NO APROBADO PARA PRODUCCIÓN.

## 0. Qué protege el laboratorio (y qué NO hace)
- **Identidad exacta, comprobada antes de CADA operación que escribe:** MariaDB **11.8.9**, escuchando solo en `127.0.0.1:3407`, datadir `D:\Desarrollo\Novalvion\Milenium-Laboratorio\datos-sinteticos`, base `mil06_sintetico`, usuario de la aplicación `mil06_app`. Todo está fijo en el código: **no existe ninguna variable ni opción** para cambiar servidor, puerto, socket, base ni usuario (`LAB_DB_*`, `LAB_PRUEBA_LOCAL`, `CONS_DB_SOCKET`, `CONS_DB_NOMBRE`… se **rechazan** si están definidas). Si la identidad no coincide: «BLOQUEADO», sin escribir nada.
- **No borra ni recrea bases.** Si `mil06_sintetico` ya tiene tablas, `sembrar` se niega; recrearla requiere una instrucción específica aparte (no en esta primera homologación). Tampoco borra la base temporal `mil04_lab_<hex>`: queda para diagnóstico.
- **Solo base vacía y sembrada por el arnés oficial.** Los usuarios solo se preparan si la base lleva la marca de origen (`lab_homologacion_origen`: huella del volcado, tablas, triggers, asientos) y los usuarios 91–94 y 98 conservan su marca sintética de fábrica. Un usuario previo de procedencia no acreditada detiene el paso sin modificar nada.
- **Privilegios mínimos:** solo una lista enumerada sobre `mil06_sintetico`, solo a `mil06_app` en `127.0.0.1`/`localhost`/`::1`. Nunca `GRANT ALL`, nunca host `%`; no crea el usuario de la aplicación (debe existir).
- **Contraseñas:** la de los usuarios de demostración se genera al azar, se guarda **solo** en `.lab-homologacion\usuarios.txt` y no aparece en pantalla, argumentos ni bitácoras. `root` debe poder entrar **sin contraseña** (convención del laboratorio); si tiene contraseña, la herramienta falla **antes de escribir nada** (no se admite pasarla).
- **Permisos de `mil06_app`:** antes de escribir se revisan los permisos que ya tenga (en todos sus hosts): solo se admiten los de la lista enumerada, solo sobre `mil06_sintetico` (escapada, sin comodín `_`), sin GRANT OPTION, sin permisos globales ni desde hosts no locales. Si excede el ámbito, **BLOQUEADO** sin modificar nada. Además se abre una conexión real como `mil06_app` y debe ver **solo** `mil06_sintetico` y no poder leer `mysql.*` (se repite en `usuarios` e `iniciar`). Si ve la base `test` es el acceso anónimo que MariaDB instala por defecto (tabla `mysql.db`): retírelo usted como administrador y repita; el arnés no altera permisos ajenos.
- **Servidor web:** solo `127.0.0.1:3171`, entorno de lista blanca (no hereda `DB_*`, correo, FEL ni `NODE_OPTIONS`), se niega si hay archivos `.env*` en la copia, si el puerto está ocupado, y verifica que el proceso que responde sea el lanzado. **Detener** verifica, antes de cerrar nada: ruta de Next de **esta** copia, PID, hora real de inicio del proceso (leída del sistema operativo y registrada al arrancar), puerto y que ese proceso sea quien escucha en él; un proceso ajeno se rechaza aunque sea Next.js en el mismo puerto. **Nunca** detiene MariaDB.
- La guarda del producto (MIL-06 «Windows») queda intacta.

## 1. Requisitos (una sola vez)
1. Node.js 22 o superior y Git (en el PATH).
2. El MariaDB 11.8.9 del laboratorio sintético **iniciado** (puerto 3407).
3. `root` sin contraseña (convención del laboratorio). **No ejecute `CREATE DATABASE` ni `CREATE USER` a mano**: el comando `preparar` (sección 3) los hace solo después de verificar la identidad exacta del servidor, y nunca modifica una base o un usuario que ya existan (ni sus contraseñas ni sus permisos).
4. Si `mariadb.exe`/`mariadb-dump.exe` no están en el PATH: `$env:LAB_MARIADB_BIN = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio\mariadb\bin'` (solo localiza los ejecutables).

## 2. Preparar la copia del candidato (una sola vez)
```powershell
cd D:\Desarrollo\Novalvion
git clone --branch claude/milenium-consolidacion-lab --single-branch https://github.com/ashp98072-dot/plataforma-sitsa.git homologacion-cierre11
cd homologacion-cierre11
git log --oneline -1          # debe coincidir con el SHA de la entrega
npm ci --no-audit --no-fund
```
No cree ni copie archivos `.env` en esa carpeta (`preparar`, `sembrar` e `iniciar` se niegan si existe alguno; `.env.example` no cuenta). Si ya existe `homologacion-cierre11` de la entrega anterior, **bórrela usted** y clone de nuevo (o use otra carpeta): la herramienta no borra nada.

## 3. Comprobar, sembrar y crear usuarios
```powershell
.\scripts\lab\homologacion\laboratorio.ps1 preflight     # solo lectura: identidad, .env, permisos de mil06_app
.\scripts\lab\homologacion\laboratorio.ps1 preparar      # verifica identidad y SOLO ENTONCES crea mil06_sintetico vacía y mil06_app@127.0.0.1 si no existen
.\scripts\lab\homologacion\laboratorio.ps1 preflight     # de nuevo: debe quedar sin fallas
.\scripts\lab\homologacion\laboratorio.ps1 sembrar       # arnés oficial + traslado a mil06_sintetico (varios minutos)
.\scripts\lab\homologacion\laboratorio.ps1 usuarios      # usuarios, módulos y lista de entidades; contraseña en .lab-homologacion\usuarios.txt
```
Si cualquier paso dice **BLOQUEADO**, no insista ni busque variables para saltarlo: envíe el texto completo. Léa la contraseña con `Get-Content .\.lab-homologacion\usuarios.txt` (mismo valor para todos los usuarios; solo vale en este laboratorio).

## 4. Iniciar y detener
```powershell
.\scripts\lab\homologacion\laboratorio.ps1 iniciar       # http://127.0.0.1:3171/login
.\scripts\lab\homologacion\laboratorio.ps1 estado
.\scripts\lab\homologacion\laboratorio.ps1 detener       # solo el proceso web; MariaDB sigue como estaba
```
La primera visita a cada pantalla tarda (modo desarrollo compila al vuelo). Si una pantalla se recarga sola y pierde la selección de entidad, repita la selección. Bitácora: `.lab-homologacion\next.log`.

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
| `BLOQUEADO … NO es el laboratorio sintético autorizado` | No es el MariaDB exigido. No continúe; avise con el texto completo. |
| `BLOQUEADO … Variables no soportadas` | Hay variables heredadas (`LAB_DB_*`, `CONS_DB_SOCKET`…): ciérrelas con una consola nueva; no se admiten. |
| `Los permisos existentes de mil06_app exceden…` / `ve bases distintas` | La cuenta ya tenía permisos fuera del ámbito sintético (o el acceso anónimo a `test`). No se modifican: corríjalos usted como administrador del laboratorio y repita. |
| `No se pudo conectar` como root | `root` debe entrar sin contraseña al 127.0.0.1:3407; no se admite pasar contraseñas. |
| `la base … no existe` / `ya tiene tablas` | Ejecute `preparar` (base ausente) o pida instrucción específica; la herramienta no recrea ni borra. |
| `sembrar` falla en `mariadb-dump` | Defina `$env:LAB_MARIADB_BIN`. |
| `sembrar` falla en el arnés | Envíe `.lab-homologacion\sembrado.log`; la base temporal queda para diagnóstico. |
| Pantallas de laboratorio dicen «Laboratorio no disponible» | La identidad de MariaDB no es la exigida por la guarda (se muestra en `preflight`). |
| `El puerto 3171 está ocupado` | Otro proceso lo usa; ciérrelo usted. La herramienta no detiene procesos ajenos. |
