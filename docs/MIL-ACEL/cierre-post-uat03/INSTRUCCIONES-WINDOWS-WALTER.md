# Instalación del candidato en Windows (entorno de Walter)

Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en CI (Windows Server + PowerShell 5.1 + MariaDB 11.8.9 real, instancia desechable). NO es producción ni aprobación funcional.

## Requisitos
- Windows con PowerShell 5.1 (el que trae Windows), Git, Node 22 y npm.
- MariaDB **11.8.9** en formato ZIP (sin instalador): `https://archive.mariadb.org/mariadb-11.8.9/winx64-packages/mariadb-11.8.9-winx64.zip`. Descomprimir en una carpeta propia, p. ej. `C:\sitsa\mariadb`. NO usar el MariaDB de otros sistemas: el instalador crea una instancia NUEVA (carpeta de datos y puerto propios) y se niega a tocar cualquier otra.
- Un puerto libre (ejemplo `3417`) y una carpeta de datos vacía o inexistente.

## Pasos (PowerShell, NO como administrador)
```powershell
cd C:\ruta\al\repo            # su clon existente; el remoto es "origin"
git fetch origin claude/mil-acel-cierre-post-uat03
$sha = '<SHA publicado en el informe final>'

# 1) Solo verificación previa (no crea nada)
powershell -ExecutionPolicy Bypass -File scripts\hostinger\windows\instalar-candidato.ps1 `
  -Sha $sha -Carpeta C:\sitsa\candidato -Datadir C:\sitsa\datos -Puerto 3417 `
  -MariaDbBin C:\sitsa\mariadb\mariadb-11.8.9-winx64\bin -Secretos C:\sitsa\secretos -Remoto origin -SoloPreflight

# 2) Instalación completa (preflight, worktree del SHA, npm ci, instancia nueva, instalador oficial)
powershell -ExecutionPolicy Bypass -File scripts\hostinger\windows\instalar-candidato.ps1 `
  -Sha $sha -Carpeta C:\sitsa\candidato -Datadir C:\sitsa\datos -Puerto 3417 `
  -MariaDbBin C:\sitsa\mariadb\mariadb-11.8.9-winx64\bin -Secretos C:\sitsa\secretos -Remoto origin
```
Después, dentro de `C:\sitsa\candidato`, con las variables `HOM_DB_HOST=127.0.0.1`, `HOM_DB_PORT=3417`, `HOM_ADMIN_USER=root`, `HOM_ADMIN_PASSWORD=` (vacía), `HOM_DATADIR=C:/sitsa/datos`, `HOM_SECRETOS=C:\sitsa\secretos`, `HOM_MARIADB_BIN=C:\sitsa\mariadb\mariadb-11.8.9-winx64\bin`:
`node scripts/hostinger/homologacion-servidor.mjs <subcomando>` en este orden: `sellar --artefacto hom-<64 hex del paquete>`, `endurecer`, `usuarios`, `probar-aislamiento`, `probar-restauracion`, `verificar-restauracion`. Las credenciales quedan en `C:\sitsa\secretos\hom-secretos.env` (no compartir ni pegar en chats).

## Arranque, acceso, detención
- Cargar `hom-secretos.env` en el entorno, `npm run build`, `npx next start -H 127.0.0.1 -p 3200` y abrir `http://127.0.0.1:3200/login`.
- Detener la base: `scripts\hostinger\windows\laboratorio.ps1 -Accion detener` (verifica por marca, puerto y PID que es SU instancia antes de detenerla). Estado: `-Accion estado`.

## Qué se probó en CI (y qué no)
Probado en CI con MariaDB 11.8.9 real y base desechable: preflight, worktree, npm ci, instalación, sellado, endurecimiento, usuarios, aislamiento, respaldo y restauración verificada, rechazo de reinstalar sobre base poblada, build, `/login` 200, captura de navegador, detención segura. NO probado: su disco/antivirus/permisos reales, volumen de producción, datos reales. Si algo falla, copiar el mensaje (sin secretos) y enviarlo.
