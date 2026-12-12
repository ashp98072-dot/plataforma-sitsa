$ErrorActionPreference = 'Stop'
$lab = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio'
foreach ($item in @(@{File='next.pid.lab'; Expected='Milenium-Laboratorio\aplicacion\node_modules\next'}, @{File='mariadb.pid.lab'; Expected='Milenium-Laboratorio\datos-sinteticos'})) {
  $file = Join-Path $lab $item.File
  if (-not (Test-Path -LiteralPath $file)) { continue }
  $processId = 0
  if (-not [int]::TryParse((Get-Content -LiteralPath $file -Raw).Trim(), [ref]$processId)) { throw "PID inválido: $file" }
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId"
  if ($process -and $process.CommandLine -notlike "*$($item.Expected)*") { throw "El PID registrado no pertenece al laboratorio: $processId" }
  if ($process -and $item.File -eq 'mariadb.pid.lab') {
    $bin = Join-Path $lab 'mariadb-11.8.9-winx64\bin'
    $cnf = Join-Path $lab 'cliente-sintetico.ini'
    $data = & (Join-Path $bin 'mariadb.exe') "--defaults-extra-file=$cnf" --raw -N -e 'SELECT @@datadir'
    if ($LASTEXITCODE -ne 0 -or $data.TrimEnd('\','/') -ne (Join-Path $lab 'datos-sinteticos')) { throw 'El servidor no coincide con el laboratorio.' }
    & (Join-Path $bin 'mariadb-admin.exe') "--defaults-extra-file=$cnf" shutdown
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo apagar MariaDB de forma controlada.' }
  } elseif ($process) { Stop-Process -Id $processId }
  Remove-Item -LiteralPath $file
}
Write-Output 'Procesos del laboratorio detenidos; los datos sintéticos se conservan.'
