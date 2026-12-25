# MIL-ACEL-CIERRE-10 — Congelamiento del candidato técnico a homologación

Rama `claude/milenium-consolidacion-lab`. **SHA funcional candidato: `e63bbc27`.** Los commits posteriores solo cambian documentación. Cobertura de la matriz sin reclasificar: 177/195 = 90,8 %. No se auditaron de nuevo los 195 requisitos.

## CI del SHA candidato
- «MIL integración amplia»: 14 de 15 jobs en verde. El único rojo es `historial-completo-compras`, **rojo por diseño** (24 desviaciones históricas de Compras sin ratificar, sin excepciones).
- «MIL-ACEL CxC»: 9/9 en verde.
- En verde, entre otros: los 5 grupos de `navegador-consolidado`, `rep-sem-integrado-navegador` (con las nuevas conciliaciones finales I31–I34), `respaldo-restauracion-r09` e `instalacion-consolidada`.
- Local: arnés consolidado 114 pasan y 3 omitidos, operaciones 21, `cierre-contable` y `cierre-operaciones-reales` 16, `cierre-periodos` y `cxp/pagos-tesoreria` 11 (con el perfil restringido), tsc sin errores.

## Qué incluye CIERRE-10
| Bloque | Estado | Evidencia |
|---|---|---|
| P0-A Expediente integral | IMPLEMENTADO y VERIFICADO TÉCNICAMENTE | Huella por componente: movimientos, balanza, estados, configuración y conciliaciones. Autorizaciones y actores persistidos. Invalidación con causas. Constancia auditada al cerrar el período. Pruebas deterministas: movimiento→cierre, cierre→movimiento, partida que cambia resultados sin tocar conciliaciones, cambio de configuración, rollback, revocación, reapertura e idempotencia. |
| P0-B Saldos al corte | IMPLEMENTADO y VERIFICADO TÉCNICAMENTE | Período cerrado = evidencia congelada, que los movimientos posteriores no invalidan. Reapertura con historial. Agregados filtrados a asientos Registrados. Los movimientos administrativos sin asiento posteriores al corte bloquean la reconstrucción de Cartera, Proveedores y Fondos. |
| P0-C Esquema incompleto | IMPLEMENTADO y VERIFICADO TÉCNICAMENTE | Tabla o columna obligatoria ausente = 409 `ESQUEMA_ACREDITACION_INCOMPLETO`. Solo el perfil restringido explícito lo tolera. |
| P1-A Pruebas de negocio | PARCIAL | F8 ampliado con conciliación final. Exportaciones paginadas con alcance declarado (probado en arnés y navegador). El cierre efectivo y la reapertura quedaron probados en el arnés con el escritor real de períodos; el recorrido de navegador del cierre acreditable queda pendiente. |
| P1-B Demostración | IMPLEMENTADO | `MIL-ACEL-CIERRE-10-DEMOSTRACION-CONTABILIDAD.md`. |

## Lista finita de pendientes
**Defectos técnicos:** ninguno conocido sin cubrir.

**Pruebas funcionales pendientes**
- Recorrido de navegador de canecas sobre el esquema real instalado (recepción, capas, salida FIFO sintética, costo, inventario y Mayor). Hoy está cubierto en el arnés de operaciones con las migraciones reales, pero no en pantalla.
- Opción «cierre acreditable» y estado del expediente en la interfaz de estados. HTTP y el escritor ya lo soportan; no hay control en pantalla.
- Cierre efectivo y reapertura acreditables en pantalla (hoy solo en el arnés).
- Exclusión mutua del cierre: se prueba con un candado retenido por otra transacción y con los dos órdenes secuenciales, no con una carrera libre.

**Decisiones de Contabilidad**
- Costeo FIFO de canecas como política (hoy es una alternativa sintética).
- Ratificar o corregir las 24 desviaciones históricas de Compras.
- Niveles definitivos de las políticas de autorización.
- Reglas definitivas de cierre y presentación de estados.
- Snapshots por fecha para Fondos, Cartera y Proveedores, que hoy bloquean con `SALDO_HISTORICO_NO_RECONSTRUIBLE`.

**Decisiones de Walter:** D15, autorización para USD (FACT-2 y FEL-2A sin tocar), y aprobación de la salida a homologación.

**Dependencias externas:** auditoría y aceptación técnica independiente de ChatGPT; certificador FEL real (fuera de alcance).

**Funcionalidades postergadas:** migraciones reales, extracción DBF, FEL real, merge a main, despliegue, RRHH, SKAS y PriceSmart.

## Actualización MIL-ACEL-CIERRE-11 (interfaces y recorridos de navegador)
SHA funcional: **`95af4be5`** (rama `claude/milenium-consolidacion-lab`). Los tres pendientes funcionales de CIERRE-10 quedan resueltos en laboratorio:

| Pendiente | Resultado | Evidencia |
|---|---|---|
| Opción «cierre acreditable» y estado del expediente en pantalla | IMPLEMENTADO y VERIFICADO TÉCNICAMENTE | Panel en Estados › Cierre: diferencia ordinario/acreditable, requisitos de autorización, conciliaciones de solo lectura, expediente (estado, huella, componentes, causas de invalidación, autorizaciones, reapertura). Un período **no** se muestra como acreditado solo por estar CERRADO: la acreditación exige evidencia íntegra y el vínculo del expediente con la revisión del cierre efectivo (`ACREDITADO`, `PENDIENTE_CIERRE_EFECTIVO`, `CERRADO_SIN_VINCULO`, `INVALIDADO`, `REAPERTURA_AUTORIZADA`, `EVIDENCIA_INCONSISTENTE`). |
| Cierre efectivo y reapertura en pantalla | VERIFICADO TÉCNICAMENTE (Playwright en CI) | Grupo `navegador-consolidado (cierre11)`, entidad sintética propia: generar expediente, conciliaciones, dos autorizaciones independientes desde sesiones distintas, cierre efectivo del período, consulta de estados y evidencia, reapertura autorizada con historial. Negativos: sin autorizaciones, autorización revocada, autorización reutilizada, permiso de operador revocado, período cerrado, expediente invalidado, otra empresa/entidad, cierre ordinario sin acreditación. |
| Canecas en navegador | VERIFICADO TÉCNICAMENTE (Playwright en CI) | Migraciones de canecas instaladas solo en la base desechable de CI (fase 1, costos, salidas FIFO, redistribución, catálogos, ventas). Recepción parcial → confirmación → capas → contabilización desde pantalla → salida FIFO (costo calculado de forma independiente) → costo de venta → conciliación inventario–Mayor → idempotencia sin doble contabilización → reverso del módulo y contable → aislamiento por empresa. FIFO sigue siendo una alternativa sintética pendiente de ratificación. |

**Cambios de código:** cálculo de `acreditacion` en el servidor; el cierre efectivo del período graba en su evidencia los expedientes acreditables vigentes; rutas de solo lectura de expedientes, conciliaciones y requisitos; validación de fechas inválidas como 400. Ninguna guarda, permiso ni prueba se debilitó; FACT-2 y FEL-2A intactas.

**Hallazgo de prueba:** el servidor de desarrollo puede recargar la página completa al compilar otra ruta; el recorrido reabre la pantalla y lo registra (`diagnosticos`/`reintentos`) en lugar de ocultarlo.

**CI:** ver el resultado final del SHA en el informe; el único rojo esperado es `historial-completo-compras` (por diseño). Pendientes de decisión, dependencias externas y alcance postergado: sin cambios respecto a la lista de CIERRE-10. Matriz 177/195 = 90,8 % sin reclasificar. A+B1: **NO APROBADO**.

## Estado
A+B1: **NO APROBADO**. Este candidato está IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio. **No** es PROBADO por Contabilidad ni APROBADO PARA PRODUCCIÓN.
