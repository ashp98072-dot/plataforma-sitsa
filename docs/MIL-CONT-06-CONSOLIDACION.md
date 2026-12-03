# MIL-CONT-06 — consolidación parcial y medición

Base fijada: `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf`. El árbol reúne los SHA auditados MIL-CONT-04 `34746f1898aa4055fc6fc03c7eab2a37258bc3a4`, 05A `3977879456f7b2fc066444b65cec349f15a39def`, 05B `99af40af04d3e7b5e8fd48ae328d63b60d5ce011` y 05C `1b62ca0c9db7b46ef4cb9ab6cd6cb3699665c8a0`. MIL-CONT-05 está incluido mediante 05A. No hubo conflictos de merge. 05D `70205d31ee365fd2a8d69d2ae493f4a620563c68` tiene CI aprobado, pero no consta dictamen independiente de ese SHA: queda fuera hasta que exista. El código CxC existente en main no debe confundirse con las correcciones de 05D.

El laboratorio de recepción permanece congelado y su DDL es candidato sintético; la conciliación bancaria también es un núcleo sintético sin persistencia productiva. Sus capturas no son una demostración operativa integrada. Los informes por fase y sus CI históricos acreditan únicamente el SHA y el alcance ensayados; los CI de esta rama se deben comprobar por separado. No se modificaron PriceSmart, las ramas auditadas ni sus laboratorios archivados.

## Matriz de avance: evidencia y dependencias

La importancia propuesta es alta (A) o media (M), sin ponderación numérica aprobada. «Código» indica presencia en el árbol, no instalación ni autorización productiva. Los ensayos históricos no acreditan equivalencia con Milenium. La situación del esquema real no se ha comprobado en esta fase.

| Capacidad requerida | Importancia | Código y pruebas disponibles | Integración, migración y trabajo pendiente |
| --- | --- | --- | --- |
| Catálogo, empresa y entidad fiscal | A | `src/lib/contabilidad/`, contratos y pruebas existentes. | Verificar catálogo real, entidades, segregación y autorización individual; migraciones y equivalencia sin acreditar aquí. |
| Partidas manuales y partida doble | A | `asientos.ts`, pruebas de captura y cuadre; 05B. | Validar cuentas y cortes con Contabilidad; no se autoriza contabilización automática. |
| Diario, Mayor y comprobación | A | `reportes/`, pruebas y navegador sintético de 05B. | Pendiente ejecución sobre el árbol consolidado y comparación con muestras aprobadas de Milenium. |
| Balance general y resultados | A | Balance de comprobación presente; 05B no acredita estados financieros definitivos. | Ratificar clasificación, cierre, presentación y homologación; no contar comprobación como balance general. |
| CxP y pagos | A | `cxp/`, 05A y pruebas sintéticas de saldos, ISR, concurrencia y reversos. | Registrar F05A-01 a 03: desconexión real en commit, usuario no Admin y preflight exacto. Pago administrativo no equivale a banco ni póliza. |
| CxC, ventas y cobros | A | Servicios existentes en main; 05D final se probó por separado. | Integración de 05D sujeta a auditoría; homologar vencimientos, notas, FEL y fuentes de saldos. No hay conexión FEL. |
| Bancos y conciliación | A | Catálogo y Mayor existentes; 05C ofrece comparación sintética. | La coincidencia no es conciliación; faltan contrato bancario, persistencia, permisos, confirmación y homologación. |
| Compras y recepción | A | Compras existente y laboratorio 04 bloqueado. | Permisos, base contractual y revocación requieren ratificación; sin escritura productiva ni puente automático a CxP. |
| Anticipos y desembolsos | A | Contratos y configuración parciales. | Definir contabilización, aplicación, reverso y conciliación sin facturas ficticias. |
| Períodos, cierres y aperturas | A | `periodos.ts`, diagnósticos y controles existentes. | No se acreditó cierre definitivo, apertura, migraciones aplicadas ni equivalencia. |
| Exportaciones y reportes fiscales | A | Exportaciones de reportes probadas en 05B; otros reportes requieren inventario puntual. | Homologar formatos, fiscales, datos y precisión; no asumir aceptación tributaria. |
| Saldos iniciales e históricos | A | Lecturas y documentación de migraciones. | Definir corte, fuentes, carga, conciliación por empresa y prevención de doble conteo. |
| Seguridad, auditoría y trazabilidad | A | Guardas y auditoría existentes; pruebas sintéticas por módulo. | Validar permisos efectivos y autorización fiscal, revocaciones, segregación, preflight y visibilidad real. |
| Integración contable de SKAS | M | Captura manual de partidas; importador reutilizable no acreditado en revisión anterior. | SKAS permanece independiente; investigar procedimiento y formatos autorizados sin conectarse ni asumir API. |

## Método de medición y límites

Para cada una de las cuatro métricas propuestas, el denominador debe ser la suma de pesos operativos aprobados de todas las capacidades realmente usadas. El numerador debe sumar peso × grado de cumplimiento acreditado por capacidad: desarrollo funcional, integración técnica, preparación productiva y equivalencia con Milenium se evalúan por separado. Un prototipo o documento no acredita funcionalidad productiva; una prueba aislada no acredita integración ni equivalencia. El área no verificable es la suma de los pesos sin evidencia suficiente dividida por el mismo denominador.

No es posible calcular porcentajes válidos: faltan el inventario operativo y pesos aprobados, las evidencias comparables de Milenium, el estado real de las migraciones y una validación integrada completa. Mostrar cualquier cifra única en este corte sería arbitrario. Para cerrar el denominador, Contabilidad y el propietario deben validar procesos, empresas, períodos, importancia, casos y criterios de aceptación; TI debe comprobar infraestructura y esquema mediante procedimiento autorizado.

## Secuencia y estimación

1. Solicitar auditoría del SHA final 05D; incorporarlo solo tras dictamen favorable y ejecutar nuevamente el CI sobre el árbol final.
2. Revisar resultados de los CI de 04 y 05A–05C en esta rama; después construir pruebas con una misma base sintética y un recorrido compartido entre módulos. Las suites históricas aisladas no demuestran integración transversal.
3. Completar pruebas de CxP pendientes y seguridad, sin depender de recepción; acordar autorización fiscal y homologación de datos.
4. Con Contabilidad y Tesorería definir cierre y apertura, estados financieros, conciliación bancaria, anticipos, excepciones y trazabilidad de cada efecto económico. Evaluar migraciones y recuperación antes de cualquier autorización productiva.
5. Acordar extracción y comparación con Milenium, saldos de apertura, operación paralela y aceptación por empresa; definir la integración contable futura de SKAS sin sustituirlo.

No hay estimación de esfuerzo fiable en horas o fechas: faltan reglas, cantidad de empresas y datos, alcance fiscal, acceso a muestras y criterios de aceptación. Descomponer y estimar tras esas decisiones; los trabajos de pruebas y correcciones independientes pueden iniciarse mientras se obtienen. No se autoriza merge a main, despliegue ni SQL productivo.
