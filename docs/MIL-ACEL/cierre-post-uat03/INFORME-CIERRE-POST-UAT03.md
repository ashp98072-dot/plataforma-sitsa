# Informe de cierre post-UAT-03

Rama: `claude/mil-acel-cierre-post-uat03` (parte de `baf182c9`). **SHA de código verificado en CI: `602dbb327d7d8e67eb579c7c45aa34dc749fc1ad`.** Un commit posterior solo agrega este informe (documentación). No se tocaron `6b4938c7` ni `eb89f808`, ni producción, ni `main`; sin migraciones reales, FEL real, PriceSmart/RRHH/SKAS. **A+B1 permanece NO APROBADO.**

## CI sobre `602dbb32`
| Workflow | Run | Resultado |
|---|---|---|
| Hostinger homologación | 52399467320 | éxito |
| Hostinger paquete | 52399471901 | éxito |
| MIL-ACEL CxC | 52399476805 | éxito |
| Integración amplia | 52399481651 | 15/16: solo falla `historial-completo-compras` (bloqueo independiente, documentado en `uat-03/`, sin excepciones ni guardas debilitadas) |

Corridas previas en `1fa98dbf` (con dos regresiones propias, ya corregidas): CxC 52397490071 (prueba UI confundía la sincronización automática con la autorización) y `tesoreria-mariadb` de la amplia 52397493978 (la sincronización no toleraba esquemas solo-Tesorería).

## Implementado (y su nivel)
1. **Sincronización CxC–Tesorería** (VERIFICADO TÉCNICAMENTE, MariaDB real + CI): el estado de la devolución de anticipo se deriva de evidencia persistida de Tesorería dentro de la misma transacción en emisión, anulación, conciliación y desconciliación; transiciones condicionales e idempotentes con historial; sin asientos ni movimientos nuevos; sin escrituras en GET; catch-up por POST `sincronizar_pendientes` que la pantalla ejecuta al abrirse (la persona ya no sincroniza a mano). Pruebas: concurrencia de 3 sincronizaciones, 0 cambios en asientos, desconciliación vuelve a EMITIDA.
2. **Bandeja de autorización de órdenes de compra** (VERIFICADO TÉCNICAMENTE): referencia, proveedor, líneas, total, preparador, firmas vigentes y huella; el preparador no puede firmar; la firma se liga al contenido vigente; «Autorizar» usa la firma de la bandeja sin teclear ids.
3. **UX/auditoría** (IMPLEMENTADO): nombres junto a los ids técnicos en historial de devoluciones, órdenes de compra y eventos de movimientos bancarios (`nombresUsuarios`, tolerante a esquemas parciales).
4. **Instalación en Windows PowerShell 5.1** (IMPLEMENTADO; guardas estáticas en CI; **no ejecutado en Windows real**): el anexo ahora usa el instalador oficial `homologacion-servidor.mjs` (antes apuntaba al arnés de CI), con `preflight-candidato.ps1` de solo lectura (versiones, puerto, rutas nuevas, instancias) y `laboratorio.ps1` (iniciar/estado/detener solo de la instancia cuyo datadir y puerto coinciden; rechaza datadirs ajenos; sin DROP/TRUNCATE/borrados).
5. **Cierre de Milenium**: `DOSSIER-DECISIONES-PENDIENTES.md` (D-1…D-8, 26 temas de la matriz, N-1…N-5), `CHECKLIST-PUESTA-EN-MARCHA-CONTINGENCIA-REVERSION.md`, `MATRIZ-Y-MEJORAS-INDEPENDIENTES.md` (la matriz 177/195 no se infla).

## Limitaciones
Orden de bloqueo Tesorería↔CxC (posible deadlock resuelto por InnoDB con reintento); OC sin moneda; operaciones sin borrador persistente no admiten bandeja fiel; scripts PowerShell sin ejecución real; nombres de usuario aplicados solo a devoluciones, OC y movimientos (otros paneles aún muestran ids); Compras `historial-completo-compras` rojo por diseño.

## Pendientes reales (no técnicos)
Aprobación de A+B1; resolución de decisiones del dossier; ratificación de políticas de autorización (N-1); manejo de datos reales y retención de Milenium (N-5); homologación manual de Walter; ensayos de migración y corte; pruebas de carga, restauración medida y revisión de seguridad en el servidor real (T5–T8).
