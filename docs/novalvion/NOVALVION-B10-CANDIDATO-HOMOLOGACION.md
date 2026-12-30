# NOVALVION — Candidato de homologación (Bloque 10) · DOCUMENTO ÚNICO

**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en CI. **No** es prueba funcional humana, **no** es aprobación de producción. A+B1 sigue **NO APROBADO**. Sin FEL real, sin datos reales, sin credenciales reales; todo es sintético y de laboratorio.

## 1. Identificación del candidato
| Dato | Valor |
|---|---|
| Rama | `claude/novalvion-b10-estabilizacion-final` |
| **SHA de código (instalar ESTE)** | `27eef79e72fecb40a0ca34a953b693c1e1c27481` (abreviado `27eef79e`) |
| Commits posteriores | solo documentación (`docs/novalvion/`); no cambian código ni scripts |
| Esquema sellado | 368 tablas, 181 triggers, 655 FK; huella `1b4139344e39e12b…` (difiere de B09 porque el trigger `trg_mon_emp_upd` de A03 ahora protege también ID y fecha de creación) |
| Candidatos congelados | `791eec50…` y `d608ef27`: **no se tocan** |

## 2. Qué incluye B10 (resumen)
- **Saturación de conexiones** (hook central en `instrumentation.ts`, sin modificar rutas): el pool conserva 15 conexiones y cola de 50; los errores acreditados de saturación se devuelven como **HTTP 503 + `Retry-After`** (nunca 500). 401/403 y cualquier otro error **no** se transforman. El cliente reintenta de forma limitada solo operaciones seguras o con clave de idempotencia (misma clave). Detalle y cifras: `B10-CARGA-HTTP-RESULTADOS.md`.
- **A03 cerrado en laboratorio:** catálogo de monedas por empresa con vigencias: rutas HTTP + pestaña «Monedas de la empresa» en la pantalla de monedas. Usuario de auditoría tomado de la sesión; ID, fecha de creación y demás campos inmutables por trigger; versiones simultáneas serializadas por empresa. No se infieren monedas ni tasas; no se tocan movimientos históricos.
- **Instalador:** `instalar-candidato.ps1 -ConDatos` ahora deja también el **complemento financiero sintético** (GTQ, roles contables PROVEEDORES/BANCOS/TRANSITO_BANCARIO y reglas SINTÉTICAS de Tesorería en las entidades 10, 11 y 20).

## 3. Requisitos
- Windows con **PowerShell 5.1** (el integrado), **Git**, **Node 22** y npm. No ejecutar como administrador.
- **MariaDB 11.8.9 en ZIP** (sin instalador). No usar un MariaDB/MySQL ya instalado ni el del laboratorio anterior.
- Un clon del repositorio con el remoto `origin`. El instalador solo ejecuta `git worktree add` sobre una carpeta **nueva**: no cambia la rama ni los archivos del clon.
- Espacio: ~5 GB (dos copias de dependencias —worktree y paquete—, dos compilaciones, datos). Internet para `npm ci`.

## 4. Carpetas y puertos INDEPENDIENTES
| Uso | Valor |
|---|---|
| Raíz de B10 | `D:\Novalvion\B10` |
| Herramientas (scripts del SHA, extraídos con `git archive`) | `D:\Novalvion\B10\herramientas` |
| MariaDB (binarios) | `D:\Novalvion\B10\mariadb\mariadb-11.8.9-winx64\bin` |
| Worktree del SHA (para el instalador y el sembrado) | `D:\Novalvion\B10\candidato` |
| **Paquete de homologación auténtico** (ZIP extraído y compilado; desde aquí corre la aplicación) | `D:\Novalvion\B10\paquete` |
| Datos de la base | `D:\Novalvion\B10\datos` |
| Secretos, credenciales sintéticas, latido, registros y PID | `D:\Novalvion\B10\secretos` (los de ejecución en `secretos\servicio`) |
| **Puerto MariaDB** | **3427** |
| **Puerto NOVALVION (web)** | **3210** (solo `127.0.0.1`) |

**Preservación del laboratorio anterior `791eec50`:** todo lo de B10 vive bajo `D:\Novalvion\B10` y usa los puertos 3427/3210. No reutilice ninguna carpeta, base ni puerto del laboratorio anterior; no ejecute `detener`, `iniciar`, `git worktree remove/prune`, `git clean`, `git checkout` ni borrados sobre él ni sobre su carpeta. Los comandos de esta guía solo reciben rutas y puertos de B10, y el instalador se niega a trabajar sobre una carpeta de secretos con contenido, o un datadir/puerto ajeno. Si el laboratorio anterior sigue en marcha puede continuar así: no comparte nada con B10.

## 5. Instalación limpia con `-ConDatos` (copiar y pegar, EN ORDEN, en PowerShell 5.1)
Abra PowerShell normal (no administrador). Cada bloque se ejecuta completo y termina antes del siguiente. Si un bloque falla, **deténgase** y reporte el mensaje: nada se borra automáticamente.

**Bloque A — variables y MariaDB 11.8.9 (carpeta propia)**
```powershell
$ErrorActionPreference = 'Stop'
$sha  = '27eef79e72fecb40a0ca34a953b693c1e1c27481'
$raiz = 'D:\Novalvion\B10'
$bin  = "$raiz\mariadb\mariadb-11.8.9-winx64\bin"
New-Item -ItemType Directory -Force -Path $raiz, "$raiz\mariadb", "$raiz\herramientas" | Out-Null
Invoke-WebRequest -UseBasicParsing -Uri 'https://archive.mariadb.org/mariadb-11.8.9/winx64-packages/mariadb-11.8.9-winx64.zip' -OutFile "$raiz\mariadb.zip"
Expand-Archive -LiteralPath "$raiz\mariadb.zip" -DestinationPath "$raiz\mariadb"
& "$bin\mariadbd.exe" --version        # debe mostrar 11.8.9
```

**Bloque B — obtener el SHA y los scripts de ESE SHA (sin tocar el clon ni el laboratorio anterior)**
```powershell
cd C:\ruta\a\su\clon\plataforma-sitsa          # su clon existente (remoto "origin")
git fetch origin claude/novalvion-b10-estabilizacion-final
git cat-file -e "$sha^{commit}"                    # debe terminar sin error
git archive --format=zip -o "$raiz\herramientas.zip" $sha scripts/hostinger/windows
Expand-Archive -LiteralPath "$raiz\herramientas.zip" -DestinationPath "$raiz\herramientas"
Get-ChildItem "$raiz\herramientas\scripts\hostinger\windows"
```

**Bloque C — verificación previa (solo lectura; no crea nada)**
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$raiz\herramientas\scripts\hostinger\windows\instalar-candidato.ps1" `
  -Sha $sha -Carpeta "$raiz\candidato" -Datadir "$raiz\datos" -Puerto 3427 `
  -MariaDbBin $bin -Secretos "$raiz\secretos" -Remoto origin -SoloPreflight
```

**Bloque D — instalación completa CON datos sintéticos** (worktree del SHA, `npm ci`, instancia MariaDB nueva en 3427, instalación, siembra, **ZIP de homologación y su identificador**, sello, endurecimiento, aislamiento, usuarios y complemento financiero). Tarda varios minutos.
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$raiz\herramientas\scripts\hostinger\windows\instalar-candidato.ps1" `
  -Sha $sha -Carpeta "$raiz\candidato" -Datadir "$raiz\datos" -Puerto 3427 `
  -MariaDbBin $bin -Secretos "$raiz\secretos" -Remoto origin -ConDatos
```
Debe terminar con `INSTALACION COMPLETA CON DATOS` y una línea `ARTEFACTO=hom-<64 hex>`. Las credenciales sintéticas quedan en `D:\Novalvion\B10\secretos\hom-usuarios-sinteticos.txt` y `hom-usuarios.txt` (no se imprimen). El ZIP queda en `D:\Novalvion\B10\candidato\dist-hostinger\homologacion-servidor.zip` y su identificador en `…\homologacion-servidor.zip.id`.

**Bloque E — extraer y compilar el PAQUETE de homologación auténtico** (la aplicación NO se arranca desde `candidato`: ese es el código sin el identificador de artefacto horneado)
```powershell
$zip = "$raiz\candidato\dist-hostinger\homologacion-servidor.zip"
Get-Content "$zip.id"                               # hom-<64 hex> (el mismo ARTEFACTO= del Bloque D)
Expand-Archive -LiteralPath $zip -DestinationPath "$raiz\paquete"
cd "$raiz\paquete"
npm ci --no-audit --no-fund
$env:NODE_ENV = 'production'; $env:NODE_OPTIONS = '--max-old-space-size=4096'
npm run build
Remove-Item Env:NODE_ENV, Env:NODE_OPTIONS
Test-Path "$raiz\paquete\.next\BUILD_ID"         # debe imprimir True
```

**Datos que deja la instalación nueva (sin pasos manuales):** empresas QA/QB, entidades 10/11/20, cuentas y ejercicios/períodos, usuarios por rol, clientes, proveedores, bancos, unidades, pilotos y una semana de viajes; datos de Reportes Semanales (LAB1/LAB2, usuarios `lab.*`); moneda GTQ y configuración GTQ/GTQ por entidad, roles contables y reglas SINTÉTICAS de Tesorería. **No** se siembran monedas por empresa/vigencia (A03): se declaran desde la pantalla, porque no se infieren monedas ni tasas.

## 6. Arranque (desde el paquete auténtico) y verificación
```powershell
$raiz = 'D:\Novalvion\B10'
cd "$raiz\candidato"
node scripts\hostinger\windows\servir-candidato.mjs iniciar `
  --paquete="$raiz\paquete" --zip="$raiz\candidato\dist-hostinger\homologacion-servidor.zip" `
  --secretos="$raiz\secretos" --puerto=3210
```
`iniciar` **se niega a arrancar** si algo no es auténtico, y solo termina con éxito si comprueba, y muestra, estas cinco líneas `OK`:
1. el identificador de artefacto `hom-<sha256>` (leído de `<zip>.id`) está **horneado** en el paquete (`artefacto.ts`) y el paquete está compilado;
2. el **servicio verificador independiente** (proceso aparte, único con las credenciales de la cuenta `hom_verif`; el web no las recibe) publicó un **latido firmado válido (ok=true) de ESTE artefacto**;
3. el servidor registró «perfil homologacion-servidor VERIFICADO»;
4. `/login` responde 200;
5. el **banner de homologación** está presente en `/login`.

Si arranca desde el worktree `candidato` o desde cualquier carpeta que no sea el ZIP extraído, el script lo rechaza con el motivo. Si el verificador se detiene o el latido envejece, el servidor web termina por sí solo (fail-closed, código 78). Abra `http://127.0.0.1:3210/login` y entre con un usuario de `hom-usuarios-sinteticos.txt`: debe verse el **banner de homologación** en todas las pantallas. Registros: `D:\Novalvion\B10\secretos\servicio\web.log` y `verificador.log`.

Estado en cualquier momento:
```powershell
node "$raiz\candidato\scripts\hostinger\windows\servir-candidato.mjs" estado --secretos="$raiz\secretos" --puerto=3210
```

## 7. Detención y reinicio
```powershell
$raiz = 'D:\Novalvion\B10'; $bin = "$raiz\mariadb\mariadb-11.8.9-winx64\bin"
# 1) aplicación + verificador (solo los PID registrados por este script)
node "$raiz\candidato\scripts\hostinger\windows\servir-candidato.mjs" detener --secretos="$raiz\secretos"
# 2) base de datos (verifica por marca, puerto y PID que es SU instancia)
powershell -NoProfile -ExecutionPolicy Bypass -File "$raiz\candidato\scripts\hostinger\windows\laboratorio.ps1" `
  -Accion detener -Datadir "$raiz\datos" -Puerto 3427 -MariaDbBin $bin
```
Reinicio: (1) base: `laboratorio.ps1 -Accion iniciar -Carpeta "$raiz\candidato" -Datadir "$raiz\datos" -Puerto 3427 -MariaDbBin $bin` (reconoce el datadir por su marca; no lo recrea; `-Accion estado` indica EN EJECUCION/DETENIDA); (2) aplicación: el comando `iniciar` de la sección 6 (no repite el build). Los datos persisten en `D:\Novalvion\B10\datos`: **no los borre** mientras haya pruebas en curso.

## 8. Qué probar (recorridos)
- Guía por perfil y módulo: `docs/novalvion/GUIA-HOMOLOGACION-POR-PERFIL-Y-MODULO.md`.
- Guion de pruebas manuales: `docs/MIL-ACEL/aceptacion-homologacion/GUION-PRUEBAS-MANUALES.csv`; guía rápida: `…/GUIA-RAPIDA-HOMOLOGACION-INICIAL.md`.
- Recorridos diarios financieros/operativos: `docs/novalvion/B09-RECORRIDOS-DIARIOS.md`.
- **A03 (nuevo):** pantalla de monedas → pestaña «Monedas de la empresa»: declarar versión (código, nombre, decimales, vigencia desde/hasta), cerrar vigencia, ver historial y conciliación. Solo para quien tenga rol de gestión; un intento con fechas inválidas, solapadas o sin autorización debe rechazarse con mensaje claro.
- **Saturación (informativo):** si el servidor responde «El servidor está atendiendo demasiadas operaciones», espere unos segundos y reintente; una operación ya enviada con clave de idempotencia no se duplica.

## 9. Verificación técnica (CI sobre el MISMO SHA de código)
Ver sección 10 (identificadores de ejecución). Alcance de lo verificado:
- **Instalación limpia en Windows PowerShell 5.1 con MariaDB 11.8.9 real:** preflight, worktree del SHA, `npm ci`, instancia nueva, instalación, siembra, sello, endurecimiento, aislamiento entre empresas/roles, respaldo y **restauración verificada** contra el manifiesto sellado, rechazo de reinstalar sobre una base poblada, siembra financiera completa (21 elementos) comprobada por repetición idempotente, **arranque desde el paquete auténtico** (ZIP extraído, `npm ci` y build de producción; el worktree es rechazado; verificador independiente con latido válido, perfil VERIFICADO, `/login` 200 y banner de homologación; captura de navegador; detención de web y verificador y luego de la base con datadir intacto).
- **Lo que el CI no replica literalmente:** los Bloques A y B de la guía (descarga del ZIP de MariaDB desde archive.mariadb.org y `git archive` desde su clon); el CI usa su propio MariaDB y checkout. Las rutas `D:\\Novalvion\\B10` y los puertos 3427/3210 son los de la guía; el CI usa equivalentes en su carpeta temporal.
- Integración amplia (todos los recorridos consolidados y guardas); CxC; homologación Hostinger (ZIP verificado, build de producción desde el ZIP, sello, aislamiento, respaldo/restauración); paquete; carga HTTP B10 a 10/25/50/100 UV con **0 HTTP 500**.
- Guardas intactas: FEL-2A, FACT-2 (sin FEL), triggers de inmutabilidad, `esLaboratorioTx`. El job `historial-completo-compras` de la integración amplia sigue **rojo POR DISEÑO** (no se oculta ni se omite).

## 10. Ejecuciones de CI sobre el SHA final `27eef79e` (los 6 workflows, mismo SHA)
| Workflow | Run | Resultado |
|---|---|---|
| MIL integración amplia | 52739533711 | 16 de 17 jobs verdes; **solo** `historial-completo-compras` rojo (por diseño, no se oculta). Suite completa: 17 074 pruebas, 2 fallas conocidas, 0 nuevas. Dos jobs fallaron una vez y **pasaron al reejecutarlos** (intermitencias, ver §11): `instalacion-consolidada` y `navegador-consolidado (cierre11)`. |
| MIL-ACEL CxC | 52739537771 | success |
| MIL-ACEL Hostinger homologación | 52739541785 | success |
| MIL-ACEL Hostinger paquete | 52739545603 | success |
| MIL-ACEL Windows PowerShell 5.1 (instalación segura) | 52738178487 | success: instalación `-ConDatos`, sello, aislamiento, respaldo/restauración; el worktree es **rechazado** como paquete; el **paquete auténtico** arranca con id de artefacto horneado, verificador independiente con latido válido, perfil VERIFICADO, `/login` 200 y banner; captura de navegador; detención de web, verificador y base con datadir intacto |
| B10 rendimiento, concurrencia y carga HTTP | 52738179611 | success (simulación + carga 10/25/50/100 UV, 0 HTTP 500) |

Commits posteriores a `27eef79e`: solo documentación (`docs/novalvion/`).

## 11. Limitaciones y pendientes (documentadas)
- **Capacidad:** las cifras de carga son una referencia en `next dev` sobre un runner de CI, **no** capacidad aprobada. El pool conserva 15 conexiones y cola de 50 (límite del hosting): con 100 usuarios simultáneos hay rechazos 503 controlados con reintento (no confirmados hasta que el cliente reintenta con la misma clave). La carga sobre el build compilado es **incompatible** con la guarda de laboratorio sin debilitarla y no se midió (`B10-CARGA-HTTP-RESULTADOS.md` §4–5). No hay prueba de capacidad en el hosting real.
- **Intermitencia de Tesorería (no resuelta):** en el job de navegador `navegador-consolidado (tesoreria)` de la integración amplia se observó UNA vez un timeout de interfaz esperando la tabla «Historial del cheque recibido 11» (0 respuestas 5xx; la API del historial respondió 200); pasó al reejecutarlo. No se identificó la causa; si aparece en la homologación humana, anote el paso y la hora y reporte.
- **Otras intermitencias observadas en la integración amplia (pasaron al reejecutar; no son cambios de B10):** `instalacion-consolidada` falló una vez por `Duplicate entry … uq_plan` (los datos de prueba de Reportes Semanales usan un sufijo aleatorio de 4 bytes que puede colisionar) y `navegador-consolidado (cierre11)` falló una vez por timeout de interfaz esperando el botón «Reversar salida 2» (0 respuestas 5xx). Causas no corregidas; se reportan, no se tocan.
- **Rojo por diseño:** `historial-completo-compras` (integración amplia) permanece rojo; no se oculta ni se omite.
- Prueba humana de los recorridos y aprobación para producción: **pendientes**. Decisiones de negocio/contables/fiscales **sin resolver**: C-1…C-7, AD-1…AD-4, T-1…T-3, E-1…E-10; atribución fiscal con `ESCRITURA_INTEGRADA` apagada; documentos INFILE pendientes. **A+B1 NO APROBADO.**
- Desde esta autorización, las correcciones funcionales nacerán principalmente de los hallazgos de la homologación humana; no hay Bloque 11 de programación general.
