# Procedimiento seguro para preparar un NUEVO candidato de homologación (sin tocar el laboratorio anterior)

Principios: el candidato `6b4938c7` y la base original de homologación de Walter **no se modifican, no se reinicializan, no se restauran encima**. El nuevo candidato vive en carpeta, base, puerto y credenciales **distintos**. Esto no es aprobación para producción; A+B1 sigue NO APROBADO.

## 1. Fijar el candidato (lo hace una persona, no el agente)
1. Elegir el SHA definitivo publicado en `claude/mil-acel-uat-01` (ver «CI final» en `REGISTRO-OBSERVACIONES.md`) y comprobar que los 4 workflows están verdes sobre ESE SHA (la única roja admitida, `historial-completo-compras`, es un bloqueo independiente documentado).
2. Obtener el código **solo lectura**: `git fetch` y `git worktree add ../candidato-uat03 <SHA>` (carpeta nueva). No usar `pull`, `reset`, `checkout` sobre la carpeta del laboratorio anterior.

## 2. Base de datos NUEVA y separada (instancia MariaDB nueva)
El instalador oficial del perfil (`scripts/hostinger/homologacion-servidor.mjs`) usa **nombres fijos**: bases `hom_sintetico` y `hom_control`, cuentas `hom_app` y `hom_verif`. Por eso el aislamiento de un candidato nuevo se logra con una **instancia MariaDB 11.8.9 nueva** (datadir y puerto propios), **no** con otro nombre de base dentro de la instancia existente. En esa instancia nueva las bases tienen los nombres fijos del perfil.
1. Elegir datadir y puerto que no existan. El preflight (`preflight-candidato.ps1`) lo verifica y se detiene si algo existe.
2. Crear la instancia con `laboratorio.ps1 -Accion iniciar` y, sobre ella, ejecutar el instalador oficial (`preflight`, `preparar`, `instalar`). El instalador se niega a recrear una base poblada o a modificar cuentas existentes.
3. No ejecutar `DROP`, `TRUNCATE` ni restauraciones sobre ninguna base existente. Si se quiere partir de datos del laboratorio anterior: copia de solo lectura cargada únicamente en la instancia nueva.

## 3. Aplicación
1. Copiar la plantilla de variables a un archivo NUEVO (`.env.local` de la carpeta del candidato) apuntando a la base nueva; no reutilizar ni imprimir credenciales del laboratorio anterior.
2. `npm ci` y `npm run dev` (o el empaquetado de Hostinger) en la carpeta del candidato, en un puerto web distinto del laboratorio anterior y apuntando al puerto de la instancia MariaDB nueva.
3. La aplicación no migra ni crea tablas al arrancar.

## 4. Verificación mínima antes de entregarlo
- Ejecutar la guía `GUIA-REVALIDACION-REDUCIDA.md` (cambios de UAT-03) y las primeras pruebas del paquete de aceptación (R01 y R13 como mínimo).
- Comparar sellos: el laboratorio anterior debe seguir idéntico (misma huella/manifiesto; ver `docs/MIL-ACEL/aceptacion-homologacion/RESTAURACION-Y-VERIFICACION.md`).

## 5. Reversa
Detener `npm run dev` de la carpeta del candidato y, si se desea, que la persona administradora elimine **solo** el datadir de la instancia nueva. El laboratorio anterior nunca se detiene ni se altera.

## Lo que este procedimiento NO hace
No despliega a producción, no hace merge a `main`, no ejecuta migraciones reales, no usa FEL real, no toca PriceSmart, RRHH ni SKAS.

## Anexo — Windows (PowerShell 5.1), paso a paso — CORREGIDO post-UAT-03

> Corrección: la versión anterior de este anexo apuntaba a `scripts/ci/integracion/instalador-consolidado.mjs`, que es un **arnés de CI**. El instalador oficial del perfil de homologación es `scripts/hostinger/homologacion-servidor.mjs` (usa internamente el instalador consolidado, pero primero valida identidad del servidor: MariaDB 11.8.9, solo loopback, puerto y datadir; nunca recrea una base poblada ni modifica cuentas existentes).
> El perfil oficial usa nombres FIJOS (`hom_sintetico`, `hom_control`, `hom_app`, `hom_verif`). Por eso **un candidato nuevo se aísla con una instancia MariaDB NUEVA** (datadir y puerto propios), no con otro nombre de base en la instancia de Walter.

> Atajo: `scripts\hostinger\windows\instalar-candidato.ps1` ejecuta los pasos 0 a 3 en orden (ver `cierre-post-uat03/GUIA-ACEPTACION-WALTER.md`).

Elegir rutas/puerto que no existan: `D:\hom\candidato-uat03` (código), `D:\hom\datos-uat03` (datadir), puerto `3417`, binarios `C:\Program Files\MariaDB 11.8\bin`. Si el preflight dice que algo existe, **detenerse** y elegir otros valores.

```powershell
# 0. Preflight PREVIO, solo lectura (la carpeta del candidato aun NO existe; versiones, puerto libre, rutas nuevas). Exit 1 = no continuar.
#    Se ejecuta desde una copia del repositorio que ya tenga estos scripts (p. ej. el clon principal).
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hostinger\windows\preflight-candidato.ps1 `
  -Carpeta D:\hom\candidato-uat03 -Datadir D:\hom\datos-uat03 -Puerto 3417 -MariaDbBin "C:\Program Files\MariaDB 11.8\bin" -Modo Previo

# 1. Código del SHA definitivo en una carpeta NUEVA (no toca el laboratorio anterior)
git fetch origin claude/mil-acel-cierre-post-uat03
git worktree add D:\hom\candidato-uat03 <SHA_DEFINITIVO>
cd D:\hom\candidato-uat03
npm ci

# 2. Instancia MariaDB NUEVA (repite el preflight en modo Instalacion, ya con la carpeta creada; crea el datadir nuevo y arranca solo en 127.0.0.1:3417)
.\scripts\hostinger\windows\laboratorio.ps1 -Accion iniciar -Datadir D:\hom\datos-uat03 -Puerto 3417 `
  -MariaDbBin "C:\Program Files\MariaDB 11.8\bin" -Carpeta D:\hom\candidato-uat03

# 3. Instalador OFICIAL del perfil (variables solo en esta sesión de PowerShell; no pegar contraseñas en chats)
$env:HOM_DB_HOST = "127.0.0.1"; $env:HOM_DB_PORT = "3417"
$env:HOM_DATADIR = "D:/hom/datos-uat03"; $env:HOM_SECRETOS = "D:\hom\secretos-uat03"   # carpeta fuera del paquete
$env:HOM_ADMIN_USER = "root"; $env:HOM_ADMIN_PASSWORD = ""
node scripts/hostinger/homologacion-servidor.mjs preflight
node scripts/hostinger/homologacion-servidor.mjs preparar
node scripts/hostinger/homologacion-servidor.mjs instalar
# sellar / endurecer / probar-aislamiento / respaldar / verificar-restauracion: ver MIL-ACEL-HOSTINGER-02-SERVIDOR-HOMOLOGACION.md

# 4. Aplicación en otro puerto, con variables NUEVAS apuntando al puerto 3417
$env:PORT = "3100"; npm run dev

# 5. Estado / parada ordenada de SU instancia (solo la que coincide en datadir Y puerto)
.\scripts\hostinger\windows\laboratorio.ps1 -Accion estado  -Datadir D:\hom\datos-uat03 -Puerto 3417 -MariaDbBin "C:\Program Files\MariaDB 11.8\bin"
.\scripts\hostinger\windows\laboratorio.ps1 -Accion detener -Datadir D:\hom\datos-uat03 -Puerto 3417 -MariaDbBin "C:\Program Files\MariaDB 11.8\bin"
```
Protecciones: los scripts no se conectan a bases existentes, no ejecutan `DROP`/`TRUNCATE`, no borran carpetas, rechazan un datadir existente que no hayan creado ellos (marca `hom-laboratorio-nuevo.marca`) y solo detienen la instancia cuyo datadir y puerto coinciden. Verificación: guía reducida + R01 y R13; el laboratorio anterior sigue intacto (misma huella/manifiesto). Reversa: detener la instancia nueva; la eliminación de `D:\hom\datos-uat03` queda a cargo de la persona administradora.

**Validación:** los scripts se prueban en CI con Windows PowerShell 5.1 (workflow `windows-powershell-51.yml`): análisis de sintaxis y pruebas **funcionales** con ejecutables de prueba desechables (preflight en ambos modos, datadir ajeno, puerto ocupado, iniciar/estado/detener, señuelos de prefijo y de otro ejecutable). **Limitación declarada:** esas pruebas usan MariaDB simulado; la primera ejecución con MariaDB 11.8.9 real en la máquina de Walter sigue siendo la prueba definitiva y debe empezar por el preflight.
