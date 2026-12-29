<#
 Instalador reproducible de un NUEVO candidato de homologacion en Windows PowerShell 5.1. Orquesta, en orden y deteniendose ante cualquier falla:
   0 preflight previo (solo lectura) -> 1 worktree nuevo del SHA -> 2 npm ci -> 3 instancia MariaDB nueva (laboratorio.ps1) -> 4 instalador oficial (preflight, preparar, instalar).
 No usa la base ni el datadir de ningun laboratorio anterior; no ejecuta DROP/TRUNCATE; no toca main ni produccion.
 Uso: .\instalar-candidato.ps1 -Sha <sha> -Carpeta D:\hom\candidato -Datadir D:\hom\datos -Puerto 3417 -MariaDbBin "C:\Program Files\MariaDB 11.8\bin" -Secretos D:\hom\secretos [-SoloPreflight]
 Contrasena del administrador de la instancia NUEVA (root): por defecto vacia (instancia recien creada); si la cambia, defina $env:HOM_ADMIN_PASSWORD antes.
#>
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-fA-F]{7,40}$')][string]$Sha,
  [Parameter(Mandatory = $true)][string]$Carpeta,
  [Parameter(Mandatory = $true)][string]$Datadir,
  [Parameter(Mandatory = $true)][int]$Puerto,
  [Parameter(Mandatory = $true)][string]$MariaDbBin,
  [Parameter(Mandatory = $true)][string]$Secretos,
  [string]$Remoto = 'origin',
  [switch]$SoloPreflight
)
$ErrorActionPreference = 'Stop'
function Paso([string]$t) { Write-Host ""; Write-Host ("=== " + $t + " ===") }
function Exigir([string]$que) { if ($LASTEXITCODE -ne 0) { throw ($que + " fallo (codigo " + $LASTEXITCODE + "). Se detiene; nada se borra.") } }
$aqui = $PSScriptRoot
$pre = Join-Path $aqui 'preflight-candidato.ps1'
$lab = Join-Path $aqui 'laboratorio.ps1'

Paso "0. Preflight previo (solo lectura)"
& powershell -NoProfile -ExecutionPolicy Bypass -File $pre -Carpeta $Carpeta -Datadir $Datadir -Puerto $Puerto -MariaDbBin $MariaDbBin -Modo Previo
Exigir "El preflight previo"
if ($SoloPreflight) { Write-Host "Solo preflight solicitado: fin."; exit 0 }
if (Test-Path -LiteralPath $Secretos) {
  if (@(Get-ChildItem -LiteralPath $Secretos -Force -ErrorAction SilentlyContinue).Count -gt 0) { throw "La carpeta de secretos ya existe y tiene contenido: elija otra (no se reutilizan credenciales)." }
}

Paso "1. Codigo del SHA en una carpeta NUEVA (worktree)"
& git fetch $Remoto
Exigir "git fetch"
& git cat-file -e ($Sha + '^{commit}')
Exigir "Verificar que el SHA existe"
& git worktree add $Carpeta $Sha
Exigir "git worktree add"

Paso "2. Dependencias"
Push-Location $Carpeta
try {
  & npm ci
  Exigir "npm ci"

  Paso "3. Instancia MariaDB nueva"
  & powershell -NoProfile -ExecutionPolicy Bypass -File $lab -Accion iniciar -Datadir $Datadir -Puerto $Puerto -MariaDbBin $MariaDbBin -Carpeta $Carpeta
  Exigir "Iniciar la instancia"

  Paso "4. Instalador oficial del perfil de homologacion"
  New-Item -ItemType Directory -Force -Path $Secretos | Out-Null
  $env:HOM_DB_HOST = '127.0.0.1'; $env:HOM_DB_PORT = [string]$Puerto
  $env:HOM_DATADIR = ($Datadir.Replace('\', '/')); $env:HOM_SECRETOS = $Secretos
  $env:HOM_ADMIN_USER = 'root'
  if ($null -eq $env:HOM_ADMIN_PASSWORD) { $env:HOM_ADMIN_PASSWORD = '' }
  foreach ($cmd in @('preflight', 'preparar', 'instalar')) {
    & node scripts/hostinger/homologacion-servidor.mjs $cmd
    Exigir ("homologacion-servidor.mjs " + $cmd)
  }
} finally { Pop-Location }

Write-Host ""
Write-Host "INSTALACION COMPLETA. Siguientes pasos: sellar, endurecer y probar-aislamiento (ver PROCEDIMIENTO-NUEVO-CANDIDATO.md), luego la guia de aceptacion."
exit 0
