# UAT-03 — Guía reducida de revalidación manual (solo lo que cambió)

Usuarios: preparador (A), autorizador distinto (B) y una persona con permiso de reportes. Entidad con un anticipo de cliente en GTQ con saldo.

1. **Devolución guiada** (Cuentas por cobrar → Devoluciones): escribir parte del nombre o NIT → «Buscar cliente» → «Seleccionar». Verificar: aparece el nombre, los anticipos con saldo, las cuentas bancarias solo en la moneda del anticipo y el beneficiario ya cargado. No se pide ningún identificador.
2. Reservar y preparar → el mismo usuario **no** puede autorizar (rechazo claro) → el usuario B autoriza → emitir.
3. **Reportes financieros → Anticipos de clientes**: reserva = saldo contable sin cambio y disponible operativo menor; emitida y liquidada = saldo contable menor en el importe, **una sola vez**; diferencia Auxiliar–Mayor = 0.00.
4. **Bancos vs Mayor**: el egreso de la devolución muestra su asiento; sin alertas de trazabilidad.
5. Tesorería → conciliar el extracto → sincronizar la devolución → abrir el comprobante PDF: debe mostrar emisión y liquidación bancaria (con sus asientos), la conciliación vigente y el beneficiario «Cliente — devolución de anticipo».
6. Con el extracto conciliado, anular debe rechazarse; desconciliar → sincronizar → anular: el comprobante marca la liquidación como revertida y el informe de anticipos vuelve al saldo previo.

## Arranque local seguro en Windows (no destruye ni reinicializa la base existente)
- No ejecutar scripts de instalación/`schema.sql`, `CREATE DATABASE`, `DROP`, `TRUNCATE` ni restauraciones sobre la base de homologación de Walter ni sobre `6b4938c7`.
- Hacer primero una copia (`mysqldump` o copia del directorio de datos con el servicio detenido) y trabajar sobre la copia.
- Iniciar el servicio MariaDB ya existente (`net start MariaDB` o el servicio instalado), **no** ejecutar `mariadb-install-db`.
- En el proyecto: `npm ci` → configurar `.env.local` apuntando a la base **copiada** (no mostrar ni compartir credenciales) → `npm run dev`. La aplicación no migra ni crea tablas al arrancar.
- Para detener: cerrar `npm run dev`; el servicio de base puede dejarse activo.
