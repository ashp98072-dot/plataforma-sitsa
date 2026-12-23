# Inventario de pruebas con historial completo

Pruebas: 16688 · pasan 16646 · fallan 5 · omitidas 37

Fallas por área: {"Otra":1,"Compras":3,"Programación":1}

| Archivo | Prueba | Área | Depende del historial | Conocida | Mensaje |
|---|---|---|---|---|---|
| src/components/app-shell-navegacion-pendiente.test.ts | AppShell real — cambio de pestaña de Flota (mismo pathname) menús y permisos iguales salvo traslado aprobado de Combustibles a Operaciones | Otra | sí | NUEVA | AssertionError: expected [ …(58) ] to deeply equal [ …(46) ] |
| src/lib/compras/contratos.test.ts | no modifica RRHH, credenciales ni esquema SQL | Compras | sí | sí | AssertionError: expected true to be false // Object.is equality |
| src/lib/compras/guarda-alcance-compras.test.ts | guarda de alcance de Compras (candidato por commit) HISTORIAL REAL: las únicas desviaciones de los commits de Compras posteriores a la base son EXACTAMENTE las cuatro pendientes de ratificar (si aparece otra, falla) | Compras | sí | NUEVA | AssertionError: expected [ { …(2) }, { …(2) }, { …(2) }, …(22) ] to deeply equal [ { …(2) }, { …(2) }, { …(2) }, …(1) ] |
| src/lib/compras/requerimiento-ui.test.ts | ajuste transversal sin SQL, RRHH, programación ni credenciales | Compras | sí | sí | AssertionError: expected true to be false // Object.is equality |
| src/lib/tms/programacion-dependencias-livianas.test.ts | Equivalencia con BASE exacta (requiere objeto Git) src/app/e/[slug]/programacion/edicion-rapida-helpers.ts: fuera de imports no cambia ninguna instrucción | Programación | no | NUEVA | AssertionError: expected [ …(73) ] to deeply equal [ …(72) ] |
