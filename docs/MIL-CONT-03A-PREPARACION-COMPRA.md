# MIL-CONT-03A — preparación de factura desde Compras

Base del desarrollo: PR #712, SHA `e63f5d0f15e43eda314d84c08d457c090a01e018`. Este PR depende de #712 y se dirige a su rama; no autoriza integrar ninguno de los dos.

## Referencia de Milenium y diferencias

`docs/MIL-CXP-06/02-MATRIZ-MILENIUM.md` documenta proveedores `cc02` y obligaciones `cc06/cc08/cc09`, pero la unión exacta, los signos, la distribución y las reglas de recepción y conciliación no están homologados. `docs/AUDITORIA-MILENIUM-CONTABILIDAD-FACTURACION.md` identifica menús de CxP y de requisiciones/órdenes; no existe código fuente del ejecutable en la copia auditada. Por ello no se afirma reproducir la pantalla ni el proceso completo de Milenium.

NOVALVION prepara una pantalla de solo lectura desde una línea de requerimiento y reutiliza el proveedor comercial y el cálculo CxP. Los endpoints permanecen bloqueados hasta aprobar autorización individual por entidad. Milenium documenta obligaciones y pagos; esta pantalla no registra una obligación, no prueba recepción ni genera pólizas, pagos, programación o vínculo. La relación línea/factura, consolidación y parciales siguen sin decisión.

## Flujo y garantías

El diseño prevé seleccionar entidad en Contabilidad → Cuentas por pagar → Facturas y abrir «Preparar factura desde Compras». El servidor devuelve actualmente 503 antes de consultar cualquier origen: falta aprobar autorización individual por entidad. Cuando se resuelva el bloqueo, la búsqueda parametrizada consultaría por requerimiento, proveedor, serie o número, con páginas de hasta 20 líneas de compras autorizadas; ese estado no acredita recepción ni facturabilidad. El diseño solicita número, fecha, base e IVA sin guardar los campos. La diferencia numérica es informativa y neutral, incluso si es cero: no demuestra conciliación mientras la moneda no esté confirmada.

Todos los endpoints exigen lectura de CxP y de requerimientos de Compras, misma empresa y sesión, y después bloquean el acceso con `AUTORIZACION_ENTIDAD_PENDIENTE`. La selección y el checkbox no son autorización. La asignación individual por entidad no está aplicada en el modelo vigente: ver `CONTABILIDAD-ACCESO-UNIFICADO.md` y `contabilidad/ambito.ts`. La consulta preparada limita empresa y entidad activa, pero esto no demuestra acceso individual ni que sea la entidad fiscal correcta. La previsualización no usa el núcleo de escritura porque esta fase no crea facturas.

La ruta del listado devuelve campos mínimos y no expone datos bancarios. La previsualización no registra ni modifica tablas; la suite MariaDB compara los conteos de facturas y auditorías antes y después. Sigue existiendo un formulario independiente de registro manual CxP; no está conectado al resultado de esta preparación.

## Evidencia y límites

![Vista de preparación con datos sintéticos](evidence/mil-cont03a/preparacion-sintetica.png)

Captura histórica del SHA anterior en Chrome local con respuestas simuladas por `scripts/ci/mil-cont03a/visual-fixture.tsx`; no representa el bloqueo ni los cambios posteriores. No hay conexión a BD ni sesión real; no demuestra autorización ni persistencia.

Las pruebas de guardas utilizan sesiones sintéticas y permisos reales; no sustituyen navegación autenticada de navegador de extremo a extremo. El workflow CxP ejecuta las pruebas focalizadas y MariaDB aislada. Consultar el estado exacto del SHA en GitHub Actions.

Decisiones pendientes: entidad fiscal y acceso por entidad, correspondencia línea/documento, facturas consolidadas o parciales, recepción, diferencias de importe, trazabilidad persistente y política de correcciones. No se permite registro ni vínculo desde este flujo hasta su aprobación posterior.
