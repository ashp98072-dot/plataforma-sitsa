<#
 Instalador reproducible de un NUEVO candidato de homologacion en Windows PowerShell 5.1. Orquesta, en orden y deteniendose ante cualquier falla:
   0 preflight previo (solo lectura) -> 1 worktree nuevo del SHA -> 2 npm ci -> 3 instancia MariaDB nueva (laboratorio.ps1) -> 4 instalador oficial (preflight, preparar, instalar).
 No usa la base ni el datadir de ningun laboratorio anterior; no ejecuta DROP/TRUNCATE; no toca main ni produccion.
 -ConDatos (RECOMENDADO para una instalacion NUEVA): ademas siembra los datos sinteticos de aceptacion ANTES de sellar y deja la base sellada, endurecida y con el aislamiento probado (orden correcto).
 Sin -ConDatos la base queda instalada y VACIA (hay que sembrar antes de sellar: sin datos el selector de empresas queda vacio).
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
  [switch]$SoloPreflight,
  [switch]$ConDatos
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

  if ($ConDatos) {
    Paso "5. Datos sinteticos de aceptacion (ANTES de sellar)"
    # a) Empresas QA/QB, usuarios por rol, clientes, bancos, unidades, pilotos y una semana de viajes. Solo DML; las contrasenas se guardan en la carpeta de secretos (no se muestran).
    & node scripts/hostinger/sembrar-homologacion.mjs --sin-latido
    Exigir "sembrar-homologacion.mjs"
    # b) Datos de Reportes Semanales (empresas LAB1/LAB2, usuarios lab.*): usa el sembrador oficial del perfil de homologacion (crea sus tablas sinteticas: por eso va antes de sellar).
    $env:REP_ARNES_DESTRUCTIVO = 'SI'; $env:REP_DB_HOST = '127.0.0.1'; $env:REP_DB_PORT = [string]$Puerto; $env:REP_DB_USER = 'root'; $env:REP_DB_PASSWORD = $env:HOM_ADMIN_PASSWORD
    $salidaRep = Join-Path $Secretos 'rep-lab'
    & node scripts/ci/rep-sem/laboratorio-f2.mjs --accion=crear --perfil=homologacion ("--salida=" + $salidaRep)
    Exigir "laboratorio-f2.mjs (Reportes Semanales)"

    Paso "6. Artefacto, sellado, endurecimiento y aislamiento"
    $zip = Join-Path $Carpeta 'dist-hostinger\homologacion-servidor.zip'
    & node scripts/hostinger/pack-homologacion.mjs $zip
    Exigir "pack-homologacion.mjs"
    $artefacto = (Get-Content -LiteralPath ($zip + '.id') -Raw).Trim()
    foreach ($cmd in @('sellar', 'endurecer', 'probar-aislamiento', 'usuarios')) {
      if ($cmd -eq 'sellar') { & node scripts/hostinger/homologacion-servidor.mjs sellar --artefacto $artefacto } else { & node scripts/hostinger/homologacion-servidor.mjs $cmd }
      Exigir ("homologacion-servidor.mjs " + $cmd)
    }
    Paso "7. Complemento financiero sintetico (GTQ, roles contables y reglas SINTETICAS de Tesoreria) sobre la base ya sellada"
    # Necesario para los recorridos financieros. Solo DML, idempotente, no aprueba reglas reales. Salida 0 = confirmada y verificada; 4 = confirmada con verificacion posterior pendiente (se ejecuta sin latido): ambas son validas aqui.
    & node scripts/hostinger/sembrar-complemento-financiero.mjs --sin-latido
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 4) { throw ("sembrar-complemento-financiero.mjs fallo (codigo " + $LASTEXITCODE + "). Se detiene; nada se borra.") }
    $global:LASTEXITCODE = 0
    Write-Host ""
    Write-Host ("ARTEFACTO=" + $artefacto)
    Write-Host ("Credenciales: " + (Join-Path $Secretos 'hom-usuarios-sinteticos.txt') + " y hom-usuarios.txt (carpeta de secretos; no se muestran).")
    Write-Host ("Configuracion de Reportes Semanales (variables REP_SEM_LAB_*): " + (Join-Path $salidaRep 'laboratorio-f2.json'))
  }
} finally { Pop-Location }

Write-Host ""
if ($ConDatos) { Write-Host "INSTALACION COMPLETA CON DATOS: base sembrada, sellada y endurecida. Siguiente: construir y arrancar la aplicacion con ese artefacto y seguir la guia de aceptacion." }
else { Write-Host "INSTALACION COMPLETA (SIN DATOS). Siguientes pasos: sembrar, sellar, endurecer y probar-aislamiento (o repita con -ConDatos en una instalacion nueva)." }
exit 0
