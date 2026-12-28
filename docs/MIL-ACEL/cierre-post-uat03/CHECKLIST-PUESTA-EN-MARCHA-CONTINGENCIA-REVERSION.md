# Lista de verificación: puesta en marcha, migración, contingencia y reversión

Base: `MIL-ACEL-01-09` (criterios T/F/M/N), `MIL-ACEL-01-07` (plan de migración) y `aceptacion-homologacion/PLAN-CONTINGENCIA-S09.md`. Estado de cada ítem a la fecha del cierre post-UAT-03. **Hoy Milenium sigue siendo el sistema oficial.** Escala: IMPLEMENTADO / VERIFICADO TÉCNICAMENTE (CI) / PROBADO (con usuario) / APROBADO PARA PRODUCCIÓN.

## 1. Previo (no negociable)
- [ ] A+B1 **aprobado expresamente por la administración** (hoy NO APROBADO). Responsable: ADM.
- [ ] Decisiones de clase 8 resueltas por escrito (ver `DOSSIER-DECISIONES-PENDIENTES.md`). Responsable: CONT.
- [ ] Compras `historial-completo-compras`: resuelto con evidencia, **sin** excepciones indiscriminadas. Responsable: DT.
- [ ] Acuerdo de manejo de datos reales y plazo de retención de Milenium (M-05). Responsable: ADM/CONT.

## 2. Técnicos (T1–T8)
| Criterio | Estado hoy | Falta |
|---|---|---|
| T1 suite completa sin rojos | 4 workflows verdes salvo Compras (rojo por diseño) | Resolver N-4 |
| T2 MariaDB 11.8.9 + mutaciones | VERIFICADO TÉCNICAMENTE en CI | — |
| T3 tsc/lint | tsc 0 errores; lint con deuda previa ajena | Reportar diferencia |
| T4 B1 con todos los escritores | VERIFICADO TÉCNICAMENTE (laboratorio) | Aprobación ADM |
| T5 preflight de migraciones en el entorno real | Preflight de solo lectura disponible (`homologacion-servidor.mjs preflight`) | Ejecutar TI en el servidor real **con autorización** |
| T6 carga con volumen de KT | Sin evidencia | Ensayo 1 sintético del mismo volumen |
| T7 respaldo/restauración con tiempos | `respaldar` / `verificar-restauracion` implementados | Medir en servidor real (TI) |
| T8 revisión de seguridad | Controles B1/segregación probados; sin revisión externa | Revisión independiente |

## 3. Migración (etapas 1–9 de `01-07`)
1. Extracción de copia de Milenium (CONT/TI, con acuerdo de datos). 2. Perfilado. 3. Mapeo firmado por CONT. 4. Transformación con casos sintéticos. 5. Carga repetible x2 en MariaDB 11.8.9 aislada. 6. Conciliación (diferencias 0 o explicadas; **no se ocultan diferencias contables**). 7. Dos ensayos de corte con reversión probada y cronometrados. 8. Corte real **solo con autorización escrita**. 9. Archivo histórico de solo lectura con hash.
- Saldos de apertura = balance de Milenium al 31-dic (M3). Facturas/XML/`f61` archivados con hash (M2).

## 4. Ventana de corte
- Congelar captura en Milenium; registrar último movimiento migrado; los posteriores se cargan como delta.
- Respaldo completo previo del destino y de Milenium, verificado por restauración en instancia aparte (nunca encima de la existente).
- Responsables nominales por paso y canal de comunicación definidos antes del corte.

## 5. Contingencia (durante la operación en paralelo ≥ 1 ciclo mensual)
- Milenium se mantiene en paralelo; toda diferencia no explicada detiene el avance.
- Si cae el certificador FEL: aplicar la decisión D-1 vigente (hoy: pendiente de certificación visible; no se contabiliza).
- Si falla la base: restaurar el último respaldo verificado en instancia nueva y repetir `verificar-restauracion`.

## 6. Reversión
- El corte **no modifica Milenium**: revertir = seguir en Milenium y descartar la carga de NOVALVION (restaurar el respaldo previo al corte, probado antes).
- Criterios de disparo de reversión: diferencia contable no explicada > 0 en balance o libros; pérdida de integridad (triggers de inmutabilidad, hash); incumplimiento de segregación; indisponibilidad > ventana acordada.
- Después de revertir: acta, causa raíz, y nuevo ensayo antes de reintentar.

## 7. Autorización final
Solo se propone la sustitución cuando T1–T8, F1–F8, M1–M3 y N1–N5 estén cumplidos con evidencia archivada. Decide la administración; este documento no es aprobación.
