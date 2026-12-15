# CxP: devolución con Tesorería en composición sintética

La rama de composición parte de `ac41dff5fde6d81dbf4853cfc5d0d15049465b28` e incorpora los tres commits propios de CxP. No modifica archivos de Tesorería ni del motor.

En una misma transacción: empresa, entidad, permisos y autorización fiscal sintética; anticipo y devolución; cuenta bancaria; ingreso y motor. La creación y reversión exigen respectivamente un evento/asiento y contra-asiento; una política sin contabilización, un ingreso conciliado, un período cerrado o una autorización revocada obliga a rollback. Los importes USD no se convierten a GTQ y el motor puede rechazarlos. Las devoluciones previas sin cuenta no se enlazan automáticamente ni pueden reversarse mediante esta integración.

Para pruebas desechables instalar las tres migraciones CxP de laboratorio en orden: `mil-cxp-anticipo-devolucion-lab.sql`, `mil-cxp-reversion-devolucion-lab.sql`, `mil-cxp-devolucion-tesoreria-lab.sql`, además de los esquemas fiscales, motor y Tesorería necesarios. No ejecutar en una base real. `scripts/ci/mil-cxc-cxp/aislado-windows.mjs --run-isolated` crea y verifica una instancia efímera de MariaDB 11.8.9. La prueba integrada usa implementación real de Tesorería, motor y B1; sustituye la guarda de ubicación del laboratorio para poder ejecutar contra esa instancia aislada.

No acredita Playwright, pagos de CxP, notas de crédito, CxC ni aprobación productiva. A+B1 sigue NO APROBADO.
