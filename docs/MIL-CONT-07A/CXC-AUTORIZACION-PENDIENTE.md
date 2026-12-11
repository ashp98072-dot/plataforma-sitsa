# Rutas fiscales pendientes de protección

El permiso general de Facturación o Contabilidad y la pertenencia a una empresa no acreditan autorización fiscal por entidad. La integración B1 protege algunas operaciones de CxC mediante el proveedor transaccional, pero los demás puntos de entrada enumerados no están protegidos de forma integral. El bloque no debe considerarse seguro para producción.

- `/api/empresas/[slug]/facturacion/facturas/kpi` y `/api/empresas/[slug]/facturacion/cuentas-por-cobrar` con clientes, antigüedad y exportaciones: integración local implementada; pendiente la validación visual final y revisión integral de accesos indirectos.
- `/api/empresas/[slug]/contabilidad/cxc` y sus descendientes: documentos, cobros, aplicaciones, anulación y bitácora tienen protección parcial B1; faltan verificar exhaustivamente todas las rutas, incluidos anticipos y accesos indirectos.
- Las rutas de facturas de Facturación, sus detalles, pagos, exportaciones y documentos deben inventariarse exhaustivamente porque también pueden revelar o modificar datos de la entidad fiscal.

La integración debe denegar por defecto, comprobar usuario, empresa, entidad y operación en el servidor, limitar los conjuntos agregados y exportados a las entidades autorizadas y aplicar inmediatamente las revocaciones. La autorización de escritura debe verificarse en la transacción correspondiente. La revisión debe cubrir rutas anidadas y llamadas indirectas, no solo la interfaz o el middleware. La implementación del proveedor y la integración completa corresponden al bloque B; no se ha introducido un segundo sistema ni una excepción permisiva.
