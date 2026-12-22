# MIL-CONSOL-12 — Estabilización estructural y aceleración del cierre funcional

Rama: `claude/milenium-consolidacion-lab`. **SHA verificado en CI: `bcc5d10e`** (workflows «MIL integración amplia» y «MIL-ACEL CxC» en verde).
**A+B1 sigue NO APROBADO.** No hubo merge a main, despliegues, datos productivos, FEL real, migración ni cambios a PriceSmart. D-01…D-07 siguen siendo políticas preliminares NO formales.

## 1. CI por grupo (P0-A)

El navegador se ejecuta como matriz `grupo` (`fail-fast: false`); cada trabajo levanta su propia MariaDB 11.8.9 desechable, datos sintéticos reproducibles (preparación vitest), su propio Next (`next dev`, guarda de laboratorio REAL, sin tocar la guarda), sesiones independientes, capturas/evidencia HTTP y limpieza (contenedor de servicio efímero).

| Grupo | Contenido | Aserciones | Capturas | Resultado @bcc5d10e |
|---|---|---|---|---|
| contab | Contabilidad / estados / reportes / catálogo | 45 | 20 | verde |
| tesoreria | Tesorería, tránsitos, cheques, conciliaciones | 86 | 15 | verde |
| facturacion | Facturación, Reportes Semanales (job F7 aparte), CxC | 40 | 5 | verde |
| cxp | CxP y compras, **C06** | 30 | 4 | verde |
| consol11 | A09 (+revocación), B14, I03, D05, D11, D12, G14, G11, **N05** | 129 | 16 | verde |

Jobs no-navegador también verdes: instalación consolidada, suite completa, tesorería/cxp/facturación-fiscal MariaDB, tesorería-navegador, facturación-F7-navegador. Corrida final: **0 reintentos y 0 avisos** en los cinco grupos.

## 2. Endurecimiento del arnés (P0-B) — controles publicados

- `aislado` solo acepta 401/403/404, o 200 con JSON cuyos datos estén vacíos (solo ignora metadatos del solicitante: ids de ámbito, advertencias). **Nunca acepta 5xx.**
- Ninguna escritura se reintenta en 5xx salvo contrato de idempotencia acreditado (`claveIdempotencia`/`clave` o `{idempotente:true}`); cada reintento queda en `result.reintentos`. Las lecturas (GET) se reintentan ante 5xx/ECONNRESET, registradas.
- Único reintento de navegación: `goto`/`reload` ante 5xx del servidor de desarrollo (manifiesto reescrito durante la compilación), registrado en `result.reintentosNavegacion`. No hay reintentos de aserciones.
- Una descarga HTTP no es evidencia: `descargar()` exige la descarga real del navegador (G14 y demás CSV/Excel).
- Calentamiento solo de lectura (GET/HEAD). Eliminados los bucles keep-alive y los parches que ocultaban fallos (recarga de Tránsitos, reintento de desconciliación).
- Cada sección se ejecuta **una sola vez** (`enSeccion`, sin reintentos).
- Nuevo: **ningún 5xx final tolerado** (`result.http` se verifica al terminar; falla el proceso).
- Salida (capturas) fuera del árbol del repositorio para no provocar recompilaciones de `next dev`.
- La guarda de laboratorio no se modificó ni se evitó con `next start`.

Defectos reales descubiertos por estos controles (todos corregidos): consulta HTTP de C06 rechazaba el parámetro `factura`; la pantalla de G14 leía mal el contrato `{reporte}`; B14 devolvía **500** (aceptado antes como «≥400») ante cuenta de control protegida → ahora 409 `CUENTA_DE_CONTROL_PROTEGIDA`; supuestos incorrectos de las secciones escritas en CONSOL-11 (línea base de adjuntos de I03, permisos de D11, permiso por acción `confirmar_banco` y política de crédito en D05).

## 3. Acreditación Playwright (P0-C)

A09, B14, I03, D05, D11, D12, G14, G11 (más A09-revocación, C06 y N05) **solo se cuentan como acreditadas por haber ejecutado con éxito en CI** (grupo consol11, salvo C06 en cxp). Nota sobre D11: el usuario 93 (rol Contabilidad) tiene `facturacion:emitir` por diseño; la negación válida acreditada es «sin sesión» y «otra empresa». La redacción de CONSOL-11 que daba por completos recorridos no acreditados queda **corregida** en la matriz (texto de D05 y evidencia añadida en `_A30`/`_ACRED`).

## 4. Nuevas funcionalidades

- **A09 revocación (P0-D)**: autorización de segunda persona ligada al contenido (`A09_REVOCACION`, un solo uso), aprobación B1, historial insert-only, los escritores quedan bloqueados sin efectos parciales, restauración, idempotencia, concurrencia con emisión. MariaDB + pantalla + navegador.
- **C06 devoluciones de compra (P1-A)**: detalle de compra exacto, devolución con prorrateo en centavos (última unidad = remanente exacto), acreditación única vía la nota de crédito CxP existente, reverso con autorización independiente (`C06_REVERSO`), trazabilidad y conciliación. Laboratorio; falta política contable, inventario/costeo.
- **N05 estados entre entidades (P1-B)**: individual, agregación **informativa** (solo conceptos presentes en todas las entidades, moneda única del libro), Excel con trazabilidad; B1 de consulta verificado por CADA entidad (sin revelar cuál falla). **Consolidación con eliminaciones: BLOQUEADA (409).**

## 5. Exactitud monetaria y aislamiento

Aritmética en centavos/Decimal; C06 y N05 con pruebas de remanentes exactos y sumas del detalle = total. Aislamiento por empresa/entidad verificado en MariaDB (53 pruebas pasan, 1 omitida) y en navegador (otra empresa: 401/403/404 o vacío). `tsc --noEmit` sin errores; guardas existentes (FEL, sin-FEL, cobros, reportes ExcelJS) intactas.

## 6. Matriz actualizada (P1-C)

Cobertura (clases 1–4): **151/195 = 77,4 %** (antes 148/195 = 75,9 %). Implementación completa 28/195 y integración efectiva 24/195 **sin cambio** (nada se reclasificó a 1).
- C06: 6→3, N05: 6→3 (evidencia MariaDB + Playwright CI).
- D20: 5→3 **contra su criterio original de F7** («borrador con IVA configurado»): evidencia ya existente (lib + HTTP + panel + recorrido F7 en CI); sin aprobación de negocio de importe/IVA.
- A09 revocación y el resto de CONSOL-11: evidencia añadida sin cambio de clase. Archivos: `MIL-ACEL-01-02-MATRIZ-COBERTURA.csv/.xlsx`, `resumen-matriz.json`, `MIL-CONSOL-02-INDICADORES-P7.csv`.

## 7. Pendientes

Aprobación de negocio (D-01…D-07, tratamiento de IVA/importe F7, política de devolución C06); eliminaciones intercompañía y conversión de moneda para consolidación real; formatos reales de bancos (G11); homologación contra archivos reales de Milenium; integración real con los escritores de Codex; control de crédito sigue requiriendo política aprobada (D05 usa una política sintética aprobada por el flujo normal 91→94). Archivos de evidencia del CI se publican como artefactos `consolidado-navegador-<grupo>`.
