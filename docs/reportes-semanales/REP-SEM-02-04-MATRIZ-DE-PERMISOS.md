# REP-SEM-02 · 04 — Matriz de permisos, separación de funciones y aislamiento

## 1. Hechos de `main` que condicionan el diseño
- El catálogo (`src/lib/permisos-catalogo.ts`) se extiende con `modulo(...)` y `agregar(...)`; las acciones sensibles de liquidación/facturación son **filas propias** que ningún rol trae por defecto.
- `requireTenantFacturacion` devuelve acceso directo a `session.rol === "Admin"` antes de revisar permisos finos. Para acciones que exponen o fijan montos facturables, REP-SEM **no** debe heredar esa exención (criterio de autorización fiscal individual que Milenium aplica incluso a administradores; aquí sin importar su código). **Decisión D-SEG-1**: confirmar si Admin queda exento en las acciones no monetarias (propuesta: sí) y no exento en las monetarias (propuesta: así).
- `tms_plan_paradas` carece de `empresa_id`: toda lectura de paradas se hace unida al plan filtrado por empresa.

## 2. Módulo y acciones propuestas
Módulo `reportes_semanales` (área `contabilidad`). Ningún rol las recibe por defecto; se asignan una a una.

| Acción | Qué permite | Además exige | Admin exento |
|---|---|---|---|
| `ver` | Listar/ver reportes **sin tarifas ni montos** (campos operativos) | módulo activo en la empresa | Sí |
| `ver_montos` | Ver tarifas, montos, totales | `ver` | **No** |
| `crear` | Crear borrador, agregar viajes | `ver` | Sí |
| `editar` | Km, puntos, categoría, tamaño; retirar líneas; sincronizar | `crear` o `ver` según caso | Sí |
| `ajustar_monto` | Montos manuales, IVA por línea, tarifas override | `ver_montos` + motivo obligatorio | **No** |
| `aprobar` | Enviar a revisión/aprobar/devolver | `ver_montos`; **autorización fiscal** de la entidad | **No** |
| `anular` | Anular reporte | motivo; sin líneas facturadas | **No** |
| `exportar` | Exportar sin montos | `ver` | Sí |
| `exportar_montos` | Exportar con tarifas y totales | `ver_montos` + autorización fiscal | **No** |
| `vincular_factura` | Preparar facturación y conciliar operaciones | `facturacion:crear` **y** `aprobar` o permiso equivalente; autorización fiscal | **No** |
| `gestionar_tarifas` | Cerrar/abrir tarifas con vigencia | motivo | **No** |
| `configurar` | Plantillas, categorías, requisitos, entidades admitidas | — | Sí |
| `autorizar_entidad` | Habilita al usuario para operar una entidad emisora (insumo del puerto fiscal) | — | **No** |

Las acciones «No exento» solo se conceden por fila explícita en `usuario_modulo`, también a administradores.

## 3. Separación de funciones (propuesta; **decisión D-SEG-2**)
- Quien ajusta un monto manual no puede aprobar ese mismo reporte.
- Quien aprueba no puede ser quien prepara la facturación del mismo reporte.
- Configuración de tarifas separada de aprobación.
Se propone aplicarlo como regla **activable por plantilla** (`segregacion_funciones`, columna futura), apagada por defecto hasta que Administración decida; no se implementa unilateralmente.

## 4. Autorización fiscal individual y aislamiento
Cadena de verificación en **toda** acción monetaria, dentro de la misma transacción cuando hay escritura:
1. Sesión válida y empresa del slug = empresa de la sesión.
2. Módulo activo para la empresa.
3. Fila de permiso del usuario (`usuario_modulo`) para la acción.
4. `PuertoAutorizacionFiscal.exigir(entidad)`: permiso `autorizar_entidad` + entidad admitida en la plantilla (§03 5.3).
5. Pertenencia de **cada** id recibido: reporte, línea, plan, cliente, plantilla, entidad, tarifa, factura se leen con `empresa_id = sesión`; un id de otra empresa responde `404 NO_ENCONTRADO` (nunca 403, para no filtrar existencia).
6. La BD refuerza lo anterior con FKs compuestas (pruebas T2).

## 5. Datos y auditoría
- `ver` sin `ver_montos`: la consulta **no selecciona** columnas de monto (lista explícita de campos, no `SELECT *`); los filtros por monto se rechazan. Es el mismo principio que Milenium aplica a su listado operativo.
- Cada exportación con montos queda en auditoría (usuario, reporte, formato, huella del contenido).
- Montos, NIT y cuentas no se escriben en logs ni en mensajes de error.
- Acciones de cambio (`ajustar`, `aprobar`, `anular`, `vincular`, `tarifas`) usan la auditoría transaccional existente y `rep_linea_ajustes` / `rep_operaciones`.

## 6. Pruebas de permisos (a automatizar con el código; ver 05 §4)
Por cada acción: sin sesión, otra empresa, sin módulo, sin fila, con fila de solo `ver`, Admin sin fila (debe fallar en las no exentas), usuario válido (éxito), y usuario con permiso pero entidad no autorizada (403 fiscal).
