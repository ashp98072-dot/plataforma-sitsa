# NOVALVION — Aceleración de Reportes Semanales e integración operativa 2027

Rama `claude/novalvion-operaciones-acel-2027`, desde `70548d99`. El candidato congelado `791eec50` no se tocó (esta rama no lo modifica; vive aparte). A+B1 sigue **NO APROBADO**. Datos 100 % sintéticos. Niveles: IMPLEMENTADO · VERIFICADO TÉCNICAMENTE (CI) · PROBADO (personas) · APROBADO PARA PRODUCCIÓN — aquí solo se alcanza hasta el segundo.

## Lo que ya existía y NO se repitió
F1–F7 de Reportes Semanales (viajes, borradores, economía/tarifas, exportaciones, revisión/aprobación con huella, borrador de factura F7), conversión solicitud→viaje, recorrido de navegador integrado viaje→reporte→factura→cobro→reverso→refacturación (job `rep-sem-integrado-navegador`) y los contratos del motor contable.

## Implementado en esta rama
| Bloque | Funcionalidad | Dónde |
|---|---|---|
| 1 y 2 | **Trazabilidad de un servicio** solicitud → viaje → línea(s) de reporte (vigentes e históricas) → factura(s) → cobro(s), con alcance por entidad y empresa | `src/lib/reportes-semanales/trazabilidad.ts`, `GET …/reportes-semanales/viajes/[id]/trazabilidad` |
| 2 | **12 controles de consistencia/duplicidad** (viaje vigente en dos reportes, línea sin viaje, cliente/entidad distintos, viaje cancelado, fecha fuera de período, factura duplicada por línea, factura sin reporte aprobado, factura anulada vigente, importe facturado ≠ final, viaje facturado por otra vía, ajuste posterior sin autorización). Solo lectura: reportan, no corrigen | `trazabilidad.ts` (`controlesConsistencia`), `GET …/reportes-semanales/consistencia`, panel «Controles de consistencia» en el detalle del reporte |
| 2 | **Seguimiento y filtros**: lista de reportes con filtro por facturación (sin factura / con factura vigente) y columnas Aprobado / Facturado | `borradores.ts`, `reportes-client.tsx` |
| 3 | La integración financiera técnica ya estaba (F7 → factura → CxC → cobro → asiento); aquí se **verifica sin duplicar** (una factura por reporte con 4 generaciones simultáneas; ningún viaje en dos facturas vigentes; partida doble 0; cartera vs Mayor 0.00) | prueba P3 |
| 4 | **Simulación integral sintética** en MariaDB real: 4 clientes, 9 viajes (uno nace de una solicitud del cliente con doble conversión rechazada), 4 reportes aprobados con revisión segregada, 4 facturas (3 emitidas con certificación simulada, 1 en borrador), 3 cobros (total conciliado, parcial, total conciliado y luego desconciliado y revertido), 2 conciliaciones bancarias | `recorridos-consolidados.db.test.ts` («NOVALVION 2027 P3» y «trazabilidad…») |
| 4 | **Playwright**: verificaciones I35–I38 en el recorrido integrado (panel de consistencia sin diferencias tras todo el ciclo, trazabilidad por API, aislamiento entre empresas, controles vía API) | `scripts/ci/rep-sem/capturas-f8.mjs` |

Cifras de control de la simulación (verificadas por aserciones): cartera final = 1 800 + 750 (X3 revertido + X2 parcial); partida doble global = 0; 0 eventos sin asiento; 0 viajes en más de una factura vigente; residuo cartera/Mayor 0.00; cobrado por viaje 1 500 / 750 / 0 / 0.

## Operaciones que permanecen BLOQUEADAS (dependen de políticas sin aprobar)
No se inventó ninguna política. Se mantienen cerradas:
- Contabilización fuera de laboratorio y emisión/certificación fiscal real (A+B1 NO APROBADO; guardas de laboratorio y B1 intactas).
- IVA de la factura desde reporte: sin tratamiento definido en la plantilla → `IVA_NO_DEFINIDO`, no se crea el borrador (no se asume 12 %).
- Decisiones D-1…D-6 y N-1…N-5 del dossier ejecutivo (cuándo nace la CxC, facturas migradas, notas sin asiento, versión fiscal retroactiva, umbrales de autorización, moneda de la OC, etc.).
- Guardas históricas de Compras: rojo por diseño, sin excepciones.

## Pendientes reales (no ejecutables sin decisión o fuera de alcance)
1. Política de IVA/redondeo y texto de descripción de líneas (DC-02) para F7 en producción.
2. Decisión sobre correcciones posteriores a la autorización con incidencia contable (el sistema las registra y el control las señala; la regla de reversión contable es de Contabilidad).
3. Capacidad y concurrencia de producción **no medidas** (la simulación es sintética, un proceso).
4. Prueba humana de las pantallas nuevas (panel de consistencia, filtros): solo hay verificación automatizada.
5. Exportación de la lista filtrada de reportes y reporte de seguimiento por cliente: no implementados (no bloqueados por decisión; candidatos del siguiente ciclo).
