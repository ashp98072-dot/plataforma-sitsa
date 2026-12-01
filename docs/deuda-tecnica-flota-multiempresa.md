# Deuda técnica: diez fallos de edición multiempresa de Flota

Estado: **abierta; no corregida ni omitida**. Alcance independiente del cierre funcional CB2. La [comparación CI](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46707097136) ejecutó 24 pruebas en cada uno de `903ac4ed396e7a87d8e81348413a2a23fea2e741`, #704 `e020580d28f7b3d7951357ad90c2886f1f832d81`, main+#704 `f81793f1f286196203234b8b1499b9016ce51153` y main+#704+#714 `ab22ebf10b784e45a7a356f8b469788b7d9ad022`. Los mismos diez nombres, estados y primeras líneas de fallo coinciden; las cuatro tareas terminaron fallidas. Las trazas completas no se equipararon automáticamente. El doble de `getPool` sin configuración transaccional es una explicación respaldada por lectura de código, no una corrección ni prueba de comportamiento productivo.

Archivo: `src/lib/flota/edicion-vehiculos-multiempresa.test.ts`, grupo `PATCH /flota/vehiculos — backend`.

| Caso | Primera línea del fallo |
| --- | --- |
| A. propietaria normal: edita; el UPDATE va acotado por la empresa propietaria | expected 500 to be 200 |
| B2. la operación de taller de un vehículo compartido sigue disponible sin el permiso transversal | expected 500 to be 200 |
| C. otra empresa CON permiso transversal: edita todos los campos normales, filtros incluidos, y la propiedad NO cambia | expected 500 to be 200 |
| C2. un empresa_id enviado por el cliente se ignora: manda la propietaria leída de la BD | expected 500 to be 200 |
| D. Encargado de Taller edita vehículos compartidos de cualquier empresa propietaria | expected 500 to be 200 |
| E. Admin General conserva bypass administrativo | expected 500 to be 200 |
| 2. usuario de Taller sin acceso directo a la propietaria edita vehículo compartido visible | expected 500 to be 200 |
| 6. la edición transversal no transfiere la propiedad | expected 500 to be 200 |
| 7. lo que solo define la empresa dueña sigue siendo 403 | expected 500 to be 403 |
| auditoría: solo la edición transversal se registra una sola vez | expected vi.fn() to be called once, but got 0 times |

Los nombres completos y mensajes originales, incluidos los textos omitidos en esta tabla para brevedad, están en los [cuatro reportes JSON de Actions](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46707097136). No hay responsable ni fecha acordados en esta sesión. Resolver mediante trabajo separado: diagnosticar el pool y los dobles, mantener las aserciones de permisos y auditoría, ejecutar la suite sin omisiones y revisar si aparecen fallos adicionales. No cerrar esta deuda por el resultado de CB2.
