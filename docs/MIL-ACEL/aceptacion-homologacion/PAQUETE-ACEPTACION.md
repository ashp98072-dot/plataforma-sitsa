# Paquete de aceptación — homologación empresarial (MIL-ACEL-HOSTINGER-03 P1)

**Estado:** documentación **IMPLEMENTADA**. Los recorridos que sustentan cada resultado esperado están **VERIFICADOS TÉCNICAMENTE en CI** contra el artefacto de homologación (`next start`, NODE_ENV=production). **No PROBADO por personas en un servidor real ni APROBADO PARA PRODUCCIÓN.** A+B1: **NO APROBADO.** Cobertura de la matriz sin cambios: **177/195 = 90,8 %**. Todos los datos son **sintéticos**; la certificación fiscal es **simulada**.

## 1. Contenido
| Documento | Para qué sirve |
|---|---|
| `GUION-PRUEBAS-MANUALES.csv` (770 filas, 13 módulos) | Una fila por operación: rol, resultado esperado, cifras de control, columnas para anotar lo obtenido y **Aprueba/Rechaza** |
| Este documento | Roles, cifras de control clave, criterios de aprobación/rechazo, alcance excluido |
| `REGISTRO-DIFERENCIAS-MILENIUM.csv` | Diferencias entre Milenium y la plataforma en homologación, impacto y tratamiento |
| `PLAN-CONTINGENCIA-S09.md` | Plan documental de contingencia y paralelo (sin ejecutar migración) |

El guion **no inventa resultados**: la columna «Operación y resultado esperado» es literalmente lo que el recorrido automatizado exige y supera en CI (`consolidado-navegador.mjs`, `capturas-f8.mjs`; la última columna indica archivo y línea). Se regenera con `node scripts/hostinger/generar-guion-aceptacion.mjs` y una prueba impide que quede desactualizado.

## 2. Preparación del servidor de pruebas (resumen; detalle en HOSTINGER-02 y en `infra/homologacion/`)
`preflight → preparar → instalar → sembrar (arnés de recorridos con hom_app; para Reportes Semanales: laboratorio-f2 --perfil=homologacion) → sellar → endurecer → usuarios → probar-aislamiento`. El comando `usuarios` crea `admin_hom` y asigna **contraseña aleatoria propia** a los usuarios sembrados u91, u92, u93, u94 y u98 (que nacen sin contraseña utilizable); las credenciales quedan en `hom-usuarios.txt` (0600, fuera del paquete) y se entregan por canal seguro.

## 3. Usuarios de demostración y roles
| Usuario | Rol de prueba | Qué debe poder / no poder hacer | Empresa / entidad |
|---|---|---|---|
| `u91` Contador A | Contabilidad con B1 asignado | Registrar y consultar en su entidad; no aprueba lo que él mismo solicita | Empresa sintética A (`qa`) |
| `u92` Autorizador A | Autorizador independiente | Autoriza solicitudes de otro usuario; **no** autoriza las propias (segregación) | `qa` |
| `u93` Sin B1 | Contabilidad **sin** acceso fiscal | Debe recibir **403** en lo fiscal (prueba de acceso denegado) | `qa` |
| `u94` Aprobador | Aprobador independiente | Aprueba políticas/solicitudes de otros | `qa` |
| `u98` Contador B | Otro contador | Prueba de aislamiento y segregación entre usuarios | `qa` / `qb` según prueba |
| `admin_hom` (id 7090) | Administrador de homologación | Navega todas las empresas sintéticas; **no** sustituye B1 ni permisos por módulo | `qa` y `qb` |
| Usuarios `lab.*` (REP-SEM) | Reportes Semanales: `lab.admin`, `lab.aprobador`, `lab.revisor`, `lab.lector`, `lab.sin-fiscal`, `lab.operador`… | Solo existen si se sembró el laboratorio REP-SEM (§2); cada uno ejerce un permiso distinto (aprobar, revisar, solo lectura, sin B1) | `lab-uno` / `lab-dos` |

## 4. Cifras de control clave (todas citadas del guion; el ID permite ubicar el paso)
| Módulo | Operación y cifra de control | ID del guion |
|---|---|---|
| Facturación | Borrador por Q1,680.00 (base 1,500.00 + IVA 180.00); edición recalcula a 2,200.00 + 264.00 = 2,464.00; con IVA incluido el total exacto es Q2,714.00 | FAC-173, FAC-174, FAC-175 |
| Facturación / CxC | Factura a crédito: Clientes +1,120; cobro parcial 420.00 deja saldo 700.00; el cobro de 700.00 deja la cartera en 0; el Mayor de Clientes vuelve al inicial y el Banco sube 1,120 | FAC-152, FAC-154, FAC-157, FAC-162 |
| Facturación | Asiento de venta: Clientes +1,120.00, Ventas −1,000.00, IVA −120.00; un solo reverso (Clientes −784.00) y repetir la anulación no lo duplica | FAC-194, FAC-199 |
| Cuotas | Cobro parcial 550.00; saldos por cuota 0.00 / 196.67 / 373.33; Mayor de Clientes −550.00 | CXC-002, CXC-003 |
| Compensaciones | Mayor de Clientes −400.00 y de Proveedores −400.00 sin movimiento bancario | CXC-012 |
| Crédito | Límite = exposición + 112.00: exceso de Q0.01 **se rechaza**; llegar exactamente a 112.00 **se permite**; el cobro libera el crédito | CXC-018, CXC-022, CXC-024, CXC-026 |
| Compras / CxP | Devolución parcial 4 de 10 → Q240.00; una sola nota; pasivo −Q240.00 una vez; con ambas notas −Q1,000.00 | CXP-073, CXP-075, CXP-078 |
| Retenciones | Constancias Q250.00 / Q300.00; conciliación detecta Q350.00 sin constancia; con las tres constancias diferencia 0.00 | CXP-030, CXP-032, CXP-036, CXP-037 |
| Tesorería | Depósito en tránsito Q1,000 (tránsito +1000, proveedores −1000, banco sin cambio) y su liquidación; disponibilidad: contable 3000.00, bancario 3250.00, egresos en tránsito 150.00, compromisos 100.00 | FAC-010, FAC-015, FAC-029 |
| Tesorería | Comisión bancaria 35.50 e interés 12.25 contabilizados por el escritor; cobro con cheque: Bancos +1,120, Clientes −1,120 | FAC-048, TES-039 |
| Fondos y liquidaciones | Fondo Q1,000 → Q850 liquidados → Q150 devueltos (un ingreso y un desembolso); entrega Q500, respaldo Q600, reintegro Q100 exacto | CXP-100, CAJ-041…CAJ-049, CAJ-057 |
| Caja chica | Arqueo que no cuadra **registra la diferencia y no ajusta**; el saldo no se vuelve negativo; evidencia inmutable | CAJ-001…CAJ-025 (caja chica, activos y presupuestos) |
| Presupuestos | Línea de 800.00 y comparativo contra el registrado exacto del Mayor | CAJ-026, CAJ-027 |
| Inventario de canecas | Costo FIFO exacto de las capas (6×Q125.00 + Q0.03 de gastos, 4×Q130.00) y salida de 5 canecas que cruza capas | CAN-002 y siguientes |
| Notas fiscales | Nota aplicada: cartera Q820.00 y el Mayor de Clientes baja Q100.00 una sola vez; reversa autorizada: Q1,020.00 / Q200.00 | FIS-052, FIS-053, FIS-059, FIS-060 |
| Estados entre entidades | Ventas comunes 1,000.00 y 700.00; agregación informativa 1,700.00 rotulada **no consolidada** | EST-003, EST-007 |
| **Reportes Semanales** | Viaje → Reporte → Factura (idempotente: 4 reintentos = la misma factura) → certificación simulada → CxC → cobro → conciliación → Mayor → reversión → anulación fiscal simulada → refacturación; **residuo no explicado 0.00** en cartera y bancos | REP-001…REP-042 |

## 5. Procedimiento de ejecución
1. Elegir un módulo y su rol; ejecutar cada fila **en el orden del guion** (los pasos de una sección dependen de los anteriores).
2. Anotar el resultado real y las cifras observadas; adjuntar captura cuando la fila muestre un importe.
3. Marcar **Aprueba** solo si el resultado coincide exactamente con el esperado (importes al centavo, estados, mensajes y códigos de acceso).
4. Cualquier divergencia: **Rechaza**, anotar la evidencia y detener el módulo (no se «corrige» el dato a mano en la base).

## 6. Criterios de aprobación y rechazo
**Se aprueba el módulo** si: (a) el 100 % de sus filas está en Aprueba; (b) todas las cifras de control coinciden al centavo; (c) las pruebas negativas (usuario sin B1, sin permiso, otra empresa, segregación) devuelven acceso denegado y **no dejan efectos** (sin asiento, sin documento, sin cambio de Mayor); (d) ninguna operación repetida duplica documentos, cobros ni asientos; (e) el residuo contable de las conciliaciones es **0.00**.
**Se rechaza** si ocurre cualquiera de: una cifra distinta, un acceso indebido (cruce de empresas, falta de B1, auto‑autorización), un duplicado, un asiento descuadrado, un error 5xx del servidor, o la aparición de datos que no sean sintéticos.
**Se aprueba el paquete** cuando todos los módulos del primer alcance están aprobados, el registro de diferencias tiene decisión de Walter en cada fila «PENDIENTE», y ChatGPT acepta la evidencia. Aprobar el paquete **no** equivale a APROBADO PARA PRODUCCIÓN.

## 7. Funcionalidad EXCLUIDA del primer alcance
Certificación FEL real (D07), factura especial FESP (D09), archivo ASISTE LIBROS (O03), migraciones y datos históricos (O08, S01, S03, S06, S07, S09), RRHH/SKAS y planillas (P01–P06, Q05), rendimiento con volumen real (R08), UAT con usuarios reales y capacitación (R11), políticas contables reales, correo y servicios externos. Detalle y tratamiento en `REGISTRO-DIFERENCIAS-MILENIUM.csv`.

## 8. Evidencia que se entrega con la aceptación
Guion completo con resultados y capturas; informe de CI del SHA evaluado (4 flujos de trabajo); salida de `probar-aislamiento`; registro de diferencias con decisiones; acta de aceptación o rechazo firmada.
