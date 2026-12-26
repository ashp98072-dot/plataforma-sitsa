# MIL-ACEL-HOSTINGER-03 — Cierre del candidato de homologación web

Código verificado en CI: **5921fca6** (los commits posteriores, si los hay, son solo documentación). Datos sintéticos; sin despliegue, sin migración real, sin FEL real, sin cambios en PriceSmart/RRHH/SKAS. A+B1 **NO APROBADO**; cobertura 177/195 = 90,8 % sin cambios. Candidato local `6b4938c7` conservado.

Niveles: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (CI). No PROBADO por personas ni APROBADO PARA PRODUCCIÓN.

## P0-A Protección efectiva del perfil
- Marca y manifiesto sellado del esquema en base separada `hom_control`; `hom_app` solo tiene SELECT; triggers que rechazan INSERT/UPDATE/DELETE sobre ambas tablas.
- Permisos de **instalación** (completos) distintos de los de **ejecución**: `endurecer` retira DROP, TRIGGER, CREATE/ALTER ROUTINE y verifica concesiones exactas. Se conservan CREATE/ALTER porque la aplicación crea tablas/columnas perezosamente (DDL de ejecución); las tablas/columnas nuevas se toleran, pero lo sellado no puede faltar ni cambiar; triggers, vistas, rutinas y parámetros son estrictos.
- Huella = inventario de 11 catálogos (tablas, columnas, índices, restricciones, claves, FK, checks, triggers, vistas, rutinas, parámetros).
- Verificación periódica: ligera cada 60 s (identidad, marca, concesiones, bases visibles) y completa cada 300 s con la cuenta `hom_verif` (solo lectura). Ante manipulación: perfil invalidado y salida con código 78 (fail-closed).
- Prueba negativa en CI (`probar-aislamiento`): 29 ataques con la cuenta de ejecución y 5 con la verificadora, todos rechazados; la marca no cambia.
- `endurecer` reescribe con definer administrativo los triggers creados por `hom_app` (MariaDB exige TRIGGER al definer al dispararlos); cuerpo idéntico ⇒ huella igual.
- Límite conocido: los respaldos (`respaldar`) incluyen solo `hom_sintetico`; tras restaurar hay que **re-sellar** (`sellar` + `endurecer`).

## P0-B Reportes Semanales y fondos
- Job `reportes-semanales-produccion` (f7 y f8) en `next start` con el perfil, sobre `hom_sintetico` endurecida. F8 recorre Viaje → Reporte → Factura → certificación simulada → CxC → cobro → conciliación → Mayor → reversión → anulación → refacturación; controles Q0 (todas las partidas cuadran, Mayor global 0) y sin duplicados D1–D6.
- F7 y F8 se preparan distinto a propósito: F8 exige el control de crédito activo (I8b); F7 emite sin política de crédito (`--sin-control-credito`). Ambos cargan el plan de cuentas del laboratorio.
- Fondos y liquidaciones: control explícito por grupo de CI (caja chica J01/J04/J05 en `consol11`; CIERRE-05 J02/J03 en `contab`) más invariantes de BD (saldos, liquidaciones cuadradas, sin doble liquidación).
- No se debilitó ninguna guarda REP-SEM.

## P0-C Plantillas de aislamiento de infraestructura (`infra/homologacion/`)
Servicio sin privilegios (systemd endurecido), cuentas propias, solo loopback, proxy inverso HTTPS con acceso restringido, bloqueo de salida a nivel de SO (nftables), secretos/BD/usuarios/respaldos separados de producción, procedimientos de apagado y retorno. CI valida sintaxis y **comportamiento** (nginx -t, nft con usuario real, systemd-analyze). **No se ejecutó nada en servidor real.** Se conserva el bloqueador de sockets de la aplicación.

## P1 Paquete de aceptación
`PAQUETE-ACEPTACION.md`, `GUION-PRUEBAS-MANUALES.csv` (770 pasos, 13 módulos, generado de los recorridos y con prueba de vigencia), `REGISTRO-DIFERENCIAS-MILENIUM.csv`, `PLAN-CONTINGENCIA-S09.md` (documental; sin migración). El comando `usuarios` asigna contraseñas aleatorias a u91/u92/u93/u94/u98 y las deja en `hom-usuarios.txt`.

## Pendientes (lista finita)
1. Decisiones de Walter en `REGISTRO-DIFERENCIAS-MILENIUM.csv` y sección 8 de `PLAN-CONTINGENCIA-S09.md`.
2. Ejecución humana del guion (UAT, R11) y aprobación/rechazo por módulo.
3. Cifras de volumen real (R08).
4. D07/D09 (certificador), O03 (SAT), migraciones S01/S03/S06/S07/O08, S09 ejecución: bloqueados por documentación/autorización.
5. Despliegue real de las plantillas de `infra/homologacion/` (requiere autorización e infraestructura).
6. `historial-completo-compras` sigue rojo por diseño (sin excepciones).
