# Guía de homologación por perfil y módulo — candidato B06

Complementa `PAQUETE-ACEPTACION.md` (criterios de aprobación), `GUIA-RAPIDA-HOMOLOGACION-INICIAL.md` (15 recorridos) y `GUION-PRUEBAS-MANUALES.csv` (pasos con ID). Datos **sintéticos**, certificación fiscal **simulada**. Nada de lo que aquí se pruebe aprueba políticas contables o fiscales reales ni el paso a producción. A+B1: **NO APROBADO**.

## 1. Preparación (una sola vez)
1. Instalar el candidato B06 en Windows con MariaDB 11.8.9 (`instalar-candidato.ps1 -ConDatos`; ver `CARGA-DATOS-SINTETICOS-WINDOWS.md`). La instalación limpia ya incluye las migraciones de TMS/Reportes Semanales: **no se aplica ninguna migración adicional**.
2. Si la base ya estaba cargada y sellada (caso UAT-04), ejecutar el complemento financiero (`COMPLEMENTO-FINANCIERO-UAT04.md`): primero `--ensayo`, luego la carga real. Es solo-INSERT, conserva lo existente y se detiene ante cualquier conflicto.
3. Anotar la huella del esquema y el SHA del candidato en el acta.

## 2. Perfiles
| Perfil | Quién | Debe poder | NO debe poder (negativo obligatorio) |
|---|---|---|---|
| Contador A | `u91` | Registrar/consultar partidas, CxC/CxP, Tesorería (solicitar), Programación y Seguimiento de su empresa | Autorizar lo que solicitó; ver la empresa B |
| Autorizador | `u92` | Autorizar solicitudes de otro usuario | Autorizar las propias |
| Sin B1 | `u93` | Consultar lo no fiscal | Cualquier operación fiscal (403) |
| Aprobador | `u94` | Aprobar políticas/solicitudes de otros | Aprobar las propias |
| Contador B | `u98` | Operar la empresa B | Ver/editar la empresa A (aislamiento) |
| Administrador de homologación | `admin_hom` | Navegar empresas sintéticas | Sustituir B1 ni permisos por módulo |
| Reportes Semanales (`lab.*`) | admin, revisor, aprobador, lector, sin-fiscal, operador | Cada uno su permiso | Lector: importes y exportar; sin-fiscal: todo (403) |

## 3. Matriz módulo × perfil (qué comprobar)
| Módulo | Positivo | Negativo | Dónde se registra |
|---|---|---|---|
| Contabilidad — partidas | `u91` registra una partida cuadrada (Libro Diario diferencia 0.00) | Partida a período cerrado se rechaza y **la partida pendiente se conserva si el resultado es incierto** (red/5xx) y se descarta solo ante rechazo definitivo; usuario solo-consulta ve el aviso y el servidor lo rechaza | CAJ/CON del guion |
| Tesorería — desembolsos | Desembolso a **PROVEEDOR identificado** se emite: Dr Proveedores / Cr Tránsito; conciliación: Dr Tránsito / Cr Bancos; deshacer conciliación y anular revierten | Desembolso tipo **OTRO/EMPLEADO sin origen vinculado** se **rechaza** (`DESEMBOLSO_SIN_CLASIFICACION_CONTABLE`) y no deja eventos, asientos ni movimientos; el voucher y el estado AUTORIZADO se conservan | TES del guion; UAT-04 |
| CxP | Registrar factura; elegir **moneda de la factura** (GTQ/USD) es explícito y opcional; la vista previa usa la elegida | Sin elegir moneda queda «SIN MONEDA» (nunca se infiere ni se asigna retroactivamente) | CXP del guion |
| Programación (Operaciones) | Viaje propio con unidad/piloto; piloto adicional (empleado piloto); reprogramación a día libre; cancelación libera la ventana | Solape de unidad/piloto = 409 sin residuo; reprogramar a ventana ocupada = 409; cancelado no se edita; otra empresa/sin sesión no programan | grupo `operaciones` del navegador |
| Seguimiento / Centro de control | Excepciones, indicadores y CSV coinciden; **«Pendiente de clasificación fiscal»** lista los viajes sin entidad (de clientes vinculados a la entidad del usuario) | Sin importes ni documentos; cancelados no aparecen; sin vínculo vigente cliente↔entidad no se revela; la plataforma **no asigna** entidad; lector sin importes; sin-fiscal 403; otra empresa 0 | I50–I60 (f8) |
| Reportes Semanales → Facturación → CxC | Viaje→reporte→factura→cobro→Mayor→reversión→refacturación | Reintentos no duplican; lector no genera; sin B1 403 | I1–I49 (f8) |
| Seguridad/aislamiento | Cada perfil solo ve su empresa | Cualquier fuga entre `qa` y `qb` es un hallazgo P0 | SEG del guion |

## 4. Registro de resultados
Para cada paso: **Aprueba / Rechaza / Bloqueado**, evidencia (captura o cifra), usuario y fecha. Un paso «Rechaza» abre un hallazgo con ID del guion. No se marca aprobado un módulo con algún paso «Rechaza» (criterio de `PAQUETE-ACEPTACION.md` §6).

## 5. Fuera de alcance de esta homologación
Emisión fiscal real, IVA/redondeo (D-1…D-6, N-1…N-5), reparto de cobros en facturas multiviaje (H3), aprobación contable real de las reglas TES_* y toda carga de datos reales.
