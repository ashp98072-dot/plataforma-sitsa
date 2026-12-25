# MIL-ACEL-HOMOLOGACION-01 - Envoltorio PowerShell 5.1 del laboratorio de demostración (solo base SINTÉTICA, solo 127.0.0.1).
# Uso:  .\scripts\lab\homologacion\laboratorio.ps1 preflight | sembrar | usuarios | iniciar | detener | estado   [-Reiniciar]
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('preflight', 'sembrar', 'usuarios', 'iniciar', 'detener', 'estado')][string]$Comando,
  [switch]$Reiniciar
)
$ErrorActionPreference = 'Stop'
$raiz = Resolve-Path (Join-Path $PSScriptRoot '..\..\..')
Set-Location $raiz
if (-not (Test-Path 'package.json') -or -not (Test-Path 'scripts\lab\homologacion\lab.mjs')) { throw 'Ejecute este script desde la copia del candidato (carpeta con package.json).' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 22 o superior no está en el PATH.' }
# Si mariadb.exe / mariadb-dump.exe no están en el PATH, indique su carpeta, por ejemplo:
#   $env:LAB_MARIADB_BIN = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio\mariadb\bin'
$argumentos = @('scripts/lab/homologacion/lab.mjs', $Comando)
if ($Reiniciar) { $argumentos += '--reiniciar' }
& node @argumentos
exit $LASTEXITCODE
