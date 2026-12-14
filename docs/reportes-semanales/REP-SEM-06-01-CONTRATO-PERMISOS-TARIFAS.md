# REP-SEM-06-01 — Contrato de permisos de tarifas (para Milenium)

Estado: **propuesto, sin integrar**. Este documento NO modifica ramas de Codex ni PriceSmart. Extiende `REP-SEM-05-01-CONTRATO-AUTORIZACION-FISCAL.md`.

## Acciones nuevas del puerto `PuertoAutorizacionRepSem`

| Acción | Qué habilita | Nivel mínimo |
|---|---|---|
| `ver_tarifas` | Consultar tarifas, vigencias, historial (los montos son información comercial/fiscal) | 1 |
| `gestionar_tarifas` | Crear, reemplazar y cerrar tarifas | 2 |
| `adoptar_tarifas` | Ver la vista previa de Programación y adoptar tarifas (individual o masivo) | 3 |
| `exportar_reportes` / `configurar_plantillas` | F5: ver `REP-SEM-07-02` (exportar a Excel y configurar columnas/formato por cliente) | Permiso EXPRESO + `ver_tarifas` |
| `ajustar_montos` | Ajustes manuales autorizados de las líneas del reporte: monto, cortesía (cero), revertir, corregir km/tamaño, confirmar moneda | Autorización EXPRESA (`ajustesEconomicos`), independiente del nivel; exige además nivel ≥ 1 |

Reglas que el proveedor real (Milenium) debe respetar:

1. **Permiso explícito por nivel.** `gestionar_borradores` NO implica ningún acceso a tarifas. Sin nivel de tarifas el acceso es 0 (denegar por defecto). Cada nivel incluye los inferiores.
2. **Autorización fiscal individual** vigente y no revocada, igual que el resto de acciones.
3. **Solo lectura**: una concesión de solo lectura puede `ver_tarifas` pero se le deniega `gestionar_tarifas` y `adoptar_tarifas` con `SOLO_LECTURA`.
4. **Entidades — el catálogo es POR CLIENTE** (ver `REP-SEM-06-03`): el resultado `permitido` debe devolver `entidadIds` no vacío y el servicio exige autorización sobre **TODAS** las entidades vinculadas a plantillas BORRADOR/VIGENTE del cliente. Si el usuario solo está autorizado para una de dos, no hay acceso económico (404, sin revelar existencia) en consulta, alta, reemplazo, cierre, historial, vista previa, adopción, replay ni economía de los reportes.
5. **Montos solo con `ver_tarifas`**: `gestionar_tarifas`/`adoptar_tarifas` sin `ver_tarifas` operan pero las respuestas no incluyen montos; el detalle del reporte devuelve `monto: null` sin `ver_tarifas` sobre la entidad del reporte; la economía y su historial exigen `ver_reportes` + `ver_tarifas`; calcular exige `gestionar_borradores` + `gestionar_tarifas`; ajustar exige `gestionar_borradores` + `ajustar_montos`.
6. **IVA (D3)**: la configuración de IVA por cliente/plantilla será una autorización de **Contabilidad** (F4c); aquí NO se asume incluido ni agregado. Pendiente de decisión comercial.
7. **Diferencias y cortesías (D5/D6)**: usan `ajustar_montos` (motivo obligatorio, historial con valor anterior/nuevo y usuario). Una cortesía es siempre una acción expresa; un monto en cero no se admite como ajuste común.

## Formato del puerto sintético de laboratorio

`usuario:empresa:entidades(|):permiso:fiscal[:L][:T1|:T2|:T3][:A][:E][:P]` — `T` = nivel de tarifas; `A` = ajustes económicos autorizados; `E` = exportar reportes y `P` = configurar plantillas de exportación (F5, ver `REP-SEM-07-02`). Solo para laboratorio (`REP_SEM_LABORATORIO=SI` + token); producción sigue bloqueada (`NO_INTEGRADO`).

## Pendiente con Milenium

- Mapeo de los tres niveles a roles/permisos reales de Contabilidad.
- Mapear `ajustar_montos` (¿Contabilidad? ¿Gerencia?) y si la cortesía requiere un segundo aprobador.
- Definir quién autoriza la adopción masiva (hoy `autorizado_por` = el actor con nivel 3).

## Actualización F6 (REP-SEM-08)
Sufijos adicionales del puerto sintético, en este orden tras `[:A][:E][:P]`: `:W` enviar a revisión, `:R` revisar/devolver, `:V` aprobar, `:N` anular aprobados, `:J` autorizar ajustes, `:C` configurar política (administrativa; no requiere nivel de tarifas). Todos, salvo `:C`, exigen `ver_tarifas` ≥ 1 y no solo-lectura. Ninguno se infiere de otro.
