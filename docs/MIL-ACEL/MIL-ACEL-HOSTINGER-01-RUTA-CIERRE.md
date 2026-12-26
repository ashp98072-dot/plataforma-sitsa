# MIL-ACEL-HOSTINGER-01 — Ruta hacia el cierre funcional: los 18 requisitos sin cobertura

Fuente: matriz vigente (`MIL-ACEL-01-02-MATRIZ-COBERTURA.csv`, 195 requisitos aplicables; clase 9 «No aplicable» excluida) y `MIL-CONSOL-19-TAREAS-PENDIENTES.csv`. **Cobertura 177/195 = 90,8 %** = clases 1+2+3+4 (24+55+94+4). Los **18 restantes** son las clases 5 (3), 6 (6), 7 (3), 8 (2) y 10 (4). **No se reclasificó ninguno** ni se infla la cifra; la columna «Estado refinado vigente» conserva la clasificación de CONSOL-19. Detalle: `MIL-ACEL-HOSTINGER-01-18-SIN-COBERTURA.csv`.

## Qué falta, por categoría (solo lo que falta)
| Categoría | n | Requisitos |
|---|---|---|
| Dependencia externa | 3 | D07 (adaptador FEL real INFILE: documentación y sandbox), D09 (factura especial FESP: certificador), O03 (formato oficial ASISTE LIBROS de la SAT) |
| Migración postergada | 6 | O08, S01 (extracción DBF), S03 (saldos/apertura 2027), S06 (partidas históricas), S07 (XML de f61), S09 (paralelo y control de doble facturación) |
| Homologación | 5 | P01 (resultados de SKAS), P03 (partidas de planilla), P05 (distribución por empresa/centro de costo), R08 (rendimiento con volumen real), R11 (UAT con usuarios reales) |
| Decisión empresarial (de alcance; dependen de SKAS) | 4 | P02, P04, P06, Q05 — RRHH/SKAS **no se inicia** |
| Programación | 0 propia | Solo posterior a una dependencia: adaptador INFILE/FESP (D07, D09) y exportador SAT (O03) una vez entregada la documentación |
| Configuración | 0 propia | Aparece solo como parte de R08 (dimensionar el entorno de servidor) |

**No queda ningún requisito de los 18 que sea programación inmediata**: todos esperan un tercero (certificador, SAT, SKAS), un dato (volumen, DBF, XML, saldos) o una decisión.

## Qué se puede resolver sin acceder al código local de Milenium
- **Sí (8):** D07, D09, O03 (dependen del certificador/SAT, no del código de Milenium; falta recibir sus documentos), R11 (UAT en el entorno de homologación en servidor, con usuarios y guion definidos), P02, P04, P06, Q05 (es una decisión de alcance sobre SKAS; diseñar un formato neutral no requiere código de Milenium, pero SKAS no se toca).
- **Parcial (5):** P01, P03, P05 (formato neutral y reglas sintéticas posibles; faltan datos y aprobación reales), R08 (el servidor mide volumen sintético; el volumen **real** es un dato que Walter puede dar como cifras), S09 (el plan puede redactarse; ejecutarlo exige migración).
- **No (5):** O08, S01, S03, S06, S07 — requieren los DBF, XML y saldos históricos de Milenium (migración postergada y no autorizada).

## Orden recomendado (sin mover la cifra hasta aprobación de ChatGPT)
1. Resolver la decisión de guardas del entorno de servidor (opción B del informe de compatibilidad) → habilita R11 y la repetición de recorridos fuera del laboratorio local.
2. Pedir a Walter, **por teléfono y sin código**: volumen real de Milenium (facturas/partidas por año, usuarios concurrentes) para R08; y respuesta a la pregunta de alcance sobre SKAS (P02/P04/P06/Q05).
3. Gestionar con terceros la documentación/sandbox INFILE y el formato SAT (D07/D09/O03).
4. Mantener las migraciones (O08, S01, S03, S06, S07, S09) postergadas hasta autorización expresa.

Los 26 requisitos de decisión empresarial, las guardas de Compras (R12) y A+B1 **NO APROBADO** permanecen como estaban; este informe no los modifica.
