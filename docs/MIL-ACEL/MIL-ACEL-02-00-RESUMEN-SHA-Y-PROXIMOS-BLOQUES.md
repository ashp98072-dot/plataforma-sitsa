# MIL-ACEL-02 — Resumen, SHA incorporados y próximos bloques

Fecha: 2026-12-14. Rama de integración: **`claude/milenium-integracion-principal`** (publicada; sin merge a `main`; ramas originales intactas).

## 1. Componentes incorporados (SHA exactos)

| Componente | Rama original | SHA | Cómo entró |
|---|---|---|---|
| Base `main` (referencia, no incorporada como cambio) | `main` | `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf` | — |
| Avances de Codex (147 commits, B1, CxP, CxC, bancos, reportes) | `codex/milenium-integracion-consolidada` | `f9a4618972ca37ef48b53d9d6df065882712edbd` | Ancestro de la base |
| Diseño MIL-TES-01 | `claude/milenium-tesoreria` | `2a73bef1c314afa813aef6c0816bccbf728fe86b` | Ancestro de la base |
| Matriz y documentos MIL-ACEL-01 | `claude/mil-acel-01` | `cf13c4f165e310ed3b9d6de41d6db01b796dd651` | Base de la rama |
| Reportes Semanales (F1–F6 integrados con la fiscalidad de Codex) | `claude/reportes-integracion-milenium` | `09d12df0ae400dd7717c63184f8fb7668550eccd` (código `916ebed2`) | Merge sin conflictos → `eba7674e0f7fa40e2e082fed0e296d688b5e49fe` |
| Original de Reportes F6 | `claude/reportes-semanales-auditoria` | `593e12e9b726c18c382ce8e9dfb7c11b92fcfcea` | Sin cambios (su contenido ya está en la integración de Reportes) |
| Trabajo nuevo MIL-ACEL-02 (T1, permisos, CI amplio) | `claude/milenium-integracion-principal` | `5a4be099cb52c9d4f53c6d78d6f4fdee35aea339` + commit de documentos (ver rama) | Commits propios |

`tsc --noEmit` pasa en la integración (antes y después de T1). Codex no ha publicado nada nuevo desde `f9a46189` al momento de la integración.

## 2. Entregables MIL-ACEL-02 §9

| Entregable | Estado | Dónde |
|---|---|---|
| Rama de integración publicada | Hecho | `claude/milenium-integracion-principal` |
| SHA de componentes | Hecho | §1 |
| CI amplio sin eliminar workflows existentes | Hecho; corrida 49300369626 | `.github/workflows/mil-integracion-amplio.yml`, `scripts/ci/integracion/`, `ci/integracion/fallas-conocidas.tsv` |
| Estabilización: 48 fallas clasificadas | Hecho | [MIL-ACEL-02-01](MIL-ACEL-02-01-ESTABILIZACION-PRUEBAS.md) |
| Tesorería T1 funcional en laboratorio | Hecho (sin UI) | [MIL-ACEL-02-05](MIL-ACEL-02-05-TESORERIA-T1.md) |
| Pruebas en MariaDB 11.8.9 | Hecho en CI: Tesorería 28/28; local solo 10.11 | corrida 49300369626 |
| Recorrido de interfaz | **No** (T1 no tiene pantalla todavía) | bloque T1-UI |
| Contratos de coordinación con Codex | Hecho | [MIL-ACEL-02-02](MIL-ACEL-02-02-CONTRATOS-CODEX-Y-CONTABILIZACION.md) |
| Solicitud técnica para INFILE | Hecho (borrador listo para enviar) | [MIL-ACEL-02-03](MIL-ACEL-02-03-SOLICITUD-TECNICA-INFILE.md) |
| Decisiones de Contabilidad priorizadas | Hecho (DC-01…DC-20) | [MIL-ACEL-02-04](MIL-ACEL-02-04-DECISIONES-CONTABILIDAD-PRIORIZADAS.md) |
| Matriz actualizada | Hecho: 196 filas, hoja «Cambios» | `MIL-ACEL-01-02-MATRIZ-COBERTURA.csv/.xlsx` |
| Núcleo de contabilización automática | **Preparado, no implementado** (ver §4) | contrato en doc 02 §3 |

## 3. Matriz actualizada (solo avances demostrados)

Clases: 1 → 24 · 2 → 46 · 3 → 7 · 4 → 4 · 5 → 28 · 6 → 36 · 7 → 10 · 8 → 19 · 9 → 1 · 10 → 21 (196 filas; se añadió D25). Cambios: H01 y H02 pasan de «diseñada» a «implementada no integrada»; G01, H08, H09 y R12 avanzan a «parcial». **No pasó ninguna funcionalidad a clase 1** porque ninguna cuenta aún con interfaz, integración y validación de negocio. Esfuerzo abierto: 754,5 días-persona (P0 419,5).

**Sobre la recalibración de esfuerzo (tu observación):** hay un solo dato propio hasta ahora. Las filas que T1 cubre sumaban ≈ 13 días-persona en la estimación original (G01 3, H01 3, H02 3, H08 2, H09 2) y se construyeron, con pruebas y CI, en una sesión de trabajo; quedaron ≈ 4,5 días por UI, preflight y migración real. Eso sugiere que el desarrollo asistido reduce mucho el **código y las pruebas**, pero **no** reduce: esperas de INFILE, respuestas de Contabilidad, ensayos de cuadre con datos reales ni el periodo mensual de paralelo. No cambio el total global todavía; propongo recalibrar por tipo (código / externo / negocio) tras los próximos dos bloques, con datos medidos.

## 4. Núcleo de contabilización: por qué no escribí código nuevo

Descubrí que Codex ya tiene `cont_eventos` y `registrarEventoContableTx` (idempotencia, huella, asiento en la misma transacción), hoy atados a facturas y sin llamadores. Un segundo mecanismo duplicaría su servicio, que me pediste explícitamente evitar. Dejé el contrato común, las reglas sintéticas y las solicitudes concretas; **dependo de la decisión de Codex (a/b) para el origen generalizado**. Si prefieres que lo implemente yo, requiere una transferencia ordenada de `eventos.ts`/`evento-snapshot.ts` con su SHA.

## 5. Próximos bloques independientes (sin esperar a nadie)

| # | Bloque | Dueño | Depende de | Esfuerzo (mi estimación) |
|---|---|---|---|---|
| 1 | **T1-UI**: pantallas de cuentas, chequeras, numeración e historial + recorrido Playwright | Claude | nada | 3 d |
| 2 | **FEL-3a/3b**: almacén de XML/PDF con hash y reconciliación de `PENDIENTE/INCIERTO` con proveedor MOCK | Claude | nada (INFILE no hace falta) | 5 d |
| 3 | **T2** desembolsos, estados y autorización con política configurable (segregación sin asumir valores) | Claude | DC-06 solo para valores finales; el diseño ya existe | 6 d |
| 4 | **Libros de IVA** (ventas/compras) sobre datos sintéticos + exportación | Claude | DC-16 para el formato oficial; la consulta puede avanzar | 6 d |
| 5 | **Extractor de Milenium (solo lectura)** y diccionario de datos | Claude | Una copia de Milenium entregada por ti y manejo de datos acordado | 6 d |
| 6 | **Conciliación persistente (T4)** sobre el comparador sintético | Claude | DC-12; formato de extracto | 8 d |
| 7 | Corrección de 46 pruebas, clase D, B1 completo, origen generalizado de eventos, eventos CxP/CxC | Codex | — | según Codex |
| 8 | Preflight de Hostinger (versión, TRIGGER, restauración de respaldos) | TI | tu autorización | 1 d |

Orden propuesto para mí: 1 → 2 → 3 → 4 en paralelo con lo que Codex entregue; el 5 arranca cuando autorices la copia de Milenium.

## 6. Límites respetados

Sin merge a `main`, sin despliegues, sin migraciones reales, sin tocar PriceSmart/#719, sin credenciales productivas, sin modificar las ramas de Codex ni las originales de Reportes. **A+B1 permanece NO APROBADO.** La numeración AL_EMITIR es política provisional de laboratorio y los valores de Contabilidad quedaron configurables o bloqueados.
