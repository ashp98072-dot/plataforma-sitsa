# Laboratorio visual TMS: trabajo en curso

El entorno visual usa exclusivamente `D:\Desarrollo\Novalvion\Milenium-Laboratorio\repo`, el puerto local 3197 y MariaDB sintética de Milenium en `127.0.0.1:3407`. Los scripts `scripts/ci/mil-cont06/iniciar-repo-visual.ps1` y `apagar-repo-visual.ps1` comprueban su ámbito y no detienen MariaDB. Requieren PowerShell 5.1, dependencias físicas y que el servidor sintético ya esté iniciado. Ejecutarlos desde el repositorio de trabajo con `powershell.exe -NoProfile -ExecutionPolicy Bypass -File <ruta-del-script>`.

La preparación y el inicio deben verificarse antes de indicar al propietario que utilice el entorno: una instalación incompleta o un login sin sesión autenticada no constituyen evidencia visual. No ejecutar SQL para preparar datos hasta verificar la identidad del servidor. No utilizar estas instrucciones en producción.

Pendiente: la ruta operativa heredada expone importes de factura sin la autorización fiscal individual del resumen sintético. También quedan pendientes la homologación del filtro de cobro y exportaciones, fixtures persistentes identificables, validación del PDF, recorrido autenticado y pruebas de concurrencia con conexiones independientes. No se cierran ANT-09, ANT-22 ni ANT-31 a ANT-38 sin las pruebas correspondientes.
