# Traspaso a la continuidad transversal de Novalvion — adquisiciones anidadas de conexiones en Programación

Origen: API-18E (auditoría de conexiones) y API-18F (traspaso). **Fuera del alcance PriceSmart:** no se modificaron estos módulos. Este texto está redactado para que la coordinación de continuidad lo incorpore a su seguimiento transversal tal cual; el desarrollo de PriceSmart no tiene acceso a ese seguimiento y **no lo ha modificado**.

## Ficha del pendiente

| Campo | Valor |
|---|---|
| Título | Adquisiciones anidadas de conexión del pool en importación y copia en lote de Programación |
| Estado | **Identificado por lectura de código; no reproducido** con base real |
| Módulos | `src/lib/tms/programacion-import.ts`, `src/lib/tms/programacion-lote.ts` |
| Origen | Auditoría de caminos de conexión de API-18E §5 (los demás caminos del alcance PriceSmart no tienen anidación; el limitador `link-slots` acota los que existían) |
| Responsable propuesto | Continuidad transversal de Novalvion / equipo de Programación (**no** PriceSmart) |
| Prioridad sugerida | Decisión del propietario; no bloquea la homologación de PriceSmart ni, por sí sola, su producción (el flujo PriceSmart no las usa) |

## Qué ocurre

Ambos módulos toman una conexión dedicada para un bloqueo de aplicación (`GET_LOCK`) y la **retienen** mientras piden una segunda conexión del pool para trabajar:

| Archivo | Conexión del bloqueo (retenida) | Segunda conexión (anidada) | Liberación |
|---|---|---|---|
| `programacion-import.ts` | `lockConn` ≈ l. 820 (`GET_LOCK` ≈ l. 826) | `conn` ≈ l. 868 | `RELEASE_LOCK` ≈ l. 1040; `lockConn.release()` ≈ l. 1045 |
| `programacion-lote.ts` | `lockConn` ≈ l. 665 (`GET_LOCK` ≈ l. 670) | `conn` ≈ l. 706 | `RELEASE_LOCK` ≈ l. 838; `lockConn.release()` ≈ l. 840 |

**Riesgo:** con tantas ejecuciones simultáneas como conexiones tiene el pool (hoy 15), todas retienen su `lockConn` y esperan una segunda que solo otra podría liberar: **inanición del pool**. Es el mismo mecanismo que se reprodujo y corrigió en `programarSolicitud` (API-18E §2: 15 programaciones simultáneas quedaron sin terminar a los 90 s y el pool no se recuperó). En estos módulos el `GET_LOCK` (con tiempo de espera) puede acotar la concurrencia **por clave de bloqueo**, pero la clave y el alcance de ese bloqueo deben verificarse: no se analizó si distintas claves permiten 15 ejecuciones simultáneas.

## Qué NO se hizo (a propósito)
- No se corrigió ni se probó contra base real (CLAUDE.md §2: no corregir deuda ajena; §4: sin SQL/DDL de prueba fuera de alcance).
- No se auditaron otros módulos TMS con `FOR UPDATE` ni con transacciones largas.

## Propuesta de tratamiento (para decidir por la continuidad)
1. Reproducir con un pool pequeño y N ejecuciones simultáneas de claves de bloqueo distintas (como `programar-sin-anidada.test.ts`, que sirve de plantilla).
2. Si se confirma, decidir entre: usar la propia conexión del bloqueo para el trabajo (evita la segunda adquisición), o limitar en memoria la concurrencia de estas operaciones sin retener conexión mientras esperan (patrón de `serial-por-clave.ts`).
3. Conservar la semántica del bloqueo, el aislamiento por empresa y el manejo de errores/commit incierto (ver el patrón de `programarSolicitudUnIntento`, API-18F §1).

## Referencias
- `API-18E-CIERRE-TECNICO-ESTABILIDAD-Y-CAPACIDAD.md` §2 (reproducción y corrección en `programarSolicitud`) y §5 (auditoría).
- `API-18F-CONGELAMIENTO-DESARROLLO-INTERNO.md` §3.
