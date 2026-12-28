# Funciones compartidas (Windows PowerShell 5.1). Se cargan con: . (Join-Path $PSScriptRoot 'lib-laboratorio.ps1')
# Solo ASCII. Sin sintaxis de PowerShell 7.

function Normalizar-Ruta([string]$ruta) {
  # Ruta absoluta, separadores '\', sin '\' final, minusculas. La comparacion posterior es de IGUALDAD EXACTA (nunca Contains/StartsWith).
  $r = $ruta.Trim().Trim('"').Replace('/', '\')
  $r = [System.IO.Path]::GetFullPath($r).TrimEnd('\')
  return $r.ToLowerInvariant()
}

function Valor-Argumento([string]$lineaComando, [string]$nombre) {
  # Extrae el valor de --nombre=valor o --nombre="valor con espacios" de una linea de comando. $null si no esta.
  $patron = '(?:^|\s)--' + [regex]::Escape($nombre) + '=(?:"([^"]*)"|(\S+))'
  $m = [regex]::Match($lineaComando, $patron)
  if (-not $m.Success) { return $null }
  if ($m.Groups[1].Success) { return $m.Groups[1].Value }
  return $m.Groups[2].Value
}

function Ejecutable-De([string]$lineaComando) {
  $m = [regex]::Match($lineaComando, '^\s*(?:"([^"]+)"|(\S+))')
  if (-not $m.Success) { return $null }
  if ($m.Groups[1].Success) { return $m.Groups[1].Value }
  return $m.Groups[2].Value
}

function Buscar-Instancia([string]$binDir, [string]$datadir, [int]$puerto) {
  # Devuelve el proceso mariadbd cuyo EJECUTABLE, --datadir y --port coinciden EXACTAMENTE con lo indicado (y escucha en loopback); si no, $null.
  $exeEsperado = Normalizar-Ruta (Join-Path $binDir 'mariadbd.exe')
  $dirEsperado = Normalizar-Ruta $datadir
  $todos = @(Get-CimInstance Win32_Process -Filter "Name='mariadbd.exe'" -ErrorAction SilentlyContinue)
  foreach ($p in $todos) {
    $cl = [string]$p.CommandLine
    if ([string]::IsNullOrEmpty($cl)) { continue }
    $exe = Ejecutable-De $cl
    $dir = Valor-Argumento $cl 'datadir'
    $port = Valor-Argumento $cl 'port'
    $bind = Valor-Argumento $cl 'bind-address'
    if (-not $exe -or -not $dir -or -not $port) { continue }
    if ((Normalizar-Ruta $exe) -ne $exeEsperado) { continue }
    if ((Normalizar-Ruta $dir) -ne $dirEsperado) { continue }
    if ($port -ne [string]$puerto) { continue }
    if ($bind -ne '127.0.0.1') { continue }
    return $p
  }
  return $null
}

function Puerto-Pertenece-A([int]$puerto, [int]$procesoId) {
  # Verifica que el socket en escucha del puerto (loopback) pertenece a ESE proceso.
  $con = @(Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue)
  foreach ($x in $con) { if ([int]$x.OwningProcess -eq $procesoId -and ($x.LocalAddress -eq '127.0.0.1')) { return $true } }
  return $false
}
