# MIL-CONSOL-11 — Cierre funcional, interfaces y nuevas funcionalidades

Rama `claude/milenium-consolidacion-lab`. Todo es **laboratorio**: sin merge a main, sin despliegue, sin migración real, sin FEL real, sin datos ni credenciales productivas.
A+B1 sigue **NO APROBADO**. Las políticas D-01…D-07 siguen siendo preliminares NO formales.

## Resumen por bloque

| Bloque | Entregable | Backend | Interfaz | Recorrido completo | Integración efectiva | Homologación de negocio |
|---|---|---|---|---|---|---|
| A · A09 | Pantalla «Cuentas por rol» (estado, pendientes, cuentas imputables válidas, autorización independiente, historial) | Sí | Sí | Sí (Playwright) | No | No |
| A · B14 | Pantalla «Ajustes contables» (líneas, cuadre, motivo/respaldo, autorización, ejecución, reverso por contra-asiento) | Sí | Sí | Sí | No | No (tipos sintéticos) |
| A · I03 | Pantalla «Adjuntos financieros» (carga, descarga verificada, historial) | Sí | Sí | Sí | No | No |
| A · A15 | Autorización ligada al contenido emitida por la segunda persona desde su sesión, de un solo uso, consumida en la transacción | Sí | Sí | Sí | No | No |
| B · D05 | Sección Playwright contado y crédito de punta a punta | — | — | Sí | No | No |
| C · D11 | Reconciliación manual/programable (planificador externo), exclusión concurrente, lotes, historial, inciertos | Sí | Sí | Sí | No (solo proveedor simulado) | No |
| C · D12 | Pantalla de numeraciones fiscales simuladas (solo lectura) | Sí | Sí | Sí | No | No (sin política de correlativo) |
| D · G14 | Proyección informativa de flujo de efectivo (API, pantalla, Excel) | Sí | Sí | Sí | No | No |
| E · G11 | Importación CSV/Excel con mapeo explícito (API, pantalla) | Sí | Sí | Sí | No | No (formatos reales sin homologar) |

## Qué se implementó

**A09/B14/I03/A15.** Tabla `cont_autorizaciones_contenido_lab`: la segunda persona emite desde su propia sesión una autorización ligada a la huella del contenido; el servidor deriva al autorizador del registro, se consume una sola vez dentro de la transacción de la operación y el cliente ya no puede enviar `autorizadoPor` (400). Las pantallas reutilizan las APIs de 10B y conservan B1, cuentas de control, período abierto y autorización independiente. No se agregó revocación de roles (el contrato solo sustituye).

**D05.** Sección Playwright «D05 contado y crédito»: condición → emisión → vencimiento (emisión + 30 días) → proyección de flujo → cobro parcial (420) → cobro del saldo (700) → extracto importado → conciliación automática → Mayor; y en contado, condición → emisión → confirmación bancaria **solo como evidencia** → cobro (único escritor del ingreso y del asiento). Incluye idempotencia, sobrecobro y aislamiento por empresa.

**D11/D12.** `reconciliarPendientes` solo CONSULTA (nunca reenvía). Ejecución con arrendamiento (exclusión de ejecuciones concurrentes), lotes acotados, estados, historial insert-only, recuperación tras interrupción, consulta de inciertos y recuperación de XML faltante, por empresa/entidad, solo con proveedor SIMULADO (`FEL_ANULACION_SIMULADA=LABORATORIO`, nunca INFILE). No hay planificador interno: un planificador externo invoca `POST …/reconciliacion/planificada`. D12 muestra series, rangos y huecos observados; no inventa política de correlativo.

**G14.** `proyeccionFlujoLab`: saldo bancario acreditado inicial (cuentas sin extracto se listan aparte y no se proyecta saldo), cobros esperados por vencimiento acreditado, obligaciones CxP por vencimiento, pagos programados AUTORIZADOS (se descuentan de la obligación, nunca se duplican), cheques/depósitos/egresos en tránsito, atrasados y posteriores en columnas aparte, documentos sin vencimiento aparte (excluidos del saldo proyectado), una proyección por moneda. Semanal o mensual, Excel. Informativa: no genera asientos, cobros ni desembolsos.

**G11.** Importación CSV (delimitador explícito) y Excel (.xlsx) con mapeo explícito de columnas (por encabezado o número), formato de fecha y separador decimal explícitos, monto con signo o débito/crédito, saldo opcional. Vista previa sin efectos; rechazos por fila con motivo; duplicados en archivo y contra extractos ya importados; hash SHA-256 del archivo (idempotente, incluso con otro nombre); todo o nada; límite 2 MB / 5,000 filas. Importar solo crea el extracto y sus líneas: no toca movimientos bancarios, no concilia y no genera asientos. Solo archivos sintéticos.

## Pruebas realizadas (resultado local)

- `tsc --noEmit` limpio; ESLint limpio en los archivos tocados.
- Suite consolidada MariaDB 10.11: 50 pasan + 1 omitida (R08 apagada por defecto), incluidas las pruebas nuevas «A15/A09/B14», «G14» y «G11».
- `fel3.db.test.ts` (D11) 9/9; guardas `dominio.test.ts`, `sin-fel-fase1.test.ts`, `cobros.test.ts` y `reportes.test.ts` sin cambios y verdes.
- Instalador consolidado: todos los SQL nuevos se aplican (`tes-extracto-importacion-lab.sql`, `fel-reconciliacion-laboratorio.sql`, `mil-autorizaciones-contenido-lab.sql`).
- Playwright: **solo corre en GitHub Actions** (no se puede ejecutar localmente). Ver estado de CI abajo.

## Controles transversales (Bloque F)

Cubiertos por pruebas de las funciones nuevas: aislamiento por empresa/entidad (consulta ajena vacía o denegada; operación directa sobre objeto ajeno rechazada sin efectos), usuario sin permiso (403), idempotencia (clave/hash), concurrencia (G11: tres importaciones simultáneas → un extracto; D11: una ejecución activa), rollback (todo o nada), montos exactos (aritmética en centavos/Decimal), orden de bloqueos documentado, sin efectos parciales y sin asientos por consultas/importaciones. **No se probó** de forma específica la revocación de permisos a mitad de una sesión larga más allá de la verificación B1 por solicitud.

## Matriz

Cobertura 148/195 = **75.9 %** (antes 146/195 = 74.9 %). G14 6→3 y G11 10→3; evidencia sin cambio de clase en A09, B14, I03, A15, D05, D11, D12. Criterios sin cambios. Clase 1 (completa y verificada): sin cambios.

## Pendientes reales y bloqueos

- Política de proyección de flujo con Tesorería («disponible», tratamiento de atrasados).
- Formatos reales de extracto por banco (muestras anonimizadas); el mapeo explícito no los homologa.
- Revocación de roles A09 (el contrato solo sustituye); lista definitiva de tipos de ajuste B14.
- Política de correlativo fiscal (D12); proveedor fiscal real para D11 (nada probado contra INFILE).
- Nota de débito de proveedor, IVA/retenciones y compensaciones: sin política contable.
- D20 (borradores desde Reportes Semanales): no se reclasificó; sin evidencia nueva que lo justifique.
- Planificador externo para D11 programada (no hay scheduler interno).
- Flake previo de CI en la sección E13 (carga del servidor de desarrollo); se agregó tolerancia, no es causa raíz resuelta.

## Estado de CI (SHA publicado 21037ab5 al cerrar)

- Verdes en todas las ejecuciones recientes: suite completa, instalación consolidada, tesorería MariaDB, CxP MariaDB, facturación fiscal MariaDB (incluye D11), tesorería navegador, facturación F7 navegador, MIL-ACEL CxC.
- **`navegador-consolidado` NO está verde.** Falla de forma intermitente y en puntos distintos de secciones anteriores a MIL-CONSOL-11 (Tránsitos, movimientos, E13, llamadas HTTP tempranas) con errores del servidor de desarrollo («Unexpected end of JSON input», manifiestos vacíos, `ECONNRESET`, navegación abortada). Se intentó mitigar (esperas, reintentos sin repetir escrituras, memoria de Node, calentamiento previo de cada pantalla nueva, mantenimiento de rutas calentadas), sin lograr una corrida completa.
- Por ello las secciones Playwright nuevas (A09/B14/I03, D11/D12, G14, G11, D05) **no están verificadas en CI**; solo lo están sus pruebas MariaDB. Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en MariaDB; PROBADO en navegador: pendiente.
- Siguiente paso recomendado: estabilizar el servidor de desarrollo del job (p. ej. separar las secciones nuevas en un job propio o reiniciar Next entre bloques) antes de dar por probadas las pantallas.
