<#
 Preflight SOLO LECTURA para preparar un NUEVO candidato de homologacion en Windows PowerShell 5.1.
 No se conecta a ninguna base, no crea ni borra nada. Sale con codigo 1 si algo no cumple.
 Uso:  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hostinger\windows\preflight-candidato.ps1 `
         -Carpeta D:\hom\candidato-uat03 -Datadir D:\hom\datos-uat03 -Puerto 3417 -MariaDbBin "C:\Program Files\MariaDB 11.8\bin"
#>
param(
  [Parameter(Mandatory = $true)][string]$Carpeta,
  [Parameter(Mandatory = $true)][string]$Datadir,
  [Parameter(Mandatory = $true)][int]$Puerto,
  [Parameter(Mandatory = $true)][string]$MariaDbBin,
  # Previo: la carpeta del candidato aun NO debe existir. Instalacion: la carpeta ya existe (worktree creado) y debe contener el proyecto.
  [ValidateSet('Previo', 'Instalacion')][string]$Modo = 'Previo'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib-laboratorio.ps1')
$fallas = New-Object System.Collections.ArrayList
function Ok($m)  { Write-Host ("  [OK]    " + $m) }
function Mal($m) { Write-Host ("  [FALLA] " + $m); [void]$fallas.Add($m) }

# PowerShell
if ($PSVersionTable.PSVersion.Major -ge 5) { Ok ("PowerShell " + $PSVersionTable.PSVersion) } else { Mal ("PowerShell " + $PSVersionTable.PSVersion + " (se exige 5.1 o superior)") }

# Node (package.json: ^20.19 || ^22.12 || >=24; el instalador oficial exige 22 o superior)
$nodeV = $null
try { $nodeV = (& node --version) 2>$null } catch { $nodeV = $null }
if (-not $nodeV) { Mal "Node no encontrado en PATH" }
else {
  $mayor = [int](($nodeV -replace '^v', '').Split('.')[0])
  if ($mayor -ge 22) { Ok ("Node " + $nodeV) } else { Mal ("Node " + $nodeV + " (se exige 22 o superior)") }
}

# git / npm
foreach ($h in @('git', 'npm')) {
  if (Get-Command $h -ErrorAction SilentlyContinue) { Ok ($h + " disponible") } else { Mal ($h + " no encontrado en PATH") }
}

# MariaDB 11.8.9 (binarios, solo --version)
$mariadbd = Join-Path $MariaDbBin 'mariadbd.exe'
$instalador = Join-Path $MariaDbBin 'mariadb-install-db.exe'
if (-not (Test-Path -LiteralPath $mariadbd)) { Mal ("No existe " + $mariadbd) }
else {
  $v = (& $mariadbd --version) 2>&1 | Out-String
  if ($v -match '11\.8\.9') { Ok ("mariadbd 11.8.9 (" + $v.Trim() + ")") } else { Mal ("Version de mariadbd distinta de 11.8.9: " + $v.Trim()) }
}
if (-not (Test-Path -LiteralPath $instalador)) { Mal ("No existe " + $instalador) } else { Ok "mariadb-install-db.exe disponible" }

# Puerto: libre, o en uso EXACTAMENTE por la instancia propia (mismo ejecutable, datadir y puerto). Cualquier otro uso = falla; no se toca.
if ($Puerto -lt 1024 -or $Puerto -gt 65535) { Mal "Puerto fuera de 1024-65535" }
else {
  $propia = Buscar-Instancia $MariaDbBin $Datadir $Puerto
  $oc = $false
  try {
    $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Parse('127.0.0.1'), $Puerto)
    $l.Start(); $l.Stop()
  } catch { $oc = $true }
  if ($oc -and $propia) { Ok ("Puerto " + $Puerto + " en uso por la instancia propia (PID " + $propia.ProcessId + ")") }
  elseif ($oc) { Mal ("El puerto " + $Puerto + " ya esta en uso por otro proceso: elija otro; no se toca la instancia que lo usa") }
  else { Ok ("Puerto " + $Puerto + " libre") }
}

# Rutas segun el modo. El datadir nunca se reutiliza si tiene contenido ajeno.
$existeCarpeta = Test-Path -LiteralPath $Carpeta
if ($Modo -eq 'Previo') {
  if ($existeCarpeta) { Mal ("La carpeta del candidato ya existe: " + $Carpeta + " (elija otra; no se reutiliza)") } else { Ok ("Carpeta del candidato nueva: " + $Carpeta) }
} else {
  if (-not $existeCarpeta) { Mal ("La carpeta del candidato no existe: " + $Carpeta + " (cree primero el worktree)") }
  elseif (-not (Test-Path -LiteralPath (Join-Path $Carpeta 'package.json'))) { Mal "La carpeta del candidato no contiene package.json" }
  elseif (-not (Test-Path -LiteralPath (Join-Path $Carpeta 'scripts\hostinger\homologacion-servidor.mjs'))) { Mal "La carpeta no contiene scripts\hostinger\homologacion-servidor.mjs (no es un candidato de homologacion)" }
  else { Ok ("Carpeta del candidato presente: " + $Carpeta) }
}
if (Test-Path -LiteralPath $Datadir) {
  $n = @(Get-ChildItem -LiteralPath $Datadir -Force -ErrorAction SilentlyContinue).Count
  $marca = Test-Path -LiteralPath (Join-Path $Datadir 'hom-laboratorio-nuevo.marca')
  if ($n -eq 0) { Ok "Datadir existe y esta vacio" }
  elseif ($marca -and $Modo -eq 'Instalacion') { Ok "Datadir creado por esta herramienta (marca presente)" }
  else { Mal ("El datadir ya existe y tiene contenido (" + $n + " elementos): " + $Datadir + ". Es una base existente: NO se usa ni se modifica") }
} else { Ok ("Datadir nuevo: " + $Datadir) }
$c1 = Normalizar-Ruta $Carpeta
$d1 = Normalizar-Ruta $Datadir
if ($d1 -eq $c1 -or $d1.StartsWith($c1 + '\') -or $c1.StartsWith($d1 + '\')) { Mal "El datadir y la carpeta del candidato no pueden anidarse ni coincidir" }

# Informativo: instancias mariadbd en ejecucion (no se tocan)
$procs = @(Get-CimInstance Win32_Process -Filter "Name='mariadbd.exe'" -ErrorAction SilentlyContinue)
Write-Host ("  [INFO]  Instancias MariaDB en ejecucion: " + $procs.Count + " (no se modifican)")
foreach ($p in $procs) { Write-Host ("          PID " + $p.ProcessId + ": " + $p.CommandLine) }

if ($fallas.Count -gt 0) { Write-Host ""; Write-Host ("PREFLIGHT NO APTO: " + $fallas.Count + " falla(s). No continue."); exit 1 }
Write-Host ""; Write-Host "PREFLIGHT APTO (solo lectura; no se creo ni se modifico nada)."; exit 0
