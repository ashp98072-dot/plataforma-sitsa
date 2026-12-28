# Consolidado de evidencias UAT-01, UAT-02 y UAT-03

Rama `claude/mil-acel-uat-01`. Estados: IMPLEMENTADO · VERIFICADO TÉCNICAMENTE · PROBADO · APROBADO PARA PRODUCCIÓN (no equivalentes). **Ninguno está APROBADO PARA PRODUCCIÓN; A+B1 permanece NO APROBADO; los resultados son sintéticos.**

| Ronda | Alcance | Documento detallado | Cierre en CI |
|---|---|---|---|
| UAT-01 | Observaciones manuales iniciales, compatibilidad Windows/MariaDB 11.8.9 | `docs/MIL-ACEL/uat-01/` | Absorbido por las ejecuciones de UAT-02 |
| UAT-02 | Instalador consolidado, programación de pagos CxP → Tesorería, monedas en CxP, bandeja de autorizaciones, reimpresiones | `docs/MIL-ACEL/uat-02/REGISTRO-OBSERVACIONES.md` | Homologación 12/12 en `4c9ed144` (run 52363741759) |
| UAT-03 | Anticipos de clientes vs Mayor, trazabilidad bancaria de desembolsos con origen, flujo de devolución, comprobante, usabilidad de devoluciones, integridad histórica | `REGISTRO-OBSERVACIONES.md` (esta carpeta) | Ver «CI final» |

Documentos de UAT-03: `REGISTRO-OBSERVACIONES.md` (hallazgos/correcciones/CI), `GUIA-REVALIDACION-REDUCIDA.md`, `PROPUESTA-DESVIACIONES-HISTORIAL-COMPRAS.md`, `EVIDENCIA-HISTORIAL-COMPRAS-DESVIACIONES.tsv`, `PROCEDIMIENTO-NUEVO-CANDIDATO.md`.

## Pruebas que sostienen cada corrección financiera (reproducibles)
- Recorrido real contra MariaDB (`recorridos-consolidados.db.test.ts`: E3, B-anticipos, P1-E, y la prueba final del anticipo original).
- Unitarias: `anticipos-clasificacion.test.ts`; DB de Tesorería: `libro-bancos.db.test.ts`, `reportes-cheques.db.test.ts`.
- Navegador (CI): `consolidado-navegador.mjs` (CSV estructurado, capturas claro/oscuro), `tesoreria-navegador.mjs` (con diagnóstico en el log).

## Mejoras P1 pendientes (NO terminadas)
- Sincronización automática CxC↔Tesorería (hoy: acción explícita «Sincronizar»).
- Extender la bandeja de autorización por contenido a otras operaciones contables.
- Historial legible con nombres de preparador/autorizador/emisor (hoy: número de usuario).
