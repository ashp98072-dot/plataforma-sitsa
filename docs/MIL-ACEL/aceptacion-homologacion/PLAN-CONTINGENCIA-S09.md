# S09 — Plan de contingencia y operación en paralelo (documental)

**Estado: PLAN DOCUMENTAL. No se ejecuta ninguna migración, no se extrae ningún DBF, no se emite ningún documento fiscal real.** Este plan solo describe cómo se operaría y se controlaría el paralelo **cuando** exista autorización expresa de migración. Todo lo marcado «DECISIÓN» es una regla de negocio que **no está documentada** y que decide Walter/ChatGPT; el plan no la inventa. Cobertura de la matriz: **177/195 = 90,8 %, sin cambios** (S09 sigue sin cobertura hasta que exista ejecución). A+B1: **NO APROBADO**.

## 1. Objetivo
Pasar de Milenium a la plataforma **sin doble facturación, sin pérdida de documentos y con una vía de retorno inmediata**, comparando cada día lo emitido por cada sistema.

## 2. Compuertas (nada del plan se activa antes de cumplir todas)
| Compuerta | Condición | Quién decide |
|---|---|---|
| G1 | Candidato de homologación técnicamente verificado y aceptado por ChatGPT | ChatGPT |
| G2 | UAT de homologación (R11) con el paquete de aceptación, sin rechazos abiertos | Walter |
| G3 | Autorización EXPRESA de migración (S01 DBF, S03 saldos/apertura 2027, S06 partidas, S07/O08 XML f61) | Walter |
| G4 | Documentación y sandbox del certificador (D07/D09) y formato SAT (O03) recibidos y probados | Walter / terceros |
| G5 | Decisiones empresariales de la sección 8 resueltas por escrito | Walter |

## 3. Modelo de operación (DECISIÓN: elegir uno)
| Opción | Quién emite el documento fiscal durante el paralelo | Riesgo de doble facturación | Comentario |
|---|---|---|---|
| A — Sombra (propuesta por prudencia) | **Solo Milenium** certifica; la plataforma registra el mismo hecho en modo simulado y se compara | Nulo: la plataforma **no puede** certificar (FEL real ausente en el perfil) | No prueba la certificación real; esa prueba va en una fase aparte |
| B — Corte por cliente/serie | Cada cliente (o serie) pertenece a UN sistema desde una fecha | Medio: depende de que ningún cliente figure en ambos | Exige tabla de asignación firmada y bloqueo en ambos sistemas |
| C — Paralelo con certificación real en ambos | Los dos emiten | **Alto**; no recomendado | Solo con controles de la sección 4 y autorización expresa |

## 4. Control de doble facturación (aplica a las opciones B y C; en A sirve de conciliación)
1. **Una fuente por documento:** tabla de asignación (cliente/serie → sistema) con fecha de vigencia, aprobada y archivada; cualquier cambio exige firma.
2. **Correlativos separados:** series distintas por sistema; nunca se comparten ni se reutilizan.
3. **Conciliación diaria** (cierre del día): lista de documentos certificados por Milenium vs. por la plataforma; criterio de aprobación: **intersección vacía** por (NIT del cliente, fecha, monto, referencia del servicio).
4. **Verificación de autorización:** el UUID/autorización de cada documento se valida contra el certificador; un servicio con dos autorizaciones es un incidente.
5. **Bloqueo técnico en la plataforma:** mientras no haya G4, el perfil impide certificación real; en B/C se agrega una bandera por cliente que impide emitir si el cliente pertenece a Milenium (**funcionalidad nueva: requiere aprobación; no se implementa ahora**).
6. **Incidente de doble emisión:** se anula fiscalmente el documento de la serie que NO corresponde (DECISIÓN: cuál prevalece), se registra y se cierra el día solo con conciliación en cero.

## 5. Calendario (DECISIÓN: duración y fechas)
| Fase | Contenido | Criterio de salida |
|---|---|---|
| P0 Preparación | Compuertas G1–G5; capacitación | Compuertas cumplidas y actas firmadas |
| P1 Sombra | Opción A durante N semanas (DECISIÓN: N) | N semanas sin diferencia no explicada entre sistemas |
| P2 Corte gradual | Opción B por clientes de bajo riesgo primero | Cada corte con conciliación diaria en cero |
| P3 Cierre del paralelo | Milenium en solo consulta | Cierre contable de un período completo conciliado |

## 6. Roles (propuestos)
Responsable del paralelo (DECISIÓN: persona); contador que concilia; autorizador independiente (segregación existente); responsable técnico (Claude/Codex bajo instrucción de ChatGPT); aprobador final (Walter). Ningún rol reemplaza B1, permisos por rol/módulo ni segregación.

## 7. Contingencias
| Escenario | Detección | Acción inmediata | Retorno |
|---|---|---|---|
| La plataforma no responde | Monitoreo / aviso de usuarios | Milenium sigue emitiendo; la plataforma registra al volver | Sin pérdida: las operaciones pendientes se capturan al restablecer |
| Milenium no responde | Aviso de usuarios | No emitir en la plataforma salvo opción C autorizada; documentar y esperar | Capturar lo pendiente al volver |
| Doble emisión | Conciliación diaria | Sección 4.6 | Cierre del día solo con conciliación en cero |
| Diferencia contable entre sistemas | Conciliación mensual | Congelar el cierre del período, investigar por documento, corregir en el sistema que corresponda | Sin ajustes masivos ni borrado de datos históricos |
| Perfil de plataforma invalidado (código 78) | Servicio detenido | No reiniciar sin revisar la causa (RestartPreventExitStatus=78) | Procedimiento `infra/homologacion/procedimientos` |
| Decisión de abortar el paralelo | Acta de Walter | Plataforma a solo lectura/sombra; Milenium único emisor | `revertir.sh` (homologación) y restablecimiento de la asignación a Milenium |

## 8. Decisiones pendientes (no se asumen)
1. Opción de operación (A/B/C) y duración N de la sombra.
2. Qué documento prevalece ante una doble emisión y cómo se anula fiscalmente.
3. Fecha y criterio de apertura 2027 (S03) y qué períodos históricos deben ser consultables (S06).
4. Quién es el responsable del paralelo y quién firma las actas.
5. Tolerancia aceptable de diferencia en la conciliación (propuesta: **cero** por documento).
6. Si la bandera técnica de bloqueo por cliente (4.5) se aprueba como funcionalidad nueva.

## 9. Lo que este plan NO hace
No migra datos, no extrae DBF, no usa FEL real, no modifica PriceSmart/RRHH/SKAS, no despliega, no contrata infraestructura y no cambia la cobertura de la matriz.
