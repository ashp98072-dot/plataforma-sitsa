<#
 Arranque/parada SEGUROS de la instancia MariaDB NUEVA del candidato (Windows PowerShell 5.1).
 - iniciar: ejecuta el preflight en modo Instalacion (la carpeta del candidato YA existe), crea el datadir NUEVO (mariadb-install-db) solo si no existe o esta vacio, y arranca SOLO en 127.0.0.1:<Puerto>.
 - detener: apaga unicamente el proceso cuyo EJECUTABLE, --datadir y --port coinciden EXACTAMENTE, cuyo socket en escucha le pertenece, y cuyo datadir lleva la marca de esta herramienta.
 - estado: informa si esa instancia esta en ejecucion.
 Nunca ejecuta DROP, TRUNCATE, ni borra carpetas, ni mata procesos por la fuerza.
 Uso: .\laboratorio.ps1 -Accion iniciar|detener|estado -Datadir D:\hom\datos-uat03 -Puerto 3417 -MariaDbBin "C:\Program Files\MariaDB 11.8\bin" [-Carpeta D:\hom\candidato-uat03]
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('iniciar', 'detener', 'estado')][string]$Accion,
  [Parameter(Mandatory = $true)][string]$Datadir,
  [Parameter(Mandatory = $true)][int]$Puerto,
  [Parameter(Mandatory = $true)][string]$MariaDbBin,
  [string]$Carpeta = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib-laboratorio.ps1')
$mariadbd = Join-Path $MariaDbBin 'mariadbd.exe'
$instalador = Join-Path $MariaDbBin 'mariadb-install-db.exe'
$admin = Join-Path $MariaDbBin 'mariadb-admin.exe'
$datadirN = [System.IO.Path]::GetFullPath($Datadir.Trim('"').Replace('/', '\')).TrimEnd('\')
$marcaRuta = Join-Path $datadirN 'hom-laboratorio-nuevo.marca'

if ($Accion -eq 'estado') {
  $p = Buscar-Instancia $MariaDbBin $datadirN $Puerto
  if ($p) { Write-Host ("EN EJECUCION: PID " + $p.ProcessId + " en 127.0.0.1:" + $Puerto) } else { Write-Host "DETENIDA (no hay instancia con ese ejecutable, datadir y puerto)" }
  exit 0
}

if ($Accion -eq 'iniciar') {
  if (Buscar-Instancia $MariaDbBin $datadirN $Puerto) { Write-Host "Ya esta en ejecucion; no se hace nada."; exit 0 }
  if ([string]::IsNullOrEmpty($Carpeta)) { throw "Indique -Carpeta (carpeta del candidato, ya creada) para ejecutar el preflight." }
  $pre = Join-Path $PSScriptRoot 'preflight-candidato.ps1'
  & powershell -NoProfile -ExecutionPolicy Bypass -File $pre -Carpeta $Carpeta -Datadir $datadirN -Puerto $Puerto -MariaDbBin $MariaDbBin -Modo Instalacion
  if ($LASTEXITCODE -ne 0) { throw "Preflight no apto: no se crea ni arranca nada." }
  $vacioONuevo = (-not (Test-Path -LiteralPath $datadirN)) -or (@(Get-ChildItem -LiteralPath $datadirN -Force -ErrorAction SilentlyContinue).Count -eq 0)
  if ($vacioONuevo) {
    & $instalador ("--datadir=" + $datadirN) '--password='
    if ($LASTEXITCODE -ne 0) { throw "mariadb-install-db fallo; no se arranca." }
    Set-Content -LiteralPath $marcaRuta -Value ("creado " + (Get-Date -Format s)) -Encoding ASCII
    # MariaDB para Windows crea una base vacia 'test'; el instalador exige que NO haya bases ajenas. Se quita SOLO esa carpeta vacia, del datadir recien creado
    # (borrado NO recursivo: falla si tuviera algo dentro; nunca se toca otra cosa).
    $testDir = Join-Path $datadirN 'test'
    if (Test-Path -LiteralPath $testDir) {
      $dentro = @(Get-ChildItem -LiteralPath $testDir -Force -ErrorAction SilentlyContinue)
      $soloOpt = ($dentro.Count -eq 0) -or (($dentro.Count -eq 1) -and ($dentro[0].Name -eq 'db.opt'))
      if ($soloOpt) {
        if ($dentro.Count -eq 1) { [System.IO.File]::Delete($dentro[0].FullName) }
        [System.IO.Directory]::Delete($testDir, $false); Write-Host "Base vacia 'test' predeterminada retirada del datadir nuevo."
      }
      else { Write-Host "La carpeta 'test' no esta vacia: no se toca (el instalador la rechazara)." }
    }
  } else { Write-Host "Reinicio de un datadir creado por esta herramienta (marca encontrada)." }
  $args2 = @('--no-defaults', ('--datadir="' + $datadirN + '"'), ('--port=' + $Puerto), '--bind-address=127.0.0.1', '--console')
  $log = Join-Path (Split-Path -Parent $datadirN) ('mariadb-' + $Puerto + '.log')
  Start-Process -FilePath $mariadbd -ArgumentList $args2 -WindowStyle Hidden -RedirectStandardError $log | Out-Null
  $listo = $false
  for ($i = 0; $i -lt 30 -and -not $listo; $i++) { Start-Sleep -Seconds 1; $listo = [bool](Buscar-Instancia $MariaDbBin $datadirN $Puerto) }
  if ($listo) { Write-Host ("INICIADA en 127.0.0.1:" + $Puerto + " (log: " + $log + ")") } else { throw ("No arranco; revise " + $log) }
  exit 0
}

if ($Accion -eq 'detener') {
  $p = Buscar-Instancia $MariaDbBin $datadirN $Puerto
  if (-not $p) { Write-Host "No hay instancia con ese ejecutable, datadir y puerto: nada que detener."; exit 0 }
  # Identidad completa antes de apagar: marca propia en el datadir y socket en escucha perteneciente a ESE proceso.
  if (-not (Test-Path -LiteralPath $marcaRuta)) { throw "El datadir no lleva la marca de esta herramienta: no se detiene (podria ser una instancia ajena)." }
  if (-not (Puerto-Pertenece-A $Puerto ([int]$p.ProcessId))) { throw ("El puerto " + $Puerto + " no esta en escucha por el PID " + $p.ProcessId + ": no se detiene.") }
  & $admin -uroot --host=127.0.0.1 --port=$Puerto --protocol=tcp shutdown
  if ($LASTEXITCODE -ne 0) { throw ("No se pudo apagar de forma ordenada (cuenta root con contrasena?). No se fuerza el cierre: apague manualmente el PID " + $p.ProcessId) }
  $parado = $false
  for ($i = 0; $i -lt 30 -and -not $parado; $i++) { Start-Sleep -Seconds 1; $parado = -not (Buscar-Instancia $MariaDbBin $datadirN $Puerto) }
  if ($parado) { Write-Host "DETENIDA de forma ordenada."; exit 0 } else { throw "La instancia sigue en ejecucion tras el apagado ordenado." }
}
