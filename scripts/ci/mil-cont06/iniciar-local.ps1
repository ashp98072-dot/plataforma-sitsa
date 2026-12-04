$ErrorActionPreference = 'Stop'
$lab = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio'
$app = Join-Path $lab 'aplicacion'
$bin = Join-Path $lab 'mariadb-11.8.9-winx64\bin'
$data = Join-Path $lab 'datos-sinteticos'
$cnf = Join-Path $lab 'cliente-sintetico.ini'
$pidFile = Join-Path $lab 'next.pid.lab'
if (-not (Test-Path -LiteralPath (Join-Path $app 'node_modules\next\dist\bin\next'))) { throw 'Faltan dependencias del laboratorio.' }
if (-not (Test-Path -LiteralPath (Join-Path $lab 'acceso-demostracion.txt'))) { throw 'La semilla sintética todavía no está preparada.' }
if (Test-Path -LiteralPath $pidFile) { throw 'Ya hay un PID registrado; verificar y apagar el laboratorio antes de iniciar.' }
if (netstat.exe -ano -p tcp | Select-String '^\s*TCP\s+\S+:3159\s+\S+\s+LISTENING\s') { throw 'Puerto 3159 ocupado.' }
$dbPid = Join-Path $lab 'mariadb.pid.lab'
if (-not (Test-Path -LiteralPath $dbPid)) {
  if (netstat.exe -ano -p tcp | Select-String '^\s*TCP\s+\S+:3407\s+\S+\s+LISTENING\s') { throw 'Puerto 3407 ocupado por un proceso no registrado.' }
  if (-not (Test-Path -LiteralPath $data)) { throw 'Faltan los datos sintéticos.' }
  $server = Start-Process -FilePath (Join-Path $bin 'mariadbd.exe') -ArgumentList @('--no-defaults',"--datadir=$data",'--bind-address=127.0.0.1','--port=3407','--console') -WindowStyle Hidden -PassThru
  [IO.File]::WriteAllText($dbPid,[string]$server.Id)
  $ready=$false
  for ($i=0; $i -lt 30; $i++) {
    try { $ErrorActionPreference='Continue'; & (Join-Path $bin 'mariadb-admin.exe') "--defaults-extra-file=$cnf" ping 2>$null | Out-Null; $exitCode=$LASTEXITCODE }
    finally { $ErrorActionPreference='Stop' }
    if ($exitCode -eq 0) { $ready=$true; break }; Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'MariaDB sintética no inició; revisar su PID sin conectar a otra base.' }
}
$info = & (Join-Path $bin 'mariadb.exe') "--defaults-extra-file=$cnf" --raw -N -e "SELECT VERSION(),@@datadir,@@bind_address,@@port,(SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='mil06_sintetico')"
if ($LASTEXITCODE -ne 0) { throw 'MariaDB sintética no responde.' }
$fields = $info -split "`t"
if ($fields.Count -ne 5 -or $fields[0] -notlike '11.8.9-MariaDB*' -or $fields[1].TrimEnd('\','/') -ne $data -or $fields[2] -ne '127.0.0.1' -or $fields[3] -ne '3407' -or $fields[4] -ne '1') { throw 'El servidor no coincide con el laboratorio; abortado.' }
$env:MIL06_LAB_LOCAL='si'
$node = (Get-Command node.exe -ErrorAction Stop).Source
& $node (Join-Path $app 'scripts\ci\mil-cont06\completar-libro-sintetico.mjs')
if ($LASTEXITCODE -ne 0) { throw 'No se pudo completar el esquema sintético.' }
Push-Location $app
try {
  & $node (Join-Path $app 'scripts\ci\mil-cont06\migrar-partidas-sinteticas.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'No se pudieron verificar las migraciones sintéticas.' }
} finally { Pop-Location }
& $node (Join-Path $app 'scripts\ci\mil-cont06\cuenta-aplicacion.mjs')
if ($LASTEXITCODE -ne 0) { throw 'No se pudo preparar la cuenta SQL de aplicación.' }
Remove-Item Env:MIL06_LAB_LOCAL -ErrorAction SilentlyContinue
$line = Get-Content -LiteralPath (Join-Path $lab 'aplicacion-sql.ini') | Where-Object { $_ -match '^password=[a-f0-9]{64}$' }
if (@($line).Count -ne 1) { throw 'Credencial sintética inválida.' }
$env:DB_HOST='127.0.0.1'; $env:DB_PORT='3407'; $env:DB_USER='mil06_app'; $env:DB_PASSWORD=$line.Substring(9); $env:DB_NAME='mil06_sintetico'
$bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:AUTH_SECRET = [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
$env:NEXT_TELEMETRY_DISABLED='1'
$env:MIL06_ESTADOS_LAB='si'
$next = Join-Path $app 'node_modules\next\dist\bin\next'
$p = Start-Process -FilePath $node -ArgumentList @("`"$next`"",'dev','--hostname','127.0.0.1','--port','3159') -WorkingDirectory $app -WindowStyle Hidden -PassThru
[IO.File]::WriteAllText($pidFile,[string]$p.Id)
Remove-Item Env:DB_PASSWORD -ErrorAction SilentlyContinue
$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  if (-not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) { throw 'Next.js terminó antes de responder; ejecutar apagar-local.ps1 para detener MariaDB.' }
  try {
    $response = Invoke-WebRequest -Uri 'http://127.0.0.1:3159/login' -UseBasicParsing -TimeoutSec 3
    if ($response.StatusCode -eq 200) { $ready = $true; break }
  } catch { }
  Start-Sleep -Seconds 2
}
if (-not $ready) { throw 'Next.js no respondió a tiempo; ejecutar apagar-local.ps1 para detener el laboratorio.' }
Write-Output 'Next.js responde en http://127.0.0.1:3159/login; credenciales sintéticas en acceso-demostracion.txt.'
