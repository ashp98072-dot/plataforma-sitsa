$ErrorActionPreference = 'Stop'
$lab = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio'
$pidFile = Join-Path $lab 'next-repo-visual.json.lab'
if (-not (Test-Path -LiteralPath $pidFile)) { Write-Output 'No hay un proceso visual registrado.'; return }
$registro = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
if ($registro.pid -le 0 -or $registro.identidad -notmatch '^[a-f0-9]{32}$') { throw 'Identidad de proceso inválida.' }
$root = Get-CimInstance Win32_Process -Filter "ProcessId=$($registro.pid)"
if (-not $root) { throw 'El PID ya no existe; conserve el registro y revise procesos secundarios manualmente.' }
if ($root.ExecutablePath -ne $registro.ejecutable -or $root.CreationDate.ToUniversalTime().ToString('o') -ne $registro.inicioUtc -or $root.CommandLine -notlike "*mil06-visual-$($registro.identidad)*" -or $root.CommandLine -notlike '*Milenium-Laboratorio\repo\node_modules\next\dist\bin\next*') { throw 'El PID no pertenece a la ejecución registrada.' }
$todos = @(Get-CimInstance Win32_Process)
$descendientes = New-Object System.Collections.ArrayList
$pendientes = New-Object System.Collections.Queue
$pendientes.Enqueue([int]$registro.pid)
while ($pendientes.Count -gt 0) {
  $padre = $pendientes.Dequeue()
  foreach ($hijo in @($todos | Where-Object { $_.ParentProcessId -eq $padre -and $_.CreationDate -ge $root.CreationDate })) {
    # Windows crea un conhost para este proceso; termina con su consola y no se detiene directamente.
    if ($padre -eq [int]$registro.pid -and $hijo.Name -eq 'conhost.exe' -and $hijo.ExecutablePath -ieq (Join-Path $env:SystemRoot 'System32\conhost.exe') -and $hijo.CommandLine -match 'conhost\.exe 0x[0-9a-f]+$') { continue }
    if ($hijo.Name -ne 'node.exe' -or $hijo.CommandLine -notlike '*Milenium-Laboratorio\repo\node_modules\next\*') { throw "Proceso secundario no reconocido: $($hijo.ProcessId); no se detuvo ninguno." }
    [void]$descendientes.Add($hijo); $pendientes.Enqueue([int]$hijo.ProcessId)
  }
}
for ($i=$descendientes.Count-1; $i -ge 0; $i--) {
  $hijo = $descendientes[$i]; $actual = Get-CimInstance Win32_Process -Filter "ProcessId=$($hijo.ProcessId)"
  if ($actual -and $actual.CreationDate -eq $hijo.CreationDate -and $actual.ExecutablePath -eq $hijo.ExecutablePath -and $actual.CommandLine -eq $hijo.CommandLine) { Stop-Process -Id $hijo.ProcessId }
}
$actual = Get-CimInstance Win32_Process -Filter "ProcessId=$($registro.pid)"
if ($actual -and $actual.CreationDate.ToUniversalTime().ToString('o') -eq $registro.inicioUtc -and $actual.CommandLine -like "*mil06-visual-$($registro.identidad)*") { Stop-Process -Id $registro.pid }
Remove-Item -LiteralPath $pidFile
Write-Output 'Proceso visual detenido; registros y MariaDB se conservan.'
