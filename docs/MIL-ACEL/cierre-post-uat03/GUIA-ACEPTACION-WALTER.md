# Guía reproducible de aceptación para Walter (candidato post-UAT-03)

Todo es **sintético y de laboratorio**. No usa datos reales, no toca producción ni `main`, y **A+B1 sigue NO APROBADO** (esta guía no aprueba nada para producción).

## 1. Instalar el candidato (una sola orden, con paradas ante cualquier falla)
En Windows PowerShell 5.1, desde un clon del repositorio que ya tenga `scripts\hostinger\windows`:
```powershell
.\scripts\hostinger\windows\instalar-candidato.ps1 -Sha <SHA_DEL_INFORME> -Carpeta D:\hom\candidato `
  -Datadir D:\hom\datos -Puerto 3417 -MariaDbBin "C:\Program Files\MariaDB 11.8\bin" -Secretos D:\hom\secretos
# Para solo comprobar el entorno sin crear nada:  agregue  -SoloPreflight
```
Hace: preflight de solo lectura → worktree nuevo → `npm ci` → instancia MariaDB nueva (solo 127.0.0.1) → instalador oficial (`preflight`, `preparar`, `instalar`). Si algo existe (carpeta, datadir, puerto, secretos) **se detiene**. Luego siga `uat-03/PROCEDIMIENTO-NUEVO-CANDIDATO.md` (sellar, endurecer, aislamiento) y arranque la aplicación en otro puerto web.
Estado/parada de SU instancia: `laboratorio.ps1 -Accion estado|detener ...` (solo actúa sobre la instancia con el mismo ejecutable, datadir y puerto).

## 2. Qué ya verifica la automatización (no hace falta repetirlo a mano)
| Verificación | Dónde corre |
|---|---|
| Sincronización CxC–Tesorería (emisión, conciliación, desconciliación, anulación), concurrencia cruzada conciliar⇄anular, rollback ante falla de esquema, idempotencia | `recorridos-consolidados.db.test.ts` (MariaDB real, CI «integración amplia») |
| **Simulación de enero de 2027** (12 facturas, 4 anticipos con aplicación, 3 devoluciones por Tesorería conciliadas, 6 facturas de proveedor): partida doble, eventos con asiento, balance de enero + acumulado, saldo inicial + movimientos = acumulado, cartera/proveedores/bancos/anticipos contra Mayor con residuo `0.00` | mismo archivo, última prueba |
| Respaldo y restauración (esquema idéntico, mismos conteos) | `homologacion-servidor.mjs probar-restauracion` (CI homologación) y `respaldo-restauracion-lab.mjs` (CI amplia, R09) |
| Instalación en Windows PowerShell 5.1 con instancias desechables | workflow `windows-powershell-51.yml` |
| Pantallas con navegador (light/dark) | jobs `navegador-consolidado` y `tesoreria-navegador` |

## 3. Lo que debe mirar usted (con la aplicación del candidato)
1. **Devoluciones de anticipo:** abrir *CxC → Devoluciones*. Una devolución ya conciliada en Tesorería aparece **sola** como LIQUIDADA (sin pulsar «Sincronizar»). Si Tesorería no respondiera, aparece un aviso con «Reintentar sincronización».
2. **Historial con nombres:** en devoluciones, órdenes de compra y eventos de Tesorería se ve el **nombre** de quien actuó, con su identificador entre paréntesis.
3. **Órdenes de compra:** *Pendientes de autorizar*: otra persona firma desde la bandeja (el preparador no puede); luego «Autorizar» sin teclear ids.
4. **Diferencias:** los reportes de anticipos, cartera, proveedores y bancos deben mostrar diferencia `0.00`; si alguna no, **no se oculta**: anótela en `uat-03/REGISTRO-OBSERVACIONES.md`.
5. **Decisiones pendientes:** `DOSSIER-DECISIONES-PENDIENTES.md`. Hasta resolverlas el sistema se comporta como indica la columna «Hoy».

## 4. Cómo registrar el resultado
Por cada punto: *Correcto / Observación / Bloqueante* + captura. Un punto «Correcto» significa PROBADO en laboratorio, **no** aprobado para producción.
