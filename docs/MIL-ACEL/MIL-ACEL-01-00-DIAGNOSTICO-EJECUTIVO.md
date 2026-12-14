# MIL-ACEL-01-00 — Diagnóstico ejecutivo

Fecha de corte: 2026-12-14. Auditoría de solo lectura, sin tocar `main`, la rama de Codex, PriceSmart, PR #719 ni ninguna base de datos real.
Índice: [01 Inventario de Milenium](MIL-ACEL-01-01-INVENTARIO-FUNCIONAL-MILENIUM.md) · [02 Matriz](MIL-ACEL-01-02-MATRIZ-COBERTURA-NOVALVION.md) (+ [CSV](MIL-ACEL-01-02-MATRIZ-COBERTURA.csv) / [XLSX](MIL-ACEL-01-02-MATRIZ-COBERTURA.xlsx)) · [03 Codex](MIL-ACEL-01-03-AUDITORIA-CODEX.md) · [04 Faltantes y omitidas](MIL-ACEL-01-04-FUNCIONALIDADES-FALTANTES-Y-OMITIDAS.md) · [05 Plan](MIL-ACEL-01-05-PLAN-ACELERADO-DICIEMBRE.md) · [06 Distribución](MIL-ACEL-01-06-DISTRIBUCION-CLAUDE-CODEX.md) · [07 Migración](MIL-ACEL-01-07-PLAN-MIGRACION-MILENIUM.md) · [08 Contabilidad](MIL-ACEL-01-08-INFORMACION-REQUERIDA-CONTABILIDAD.md) · [09 Criterios](MIL-ACEL-01-09-CRITERIOS-PUESTA-EN-PRODUCCION.md).

## Veredicto

**Comenzar enero de 2027 usando NOVALVION como sistema contable, financiero y administrativo principal de todas las empresas no es viable de forma segura.** La matriz identifica 194 funcionalidades aplicables; solo 24 (12 %) están implementadas y verificadas técnicamente, y quedan **759 días-persona de trabajo abierto, 424 de ellos indispensables para el arranque (P0)**. Las 12 jornadas hábiles que quedan de diciembre no alcanzan ni con dos agentes en paralelo (ver [05](MIL-ACEL-01-05-PLAN-ACELERADO-DICIEMBRE.md)). Además, la ruta crítica depende de insumos externos que ningún agente puede acelerar: credenciales y documentación de INFILE, decisiones de Contabilidad y ensayos de migración.

No es un juicio sobre la calidad del trabajo existente: el código que existe es en su mayoría sólido y bien probado. Es un problema de **cobertura** (lo que falta) y de **cierre de recorridos** (lo que está a medias). El documento [05](MIL-ACEL-01-05-PLAN-ACELERADO-DICIEMBRE.md) presenta alternativas seguras que requieren tu autorización; no reduje el alcance por mi cuenta.

## Respuestas directas

**¿Qué tenemos actualmente?** `main` está en `8266dac0` (sin cambios desde el 3 de diciembre). La rama de Codex (`f9a46189`) lleva 147 commits y 352 archivos más (+11 893 líneas, de las cuales unas 3 260 son pruebas). Hay contabilidad general básica (catálogo, partidas manuales, Diario, Mayor, balance de comprobación, calendario y control de períodos), CxP manual con pagos e ISR, CxC con cobros multifactura, catálogo bancario y Mayor bancario de solo lectura, facturación interna con borradores, modelo FEL con proveedor simulado, Reportes Semanales F1–F6 (en rama propia), y laboratorios de importación, estados financieros provisionales y conciliación.

**¿Qué funciona realmente?** Verificado por mí en la rama de Codex: `tsc --noEmit` compila sin errores; 2 305 pruebas unitarias sin base de datos pasan. Verificado en GitHub Actions: los seis workflows de Codex pasan en verde sobre `f9a46189` (MariaDB 11.8.9 con datos sintéticos). **No verificado**: nada de esto se ha probado con datos ni usuarios reales, ni hay recorrido de punta a punta compra→pago→banco→partida ni servicio→factura→cobro→partida (los asientos automáticos no existen todavía).

**¿Qué desarrolló Codex?** Principalmente integración contable de CxP/CxC (MIL-CONT-02 a 05), laboratorios sintéticos, y desde el 10 de diciembre un bloque grande de **autorización fiscal por entidad (B1) y un helper transaccional** para viajes, facturas y reportes. Detalle en [03](MIL-ACEL-01-03-AUDITORIA-CODEX.md).

**¿Qué no contempló Codex?** Diez funcionalidades de Milenium que ningún plan menciona (clase 7): libros de IVA y archivo ASISTE LIBROS, límite de crédito, cheques recibidos y posfechados, facturación recurrente, centros de costo contables, conservación de XML FEL históricos, entre otras. También omitió medir el uso real de módulos (activos fijos, inventarios, presupuestos) y la lista de reportes personalizados de Contabilidad (hay 317 + 447 definiciones en el diccionario de Milenium). Ver [04](MIL-ACEL-01-04-FUNCIONALIDADES-FALTANTES-Y-OMITIDAS.md).

**¿Qué nos falta desarrollar?** 78 funcionalidades sin desarrollar o solo diseñadas (clases 5, 6 y 7). Las más pesadas: **FEL real con INFILE** (hoy solo existe el proveedor simulado), asientos automáticos para cada evento económico, contra-asientos y reversos, cierre anual y apertura, conciliación bancaria persistente, **cheques, chequeras y vouchers** (propuesta MIL-TES-01 lista), libros de IVA, y las rutas de migración.

**¿Qué debemos integrar?** Facturación de viajes con la atribución fiscal (hoy `viajes-pendientes` responde 503 a propósito), Compras→CxP (503 hasta resolver la autorización por entidad), CxC y CxP con Tesorería y con el núcleo contable, Reportes Semanales con el proveedor fiscal real, y los módulos operativos (fondos, viáticos, combustibles, canecas) cuando se decida qué genera partidas.

**¿Qué necesitamos migrar?** Catálogo (658 cuentas), clientes, proveedores, saldos 2027, cartera y obligaciones abiertas, cheques en tránsito, saldos bancarios, y conservar como archivo consultable los XML/PDF certificados (el historial FEL `f61` es el único respaldo local de lo certificado) y las partidas históricas (196 mil líneas solo en KT). Ver [07](MIL-ACEL-01-07-PLAN-MIGRACION-MILENIUM.md).

**¿Qué decisiones empresariales faltan?** 19 funcionalidades esperan una decisión (clase 8) y 21 esperan evidencia (clase 10). Las que bloquean el arranque: política de segregación de funciones, IVA y redondeo en ventas, estados financieros aprobados, numeración de pólizas y vouchers, uso de USD y tipo de cambio, rol de SKAS frente al módulo de planillas de NOVALVION, autorización por entidad (#555), y fecha y modalidad de corte. Ver [08](MIL-ACEL-01-08-INFORMACION-REQUERIDA-CONTABILIDAD.md).

**¿Cuánto esfuerzo queda?** 759 días-persona abiertos según mi estimación (±50 %, ver método en [02](MIL-ACEL-01-02-MATRIZ-COBERTURA-NOVALVION.md)): 424 P0, 194 P1, 119 P2, 22 P3. Por responsable en P0: Claude 220, Codex 119, Contabilidad 62, Administración 12, TI 11.

**¿Cómo podemos acelerar?** (1) Dividir por módulos completos con contratos y propiedad exclusiva de archivos ([06](MIL-ACEL-01-06-DISTRIBUCION-CLAUDE-CODEX.md)); (2) una rama de integración con **toda** la batería de pruebas, no subconjuntos; (3) congelar el alcance de B1 y entregar recorridos verticales completos en lugar de checkpoints; (4) abrir ya, en paralelo, los trámites externos (INFILE, muestras de cheques, formatos de SKAS y de extractos, lista de reportes); (5) que Contabilidad responda las preguntas de [08](MIL-ACEL-01-08-INFORMACION-REQUERIDA-CONTABILIDAD.md) esta semana.

**¿Qué impediría abandonar Milenium?** Ruta crítica: FEL real y certificación en producción; asientos automáticos con cierre y apertura 2026→2027; libros de IVA y ASISTE LIBROS; estados financieros homologados; migración ensayada con cuadre a centavo; cierre del bloque de autorización fiscal; copias de seguridad recuperables; aceptación de Contabilidad y Administración. Ver [09](MIL-ACEL-01-09-CRITERIOS-PUESTA-EN-PRODUCCION.md).

## Hallazgos que requieren atención inmediata

1. **46 pruebas unitarias de Facturación fallan en la rama de Codex y pasan en `main`** (ver [03](MIL-ACEL-01-03-AUDITORIA-CODEX.md) §3). Ningún workflow de CI las ejecuta, por lo que el verde de Codex no las cubre. Es una regresión causada por los cambios de autorización fiscal, no por pruebas defectuosas heredadas (en `main` solo fallan 2 pruebas de Compras ya existentes).
2. **El proceso de ingresos está cerrado a propósito**: la selección de viajes facturables responde 503 hasta resolver la atribución fiscal. Hoy NOVALVION no puede facturar viajes.
3. **El FEL real no existe**: la emisión actual solo cambia el estado interno y asigna un número interno; no certifica ante la SAT. Cualquier uso fiscal requiere el proveedor INFILE.
4. **Seguridad heredada de Milenium**: según la auditoría anterior, hay credenciales FEL en texto claro dentro de la carpeta compartida de Milenium y una copia completa en una estación. No lo repito aquí con detalle; sigue pendiente la rotación de llaves.
5. **Varias reglas contables siguen sin definirse** y bloquean el diseño de asientos (ver clase 8 en la matriz).

## Cómo leer los números

La matriz parte de tu lista de áreas (A–R) más migración (S). Cada fila se clasificó con la evidencia citada y cada ruta de código citada se verificó que exista (el generador falla si no). **Limitación principal:** no tengo acceso directo a Milenium; la evidencia de lo que hace proviene de la auditoría estática previa (sin código fuente) y de documentos de calibración. Las 194 funcionalidades **no son el inventario completo de pantallas de Milenium**: la auditoría registra, p. ej., 43 opciones de menú de Contabilidad, 29 de Bancos, 39 de Facturación, 31 de CxC, 23 de CxP y 20 de Utilitarios, y esa lista de opciones no está en el repositorio. Pedirla está en [08](MIL-ACEL-01-08-INFORMACION-REQUERIDA-CONTABILIDAD.md); hasta tenerla, el denominador puede crecer.
