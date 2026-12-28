<#
 Arranque/parada SEGUROS de la instancia MariaDB NUEVA del candidato (Windows PowerShell 5.1).
 - iniciar: crea el datadir NUEVO (mariadb-install-db) solo si no existe o esta vacio, y arranca SOLO en 127.0.0.1:<Puerto>. Ejecuta antes el preflight.
 - detener: apaga unicamente el proceso cuyo datadir Y puerto coinciden exactamente con los indicados. Nunca otra instancia.
 - estado: informa si esa instancia esta en ejecucion.
 Nunca ejecuta DROP, TRUNCATE ni borra carpetas.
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
$mariadbd = Join-Path $MariaDbBin 'mariadbd.exe'
$instalador = Join-Path $MariaDbBin 'mariadb-install-db.exe'
$datadirN = [System.IO.Path]::GetFullPath($Datadir).TrimEnd('\')

function Buscar-Instancia {
  $todos = @(Get-CimInstance Win32_Process -Filter "Name='mariadbd.exe'" -ErrorAction SilentlyContinue)
  foreach ($p in $todos) {
    $cl = [string]$p.CommandLine
    $okDir = $cl.ToLower().Replace('/', '\').Contains($datadirN.ToLower())
    $okPort = $cl -match ('--port=' + $Puerto + '(\s|$|")')
    if ($okDir -and $okPort) { return $p }
  }
  return $null
}

if ($Accion -eq 'estado') {
  $p = Buscar-Instancia
  if ($p) { Write-Host ("EN EJECUCION: PID " + $p.ProcessId + " en 127.0.0.1:" + $Puerto) } else { Write-Host "DETENIDA (no hay instancia con ese datadir y puerto)" }
  exit 0
}

if ($Accion -eq 'iniciar') {
  if (Buscar-Instancia) { Write-Host "Ya esta en ejecucion; no se hace nada."; exit 0 }
  if ([string]::IsNullOrEmpty($Carpeta)) { throw "Indique -Carpeta (ruta NUEVA del candidato) para ejecutar el preflight." }
  $pre = Join-Path $PSScriptRoot 'preflight-candidato.ps1'
  if (Test-Path -LiteralPath $Datadir) {
    # Datadir ya inicializado por esta herramienta: el preflight lo rechazaria por tener contenido; se permite reiniciar solo si trae la marca propia.
    if (-not (Test-Path -LiteralPath (Join-Path $Datadir 'hom-laboratorio-nuevo.marca'))) { throw "El datadir existe y NO fue creado por esta herramienta: no se usa." }
    Write-Host "Reinicio de un datadir creado por esta herramienta (marca encontrada)."
  } else {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $pre -Carpeta $Carpeta -Datadir $Datadir -Puerto $Puerto -MariaDbBin $MariaDbBin
    if ($LASTEXITCODE -ne 0) { throw "Preflight no apto: no se crea ni arranca nada." }
    & $instalador ("--datadir=" + $datadirN) '--password='
    if ($LASTEXITCODE -ne 0) { throw "mariadb-install-db fallo; no se arranca." }
    Set-Content -LiteralPath (Join-Path $Datadir 'hom-laboratorio-nuevo.marca') -Value ("creado " + (Get-Date -Format s)) -Encoding ASCII
  }
  $args2 = @('--no-defaults', ('--datadir=' + $datadirN), ('--port=' + $Puerto), '--bind-address=127.0.0.1', '--console')
  $log = Join-Path (Split-Path -Parent $datadirN) ('mariadb-' + $Puerto + '.log')
  Start-Process -FilePath $mariadbd -ArgumentList $args2 -WindowStyle Hidden -RedirectStandardError $log | Out-Null
  Start-Sleep -Seconds 8
  if (Buscar-Instancia) { Write-Host ("INICIADA en 127.0.0.1:" + $Puerto + " (log: " + $log + ")") } else { throw ("No arranco; revise " + $log) }
  exit 0
}

if ($Accion -eq 'detener') {
  $p = Buscar-Instancia
  if (-not $p) { Write-Host "No hay instancia con ese datadir y puerto: nada que detener."; exit 0 }
  $admin = Join-Path $MariaDbBin 'mariadb-admin.exe'
  & $admin -uroot --host=127.0.0.1 --port=$Puerto --protocol=tcp shutdown
  if ($LASTEXITCODE -ne 0) { throw "No se pudo apagar de forma ordenada (cuenta root con contrasena?). No se fuerza el cierre: apague manualmente PID $($p.ProcessId)." }
  Write-Host "DETENIDA de forma ordenada."; exit 0
}
