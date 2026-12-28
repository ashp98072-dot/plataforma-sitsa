# MIL-ACEL-UAT-01 — Registro de observaciones de la homologación manual (28/12/2026)

Base: candidato HOSTINGER-03B `186aaf17` (rama `claude/mil-acel-uat-01`). `6b4938c7` se conserva congelado. A+B1 sigue **NO APROBADO**; la matriz 177/195 = 90,8 % no se reclasifica; no hay merge a main, despliegue, migración real, FEL real ni cambios en PriceSmart, RRHH o SKAS.

Estados usados: IMPLEMENTADO · VERIFICADO TÉCNICAMENTE (tsc, ESLint, Vitest, prueba contra base real local MariaDB 10.11) · PROBADO (CI completo con navegador, ver «CI») · APROBADO PARA PRODUCCIÓN (ninguno).

| # | Obs. | Qué se corrigió | Dónde | Pruebas |
|---|------|-----------------|-------|---------|
| 1 | P0 Proveedores vs Mayor | UI y CSV muestran TODOS los componentes: facturas sin obligación, desembolsos sin pago CxP (efecto REAL en el Mayor), pagos administrativos sin asiento, devoluciones de anticipo sin asiento original, desembolsos sin pago y sin asiento (no explican), pagos con desembolso inconsistente (no explican), alertas de integridad y la fórmula. Un desembolso sin asiento ya no «explica» nada: se alerta. El importe de un desembolso con asiento distinto queda en el residuo. Nada se ajusta ni se modifica. | `reportes/auxiliares-mayor.ts`, `reportes-financieros-pantalla.tsx` | `proveedores-mayor-uat01.test.ts` (fórmula/CSV), `recorridos-consolidados.db.test.ts` B08 (base real), Playwright `UAT-01 P0-1` |
| 2 | P0 Textos obsoletos | «No existe reversión de cobros» (falso: hay anulación con reverso), «notas todavía no generan asiento» y «informativo: no genera pólizas» reemplazados por texto que distingue flujo administrativo e integrado y deja la política contable definitiva como pendiente. | `cxc-client`, `cxc-cartera-unificada-lab`, `cxc-notas-lab`, `cxp-client` | `uat01-textos-cobros.test.ts` |
| 3 | P0 Cobros conciliados | El historial indica si el cobro es administrativo o integrado (ingreso #), su estado de conciliación y, si está CONCILIADO, por qué no se puede anular. El servidor sigue rechazando (INGRESO_CONCILIADO, 409). | `facturacion/cobros.ts` (campo `ingresoTesoreria`, solo lectura), `cobros-aplicados-panel.tsx` | Vitest + Playwright (rechazo 409) |
| 4 | P1 Navegación | Menú único `menu-contable.ts`: barra superior con enlace activo (`aria-current`) y portada con 6 áreas plegables; enlaces por permiso cuando la pantalla ya exige ese permiso. | `nav-contable`, `indice-modulos`, `layout.tsx`, `page.tsx` | `menu-contable.test.ts`, Playwright |
| 5 | P1 Enlaces/pestañas | 22 enlaces sueltos → 6 áreas; Tesorería (19 pestañas) y Operaciones (31) y CxC agrupadas; ninguna pestaña cambia de nombre. | `pestanas-agrupadas`, `tesoreria-client`, `operaciones-pantalla`, `cxc-client` | Vitest (todas las pestañas en algún grupo), Playwright |
| 6 | P1 Pestaña activa | Estilo único (`--accent` + texto blanco) en claro y oscuro para Diario, Mayor, Balance, Tesorería, CxC y LabShell. | `pestanas-agrupadas`, `reportes-client` | Playwright (capturas light/dark) |
| 7 | P1 Formularios angostos | Rejilla responsiva 1/2/4 columnas con etiquetas visibles; búsqueda de factura (no oculta filas con monto capturado; el cálculo usa todas). | `cobros-aplicados-panel` | Vitest + Playwright 390 px |
| 8 | P1 Cobro administrativo vs integrado | Nota en el formulario y rótulo «Aplicado a UNA / N facturas» en el historial. Sin cambio de semántica financiera. | `cobros-aplicados-panel` | Vitest + Playwright |
| 9 | P1 Cliente actual/histórico | Muestra el nombre actual y el nombre con que se emitió la factura (`cliente_nombre_snapshot`) si difieren; no altera documentos. | `cobros.ts`, panel | Vitest |
| 10 | P1 Conciliación | Resumen separado: débitos conciliados (salidas) y créditos conciliados (entradas); columna «Tipo» por línea. | `tesoreria-conciliacion.tsx` | Vitest + Playwright |
| 11 | P2 CRLF | Analizador de `schema.sql` normaliza CRLF/LF (`scripts/ci/lib/leer-sql.mjs`); `.gitattributes` fija LF. | instalador y arneses | `schema-sql-eol.test.ts` |
| 12 | P2 GSSAPI / PUBLIC en `test` | Diagnóstico de solo lectura + documentación; no se cambian cuentas ni permisos. | `scripts/ci/lib/diagnostico-mariadb.mjs`, `COMPATIBILIDAD-WINDOWS-MARIADB-11-8-9.md` | `compat-mariadb-windows.test.ts` |

## Antes / después
Las capturas «después» (claro y oscuro) las genera el recorrido de navegador del CI (`uat01-*.png`, artefacto `resultados`). Las capturas «antes» corresponden al candidato `186aaf17`; no se regeneraron localmente porque la compilación real solo corre en CI. El «antes» documentado: 22 enlaces sueltos en la portada, pestañas sin resaltar (Diario/Mayor/Balance), texto «No existe reversión de cobros», resumen de conciliación sin separar débitos y créditos.

## Pendiente / fuera de alcance (informado, no corregido)
- Pruebas `cobros.db.test.ts` exigen MariaDB 11.8.9: se ejecutan en CI, no en la base local 10.11.
- Falla preexistente: `historial-completo-compras` (rojo por diseño), `compras/contratos.test.ts`, `requerimiento-ui.test.ts`, `guarda-alcance-compras`.
