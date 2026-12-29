# NOVALVION · Operaciones ACEL-2027 · Bloque 04

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE** (MariaDB real 10.11 + CI). **No PROBADO por humanos** en Operaciones. A+B1 sigue **NO APROBADO**. Sin datos reales ni FEL real.

## 1. P0 — Integridad del seguimiento
| Hallazgo | Corrección | Prueba (MariaDB real) |
|---|---|---|
| Un viaje aprobado cuya factura pertenece a una entidad **fuera del alcance** del usuario figuraba como «aprobado sin facturar» (falso indicador) | Nueva etapa `FACTURA_FUERA_ALCANCE`: se informa que existe factura en entidad no visible, **sin revelar** número, monto ni identificador; no cuenta como pendiente | `aprobadosSinFacturar = 0`, `facturaFueraAlcance = N`, número/factura nulos, indicador del Centro de control en 0 con nota; con ambas entidades la factura sí se ve |
| Sumas de facturas de entidades fuera del alcance en el seguimiento | Subconsulta restringida a las entidades del usuario (Bloque 03) | idem |
| Saldos leídos como históricos | Texto explícito en pantalla (`seg-nota-saldos`) y columnas CSV renombradas: «Saldo de cartera **vigente a la fecha de consulta**»; el corte solo define tramos de antigüedad | CSV y pantalla coherentes |
| Facturas con viajes de otros períodos | Se informan completas y marcadas (columnas «Facturas con viajes de otros períodos» y total) | prueba de CSV |
| CSV | Nuevas columnas: facturados fuera de alcance, saldo de factura, anticipos, notas, compensaciones | prueba de coherencia pantalla = CSV = Centro de control |

## 2. P1 — Recorrido de 12 pasos (auditoría con pruebas)
Cobertura verificada contra la base real mediante la API de Programación y los servicios existentes (sin registros ni motores paralelos):
1. Planificación/solicitudes y 3. programación de viajes: creación con unidad y piloto propios; ruta del cliente.
4. Asignación: unidad solapada → **409 sin registro**; ventana no solapada → OK; ventana liberada por cancelación → reutilizable.
5–6. Reprogramación a día libre OK; a ventana ocupada → 409; cancelación con motivo; **viaje cancelado/cerrado no se edita ni cierra**.
7. Cierre del servicio → aparece como `SIN_REPORTAR`.
8–9. Incorporación al reporte semanal (BORRADOR → `EN_BORRADOR`); **cancelado no entra**; **incorporación duplicada rechazada**.
10–12. Facturación, CxC y cobros: cubiertos por las pruebas de los Bloques 02–03 (cobros total/parcial/revertido, conciliación).
Contadores del período: planificados 3, cancelados 1, ejecutados 1, pendientes de ejecución 1; excepciones = solo el cerrado sin reportar.

### Hallazgos reales (no corregidos: fuera de alcance o decisión de dirección)
- **H1 · Esquema consolidado incompleto para viajes «Propio» con piloto.** Programar un viaje propio falla con error de base (`Unknown column tp.id_empleado`, luego `tms_plan_pilotos_adicionales` inexistente) porque el esquema consolidado no incluye `sql/migrate-2026-08-fase0-tms-personal-empleado.sql` ni `sql/migrate-2026-09-tms-plan-pilotos-adicionales.sql`. **Afecta también el laboratorio de Walter (`791eec50`)**: programar un viaje Propio desde la interfaz fallará; los viajes sintéticos cargados se insertan directamente y no se ven afectados. Para un candidato futuro hay que incluirlas en el instalador consolidado (decisión de dirección: no se modificó el candidato congelado). En la prueba se aplican al laboratorio descartable.
- **H2 · Un viaje sin entidad fiscal asignada es invisible en el seguimiento** (incluido el cancelado). Es coherente con el modelo (se clasifica desde la pantalla), pero el usuario debe asignar entidad antes de esperar verlo.
- **H3 · Sin regla aprobada** para distribuir cobros entre viajes de una factura multiviaje; la cartera del Centro de control está limitada a la cohorte (Bloque 03).
- Programación rechaza fechas pasadas y edición «En ruta»: reglas existentes, no se alteran.

## 3. P2 — Simulación de semana y guía de homologación humana
**Datos sintéticos:** empresa QA (id 1), semana 2027-01-04/08, cliente sintético, unidad `P-B4-001`, piloto «Piloto B4», 3 viajes: A (se cierra), B (se cancela), C (queda pendiente), más un viaje que intenta solaparse. Resultado esperado: ver §2 (conteos y 409).
**Carga reproducible en un candidato nuevo y aislado:** `instalar-candidato.ps1 -ConDatos` (ver `docs/MIL-ACEL/aceptacion-homologacion/CARGA-DATOS-SINTETICOS-WINDOWS.md`), que ya incluye usuarios por rol y 12 viajes.
**Guía humana por perfil** (usuarios sintéticos de esa carga; contraseñas en el archivo de secretos):
| Perfil | Usuario | Prueba |
|---|---|---|
| Operaciones | `operaciones_qa` | Programar viaje con unidad (ver H1 en el candidato actual), intentar solape → mensaje 409, reprogramar, cancelar, cerrar |
| Contador/Facturación | `u91`, `facturacion_qa` | Asignar entidad fiscal a viajes, revisar `SIN_REPORTAR`, incorporar a reporte, aprobar |
| Autorizador | `u92`/`u94` | Aprobar reporte; confirmar que un viaje con factura en entidad no visible aparece como «Facturado en una entidad fuera de su alcance» y no como pendiente |
| Sin permiso / otra empresa | `u93`, `u98` | Verificar que no ven montos sin `ver_tarifas` ni datos de QA |
| Admin | `admin_qa` | Control del Centro de control y descarga CSV; comparar con pantalla |
Criterios: nada se declara aprobado sin evidencia humana; anotar diferencias.

## 4. P3 — Dependencias (`npm audit`)
Ver `docs/novalvion/NOVALVION-BLOQUE-04-DEPENDENCIAS.md` y la rama independiente allí indicada.

## 5. Verificación
`tsc --noEmit` limpio; recorridos consolidados contra MariaDB 10.11 real: 122 pasan, 3 omitidas (incluye P0 negativo y semana laboral). **Pendiente:** Playwright específico de Bloque 04 (no se añadieron checks, por lo que el guion no cambia), pruebas humanas, capacidad de producción.
