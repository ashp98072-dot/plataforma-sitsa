# Revisión de la matriz y mejoras técnicas independientes (cierre post-UAT-03)

La matriz (`MIL-ACEL-01-02-MATRIZ-COBERTURA.csv`, 195 filas) **no se infla**: el avance «177/195» se mantiene y ninguna fila cambia de estado por este cierre, porque la validación de negocio sigue pendiente (193 de 195 filas «sin validación de Contabilidad») y A+B1 sigue NO APROBADO. Lo que sigue son mejoras técnicas que no dependen del negocio:

| Mejora | Filas de la matriz relacionadas | Nivel alcanzado |
|---|---|---|
| Sincronización automática CxC–Tesorería de devoluciones de anticipo (emisión, anulación, conciliación, desconciliación; idempotente, transaccional, sin asientos ni movimientos nuevos) | Anticipos/devoluciones CxC, conciliación bancaria | VERIFICADO TÉCNICAMENTE (MariaDB real) |
| Bandeja de autorización de órdenes de compra con contenido legible; firma ligada a la huella; segregación preservada | C02 | VERIFICADO TÉCNICAMENTE |
| Nombres de usuario junto a ids técnicos en historial de devoluciones, órdenes de compra y eventos de movimientos bancarios | A14 (UX/auditoría) | IMPLEMENTADO |
| Procedimiento Windows PowerShell 5.1 corregido (instalador oficial), preflight de solo lectura, arranque/parada seguros, guardas estáticas | Entorno de homologación | IMPLEMENTADO; **sin ejecución en Windows real** |

## Limitaciones conocidas
- **Orden de bloqueo:** el gancho de Tesorería bloquea desembolso → devolución; los flujos de CxC bloquean anticipo → devolución → desembolso. Un cruce simultáneo exacto podría producir un deadlock que InnoDB resuelve abortando una transacción (la operación se puede reintentar; no queda estado parcial). No se observó en pruebas.
- **Órdenes de compra sin moneda** en el modelo (ver N-2): la bandeja muestra «SIN_MONEDA».
- **Bandeja genérica no posible** para operaciones cuyo contenido no se guarda antes de autorizar (ver N-3): requiere decisión de modelo/flujo.
- La sincronización de devoluciones reconstruye desde evidencia persistida (desembolso, conciliación activa, evento de emisión); casos históricos sin evidencia quedan como están y se reportan, no se fuerzan.
- Los guiones PowerShell no se han ejecutado en Windows real.
