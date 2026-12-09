# API-16 — Conservación de evidencias API-15, detención segura e instalación de API-16 (laboratorio Windows)

Procedimiento **para que lo ejecute el propietario**; no se ha ejecutado en Windows. Datos ficticios, sin producción ni Milenium. Los scripts (`iniciar-laboratorio.ps1`, `detener-laboratorio.ps1`, `agregar-personal-lab.ps1`) se entregan fijados al SHA definitivo de API-16.

## Qué destruye cada paso (léase antes de empezar)
- `detener-laboratorio.ps1` apaga el laboratorio y **borra el directorio de ejecución** `D:\Desarrollo\Novalvion\PriceSmart-Laboratorio\tmp\novalvion-ps-api06a-*`: base MariaDB efímera (`data\`), subidas (`sandbox\uploads\`), `evidence\`, registro del servidor y `state.json`. **Es irreversible.**
- No borra el clon (`repo\`), `herramientas\`, `npm-cache`, ni el motor (`repo\.lab-runtime`).
- El laboratorio API-16 **arranca con una base nueva**: los datos de API-15 (orden PMjid3eo5w, plan PLAN-20261210-001, LAB-A-C25, km 150000→150025, tarifa Q1250) **no se trasladan**. Por eso la conservación se hace **antes** de detener.

## 1. Conservar las evidencias de API-15 (laboratorio todavía encendido)
Cree una carpeta de evidencias fuera de `tmp\`, p. ej. `D:\Desarrollo\Novalvion\PriceSmart-Evidencias-API15\<AAAA-MM-DD>`. Todo en PowerShell 5.1; no pegue contraseñas en capturas.

1. **Capturas y texto** de lo ya acreditado (pantallas de Programación, bandeja de Operaciones, portal del piloto, respuesta de la API con `proposedStatus`, `tms.deliveryEvidence`, etc.). Es la evidencia principal.
2. **Respuestas de la API**: con Postman, exporte (o copie) el JSON de `GET /orders/PMjid3eo5w` y de los reportes del viaje.
3. **Copia de archivos del laboratorio** (solo lectura; no mueva nada):
   ```powershell
   $Base = 'D:\Desarrollo\Novalvion\PriceSmart-Laboratorio'
   $Dest = 'D:\Desarrollo\Novalvion\PriceSmart-Evidencias-API15\<AAAA-MM-DD>'
   New-Item -ItemType Directory -Force -Path $Dest | Out-Null
   $Run = Get-ChildItem "$Base\tmp" -Directory -Filter 'novalvion-ps-api06a-*' | Select-Object -First 1
   Copy-Item "$($Run.FullName)\evidence"        "$Dest\evidence"  -Recurse
   Copy-Item "$($Run.FullName)\sandbox\uploads" "$Dest\uploads"   -Recurse   # fotos del piloto
   Copy-Item "$($Run.FullName)\server.log"      "$Dest\server.log"
   Copy-Item "$Base\DIAGNOSTICO-LABORATORIO.txt" $Dest -ErrorAction SilentlyContinue
   ```
   **No copie `state.json`** ni `ACCESO-LABORATORIO.txt` tal cual: contienen la contraseña/clave del laboratorio. Si quiere conservar el acceso, copie solo las líneas de URL y usuario.
4. **Volcado lógico opcional de la base ficticia** (el motor incluye `mariadb-dump.exe`; los datos son sintéticos, aun así guárdelo en la carpeta de evidencias). La ruta del cliente es `D:\Desarrollo\Novalvion\PriceSmart-Laboratorio\repo\.lab-runtime\mariadb-11.8.9-winx64\bin\`. Puerto, usuario y base están en `state.json`; úselos **sin imprimir la contraseña** (por ejemplo `--defaults-extra-file` con un archivo temporal que borrará al terminar). Este paso no está verificado en Windows: si algo no coincide, omítalo; las capturas y los archivos del paso 3 bastan como evidencia de API-15.
5. **Hashes** de lo conservado: `Get-ChildItem $Dest -Recurse -File | Get-FileHash -Algorithm SHA256 | Export-Csv "$Dest\SHA256.csv" -NoTypeInformation`.
6. Compruebe que `$Dest` contiene lo esperado **antes** de continuar.

## 2. Detención segura
1. Cierre sesiones del navegador del laboratorio y Postman.
2. `powershell -ExecutionPolicy Bypass -File D:\Desarrollo\Novalvion\PriceSmart-Laboratorio\herramientas\detener-laboratorio.ps1` (el script **de API-15** o el de API-16: ambos hacen lo mismo; solo cambia el SHA mostrado).
3. Solo se considera apagado si el script lo confirma (sin puntero, directorio, procesos ni puertos). Si informa un resto o falla, **no** elimine nada a mano: revise `DIAGNOSTICO-LABORATORIO.txt` y repórtelo.

## 3. Instalar API-16
1. Sustituya en `D:\Desarrollo\Novalvion\PriceSmart-Laboratorio\herramientas\` los tres scripts por los de API-16 (conserve `credenciales-lab.mjs`). Conserve una copia de los scripts anteriores en la carpeta de evidencias.
2. Ejecute `iniciar-laboratorio.ps1`. Hace `git fetch`, `checkout --detach` del SHA fijado (falla si el clon no queda en ese SHA), reutiliza `node_modules` solo si `package.json`/`package-lock.json` no cambiaron, y publica `ACCESO-LABORATORIO.txt` nuevo.
3. Para crear piloto/auxiliar sintéticos adicionales use `agregar-personal-lab.ps1` (API-16 usa el `tmp` del laboratorio y restaura las variables TEMP/TMP/TMPDIR al terminar).
4. Para volver a recorrer el escenario de API-15 hay que **recrear** orden, plan y unidad en la base nueva; los identificadores serán distintos.

## 4. Verificación posterior (manual, pendiente del propietario)
- Los scripts de Windows **no han sido ejecutados** por Claude; la verificación estática solo cubre el SHA fijado y la corrección TEMP/TMP/TMPDIR.
- Repetir H22 manualmente: abrir un viaje con vehículo solicitado y observar que durante la carga de catálogos ya no aparece «(no activo en el catálogo)» ni «Auxiliares: —».
- D13 y las decisiones de PriceSmart siguen pendientes; este procedimiento no acredita aceptación oficial.
