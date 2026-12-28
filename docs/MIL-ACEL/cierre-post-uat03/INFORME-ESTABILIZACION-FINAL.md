# Informe de estabilización final y preparación de puesta en marcha

Rama `claude/mil-acel-cierre-post-uat03`. **SHA de código verificado en CI: `f0d893aa5bdec323ac36eb40bc1b50d1e7d16246`** (el commit posterior solo agrega este informe). Candidatos `6b4938c7` y `eb89f808` intactos; sin tocar `main`, producción, datos reales, PriceSmart, RRHH ni SKAS; **A+B1 NO APROBADO**; guardas de Compras sin cambios.

## CI sobre `f0d893aa`
| Workflow | Run | Resultado |
|---|---|---|
| Hostinger homologación | 52409211561 | éxito |
| Hostinger paquete | 52409215835 | éxito |
| MIL-ACEL CxC | 52409220658 | éxito |
| Integración amplia | 52409224731 | 15/16; solo `historial-completo-compras` (rojo por diseño, documentado) |
| Windows PowerShell 5.1 (instalación segura) | 52409212344 | éxito (22 comprobaciones funcionales) |

## P0 — Integridad transaccional (VERIFICADO TÉCNICAMENTE)
- **Orden canónico único** de bloqueos: empresa/entidad → anticipo → devolución → cuenta bancaria → desembolso. Los puntos de entrada de Tesorería (anular, emitir transferencia, conciliar manual/automático, deshacer) llaman a `prebloquearCadenaDevolucionTx` antes de bloquear cuenta o desembolso; la sincronización de pendientes también.
- **Lecturas de evidencia protegidas:** el desembolso se lee `FOR UPDATE` al derivar el estado (conciliación y eventos dependen de ese bloqueo).
- **Reintentos acotados:** deadlock → hasta 3 intentos con rollback completo previo y espera aleatoria (Tesorería `conTxTes` y CxC `transaccionCobro`); el timeout de bloqueo no se reintenta (409). Cada intento es una transacción nueva: no se duplican efectos.
- **Esquema no ignorado tras escribir:** la sincronización se divide en fase de lectura (tolera esquemas parciales) y fase de escritura (cualquier error se propaga y revierte todo).
- **Pruebas (MariaDB real):** 4 rondas de carrera conciliar ⇄ anular (estado final siempre coherente, sin deadlock visible, un solo evento/reverso, historial continuo); rollback integral ante falla de esquema (sin conciliación, sin cambio de estado, sin asientos); reintento idempotente.

## P0 — Instalación segura (VERIFICADO TÉCNICAMENTE con ejecutables simulados)
- Preflight con dos modos (`Previo`: carpeta aún no existe; `Instalacion`: carpeta con el proyecto) — contradicción corregida.
- Identidad **exacta** (ejecutable, `--datadir`, `--port`, loopback) mediante análisis de la línea de comandos; sin `Contains`/`like`. Antes de detener: marca propia en el datadir y socket en escucha perteneciente al PID. Nunca se fuerza el cierre ni se borra el datadir.
- Documentación coherente: el instalador oficial usa nombres fijos (`hom_sintetico`, `hom_control`, `hom_app`, `hom_verif`) y el aislamiento es una instancia MariaDB nueva.
- CI en Windows PowerShell 5.1 (parser + pruebas funcionales: ambos modos, datadir ajeno, anidado, puerto ocupado, señuelos de prefijo/puerto/ejecutable/sin marca, iniciar/estado/detener), todo con instancias desechables.

## P1
- UX: aviso visible si falla la sincronización automática, con «Reintentar sincronización»; nombres de responsables en historiales de devoluciones, órdenes de compra, vouchers, cheques recibidos/posfechados, tránsitos, transferencias y movimientos.
- **Simulación integral sintética de enero 2027** (prueba automatizada): 12 facturas, 4 anticipos con aplicación, 3 devoluciones por Tesorería conciliadas, 6 facturas CxP; partida doble, eventos con asiento, balance y acumulado coherentes, y cartera/proveedores/bancos/anticipos contra Mayor con residuo `0.00`.
- `instalar-candidato.ps1` (instalación reproducible) y `GUIA-ACEPTACION-WALTER.md`.
- Respaldo/restauración: ya cubiertos y re-ejecutados en esta corrida (`probar-restauracion` en homologación; R09 en la integración amplia).

## Limitaciones reales
- Windows: MariaDB **simulada** en CI; falta la primera ejecución con MariaDB 11.8.9 real en la máquina de Walter. `instalar-candidato.ps1` no se probó de extremo a extremo (usa git/npm/node reales); sí sus piezas.
- Reintentos de deadlock sobre callbacks que solo operan sobre la base; no aplican a flujos con efectos externos (no los hay en estas rutas).
- Pruebas de carga: no se agregó una nueva; sigue vigente la evidencia previa de 10 000 registros y la simulación de enero es de volumen funcional, no de estrés.
- La simulación fija la fecha del sistema a 2027-02-01 solo dentro de la prueba (las operaciones rechazan fechas futuras).
- Nombres de usuario: aún faltan otros paneles (reglas fiscales, políticas, dimensiones, adjuntos, gastos operativos, etc.).
- Pendientes no técnicos sin cambio: A+B1, decisiones del dossier, política de autorización por umbral, datos reales/retención, ensayos de corte y revisión de seguridad en servidor real.
