# MIL-CONT-05B — contabilidad general: validación y límites

Base `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf`. La implementación reutiliza el catálogo, captura manual y reportes existentes. El Diario, Mayor y balance de comprobación consultan asientos registrados, con límites de empresa, entidad y fechas o período. Mayor y balance calculan saldo anterior desde la historia existente: no equivale a una apertura formal ni regulariza ingresos y gastos al cambiar de ejercicio. Véase [C3C4](CONTABILIDAD-C3C4-SALDOS.md) y [captura C3A](CONTABILIDAD-C3A-CAPTURA.md).

El cálculo en centavos rechazaba importes con más de dos decimales mediante truncamiento silencioso; ahora los rechaza. La pantalla formatea enteros grandes sin conversión a punto flotante. Las exportaciones guardan como texto los importes con más de 15 cifras significativas para preservar centavos e incorporan una advertencia visible de que SUMA puede excluirlos; tales celdas requieren tratamiento controlado y conciliación para operar en Excel. La transacción de lectura descarta la conexión ante inicio o commit incierto y cuando falla rollback; solo la libera tras commit o rollback confirmados. Estos cambios no generan asientos ni cambian políticas de apertura o clasificación.

Las fuentes consultadas no acreditan un balance general y estado de resultados completos y homologados con Milenium. La clasificación, agrupación, regularización, criterios de cierre, apertura y presentación requieren ratificación de Contabilidad. No se producen estados financieros inventados ni se presentan el balance de comprobación o saldos históricos como estados financieros aprobados. La homologación de los importes, filtros, plan de cuentas, períodos, saldos iniciales y reportes requiere casos representativos y fuentes autorizadas de Milenium.

## Observaciones registradas para futuro piloto CxP, no alcance de 05B

- **F05A-01:** el ensayo de respuesta perdida confirma el commit antes de lanzar una excepción; faltan interrupción real de conexión durante commit, recuperación idempotente y tratamiento seguro de conexiones con estado incierto.
- **F05A-02:** el recorrido positivo usó Admin; falta flujo completo con usuario de Contabilidad y permisos específicos para lectura, registro, pagos y reversos, con aislamiento entre empresas y entidades conforme a política autorizada.
- **F05A-03:** el diagnóstico estructural de solo lectura no es preflight definitivo; requiere comparación exacta de motores, columnas, índices, claves foráneas, CHECK, triggers, privilegios y visibilidad. Un resultado vacío no equivale a conformidad.

Las pruebas y capturas usan datos sintéticos en GitHub Actions. Su éxito no acredita instalación, configuración ni equivalencia productiva. Las ramas previas permanecen intactas; no hay contabilización automática, cambios de permisos, migraciones ni SQL productivo en esta fase.
