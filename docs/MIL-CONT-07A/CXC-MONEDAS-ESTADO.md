# Bloque A — estado de validación

Estado: **en curso; no publicar**. Base publicada: `476a022f37342bf8eb7fc7cd093b7de5935b3287`. No se han hecho merge ni despliegue.

La copia aislada `.worktrees/milenium-cxc-validacion` se creó con `git archive` del HEAD y los archivos modificados de CxC. Se instaló directamente con `npm ci` y el lockfile: Node 24.18.0, npm 11.16.0, Next 16.4.6, React 19.2.4 y Vitest 4.1.12. No se alteraron las dependencias compartidas del worktree original.

En MariaDB 11.8.9 local y desechable, puerto 3407, una ejecución inicial aprobó 105 pruebas focalizadas. Tras los últimos cambios en consultas, se repitieron seis archivos afectados: 93 pruebas aprobadas, incluyendo separación de monedas, documentos sin moneda, aislamiento, paginación, sobreaplicación, concurrencia y reversión. TypeScript global pasó después de esos cambios.

La comparación definitiva de ESLint global entre base y cambios encontró 58 errores y 4 advertencias en ambos, sin diagnósticos adicionales según archivo, regla, posición, severidad y primera línea del mensaje. Los resultados están en `artifacts/cxc-regresion/` y en la copia aislada `artifacts/eslint-final.json`. La comparación de los 12 fallos preexistentes de Facturación, con su alcance y limitaciones, está en `CXC-MONEDAS-REGRESION.md`.

El recorrido real en Chrome y esquema sintético temporal obtuvo 31 comprobaciones satisfactorias, incluyendo cartera, filtro y paginación visual con totales estables, registro, consulta y anulación de cobro USD desde la interfaz, cobros parciales y múltiples, rechazo de monedas mezcladas, aislamiento, bitácora y lectura del Excel exportado. El resultado se conserva en `.worktrees/milenium-cxc-validacion/artifacts/cxc-monedas-visual/resultado.json`, junto a las capturas. El esquema mínimo no contiene algunas tablas auxiliares de Facturación y esas consultas produjeron errores durante la navegación; el resultado no acredita esas funciones auxiliares ni el recorrido completo de cartera.

## Continuación A1 y A2

El servicio `resumenFacturasPorMoneda` se modificó para agrupar por entidad y moneda; los grupos sin moneda devuelven una cantidad y valores monetarios nulos. La cartera y los resúmenes por cliente ya no suman importes sin moneda; el listado de cobros conserva los registros individuales, cuenta los cobros sin moneda y no incluye sus importes en totales. La exportación de cartera identifica la moneda no registrada. Los ajustes están **sin publicar**.

La ejecución dirigida en MariaDB 11.8.9 y Vitest aprobó 33 pruebas en tres archivos, incluida una prueba de indicadores con dos entidades, documentos sin moneda y empresa ajena; una regresión adicional aprobó 32 pruebas en cuatro archivos. Se amplió y repitió la prueba de MariaDB con GTQ y USD en ambas entidades: 15 pruebas aprobadas. TypeScript global terminó sin errores tras adaptar el contrato de prueba de la ruta. La comparación de ESLint global mantiene los 62 diagnósticos de la base sin diferencias.

En una nueva ejecución de Playwright, los indicadores consumieron la ruta real y mostraron USD por dos entidades y la cantidad de documentos sin moneda; se guardó `artifacts/cxc-monedas-visual/indicadores.png`. El recorrido completo terminó fallando después, al esperar el filtro de cartera tras una recarga de Next y errores de consultas auxiliares por el esquema mínimo: ver `resultado.json` y `next.log` en la copia aislada. No se presenta como recorrido completo exitoso. La ejecución anterior satisfactoria de 31 comprobaciones se conserva como `resultado-31.json`.

## Antigüedad: avance y seguridad pendiente

El servicio agrupa por entidad, moneda y tramo y conserva los documentos sin moneda con cantidad y saldo agregado nulo. La interfaz presenta un grupo por entidad y moneda y el Excel incorpora entidad y una marca para documentos pendientes de clasificación. La regresión dirigida en MariaDB 11.8.9 aprobó 17 pruebas, incluida la separación de entidades, moneda desconocida, aislamiento y comprobación del Excel. Otras 20 pruebas de rutas y Excel pasaron; TypeScript global y ESLint dirigido aprobaron. Un recorrido Playwright posterior completó 33 comprobaciones, incluidas antigüedad e indicadores por entidad y moneda; el resultado y las capturas están en `.worktrees/milenium-cxc-validacion/artifacts/cxc-monedas-visual/`. El acceso denegado probado corresponde al permiso general existente, no acredita autorización fiscal por entidad. El fixture sigue produciendo un 500 en la consulta auxiliar de listado de facturas por columnas ausentes; los indicadores y la antigüedad sí respondieron correctamente.

Actualización B1: los indicadores, cartera, clientes, antigüedad y sus exportaciones tienen integración local con el proveedor fiscal; el detalle y la validación posterior están en `CXC-AUTORIZACION-B1-AVANCE.md`. Las rutas generales de facturas, detalles, exportaciones y accesos indirectos aún requieren revisión y protección integral, por lo que la entrega no está terminada. No se ha publicado ni se han ejecutado Actions para estos cambios.

La identidad original del cobro 57 no está acreditada; el escenario sintético equivalente es una reproducción y no una recuperación. Ver `CXC-COBRO-57.md`. No se modificó ningún supuesto registro original.
