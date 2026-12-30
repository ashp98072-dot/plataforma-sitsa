# NOVALVION — Candidato de homologación (Bloque 10) · DOCUMENTO ÚNICO

**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en CI. **No** es prueba funcional humana, **no** es aprobación de producción. A+B1 sigue **NO APROBADO**. Sin FEL real, sin datos reales, sin credenciales reales; todo es sintético y de laboratorio.

## 1. Identificación del candidato
| Dato | Valor |
|---|---|
| Rama | `claude/novalvion-b10-estabilizacion-final` |
| **SHA de código (instalar ESTE)** | `112f833d0d38c517a3d93baa4f5cf8991bc310a7` (abreviado `112f833d`) |
| Commits posteriores | solo documentación (`docs/novalvion/`); no cambian código ni scripts |
| Esquema sellado | 368 tablas, 181 triggers, 655 FK; huella `1b4139344e39e12b…` (difiere de B09 porque el trigger `trg_mon_emp_upd` de A03 ahora protege también ID y fecha de creación) |
| Candidatos congelados | `791eec50…` y `d608ef27`: **no se tocan** |

## 2. Qué incluye B10 (resumen)
- **Saturación de conexiones** (hook central en `instrumentation.ts`, sin modificar rutas): el pool conserva 15 conexiones y cola de 50; los errores acreditados de saturación se devuelven como **HTTP 503 + `Retry-After`** (nunca 500). 401/403 y cualquier otro error **no** se transforman. El cliente reintenta de forma limitada solo operaciones seguras o con clave de idempotencia (misma clave). Detalle y cifras: `B10-CARGA-HTTP-RESULTADOS.md`.
- **A03 cerrado en laboratorio:** catálogo de monedas por empresa con vigencias: rutas HTTP + pestaña «Monedas de la empresa» en la pantalla de monedas. Usuario de auditoría tomado de la sesión; ID, fecha de creación y demás campos inmutables por trigger; versiones simultáneas serializadas por empresa. No se infieren monedas ni tasas; no se tocan movimientos históricos.
- **Instalador:** `instalar-candidato.ps1 -ConDatos` ahora deja también el **complemento financiero sintético** (GTQ, roles contables PROVEEDORES/BANCOS/TRANSITO_BANCARIO y reglas SINTÉTICAS de Tesorería en las entidades 10, 11 y 20).

## 3. Requisitos
- Windows con **PowerShell 5.1** (el integrado), **Git**, **Node 22** y npm. No ejecutar como administrador.
- **MariaDB 11.8.9 en ZIP** (sin instalador): `https://archive.mariadb.org/mariadb-11.8.9/winx64-packages/mariadb-11.8.9-winx64.zip`; descomprimir en carpeta propia. No usar un MariaDB/MySQL ya instalado.
- Un clon del repositorio con el remoto `origin` (o el nombre que use).
- Espacio: ~3 GB (dependencias, build, datos).

## 4. Carpetas y puertos INDEPENDIENTES (no reutilizar las de candidatos anteriores)
| Uso | Valor |
|---|---|
| Raíz | `D:\Novalvion\B10` |
| MariaDB (binarios) | `D:\Novalvion\B10\mariadb\mariadb-11.8.9-winx64\bin` |
| Candidato (worktree del SHA) | `D:\Novalvion\B10\candidato` |
| Datos de la base | `D:\Novalvion\B10\datos` |
| Secretos y credenciales | `D:\Novalvion\B10\secretos` |
| Puerto base de datos | `3427` |
| Puerto web | `3210` |

Ajuste la unidad/ruta si lo necesita, pero **no** apunte a carpetas ni puertos de un candidato anterior: el instalador se niega a recrear una base poblada.

## 5. Instalación completa (copiar y pegar en PowerShell 5.1)
```powershell
$ErrorActionPreference = 'Stop'
$sha  = '112f833d0d38c517a3d93baa4f5cf8991bc310a7'
$raiz = 'D:\Novalvion\B10'
$bin  = "$raiz\mariadb\mariadb-11.8.9-winx64\bin"

# 0) MariaDB 11.8.9 (ZIP) en carpeta propia
New-Item -ItemType Directory -Force -Path "$raiz\mariadb" | Out-Null
Invoke-WebRequest -UseBasicParsing -Uri 'https://archive.mariadb.org/mariadb-11.8.9/winx64-packages/mariadb-11.8.9-winx64.zip' -OutFile "$raiz\mariadb.zip"
Expand-Archive -LiteralPath "$raiz\mariadb.zip" -DestinationPath "$raiz\mariadb"
& "$bin\mariadbd.exe" --version        # debe mostrar 11.8.9

# 1) Obtener el SHA en el clon existente (NO modifica ninguna otra carpeta)
cd C:\ruta\a\su\clon\plataforma-sitsa
git fetch origin claude/novalvion-b10-estabilizacion-final

# 2) Solo verificación previa (no crea nada)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\hostinger\windows\instalar-candidato.ps1 `
  -Sha $sha -Carpeta "$raiz\candidato" -Datadir "$raiz\datos" -Puerto 3427 `
  -MariaDbBin $bin -Secretos "$raiz\secretos" -Remoto origin -SoloPreflight

# 3) Instalación completa CON datos sintéticos (preflight, worktree del SHA, npm ci, instancia nueva,
#    instalación, siembra, artefacto, sello, endurecimiento, aislamiento, usuarios y complemento financiero)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\hostinger\windows\instalar-candidato.ps1 `
  -Sha $sha -Carpeta "$raiz\candidato" -Datadir "$raiz\datos" -Puerto 3427 `
  -MariaDbBin $bin -Secretos "$raiz\secretos" -Remoto origin -ConDatos
```
Al terminar muestra `INSTALACION COMPLETA CON DATOS` y la ruta de las credenciales sintéticas (`D:\Novalvion\B10\secretos\hom-usuarios-sinteticos.txt` y `hom-usuarios.txt`; **no** se imprimen contraseñas). Si algún paso falla, el instalador se detiene y **no borra nada**: no continúe; reporte el mensaje.

**Datos que deja la instalación nueva (sin pasos manuales):** empresas QA/QB, entidades 10/11/20, cuentas y ejercicios/períodos, usuarios por rol, clientes, proveedores, bancos, unidades, pilotos y una semana de viajes; datos de Reportes Semanales (LAB1/LAB2, usuarios `lab.*`); moneda GTQ y configuración GTQ/GTQ por entidad, roles contables y reglas SINTÉTICAS de Tesorería. **No** se siembran monedas por empresa/vigencia (A03): se declaran desde la pantalla, porque no se infieren monedas ni tasas.

## 6. Arranque de la aplicación
```powershell
$raiz = 'D:\Novalvion\B10'
cd "$raiz\candidato"
# Variables de la instalación (no se muestran valores)
Get-Content -LiteralPath "$raiz\secretos\hom-secretos.env" | ForEach-Object {
  if ($_ -match '^\s*([A-Z0-9_]+)=(.*)$') { Set-Item -Path ("Env:" + $Matches[1]) -Value $Matches[2].Trim('"') } }
$env:DB_HOST = '127.0.0.1'; $env:DB_PORT = '3427'
$env:NODE_OPTIONS = '--max-old-space-size=4096'
npm run build                                   # solo la primera vez (o tras cambiar de SHA)
node node_modules\next\dist\bin\next start -H 127.0.0.1 -p 3210
```
Abrir `http://127.0.0.1:3210/login`. Iniciar sesión con un usuario de `hom-usuarios-sinteticos.txt`. La aplicación escucha **solo en 127.0.0.1**.

## 7. Detención y reinicio
1. Detener la web: `Ctrl+C` en la ventana de `next start`.
2. Detener la base (verifica por marca, puerto y PID que es **su** instancia):
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "D:\Novalvion\B10\candidato\scripts\hostinger\windows\laboratorio.ps1" `
  -Accion detener -Datadir "D:\Novalvion\B10\datos" -Puerto 3427 -MariaDbBin "D:\Novalvion\B10\mariadb\mariadb-11.8.9-winx64\bin"
```
3. Estado: misma orden con `-Accion estado` (muestra `EN EJECUCION` o `DETENIDA`).
4. Reiniciar la base: misma orden con `-Accion iniciar -Carpeta "D:\Novalvion\B10\candidato"` (reconoce el datadir por su marca; no lo recrea). Luego repetir la sección 6 sin el build.
5. Los datos persisten en `D:\Novalvion\B10\datos`. **No borre** esa carpeta mientras haya pruebas en curso.

## 8. Qué probar (recorridos)
- Guía por perfil y módulo: `docs/novalvion/GUIA-HOMOLOGACION-POR-PERFIL-Y-MODULO.md`.
- Guion de pruebas manuales: `docs/MIL-ACEL/aceptacion-homologacion/GUION-PRUEBAS-MANUALES.csv`; guía rápida: `…/GUIA-RAPIDA-HOMOLOGACION-INICIAL.md`.
- Recorridos diarios financieros/operativos: `docs/novalvion/B09-RECORRIDOS-DIARIOS.md`.
- **A03 (nuevo):** pantalla de monedas → pestaña «Monedas de la empresa»: declarar versión (código, nombre, decimales, vigencia desde/hasta), cerrar vigencia, ver historial y conciliación. Solo para quien tenga rol de gestión; un intento con fechas inválidas, solapadas o sin autorización debe rechazarse con mensaje claro.
- **Saturación (informativo):** si el servidor responde «El servidor está atendiendo demasiadas operaciones», espere unos segundos y reintente; una operación ya enviada con clave de idempotencia no se duplica.

## 9. Verificación técnica (CI sobre el MISMO SHA de código)
Ver sección 10 (identificadores de ejecución). Alcance de lo verificado:
- **Instalación limpia en Windows PowerShell 5.1 con MariaDB 11.8.9 real:** preflight, worktree del SHA, `npm ci`, instancia nueva, instalación, siembra, sello, endurecimiento, aislamiento entre empresas/roles, respaldo y **restauración verificada** contra el manifiesto sellado, rechazo de reinstalar sobre una base poblada, siembra financiera completa (21 elementos) comprobada por repetición idempotente, build + `next start` + `/login` 200 + captura de navegador, detención segura con datadir intacto.
- Integración amplia (todos los recorridos consolidados y guardas); CxC; homologación Hostinger (ZIP verificado, build de producción desde el ZIP, sello, aislamiento, respaldo/restauración); paquete; carga HTTP B10 a 10/25/50/100 UV con **0 HTTP 500**.
- Guardas intactas: FEL-2A, FACT-2 (sin FEL), triggers de inmutabilidad, `esLaboratorioTx`. El job `historial-completo-compras` de la integración amplia sigue **rojo POR DISEÑO** (no se oculta ni se omite).

## 10. Ejecuciones de CI sobre el SHA `112f833d`
(ver tabla al final de este documento, completada al cierre de las corridas)

## 11. No verificado / pendiente
- Prueba humana de los recorridos (homologación funcional) y aprobación para producción: **pendientes**.
- Medición de carga sobre el **build compilado**: incompatible con la guarda de laboratorio sin debilitarla (ver `B10-CARGA-HTTP-RESULTADOS.md`, §4). Las cifras de carga son referencia en `next dev`, no capacidad aprobada.
- Decisiones de negocio/contables/fiscales **sin resolver** y fuera del alcance técnico: C-1…C-7, AD-1…AD-4, T-1…T-3, E-1…E-10; atribución fiscal con la bandera `ESCRITURA_INTEGRADA` apagada; documentos INFILE pendientes; A+B1 NO APROBADO.
