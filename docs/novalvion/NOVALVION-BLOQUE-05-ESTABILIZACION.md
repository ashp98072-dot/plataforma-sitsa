# NOVALVION · Bloque 05 — estabilización integral y preparación del siguiente candidato

Rama `claude/novalvion-b05-estabilizacion` (base `5ada9d97`). Estado de cada punto con los cuatro niveles del proyecto:
IMPLEMENTADO · VERIFICADO TÉCNICAMENTE · PROBADO (manual/humano) · APROBADO PARA PRODUCCIÓN. **Nada de este bloque está PROBADO por personas ni APROBADO para producción.** A+B1 sigue NO APROBADO.

## P0 — Esquema consolidado completo (`b3a4ce6d`)
- `ci/integracion/esquema-consolidado.json` incorpora `migrate-2026-08-fase0-tms-personal-empleado.sql` y `migrate-2026-09-tms-plan-pilotos-adicionales.sql` (tras la atribución fiscal). Instalación limpia: 366 tablas.
- La primera migración se hizo re-aplicable (`FOREIGN KEY IF NOT EXISTS`, sintaxis MariaDB); idempotencia verificada aplicando dos veces.
- La prueba de programación ya NO aplica migraciones ad hoc: afirma que columna y tabla existen. Regresiones añadidas: viaje propio con piloto adicional (1 fila), no piloto → 400, tercerizado con adicional → 400, solape de piloto adicional → 409.
- El esquema sellado de `791eec50` NO se toca: el DDL solo llega en un candidato NUEVO (huella y sello nuevos).

## P0 — Complemento financiero sintético (UAT-04) — rama `claude/hom-carga-complementaria` (`8a045a6f`)
Ver `COMPLEMENTO-FINANCIERO-UAT04.md` (instrucciones PowerShell 5.1). Resumen: carga solo-INSERT en una transacción, planifica NUEVO/IGUAL/CONFLICTO y se detiene ante cualquier conflicto, `--ensayo` con rollback, idempotente, exige la marca de laboratorio, verifica latido posterior. 14/14 en MariaDB real y CI en 11.8.9 verde. Preserva desembolso UAT04-000001, asientos UAT04-001 / REV-UAT04-001 y la configuración manual.

## P1 — Viajes sin entidad fiscal (`b1ff97eb`)
- Nueva etapa de excepción `SIN_CLASIFICACION_FISCAL` en Seguimiento, indicador `VIAJES_SIN_CLASIFICACION_FISCAL` en el Centro de control y CSV.
- Visibilidad: solo clientes vinculados (`tms_cliente_entidad_fiscal` vigente) a las entidades del usuario; aislamiento por empresa; sin importes ni documentos; sin autoasignación.
- Revisión FACTURA_FUERA_ALCANCE: las filas devuelven `facturaId/numero/importe` nulos y el indicador solo cuenta. Además se cerró una fuga: el conteo por cliente de «sin entidad fiscal» ahora se restringe a clientes vinculados a las entidades del usuario.
- Contrato ampliado: el control I43 de `capturas-f8.mjs` admite la nueva etapa (fallaba en CI; corregido en `755602a3`, no se relajó ninguna otra aserción).
- Corrección de carrera en la UI de Seguimiento (detectada por I44 de f8): una respuesta lenta de una vista anterior ya no sobrescribe la vista actual (solo pinta la última consulta). Controles I43/I47 de f8 actualizados al contrato (8 indicadores, etapa nueva).
- Limitación: viajes de clientes SIN vínculo a ninguna entidad fiscal siguen invisibles para todos (requiere decisión de negocio).

## P1 — UX de UAT-04 (`60b7ba48`)
- CxP: selector explícito opcional «Moneda de la factura» que registra mediante el endpoint existente (`accion:'moneda'`); la vista previa usa la moneda elegida; nunca se infiere ni se asigna retroactivamente («Sin moneda» sigue siendo válido y visible).
- Partidas: la copia local pendiente se descarta solo ante rechazo DEFINITIVO del servidor (400/403/404/422 o 409 con código); ante red/5xx/408/429/409 sin código se CONSERVA (13 pruebas en `rechazo-partida.test.ts`).
- Avisos visibles cuando el usuario solo consulta (partidas y CxP); los guards del servidor no cambian.
- Texto desactualizado de contabilidad corregido. Pendiente de revisar: `contabilidad/entidades/page.tsx:64`, `portal/page.tsx:134`.
- Emisión rechazada sin rastro: cubierto por la prueba del cargador (foto idéntica antes/después).

## P1 — Playwright (PENDIENTE; intento retirado)
Un primer intento de chequeos en `consolidado-navegador.mjs` falló en CI de homologación: ese arnés no tiene los permisos explícitos de Reportes Semanales (403) y los payloads de programación no se habían verificado contra su entorno. Se RETIRÓ en lugar de dejar un verde/rojo ciego; el guion queda en 813 filas. Lo cubierto hoy: la prueba de BD real (122 pasan: programación propia con piloto adicional, solape 409, reprogramación, cancelación y liberación, bandeja sin clasificar, Centro de control, CSV, aislamiento) y el arnés f8 (I43 e I47 ya reflejan la nueva etapa/indicador). Pendiente: escenarios Playwright con permisos Rep. Semanales sembrados (programación, cierre de viaje, incorporación a reportes, duplicados, matriz por perfil).

## P1 — Dependencias (rama `claude/novalvion-deps-seguridad`, `cf1a56ff`)
- Causa del error interno de npm (`edgesOut` en Arborist): el override ANIDADO `vitest.vite`. Solución: overrides de nivel superior (`vite 8.2.6`, `ws`, `cross-spawn`), `exceljs.unzipper`, más mysql2 `^3.27` y zod `^4.6.7`.
- `npm audit`: 15 → 8, todas moderadas, solo cadena de lint de desarrollo (`@typescript-eslint`, minimatch, semver); 0 altas/críticas. Se ejecutó `npm ci` (536 paquetes), tsc 0 y pruebas de reportes. Sin `npm audit fix --force`.
- Artefacto de producción: mysql2, zod, exceljs/unzipper, semver. Las 8 restantes requieren subir eslint/typescript-eslint (no hecho).

## P2 — Fallas preexistentes (diagnosticadas, NO modificadas)
- `requerimiento-ui.test.ts` ejecuta `git diff` contra `aebfdc1e…`; la rama tiene 2048 commits legítimos desde esa base.
- `app-shell-navegacion-pendiente.test.ts` compara con `ec1de1e6…`.
Son guardas de migración atadas a líneas base históricas; en CI no hay esas bases. Propuesta a dirección: re-basar o retirar formalmente. El job `historial-completo-compras` sigue rojo POR DISEÑO.

## Candidato nuevo (propuesta)
Combinar: `b05-estabilizacion` + scripts del cargador/complemento (`hom-carga-complementaria`) + `deps-seguridad` (tras CI verde). Requiere esquema de 366 tablas ⇒ huella, sello y manifiesto nuevos; no integrar ramas divergentes (operaciones/RRHH/PriceSmart). Previo: CI completo en el SHA final y decisión sobre H3 (reparto de cobros en facturas multiviaje).

## Pendientes y límites
H3 sin regla aprobada; pruebas humanas y medición de capacidad; IVA/redondeo, D-1…D-6, N-1…N-5 y emisión fiscal real bloqueados; aprobación contable real de TES_DESEMBOLSO_EMITIDO pendiente con Contabilidad; viajes de clientes sin vínculo fiscal invisibles.
