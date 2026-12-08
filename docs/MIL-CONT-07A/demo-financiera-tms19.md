# DEMO-TMS19 — cliente administrativo y TMS exclusivos

La preparación solo funciona en Windows con `MIL06_LAB_LOCAL=si` y comprueba versión, base, puerto, enlace local y directorio de MariaDB antes de escribir. Separa sus clientes, factura y viajes de DEMO-TMS15. No actualiza ni elimina los registros existentes.

En el repositorio de Milenium, con el servidor visual y MariaDB sintética en funcionamiento:

```powershell
$env:MIL06_LAB_LOCAL='si'
node scripts/ci/mil-cont06/demo-financiera-tms19.mjs
node scripts/ci/mil-cont06/demo-financiera-tms19.mjs
node scripts/ci/mil-cont06/demo-financiera-tms19-navegador.mjs
```

El preparador reserva identificadores en `D:\Desarrollo\Novalvion\Milenium-Laboratorio\demo-financiera-tms19.json`. Crea en una transacción clientes, vínculo, viajes, factura y registro de auditoría, verifica su empresa y entidad y usa los servicios autenticados existentes para cobro y anticipo. Una segunda ejecución conserva los datos y movimientos ya creados. Si la aplicación está reversada, una ejecución adicional vuelve a aplicar el anticipo, conservando la reversión en el historial. El preparador compara las huellas de los registros originales antes y después; falla si detecta cambios.

El recorrido visual entra con el usuario sintético `demo_tms15`, comprueba por API que ambos viajes cuentan una factura única y consulta el saldo de un viaje en la interfaz; revierte el anticipo y lo aplica de nuevo: GTQ 300 → 700 → 300. Las capturas se guardan bajo `D:\Desarrollo\Novalvion\Milenium-Laboratorio\evidencias-tms`. Para validación manual, abra `/e/qa/reportes/viajes?plan=3` (o sustituya 3 por el identificador del viaje devuelto por el preparador), seleccione la entidad fiscal autorizada y consulte Finanzas de viajes; en CxC, use la referencia **DEMO-TMS19-ANTICIPO**. El selector general de clientes no mostró la opción en la primera prueba visual, pese a estar presente en la API de catálogos; queda pendiente investigarlo.

Este escenario no resuelve por sí solo ANT-39, ANT-40, el modelo monetario productivo ni la equivalencia con Milenium.
