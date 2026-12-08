# Dependencias del escenario financiero TMS sintético

Inventario de `mil06_sintetico`, MariaDB 11.8.9 en `127.0.0.1:3407`, directorio `D:/Desarrollo/Novalvion/Milenium-Laboratorio/datos-sinteticos`, verificado antes de escrituras. Esta matriz no certifica que el escenario persistente esté instalado.

| Lectura | Tablas y columnas principales | Estado en el laboratorio |
| --- | --- | --- |
| Condiciones, conteo y selección financiera | `tms_planes_viaje` (`id`, `empresa_id`, `estado`, `fecha_plan`, filtros); `fact_factura_viajes` (`plan_id`, `factura_id`, `monto_asignado`); `fact_facturas` (`id`, `empresa_id`, `entidad_id`, `estado_admin`, `monto_total`, `moneda`); `fact_pagos`, `fact_cobros`, `fact_cobro_aplicaciones`; `fact_anticipo_aplicacion_lab` | Presentes. El filtro por piloto adicional también usa `tms_plan_pilotos_adicionales`, ausente. |
| KPI operativo | Las anteriores; `tms_evidencias.plan_id`; `flota_viajes` (`id`, `empresa_id`, `plan_id`, `estado`, `km_salida`, `km_llegada`) | `flota_viajes` ausente. La definición base en `sql/schema.sql` necesita además la columna `plan_id` prevista en `src/lib/flota/schema.ts`. |
| Listado | Las anteriores; `tms_clientes`, `tms_unidades`, `tms_personal`; `flota_vehiculos` (`id`, `empresa_id`, `placa`, `capacidad`); `flota_vehiculo_acceso` (`vehiculo_id`, `empresa_id`); `tms_plan_auxiliares` (`id`, `plan_id`, `personal_id`, `orden`) | Las tres tablas TMS base están presentes; Flota y `tms_plan_auxiliares` están ausentes. Las definiciones oficiales están en `sql/schema.sql` y `src/lib/flota/schema.ts`. |
| Paradas y evidencias | `tms_plan_paradas`; `tms_evidencias.parada_id`; `flota_viaje_evidencias.parada_id` | Tabla de paradas y columna `tms_evidencias.parada_id` ausentes; la lectura tiene fallback que puede devolver una lista vacía. No confundir ese fallback con validación completa. |
| Piloto adicional | `tms_plan_pilotos_adicionales`; `tms_personal.id_empleado`; `empleados` | Ausentes; `pilotoExtraDePlanes` captura errores y devuelve mapa vacío. La migración de la tabla está en `sql/migrate-2026-09-tms-plan-pilotos-adicionales.sql`. |
| Liquidación y cargos | `tms_viaje_liquidaciones`, `tms_viaje_liquidacion_eventos`, `tms_viaje_cargos_adicionales`, `tms_planes_viaje.cierre_manual` | Ausentes; los lectores tienen tratamiento de ausencia. Deben revisarse según el alcance del detalle. |
| Lector financiero autorizado | Tablas de factura, cobro y anticipo anteriores; `usuarios`, `usuario_empresa`, `usuario_modulo`, `cont_entidades`, `cont_fiscal_autorizacion_lab` | Presentes; falta actor sintético con permisos efectivos y autorización fiscal vigente. |
| Detalle de factura | `fact_factura_viajes`, snapshots FACT-2, `fact_facturas`, `clientes`, `tms_planes_viaje`, `tms_lugares`; rutas de líneas y vínculos según modelo | Tablas principales presentes; `clientes.tms_cliente_id`, `fact_facturas.modelo_lineas` y `fact_factura_lineas` ausentes. Se requiere contrastar las migraciones de cada modelo antes de instalar. |
| Exportaciones | Reporte operativo y sus dependencias; lector financiero autorizado para el resumen financiero | Heredadas financieras bloqueadas deliberadamente en laboratorio; la exportación diaria tiene contrato operativo. |

La cuenta de aplicación tiene permisos globales de lectura y escritura sobre la base sintética; las concesiones específicas adicionales no restringen esos permisos generales. Este hallazgo no autoriza modificar permisos durante esta intervención.

No hay factura ni viajes persistentes preparados para Q1,000/Q300/Q400. La prueba integral existente usa tablas temporales, una sola conexión y rollback; no sirve como evidencia de un recorrido autenticado persistente.
