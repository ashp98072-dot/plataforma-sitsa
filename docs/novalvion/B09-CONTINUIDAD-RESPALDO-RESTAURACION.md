# B09 — Continuidad, contingencia, respaldo y restauración (procedimientos técnicos)

**Alcance.** Procedimientos **técnicos y verificables** para la base **sintética** de homologación (perfil `homologacion-servidor`). **No define objetivos de recuperación**: el **RPO** (cuánta información puede perderse), el **RTO** (cuánto puede tardar la recuperación), la retención de respaldos y la frecuencia son la decisión **T-3** de `B08-DECISIONES-EJECUTIVO-CONTABILIDAD.md` y la fecha/criterio del paralelo y la contingencia, **AD-3**. Donde este documento nombre un tiempo, es una **medición** de una prueba, no un objetivo.

**Qué protege y qué no.** Protege la **integridad** de la base de laboratorio (esquema sellado, triggers de inmutabilidad, conteos). No sustituye un plan de continuidad del negocio, no cubre el servidor de aplicación ni el proveedor de FEL, y no certifica nada para producción.

## 1. Inventario de lo que hay que poder recuperar
| Elemento | Dónde vive | Cómo se respalda | Cómo se verifica |
|---|---|---|---|
| Base de datos de la aplicación (`hom_sintetico`) | MariaDB 11.8.9 | `homologacion-servidor respaldar` → `mariadb-dump --single-transaction --routines --triggers --events` (archivo `hom-respaldo-<ts>.sql`, permisos 0600, huella SHA-256 impresa) | `probar-restauracion` y `verificar-restauracion` |
| Base de control (marca y manifiesto sellado) | MariaDB (`hom_control`) | Archivo **aparte** `hom-respaldo-control-<ts>.sql` | Solo sirve para **comparar** tras una restauración; nunca se restaura sobre la vigente |
| Secretos y archivos de configuración | Carpeta `HOM_SECRETOS` (fuera del repositorio) | Copia cifrada **por la administración** (no la hace este candidato) | Se confirma su existencia antes del ensayo; **nunca se imprimen** |
| Candidato (paquete + sello) | ZIP del candidato y su manifiesto | Conservar el ZIP y su SHA-256 | Recalcular el SHA-256 y comparar con el acta |
| Documentos adjuntos de Tesorería | Tabla con hash por documento | Van dentro del respaldo de la base | Hash del documento recalculado = hash guardado |

## 2. Respaldo (diario durante la homologación; frecuencia definitiva = T-3)
1. `node scripts/hostinger/homologacion-servidor.mjs respaldar` (con `HOM_SECRETOS` definida; la herramienta se niega a operar sobre una base que no sea la sellada y con identidad verificada).
2. Anotar en el acta: nombre del archivo, tamaño, **huella SHA-256**, SHA del candidato y huella del esquema.
3. Guardar copia **fuera del servidor** (la administración decide el lugar; no se define aquí).
**Criterio de éxito:** el comando termina sin error, genera **dos** archivos (aplicación y control) y la huella queda anotada.

## 3. Restauración: ensayo sin riesgo (semanal durante la homologación)
1. `probar-restauracion <respaldo>`: crea una base **temporal** `hom_restore_<hex>`, restaura, compara **esquema** (tablas, columnas, triggers) y **conteos** de todas las tablas con la base vigente, y la elimina. Solo borra una base que **esa corrida creó**, con nombre estricto.
2. `verificar-restauracion <respaldo>`: restaura en una temporal y exige que el esquema cumpla el **manifiesto sellado** y que el control respaldado sea idéntico al vigente. **No** vuelve a sellar y **no** escribe en `hom_control`; una diferencia es un **rechazo** que pide decisión humana (no existe modo automático de «aceptar» un esquema alterado).
**Criterio de éxito:** «esquema idéntico» y «conteos iguales» en todas las tablas; cero diferencias. Cualquier diferencia ⇒ **Rechaza** y hallazgo P0.

## 4. Restauración real (contingencia)
> Solo con autorización explícita de la administración y fuera de este candidato (el candidato **no** restaura sobre la base vigente).
1. **Detener escrituras** (la aplicación en mantenimiento) y registrar hora y causa.
2. Preservar el estado dañado (copiar la base tal como quedó) antes de tocar nada.
3. Restaurar el respaldo **más reciente verificado** en una base **nueva**; ejecutar `verificar-restauracion` contra ella.
4. Comparar con el estado dañado: lo escrito después del respaldo se **reconstruye desde el origen** (documentos, extractos, cobros) con las claves de idempotencia: reintentar no duplica.
5. Reabrir la aplicación apuntando a la base restaurada solo si el punto 3 pasó sin diferencias; registrar hora.
6. Reconciliar: Σdebe = Σhaber, Mayor de Clientes y Proveedores contra auxiliares, correlativos sin saltos no explicados.
**Lo que la restauración NO debe hacer:** reabrir períodos cerrados, reutilizar correlativos anulados, ni borrar historial.

## 5. Contingencia operativa (propuesta técnica; fechas y criterios = AD-3)
| Falla | Efecto | Qué se hace | Qué NO se hace |
|---|---|---|---|
| Proveedor FEL no responde | La emisión queda en estado de certificación pendiente | La reconsulta **idempotente** (`reconciliarPendientes`) consulta y **nunca reenvía**; se espera y se reconsulta | No emitir por otra vía ni duplicar la certificación |
| Caída del servidor de aplicación | Operaciones en vuelo con resultado incierto | Al volver, reintentar con la **misma clave**: «repetido» confirma que ya se aplicó; la pantalla conserva la partida pendiente cuando el resultado es incierto | No reintentar con clave nueva |
| Base de datos no disponible | Todo en solo-error | Restauración según §4 si hay daño; si no, esperar | No escribir en una réplica o copia distinta de la sellada |
| Corte de ejercicio durante la contingencia | — | Los cierres siguen la política de B12/C-3 (pendiente) | No cerrar con política sin aprobar |
| Operación en paralelo con Milenium | — | Sin fechas ni criterio de apertura hasta que AD-3 se decida | Declarar apertura 2027 |

## 6. Evidencia disponible hoy
- **Ensayo integral de migración (B08, `motor-neutro.db.test.ts`)**: respaldo lógico → restauración en otra base → contenido con SHA-256 idéntico → reimportación idempotente (12/12 en local y CI).
- **Perfil `homologacion-servidor`** en `hostinger-homologacion.yml`: preparar, instalar, sellar, endurecer, usuarios, probar-aislamiento, **respaldar, probar-restauracion y verificar-restauracion** en MariaDB 11.8.9 desechable. Las cifras de duración que muestre su log son **mediciones**, no RTO.
- B09 repite ese perfil sobre el SHA final (ver `NOVALVION-BLOQUE-09-CIERRE-FINAL.md` para los run IDs).

## 7. Qué falta decidir (sin asumir valores)
| Tema | Hoja | Pregunta |
|---|---|---|
| RPO / RTO | T-3 | ¿Cuánto tiempo/dato puede perderse y tardar la recuperación? |
| Retención y frecuencia de respaldos | T-3 | ¿Cuántos respaldos y por cuánto tiempo? ¿Dónde se guardan? |
| Paralelo / corte único y contingencia | AD-3 | Fechas, criterio de apertura 2027 |
| Responsable de ejecutar y custodiar | AD-3 | ¿Quién ejecuta la restauración real y quién la autoriza? |
