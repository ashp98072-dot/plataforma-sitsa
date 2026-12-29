# NOVALVION · Bloque 06 — consolidación y candidato de homologación integral

Rama `claude/novalvion-b06-candidato` (independiente; base `2a95a793` = Bloque 05). Integración **selectiva por cherry-pick**: cargador sintético (`578b6418`, `7f40e333`, `79208dd1`), complemento financiero (`427e1dee`) y dependencias (`a503a7e9`, `cf1a56ff`). No se integraron ramas divergentes (operaciones/RRHH/PriceSmart). El esquema sellado de `791eec50` no se tocó: el candidato es NUEVO (huella y sello nuevos al instalarlo).

Estado por nivel: **IMPLEMENTADO** y **VERIFICADO TÉCNICAMENTE** (CI abajo). **PROBADO por personas: NO. APROBADO PARA PRODUCCIÓN: NO.** A+B1: NO APROBADO.

## P0 — Corrección del complemento financiero UAT-04
Diferencia detectada por dirección técnica: la prueba usaba un desembolso `PROVEEDOR/5`; el real de Walter es `OTRO`, «Beneficiario sintético UAT04», sin obligación CxP.
1. **Reproducido exactamente**: la prueba de MariaDB real ahora crea el desembolso `OTRO` sin referencia, autorizado por otra persona (u92), como el de Walter.
2. **Selección por origen y tipo de beneficiario**: el evento genérico `TES_DESEMBOLSO_EMITIDO` (Dr Proveedores / Cr Tránsito) solo se acredita si el desembolso es a un **PROVEEDOR identificado**; los orígenes con vínculo (devolución de cliente, fondos) conservan sus propias reglas.
3. **Bloqueo sin clasificación acreditada**: `OTRO`/`EMPLEADO` sin origen vinculado ⇒ 409 `DESEMBOLSO_SIN_CLASIFICACION_CONTABLE`, transacción de emisión completa revertida. No se inventó ninguna política y **no se modificó el desembolso existente**: sigue AUTORIZADO, con su voucher UAT04-000001, incluso después de cargar las reglas (demostrado).
4. **Integridad de Mayor y auxiliares** antes/después de: emisión rechazada (idéntica), emisión a proveedor (Dr 2101 +40 / Cr 1105 +40), conciliación (Dr 1105 / Cr 1101), deshacer conciliación (contra-asiento) y anulación (saldos netos de 2101, 1105 y 1101 vuelven al inicial); 0 asientos descuadrados en todos los pasos.
5. **Huellas efectivas** en el cargador: antes se calculaban y no se comparaban. Ahora cada fila preexistente se huella (SHA-256 del contenido completo): las tablas de negocio (asientos, detalle, eventos, desembolsos, usuarios, cuentas, cuentas bancarias, períodos…) deben quedar idénticas y en las de configuración (roles, reglas y líneas, monedas, config, historial, política de Tesorería) toda fila previa debe seguir idéntica; cualquier diferencia deshace la transacción.
6. **Entrega**: ensayo con rollback, idempotencia y conflictos (14→15 pruebas en MariaDB real) y el paso de CI en MariaDB 11.8.9 del workflow de homologación.

Límite honesto: las reglas `TES_*` siguen siendo SINTÉTICAS; la aprobación contable real, y qué clasificación corresponde a un beneficiario `OTRO`, es decisión de Contabilidad.

## P1 — Playwright de operaciones (no se eliminó ninguna verificación)
- **f8 (REP-SEM integrado, permisos sintéticos del laboratorio)**: I50–I60 — viaje sin entidad fiscal sembrado; aparece en excepciones (el cancelado no); sin importes, factura ni reporte; Centro de control y CSV coinciden; lector sin importes; sin-fiscal 403; otra empresa 0; sin vínculo vigente cliente↔entidad no se revela y reaparece al restablecerlo; la plataforma no asigna entidad; pantalla «Pendiente de clasificación fiscal».
- **Grupo `operaciones` (arnés consolidado, HTTP real)**: programación de viaje propio con unidad/piloto, solape 409 sin residuo, ventana libre, reprogramación (día libre sí / ventana ocupada 409), cancelación y liberación de ventana; negativos: otra empresa, sin sesión, y perfil de la misma empresa **sin permiso de Programación (403)**; el perfil autorizado recibe el permiso de forma explícita.
- Cierre de viaje, incorporación a reportes y prevención de duplicados: verificados con los servicios reales en MariaDB (prueba de recorridos, 122 pruebas) y, en navegador, por la cadena f8 (reporte → factura → cobro). No tienen un escenario de UI propio de Programación.

## P1 — Consolidación
Instalación limpia (366 tablas, migraciones TMS/Reportes Semanales incluidas, sin migraciones adicionales), cargador inicial, complemento, sellado, aislamiento, respaldo y restauración verificada contra el manifiesto: los cubre el workflow de homologación en MariaDB 11.8.9 real. **E2E Windows real**: pendiente de ejecución por Walter con el SHA final (instrucciones en `COMPLEMENTO-FINANCIERO-UAT04.md` y `CARGA-DATOS-SINTETICOS-WINDOWS.md`; para un candidato nuevo: instalación limpia con `instalar-candidato.ps1 -ConDatos`).

## P2
- **Vulnerabilidades**: 0 (antes 8 moderadas). `typescript-eslint` / `@typescript-eslint/parser` `^8.79` por override de nivel superior, `semver` 7.8.6 de `sharp` por override y `npm audit fix` sin `--force`. Verificado: `npm ci`, `tsc` 0 errores, `eslint` sin hallazgos nuevos en archivos tocados, pruebas.
- **Dos pruebas preexistentes**: no se retiraron. Se añadió evidencia equivalente y autónoma: instantánea del menú vigente (`app-shell-navegacion-pendiente`, requisito «los menús no cambian sin que se vea») y `compras-aislamiento.test.ts` (Compras sin dependencias de RRHH/planillas/portales/Programación ni credenciales ni borrado físico). Dirección decide si retira las originales.
- **Textos obsoletos**: corregido el de contabilidad (B05); revisados `entidades/page.tsx:64` (la importación real de Milenium sigue pendiente: vigente) y `portal/page.tsx:134` («Próximamente» de elementos no implementados: vigente).
- **Simulación de enero 2027 y rendimiento**: `simulacion-enero-2027.db.test.ts` (930 viajes del mes; totales de Seguimiento, excepciones, bandeja y Centro de control cruzados contra la base; paginación completa sin duplicados; aislamiento) y mediciones a 30 000 viajes (workflow `b06-simulacion-rendimiento.yml`, artefacto `rendimiento-enero-2027.json`): todas las vistas < 100 ms en CI sobre MariaDB 11.8.9. **Límite**: el volumen siembra viajes (la tabla dominante) pero no miles de reportes/facturas/cobros; no es una prueba de capacidad concurrente.
- **Guía por perfil y módulo**: `GUIA-HOMOLOGACION-POR-PERFIL-Y-MODULO.md`.

## Pendientes
Ejecución humana (Walter/ChatGPT) y E2E Windows del SHA final; H3 (reparto de cobros en facturas multiviaje); clientes sin vínculo fiscal invisibles en la bandeja; IVA/redondeo D-1…D-6 y N-1…N-5; emisión fiscal real; aprobación contable real de TES_*; medición de capacidad concurrente.
