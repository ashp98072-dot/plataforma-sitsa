# MIL-CONT-03A — preparación de factura desde Compras

Base del desarrollo: PR #712, SHA `e63f5d0f15e43eda314d84c08d457c090a01e018`. Este PR depende de #712 y se dirige a su rama; no autoriza integrar ninguno de los dos.

## Referencia de Milenium y diferencias

`docs/MIL-CXP-06/02-MATRIZ-MILENIUM.md` documenta proveedores `cc02` y obligaciones `cc06/cc08/cc09`, pero la unión exacta, los signos, la distribución y las reglas de recepción y conciliación no están homologados. `docs/AUDITORIA-MILENIUM-CONTABILIDAD-FACTURACION.md` identifica menús de CxP y de requisiciones/órdenes; no existe código fuente del ejecutable en la copia auditada. Por ello no se afirma reproducir la pantalla ni el proceso completo de Milenium.

NOVALVION muestra una preparación de solo lectura desde una línea de requerimiento y reutiliza el proveedor comercial y el cálculo CxP. Milenium documenta obligaciones y pagos; esta pantalla no registra una obligación, no prueba recepción ni genera pólizas, pagos, programación o vínculo. La relación línea/factura, consolidación y parciales siguen sin decisión.

## Flujo y garantías

En Contabilidad → Cuentas por pagar → Facturas, seleccionar la entidad, abrir «Preparar factura desde Compras» y confirmar explícitamente la entidad para la revisión. Se muestran hasta 200 líneas recientes de esa entidad. La persona selecciona requerimiento/línea y completa número, fecha, base e IVA; puede corregir serie/número de la preparación y añadir vencimiento. No se guardan los campos. El servidor relee proveedor y origen scoped; no acepta un proveedor del cliente. IVA vacío o ausente se rechaza, cero explícito es válido. Se usa `previsualizarFactura` para los cálculos fiscales vigentes y Decimal para diferencia numérica exacta `total CxP − total Compras`, sin conversión; la moneda del origen no se confirma y la pantalla pide verificarla.

Todos los endpoints del flujo exigen lectura de CxP y de requerimientos de Compras; misma empresa y sesión. Se exige entidad activa idéntica a la requirente y confirmación visible del usuario. Esta restricción conservadora no demuestra que sea la entidad fiscal correcta ni agrega autorización individual por entidad; si la entidad fiscal difiere, el flujo queda bloqueado. La selección y las respuestas se limitan a empresa/entidad. Cambiar un campo o línea invalida el cálculo y las respuestas antiguas no sobrescriben la selección vigente. La previsualización no usa el núcleo de escritura porque esta fase no crea facturas.

La ruta del listado devuelve campos mínimos y no expone datos bancarios. La previsualización no registra ni modifica tablas; la suite MariaDB compara los conteos de facturas y auditorías antes y después. Sigue existiendo un formulario independiente de registro manual CxP; no está conectado al resultado de esta preparación.

## Evidencia y límites

![Vista de preparación con datos sintéticos](evidence/mil-cont03a/preparacion-sintetica.png)

Captura de Chrome en Next local con el componente real y respuestas simuladas por `scripts/ci/mil-cont03a/visual-fixture.tsx`. La ruta temporal de prueba se retiró después de capturar; no hay conexión a BD ni sesión real. La captura muestra una diferencia negativa intencional y no demuestra autorización ni persistencia.

Pruebas focalizadas locales: 69 aprobadas en 6 archivos; pruebas de integración en MariaDB 11.8.9 aislada: 33 aprobadas con datos sintéticos, incluido preview sin escrituras. ESLint dirigido aprobado. El workflow CxP se amplía para ejecutar los mismos conjuntos y la integración; consultar el estado exacto del SHA en GitHub Actions. No se han ensayado navegación autenticada con usuarios reales, rendimiento por encima del límite de 200 líneas ni autorización por asignación de entidad.

Decisiones pendientes: entidad fiscal y acceso por entidad, correspondencia línea/documento, facturas consolidadas o parciales, recepción, diferencias de importe, trazabilidad persistente y política de correcciones. No se permite registro ni vínculo desde este flujo hasta su aprobación posterior.
