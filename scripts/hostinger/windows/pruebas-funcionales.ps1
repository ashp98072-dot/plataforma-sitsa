<#
 Pruebas FUNCIONALES (Windows PowerShell 5.1) de preflight-candidato.ps1 y laboratorio.ps1 usando EXCLUSIVAMENTE instancias desechables:
 ejecutables de prueba compilados en una carpeta temporal propia (mariadbd, mariadb-install-db y mariadb-admin simulados), puertos efimeros y datadirs nuevos.
 No usa ni toca ninguna base real. Limpia solo lo que esta misma corrida creo.
#>
param([string]$Raiz = '')
$ErrorActionPreference = 'Stop'
$scripts = $PSScriptRoot
if ([string]::IsNullOrEmpty($Raiz)) { $Raiz = Join-Path ([System.IO.Path]::GetTempPath()) ('hom-prueba-' + [guid]::NewGuid().ToString('N').Substring(0, 8)) }
$fallos = New-Object System.Collections.ArrayList
$procesosPrueba = New-Object System.Collections.ArrayList
function Verificar([bool]$cond, [string]$nombre) { if ($cond) { Write-Host ("  [OK]    " + $nombre) } else { Write-Host ("  [FALLA] " + $nombre); [void]$fallos.Add($nombre) } }
function Puerto-Libre() { $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Parse('127.0.0.1'), 0); $l.Start(); $p = $l.LocalEndpoint.Port; $l.Stop(); return $p }
function Ejecutar([string]$script, [string[]]$argumentos) {
  # Salida a ARCHIVOS (no a tuberias): un proceso hijo de larga vida (la instancia desechable) heredaria la tuberia y bloquearia la lectura.
  $out = Join-Path $Raiz ('salida-' + [guid]::NewGuid().ToString('N').Substring(0, 6) + '.txt'); $err = $out + '.err'
  $lista = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $scripts $script) + '"'))
  foreach ($a in $argumentos) { $lista += ('"' + $a + '"') }
  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList $lista -PassThru -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err
  $null = $p.Handle
  if (-not $p.WaitForExit(120000)) { try { $p.Kill() } catch { }; return @{ Codigo = 99; Salida = 'TIEMPO AGOTADO' } }
  $txt = ''
  if (Test-Path -LiteralPath $out) { $txt += (Get-Content -LiteralPath $out -Raw) }
  if (Test-Path -LiteralPath $err) { $txt += (Get-Content -LiteralPath $err -Raw) }
  return @{ Codigo = $p.ExitCode; Salida = [string]$txt }
}
function Nuevo-Stub([string]$ruta, [string]$codigo) { Add-Type -TypeDefinition $codigo -OutputAssembly $ruta -OutputType ConsoleApplication }

Write-Host ("PowerShell " + $PSVersionTable.PSVersion + " | Raiz desechable: " + $Raiz)
$bin = Join-Path $Raiz 'bin'
New-Item -ItemType Directory -Force -Path $bin | Out-Null

$srcD = @'
using System; using System.IO; using System.Net; using System.Net.Sockets;
public static class StubMariadbd {
  static string Arg(string[] a, string n) { foreach (string s in a) { if (s.StartsWith("--" + n + "=")) return s.Substring(n.Length + 3).Trim('"'); } return null; }
  public static int Main(string[] a) {
    foreach (string s in a) { if (s == "--version") { Console.WriteLine("mariadbd  Ver 11.8.9-MariaDB for Win64"); return 0; } }
    int port = int.Parse(Arg(a, "port"));
    TcpListener l = new TcpListener(IPAddress.Parse("127.0.0.1"), port); l.Start();
    while (true) { TcpClient c = l.AcceptTcpClient(); StreamReader r = new StreamReader(c.GetStream()); string line = r.ReadLine(); c.Close(); if (line == "shutdown") { break; } }
    l.Stop(); return 0;
  }
}
'@
$srcA = @'
using System; using System.IO; using System.Net.Sockets;
public static class StubAdmin {
  static string Arg(string[] a, string n) { foreach (string s in a) { if (s.StartsWith("--" + n + "=")) return s.Substring(n.Length + 3).Trim('"'); } return null; }
  public static int Main(string[] a) {
    int port = int.Parse(Arg(a, "port"));
    TcpClient c = new TcpClient("127.0.0.1", port); StreamWriter w = new StreamWriter(c.GetStream()); w.WriteLine("shutdown"); w.Flush(); c.Close(); return 0;
  }
}
'@
$srcI = @'
using System; using System.IO;
public static class StubInstall {
  public static int Main(string[] a) {
    foreach (string s in a) { if (s.StartsWith("--datadir=")) { string d = s.Substring(10).Trim('"'); Directory.CreateDirectory(d); File.WriteAllText(Path.Combine(d, "ibdata1"), "x"); return 0; } }
    return 2;
  }
}
'@
Nuevo-Stub (Join-Path $bin 'mariadbd.exe') $srcD
Nuevo-Stub (Join-Path $bin 'mariadb-admin.exe') $srcA
Nuevo-Stub (Join-Path $bin 'mariadb-install-db.exe') $srcI
Verificar ((Test-Path (Join-Path $bin 'mariadbd.exe')) -and (Test-Path (Join-Path $bin 'mariadb-admin.exe'))) 'ejecutables de prueba compilados'

$cand = Join-Path $Raiz 'candidato'
New-Item -ItemType Directory -Force -Path (Join-Path $cand 'scripts\hostinger') | Out-Null
Set-Content -LiteralPath (Join-Path $cand 'package.json') -Value '{}' -Encoding ASCII
Set-Content -LiteralPath (Join-Path $cand 'scripts\hostinger\homologacion-servidor.mjs') -Value '//' -Encoding ASCII
$datos = Join-Path $Raiz 'datos'            # datadir real de la prueba
$datos2 = Join-Path $Raiz 'datos2'          # datadir con el MISMO PREFIJO (senuelo)
$p1 = Puerto-Libre; $p2 = Puerto-Libre

try {
  Write-Host "== Preflight =="
  $r = Ejecutar 'preflight-candidato.ps1' @('-Carpeta', (Join-Path $Raiz 'nuevo-candidato'), '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin, '-Modo', 'Previo')
  Verificar ($r.Codigo -eq 0) 'Previo: carpeta inexistente, datadir nuevo y puerto libre -> apto'
  $r = Ejecutar 'preflight-candidato.ps1' @('-Carpeta', $cand, '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin, '-Modo', 'Previo')
  Verificar ($r.Codigo -eq 1) 'Previo: carpeta existente -> NO apto'
  $r = Ejecutar 'preflight-candidato.ps1' @('-Carpeta', $cand, '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin, '-Modo', 'Instalacion')
  Verificar ($r.Codigo -eq 0) 'Instalacion: carpeta con proyecto -> apto (sin contradiccion con Previo)'
  $r = Ejecutar 'preflight-candidato.ps1' @('-Carpeta', (Join-Path $Raiz 'no-existe'), '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin, '-Modo', 'Instalacion')
  Verificar ($r.Codigo -eq 1) 'Instalacion: carpeta inexistente -> NO apto'
  $ajeno = Join-Path $Raiz 'datos-ajenos'; New-Item -ItemType Directory -Force -Path $ajeno | Out-Null; Set-Content -LiteralPath (Join-Path $ajeno 'ibdata1') -Value 'x' -Encoding ASCII
  $r = Ejecutar 'preflight-candidato.ps1' @('-Carpeta', $cand, '-Datadir', $ajeno, '-Puerto', "$p1", '-MariaDbBin', $bin, '-Modo', 'Instalacion')
  Verificar ($r.Codigo -eq 1) 'datadir existente con contenido ajeno -> NO apto'
  $r = Ejecutar 'preflight-candidato.ps1' @('-Carpeta', $cand, '-Datadir', (Join-Path $cand 'datos-dentro'), '-Puerto', "$p1", '-MariaDbBin', $bin, '-Modo', 'Instalacion')
  Verificar ($r.Codigo -eq 1) 'datadir dentro de la carpeta del candidato -> NO apto'
  $ocupador = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Parse('127.0.0.1'), $p2); $ocupador.Start()
  $r = Ejecutar 'preflight-candidato.ps1' @('-Carpeta', $cand, '-Datadir', $datos, '-Puerto', "$p2", '-MariaDbBin', $bin, '-Modo', 'Instalacion')
  Verificar ($r.Codigo -eq 1) 'puerto ocupado por otro proceso -> NO apto'
  $ocupador.Stop()
  $r = Ejecutar 'preflight-candidato.ps1' @('-Carpeta', $cand, '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', (Join-Path $Raiz 'sin-bin'), '-Modo', 'Instalacion')
  Verificar ($r.Codigo -eq 1) 'binarios inexistentes -> NO apto'

  Write-Host "== Laboratorio: iniciar / estado =="
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'iniciar', '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin, '-Carpeta', $cand)
  Verificar ($r.Codigo -eq 0 -and $r.Salida -match 'INICIADA') 'iniciar crea el datadir nuevo y arranca en loopback'
  Verificar (Test-Path -LiteralPath (Join-Path $datos 'hom-laboratorio-nuevo.marca')) 'se escribio la marca propia'
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'estado', '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin)
  Verificar ($r.Salida -match 'EN EJECUCION') 'estado: en ejecucion'
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'iniciar', '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin, '-Carpeta', $cand)
  Verificar ($r.Codigo -eq 0 -and $r.Salida -match 'Ya esta en ejecucion') 'iniciar repetido es idempotente'

  Write-Host "== Laboratorio: identidad exacta ante senuelos =="
  # Senuelo: otra instancia (mismo ejecutable) con datadir de MISMO PREFIJO y otro puerto, SIN marca de la herramienta.
  New-Item -ItemType Directory -Force -Path $datos2 | Out-Null
  $dec = Start-Process -FilePath (Join-Path $bin 'mariadbd.exe') -ArgumentList @('--no-defaults', ('--datadir="' + $datos2 + '"'), ('--port=' + $p2), '--bind-address=127.0.0.1') -PassThru -WindowStyle Hidden
  [void]$procesosPrueba.Add($dec); Start-Sleep -Seconds 2
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'estado', '-Datadir', (Join-Path $Raiz 'dato'), '-Puerto', "$p1", '-MariaDbBin', $bin)
  Verificar ($r.Salida -match 'DETENIDA') 'prefijo del datadir NO coincide (comparacion exacta)'
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'estado', '-Datadir', $datos, '-Puerto', "$($p1 + 1)", '-MariaDbBin', $bin)
  Verificar ($r.Salida -match 'DETENIDA') 'puerto distinto NO coincide'
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'detener', '-Datadir', (Join-Path $Raiz 'dato'), '-Puerto', "$p1", '-MariaDbBin', $bin)
  Verificar ($r.Salida -match 'nada que detener' -and -not $dec.HasExited) 'detener con datadir parcial: no detiene nada'
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'detener', '-Datadir', $datos2, '-Puerto', "$p2", '-MariaDbBin', $bin)
  Verificar ($r.Codigo -ne 0 -and -not $dec.HasExited) 'detener una instancia SIN marca propia se rechaza y sigue viva'
  $otroBin = Join-Path $Raiz 'bin-otro'; New-Item -ItemType Directory -Force -Path $otroBin | Out-Null; Copy-Item (Join-Path $bin '*.exe') $otroBin
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'estado', '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $otroBin)
  Verificar ($r.Salida -match 'DETENIDA') 'otro directorio de binarios (otro ejecutable) NO coincide'

  Write-Host "== Laboratorio: detener =="
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'detener', '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin)
  Verificar ($r.Codigo -eq 0 -and $r.Salida -match 'DETENIDA de forma ordenada') 'detener apaga SOLO la instancia propia'
  Verificar (-not $dec.HasExited) 'el senuelo sigue vivo'
  $r = Ejecutar 'laboratorio.ps1' @('-Accion', 'estado', '-Datadir', $datos, '-Puerto', "$p1", '-MariaDbBin', $bin)
  Verificar ($r.Salida -match 'DETENIDA') 'estado: detenida'
  Verificar ((Test-Path -LiteralPath $datos) -and (Test-Path -LiteralPath (Join-Path $datos 'ibdata1'))) 'el datadir NO se borra al detener'
}
finally {
  foreach ($p in $procesosPrueba) { try { if (-not $p.HasExited) { $p.Kill() } } catch { } }   # solo procesos de prueba iniciados por esta corrida
}
Write-Host ""
if ($fallos.Count -gt 0) { Write-Host ("PRUEBAS FUNCIONALES: " + $fallos.Count + " falla(s)"); foreach ($f in $fallos) { Write-Host ("  - " + $f) }; exit 1 }
Write-Host "PRUEBAS FUNCIONALES: todas correctas"; exit 0
