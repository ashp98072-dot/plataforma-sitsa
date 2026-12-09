# H29 — Recuperar SOLO Next.js del laboratorio Windows (saturación de conexiones MariaDB)

Estado: **procedimiento preparado; NO ejecutado por Claude.** Lo ejecuta Walter bajo supervisión de ChatGPT, comando por comando. PowerShell 5.1. Datos ficticios; sin producción, sin Milenium, sin Hostinger.

## Qué se conserva y qué se toca
| Elemento | Se conserva | Cómo |
|---|---|---|
| MariaDB del laboratorio (PID 23084, puerto 60854) | **Sí, no se toca** | `restart-app` no la detiene; `detener-laboratorio.ps1` NO se usa |
| Datos, `data\`, evidencias, `sandbox\uploads\` | **Sí** | no se borra nada; además se copian antes (paso 2) |
| Credenciales y claves del run | **Sí** | viven en `state.json` del run y se reutilizan |
| Directorio temporal / de ejecución (`tmp\novalvion-ps-api06a-*`) | **Sí** | no se elimina |
| MariaDB de Milenium | **Sí** | no se toca (otro proceso) |
| Next.js padre (28588) e hijo (29924) | **Se detienen** | solo con la herramienta oficial del laboratorio (paso 4/5), que verifica la identidad del PID antes de detenerlo |

**Prohibido durante este procedimiento:** `iniciar-laboratorio.ps1` (crea una base NUEVA) y `detener-laboratorio.ps1` (borra el directorio de ejecución, irreversible); `Stop-Process`/`taskkill` manuales sobre MariaDB; borrar carpetas; `git reset`/`clean`; cambiar `max_connections` como "solución".

## Causa raíz (resumen)
`src/lib/db.ts` guardaba el pool en una variable del módulo. `next dev` evalúa ese módulo una vez por paquete de ruta y por recarga en caliente, y cada copia crea su propio pool de 15 conexiones que nunca se cierra. 400 conexiones ≈ 27 pools. El arnés lo sabía y lo esquivaba subiendo `max_connections` a 400 (`SET GLOBAL`); con un flujo largo (muchas rutas distintas) también se agotan. Detalle y corrección: `API-16-H29-CAUSA-RAIZ.md`.

## Variables (una vez por ventana de PowerShell)
```powershell
$Lab  = 'D:\Desarrollo\Novalvion\PriceSmart-Laboratorio'
$Repo = "$Lab\repo"
$Tmp  = "$Lab\tmp"
$DbPort = 60854
$Sha = '<SHA_CORRECCION>'   # solo Opción B: el SHA completo que se informa con el CI en verde
$Ev   = "D:\Desarrollo\Novalvion\PriceSmart-Evidencias-H29\$(Get-Date -Format 'yyyy-MM-dd-HHmm')"
New-Item -ItemType Directory -Force -Path $Ev | Out-Null
```

## Paso 1 — Diagnóstico (solo lectura)
```powershell
Get-Process -Id 23084,28588,29924 | Select-Object Id,ProcessName,StartTime,@{n='MB';e={[int]($_.WS/1MB)}}
```
```powershell
Get-CimInstance Win32_Process -Filter "ProcessId=29924" | Select-Object ProcessId,ParentProcessId,CommandLine | Format-List
```
Conexiones hacia MariaDB agrupadas por proceso (esperado hoy: 29924 con ~400):
```powershell
Get-NetTCPConnection -RemotePort $DbPort -ErrorAction SilentlyContinue | Group-Object OwningProcess | Select-Object Name,Count
```
Estado de esas conexiones (Established / TimeWait):
```powershell
Get-NetTCPConnection -OwningProcess 29924 -RemotePort $DbPort -ErrorAction SilentlyContinue | Group-Object State | Select-Object Name,Count
```
Run activo y comprobación de que el puntero del laboratorio existe:
```powershell
$Run = (Get-Content "$Tmp\portal-e2e-current-run.txt" -ErrorAction Stop).Trim(); $Run
```
Errores registrados (los nombres de log pueden variar; liste primero):
```powershell
Get-ChildItem $Run -Filter *.log | Select-Object Name,Length,LastWriteTime
```
```powershell
Select-String -Path "$Run\*.log" -Pattern 'Too many connections' | Measure-Object | Select-Object Count
```
**Si `portal-e2e-current-run.txt` no existe en `$Tmp`, deténgase**: la herramienta del paso 4/5 no encontrará el run; consulte con ChatGPT antes de seguir.

## Paso 2 — Conservar evidencias (copia, nunca mover)
No se copia `data\` (la base está en uso; una copia en caliente no es consistente). `state.json` contiene las claves del run: **guárdelo solo en su equipo, no lo pegue en el chat**.
```powershell
Copy-Item "$Run\*.log"   $Ev -ErrorAction SilentlyContinue
Copy-Item "$Run\evidence" "$Ev\evidence" -Recurse -ErrorAction SilentlyContinue
Copy-Item "$Run\sandbox\uploads" "$Ev\uploads" -Recurse -ErrorAction SilentlyContinue
Copy-Item "$Run\state.json" "$Ev\state.json"
Get-ChildItem $Ev -Recurse | Measure-Object | Select-Object Count
```
Registre también las conexiones (prueba del antes):
```powershell
Get-NetTCPConnection -RemotePort $DbPort -ErrorAction SilentlyContinue | Group-Object OwningProcess | Select-Object Name,Count | Out-File "$Ev\conexiones-antes.txt"
```

## Paso 3 — Estado del clon (solo lectura)
```powershell
git -C $Repo rev-parse HEAD
git -C $Repo status --short
```
Esperado: `c55a49398f144adf9e600c4f6f49107350ee0449` y estado vacío. Si hay archivos modificados, **deténgase** (no ejecute `reset` ni `clean`).

## Paso 4 — OPCIÓN A: reinicio inmediato con el MISMO código (c55a493)
Desbloquea las pruebas, pero **el defecto sigue presente** y las conexiones volverán a multiplicarse con la navegación. Úsela solo si hace falta continuar ya, y vigile con el paso 7.
```powershell
$env:TEMP = $Tmp; $env:TMP = $Tmp
Set-Location $Repo
node scripts/ci/pricesmart-demo/demo.mjs restart-app
```
`restart-app` (1) lee el run de `state.json`; (2) detiene **solo** el PID de la app si demuestra por huella o por línea de comandos que es la app del laboratorio (si no puede demostrarlo, **no lo detiene** y lo informa); (3) arranca Next con las mismas credenciales, base y directorio; (4) actualiza `state.json` y el `postman-environment.json` con el puerto nuevo; (5) imprime `{"baseUrl":..., "appPid":...}`. **Anote el `baseUrl` nuevo (el puerto cambia).** Si la app ya usaba el trabajador de reintentos, añada `--worker-ms=<N>` con el mismo valor que usó al iniciar (confírmelo con ChatGPT; por omisión no se activa).
Si el comando falla **después** de detener la app: MariaDB y los datos siguen intactos; repita el mismo comando una vez; si vuelve a fallar, envíe la salida (sin claves) a ChatGPT y no improvise.

## Paso 5 — OPCIÓN B (RECOMENDADA): reinicio con el código corregido
Requiere el SHA de la corrección con CI en verde (se informa por mensaje; asígnelo a `$Sha` en las variables de arriba). El clon pasa a ese SHA y se reinicia la app; la base no se toca.
```powershell
git -C $Repo fetch origin
git -C $Repo diff --stat c55a49398f144adf9e600c4f6f49107350ee0449 $Sha -- package.json package-lock.json
```
La segunda salida debe estar **vacía** (sin cambios de dependencias). Si no lo está, **deténgase** (haría falta `npm ci`).
```powershell
git -C $Repo checkout --detach $Sha
git -C $Repo rev-parse HEAD
```
`rev-parse` debe imprimir exactamente el valor de `$Sha`. Luego, igual que el paso 4:
```powershell
$env:TEMP = $Tmp; $env:TMP = $Tmp
Set-Location $Repo
node scripts/ci/pricesmart-demo/demo.mjs restart-app
```
Las pruebas manuales continúan con los datos que ya existen en la base (los cambios son solo de código; no hay migraciones ni SQL).

## Paso 6 — Verificación posterior (solo lectura)
```powershell
Get-Process -Id 28588,29924 -ErrorAction SilentlyContinue
```
Debe **no devolver nada** (procesos viejos ausentes). Si alguno sigue vivo, no lo mate a mano: informe a ChatGPT.
```powershell
Get-Process -Id 23084 | Select-Object Id,ProcessName,StartTime
Get-NetTCPConnection -LocalPort $DbPort -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess
```
MariaDB debe seguir con el PID **23084**, la misma `StartTime` anterior y escuchando.
```powershell
Get-NetTCPConnection -RemotePort $DbPort -ErrorAction SilentlyContinue | Group-Object OwningProcess | Select-Object Name,Count
```
Con la app recién iniciada y pocas pestañas se esperan **pocas decenas como máximo**. Abra `baseUrl` (nuevo puerto) y verifique que carga el portal y que la orden/solicitud/viaje de las pruebas siguen visibles.

## Paso 7 — Monitoreo mientras Walter prueba (Ctrl+C para terminar)
Una línea cada 30 s con el total de conexiones y el proceso que más tiene:
```powershell
while ($true) { $g = Get-NetTCPConnection -RemotePort $DbPort -ErrorAction SilentlyContinue | Group-Object OwningProcess | Sort-Object Count -Descending; $l = "{0:HH:mm:ss} total={1} top={2}:{3}" -f (Get-Date), ($g | Measure-Object Count -Sum).Sum, $g[0].Name, $g[0].Count; $l; $l | Add-Content "$Ev\conexiones-monitoreo.txt"; Start-Sleep 30 }
```
**Criterios:** con el código corregido el proceso de la app **no debe superar 15 conexiones al pool principal** (más, de forma momentánea, las de control del plazo) por muy larga que sea la navegación, y debe bajar solo cuando quede inactivo. Con la Opción A (código viejo) las conexiones crecerán con la navegación: si pasan de 150, informe a ChatGPT y reinicie con la Opción B.

## Si algo sale mal
| Situación | Acción |
|---|---|
| `restart-app` informa que el PID no se demostró de la app | No detuvo nada. Envíe la salida a ChatGPT; no mate el proceso a mano |
| Next no arranca tras detener la vieja | La base y los datos siguen intactos; repetir `restart-app` una vez |
| El checkout (Opción B) deja el clon en otro SHA | `git -C $Repo checkout --detach c55a49398f144adf9e600c4f6f49107350ee0449` y repetir paso 4 |
| Las conexiones vuelven a crecer con el código corregido | Registre `conexiones-monitoreo.txt` y reporte: sería un hallazgo nuevo (no suba `max_connections`) |

## Qué NO prueba este documento
No se ejecutó en Windows. Los comandos `Get-NetTCPConnection` y `Get-CimInstance` son de PowerShell 5.1 estándar; el puntero `portal-e2e-current-run.txt`, el valor de `--worker-ms` previo y las variables de entorno que añadía `iniciar-laboratorio.ps1` (los scripts de `herramientas\` no están en el repositorio) deben confirmarse con ChatGPT antes del paso 4/5.
