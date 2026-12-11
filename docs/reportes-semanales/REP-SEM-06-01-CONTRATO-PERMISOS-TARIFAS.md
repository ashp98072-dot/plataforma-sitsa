# REP-SEM-06-01 — Contrato de permisos de tarifas (para Milenium)

Estado: **propuesto, sin integrar**. Este documento NO modifica ramas de Codex ni PriceSmart. Extiende `REP-SEM-05-01-CONTRATO-AUTORIZACION-FISCAL.md`.

## Acciones nuevas del puerto `PuertoAutorizacionRepSem`

| Acción | Qué habilita | Nivel mínimo |
|---|---|---|
| `ver_tarifas` | Consultar tarifas, vigencias, historial (los montos son información comercial/fiscal) | 1 |
| `gestionar_tarifas` | Crear, reemplazar y cerrar tarifas | 2 |
| `adoptar_tarifas` | Ver la vista previa de Programación y adoptar tarifas (individual o masivo) | 3 |

Reglas que el proveedor real (Milenium) debe respetar:

1. **Permiso explícito por nivel.** `gestionar_borradores` NO implica ningún acceso a tarifas. Sin nivel de tarifas el acceso es 0 (denegar por defecto). Cada nivel incluye los inferiores.
2. **Autorización fiscal individual** vigente y no revocada, igual que el resto de acciones.
3. **Solo lectura**: una concesión de solo lectura puede `ver_tarifas` pero se le deniega `gestionar_tarifas` y `adoptar_tarifas` con `SOLO_LECTURA`.
4. **Entidades**: el resultado `permitido` debe devolver `entidadIds` no vacío; el servicio exige que el cliente tenga una plantilla BORRADOR/VIGENTE con alguna de esas entidades (si no, 404, sin revelar existencia).
5. **IVA (D3)**: la configuración de IVA por cliente/plantilla será una autorización de **Contabilidad** (F4c); aquí NO se asume incluido ni agregado. Pendiente de decisión comercial.
6. **Aprobación de diferencias y cortesías (D5/D6)**: requerirán una acción propia (F4c), no incluida en este contrato.

## Formato del puerto sintético de laboratorio

`usuario:empresa:entidades(|):permiso:fiscal[:L][:T1|:T2|:T3]` — `T` = nivel de tarifas. Solo para laboratorio (`REP_SEM_LABORATORIO=SI` + token); producción sigue bloqueada (`NO_INTEGRADO`).

## Pendiente con Milenium

- Mapeo de los tres niveles a roles/permisos reales de Contabilidad.
- Definir quién autoriza la adopción masiva (hoy `autorizado_por` = el actor con nivel 3).
