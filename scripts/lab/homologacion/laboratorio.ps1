# MIL-ACEL-HOMOLOGACION-02 - Envoltorio PowerShell 5.1 del laboratorio de demostración (solo base SINTÉTICA, solo 127.0.0.1:3407).
# Uso:  .\scripts\lab\homologacion\laboratorio.ps1 preflight | preparar | sembrar | usuarios | iniciar | detener | estado
# No admite opciones: no existe forma de recrear, redirigir ni borrar bases desde aquí.
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('preflight', 'preparar', 'sembrar', 'usuarios', 'iniciar', 'detener', 'estado')][string]$Comando
)
$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location $raiz
if (-not (Test-Path 'package.json') -or -not (Test-Path 'scripts\lab\homologacion\lab.mjs')) { throw 'Ejecute este script desde la copia del candidato (carpeta con package.json).' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 22 o superior no está en el PATH.' }
# Variables heredadas que podrían redirigir el laboratorio: se eliminan de ESTA sesión antes de ejecutar (el núcleo además las rechaza).
foreach ($v in 'NODE_OPTIONS', 'LAB_DB_PORT', 'LAB_DB_NAME', 'LAB_DB_USUARIO', 'LAB_DB_ROOT_USUARIO', 'LAB_DB_ROOT_PASSWORD', 'LAB_PRUEBA_LOCAL', 'LAB_CARPETA', 'LAB_WEB_PORT', 'LAB_PASSWORD_DEMO', 'CONS_DB_NOMBRE', 'CONS_DB_USUARIO', 'CONS_DB_SOCKET') {
  if (Test-Path "Env:$v") { Remove-Item "Env:$v" }
}
# Si mariadb.exe / mariadb-dump.exe no están en el PATH, indique su carpeta, por ejemplo:
#   $env:LAB_MARIADB_BIN = 'D:\Desarrollo\Novalvion\Milenium-Laboratorio\mariadb\bin'
& node 'scripts/lab/homologacion/lab.mjs' $Comando
exit $LASTEXITCODE
