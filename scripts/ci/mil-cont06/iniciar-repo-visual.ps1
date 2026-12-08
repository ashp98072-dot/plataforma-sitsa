$ErrorActionPreference = 'Stop'
$lab = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio'
$app = Join-Path $lab 'repo'
$pidFile = Join-Path $lab 'next-repo-visual.pid.lab'
$next = Join-Path $app 'node_modules\next\dist\bin\next'
$bin = Join-Path $lab 'mariadb-11.8.9-winx64\bin\mariadb.exe'
$cnf = Join-Path $lab 'cliente-sintetico.ini'
if (-not (Test-Path -LiteralPath $next)) { throw 'Faltan dependencias físicas en el repositorio visual.' }
if (Test-Path -LiteralPath $pidFile) { throw 'Existe un PID visual registrado; compruébelo antes de iniciar.' }
if (netstat.exe -ano -p tcp | Select-String '^\s*TCP\s+\S+:3197\s+\S+\s+LISTENING\s') { throw 'Puerto 3197 ocupado.' }
$info = & $bin "--defaults-extra-file=$cnf" --raw -N -e "SELECT VERSION(),@@datadir,@@bind_address,@@port,(SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='mil06_sintetico')"
if ($LASTEXITCODE -ne 0) { throw 'MariaDB sintética no responde; no se iniciará la aplicación.' }
$fields = $info -split "`t"
if ($fields.Count -ne 5 -or $fields[0] -notlike '11.8.9-MariaDB*' -or $fields[1].TrimEnd('\','/') -ne (Join-Path $lab 'datos-sinteticos') -or $fields[2] -ne '127.0.0.1' -or $fields[3] -ne '3407' -or $fields[4] -ne '1') { throw 'Servidor ajeno al laboratorio; abortado.' }
$line = @(Get-Content -LiteralPath (Join-Path $lab 'aplicacion-sql.ini') | Where-Object { $_ -match '^password=[a-f0-9]{64}$' })
if ($line.Count -ne 1) { throw 'Credencial sintética inválida.' }
$env:DB_HOST='127.0.0.1'; $env:DB_PORT='3407'; $env:DB_USER='mil06_app'; $env:DB_PASSWORD=$line[0].Substring(9); $env:DB_NAME='mil06_sintetico'
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$env:AUTH_SECRET = [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
$env:NEXT_TELEMETRY_DISABLED='1'; $env:MIL06_ESTADOS_LAB='si'
try {
  $node = (Get-Command node.exe -ErrorAction Stop).Source
  $p = Start-Process -FilePath $node -ArgumentList @("`"$next`"",'dev','--webpack','--hostname','127.0.0.1','--port','3197') -WorkingDirectory $app -WindowStyle Hidden -PassThru
  [IO.File]::WriteAllText($pidFile,[string]$p.Id)
} finally {
  Remove-Item Env:DB_PASSWORD,Env:AUTH_SECRET -ErrorAction SilentlyContinue
}
for ($i=0; $i -lt 90; $i++) {
  if (-not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) { throw 'Next.js terminó; inspeccione el PID visual antes de reintentar.' }
  try { if ((Invoke-WebRequest -Uri 'http://127.0.0.1:3197/login' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { Write-Output 'Login disponible en http://127.0.0.1:3197/login'; return } } catch { }
  Start-Sleep -Seconds 2
}
throw 'Next.js no respondió; revise el proceso visual y use apagar-repo-visual.ps1.'
