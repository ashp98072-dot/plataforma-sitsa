# Demostración financiera TMS sintética

Esta demostración funciona únicamente en el laboratorio local de Milenium. No habilita los reportes financieros heredados ni modifica políticas de producción. El archivo de credenciales se crea fuera del repositorio y debe mantenerse privado.

1. Abra `http://127.0.0.1:3197/login`. Use el usuario `demo_tms15` y la clave del campo `password` en `D:\Desarrollo\Novalvion\Milenium-Laboratorio\acceso-demo-financiera-tms15.json`.
2. Abra `http://127.0.0.1:3197/e/qa/reportes/viajes`. Seleccione un intervalo que incluya el 8 de diciembre de 2026 y pulse **Buscar**. Aparecen `DEMO-TMS15-V1` y `DEMO-TMS15-V2`.
3. En **Facturas vinculadas · laboratorio**, seleccione el libro autorizado `QA · Libro sintetico` y pulse **Consultar**. La factura `DEMO-TMS15-FACT` está vinculada a ambos viajes y se cuenta una sola vez: GTQ 1,000.00 facturados, 300.00 cobrados, 400.00 aplicados y 300.00 pendientes. El detalle identifica la factura vinculada.
4. Para revertir manualmente, abra `/e/qa/contabilidad/cxc`, seleccione entidad `5`, pulse **Anticipos sintéticos**, localice `DEMO-TMS15-ANTICIPO`, escriba un motivo de al menos tres caracteres, pulse **Revertir** en la aplicación de la factura y confirme. Regrese al reporte y consulte de nuevo: el anticipo aplicado será 0.00 y el saldo 700.00.

Los clientes administrativos y TMS del escenario pertenecen a catálogos distintos. La columna oficial `clientes.tms_cliente_id` y su índice único pueden instalarse idempotentemente con `scripts/ci/mil-cont06/instalar-vinculo-clientes-sintetico.mjs`, que comprueba la identidad del laboratorio. El instalador no crea relaciones. El vínculo del escenario sigue sin acreditar: el cliente administrativo es compartido con otras facturas y la igualdad de identificadores numéricos no demuestra identidad.

Para restablecer el saldo a Q300, ejecute en PowerShell desde este repositorio, con MariaDB y el servidor visual funcionando:

```powershell
$env:MIL06_LAB_LOCAL = 'si'
node scripts/ci/mil-cont06/demo-financiera-persistente.mjs
```

El preparador comprueba la identidad de MariaDB, usa un bloqueo exclusivo, no borra datos y registra los movimientos con las API de negocio. Una aplicación revertida se conserva en el historial y se crea una nueva mediante el servicio. Si detecta registros inconsistentes o un conflicto, se detiene.

La comprobación visual automatizada siguiente inicia sesión, toma una captura de Q300, revierte la aplicación desde la pantalla autenticada de CxC, comprueba Q700 y toma otra captura. Deja la demostración en Q700; ejecute después el preparador para volver a Q300.

```powershell
$env:MIL06_LAB_LOCAL = 'si'
node scripts/ci/mil-cont06/demo-financiera-navegador.mjs
node scripts/ci/mil-cont06/demo-financiera-persistente.mjs
```

Las capturas se guardan en un directorio nuevo bajo `D:\Desarrollo\Novalvion\Milenium-Laboratorio\evidencias-tms`, fuera del repositorio visual. Se requiere el navegador Playwright instalado en el directorio de herramientas del laboratorio y Google Chrome en la ruta predeterminada. No se cierran ANT-39, ANT-40 ni LAB-06 con esta demostración.
