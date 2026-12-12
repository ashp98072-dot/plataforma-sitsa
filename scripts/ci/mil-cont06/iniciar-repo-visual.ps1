param([string]$ShaAutorizado = '6361217d1ba664143933628db58efb957ea5c825')
$ErrorActionPreference = 'Stop'
$lab = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio'
$app = Join-Path $lab 'repo'
$pidFile = Join-Path $lab 'next-repo-visual.json.lab'
if ($ShaAutorizado -notmatch '^[a-f0-9]{40}$') { throw 'El SHA autorizado debe ser completo.' }
$next = Join-Path $app 'node_modules\next\dist\bin\next'
$bin = Join-Path $lab 'mariadb-11.8.9-winx64\bin\mariadb.exe'
$cnf = Join-Path $lab 'cliente-sintetico.ini'
if (-not (Test-Path -LiteralPath $next)) { throw 'Faltan dependencias físicas en el repositorio visual.' }
if (((Get-Item -LiteralPath (Join-Path $app 'node_modules') -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Las dependencias visuales deben ser físicas.' }
if ((& git -C $app rev-parse HEAD).Trim() -ne $shaAutorizado) { throw 'El SHA del repositorio visual no está autorizado.' }
& git -C $app diff --quiet HEAD -- . ':(exclude)AGENTS.md'
if ($LASTEXITCODE -ne 0) { throw 'El código versionado del repositorio visual fue modificado.' }
$extra = @(& git -C $app ls-files --others --exclude-standard | Where-Object { $_ -ne 'fuente-f3d90481.tar' })
if ($LASTEXITCODE -ne 0 -or $extra.Count -ne 0) { throw 'Hay archivos adicionales no revisados en el repositorio visual.' }
if (Get-ChildItem -LiteralPath $app -Force -Filter '.env*' | Where-Object { $_.Name -ne '.env.example' }) { throw 'Hay archivos de entorno no revisados en el repositorio visual.' }
Push-Location $app
try { & npm.cmd ls --depth=0 --offline *> $null; if ($LASTEXITCODE -ne 0) { throw 'Las dependencias físicas no están completas.' } }
finally { Pop-Location }
if (Test-Path -LiteralPath $pidFile) { throw 'Existe un PID visual registrado; compruébelo antes de iniciar.' }
if (netstat.exe -ano -p tcp | Select-String '^\s*TCP\s+\S+:3197\s+\S+\s+LISTENING\s') { throw 'Puerto 3197 ocupado.' }
$info = & $bin "--defaults-extra-file=$cnf" --raw -N -e "SELECT VERSION(),@@datadir,@@bind_address,@@port,(SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='mil06_sintetico')"
if ($LASTEXITCODE -ne 0) { throw 'MariaDB sintética no responde; no se iniciará la aplicación.' }
$fields = $info -split "`t"
if ($fields.Count -ne 5 -or $fields[0] -notlike '11.8.9-MariaDB*' -or $fields[1].TrimEnd('\','/') -ne (Join-Path $lab 'datos-sinteticos') -or $fields[2] -ne '127.0.0.1' -or $fields[3] -ne '3407' -or $fields[4] -ne '1') { throw 'Servidor ajeno al laboratorio; abortado.' }
$line = @(Get-Content -LiteralPath (Join-Path $lab 'aplicacion-sql.ini') | Where-Object { $_ -match '^password=[a-f0-9]{64}$' })
if ($line.Count -ne 1) { throw 'Credencial sintética inválida.' }
$variables = @('DB_HOST','DB_PORT','DB_USER','DB_PASSWORD','DB_NAME','AUTH_SECRET','NEXT_TELEMETRY_DISABLED','MIL06_ESTADOS_LAB','MIL07_CXP_ANTICIPOS_LAB')
$previas = @{}
foreach ($nombre in $variables) { $previas[$nombre] = [Environment]::GetEnvironmentVariable($nombre,'Process') }
try {
$env:DB_HOST='127.0.0.1'; $env:DB_PORT='3407'; $env:DB_USER='mil06_app'; $env:DB_PASSWORD=$line[0].Substring(9); $env:DB_NAME='mil06_sintetico'
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$env:AUTH_SECRET = [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
$env:NEXT_TELEMETRY_DISABLED='1'; $env:MIL06_ESTADOS_LAB='si'; $env:MIL07_CXP_ANTICIPOS_LAB='si'
  $node = (Get-Command node.exe -ErrorAction Stop).Source
  $id = [guid]::NewGuid().ToString('N')
  $logs = Join-Path $lab 'logs-visual'
  if (-not (Test-Path -LiteralPath $logs)) { New-Item -ItemType Directory -Path $logs | Out-Null }
  $stdout = Join-Path $logs "$id.stdout.log"; $stderr = Join-Path $logs "$id.stderr.log"
  if ((Test-Path -LiteralPath $stdout) -or (Test-Path -LiteralPath $stderr)) { throw 'Los registros de esta ejecución ya existen.' }
  $p = Start-Process -FilePath $node -ArgumentList @("--title=mil06-visual-$id","`"$next`"",'dev','--webpack','--hostname','127.0.0.1','--port','3197') -WorkingDirectory $app -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $proceso = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)"
  if (-not $proceso -or $proceso.CommandLine -notlike "*mil06-visual-$id*") { throw 'No se pudo identificar el proceso visual.' }
  $registro = @{ pid=$p.Id; inicioUtc=$proceso.CreationDate.ToUniversalTime().ToString('o'); ejecutable=$proceso.ExecutablePath; identidad=$id; sha=$shaAutorizado; stdout=$stdout; stderr=$stderr }
  [IO.File]::WriteAllText($pidFile,($registro | ConvertTo-Json),[Text.Encoding]::UTF8)
} finally {
  foreach ($nombre in $variables) { [Environment]::SetEnvironmentVariable($nombre,$previas[$nombre],'Process') }
}
for ($i=0; $i -lt 90; $i++) {
  if (-not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) { throw 'Next.js terminó; inspeccione el PID visual antes de reintentar.' }
  try { if ((Invoke-WebRequest -Uri 'http://127.0.0.1:3197/login' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { Write-Output 'Login disponible en http://127.0.0.1:3197/login'; return } } catch { }
  Start-Sleep -Seconds 2
}
throw 'Next.js no respondió; revise el proceso visual y use apagar-repo-visual.ps1.'
