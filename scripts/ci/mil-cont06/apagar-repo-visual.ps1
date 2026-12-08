$ErrorActionPreference = 'Stop'
$lab = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio'
$pidFile = Join-Path $lab 'next-repo-visual.pid.lab'
if (-not (Test-Path -LiteralPath $pidFile)) { Write-Output 'No hay un proceso visual registrado.'; return }
$processId = 0
if (-not [int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$processId)) { throw 'PID visual inválido.' }
$process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId"
$next = Join-Path $lab 'repo\node_modules\next\dist\bin\next'
if ($process -and ($process.Name -ne 'node.exe' -or $process.CommandLine -notlike "*$next*" -or $process.CommandLine -notlike '*--port 3197*')) { throw 'El PID no pertenece al proceso visual esperado.' }
if ($process) { Stop-Process -Id $processId }
Remove-Item -LiteralPath $pidFile
Write-Output 'Proceso visual detenido. MariaDB y los datos sintéticos permanecen intactos.'
