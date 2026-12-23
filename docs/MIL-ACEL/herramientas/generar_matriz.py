#!/usr/bin/env python3
"""Genera la matriz de cobertura MIL-ACEL-01 (CSV + XLSX + resumen JSON).

Uso (desde la raíz del repo):  python3 docs/MIL-ACEL/herramientas/generar_matriz.py
Fuente de verdad: la lista FILAS de este archivo (clasificación hecha a mano con la evidencia citada).
El script verifica que cada ruta citada exista en el árbol y falla si no (evita evidencias inventadas).
"""
import csv, json, os, re, sys
from collections import Counter, defaultdict

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SALIDA = os.path.join(RAIZ, "docs", "MIL-ACEL")

CLASES = {
    1: "Implementada y verificada", 2: "Implementada parcialmente", 3: "Implementada pero no integrada",
    4: "Implementada pero bloqueada", 5: "Diseñada sin implementación", 6: "No desarrollada",
    7: "Omitida en planes anteriores", 8: "Pendiente de decisión de negocio", 9: "No aplicable",
    10: "No verificable por falta de evidencia",
}
ESTADOS = {  # (implementación, integración)
    1: ("Completa", "Integrada"), 2: ("Parcial", "Parcial"), 3: ("Completa o parcial", "No integrada"),
    4: ("Completa", "Bloqueada"), 5: ("No (diseño o laboratorio)", "No"), 6: ("No", "No"),
    7: ("No", "No"), 8: ("Sin definir", "Sin definir"), 9: ("No aplica", "No aplica"), 10: ("Desconocida", "Desconocida"),
}
# Criterio ÚNICO y mecánico (no opinión): la verificación técnica sale de la clase de la fila; NINGUNA fila tiene aprobación de negocio registrada
# (A+B1 sigue NO APROBADO y Contabilidad no ha ratificado reglas, formatos ni políticas). Aprobación de negocio solo cambia con evidencia firmada.
VERIF_TEC = {1: "Sí (código + pruebas)", 2: "Parcial (laboratorio/CI)", 3: "Parcial (laboratorio/CI)", 4: "Sí (bloqueada)", 5: "No (solo diseño o laboratorio sin operación)",
             6: "No", 7: "No", 8: "No", 9: "No aplica", 10: "No verificable"}
APROB_NEG = {1: "Sin aprobación registrada", 2: "Sin aprobación registrada", 3: "Sin aprobación registrada", 4: "Sin aprobación registrada", 5: "Sin aprobación registrada",
             6: "Sin aprobación registrada", 7: "Pendiente de definición", 8: "Pendiente de definición", 9: "No aplica", 10: "Sin evidencia"}
CAMPOS = ["ID", "Módulo", "Funcionalidad", "Descripción del proceso", "Evidencia en Milenium", "En NOVALVION",
          "Archivos de implementación", "Tablas", "Rutas API", "Interfaz", "Pruebas existentes", "Dependencias",
          "Estado de implementación", "Estado de integración", "Validación de negocio", "Riesgos", "Trabajo pendiente",
          "Prioridad", "Responsable recomendado", "Esfuerzo estimado (días-persona)", "Criterio verificable de finalización",
          "Clase", "Clasificación", "Verificación técnica", "Aprobación de negocio"]

FILAS = []

def r(id, mod, nombre, mil, clase, pend, prio, resp, esf, crit, desc="", arch="", tablas="", api="", ui="", pruebas="",
      deps="", riesgo="", neg="Pendiente: sin validación de Contabilidad"):
    FILAS.append(dict(id=id, mod=mod, nombre=nombre, mil=mil, clase=clase, pend=pend, prio=prio, resp=resp, esf=esf,
                      crit=crit, desc=desc or nombre, arch=arch, tablas=tablas, api=api, ui=ui, pruebas=pruebas,
                      deps=deps, riesgo=riesgo, neg=neg))

AUD = "AUDITORIA-MILENIUM-CONTABILIDAD-FACTURACION"
M1B = "MILENIUM-M1B-CALIBRACION-PROCESOS"
MC5 = "MIL-CONT-05-INVENTARIO-PLAN-SUSTITUCION"
SOL = "Solicitado en MIL-ACEL-01 §3; sin evidencia directa de uso en Milenium"
NOEV = "Sin evidencia"
CX = "Codex"; CL = "Claude"; CT = "Contabilidad"; NG = "Administración/Negocio"; TI = "TI/Hostinger"

# ───────────── A. Configuración general ─────────────
S = "A Configuración"
r("A01", S, "Empresas y entidades fiscales", f"{AUD} §2.2 (12 carpetas de empresa; KT y Mónaco con FEL)", 1,
  "Confirmar lista final de empresas/entidades a migrar", "P0", CT, 1, "Lista aprobada cargada; cuentas y bancos por entidad",
  arch="src/lib/contabilidad/entidades.ts;src/lib/contabilidad/ambito.ts", tablas="cont_entidades",
  api="contabilidad/entidades", ui="contabilidad/entidades", pruebas="entidades.test.ts;ambito.test.ts")
r("A02", S, "Sucursales y establecimientos fiscales", f"{AUD} §7.2 (establecimiento 1 en f50)", 5,
  "Modelar establecimiento y dirección fiscal por emisor FEL (hoy fel_emisores solo guarda el modo)", "P0", CL, 3,
  "Emisor con establecimiento/dirección validado contra datos de Milenium", tablas="fel_emisores", arch="sql/migrate-2026-10-fel-2a-modelo.sql")
r("A03", S, "Catálogo de monedas", f"{AUD} §4.1 (g01 con 175 monedas; todo se factura en GTQ)", 2,
  "Hoy solo GTQ/USD como CHAR(3) por documento; sin catálogo ni validación central", "P1", CX, 2,
  "Catálogo de monedas por empresa con vigencia", tablas="cont_cuentas_bancarias;fact_facturas", arch="docs/MIL-CONT-07A/CXC-MONEDAS-ESTADO.md")
r("A04", S, "Tipos de cambio", f"{AUD} §4.1 (g02 sin tasas útiles; todo GTQ)", 8,
  "Decidir si habrá operación en USD (Codex ya maneja cobros USD en CxC) y quién publica la tasa; sin tabla de tasas", "P1", NG, 4,
  "Política de tasa documentada y tabla de tasas con vigencia y auditoría", riesgo="Conflicto: Milenium solo en GTQ pero NOVALVION ya registra USD")
r("A05", S, "Usuarios, roles y permisos granulares", "Plataforma propia (no es función de Milenium)", 1,
  "Mantener; añadir permisos tes_* y de cierre al catálogo cuando se aprueben", "P0", CL, 1, "Permisos nuevos en catálogo con pruebas",
  arch="src/lib/permisos-catalogo.ts;src/lib/permisos.ts", tablas="usuarios", pruebas="permisos-catalogo.test.ts;permisos-shared.test.ts")
r("A06", S, "Centros de costo en contabilidad", f"{AUD} §9 (partidas con centro de costo y proyecto; estado de resultados por centro)", 7,
  "Los asientos de NOVALVION no tienen centro de costo ni proyecto (solo existe centros_costo en RRHH). Confirmar con Contabilidad si se usan", "P1", CT, 6,
  "Centro de costo en detalle de asiento + reporte por centro, o decisión documentada de no usarlo", tablas="centros_costo (solo RRHH)",
  arch="src/lib/rrhh/centros-costo.ts", riesgo="Facturación de Milenium envía CodigoCentroCosto en la adenda")
r("A07", S, "Departamentos y proyectos", f"{AUD} §5 (Ejecución de proyectos y Proyectos de ventas sin datos)", 10,
  "Verificar si alguna empresa del grupo usa estos módulos", "P3", CT, 0, "Declaración de uso/no uso por empresa")
r("A08", S, "Numeraciones y correlativos contables (pólizas, vouchers, documentos)", f"{AUD} §4.1 (f12/f12a series, co02 tipos de póliza)", 2,
  "El número de asiento es texto libre; falta política por entidad, tipo y ejercicio, y la numeración de vouchers/cheques", "P0", CT, 3,
  "Política aprobada e implementada con unicidad por entidad", arch="src/lib/contabilidad/asientos.ts", tablas="cont_asientos")
r("A09", S, "Configuración contable: cuentas por rol", f"{M1B} (póliza automática f10)", 2,
  "Roles hoy: 7 de ventas/anticipos/tránsito; falta VENTAS_BIENES y los roles de compras, pagos, bancos, planilla", "P0", CT, 3,
  "Roles completos por entidad con carga idempotente", arch="src/lib/contabilidad/cuentas-rol.ts;docs/CONTABILIDAD-PARAMETRIZACION-ROLES-BANCOS.md",
  tablas="cont_cuentas_rol", neg="Parcial: mapeo de 7 roles confirmado por Contabilidad (KT y Mónaco)")
r("A10", S, "Configuración fiscal por entidad (IVA, retenciones, ISR proveedor)", f"{AUD} §4.1 (cc17 rangos; IVA 12 % incluido)", 2,
  "ISR proveedor M3B1_V1 confirmado; falta IVA/redondeo de ventas y retención de IVA como configuración explícita", "P0", CT, 3,
  "Configuración fiscal completa con vigencias", arch="src/lib/contabilidad/cxp/isr-proveedor.ts;src/lib/facturacion/impuestos.ts",
  tablas="cxp_proveedor_fiscal;fact_entidad_config", neg="Parcial: ISR proveedor y redondeo confirmados por Contabilidad")
r("A11", S, "Parámetros por empresa", "Plataforma propia", 2, "Inventariar parámetros requeridos por cada módulo contable", "P1", CL, 2,
  "Pantalla de parámetros con auditoría", tablas="fact_empresa_perfil", api="facturacion/empresa")
r("A12", S, "Catálogo maestro de clientes", f"{AUD} §4.1 (cc01 con 214 clientes, 52 campos)", 2,
  "Homologar clientes de Milenium; Codex aún debe decidir si clientes/empresa requieren autorización fiscal por entidad", "P0", CX, 4,
  "Clientes migrados sin duplicados y con NIT validado", arch="src/lib/clientes;src/lib/facturacion/acceso.ts", tablas="fact_cliente_perfil",
  api="facturacion/clientes", ui="facturacion", deps="CXC-AUTORIZACION-PENDIENTE.md")
r("A13", S, "Catálogo maestro de proveedores", f"{AUD} §4.1 (cc02); {MC5}", 2,
  "Homologar código, NIT, cuentas y duplicados con Contabilidad", "P0", CT, 3, "Proveedores migrados y configuración fiscal completa",
  arch="src/lib/compras/proveedores.ts;src/lib/contabilidad/cxp/proveedor-fiscal.ts", tablas="compras_proveedores;cxp_proveedor_fiscal",
  api="contabilidad/cxp/proveedores", ui="compras;contabilidad/cxp")
r("A14", S, "Segregación de funciones transversal", f"{M1B} (HECHOP/REVP/AUTP en bancos)", 8,
  "Hay controles parciales (F6, CxP); falta una política única ratificada por la administración", "P0", NG, 2, "Política ratificada y aplicada por módulo")
r("A15", S, "Flujos de autorización contable", f"{M1B}; b03 HECHOP/REVP/AUTP", 2,
  "Existen autorizaciones de períodos (C3C-11); faltan pagos, cheques y partidas", "P0", CL, 5, "Flujo por tipo de documento con pruebas de revocación",
  arch="src/lib/contabilidad/politicas-autorizacion.ts", tablas="cont_regularizacion_politicas")

# ───────────── B. Contabilidad general ─────────────
S = "B Contabilidad general"
r("B01", S, "Catálogo de cuentas", f"{AUD} §9 (co01: 658 cuentas, estructura configurable)", 2,
  "Importar las 658 cuentas por entidad; hoy hay 18 homologadas (10 KT, 8 Mónaco) según el documento de homologación", "P0", CT, 3,
  "Catálogo completo cargado y conciliado con co01", arch="src/lib/contabilidad/ambito.ts;docs/CONTABILIDAD-HOMOLOGACION-MILENIUM-KT-MONACO.md",
  tablas="cont_cuentas", api="contabilidad/cuentas", ui="contabilidad/configuracion")
r("B02", S, "Estructura jerárquica de cuentas (padre/hijo, imputabilidad)", f"{AUD} §9 (multinivel)", 6,
  "El catálogo solo tiene nivel; el código lo reconoce como pendiente (cuenta-resultado.ts)", "P0", CL, 3,
  "Jerarquía e imputabilidad definidas; reportes por nivel", arch="src/lib/contabilidad/cuenta-resultado.ts")
r("B03", S, "Partidas manuales con cuadre", f"{AUD} §9 (co02/co03)", 1, "Mantener; añadir numeración y centro de costo si se decide", "P0", CL, 1,
  "Cuadre exacto, período abierto, auditoría", arch="src/lib/contabilidad/asientos.ts", tablas="cont_asientos;cont_asiento_detalle",
  api="contabilidad/asientos", ui="contabilidad", pruebas="asientos.test.ts;captura.test.ts")
r("B04", S, "Partidas automáticas (ventas, cobros, pagos, compras, bancos, planilla)", f"{AUD} §9 (f10 póliza automática)", 3,
  "Solo existe la propuesta de partida de venta; ningún flujo registra el asiento automáticamente", "P0", CX, 12,
  "Cada evento económico genera su asiento idempotente y trazable", arch="src/lib/facturacion/poliza-venta.ts;src/lib/contabilidad/factura-emitida.ts",
  pruebas="poliza-venta.test.ts;factura-emitida.test.ts", riesgo="Doble efecto contable si se mezclan fuentes")
r("B05", S, "Partidas recurrentes", SOL, 10, "Confirmar con Contabilidad si se usan", "P3", CT, 0, "Declaración de uso")
r("B06", S, "Libro Diario", f"{AUD} §14", 1, "Homologar formato con Contabilidad", "P0", CL, 1, "Comparación contra casos aprobados",
  arch="src/lib/contabilidad/reportes/reportes.ts", api="contabilidad/reportes/diario", ui="contabilidad/reportes",
  pruebas="reportes.test.ts;reportes.db.test.ts")
r("B07", S, "Libro Mayor", f"{AUD} §14", 1, "Homologar formato con Contabilidad", "P0", CL, 1, "Comparación contra casos aprobados",
  arch="src/lib/contabilidad/reportes/reportes.ts", api="contabilidad/reportes/mayor", ui="contabilidad/reportes", pruebas="reportes.db.test.ts")
r("B08", S, "Auxiliares contables por tercero (clientes, proveedores, bancos)", f"{AUD} §14", 6,
  "No hay auxiliares por tercero conciliados con el Mayor", "P1", CX, 6, "Auxiliar CxC/CxP/Bancos cuadra a centavo con el Mayor")
r("B09", S, "Balance de comprobación", f"{AUD} §14", 1, "Homologar formato con Contabilidad", "P0", CL, 1, "Comparación contra casos aprobados",
  arch="src/lib/contabilidad/reportes/reportes.ts", api="contabilidad/reportes/balance", pruebas="reportes.db.test.ts;periodos-reportes.test.ts")
r("B10", S, "Calendario y períodos contables", f"{AUD} §9 (coperiodoscontables)", 1, "Cargar calendario 2027 y verificar permisos", "P0", CT, 1,
  "Ejercicio 2027 con 12 períodos abiertos", arch="src/lib/contabilidad/calendario.ts;src/lib/contabilidad/periodos.ts",
  tablas="cont_periodos_cierres;cont_periodos_historial", api="contabilidad/ejercicios", ui="contabilidad/calendario;contabilidad/periodos",
  pruebas="calendario.test.ts;periodos.test.ts")
r("B11", S, "Apertura y cierre de períodos", f"{AUD} §9 (reportes tipo cierre)", 2,
  "Control y diagnóstico existen; cierre definitivo no está acreditado (C3C-13)", "P0", CL, 5, "Cierre mensual ensayado con escritores concurrentes",
  arch="src/lib/contabilidad/periodos-control.ts;src/lib/contabilidad/cierre-diagnostico.ts", api="contabilidad/periodos-control")
r("B12", S, "Cierre mensual (precontable, expediente, evidencia)", f"{AUD} §9", 2, "Falta la ejecución definitiva y su aceptación", "P1", CL, 4,
  "Expediente de cierre aprobado por Contabilidad", arch="src/lib/contabilidad/precontable.ts;src/lib/contabilidad/expediente.ts",
  tablas="cont_control_diagnosticos", pruebas="expediente.integration.test.ts")
r("B13", S, "Cierre anual y regularización de resultados", f"{AUD} §9 (partidas de cierre, administrador financiero)", 2,
  "Simulación y propuesta existen; falta ejecución, apertura y cuentas de resultado aprobadas", "P0", CT, 8,
  "Cierre 2026 y apertura 2027 ejecutados y cuadrados en ensayo", arch="src/lib/contabilidad/regularizacion.ts;src/lib/contabilidad/propuesta-regularizacion.ts",
  tablas="cont_regularizacion_borradores;cont_regularizacion_decisiones", riesgo="Sin esto no hay saldos de apertura confiables")
r("B14", S, "Ajustes contables", f"{AUD} §9", 2, "Solo vía partida manual; sin tipo de póliza de ajuste", "P1", CL, 2, "Tipo de ajuste con motivo y reverso")
r("B15", S, "Reversiones y anulaciones de partidas", f"{AUD} §9", 6, "No hay contra-asiento ni anulación de partidas", "P0", CL, 4,
  "Contra-asiento vinculado al original, idempotente", riesgo="Necesario para anular pagos y cheques")
r("B16", S, "Saldos iniciales", f"{M1B}; {MC5} P2", 5, "Existe un laboratorio de importación sin operación; falta el procedimiento definitivo", "P0", CL, 5,
  "Saldos 2027 importados y conciliados con Milenium", arch="src/lib/contabilidad/importacion-lab.ts", ui="contabilidad/importacion-lab")
r("B17", S, "Traslado de saldos entre ejercicios", f"{AUD} §9", 5, "Ligado a cierre anual B13 y apertura B16", "P0", CL, 3, "Arrastre verificado", deps="B13;B16")
r("B18", S, "Contabilidad por empresa y entidad (libros)", f"{AUD} §2.2", 1, "Ratificar política de acceso por entidad (#555)", "P0", CX, 1,
  "Aislamiento verificado por pruebas", arch="src/lib/contabilidad/ambito.ts;src/lib/contabilidad/seleccion-libro.ts")
r("B19", S, "Multimoneda y diferencias cambiarias en partidas", f"{AUD} §9 (sin uso real)", 8,
  "Depende de la decisión A04", "P2", NG, 8, "Política y asientos de diferencia cambiaria probados", deps="A04")
r("B20", S, "Trazabilidad de documento de origen", f"{AUD} §9", 2, "Existe revisión de origen de asientos; falta enlazar cada evento económico", "P0", CX, 4,
  "Cada asiento automático referencia su documento", tablas="cont_asientos_origen;cont_asientos_origen_revisiones",
  arch="src/lib/contabilidad/origen-revisiones.ts")
r("B21", S, "Importación masiva de partidas y cuentas desde Excel", f"{AUD} §9 y §15", 5, "Laboratorio sin persistencia; define el formato propio, no el de Milenium", "P0", CL, 6,
  "Importación idempotente con rechazos detallados y conciliación", arch="src/lib/contabilidad/importacion-lab.ts", deps="S01")

# ───────────── C. Compras ─────────────
S = "C Compras"
r("C01", S, "Requerimientos/solicitudes de compra", f"{AUD} §5 (módulo Requisiciones y órdenes de compra)", 1,
  "Validar que el flujo cubre el uso real", "P1", CL, 1, "Flujo aprobado por Compras", arch="src/lib/compras/requerimientos.ts",
  tablas="compras_requerimientos;compras_requerimiento_lineas", ui="compras", pruebas="requerimientos.test.ts")
r("C02", S, "Órdenes de compra", f"{AUD} §5 (menú existe, uso no medido)", 10, "Confirmar si Milenium emite OC y su volumen", "P2", CT, 5, "Decisión y, si aplica, OC con aprobación")
r("C03", S, "Recepciones de mercancía/servicio", "MIL-CONT-04 laboratorio congelado", 5, "Esperar decisiones de Bodega", "P2", CX, 8, "Recepción vinculada a factura", arch="src/lib/compras/recepcion-nucleo-laboratorio.ts")
r("C04", S, "Gastos y servicios sin recepción (factura manual CxP)", f"{MC5}", 1, "Mantener", "P0", CL, 1, "Registro con duplicados bloqueados",
  arch="src/lib/contabilidad/cxp/facturas.ts", tablas="cxp_facturas", api="contabilidad/cxp/facturas", ui="contabilidad/cxp", pruebas="cxp-m3a.db.test.ts")
r("C05", S, "Compras al crédito y al contado", f"{M1B} CXP-01", 2, "El contado no tiene flujo propio (pago inmediato)", "P1", CX, 3, "Contado registra factura y pago atómicos")
r("C06", S, "Devoluciones de compra", SOL, 6, "No existen", "P2", CX, 5, "Devolución con ajuste de CxP")
r("C07", S, "Notas de crédito/débito de proveedor", f"{MC5} (no identificadas)", 6, "No existe el flujo", "P1", CX, 6, "NC reduce saldo y reversa impuestos")
r("C08", S, "Anticipos a proveedores", f"{MC5}", 5, "Laboratorio sin operación", "P1", CX, 6, "Anticipo aplicado y devuelto con trazabilidad",
  arch="src/lib/contabilidad/cxp/anticipos-lab.ts", tablas="cxp_anticipo_lab")
r("C09", S, "Retención ISR a proveedores", f"{AUD} §4.1 (cc17)", 1, "Constancias de retención (ver O05)", "P0", CL, 1, "Regla M3B1_V1 vigente",
  arch="src/lib/contabilidad/cxp/isr-proveedor.ts", pruebas="cxp-puro.test.ts", neg="Confirmado por Contabilidad (fórmula y redondeo)")
r("C10", S, "Retención de IVA a proveedores (agente retenedor)", SOL, 8, "Decidir si aplica a alguna entidad", "P1", CT, 4, "Regla documentada con fuente verificable")
r("C11", S, "Integración Compras → CxP (preparar factura desde Compras)", f"{MC5}", 4,
  "Responde 503 AUTORIZACION_ENTIDAD_PENDIENTE hasta resolver la autorización por entidad", "P1", CX, 3, "Flujo completo con usuario real",
  arch="src/lib/contabilidad/cxp/origen-compra.ts", api="contabilidad/cxp/origen-compra", deps="O11")
r("C12", S, "Integración contable de compras", f"{M1B} (P/*)", 6, "Ninguna factura CxP genera asiento", "P0", CX, 6, "Factura CxP genera asiento idempotente", deps="B04;A09")
r("C13", S, "Control de documentos duplicados de proveedor", f"{AUD}", 1, "Mantener", "P0", CL, 0, "UNIQUE por proveedor/serie/número",
  arch="src/lib/compras/facturas-duplicadas.ts", tablas="cxp_facturas")
r("C14", S, "Anulación y autorización de facturas de proveedor", f"{M1B}", 1, "Definir autorizador", "P0", CL, 1, "Anulación con motivo y sin pagos",
  api="contabilidad/cxp/facturas/[id]/anular", pruebas="cxp-m3b1.db.test.ts")

# ───────────── D. Facturación y ventas ─────────────
S = "D Facturación y ventas"
r("D01", S, "Facturación manual con líneas (borrador)", f"{AUD} §6", 2, "MIL-ACEL-06: asumida por Claude; las 70 pruebas históricas se separaron en migración (16) y comportamiento vigente (83, MariaDB real); MIL-ACEL-07: la emisión registra la partida (laboratorio) en la misma transacción y la anulación revierte; recorrido de pantalla Borrador→Emitida→Anulada probado en navegador (F11–F13). Falta aprobación de negocio; certificación/anulación certificada solo simuladas", "P0", CL, 2,
  "Pruebas de borrador y factura en verde", arch="src/lib/facturacion/facturas.ts;src/lib/facturacion/lineas-factura.ts",
  tablas="fact_facturas;fact_factura_lineas", api="facturacion/facturas", ui="facturacion",
  pruebas="facturas.test.ts;borradores-fase1.test.ts;integracion-vigente.db.test.ts (83);integracion-mariadb.test.ts (16); job CI facturacion-fiscal-mariadb 11.8.9", riesgo="Cobertura de CI ya existente; falta validación de negocio")
r("D02", S, "Facturación de viajes (viaje cerrado → factura)", f"{AUD} §6 (Milenium no lo hace)", 4,
  "MIL-ACEL-06: protocolo fiscal transaccional de Codex adoptado y probado (fiscal-cierre 7, vigente 83); falta recorrido de navegador y regla de anulación de factura certificada", "P0", CL, 3,
  "Viaje atribuido → borrador → factura, con usuario y entidad reales", arch="src/lib/tms/atribucion-fiscal-viaje.ts",
  api="facturacion/viajes-pendientes", tablas="fact_factura_viajes", deps="O11;C. fiscal TX-01", riesgo="Bloquea el proceso principal de ingresos")
r("D03", S, "Facturación consolidada (varios viajes por factura)", f"{AUD} §6", 2, "Cubierta por integracion-vigente.db.test.ts (varios viajes por factura); pendiente de aprobación de negocio", "P0", CL, 1, "Una factura con N viajes",
  tablas="fact_factura_viajes;fact_factura_linea_viajes")
r("D04", S, "Facturación recurrente/automática por cliente", f"{AUD} §6 (Generar facturación automática)", 7,
  "Milenium la tiene; falta medir uso real", "P2", CT, 5, "Decisión de uso; si aplica, programación recurrente")
r("D05", S, "Facturas al contado y crédito", f"{AUD} §6 (7 021 de 12 529 a crédito)", 2, "Contado exige confirmación bancaria; falta recorrido con póliza", "P0", CX, 3,
  "Ambos recorridos con cobro y asiento", arch="src/lib/facturacion/cobros.ts")
r("D06", S, "Dominio FEL (estados, intentos, huella, redacción de secretos, credenciales cifradas)", f"{AUD} §7; FEL-INFILE-PLAN FEL-2", 2,
  "Modelo y máquina de estados sin red; falta proveedor real", "P0", CL, 3, "Pruebas de dominio y base verdes",
  arch="src/lib/fel/estados.ts;src/lib/fel/dominio.test.ts", tablas="fel_documentos;fel_intentos;fel_emisores", pruebas="fel.db.test.ts")
r("D07", S, "Certificación FEL real con INFILE (factura cambiaria FCAM)", f"{AUD} §7; FEL-INFILE-DATOS-FALTANTES", 5,
  "Solo existe el proveedor simulado; faltan documentación y credenciales de pruebas de INFILE, esquema XML y piloto", "P0", CL, 20,
  "Documento certificado en sandbox, luego piloto en un emisor", arch="src/lib/fel/provider.ts;src/lib/fel/providers/mock.ts",
  deps="Credenciales y documentación INFILE (Contabilidad/TI)", riesgo="Ruta crítica: sin FEL no se factura legalmente")
r("D08", S, "Notas de crédito, abono y débito electrónicas (NCRE, NABN)", f"{AUD} §8 (series NF y NA)", 5, "FEL-5 sin iniciar", "P0", CL, 8,
  "NC certificada y aplicada a cartera", deps="D07")
r("D09", S, "Factura especial (FESP)", f"{AUD} §8", 6, "No existe", "P1", CL, 5, "FESP certificada", deps="D07")
r("D10", S, "Anulación de factura", f"{AUD} §7", 2, "Anula en base interna; sin anulación fiscal FEL", "P0", CL, 3, "Anulación certificada",
  api="facturacion/facturas/[id]/anular", deps="D07")
r("D11", S, "Recuperación ante fallas de certificación (respuesta perdida)", f"{AUD} §7.5 (Milenium no lo resuelve)", 5, "Diseñado en FEL §7; falta implementarlo", "P0", CL, 5,
  "Reconsulta idempotente sin doble certificación", deps="D07")
r("D12", S, "Numeraciones fiscales (series FEL)", f"{AUD} §4.1 (f12, f50)", 5, "Series y correlativos del certificador no modelados", "P0", CL, 2, "Serie por emisor", deps="A02;D07")
r("D13", S, "IVA y tratamiento de impuestos en facturas", f"{AUD} §6 (12 % incluido)", 2, "Falta configuración explícita ratificada (IVA y redondeo)", "P0", CT, 3,
  "Reglas de IVA aprobadas y probadas", arch="src/lib/facturacion/impuestos.ts")
r("D14", S, "Retenciones sobre ventas (IVA/ISR que retiene el cliente)", f"{AUD} §6 (campos existen sin uso)", 2, "Cálculo existe; confirmar uso", "P2", CT, 2,
  "Regla aprobada", arch="src/lib/facturacion/poliza-venta.ts")
r("D15", S, "Facturación en moneda extranjera", f"{AUD} §6 (siempre GTQ)", 8, "Depende de A04", "P2", NG, 4, "Decisión", deps="A04")
r("D16", S, "Integración factura ↔ CxC", f"{AUD} §6", 2, "Cartera deriva de facturas; verificar rutas indirectas B1", "P0", CX, 3, "Recorrido factura→cobro", tablas="fact_facturas;fact_cobros")
r("D17", S, "Integración contable de ventas (póliza automática)", f"{AUD} §6", 3, "Propuesta de partida lista; no se registra", "P0", CX, 5,
  "Factura emitida genera asiento", arch="src/lib/contabilidad/factura-emitida.ts", deps="B04;A09")
r("D18", S, "Integración con Programación (atribución fiscal del viaje)", "No existe en Milenium", 2, "Helper transaccional y escritores pendientes", "P0", CX, 10,
  "Todos los escritores usan el protocolo", arch="src/lib/contabilidad/fiscal-transaccion.ts;docs/MIL-CONT-07A/MIL-FISCAL-TX-01A.md", riesgo="WIP; A+B1 no aprobado")
r("D19", S, "Reportes Semanales F1–F6 (control de facturación por cliente)", "No existe en Milenium", 1, "Integrar con el proveedor fiscal real cuando exista", "P1", CL, 3,
  "Recorrido con proveedor real", arch="claude/reportes-integracion-milenium", pruebas="CI 11.8.9 con 235 mutaciones")
r("D20", S, "Borradores de factura desde Reportes Semanales (F7)", "No existe en Milenium", 5, "MIL-ACEL-06 F7: borrador desde reporte aprobado (huella verificada, idempotente, vínculo por línea, IVA por plantilla con bloqueo si falta); nunca emite ni certifica. MIL-ACEL-07: ruta HTTP, permiso facturar_reportes, panel y recorrido de navegador 12/12 implementados; política de importe (solo monto aprobado del reporte, sin tarifa de viaje) es LABORATORIO pendiente de ratificación; falta aprobación de negocio del tratamiento de IVA", "P1", CL, 3, "Borrador con IVA configurado", deps="D13;D18", arch="src/lib/facturacion/desde-reporte.ts", pruebas="desde-reporte.db.test.ts (5, MariaDB real)", tablas="rep_linea_facturas;fact_facturas")
r("D21", S, "Prevención de facturación duplicada", f"{AUD} §6", 1, "Mantener; F7 añade UNIQUE de línea de reporte vigente y revalidación bajo bloqueo (prueba concurrente 5 llamadas → 1 factura)", "P0", CL, 0, "UNIQUE(plan_id) y bloqueo ordenado", tablas="fact_factura_viajes;rep_linea_facturas")
r("D22", S, "Consulta, PDF y exportación de documentos fiscales", f"{AUD} §6 (FRX → PDF)", 2, "Existe PDF de demostración; falta PDF oficial del DTE", "P0", CL, 4,
  "PDF oficial con QR/datos del certificador", arch="src/lib/facturacion/factura-demo-pdf.ts", api="facturacion/facturas/[id]/pdf-demo")
r("D23", S, "Bitácora de facturas", f"{AUD} §4.1", 1, "Mantener", "P1", CL, 0, "Bitácora completa", api="facturacion/facturas/[id]/bitacora", arch="src/lib/facturacion/bitacora.ts")
r("D24", S, "Envío de documentos por correo", f"{AUD} §15 (SMTP)", 6, "No existe", "P2", CL, 3, "Envío con adjunto y registro")

# ───────────── E. Cuentas por cobrar ─────────────
S = "E Cuentas por cobrar"
r("E01", S, "Cartera y saldos por cliente", f"{AUD} §10", 2, "Verificar rutas indirectas y carga con volumen", "P0", CX, 3, "Cartera cuadra con Milenium", arch="src/lib/facturacion/cuentas-por-cobrar.ts", api="facturacion/cuentas-por-cobrar", ui="contabilidad/cxc")
r("E02", S, "Antigüedad de saldos", f"{AUD} §10", 2, "Homologar tramos con Contabilidad", "P0", CX, 2, "Reporte cuadra con Milenium", arch="src/lib/facturacion/antiguedad-cxc.ts", api="facturacion/cuentas-por-cobrar/antiguedad")
r("E03", S, "Vencimientos y condiciones de crédito", f"{AUD} §10 (DIASCR)", 2, "Validar plazos atípicos", "P1", CT, 2, "Vencimiento calculado conforme a la política")
r("E04", S, "Límite de crédito por cliente", f"{AUD} §4.1 (LIMCRE y vista por límite)", 7, "Milenium lo tiene; no está en los planes", "P2", CT, 3, "Alerta/bloqueo según política")
r("E05", S, "Cobros parciales, totales y multifactura", f"{AUD} §10", 2, "Pendiente la protección fiscal completa de rutas", "P0", CX, 3, "Cobro con aplicación y reverso",
  arch="src/lib/facturacion/cobros.ts", tablas="fact_cobros;fact_cobro_aplicaciones", api="contabilidad/cxc/cobros", pruebas="cobros.db.test.ts;cxc.db.test.ts")
r("E06", S, "Anticipos de clientes", f"{AUD} §10 (tipo A)", 5, "Laboratorio", "P1", CX, 5, "Anticipo aplicable a facturas", arch="src/lib/facturacion/anticipos-lab.ts")
r("E07", S, "Notas de crédito/débito en cartera", f"{AUD} §10 (tipos C)", 6, "No existen sobre cartera", "P0", CX, 5, "NC liquida factura", deps="D08")
r("E08", S, "Compensaciones", SOL, 10, "Confirmar uso", "P3", CT, 0, "Declaración de uso")
r("E09", S, "Estados de cuenta de clientes", f"{AUD} §14", 2, "Detalle por cliente existe; formato oficial pendiente", "P0", CX, 2, "Estado de cuenta aprobado", api="facturacion/cuentas-por-cobrar/clientes/[clienteId]")
r("E10", S, "Reversión/anulación de cobros", f"{AUD} §10", 2, "Existe; falta contra-asiento", "P0", CX, 2, "Cobro anulado revierte saldo y asiento", api="contabilidad/cxc/cobros-aplicados/[id]/anular")
r("E11", S, "Cheques recibidos y posfechados (consignación, rechazo)", f"{AUD} §10 (cc30; 95 en Mónaco)", 7, "No contemplado en ningún plan", "P1", CT, 6, "Ciclo cheque recibido→depósito→rechazo")
r("E12", S, "Diferencias cambiarias en cartera", f"{AUD}", 8, "Depende de A04", "P2", NG, 3, "Decisión", deps="A04")
r("E13", S, "Contratos en cuotas e historial de cobranza", f"{AUD} §10", 10, "Medir uso", "P3", CT, 0, "Declaración de uso")
r("E14", S, "Integración bancaria y contable del cobro", f"{M1B} CXC-15", 3, "Confirmación bancaria existe; el asiento D Banco / H Clientes no", "P0", CX, 4, "Cobro confirmado genera asiento", deps="G10;B04")
r("E15", S, "Bitácora de CxC", "Plataforma propia", 1, "Mantener", "P2", CL, 0, "Bitácora con moneda y usuario", api="contabilidad/cxc/bitacora")

# ───────────── F. Cuentas por pagar ─────────────
S = "F Cuentas por pagar"
r("F01", S, "Saldos y estado de cuenta por proveedor", f"{MC5}", 1, "Homologar formato", "P0", CL, 1, "Estado de cuenta cuadra", arch="src/lib/contabilidad/cxp/estado-cuenta.ts", api="contabilidad/cxp/estado-cuenta", pruebas="estado-cuenta.db.test.ts")
r("F02", S, "Antigüedad de saldos y vencimientos", f"{MC5}", 1, "Homologar tramos", "P0", CL, 1, "Reporte cuadra", arch="src/lib/contabilidad/cxp/antiguedad.ts", api="contabilidad/cxp/antiguedad", pruebas="antiguedad.db.test.ts")
r("F03", S, "Pagos parciales y totales", f"{M1B}", 1, "Vincular a instrumento bancario (MIL-TES-01)", "P0", CL, 1, "Pago idempotente con reverso", arch="src/lib/contabilidad/cxp/pagos.ts", tablas="cxp_pagos;cxp_pago_aplicaciones", api="contabilidad/cxp/pagos", pruebas="cxp-m3b1.db.test.ts")
r("F04", S, "Reversión de pagos", f"{M1B} CXP-07", 1, "Debe respetar cheques emitidos (contrato con Tesorería)", "P0", CX, 2, "Reverso bloqueado si hay cheque entregado", api="contabilidad/cxp/pagos/[id]/reversar")
r("F05", S, "Programación de pagos", f"{AUD} §9 (Bancos)", 6, "No existe", "P1", CL, 5, "Calendario de pagos con aprobación")
r("F06", S, "Solicitudes y autorización de pago, contraseñas de pago", f"{M1B} CXP-Q08", 8, "Decidir flujo y evidencia", "P0", NG, 3, "Política aprobada")
r("F07", S, "Notas de crédito/débito de proveedor y compensaciones", f"{MC5}", 6, "No existen", "P1", CX, 6, "NC aplicada", deps="C07")
r("F08", S, "Integridad y exportación CxP", f"MIL-CXP-06..08", 1, "Mantener", "P1", CX, 0, "Verificación en CI", arch="src/lib/contabilidad/cxp/integridad.ts")
r("F09", S, "Bitácora CxP", "Plataforma propia", 1, "Mantener", "P2", CL, 0, "Completa", arch="src/lib/contabilidad/cxp/bitacora.ts", api="contabilidad/cxp/bitacora")
r("F10", S, "Integración de CxP con Tesorería", "MIL-TES-01", 5, "Autorizar T1–T3", "P0", CL, 4, "Pago CxP respaldado por cheque o transferencia", arch="docs/MIL-TES/MIL-TES-01-02-DISENO-TECNICO.md")
r("F11", S, "Integración contable de CxP (asiento de factura y de pago)", f"{M1B}", 6, "Ni facturas ni pagos generan asiento", "P0", CX, 6, "Asientos idempotentes", deps="A09;B04")
r("F12", S, "Histórico cont_cxp legado", f"{MC5}", 2, "Separado del modelo nuevo; migración pendiente", "P1", CX, 3, "Sin doble conteo", tablas="cont_cxp")

# ───────────── G. Bancos y tesorería ─────────────
S = "G Bancos y Tesorería"
r("G01", S, "Catálogo de bancos y cuentas bancarias", f"{AUD} §4.1; INV b01/b02", 2, "Solo lectura; falta alta, edición y vigencia", "P0", CL, 3, "CRUD con auditoría", arch="src/lib/contabilidad/bancos.ts", tablas="cont_cuentas_bancarias", api="contabilidad/bancos", ui="contabilidad/bancos", pruebas="bancos.db.test.ts")
r("G02", S, "Saldos iniciales bancarios", f"INV b06", 6, "Definir apertura por cuenta", "P0", CT, 2, "Saldo inicial conciliado", deps="B16")
r("G03", S, "Movimientos bancarios (libro de bancos)", f"INV b03 (29 366 movimientos)", 5, "Solo el Mayor de la cuenta; semántica TIPOTR pendiente", "P0", CL, 8, "Libro de bancos con tipos aprobados", arch="src/lib/contabilidad/bancos-mayor.ts", api="contabilidad/bancos/[bancoId]/mayor")
r("G04", S, "Depósitos y traslados en tránsito", f"{M1B} BAN-01", 6, "No existe el flujo recibo→tránsito→depósito", "P0", CL, 5, "Depósito cierra el tránsito", deps="A09")
r("G05", S, "Transferencias y pagos bancarios (egresos)", f"{M1B} BAN-03", 5, "Diseño MIL-TES-01", "P0", CL, 6, "Transferencia con referencia y evidencia")
r("G06", S, "Ingresos y egresos varios (notas bancarias)", f"INV b03", 6, "No existen", "P1", CL, 4, "Notas D/C aprobadas")
r("G07", S, "Transferencias entre cuentas propias", SOL, 6, "No existen", "P1", CL, 3, "Doble asiento atómico")
r("G08", S, "Comisiones, intereses y ajustes bancarios", SOL, 6, "No existen", "P1", CL, 3, "Reglas de contabilización aprobadas")
r("G09", S, "Confirmaciones bancarias de cobro", "PR B (propio)", 2, "Falta integración contable y protección fiscal completa", "P0", CX, 2, "Confirmación genera asiento", arch="src/lib/facturacion/confirmaciones-bancarias.ts", tablas="fact_pago_confirmaciones", api="facturacion/facturas/[id]/confirmaciones-bancarias")
r("G10", S, "Conciliación bancaria persistente", f"{AUD} §9", 5, "Núcleo comparador existe; falta persistencia, cierre y formato de extracto", "P0", CL, 12, "Conciliación mensual cerrada y deshacible", arch="src/lib/contabilidad/conciliacion-sintetica.ts;src/lib/contabilidad/conciliacion-lab.ts", ui="contabilidad/conciliacion-lab")
r("G11", S, "Importación de extractos bancarios", f"{AUD} §15 (extractos .XLS en carpeta)", 10, "Formato real de cada banco no disponible", "P1", CT, 5, "Muestras anonimizadas por banco")
r("G12", S, "Partidas en tránsito", f"{M1B} BAN-06", 5, "Rol TRANSITO_BANCARIO existe; falta lógica", "P0", CL, 3, "Reporte de tránsito", arch="src/lib/contabilidad/cuentas-rol.ts")
r("G13", S, "Disponibilidad bancaria", f"{AUD} §14", 6, "No existe", "P1", CL, 3, "Reporte cuadra con libro")
r("G14", S, "Flujo de efectivo y proyección de pagos", SOL, 6, "No existen", "P2", CL, 8, "Proyección con cartera y obligaciones")

# ───────────── H. Cheques ─────────────
S = "H Cheques y chequeras"
for id_, nm, ef in [("H01", "Administración de chequeras y rangos", 3), ("H02", "Correlativos sin duplicados y disponibilidad", 3),
                   ("H03", "Preparación y autorización de cheques", 4), ("H04", "Emisión e impresión de cheques", 6),
                   ("H05", "Reimpresión controlada", 2), ("H06", "Entrega y cobro de cheques", 3),
                   ("H07", "Cheques pendientes de entrega y cobro", 2), ("H08", "Anulación con motivo e historial", 2),
                   ("H09", "Historial y auditoría de cheques", 2), ("H10", "Conciliación de cheques", 3),
                   ("H11", "Vinculación con obligaciones y partidas", 4)]:
    r(id_, S, nm, f"{AUD} §9 y §2.1; {M1B} BAN-03/04", 5, "Autorizar MIL-TES-01 T1–T2; faltan muestras físicas de cheque", "P0", CL, ef,
      "Prueba concurrente de correlativos y recorrido completo", arch="docs/MIL-TES/MIL-TES-01-02-DISENO-TECNICO.md;docs/MIL-TES/borrador-sql/TES-01-propuesta-esquema.sql")
r("H12", S, "Formatos de impresión por banco", f"{AUD} §2.1 (imp01–imp06 con coordenadas)", 5, "Necesita un cheque físico de muestra por banco", "P0", CT, 4, "Formato calibrado y aprobado por otra persona")
r("H13", S, "Cheques posfechados emitidos, rechazados y reposición", SOL, 8, "Decidir reglas", "P2", CT, 3, "Política aprobada")

# ───────────── I. Vouchers ─────────────
S = "I Vouchers y comprobantes"
r("I01", S, "Voucher/comprobante de egreso", f"{AUD} §9", 5, "Diseño MIL-TES-01 T3", "P0", CL, 6, "PDF con numeración y trazabilidad", arch="docs/MIL-TES/MIL-TES-01-02-DISENO-TECNICO.md")
r("I02", S, "Voucher/recibo de ingreso", f"{M1B} (recibo R, depósito)", 6, "Recibos de cobro existen sin documento imprimible", "P0", CL, 4, "Recibo impreso vinculado a cobro")
r("I03", S, "Documentos de respaldo y adjuntos", f"{AUD} §15", 2, "Patrón de evidencia con hash existe en confirmaciones", "P1", CL, 3, "Adjuntos en voucher", arch="src/lib/facturacion/confirmacion-bancaria-evidencia.ts")
r("I04", S, "Numeración y anulación de vouchers", f"{M1B}", 8, "Regla de numeración pendiente (D-04)", "P0", CT, 2, "Regla aprobada")

# ───────────── J. Caja y gastos ─────────────
S = "J Caja y gastos"
r("J01", S, "Caja general y caja chica", f"{AUD} (cuenta 11101001 sin uso desde 2023-06)", 10, "Confirmar uso actual", "P1", CT, 0, "Declaración de uso")
r("J02", S, "Fondos y solicitudes de fondos (módulo propio)", "Plataforma propia", 3, "Operativo pero sin partida contable", "P1", CX, 6, "Entrega y liquidación generan asiento", arch="src/lib/tms/fondos.ts", api="tms/fondos", ui="fondos")
r("J03", S, "Viáticos y liquidaciones", "Plataforma propia", 3, "Operativo; sin integración contable", "P1", CX, 6, "Viático por pagar integrado con Tesorería", ui="viaticos", api="tms/viaticos/por-pagar")
r("J04", S, "Anticipos a colaboradores, reembolsos y reposición", SOL, 10, "Confirmar procesos reales", "P2", CT, 4, "Procesos definidos")
r("J05", S, "Arqueos de caja", SOL, 10, "Confirmar uso", "P3", CT, 2, "Declaración de uso")
r("J06", S, "Integración contable de gastos operativos (TMS)", "Plataforma propia", 8, "Decidir qué gastos generan partida", "P1", NG, 6, "Matriz de eventos aprobada")

# ───────────── K. Activos fijos ─────────────
S = "K Activos fijos"
r("K01", S, "Registro, clasificación y ubicación de activos", f"{AUD} §4.1/§9 (módulo existe; 4 ubicaciones, uso mínimo en KT)", 10, "Verificar uso en las otras 11 empresas", "P2", CT, 12, "Decisión: usar o archivar; si se usa, módulo básico")
r("K02", S, "Depreciación, mejoras, traslados, bajas y ventas", f"{AUD} §9", 10, "Igual a K01", "P2", CT, 10, "Cálculo aprobado y asiento mensual")

# ───────────── L. Inventarios y costos ─────────────
S = "L Inventarios y costos"
r("L01", S, "Inventarios, kárdex, valuación y costos", f"{AUD} §9 (sin uso en KT; servicios)", 10, "Verificar uso en otras empresas", "P3", CT, 15, "Decisión de uso")
r("L02", S, "Inventario de RRHH (uniformes, etc.)", "Plataforma propia", 9, "Independiente; no sustituye a Milenium", "P3", CL, 0, "N/A", tablas="inventario_rrhh")

# ───────────── M. Presupuestos ─────────────
S = "M Presupuestos y control"
r("M01", S, "Presupuestos, ejecución y comparativos", f"{AUD} §9 (menú existe)", 10, "Medir uso real", "P2", CT, 10, "Decisión de uso")
r("M02", S, "Rentabilidad e indicadores", SOL, 10, "Definir indicadores", "P3", NG, 5, "Indicadores aprobados")

# ───────────── N. Estados financieros y reportes ─────────────
S = "N Estados financieros y reportes"
r("N01", S, "Balance general", f"{AUD} §14", 8, "Existe versión provisional de laboratorio; falta clasificación aprobada por Contabilidad", "P0", CT, 6, "Balance coincide con Milenium", arch="src/lib/contabilidad/reportes/estados-provisionales.ts", ui="contabilidad/estados-lab")
r("N02", S, "Estado de resultados (incl. por centro de costo)", f"{AUD} §14", 8, "Igual a N01", "P0", CT, 4, "Estado coincide con Milenium", arch="src/lib/contabilidad/reportes/estados-lab.ts")
r("N03", S, "Flujo de efectivo y cambios en el patrimonio", f"{AUD} §14 (origen y aplicación de fondos)", 6, "No existen", "P2", CT, 8, "Estado aprobado")
r("N04", S, "Reportes comparativos y por moneda", f"{AUD} §14", 6, "No existen", "P1", CL, 4, "Comparativo por período")
r("N05", S, "Reportes consolidados entre empresas", SOL, 6, "No existen", "P2", CL, 6, "Consolidación con eliminaciones aprobadas")
r("N06", S, "Reportes por centro de costo", f"{AUD} §9", 6, "Depende de A06", "P1", CL, 3, "Reporte por centro", deps="A06")
r("N07", S, "Reportes bancarios (libro de bancos, listado de cheques)", f"{AUD} §14", 6, "Depende de G03/H", "P0", CL, 4, "Reportes cuadran", deps="G03;H07")
r("N08", S, "Exportación a Excel y PDF de reportes", f"{AUD} §14 (XLS/PDF)", 1, "Mantener", "P1", CL, 0, "Exportación con control de importes grandes", arch="src/lib/contabilidad/reportes/exportar.ts")
r("N09", S, "Reportes personalizados utilizados por Contabilidad", f"{AUD} §4.1 (diccionario rcr 317 y rcf 447 reportes)", 10, "Obtener lista de reportes realmente usados", "P0", CT, 10, "Lista priorizada y reproducida", riesgo="Brecha potencialmente grande")

# ───────────── O. Fiscal ─────────────
S = "O Obligaciones fiscales"
r("O01", S, "Libro de ventas (con resoluciones autorizadas)", f"{AUD} §9/§14", 7, "No existe", "P0", CL, 6, "Libro coincide con Milenium", riesgo="Obligación mensual desde febrero")
r("O02", S, "Libro de compras", f"{AUD} §9/§14", 7, "No existe", "P0", CL, 6, "Libro coincide con Milenium")
r("O03", S, "Archivo ASISTE LIBROS de la SAT", f"{AUD} §9/§14", 7, "No existe; formato oficial vigente por verificar", "P0", CL, 5, "Archivo aceptado por la plataforma de la SAT", riesgo="Requiere fuente oficial")
r("O04", S, "Cuadre de IVA y gastos no deducibles", f"{AUD} §9", 7, "No existe", "P1", CL, 4, "Cuadre aprobado")
r("O05", S, "Constancias de retención (ISR/IVA)", SOL, 6, "No existen", "P1", CL, 4, "Constancia emitida y registrada")
r("O06", S, "Declaraciones y pagos de impuestos", SOL, 10, "Confirmar si se preparan desde Milenium", "P1", CT, 0, "Procedimiento definido")
r("O07", S, "Vigencias de configuración fiscal e historial", "Plataforma propia", 2, "Existen eventos y autoridades fiscales", "P1", CX, 2, "Historial con vigencia", tablas="cont_fiscal_autoridades;cont_fiscal_eventos")
r("O08", S, "Conservación de XML y documentos certificados históricos", f"{AUD} §4.1 (f61 es el único respaldo local de lo certificado)", 7, "Hay que preservar f61 y los XML", "P0", TI, 3, "Archivo verificado con hash")
r("O09", S, "Autorización fiscal por entidad (B1) en rutas financieras", "Plataforma propia", 4, "WIP: A+B1 no aprobado; algunas rutas cerradas con 503", "P0", CX, 15, "Todas las rutas protegidas y probadas con 11.8.9", arch="src/lib/contabilidad/autorizacion-fiscal-b1.ts;docs/MIL-CONT-07A/CXC-AUTORIZACION-PENDIENTE.md")

# ───────────── P. Planillas / SKAS ─────────────
S = "P Planillas e integración SKAS"
r("P01", S, "Importación de resultados de SKAS", f"{MC5}; {M1B} PLA-Q13/Q14", 10, "Formato y canal desconocidos", "P1", CT, 6, "Muestra anonimizada y contrato")
r("P02", S, "Obligaciones con colaboradores y pagos (cheques/transferencias)", f"{M1B}", 5, "MIL-TES-01 T6", "P1", CL, 6, "Pago por lote conciliado", deps="P01;F10")
r("P03", S, "Partidas contables de planilla, prestaciones y retenciones", f"{M1B} (tipo de póliza PLA)", 10, "Depende de P01", "P1", CT, 5, "Partida por planilla", deps="P01")
r("P04", S, "Conciliación, duplicidad, reprocesamiento e historial de importaciones", SOL, 5, "Diseño en MIL-TES-01 §10", "P1", CL, 4, "Reproceso idempotente", deps="P01")
r("P05", S, "Distribución por empresa y centro de costo", SOL, 10, "Depende de A06 y P01", "P1", CT, 3, "Distribución aprobada", deps="A06;P01")
r("P06", S, "Módulo RRHH de planillas existente en NOVALVION (devengo, ISR/IGSS 2026, autorización)", "Plataforma propia", 8, "Definir su papel frente a SKAS para no duplicar el cálculo", "P0", NG, 1, "Decisión documentada", arch="src/lib/rrhh/planillas.ts;src/lib/rrhh/planilla-fiscal-2026.ts", tablas="rrhh_planilla_lineas", riesgo="Posible duplicación con SKAS")

# ───────────── Q. Integración con otros módulos ─────────────
S = "Q Integración con módulos NOVALVION"
r("Q01", S, "TMS: ingresos por viajes", "No existe en Milenium", 4, "Ver D02", "P0", CX, 0, "Ver D02", deps="D02")
r("Q02", S, "TMS y Flota: gastos operativos y mantenimiento", "No existe en Milenium", 8, "Decidir qué genera partida", "P1", NG, 6, "Matriz de eventos")
r("Q03", S, "Combustibles (consumos, fondos, conciliación con proveedor)", "No existe en Milenium", 8, "Decidir si se contabiliza por consumo o por factura", "P1", NG, 6, "Matriz de eventos")
r("Q04", S, "Gestión de Canecas (ventas, compras, comprobante)", "No existe en Milenium", 8, "Decidir si factura por FEL y cómo contabiliza", "P1", NG, 6, "Matriz de eventos")
r("Q05", S, "Recursos Humanos (nómina, prestaciones, inventario)", "No existe en Milenium", 8, "Ver P06", "P1", NG, 0, "Ver P06")
r("Q06", S, "Compras, Reciclaje y Tarimas", "No existe en Milenium", 8, "Decidir qué genera partida", "P2", NG, 4, "Matriz de eventos")

# ───────────── R. Transversales ─────────────
S = "R Transversales"
r("R01", S, "Seguridad de sesiones y autenticación", "Plataforma propia", 2, "PR de límite de intentos de login abierto (#708)", "P0", CL, 2, "Controles revisados", arch="src/lib/session.ts;src/lib/auth.ts")
r("R02", S, "Aislamiento entre empresas y entidades", "CLAUDE.md §5", 2, "Codex contuvo endpoints financieros sin auditar en laboratorio", "P0", CX, 5, "Revisión de fuga cruzada por módulo")
r("R03", S, "Permisos por entidad fiscal individual (#555)", f"{MC5}", 8, "Decisión transversal sin resolver", "P0", NG, 3, "Política ratificada")
r("R04", S, "Auditoría de operaciones y accesos", f"{AUD} §4.1 (Milenium solo usuario y hora)", 2, "Existe auditoría por módulo; falta bitácora de accesos", "P1", CL, 3, "Bitácora consultable", arch="src/lib/auditoria.ts")
r("R05", S, "Búsquedas, filtros y paginación en reportes", "Plataforma propia", 2, "Revisar volumen: 196 mil líneas de póliza solo en KT", "P1", CL, 3, "Respuesta aceptable con volumen real")
r("R06", S, "Documentos adjuntos", "Plataforma propia", 2, "Patrón existe", "P1", CL, 2, "Adjuntos con hash", arch="src/lib/uploads-constants.ts")
r("R07", S, "Idempotencia, duplicados y concurrencia", "CLAUDE.md §4", 2, "Helper fiscal TX-01 en WIP; escritores pendientes", "P0", CX, 8, "Orden común de bloqueos probado")
r("R08", S, "Rendimiento con volumen de Milenium", f"{AUD} §2.2", 10, "Sin pruebas de carga con volúmenes reales", "P1", CL, 3, "Pruebas de carga con datos sintéticos de igual tamaño")
r("R09", S, "Copias de seguridad y restauración recuperable", "CLAUDE.md §9", 10, "No hay evidencia de restauración ensayada", "P0", TI, 3, "Restauración ensayada con evidencia")
r("R10", S, "Compatibilidad con Hostinger y MariaDB 11.8.9", "CLAUDE.md", 2, "CI en 11.8.9; falta confirmar versión y privilegios (TRIGGER) del hosting", "P0", TI, 2, "Preflight en el entorno real")
r("R11", S, "Operación diaria con usuarios reales (UAT y capacitación)", f"{AUD} §19", 6, "No planificada", "P0", CT, 8, "Acta de aceptación por área")
r("R12", S, "Pruebas automatizadas de Facturación en CI", "Hallazgo MIL-ACEL-01", 6, "Resuelto en MIL-ACEL-06: job facturacion-fiscal-mariadb (11.8.9) y suite amplia con comparación de línea base", "P1", CL, 0, "Workflow que corre todas las pruebas sin base de datos")

# ───────────── S. Migración ─────────────
S = "S Migración de Milenium"
r("S01", S, "Extracción de las tablas DBF a un formato neutral con inventario", f"{AUD} §2 (VFP9, sin código fuente)", 6, "Herramienta de extracción de solo lectura y diccionario de datos", "P0", CL, 6, "Inventario de tablas y conteos por empresa")
r("S02", S, "Migración de catálogo de cuentas, clientes, proveedores y centros", f"{AUD} §4.1", 6, "Mapeo, validación y carga idempotente", "P0", CL, 6, "Catálogos conciliados 1:1", deps="S01")
r("S03", S, "Saldos contables y apertura 2027", f"{MC5} P2", 6, "Balance de comprobación al cierre 2026 importado", "P0", CL, 5, "Cuadre a centavo con Milenium", deps="S01;B13")
r("S04", S, "CxC y CxP pendientes, anticipos y notas", f"{MC5}", 6, "Cartera y obligaciones por documento", "P0", CL, 6, "Totales por tercero iguales", deps="S01")
r("S05", S, "Bancos, cheques pendientes y última conciliación", f"{AUD} §4.1", 6, "Saldos y cheques en tránsito", "P0", CL, 4, "Conciliación inicial cuadra", deps="S01;H")
r("S06", S, "Partidas históricas (archivo consultable)", f"{AUD} §4.1 (196 mil líneas en KT)", 6, "Decidir operativo vs archivo", "P1", CT, 5, "Consulta histórica o archivo verificado")
r("S07", S, "Documentos FEL históricos (XML de f61) y respaldos", f"{AUD} §7", 7, "Preservar y hacerlos consultables", "P0", TI, 3, "Hash por documento", deps="O08")
r("S08", S, "Ensayos de migración, corte y reversión", f"{AUD} §17", 6, "Al menos dos ensayos completos", "P0", CL, 6, "Ensayo con reversión probada")
r("S09", S, "Plan de contingencia y operación en paralelo", f"{AUD} §17", 6, "Definir periodo de paralelo y control de doble facturación", "P0", NG, 3, "Plan aprobado")

# ───────────── Actualización MIL-ACEL-02 (2026-12-14): solo avances DEMOSTRADOS ─────────────
r("D25", "D Facturación y ventas", "Conservación de XML/PDF certificados (almacén con hash y consulta)", "AUDITORIA §7 (f61 es el único respaldo local)", 6,
  "Hallazgo MIL-ACEL-02: fel_documentos no guarda XML ni PDF; diseñar tabla de archivos con hash y verificación (FEL-3a)", "P0", CL, 4,
  "Documento certificado de prueba almacenado, recuperable y con hash verificado", arch="docs/MIL-ACEL/MIL-ACEL-02-03-SOLICITUD-TECNICA-INFILE.md", tablas="fel_documentos", deps="D07")
ACTUALIZACIONES = {
  "G01": dict(esf=1, pend="T1 implementó el backend de alta/edición/desactivación con historial (lab, 9 pruebas DB). Falta pantalla, preflight y migración real (autorización)",
              arch="src/lib/tesoreria/cuentas.ts;src/lib/contabilidad/bancos.ts", api="contabilidad/tesoreria/cuentas", pruebas="tesoreria-t1.db.test.ts;http.test.ts;tenant-tes.test.ts", tablas="cont_cuentas_bancarias;tes_eventos"),
  "H01": dict(esf=1, clase=3, pend="Implementada en laboratorio (rangos sin traslape, estados, versión). Falta UI, migración real y vínculo con desembolsos (T2/T3)",
              arch="src/lib/tesoreria/chequeras.ts;src/lib/tesoreria/sql/tes-t1-laboratorio.sql", tablas="tes_chequeras", api="contabilidad/tesoreria/chequeras", pruebas="tesoreria-t1.db.test.ts"),
  "H02": dict(esf=1, clase=3, pend="Implementada en laboratorio: UNIQUE por cuenta+serie+número, 60 emisiones concurrentes sin duplicados, nunca se reutiliza. Política AL_EMITIR provisional; falta UI y vínculo con cheque (T3)",
              arch="src/lib/tesoreria/chequeras.ts;src/lib/tesoreria/sql/tes-t1-laboratorio.sql", tablas="tes_cheque_numeros", api="contabilidad/tesoreria/chequeras/[id]/numeros", pruebas="tesoreria-t1.db.test.ts"),
  "H08": dict(esf=1, clase=2, pend="Anulación/inutilización de números con motivo e historial (lab). Falta anulación del cheque completo (T3)",
              arch="src/lib/tesoreria/chequeras.ts", tablas="tes_cheque_numeros;tes_eventos", pruebas="tesoreria-t1.db.test.ts"),
  "H09": dict(esf=1, clase=2, pend="Historial append-only de cuentas, política, chequeras y números (lab). Falta historial de cheques y vouchers (T2/T3) y trigger de inmutabilidad (requiere TRIGGER)",
              arch="src/lib/tesoreria/nucleo.ts;src/lib/tesoreria/chequeras.ts", tablas="tes_eventos", pruebas="tesoreria-t1.db.test.ts"),
  "A15": dict(pend="Permisos tes_* (sin concesión por rol) y requireTenantTes implementados con pruebas; faltan flujos de autorización de pagos, cheques y partidas",
              arch="src/lib/permisos-shared.ts;src/lib/permisos-catalogo.ts;src/lib/tenant.ts", pruebas="tenant-tes.test.ts"),
  "R12": dict(esf=0.5, clase=2, pend="CI amplio implementado (suite completa sin BD con lista de fallas conocidas); falta corregir las 46 pruebas de Codex y retirar las 84 heredadas de main",
              arch="scripts/ci/integracion/comparar-baseline.mjs;.github/workflows/mil-integracion-amplio.yml", pruebas="ci/integracion/fallas-conocidas.tsv"),
  "B04": dict(pend="Hallazgo: ya existe cont_eventos/registrarEventoContableTx (Codex) atada a facturas y sin llamadores. Generalizar el origen (contrato C-02, doc MIL-ACEL-02-02); no se creó un segundo mecanismo",
              arch="src/lib/contabilidad/eventos.ts;src/lib/contabilidad/evento-snapshot.ts;src/lib/facturacion/poliza-venta.ts", tablas="cont_eventos"),
  "H03": dict(esf=1, clase=3, pend="Implementada en laboratorio (T2): preparar→solicitar→autorizar con segregación y segunda firma por umbral (política provisional) y voucher consecutivo; UI y recorrido de navegador. Falta migración real y reglas aprobadas por Contabilidad",
              arch="src/lib/tesoreria/desembolsos.ts;src/components/contabilidad/tesoreria-pagos.tsx", tablas="tes_desembolsos;tes_desembolso_firmas", api="contabilidad/tesoreria/desembolsos", pruebas="tesoreria-t2t3.db.test.ts;http-t2t3.test.ts"),
  "H04": dict(esf=1, clase=3, pend="Emisión e impresión en laboratorio con formato SINTÉTICO (SINTETICO-LAB-1, sin validez bancaria); reimpresión con motivo e historial. Falta el formato real del banco (requiere muestra)",
              arch="src/lib/tesoreria/cheques.ts;src/lib/tesoreria/cheque-pdf.ts", tablas="tes_cheques;tes_impresiones", api="contabilidad/tesoreria/cheques/[id]/imprimir", pruebas="tesoreria-t2t3.db.test.ts;tesoreria-navegador.mjs"),
  "H06": dict(esf=1, clase=3, pend="Entrega (con quien recibe) y cobro (COBRADO por conciliación) en laboratorio. Falta regla de cheque posfechado/caducado definitiva",
              arch="src/lib/tesoreria/cheques.ts;src/lib/tesoreria/conciliacion.ts", tablas="tes_cheques", pruebas="tesoreria-t2t3.db.test.ts;tesoreria-t4.db.test.ts"),
  "H10": dict(esf=1, clase=3, pend="Conciliación persistente (T4) con extractos en formato SINTÉTICO: importación idempotente y cuadrada, cruce automático por monto+referencia, manual, deshacer con historial, resumen con partidas en tránsito; UI y navegador. Falta parser de extractos reales y política de tolerancias",
              arch="src/lib/tesoreria/conciliacion.ts;src/components/contabilidad/tesoreria-conciliacion.tsx", tablas="tes_extractos;tes_extracto_lineas;tes_conciliaciones", api="contabilidad/tesoreria/extractos;contabilidad/tesoreria/conciliaciones", pruebas="tesoreria-t4.db.test.ts;http-t4.test.ts;tesoreria-navegador.mjs"),
  "D25": dict(esf=1, clase=3, pend="FEL-3a en laboratorio: tabla fel_artefactos (solo inserción por trigger, sha256, idempotente, verificación de integridad al leer) con proveedor MOCK. Falta INFILE real y respaldo/retención",
              arch="src/lib/fel/artefactos.ts;src/lib/fel/servicio.ts;src/lib/fel/sql/fel-3a-laboratorio.sql", tablas="fel_artefactos", pruebas="fel3.db.test.ts"),
  "D11": dict(pend="FEL-3b en laboratorio: reconciliarPendientes consulta (nunca reenvía) PENDIENTE/INCIERTO y certificados sin XML, aísla fallas y empresas; MOCK. Falta ejecución programada y proveedor real",
              arch="src/lib/fel/servicio.ts", pruebas="fel3.db.test.ts"),
  "O01": dict(esf=1, clase=3, pend="Consulta y CSV interno sintético (INTERNO-SINTETICO-1) con datos de facturas; NO es ASISTE LIBROS ni está homologado. Falta especificación oficial y validación",
              arch="src/lib/contabilidad/libros-fiscales.ts", api="contabilidad/libros-fiscales/ventas", pruebas="libros-fiscales.db.test.ts"),
  "O02": dict(esf=1, clase=3, pend="Igual que O01 sobre cxp_facturas por entidad (anuladas en cero, factura especial marcada). Falta especificación oficial ASISTE LIBROS",
              arch="src/lib/contabilidad/libros-fiscales.ts", api="contabilidad/libros-fiscales/compras", pruebas="libros-fiscales.db.test.ts"),
  "D07": dict(pend="Solicitud técnica a INFILE redactada (MIL-ACEL-02-03); adaptador bloqueado hasta recibir documentación y sandbox. No se inventan endpoints"),
}
CAMBIOS = [
  ("2026-12-14", "G01,H01,H02,H08,H09", "Tesorería T1 en laboratorio: 9 pruebas contra MariaDB desechable (10.11 local; 11.8.9 en el job tesoreria-mariadb del CI: 28 pruebas en verde), 19 pruebas HTTP y 4 de permisos"),
  ("2026-12-14", "A15", "Permisos tes_* y requireTenantTes con 4 pruebas dedicadas y 137 pruebas de permisos/tenant en verde"),
  ("2026-12-14", "R12", "CI amplio publicado; baseline medido: 84 fallas heredadas de main y 46 de Codex"),
  ("2026-12-14", "B04,D07,D25", "Hallazgos nuevos: cont_eventos ya existe; solicitud INFILE; falta almacén de XML/PDF (fila D25 nueva)"),
  ("2026-12-14", "H03,H04,H06", "MIL-ACEL-03: T2/T3 (desembolsos, vouchers, cheques) con UI y recorrido de navegador; CI en verde"),
  ("2026-12-14", "H10", "MIL-ACEL-03: T4 conciliación persistente con extractos sintéticos (5 pruebas DB, 7 HTTP, recorrido de navegador)"),
  ("2026-12-14", "D25,D11", "MIL-ACEL-03: FEL-3a/3b (artefactos con hash y reconciliación por lote, MOCK; 8 pruebas DB)"),
  ("2026-12-14", "O01,O02", "MIL-ACEL-03: libros de ventas/compras en formato interno sintético (NO ASISTE LIBROS)"),
  ("2026-12-14", "B04", "MIL-ACEL-03: cont_eventos no admite eventos sin factura (factura_id NOT NULL + FK + CHECK de tipos): la tabla puente sola no basta; ver MIL-ACEL-03-02"),
]
for _f in FILAS:
    u = ACTUALIZACIONES.get(_f["id"])
    if u: _f.update(u)

# ── MIL-ACEL-04 (2026-12-14): motor contable, cont_eventos generalizada, recorrido Tesorería → asiento → Mayor → balance ──
_M="src/lib/contabilidad/motor.ts;src/lib/contabilidad/eventos.ts;src/lib/contabilidad/evento-snapshot.ts"
_T="src/lib/tesoreria/contabilizacion.ts"
ACTUALIZACIONES.update({
  "B04": dict(clase=3, esf=8, pend="Motor implementado en laboratorio (reglas versionadas, roles, período, moneda, idempotencia) con un recorrido completo: Tesorería. Faltan reglas APROBADAS por Contabilidad y los escritores de ventas, cobros, compras y planilla (Codex; contratos MIL-ACEL-04-02); migración real con autorización",
              arch=_M+";sql/lab-2026-12-motor-contable-migrate.sql", tablas="cont_eventos;cont_reglas;cont_regla_lineas;cont_cuentas_rol_motor", pruebas="motor.db.test.ts;tesoreria-motor.db.test.ts"),
  "B15": dict(clase=3, esf=2, pend="Contra-asiento vinculado, exacto, uno por evento, sin tocar el original (laboratorio, 11.8.9 en CI) y usado por anulación de cheque/desembolso y deshacer conciliación. Falta política de fecha de reverso aprobada y los demás módulos",
              arch=_M, pruebas="motor.db.test.ts;tesoreria-motor.db.test.ts"),
  "B20": dict(clase=3, esf=2, pend="Cada evento guarda origen tipado (tipo+id), regla/versión y snapshot con huella; la revisión de origen de asientos existente se mantiene. Falta enlazar los escritores de Codex",
              arch=_M, tablas="cont_eventos", pruebas="motor.db.test.ts"),
  "H03": dict(pend="Implementada en laboratorio (T2) con segregación y segunda firma por umbral (política provisional) y voucher; la autorización NO genera asiento (decisión explícita). Falta migración real y reglas aprobadas"),
  "H04": dict(pend="Emisión en laboratorio: con política de contabilización la emisión del cheque genera su asiento en la misma transacción (regla inexistente o período cerrado deshacen todo). Formato SINTÉTICO sin validez bancaria; falta el formato real del banco"),
  "C12": dict(pend="Ninguna factura CxP genera asiento. Contrato publicado para Codex (MIL-ACEL-04-02: CXP_OBLIGACION, una sola transacción del escritor); falta regla aprobada y escritor"),
  "D17": dict(pend="Propuesta de partida lista; no se registra. Contrato publicado para Codex (MIL-ACEL-04-02); la integración de escritores espera la acreditación conjunta"),
})
CAMBIOS += [
  ("2026-12-14", "B04,B15,B20", "MIL-ACEL-04: cont_eventos generalizada (ALTER controlado, solo laboratorio, con precheck/postcheck/rollback), motor contable y 10 pruebas DB (11.8.9 en CI); traspaso formal documentado"),
  ("2026-12-14", "B04,B15,B20,H03,H04", "MIL-ACEL-04: recorrido Tesorería (emisión → liquidación bancaria → reversos) → asiento → Mayor → balance de comprobación, 10 pruebas DB: éxito, reintento, concurrencia, regla inexistente, período cerrado, rollback, reverso, aislamiento"),
  ("2026-12-14", "C12,D17", "MIL-ACEL-04: contratos de contabilización para Codex (MIL-ACEL-04-02) y composición aislada con be2e9c9a (sin fallas nuevas, 1 conflicto resuelto en laboratorio)"),
  ("2026-12-14", "Resumen", "Corregido el resumen de esfuerzo: P0 suma de filas 410.5 = abierto 394.5 + mantenimiento (clases 1 y 9) 16; se agregan columnas Verificación técnica y Aprobación de negocio con criterio único"),
]
for _f in FILAS:
    u = ACTUALIZACIONES.get(_f["id"])
    if u: _f.update(u)

# ───────────── fin de filas ─────────────
# ── MIL-ACEL-05: avances demostrados (código + pruebas MariaDB + recorrido de navegador, SOLO laboratorio) ──
_A5 = {
 "N01": (3, "Balance general persistente y consultable (clasificación configurable, comparación, Excel, impresión); falta clasificación aprobada y homologación con Milenium", 6),
 "N02": (3, "Estado de resultados persistente y consultable; falta homologación (centro de costo no incluido)", 3),
 "N03": (3, "Flujo de efectivo (método directo por contrapartida) y cambios en el patrimonio implementados; categorías de flujo sin aprobar", 4),
 "B12": (3, "Cierre mensual de laboratorio con precierre, constancia (estados guardados) e idempotencia; el cierre del período lo opera Codex (operarPeriodo)", 3),
 "B13": (3, "Cierre anual de laboratorio: asiento de cierre, traslado a RESULTADO_EJERCICIO, reapertura con contra-asiento; reglas definitivas sin aprobar", 3),
 "B16": (3, "Importador SINTETICO-SALDOS-1 (vista previa, rechazos, idempotente, conciliación, reverso); falta el formato real de Milenium", 4),
 "B17": (3, "Apertura del ejercicio como saldos derivados verificables (el libro es acumulativo); decisión pendiente de Contabilidad", 1),
}
for _f in FILAS:
    if _f["id"] in _A5:
        _f["clase"], _f["pend"], _f["esf"] = _A5[_f["id"]]
CAMBIOS += [
  ("2026-12-14", "B04,B20", "MIL-ACEL-05: roles unificados en cont_cuentas_rol (tabla del motor congelada), reglas sintéticas imposibles sin la marca de laboratorio de la base, autorización fiscal vigente dentro de la transacción y orden global de bloqueos (se corrigió un deadlock real); revocación previa y concurrente probadas"),
  ("2026-12-14", "N01,N02,N03", "MIL-ACEL-05: estados financieros persistentes (balance, resultados, patrimonio, flujo), comparación, auxiliar, Excel/impresión; pruebas DB y recorrido de navegador (32 verificaciones)"),
  ("2026-12-14", "B12,B13,B16,B17", "MIL-ACEL-05: cierre mensual/anual, reapertura, apertura derivada e importación de saldos iniciales, solo laboratorio; recorrido integral de 10 pasos en MariaDB"),
]


# ── MIL-ACEL-08 (2026-12-14): monedas, centros de costo, reportes fiscales por entidad, preparación de migración (todo en laboratorio) ──
_A8 = {
 "A03": (3, "Catálogo de monedas por entidad (decimales 0–4, funcional/operativa) implementado en laboratorio, 7 pruebas MariaDB. Falta decidir la moneda funcional por entidad y migrar datos reales", 1,
         dict(arch="src/lib/contabilidad/monedas/monedas.ts;sql/lab-2026-12-monedas-migrate.sql;docs/MIL-ACEL/MIL-ACEL-08-02-CONTRATO-MULTIMONEDA.md", tablas="cont_monedas;cont_moneda_config", pruebas="monedas.db.test.ts")),
 "A04": (3, "Tipos de cambio por fecha inmutables (versiones), con fuente obligatoria y política de fecha explícita (EXACTA|ANTERIOR+maxDias), sin inversión automática; solo tasas sintéticas en pruebas. Falta fuente oficial y cadencia", 2,
         dict(arch="src/lib/contabilidad/monedas/monedas.ts;src/lib/contabilidad/monedas/aritmetica.ts", tablas="cont_tipos_cambio;cont_conversiones", pruebas="monedas.db.test.ts;aritmetica.test.ts")),
 "B19": (3, "Conversión trazable con redondeo validado (aritmética BigInt) y cálculo de diferencia cambiaria con regla explícita; NO contabiliza ni convierte solo. Falta integrar con CxC/CxP (contrato publicado, escritores de Codex) y aprobar política", 5,
         dict(arch="src/lib/contabilidad/monedas/monedas.ts;docs/MIL-ACEL/MIL-ACEL-08-02-CONTRATO-MULTIMONEDA.md", tablas="cont_conversiones;cont_dif_cambio_reglas", pruebas="monedas.db.test.ts;aritmetica.test.ts")),
 "A06": (3, "Centros de costo contables en laboratorio: catálogo jerárquico (6 niveles), activo/inactivo, distribuciones al 100 % exacto, asignación a líneas, aislamiento por entidad; 10 pruebas MariaDB. Sin modificar RRHH. Falta política (cuentas a distribuir, reasignación en períodos cerrados)", 3,
         dict(arch="src/lib/contabilidad/centros-costo/centros.ts;sql/lab-2026-12-centros-costo-migrate.sql", tablas="cont_centros_costo;cont_cc_distribuciones;cont_cc_distribucion_lineas;cont_cc_asignaciones", pruebas="centros.db.test.ts")),
 "N06": (3, "Reporte por centro con acumulación jerárquica, «sin asignar» y conciliación exacta con el Estado de Resultados (laboratorio). Falta ruta HTTP/UI y política", 3,
         dict(arch="src/lib/contabilidad/centros-costo/centros.ts", pruebas="centros.db.test.ts")),
 "O01": (3, "Libro de ventas por ENTIDAD fiscal con autorización B1 (los sin entidad se cuentan aparte), CSV, resumen de IVA, retenciones y conciliación documento↔partida; formato interno, NO ASISTE LIBROS ni homologado. Falta especificación oficial", 5,
         dict(arch="src/lib/contabilidad/libros-fiscales.ts;src/lib/contabilidad/reportes-fiscales.ts", api="contabilidad/reportes-fiscales/ventas", pruebas="reportes-fiscales.db.test.ts;libros-fiscales.db.test.ts")),
 "O02": (3, "Libro de compras por entidad con autorización B1 y resumen de IVA (débito − crédito − retenciones); formato interno, NO ASISTE LIBROS. Falta especificación oficial", 5,
         dict(arch="src/lib/contabilidad/libros-fiscales.ts;src/lib/contabilidad/reportes-fiscales.ts", api="contabilidad/reportes-fiscales/compras", pruebas="reportes-fiscales.db.test.ts;libros-fiscales.db.test.ts")),
 "S02": (3, "Extractor/importador sobre formatos SINTÉTICOS: inventario, mapeo, previsualización, duplicados, rechazos, importación idempotente, conciliación y reversión controlada (9 pruebas MariaDB). NO conoce formatos reales de Milenium; ejecución real pendiente de autorización", 5,
         dict(arch="src/lib/contabilidad/migracion/importador.ts;src/lib/contabilidad/migracion/csv.ts;sql/lab-2026-12-migracion-migrate.sql;docs/MIL-ACEL/MIL-ACEL-08-03-PREPARACION-MIGRACION.md", tablas="cont_mig_lotes;cont_mig_registros", pruebas="importador.db.test.ts")),
}
for _f in FILAS:
    if _f["id"] in _A8:
        c, pend, esf, extra = _A8[_f["id"]]
        _f["clase"], _f["pend"], _f["esf"] = c, pend, esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-14", "A03,A04,B19", "MIL-ACEL-08 §6: infraestructura multimoneda de laboratorio (catálogo, tipos de cambio inmutables, conversión trazable, regla de diferencia cambiaria); sin conversión automática; contrato para CxC/CxP"),
  ("2026-12-14", "A06,N06", "MIL-ACEL-08 §5: centros de costo contables (catálogo, jerarquía, distribuciones, asignación, reporte conciliado con el Estado de Resultados); 10 pruebas MariaDB"),
  ("2026-12-14", "O01,O02", "MIL-ACEL-08 §7: reportes fiscales por entidad (ventas, compras, IVA, retenciones, conciliación documento↔partida) con autorización B1; NO ASISTE LIBROS"),
  ("2026-12-14", "S02,B21", "MIL-ACEL-08 §8: importador sintético con previsualización, conciliación y reversión; sin formatos reales de Milenium"),
  ("2026-12-14", "B18", "MIL-ACEL-08 §1: B1 toma bloqueos en orden fijo (corrige el deadlock real que producía el 403 intermitente en J/L)"),
]

# ── MIL-ACEL-09 (2026-12-15): interfaces y consolidación funcional (todo en laboratorio, datos sintéticos) ──
_A9 = {
 "A03": (3, "Catálogo de monedas con API (/monedas) y pantalla propia, historial insert-only; 12 pruebas MariaDB + recorrido de navegador. Falta decidir moneda funcional por entidad y migrar datos reales", 1,
         dict(api="contabilidad/monedas/catalogo", ui="contabilidad/monedas", arch="src/lib/contabilidad/monedas/monedas.ts;src/lib/contabilidad/monedas/http.ts;src/components/contabilidad/monedas-pantalla.tsx;docs/MIL-ACEL/MIL-ACEL-09-02-CONTRATOS-MULTIMONEDA-DEFINITIVOS.md")),
 "A04": (3, "Tipos de cambio por fecha con fuente, API y pantalla; historial y autorizaciones; sin tasas inventadas. Falta fuente oficial y cadencia (decisión de Contabilidad)", 2,
         dict(api="contabilidad/monedas/tasas", ui="contabilidad/monedas", arch="src/lib/contabilidad/monedas/http.ts;src/components/contabilidad/monedas-pantalla.tsx")),
 "B19": (3, "Conversión trazable, diferencia cambiaria y reporte monetario con API/pantalla/CSV; contratos definitivos publicados para los escritores de Codex; NO convierte obligaciones. Falta integrar escritores CxC/CxP (Codex) y política", 4,
         dict(api="contabilidad/monedas/conversiones", ui="contabilidad/monedas", arch="docs/MIL-ACEL/MIL-ACEL-09-02-CONTRATOS-MULTIMONEDA-DEFINITIVOS.md;src/lib/contabilidad/composicion/contrato.ts")),
 "A06": (3, "Centros de costo con API, pantalla (catálogo, distribuciones, asignación por línea, reporte), CSV e impresión; 11 pruebas MariaDB + recorrido de navegador. Sin tocar RRHH. Falta política de distribución/reasignación", 2,
         dict(api="contabilidad/centros-costo/centros", ui="contabilidad/centros-costo", arch="src/lib/contabilidad/centros-costo/http.ts;src/components/contabilidad/centros-costo-pantalla.tsx")),
 "N06": (3, "Reporte por centro con API, pantalla, CSV e impresión, conciliado con el Estado de Resultados (laboratorio). Falta política y validación de Contabilidad", 2,
         dict(api="contabilidad/centros-costo/reporte", ui="contabilidad/centros-costo", arch="src/lib/contabilidad/centros-costo/http.ts")),
 "N04": (3, "Reporte monetario por moneda (API/pantalla/CSV) en laboratorio; falta comparativo por período y formato aprobado", 3,
         dict(api="contabilidad/monedas/reporte", ui="contabilidad/monedas", arch="src/lib/contabilidad/monedas/monedas.ts;src/lib/contabilidad/monedas/http.ts")),
 "O01": (3, "Libro de ventas por entidad con pantalla, CSV e impresión (B1); formato interno, NO ASISTE LIBROS ni homologado", 4,
         dict(ui="contabilidad/reportes-fiscales", arch="src/lib/contabilidad/libros-fiscales.ts;src/lib/contabilidad/reportes-fiscales.ts;src/components/contabilidad/reportes-fiscales-pantalla.tsx")),
 "O02": (3, "Libro de compras por entidad con pantalla, CSV e impresión (B1); formato interno, NO ASISTE LIBROS ni homologado", 4,
         dict(ui="contabilidad/reportes-fiscales", arch="src/lib/contabilidad/libros-fiscales.ts;src/lib/contabilidad/reportes-fiscales.ts;src/components/contabilidad/reportes-fiscales-pantalla.tsx")),
 "O04": (3, "Resumen de IVA (débito − crédito − retenciones) y conciliación documento↔partida con pantalla; falta tratamiento de gastos no deducibles y validación de Contabilidad", 4,
         dict(ui="contabilidad/reportes-fiscales", arch="src/lib/contabilidad/reportes-fiscales.ts;src/components/contabilidad/reportes-fiscales-pantalla.tsx")),
 "S02": (3, "Recorrido completo de migración sintética en pantalla (archivo → inventario → mapeo → validación → vista previa → autorización B1 → importación → conciliación → reversión), totales de control, historial y exportación de rechazos; 10 pruebas MariaDB. NO conoce formatos reales de Milenium; ejecución real pendiente", 4,
         dict(ui="contabilidad/migracion", arch="src/lib/contabilidad/migracion/http.ts;src/components/contabilidad/migracion-pantalla.tsx;src/lib/contabilidad/migracion/importador.ts")),
 "K01": (3, "Registro, ubicación, traslados, mejoras y bajas con historial inmutable (laboratorio, datos sintéticos, B1); sin contabilización. Falta decidir si se usa y cargar datos reales", 8,
         dict(api="contabilidad/activos-presupuestos/activos", ui="contabilidad/activos-presupuestos", arch="src/lib/contabilidad/activos-presupuestos/activos.ts;src/lib/contabilidad/activos-presupuestos/http.ts;src/components/contabilidad/activos-presupuestos-pantalla.tsx;sql/lab-2026-12-activos-presupuestos-migrate.sql", tablas="cont_af_activos;cont_af_movimientos", pruebas="activos-presupuestos.db.test.ts")),
 "K02": (3, "Depreciación en línea recta como regla CONFIGURABLE y NO APROBADA (centavos exactos, sin asientos, sin tocar el costo); mejoras, traslados y bajas registrados. Método definitivo, revaluación, venta y asiento mensual pendientes de decisión contable", 8,
         dict(api="contabilidad/activos-presupuestos/activos/depreciacion", ui="contabilidad/activos-presupuestos", arch="src/lib/contabilidad/activos-presupuestos/activos.ts", tablas="cont_af_reglas", pruebas="activos-presupuestos.db.test.ts")),
 "M01": (3, "Presupuesto por cuenta de ingreso/gasto y mes, estados BORRADOR/VIGENTE/CERRADO y comparativo informativo contra partidas registradas (laboratorio; no bloquea operaciones). Falta decisión de uso y método presupuestario", 7,
         dict(api="contabilidad/activos-presupuestos/presupuestos", ui="contabilidad/activos-presupuestos", arch="src/lib/contabilidad/activos-presupuestos/presupuestos.ts;src/lib/contabilidad/activos-presupuestos/http.ts", tablas="cont_pres_presupuestos;cont_pres_lineas", pruebas="activos-presupuestos.db.test.ts")),
 "B18": (1, "B1 con orden de bloqueos global (entidad → usuarios → …) verificado: 0/96 conflictos del mismo usuario frente a 72/96 antes; contrato de composición con CxC/CxP publicado", 0,
         dict(arch="src/lib/contabilidad/autorizacion-fiscal-b1.ts;src/lib/contabilidad/composicion/contrato.ts;docs/MIL-ACEL/MIL-ACEL-09-05-COMPOSICION-CXC-CXP.md", pruebas="composicion.db.test.ts;autorizacion-fiscal-b1-conflicto.db.test.ts")),
}
_PREV9 = {f["id"]: f for f in FILAS}
for _f in FILAS:
    if _f["id"] in _A9:
        c, pend, esf, extra = _A9[_f["id"]]
        _f["clase"], _f["pend"], _f["esf"] = c, pend, esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-15", "A06,N06", "MIL-ACEL-09 §1: API, pantalla, asignación por línea, CSV/impresión y recorrido de navegador de centros de costo"),
  ("2026-12-15", "A03,A04,B19,N04", "MIL-ACEL-09 §2: API y pantalla de multimoneda, historial insert-only, reporte monetario y contratos definitivos para Codex"),
  ("2026-12-15", "O01,O02,O04", "MIL-ACEL-09 §3: pantallas de libros de ventas/compras, IVA, retenciones y conciliación; NO ASISTE LIBROS"),
  ("2026-12-15", "S02", "MIL-ACEL-09 §4: recorrido completo de migración sintética con B1 de aprobación, totales de control, historial y reversión"),
  ("2026-12-15", "B18", "MIL-ACEL-09 §5: B1 toma primero la entidad (alineado con escritores y bloquearAmbito); composición con CxC/CxP probada"),
  ("2026-12-15", "K01,K02,M01", "MIL-ACEL-09 §6: activos fijos básicos y presupuestos informativos en laboratorio; reglas de depreciación configurables NO aprobadas, sin asientos"),
]

# ── MIL-ACEL-10 (2026-12-15): operaciones empresariales → Contabilidad (laboratorio, reglas SINTÉTICAS, sin aprobación de negocio) ──
_OP = "src/lib/contabilidad/operaciones/catalogo.ts;src/lib/contabilidad/operaciones/operaciones.ts;src/lib/contabilidad/operaciones/http.ts;src/components/contabilidad/operaciones-pantalla.tsx;sql/lab-2026-12-operaciones-migrate.sql"
_OPT = dict(api="contabilidad/operaciones/contabilizar", ui="contabilidad/operaciones", tablas="cont_op_habilitadas;cont_op_atribuciones", pruebas="operaciones.db.test.ts;contabilidad-laboratorio-navegador.mjs")
_A10 = {
 "C03": (3, "Recepción de BIEN aceptado contabilizada en laboratorio contra «recepciones por facturar» (un asiento por línea, idempotente, reversible, B1, período, centro); servicios y rechazos sin política. La recepción de compras sigue deshabilitada en producción (RECEPCION_HABILITADA=false) y Bodega no decidió", 5,
         dict(arch=_OP + ";src/lib/contabilidad/operaciones/compras.ts", **_OPT)),
 "C12": (3, "Adaptador de recepción y trazabilidad solicitud→autorizada→recepción→documento→obligación→Tesorería (solo lectura); el gasto se reconoce una vez. Falta que CxP (Codex) escriba CXP_OBLIGACION con el contrato MIL-ACEL-10-06 y la política de IVA/diferencias", 5,
         dict(arch=_OP + ";src/lib/contabilidad/operaciones/compras.ts;docs/MIL-ACEL/MIL-ACEL-10-06-CONTRATO-COMPRAS-CXP-PARA-CODEX.md", **_OPT)),
 "J02": (3, "Solicitud de fondos: solo la LIQUIDADA es hecho económico (Debe gasto / Haber obligaciones operativas, reglas SINTÉTICAS); solicitada/autorizada/rechazada no generan partida. Falta decidir cuenta por categoría y atribución de entidad cuando la solicitud no la trae", 4,
         dict(arch=_OP, **_OPT)),
 "J03": (3, "Viáticos y requerimientos de viáticos: solo LIQUIDADO es hecho económico; programado/autorizado son reserva y ENTREGADO es efectivo de Tesorería. Falta decidir anticipo vs gasto y entidad (tms_viaticos no la tiene)", 4,
         dict(arch=_OP, **_OPT)),
 "Q04": (3, "Recepción de canecas confirmada contabilizada con el costo de la capa (centavos exactos; sin costo o en USD se rechaza); movimientos son administrativos y la venta queda BLOQUEADA hasta decidir FEL/costeo. Falta método de costeo y facturación", 6,
         dict(arch=_OP, **_OPT)),
 "K01": (3, "Registro, traslados, mejoras y bajas con historial inmutable más conciliación registro↔Mayor (costo y depreciación acumulada por entidad) en laboratorio; las altas las contabiliza CxP/Tesorería, no este módulo", 6,
         dict(arch="src/lib/contabilidad/activos-presupuestos/activos.ts;src/lib/contabilidad/activos-presupuestos/contabilidad-activos.ts;src/components/contabilidad/operaciones-pantalla.tsx", pruebas="operaciones.db.test.ts;contabilidad-laboratorio-navegador.mjs")),
 "K02": (3, "Depreciación mensual contabilizada con reglas SINTÉTICAS aprobadas solo para laboratorio (B1 de aprobación): delta exacto por período, idempotente, revisión tras reverso, período cerrado rechazado, centro de costo; baja con tres variantes (con/sin depreciación) y conciliación con el Mayor en cero. Método definitivo, mes de baja, venta y revaluación pendientes de decisión", 5,
         dict(arch="src/lib/contabilidad/activos-presupuestos/activos.ts;src/lib/contabilidad/activos-presupuestos/contabilidad-activos.ts;src/lib/contabilidad/operaciones/catalogo.ts;sql/lab-2026-12-operaciones-migrate.sql", api="contabilidad/operaciones/activos/depreciar", ui="contabilidad/operaciones", tablas="cont_af_reglas;cont_op_atribuciones", pruebas="operaciones.db.test.ts;contabilidad-laboratorio-navegador.mjs")),
 "M01": (3, "Presupuesto con comparativo por cuenta, período, centro de costo y entidad fiscal (solo entidades con B1), variación absoluta y porcentual exacta, CSV; informativo: superar el presupuesto NO bloquea operaciones. Falta decisión de uso y método presupuestario", 5,
         dict(arch="src/lib/contabilidad/activos-presupuestos/presupuestos.ts;src/lib/contabilidad/activos-presupuestos/http.ts;src/components/contabilidad/activos-presupuestos-pantalla.tsx", api="contabilidad/activos-presupuestos/presupuestos/:id/variaciones", pruebas="operaciones.db.test.ts;contabilidad-laboratorio-navegador.mjs")),
 "B04": (3, "Motor con adaptadores de operaciones (fondos, viáticos, canecas, compras recibidas, depreciación y bajas) probados: idempotencia, un asiento por hecho, reversos, B1, aislamiento por entidad/empresa, período abierto, centros, importe/moneda, trazabilidad y rollback integral; reglas SINTÉTICAS sin aprobación de Contabilidad", 4,
         dict(arch=_OP + ";src/lib/contabilidad/motor.ts", **_OPT)),
 "Q03": (8, "Clasificado: vale/consumo son administrativos y la factura del proveedor es obligación de CxP; sin adaptador hasta decidir consumo vs factura y redondeo 6→2 decimales (REDONDEO_NO_DEFINIDO)", 4,
         dict(arch="src/lib/contabilidad/operaciones/catalogo.ts")),
 "J06": (8, "Clasificado: el gasto operativo TMS no tiene estado de liquidación y se mantiene administrativo; sin adaptador hasta decidir qué gastos generan partida", 4,
         dict(arch="src/lib/contabilidad/operaciones/catalogo.ts")),
}
_PREV10 = {f["id"]: dict(f) for f in FILAS}
for _f in FILAS:
    if _f["id"] in _A10:
        c, pend, esf, extra = _A10[_f["id"]]
        _f["clase"], _f["pend"], _f["esf"] = c, pend, esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-15", "C03,C12", "MIL-ACEL-10 §1: recepción de bienes contabilizada y trazabilidad de compras; obligación CxP queda a Codex (contrato 10-06)"),
  ("2026-12-15", "J02,J03,Q04,B04", "MIL-ACEL-10 §2–§3: adaptadores de fondos, viáticos y canecas con reglas SINTÉTICAS; motor acreditado (idempotencia, reversos, B1, entidad, período, centros, rollback)"),
  ("2026-12-15", "Q03,J06", "MIL-ACEL-10 §2: clasificados como administrativos/obligación CxP; sin adaptador hasta decisión de negocio"),
  ("2026-12-15", "K01,K02", "MIL-ACEL-10 §4: depreciación y baja contabilizadas con reglas aprobadas solo para laboratorio; conciliación con el Mayor"),
  ("2026-12-15", "M01", "MIL-ACEL-10 §5: comparativos por cuenta/período/centro/entidad con variaciones exactas; presupuesto informativo"),
]

# ── MIL-ACEL-11 (2026-12-15): CxP con escritores reales (laboratorio, reglas SINTÉTICAS, sin aprobación de negocio) ──
_CXP11 = "src/lib/contabilidad/cxp/obligacion.ts;src/lib/contabilidad/cxp/nota-credito.ts;src/lib/contabilidad/cxp/pago-tesoreria.ts;src/lib/contabilidad/operaciones/vinculos-compra.ts;src/components/contabilidad/cxp-operaciones-panel.tsx"
_A11 = {
 "C07": (3, "Nota de crédito del proveedor que reduce la factura vinculada: un evento por nota, idempotente, reversible en orden, con B1, período y centro; excedente de saldo, retención y obligación por recepción se bloquean (preguntas #6 y #13). Solo laboratorio con regla SINTÉTICA; sin nota de débito ni saldo a favor", 5,
         dict(arch=_CXP11, api="contabilidad/operaciones/cxp/nota-credito", ui="contabilidad/operaciones", tablas="cxp_nota_credito_lab", pruebas="nc-retencion.db.test.ts;contabilidad-laboratorio-navegador.mjs")),
 "C12": (3, "Escritor real CXP_OBLIGACION (directa o por recepción, con variante de retención SINTÉTICA) más pago por desembolso de Tesorería sin duplicar asientos; diferencias de IVA/descuento/facturación parcial bloqueadas; reversos en cascada Tesorería→pago. Sin aprobación de política; solo GTQ", 5,
         dict(arch=_CXP11, api="contabilidad/operaciones/cxp/obligacion;contabilidad/operaciones/cxp/pago-desembolso", ui="contabilidad/operaciones", tablas="cxp_pagos;cxp_pago_aplicaciones", pruebas="obligacion-bloqueos.db.test.ts;pagos-tesoreria.db.test.ts;contabilidad-laboratorio-navegador.mjs")),
}
for _f in FILAS:
    if _f["id"] in _A11:
        c, pend, esf, extra = _A11[_f["id"]]
        _f["clase"], _f["pend"], _f["esf"] = c, pend, esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-15", "C07,C12", "MIL-ACEL-11: escritor real de obligación CxP, nota de crédito y pago vía Tesorería en laboratorio; políticas de IVA, retención, multimoneda y contrapartida de NC siguen bloqueadas (decisiones #6, #7, #8, #13)"),
]


# ── MIL-ACEL-12 (2026-12-16): anticipos con perfil de CI, programación de pagos y reportes de CxP (laboratorio, sin aprobación de negocio) ──
_A12 = {
 "C08": (3, "Anticipo registrado, aplicado parcial/total, devuelto con ingreso de Tesorería y revertido con disponibilidad restaurada, probado con los escritores reales y el perfil de CI desechable de exigirLab (MariaDB 11.8.9). El anticipo y su aplicación NO generan asiento (decisiones #4/#15): el Mayor difiere del auxiliar y la conciliación lo explica", 5,
         dict(arch="src/lib/contabilidad/cxp/anticipos-lab.ts;src/lib/contabilidad/reportes/estados-lab.ts;src/lib/contabilidad/cxp/reportes-cxp.ts", tablas="cxp_anticipo_lab;cxp_anticipo_aplicacion_lab;cxp_anticipo_devolucion_lab", pruebas="anticipos-recorrido.db.test.ts;estados-lab-ci.test.ts;devolucion-tesoreria.db.test.ts")),
 "F05": (3, "Programación de pagos a proveedores como PREVISIÓN (borrador→solicitada→autorizada→ejecutada/cancelada) con calendario, agrupación por proveedor, historial y vínculo al pago de Tesorería; no crea movimientos ni asientos; quien programa no autoriza (pregunta #14). Solo laboratorio y solo quetzales", 5,
         dict(arch="src/lib/contabilidad/cxp/programacion-pagos.ts;src/components/contabilidad/cxp-programacion-panel.tsx;sql/mil-cxp-programacion-pagos-lab.sql", api="contabilidad/operaciones/cxp/programacion", ui="contabilidad/operaciones", tablas="cxp_programacion_lab;cxp_programacion_linea_lab;cxp_programacion_hist_lab", pruebas="programacion-pagos.db.test.ts;contabilidad-laboratorio-navegador.mjs")),
}
for _f in FILAS:
    if _f["id"] in _A12:
        c, pend, esf, extra = _A12[_f["id"]]
        _f["clase"], _f["pend"], _f["esf"] = c, pend, esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-16", "C08,F05", "MIL-ACEL-12: anticipos probados con perfil de CI real y programación de pagos (previsión) en laboratorio; políticas pendientes (#4, #15, #14); reportes y conciliación de CxP añadidos sin crear filas nuevas"),
]


# ── MIL-ACEL-13 (2026-12-16): conciliación de ingresos, integración CxP↔Tesorería y alternativas de anticipos (laboratorio, sin aprobación de negocio) ──
# G10 y F10 estaban desactualizadas: la evidencia (T4 desde MIL-ACEL-03; pago/devolución con Tesorería desde MIL-ACEL-11/12) ya existía. Se reclasifican con el MISMO criterio de siempre (clase 3 = implementada en laboratorio con pruebas, no integrada a producción).
_A13 = {
 "G10": (3, "Conciliación bancaria persistente en laboratorio con extracto SINTÉTICO: débitos contra desembolsos (T4) y créditos contra ingresos de Tesorería (T6), automática por monto+referencia+moneda sin ambigüedad, manual, desconciliación con motivo e historial, y guarda que impide revertir un ingreso conciliado. Falta parser de extractos reales, política de tolerancias, cierre mensual y partidas en tránsito de depósitos", 8,
         dict(arch="src/lib/tesoreria/conciliacion.ts;src/lib/tesoreria/conciliacion-ingresos.ts;src/lib/tesoreria/sql/tes-t4-laboratorio.sql;src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql;src/components/contabilidad/tesoreria-conciliacion.tsx", tablas="tes_extractos;tes_extracto_lineas;tes_conciliaciones;tes_conciliaciones_ingreso_lab", api="contabilidad/tesoreria/extractos;contabilidad/tesoreria/conciliaciones;contabilidad/tesoreria/conciliaciones-ingreso;contabilidad/tesoreria/ingresos", ui="contabilidad/tesoreria", pruebas="tesoreria-t4.db.test.ts;conciliacion-ingresos.db.test.ts;tesoreria-navegador.mjs")),
 "F10": (3, "CxP con Tesorería en laboratorio: pago de obligaciones con desembolso de Tesorería (un solo asiento, reverso en cascada), devolución de anticipo con ingreso de Tesorería (un evento, un asiento, idempotente) y conciliación bancaria real de ese ingreso. Sin aprobación de política y solo quetzales", 5,
         dict(arch="src/lib/contabilidad/cxp/pago-tesoreria.ts;src/lib/tesoreria/ingresos-devolucion.ts;src/lib/tesoreria/conciliacion-ingresos.ts", tablas="cxp_pagos;tes_desembolsos;tes_ingresos_lab", pruebas="pagos-tesoreria.db.test.ts;devolucion-tesoreria.db.test.ts;anticipos-recorrido.db.test.ts")),
 "C08": (3, "Anticipo registrado, aplicado, devuelto con ingreso de Tesorería conciliado de verdad y revertido, con los escritores reales y el perfil de CI de exigirLab. El anticipo y su aplicación NO generan asiento (decisión #15): se documentan y prueban tres alternativas sintéticas (A0 sin asiento, A1 contra Proveedores, A2 activo separado) y cómo concilian Mayor y auxiliar; ninguna aprobada", 5,
         dict(arch="src/lib/contabilidad/cxp/anticipos-lab.ts;src/lib/contabilidad/cxp/anticipos-alternativas.ts;src/lib/contabilidad/reportes/estados-lab.ts;src/lib/contabilidad/cxp/reportes-cxp.ts", tablas="cxp_anticipo_lab;cxp_anticipo_aplicacion_lab;cxp_anticipo_devolucion_lab", pruebas="anticipos-recorrido.db.test.ts;anticipos-alternativas.db.test.ts;estados-lab-ci.test.ts;devolucion-tesoreria.db.test.ts")),
}
for _f in FILAS:
    if _f["id"] in _A13:
        c, pend, esf, extra = _A13[_f["id"]]
        _f["clase"], _f["pend"], _f["esf"] = c, pend, esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-16", "G10,F10", "MIL-ACEL-13: filas desactualizadas reclasificadas a clase 3 con evidencia ya existente (conciliación persistente T4+T6; CxP↔Tesorería con pago, devolución e ingreso conciliado); mismo criterio, sin cambios de reglas"),
  ("2026-12-16", "C08", "MIL-ACEL-13: conciliación real del ingreso de la devolución y alternativas A0/A1/A2 de contabilización de anticipos (decisión #15 sigue pendiente)"),
]


# ── MIL-ACEL-14 (2026-12-16): A2 con motor real, ingresos de clientes y depósitos en tránsito (laboratorio, sin aprobación de negocio) ──
# Mismo criterio de clasificación; ninguna fila sube a integrada ni a producción. esf=None conserva el esfuerzo vigente.
_A14 = {
 "C08": (3, "Anticipo registrado, aplicado, devuelto y revertido con escritores reales; alternativas A0/A1 con motor y A2 (rol ANTICIPOS_PROVEEDORES, solo laboratorio) demostrada con motor, Mayor de Proveedores, cuenta de anticipos y auxiliar conciliados. La política (decisión #15) sigue sin elegirse y A1/A2 NO son política vigente", None,
         dict(arch="src/lib/contabilidad/cxp/anticipos-lab.ts;src/lib/contabilidad/cxp/anticipos-alternativas.ts;sql/lab-2026-12-anticipos-proveedores-rol-migrate.sql", pruebas="anticipos-recorrido.db.test.ts;anticipos-alternativas.db.test.ts;anticipos-a2.db.test.ts")),
 "G12": (3, "El resumen de conciliación muestra desembolsos y depósitos (ingresos) en tránsito por cuenta, con pruebas en laboratorio. Falta el reporte contable conciliado con el Mayor de TRANSITO_BANCARIO y la regla aprobada por Contabilidad", None,
         dict(arch="src/lib/tesoreria/conciliacion.ts;src/components/contabilidad/tesoreria-conciliacion.tsx", pruebas="tesoreria-t4.db.test.ts;conciliacion-ingresos.db.test.ts")),
 "E14": (3, "Tesorería admite en laboratorio los ingresos CXC_COBRO y CXC_ANTICIPO_CLIENTE (Dr Bancos / Cr Clientes o Anticipos, idempotentes, conciliables y reversibles) sobre un escritor genérico. Falta que CxC los invoque desde su cobro confirmado y la regla aprobada", None,
         dict(arch="src/lib/tesoreria/ingresos.ts;src/lib/tesoreria/ingresos-origenes.ts;src/lib/tesoreria/sql/tes-t7-ingresos-clientes-laboratorio.sql", pruebas="ingresos-clientes.db.test.ts")),
}
for _f in FILAS:
    if _f["id"] in _A14:
        c, pend, esf, extra = _A14[_f["id"]]
        _f["clase"], _f["pend"] = c, pend
        if esf is not None: _f["esf"] = esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-16", "C08", "MIL-ACEL-14: alternativa A2 demostrada con motor y escritores reales (rol solo laboratorio); decisión #15 sigue pendiente"),
  ("2026-12-16", "G12", "MIL-ACEL-14: depósitos en tránsito junto a los desembolsos en tránsito en el resumen de conciliación (laboratorio)"),
  ("2026-12-16", "E14", "MIL-ACEL-14: contrato y escritor genérico de ingresos de clientes en Tesorería (laboratorio); CxC aún no los invoca"),
]


# ── MIL-ACEL-15 (2026-12-16): Facturación↔CxC en emisión, reportes de cheques, comprobante de egreso (laboratorio) ──
_A15 = {
 "E03": (3, "Vencimiento acreditado en la MISMA transacción de la emisión (escritor real de Facturación + puerto de CxC) en laboratorio, con 12 pruebas de aceptación MariaDB: concurrencia, idempotencia, sin condición, rectificación, B1, rollback conjunto y aislamiento. Falta aprobar la política de emitir sin condición y plazos atípicos", None,
        dict(arch="src/lib/facturacion/facturas.ts;src/lib/contabilidad/cxc/condiciones.ts", pruebas="emision-vencimiento.db.test.ts;condiciones.db.test.ts")),
 "H07": (3, "Reporte de cheques pendientes de entrega y de cobro (corte, antigüedad, vencidos solo si el cheque tiene vencimiento, totales, CSV, pantalla) en laboratorio. Faltan muestras físicas y formatos de banco", None,
        dict(arch="src/lib/tesoreria/reportes-cheques.ts;src/components/contabilidad/tesoreria-reportes-cheques.tsx", pruebas="reportes-cheques.db.test.ts")),
 "I01": (3, "Comprobante de egreso del desembolso (voucher, cheque o transferencia, firmas, historial y trazabilidad al motor) con PDF SINTÉTICO identificado y enlace en pantalla. Falta formato aprobado y reimpresión controlada", None,
        dict(arch="src/lib/tesoreria/comprobante-egreso.ts", pruebas="reportes-cheques.db.test.ts")),
 "N07": (2, "Existen listado de cheques pendientes y control de correlativos con CSV; falta el libro de bancos (semántica TIPOTR pendiente, G03)", None,
        dict(arch="src/lib/tesoreria/reportes-cheques.ts", pruebas="reportes-cheques.db.test.ts")),
 "G12": (3, "Resumen de conciliación con depósitos y desembolsos en tránsito, y conciliación del auxiliar de tránsito contra el Mayor de TRANSITO_BANCARIO (separa los emitidos sin evento contable). Falta la regla aprobada por Contabilidad", None,
        dict(arch="src/lib/tesoreria/conciliacion.ts;src/lib/tesoreria/reportes-cheques.ts", pruebas="conciliacion-ingresos.db.test.ts;tesoreria-motor.db.test.ts")),
}
for _f in FILAS:
    if _f["id"] in _A15:
        c, pend, esf, extra = _A15[_f["id"]]
        _f["clase"], _f["pend"] = c, pend
        if esf is not None: _f["esf"] = esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-16", "E03", "MIL-ACEL-15: vencimiento acreditado en la emisión real de Facturación (laboratorio) con 12 pruebas de aceptación"),
  ("2026-12-16", "H07,I01,N07,G12", "MIL-ACEL-15: reporte de cheques pendientes, comprobante de egreso, control de correlativos y conciliación del auxiliar de tránsito (laboratorio)"),
]


# ── MIL-ACEL-16 (2026-12-16): reimpresión controlada, puerto de desembolso por origen, recorridos reales (laboratorio) ──
_A16 = {
 "H05": (3, "Reimpresión controlada del comprobante de egreso en laboratorio (SHA 3b55c4df): motivo obligatorio, usuario, fecha y secuencia en bitácora inmutable; sin nuevo egreso, evento, asiento, correlativo ni voucher; 6 reimpresiones concurrentes con secuencia única. Solo API (sin pantalla); falta formato aprobado y reimpresión de cheque físico", None,
        dict(arch="src/lib/tesoreria/comprobante-reimpresion.ts;src/lib/tesoreria/sql/tes-t9-reimpresiones-laboratorio.sql", pruebas="reportes-cheques.db.test.ts")),
 "I01": (3, "Comprobante de egreso con PDF SINTÉTICO, trazabilidad al motor y reimpresión controlada con sello (API). Falta formato aprobado y pantalla de reimpresión", None,
        dict(arch="src/lib/tesoreria/comprobante-egreso.ts;src/lib/tesoreria/comprobante-reimpresion.ts", pruebas="reportes-cheques.db.test.ts")),
 "B11": (None, "Recorrido real de cierre/reapertura con operarPeriodo (SHA ef10aade): diagnóstico, cierre con evidencia, bloqueo efectivo sin documentos parciales, reapertura autorizada por dos personas, nuevo cierre con historial, permisos, aislamiento y concurrencia contra emisiones de Tesorería. Falta aprobación de Contabilidad y aplicación sobre datos reales", None,
        dict(pruebas="cierre-operaciones-reales.db.test.ts;cierre-periodos.db.test.ts")),
}
for _f in FILAS:
    if _f["id"] in _A16:
        c, pend, esf, extra = _A16[_f["id"]]
        if c is not None: _f["clase"] = c
        _f["pend"] = pend
        if esf is not None: _f["esf"] = esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-16", "H05,I01", "MIL-ACEL-16: reimpresión controlada del comprobante de egreso (laboratorio, solo API)"),
  ("2026-12-16", "B11", "MIL-ACEL-16: recorrido de cierre y reapertura con escritores reales y operaciones de Tesorería (laboratorio)"),
]

_A17 = {
 "B21": (3, "Importación masiva de cuentas, centros, períodos, clientes, proveedores, saldos y CxP con formatos NEUTROS y SINTÉTICOS (SHA 091dcbcc): adaptadores CSV/Excel con la misma huella, validación por columnas, normalización, duplicados, referencias cruzadas, vista previa, idempotencia, transacción única, conciliación, reversión controlada y manifiesto. Solo biblioteca y pruebas (sin API ni pantalla); los formatos reales de Milenium siguen sin recibirse", None,
        dict(arch="src/lib/contabilidad/migracion/adaptadores.ts;formatos-neutros.ts;motor-neutro.ts;sql/lab-2026-12-migracion-neutra-migrate.sql", pruebas="motor-neutro.db.test.ts;adaptadores.test.ts")),
 "S08": (3, "Ensayo integral con dos entidades y segundo ensayo que prueba repetibilidad (misma huella de contenido, lotes nuevos), reversión en orden inverso hasta el estado base, destino cambiado → LOTE_DESACTUALIZADO sin escribir y 5 importaciones concurrentes con una sola escritura (SHA 091dcbcc). Datos sintéticos; falta ensayo con archivos reales y aprobación de Contabilidad", None,
        dict(pruebas="motor-neutro.db.test.ts")),
 "S02": (3, "Catálogo de cuentas (con jerarquía e imputables/agrupadoras en tabla de laboratorio) y centros de costo se importan de verdad; clientes y proveedores quedan PREPARADOS para que sus dueños los promuevan (SHA 091dcbcc). Falta el formato real y la regla de promoción", None,
        dict(pruebas="motor-neutro.db.test.ts")),
 "B16": (3, "Saldos contables iniciales como partida en BORRADOR (MIG-SI-<fecha>) con cuadre verificado, rechazo de cuentas no imputables y períodos cerrados, reversión mientras siga en Borrador (SHA 091dcbcc). No se infieren saldos históricos; falta aprobación de Contabilidad para contabilizar", None,
        dict(pruebas="motor-neutro.db.test.ts")),
 "G02": (3, "Saldos bancarios iniciales PREPARADOS (no se asientan ni se concilian) con validación de cuenta bancaria, moneda y fecha (SHA 091dcbcc). Falta la promoción por Tesorería y la política de saldo inicial", None,
        dict(pruebas="motor-neutro.db.test.ts")),
 "S05": (3, "Saldos bancarios y cheques pendientes PREPARADOS con dependencia cruzada (no se revierte el banco con cheques dependientes) (SHA 091dcbcc). No se crean cheques ni correlativos; falta promoción por Tesorería", None,
        dict(pruebas="motor-neutro.db.test.ts")),
 "S04": (2, "Documentos abiertos de CxP PREPARADOS (dependen de proveedores) (SHA 091dcbcc). CxC: solo contrato propuesto NEUTRO-CXC-ABIERTOS-1 para Codex (doc 17-01); no existe escritor ni promoción; sin pruebas conjuntas", None,
        dict(pruebas="motor-neutro.db.test.ts")),
 "A02": (8, "Sin contrato fiscal de sucursales/establecimientos no se implementó nada (MIL-ACEL-17 D): depende de la decisión sobre el modelo de establecimientos y de la coordinación con Facturación", None, dict()),
 "N02": (None, "ER por centro de costo conciliado contra el ER general sobre líneas de gasto reales y exportable a Excel (SHA f45fc1a2). Falta aprobación de Contabilidad del formato y de la regla de distribución", None,
        dict(pruebas="recorrido-compras-tesoreria.db.test.ts")),
 "N06": (None, "Reporte por centro de costo en pantalla/API y en Excel (SHA f45fc1a2), cuadrado con el ER. La distribución entre centros sigue siendo manual", None,
        dict(pruebas="recorrido-compras-tesoreria.db.test.ts")),
 "N04": (3, "Comparativo por períodos ACREDITADOS (solo con estado guardado VIGENTE; el resto se lista sin cifras con su motivo), variaciones y Excel (SHA f45fc1a2). No se infieren saldos históricos; un cambio posterior del libro desacredita el período. Falta formato aprobado y comparativo por moneda", None,
        dict(arch="src/lib/contabilidad/estados/comparativo.ts", pruebas="recorrido-compras-tesoreria.db.test.ts")),
 "G03": (3, "Libro de bancos NEUTRAL sobre movimientos acreditados (egresos EMITIDO/LIQUIDADO e ingresos REGISTRADO), con acumulado exacto, estado de banco, excluidos contados, saldo inicial solo declarado, CSV/Excel y clasificación TIPOTR configurable y versionada, sin equivalencia con Milenium (SHA 76e66a30). Falta aprobar las claves TIPOTR y su significado", None,
        dict(arch="src/lib/tesoreria/libro-bancos.ts;src/components/contabilidad/tesoreria-libro-comprobantes.tsx;src/lib/tesoreria/sql/tes-t10-libro-bancos-laboratorio.sql", pruebas="libro-bancos.db.test.ts;http-libro.test.ts")),
 "N07": (3, "Libro de bancos neutral, cheques pendientes, control de correlativos y cheques anulados/números inutilizados con CSV y Excel (SHA 76e66a30). Falta la semántica TIPOTR aprobada y el formato final", None,
        dict(pruebas="libro-bancos.db.test.ts;reportes-cheques.db.test.ts")),
 "I02": (3, "Comprobante de ingreso de laboratorio con PDF SINTÉTICO y reimpresión controlada (motivo, secuencia, usuario, huella del original; registro inmutable; sin movimiento nuevo; 5 reimpresiones concurrentes sin huecos) (SHA 76e66a30). Falta formato/numeración de recibo aprobados", None,
        dict(arch="src/lib/tesoreria/comprobante-ingreso.ts", pruebas="libro-bancos.db.test.ts;http-libro.test.ts")),
 "H05": (3, "Reimpresión controlada del comprobante de egreso e ingreso con pantalla (pestaña «Libro y comprobantes», SHA 76e66a30): motivo obligatorio, historial visible, sin nuevo movimiento. Falta recorrido de navegador en CI y formato aprobado; la reimpresión de cheque físico sigue pendiente", None,
        dict(arch="src/lib/tesoreria/comprobante-reimpresion.ts;src/lib/tesoreria/comprobante-ingreso.ts;src/components/contabilidad/tesoreria-libro-comprobantes.tsx", pruebas="reportes-cheques.db.test.ts;libro-bancos.db.test.ts")),
 "H09": (None, "Historial de cheques con reporte de cheques anulados y números inutilizados (motivo, usuario, fecha, documento) en CSV/Excel (SHA 76e66a30)", None,
        dict(pruebas="libro-bancos.db.test.ts")),
}
for _f in FILAS:
    if _f["id"] in _A17:
        c, pend, esf, extra = _A17[_f["id"]]
        if c is not None: _f["clase"] = c
        _f["pend"] = pend
        if esf is not None: _f["esf"] = esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-16", "B21,S08,S02,B16,G02,S05,S04", "MIL-ACEL-17 A: migración técnica neutral (formatos sintéticos, ensayos repetibles, reversión controlada)"),
  ("2026-12-16", "N02,N06,N04", "MIL-ACEL-17 B: ER por centro en Excel y comparativos por períodos acreditados"),
  ("2026-12-16", "G03,N07,I02,H05,H09", "MIL-ACEL-17 C: libro de bancos neutral, cheques anulados, comprobante de ingreso y reimpresión con pantalla"),
  ("2026-12-16", "A02", "MIL-ACEL-17 D: sucursales y establecimientos pendientes de contrato/decisión"),
]


_A18 = {
 "B02": (3, "Jerarquía de cuentas (padre/hijo, imputable) importada y guardada en tabla de LABORATORIO; una cuenta agrupadora (imputable=N o con hijas) NO admite movimientos por ningún escritor: la guarda es un disparador de la base, probado con la importación real y con inserciones directas (SHA 71b34a5a). Falta incorporarla al catálogo real y la política definitiva de Contabilidad", None,
        dict(arch="sql/lab-2026-12-agrupadoras-guarda-migrate.sql;src/lib/contabilidad/migracion/motor-neutro.ts", pruebas="motor-neutro.db.test.ts")),
 "D08": (3, "Notas de crédito y débito NEUTRALES de Facturación: vínculo con la factura certificada, validación de montos, máquina de estados, idempotencia, anulación, recuperación ante respuestas perdidas (consulta antes de reenviar), XML/PDF sintéticos con SHA-256, bitácora inmutable y bandeja de efectos hacia CxC (SHA d48ab1e6). Certificador por puerto inyectado: NO hay adaptador INFILE real ni formato fiscal definitivo", None,
        dict(arch="src/lib/facturacion/notas-fiscales-lab.ts;sql/lab-2026-12-notas-fiscales-migrate.sql;docs/MIL-ACEL/MIL-ACEL-18-01-CONTRATO-NOTAS-CREDITO-DEBITO.md", pruebas="notas-fiscales-lab.db.test.ts")),
 "B21": (2, "Migración neutral con API (13 rutas), pantalla de 4 pestañas (cargar/validar, historial, preparados y promoción, conciliación con la apertura), plantillas, CSV y Excel, mapeo, rechazos, manifiesto, conciliación y reversión controlada (SHA ac27bb12). Promoción por escritores propietarios solo de períodos, clientes y cuentas bancarias; proveedores, cheques y CxP abiertos siguen bloqueados por decisión/contrato", None,
        dict(arch="src/lib/contabilidad/migracion/http-neutro.ts;promocion.ts;src/components/contabilidad/migracion-neutral-pantalla.tsx", pruebas="http-neutro.test.ts;promocion.db.test.ts")),
 "H05": (2, "Reimpresión controlada de comprobantes con pantalla y recorrido de navegador en CI (Playwright 61 pruebas, SHA 11bfd40a): libro, TIPOTR, exportaciones, anulados y reimpresiones de ingreso y egreso, con 403 por usuario y empresa. Falta formato aprobado", None,
        dict(pruebas="libro-bancos.db.test.ts;scripts/ci/integracion/tesoreria-navegador.mjs")),
}
for _f in FILAS:
    if _f["id"] in _A18:
        c, pend, esf, extra = _A18[_f["id"]]
        if c is not None: _f["clase"] = c
        _f["pend"] = pend
        if esf is not None: _f["esf"] = esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-16", "B21,H05", "MIL-ACEL-18 A/D: migración neutral con API, pantalla y promoción controlada; Tesorería con recorrido de navegador"),
  ("2026-12-16", "B02", "MIL-ACEL-18 B: guarda de agrupadoras en la base (laboratorio)"),
  ("2026-12-16", "D08", "MIL-ACEL-18 E: notas de crédito/débito neutrales con contrato para Codex"),
]


_A19 = {
 "A08": (3, "Numeraciones configurables en LABORATORIO por empresa+entidad: serie con prefijo, relleno y siguiente número; reserva transaccional e idempotente por referencia (puerto reservarNumeroTx), sin reutilizar números, usos inmutables, 4 pruebas MariaDB con 20 reservas concurrentes y aislamiento por entidad/empresa/B1. NO sustituye aún la numeración de los escritores existentes; huecos, reinicio por ejercicio y formato legal son decisión pendiente de Contabilidad", None,
        dict(arch="sql/lab-2026-12-numeraciones-migrate.sql;src/lib/contabilidad/numeraciones/numeraciones.ts;src/lib/contabilidad/numeraciones/http.ts", pruebas="numeraciones.db.test.ts")),
 "D08": (3, "Notas NC/ND neutrales de Facturación completas en laboratorio: API (12 rutas), pantalla (notas, nueva nota, efectos para cartera), certificador SIMULADO solo en laboratorio, respuesta perdida (consulta antes de reenviar) también en la anulación, XML/PDF sintéticos, puerto transaccional para Codex (leer/confirmar con la conexión de su escritor) y carreras anulación/aplicación probadas; recorrido de navegador en CI. NO hay adaptador INFILE ni política fiscal adoptada", None,
        dict(arch="src/lib/facturacion/notas-fiscales-lab.ts;src/lib/facturacion/http-notas.ts;src/components/contabilidad/notas-fiscales-pantalla.tsx;docs/MIL-ACEL/MIL-ACEL-18-01-CONTRATO-NOTAS-CREDITO-DEBITO.md", pruebas="notas-fiscales-lab.db.test.ts;http-notas.test.ts;scripts/ci/integracion/migracion-notas-navegador.mjs")),
 "N04": (3, "Comparativo de períodos ACREDITADOS con API, exportación CSV y pestaña propia: solo períodos con estado guardado y vigente muestran cifras; los demás aparecen sin cifras y con su motivo, con estado y huella citados como trazabilidad. No se infieren saldos ni se mezclan cálculos en vivo. Falta comparativo por moneda y política de qué períodos deben acreditarse", None,
        dict(arch="src/lib/contabilidad/estados/comparativo.ts;src/lib/contabilidad/estados/http.ts;src/components/contabilidad/estados-client.tsx", pruebas="recorrido-compras-tesoreria.db.test.ts")),
 "N06": (3, "Estado de resultados por centro de costo desde la pantalla con filtros de rango, exportación CSV y Excel, acumulado jerárquico, fila «sin asignar» visible y separada, y concordancia exacta con el ER general (incluida la diferencia sin asignar), probada con MariaDB. Distribución y criterios siguen siendo de laboratorio hasta que Contabilidad y Gerencia decidan la política", None,
        dict(arch="src/lib/contabilidad/centros-costo/centros.ts;src/lib/contabilidad/centros-costo/http.ts;src/components/contabilidad/centros-costo-pantalla.tsx", pruebas="centros.db.test.ts")),
 "B21": (2, "Migración neutral con recorrido de navegador en CI (Playwright, MariaDB 11.8.9): plantilla, carga con filas inválidas y repetidas, vista previa sin escritura, informe de errores, importación autorizada con jerarquía, conciliación, reversión con trazabilidad, aislamiento por entidad/empresa/B1 e inyección de empresa en el cuerpo ignorada. Proveedores, cheques pendientes y CxP abiertos siguen bloqueados por decisión contable", None,
        dict(pruebas="http-neutro.test.ts;promocion.db.test.ts;scripts/ci/integracion/migracion-notas-navegador.mjs")),
}
for _f in FILAS:
    if _f["id"] in _A19:
        c, pend, esf, extra = _A19[_f["id"]]
        if c is not None: _f["clase"] = c
        _f["pend"] = pend
        if esf is not None: _f["esf"] = esf
        _f.update(extra)
CAMBIOS += [
  ("2026-12-16", "D08", "MIL-ACEL-19 B/P4: puerto transaccional de notas para Codex, API completa, pantalla y certificador simulado de laboratorio"),
  ("2026-12-16", "N04,N06", "MIL-ACEL-19 P2: comparativo de períodos acreditados (API/CSV/pestaña) y ER por centro con Excel y concordancia probada"),
  ("2026-12-16", "A08", "MIL-ACEL-19 P3: numeraciones configurables transaccionales (laboratorio)"),
  ("2026-12-16", "B21", "MIL-ACEL-19 P5: recorrido de navegador de la migración neutral en CI"),
]


# ── MIL-ACEL-20 (2026-12-16): CxC abiertos en el motor neutral, recorrido empresarial A, cartera abierta en F7, pantallas de numeraciones y catálogo 1–5, inventario de integración ──
# Solo ACLARA evidencia y pendientes: ninguna clase cambia por una respuesta general de Contabilidad (ver MIL-ACEL-20-02). A+B1 sigue NO APROBADO.
_A20 = {
 "A08": ("Pantalla de numeraciones (series, alta, edición, usos) sobre el servicio existente, con navegador (Playwright) y evidencia de que la referencia bancaria es un dato aparte del correlativo (D-07). Pendiente de Contabilidad: reinicio y alcance, reutilización de anulados, fecha de migración",
         dict(arch_extra="src/components/contabilidad/numeraciones-pantalla.tsx", pruebas_extra="recorridos-empresariales-navegador.db.test.ts")),
 "B01": ("Pantalla de catálogo por grupos 1–5 (D-05: 1 Activo, 2 Pasivo, 3 Capital, 4 Ingresos, 5 Gastos) como configuración inicial VERIFICABLE y EDITABLE sobre la clasificación existente (B1 en el servidor). No infiere códigos detallados, niveles ni imputabilidad: siguen pendientes de Contabilidad",
         dict(arch_extra="src/components/contabilidad/catalogo-grupos-pantalla.tsx", pruebas_extra="recorridos-empresariales-navegador.db.test.ts")),
 "B21": ("NEUTRO-CXC-ABIERTOS-1 conectado al motor neutral con el puerto de Codex (promoción/reversión transaccional, identidad CXCA:<cliente>|<documento>), 7 pruebas MariaDB y cobertura de navegador; la promoción real solo corre en el perfil seguro y la guarda de laboratorio está pendiente de acuerdo (MIL-ACEL-20-03 §2). Proveedores, cheques pendientes y CxP abiertos siguen bloqueados por políticas de Contabilidad",
         dict(arch_extra="src/lib/contabilidad/migracion/promocion.ts;src/lib/contabilidad/migracion/motor-neutro.ts", pruebas_extra="cxc-abiertos-migracion.db.test.ts;scripts/ci/integracion/migracion-notas-navegador.mjs")),
}
for _f in FILAS:
    if _f["id"] in _A20:
        txt, extra = _A20[_f["id"]]
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-ACEL-20: " + txt).strip(" |")
        for k, kk in (("arch_extra", "arch"), ("pruebas_extra", "pruebas")):
            nuevo = extra.get(k)
            if nuevo:
                previo = str(_f.get(kk, "") or "")
                _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + nuevo).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-16", "B21", "MIL-ACEL-20 P1/P4: CxC abiertos en el motor neutral (7 pruebas MariaDB, navegador, promoción bloqueada fuera del perfil seguro)"),
  ("2026-12-16", "A08,B01", "MIL-ACEL-20 P3: pantallas de numeraciones y catálogo por grupos 1–5; respuestas D-05/D-06/D-07 registradas como evidencia preliminar"),
  ("2026-12-16", "E03,C08,G12", "MIL-ACEL-20 P2: recorrido A (compra→recepción→factura→CxP→pago→emisión→conciliación→Mayor) en navegador con dos empresas y recorrido B ampliado a cartera abierta; sin cambio de clase"),
]


# ── MIL-CONSOL-01 (2026-12-16): consolidación técnica de ambas líneas en la rama claude/milenium-consolidacion-lab ──
# Solo AGREGA evidencia de integración (esquema único, MariaDB 11.8.9 en CI). Ninguna clase cambia: los pendientes restantes son políticas de Contabilidad. A+B1 sigue NO APROBADO.
_A21 = {
 "B12": ("Recorrido E6 sobre el esquema consolidado: precierre → cierre mensual (idempotente) → estados con huella → reversión con motivo → nuevo cierre; el cierre sin B1 falla. Sin cambio de clase: política de cierre pendiente de Contabilidad",
         dict(arch_extra="", pruebas_extra="src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts")),
 "D08": ("Recorrido E5 sobre el esquema consolidado con el puerto REAL de CxC de Codex: NC/ND → efectos en cartera (concurrentes, sin sobreaplicación) → cobro parcial → anulación → reversión. Los efectos de notas NO generan asiento (F1 lo asevera: auxiliar de cartera − Mayor 1201 = efectos netos de notas); política contable pendiente de Contabilidad",
         dict(arch_extra="", pruebas_extra="src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts")),
 "B21": ("Recorrido E4 en la entidad B (motor neutral → promoción CLIENTE/CXC_ABIERTO → cobro/estado de cuenta → reversión) y auditoría por lote con exportación CSV del historial (solo lectura, aislada por empresa y entidad; prueba G1). La promoción real sigue limitada al perfil seguro",
         dict(arch_extra="src/lib/contabilidad/migracion/auditoria-lotes.ts", pruebas_extra="src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts")),
 "S08": ("Ensayo de migración con reversión probado sobre el esquema consolidado (E4: importar → promover → revertir promoción; lote revertible con historial auditable). No es un ensayo con datos reales de Milenium: sigue pendiente",
         dict(arch_extra="", pruebas_extra="src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts")),
}
for _f in FILAS:
    if _f["id"] in _A21:
        txt, extra = _A21[_f["id"]]
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-01: " + txt).strip(" |")
        for k, kk in (("arch_extra", "arch"), ("pruebas_extra", "pruebas")):
            nuevo = extra.get(k)
            if nuevo:
                previo = str(_f.get(kk, "") or "")
                _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + nuevo).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-16", "B12,D08,B21,S08", "MIL-CONSOL-01: evidencia de integración (esquema único, recorridos E4–E6, F1, auditoría de lotes G); sin cambio de clase"),
]


# ── MIL-CONSOL-04 (2026-12-17): conciliación de indicadores del corte actual (F) y nuevos P0 (D) ──
# Criterio histórico (MIL-ACEL-09 en adelante): implementación = clases 1–4, es decir, existe código con evidencia citada. G04, H11, G07, G13, G06, G08 y B08 tienen escritor,
# API, pantalla y prueba consolidada con MariaDB (y navegador en CI desde MIL-CONSOL-03), por lo que dejan de ser «no desarrollada / diseñada sin implementación» y pasan a clase 3
# (implementada pero no integrada a producción). NO son clase 1: faltan políticas de Contabilidad y homologación. Implementación técnica ≠ homologación ≠ aprobación. A+B1 NO APROBADO.
_CONS = "src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts"
_NAV = "scripts/ci/integracion/consolidado-navegador.mjs"
_A22 = {
 "G04": (3, "Depósitos/traslados en tránsito (recepción→tránsito→preparación→confirmación independiente→liquidación→desconciliación→reversión) en laboratorio; auxiliar de origen obligatorio y asiento solo del escritor. Pendiente: política contable de tránsito (Contabilidad) y homologación.",
         dict(arch="src/lib/tesoreria/transitos.ts;src/lib/tesoreria/sql/tes-t11-transitos-laboratorio.sql", pruebas=_CONS+";"+_NAV)),
 "H11": (3, "Cheque vinculado a obligación de proveedor → pago CxP → conciliación → reversión; sin sobrepago y cheque sin origen señalado. Pendiente: reglas de Contabilidad para cheques sin origen y homologación.",
         dict(arch="src/lib/tesoreria/cheques-obligaciones.ts", pruebas=_CONS+";"+_NAV)),
 "G07": (3, "Transferencias entre cuentas propias atómicas, autorizadas, conciliadas en ambos extremos y reversibles, sin ingreso/egreso ficticio. Pendiente: política de comisiones y de tránsito entre bancos.",
         dict(arch="src/lib/tesoreria/transferencias.ts;src/lib/tesoreria/sql/tes-t12-transferencias-laboratorio.sql", pruebas=_CONS+";"+_NAV)),
 "G13": (3, "Disponibilidad bancaria que separa saldo contable, bancario acreditado, tránsitos, cheques pendientes y compromisos; sin extracto no inventa. Pendiente: definición de «disponible» con Contabilidad.",
         dict(arch="src/lib/tesoreria/disponibilidad.ts", pruebas=_CONS+";"+_NAV)),
 "G06": (3, "Movimientos bancarios configurables (ingresos/egresos varios) con regla, motivo, evidencia, autorización independiente, idempotencia, conciliación y reverso vinculado; sin regla se rechaza. Pendiente: reglas de contabilización aprobadas.",
         dict(arch="src/lib/tesoreria/movimientos.ts;src/lib/tesoreria/sql/tes-t13-movimientos-laboratorio.sql", pruebas=_CONS+";"+_NAV)),
 "G08": (3, "Comisiones, intereses, notas y ajustes bancarios por el mismo escritor configurable. Pendiente: reglas de contabilización aprobadas por Contabilidad.",
         dict(arch="src/lib/tesoreria/movimientos.ts", pruebas=_CONS+";"+_NAV)),
 "B08": (3, "Auxiliares vs Mayor de proveedores y bancos con diferencias explícitas, explicación comprobable, residuo sin ocultar, CSV y aislamiento; cartera vs Mayor (MIL-CONSOL-02). Diferencias conocidas por notas sin asiento se conservan. Pendiente: política de notas sin asiento.",
         dict(arch="src/lib/contabilidad/reportes/auxiliares-mayor.ts", pruebas=_CONS+";"+_NAV)),
 "B20": (None, "Trazabilidad asiento→origen (evento del motor, documento, escritor propietario, reversos) con API y pestaña «Trazabilidad de asiento». Pendiente: homologación del formato con Contabilidad.",
         dict(arch="src/lib/contabilidad/trazabilidad.ts", pruebas=_CONS)),
 "B15": (None, "Reversión vinculada de partidas MANUALES (espejo exacto, una sola vez, motivo, B1, período abierto); las de escritor propietario se revierten por su escritor; cuentas de control protegidas. Pendiente: política de reversos con períodos cerrados.",
         dict(arch="src/lib/contabilidad/trazabilidad.ts;src/lib/contabilidad/sql/cont-b15-reverso-asiento-laboratorio.sql", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A22:
        c, txt, extra = _A22[_f["id"]]
        if c is not None: _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-04: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
# ── MIL-CONSOL-05 (2026-12-18): reclasificación con evidencia (E/G). Mismo criterio histórico (clases 1–4 = existe código con evidencia citada). ──
# F11: contabilizarObligacionCxp + asiento de pago (E1 consolidado, writer único, idempotente). G05: transferencia (solicitar→autorizar→emitir con referencia) con pantalla y prueba.
# NO se reclasifican: E07 (notas en cartera: efectos sí, asiento definitivo pendiente de Contabilidad), H12 (laboratorio: sin API/pantalla ni muestra bancaria aprobada → sigue clase 5),
# límite de crédito (contrato no operativo), S03 (apertura 2027 depende de Milenium/Contabilidad), H13/I04/A14 (política pendiente).
_A23 = {
 "F11": (3, "Factura de proveedor y pago CxP generan asiento por el escritor del motor (idempotente, cuenta de control protegida) y se concilian contra el Mayor en el esquema consolidado. Pendiente: política de notas CxP, homologación con Milenium y aprobación de Contabilidad.",
         dict(arch="src/lib/contabilidad/cxp/", pruebas=_CONS)),
 "G05": (3, "Transferencia bancaria de egreso: solicitud→autorización independiente→emisión con referencia y evidencia→conciliación, con pantalla y pruebas MariaDB/navegador. Pendiente: política de comisiones y homologación.",
         dict(arch="src/lib/tesoreria/desembolsos.ts;src/components/contabilidad/tesoreria-pagos.tsx", pruebas="src/lib/tesoreria/tesoreria-t2t3.db.test.ts;"+_CONS)),
 "E07": (None, "MIL-CONSOL-05: los efectos de notas sobre cartera existen en laboratorio (CXC-12/13), pero las notas siguen SIN asiento definitivo y sin política aprobada: no se reclasifica.", dict(arch="", pruebas="")),
 "H12": (None, "MIL-CONSOL-05: formatos de cheque por banco en laboratorio (src/lib/tesoreria/formatos-cheque.ts; muestra obligatoria, aprobación independiente, uno vigente, huella, respaldo sintético; prueba MariaDB). Sin API ni pantalla y sin muestra bancaria aprobada: sigue clase 5.", dict(arch="src/lib/tesoreria/formatos-cheque.ts;src/lib/tesoreria/sql/tes-h12-formatos-cheque-laboratorio.sql", pruebas="src/lib/tesoreria/tesoreria-t2t3.db.test.ts")),
}
for _f in FILAS:
    if _f["id"] in _A23:
        c, txt, extra = _A23[_f["id"]]
        if c is not None: _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-05: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
# ── MIL-CONSOL-06 (2026-12-18): H12 y E11 → clase 3 con evidencia (API + pantalla + prueba MariaDB + recorrido de navegador, CI 50340837078 en fc4cfb2a). Mismo criterio histórico. ──
# E08 (contrato CxP de compensaciones) y E12 (contrato del motor de diferencias cambiarias) NO se reclasifican: son contratos transaccionales sin API/pantalla y su consumo por cartera es de Codex.
# H13 (cheques posfechados EMITIDOS) no cambia: lo construido es el lado RECIBIDO. Crédito, notas sin asiento y A+B1 siguen igual.
_A24 = {
 "H12": (3, "API y pantalla «Formatos de cheque»: muestra SINTÉTICA identificada, aprobación independiente, un vigente, historial, huella y uso al imprimir; prueba MariaDB y recorrido de navegador. Pendiente: muestra física y aprobación del formato por banco real.",
         dict(arch="src/lib/tesoreria/formatos-cheque.ts;src/components/contabilidad/tesoreria-formatos-cheque.tsx", pruebas="src/lib/tesoreria/tesoreria-t2t3.db.test.ts;scripts/ci/integracion/consolidado-navegador.mjs")),
 "E11": (3, "Cheques recibidos y posfechados: registro, custodia, vencimiento configurable, consignación con confirmación independiente, acreditación con evidencia, rechazo y cancelación, con API, pantalla, bitácora y contrato transaccional para CxC; pruebas consolidada y de navegador. Pendiente: aplicación a cobros (Codex), política contable y homologación.",
         dict(arch="src/lib/tesoreria/cheques-recibidos.ts;src/components/contabilidad/tesoreria-cheques-recibidos.tsx", pruebas=_CONS+";scripts/ci/integracion/consolidado-navegador.mjs")),
 "E08": (None, "MIL-CONSOL-06: contrato CxP de compensaciones (cxp/compensaciones.ts) con prueba consolidada; sin API/pantalla y sin consumo de CxC: no se reclasifica.", dict(arch="src/lib/contabilidad/cxp/compensaciones.ts", pruebas=_CONS)),
 "E12": (None, "MIL-CONSOL-06: contrato del motor para diferencias cambiarias de liquidación (diferencia-cambiaria.ts) con prueba consolidada; sin API/pantalla y sin conexión a cartera: no se reclasifica.", dict(arch="src/lib/contabilidad/diferencia-cambiaria.ts", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A24:
        c, txt, extra = _A24[_f["id"]]
        if c is not None: _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-06: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-17", "G04,H11,G07,G13,G06,G08,B08", "MIL-CONSOL-04 F: clase 6/5 → 3 por código, API, pantalla y prueba consolidada con evidencia (criterio histórico clases 1–4); sin homologación ni aprobación"),
  ("2026-12-17", "B15,B20", "MIL-CONSOL-04 D: reversión vinculada de partidas manuales y trazabilidad de origen (API, pantalla, prueba); sin cambio de clase (ya 3)"),
  ("2026-12-18", "F11,G05", "MIL-CONSOL-05 E/G: clase 6/5 → 3 por código, pantalla y prueba consolidada/MariaDB con evidencia; sin homologación ni aprobación"),
  ("2026-12-18", "H12,E11", "MIL-CONSOL-06 A/C: clase 5/7 → 3 por API, pantalla, prueba MariaDB y recorrido de navegador con evidencia (CI en verde); sin homologación ni aprobación; E08/E12 solo contratos (sin reclasificar)"),
  ("2026-12-18", "H12,E07,B15,B20", "MIL-CONSOL-05: H12 formatos de cheque en laboratorio (sigue clase 5); E07 sin cambio (notas sin asiento definitivo); B15/B20 recorrido real de navegador (ya clase 3)"),
]

# ── MIL-CONSOL-07 (2026-12-18): I04 y H13 → clase 3 con evidencia (API + pantalla + prueba MariaDB + recorrido de navegador, CI 50384791464 en a7240937). Mismo criterio histórico. ──
# E04 (límite de crédito) NO se reclasifica: tiene prueba consolidada de coexistencia, pero su pantalla y su recorrido de navegador son pendientes de Codex. B (orden de bloqueos) no es una fila: es un protocolo.
_A25 = {
 "I04": (3, "Series y vouchers con numeración SINTÉTICA de laboratorio: serie configurable (activación independiente), generación idempotente con origen validado, autorización independiente, anulación que conserva el número, reimpresión, historial, auditoría de huecos y CSV; API, pantalla, prueba consolidada con concurrencia y recorrido de navegador. Pendiente: numeración y regla oficiales (D-04, Contabilidad) y formato impreso aprobado.",
         dict(arch="src/lib/tesoreria/vouchers.ts;src/components/contabilidad/tesoreria-vouchers.tsx;src/lib/tesoreria/sql/tes-i04-vouchers-laboratorio.sql", pruebas=_CONS+";scripts/ci/integracion/consolidado-navegador.mjs")),
 "H13": (3, "Posfechados EMITIDOS sobre el escritor propietario de cheques: política configurable por entidad (sin configurar no se posfecha), autorización independiente que condiciona la entrega, guarda de cobro anticipado en la conciliación, rechazo con motivo y evidencia, cancelación que anula el cheque con su escritor, reposición vinculada; API, pantalla, prueba consolidada y recorrido de navegador. Pendiente: política bancaria/contable definitiva; la regla de disponibilidad DESDE_FECHA no está implementada.",
         dict(arch="src/lib/tesoreria/cheques-posfechados.ts;src/components/contabilidad/tesoreria-posfechados.tsx;src/lib/tesoreria/sql/tes-h13-posfechados-emitidos-laboratorio.sql", pruebas=_CONS+";scripts/ci/integracion/consolidado-navegador.mjs")),
}
for _f in FILAS:
    if _f["id"] in _A25:
        c, txt, extra = _A25[_f["id"]]
        _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-07: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-18", "I04,H13", "MIL-CONSOL-07 C/D: clase 8/7 → 3 por API, pantalla, prueba MariaDB y recorrido de navegador con evidencia (CI 50384791464); sin homologación ni aprobación; E04 sin reclasificar (pantalla y navegador pendientes de Codex)"),
]

# ── MIL-CONSOL-09 (2026-12-21): E08, E04, E13, E12 y E07 → clase 3 con evidencia (código + API/pantalla + prueba MariaDB consolidada + recorrido de navegador donde se indica). Mismo criterio histórico (clases 1–4). ──
# Sin homologación con Milenium ni aprobación de Contabilidad. E12/E07 son de LABORATORIO con fuente/regla sintética; D15 (facturación real en moneda extranjera) sigue pendiente de decisión.
_A26 = {
 "E08": (3, "Compensación CxC/CxP con escritores reales de ambos lados en una transacción (aplicar y revertir), autorización independiente PERSISTIDA ligada a la huella completa (cualquier cambio la invalida; B1/permiso al ejecutar), saldos netos en detalle de factura, KPI, cartera, antigüedad, exposición, estado de cuenta y exportaciones; pantalla y API; pruebas MariaDB consolidada y recorrido de navegador (autorizador 94).",
         dict(arch="src/lib/contabilidad/cxc/compensaciones-integradas-lab.ts;src/lib/contabilidad/cxp/compensaciones.ts;src/lib/contabilidad/cxc/compensaciones-saldo-lab.ts;sql/mil-cxc-compensacion-autorizacion-lab.sql;src/components/contabilidad/cxc-compensaciones-lab.tsx", pruebas=_CONS+";scripts/ci/integracion/consolidado-navegador.mjs")),
 "E04": (3, "Control de crédito en la emisión real: política aprobada por otra persona, exposición = cartera abierta, exceso de Q0.01 rechazado sin efectos (evidencia de la decisión), límite exacto permitido, cobro que libera crédito, concurrencia serializada, aislamiento por moneda/cliente/entidad/empresa, revocación; pruebas MariaDB consolidada y recorrido de navegador por HTTP real.",
         dict(arch="src/lib/contabilidad/cxc/credito-emision-lab.ts;src/lib/contabilidad/cxc/limite-credito-lab.ts", pruebas=_CONS+";scripts/ci/integracion/consolidado-navegador.mjs")),
 "E13": (3, "Plan de cuotas sobre factura emitida: creación idempotente, cobro parcial con saldos por cuota y de factura, exportación, reversión, perfil apagado y historial incompatible rechazan, y los escritores que alteran saldo (anticipo, nota, compensación) respetan el plan; sin intereses ni moras inventados; pruebas MariaDB consolidada y navegador.",
         dict(arch="src/lib/contabilidad/cxc/cuotas-cobro-lab.ts;src/app/api/empresas/[slug]/contabilidad/cxc/cuotas-lab/route.ts", pruebas=_CONS+";scripts/ci/integracion/consolidado-navegador.mjs")),
 "E12": (3, "Cobro real en USD (laboratorio): fuente sintética de factura USD con valor funcional histórico acreditado (tasa autorizada exacta, evento del Mayor), cobro por el escritor de CxC con principal por Tesorería y diferencia cambiaria por aplicación en una transacción, reversión conjunta e idempotente; parciales solo con valor histórico aditivo. Sin política de redondeo ni facturación USD real (D15).",
         dict(arch="src/lib/contabilidad/cxc/moneda-extranjera-lab.ts;sql/mil-cxc-factura-extranjera-lab.sql;src/lib/facturacion/cobros.ts", pruebas=_CONS)),
 "E07": (3, "Efecto contable de notas de crédito/débito sobre cartera en la misma transacción del efecto administrativo (laboratorio): reglas sintéticas configurables, sin política se rechaza sin efectos, Mayor de Clientes = cartera, concurrencia idempotente y reversión del asiento. Pendiente: contrapartidas definitivas y política de IVA de Contabilidad.",
         dict(arch="src/lib/contabilidad/cxc/efectos-notas-lab.ts", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A26:
        c, txt, extra = _A26[_f["id"]]
        _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-09: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-21", "E08,E04,E13,E12,E07", "MIL-CONSOL-09: clase 10/7/10/8/6 → 3 por código, prueba MariaDB consolidada y recorrido de navegador con evidencia; titularidad técnica de CxC transferida a Claude; sin homologación ni aprobación (E12/E07 solo laboratorio sintético)"),
]


# ── MIL-CONSOL-10 (2026-12-21): cierre de pendientes de CxC con evidencia. Mismo criterio histórico; sin homologación ni aprobación. ──
# E05/E09/E10/E14 ya contaban en clases 1–4 (su descripción estaba obsoleta); E06 pasa de 5 a 3 (anticipos con escritor real, Tesorería, aplicación parcial, devolución del saldo disponible, conciliación Mayor–Auxiliar y reversión: prueba consolidada E3 + B-anticipos).
_A27 = {
 "E05": (3, "Cobros parciales, totales y multifactura con el escritor real: saldos por factura, un ingreso de Tesorería y un asiento Dr Bancos / Cr Clientes por cobro, rechazos sin efectos (sobreaplicación, factura pagada, duplicada, monto cero, otra entidad), idempotencia por clave y huella; prueba MariaDB consolidada.",
         dict(arch="", pruebas=_CONS)),
 "E06": (3, "Anticipo de cliente: registro → ingreso real en Tesorería → asiento → aplicación parcial → saldo disponible → devolución del saldo disponible con autorización independiente (no revirtiendo el ingreso) → conciliación → Mayor–Auxiliar CONCILIADO (el reporte excluye anticipos de ingresos revertidos) → reversión autorizada y trazabilidad; pruebas consolidadas E3 y B-anticipos y CI de cobro integrado.",
         dict(arch="src/lib/contabilidad/reportes/anticipos-clientes.ts", pruebas=_CONS)),
 "E09": (3, "Estado de cuenta por cliente con saldos netos (cobros, notas, compensaciones, cuotas), API, pantalla y exportación; las pruebas consolidadas lo concilian contra el Mayor de Clientes. Formato oficial de Contabilidad pendiente.",
         dict(arch="src/lib/contabilidad/cxc/estado-cuenta-lab.ts;src/components/contabilidad/cxc-estado-cuenta-lab.tsx", pruebas=_CONS)),
 "E10": (3, "Anulación de cobro con contra-asiento, restauración exacta de cartera, Bancos y Clientes, anulación concurrente con una sola ejecución efectiva, segunda anulación rechazada, rechazo si hay conciliación bancaria activa o B1 revocado; prueba MariaDB consolidada.",
         dict(arch="", pruebas=_CONS)),
 "E14": (3, "Cobro real → ingreso de Tesorería (Dr Bancos / Cr Clientes) en la misma transacción, conciliación bancaria, reversión conjunta; E11 aplica el cheque acreditado al cobro con escritor real. Falta regla aprobada por Contabilidad y homologación.",
         dict(arch="src/lib/facturacion/cobros.ts", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A27:
        c, txt, extra = _A27[_f["id"]]
        _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-10: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
# Titularidad técnica: los requisitos de desarrollo asignados a Codex pasan a Claude (Contabilidad, Administración y TI conservan sus responsabilidades de negocio).
_n_cx = 0
for _f in FILAS:
    if _f.get("resp") == CX:
        _f["resp"] = CL; _n_cx += 1
CAMBIOS += [
  ("2026-12-21", "E05,E06,E09,E10,E14", "MIL-CONSOL-10: cierre de CxC con evidencia (E06 clase 5 → 3; E05/E09/E10/E14 con descripción actualizada); sin homologación ni aprobación"),
  ("2026-12-21", "(responsable)", "MIL-CONSOL-10: titularidad técnica de los requisitos de desarrollo asignados a Codex transferida a Claude"),
]


# MIL-CONSOL-10B: evidencia nueva. Solo F07 cambia de clase (6 -> 3: la nota de crédito de proveedor tiene escritor real y prueba MariaDB; la nota de débito sigue sin política). El resto actualiza la descripción SIN cambiar la clase.
_A28 = {
 "F07": (3, "Nota de crédito de proveedor Q200 sobre factura Q1,000 → saldo Q800, rechazos (exceso, duplicada, B1), reversión, concurrencia e idempotencia; Mayor de Proveedores = auxiliar. Nota de DÉBITO y compensaciones: sin política contable (¿aumenta la factura o crea obligación nueva? IVA, retención); rechazo seguro, sin escritor.", dict(arch="", pruebas=_CONS)),
 "D05": (None, "Factura de contado: el cobro registrado es el ÚNICO escritor del ingreso y del asiento; la confirmación bancaria es evidencia y no duplica ingreso ni asiento; probado con MariaDB consolidada.", dict(arch="", pruebas=_CONS)),
 "D16": (None, "Factura a crédito con vencimiento acreditado en la emisión; probado contra el Mayor de Clientes.", dict(arch="", pruebas=_CONS)),
 "D17": (None, "Contado y crédito: idempotencia, concurrencia, revocación B1, rollback y aislamiento por empresa probados.", dict(arch="", pruebas=_CONS)),
 "G09": (None, "Confirmación bancaria enlazada al cobro; bloquea la anulación del cobro mientras esté activa.", dict(arch="", pruebas=_CONS)),
 "C05": (None, "Compra al contado y a crédito con autorizaciones de Tesorería, sin atajo; probado.", dict(arch="", pruebas=_CONS)),
 "C12": (None, "Compras: rechazos, reversión, concurrencia e idempotencia probados.", dict(arch="", pruebas=_CONS)),
 "F10": (None, "Mayor de Proveedores conciliado con el auxiliar tras compra, NC y reversión.", dict(arch="", pruebas=_CONS)),
 "F11": (None, "Nota de crédito de proveedor reversible con contra-asiento; probado.", dict(arch="", pruebas=_CONS)),
 "A09": (None, "Cuentas por rol (control): asignación con autorizador independiente (B1 aprobación), motivo, vigencia, historial insert-only, idempotente; validación de roles por operación; prueba consolidada. Sin pantalla.", dict(arch="src/lib/contabilidad/cuentas-rol-control-lab.ts", pruebas=_CONS)),
 "B14": (None, "Ajustes contables: tipo cerrado SINTÉTICO, motivo, respaldo con hash, autorizador independiente, período abierto, contra-asiento, nunca sobre cuentas de control; API y navegador; sin pantalla. Lista de tipos pendiente de Contabilidad.", dict(arch="src/lib/contabilidad/ajustes-contables-lab.ts", pruebas=_CONS)),
 "G01": (None, "Administración de cuentas bancarias desde API/navegador; la desactivación se rechaza con desembolsos o tránsitos abiertos; permisos y aislamiento probados.", dict(arch="src/lib/tesoreria/cuentas.ts", pruebas=_CONS)),
 "H08": (None, "Anulación de cheque probada de extremo a extremo (impreso, entregado, conciliado, reversión).", dict(arch="", pruebas=_CONS)),
 "I03": (None, "Adjuntos de Tesorería: hash SHA-256, tipo por firma (PDF/PNG/JPEG), máx. 2 MiB, descarga con verificación de integridad, historial insert-only, aislamiento; API sin pantalla.", dict(arch="src/lib/tesoreria/adjuntos-lab.ts", pruebas=_CONS)),
 "A15": (None, "Autorizaciones ligadas al contenido (huella): acreditado por E08, segregación de Tesorería, A09 y B14; sin código nuevo.", dict(arch="", pruebas=_CONS)),
 "D12": (None, "MIL-CONSOL-10B: resumen de numeración (serie, rango, huecos observados) solo lectura sobre el certificador SIMULADO; unicidad por constraints existentes. Sin política de correlativo; sin certificador real.", dict(arch="src/lib/fel/numeracion.ts", pruebas=_CONS)),
 "B11": (None, "Cierre mensual integrado: Diario = Balance, reapertura conserva estados previos, sin cierres parciales, aislamiento (prueba F).", dict(arch="", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A28:
        c, txt, extra = _A28[_f["id"]]
        if c is not None:
            _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-10B: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-21", "F07", "MIL-CONSOL-10B: clase 6 → 3 (NC de proveedor con escritor real y prueba); la nota de débito sigue sin política"),
  ("2026-12-21", "A09,B14,G01,H08,I03,D05,D16,D17,G09,C05,C12,F10,F11,A15,D12,B11", "MIL-CONSOL-10B: evidencia añadida sin cambio de clase"),
]


# ── MIL-CONSOL-11: pantallas A09/B14/I03, D05 en navegador, D11/D12, G14 y G11 (evidencia verificable; criterios sin cambios) ──
_A29 = {
 "G14": (3, "Proyección informativa de flujo de efectivo (API, Excel, pantalla, pruebas MariaDB y navegador): saldo bancario acreditado, cobros esperados por vencimiento acreditado, obligaciones CxP, pagos programados autorizados sin duplicar, cheques/tránsitos, atrasados y posteriores aparte, documentos sin vencimiento aparte, una proyección por moneda; no genera asientos, cobros ni desembolsos. Pendiente: política de proyección con Tesorería, integración real.", dict(arch="src/lib/contabilidad/reportes/flujo-efectivo-lab.ts;src/components/contabilidad/flujo-efectivo-pantalla.tsx", pruebas=_CONS)),
 "G11": (3, "Importación operativa CSV/Excel con mapeo EXPLÍCITO de columnas, vista previa, filas rechazadas, duplicados (en archivo y contra extractos), hash del archivo (idempotente), todo o nada, aislamiento; solo archivos sintéticos; no genera movimientos ni asientos. Pendiente: homologar formatos reales con muestras anonimizadas por banco.", dict(arch="src/lib/tesoreria/importar-extracto-mapeado.ts;src/components/contabilidad/importacion-extractos-pantalla.tsx", pruebas=_CONS)),
 "A09": (None, "MIL-CONSOL-11: pantalla (estado de roles, cuentas imputables válidas, autorización independiente ligada al contenido, historial); revocación NO implementada (solo sustitución).", dict(arch="src/components/contabilidad/roles-cuentas-pantalla.tsx", pruebas=_CONS)),
 "B14": (None, "MIL-CONSOL-11: pantalla de ajustes (líneas, cuadre, motivo/respaldo, autorización independiente, reverso); tipos siguen SINTÉTICOS.", dict(arch="src/components/contabilidad/ajustes-pantalla.tsx", pruebas=_CONS)),
 "I03": (None, "MIL-CONSOL-11: pantalla de adjuntos (carga, descarga con verificación, historial).", dict(arch="src/components/contabilidad/adjuntos-pantalla.tsx", pruebas=_CONS)),
 "A15": (None, "MIL-CONSOL-11: autorización ligada al contenido emitida por la segunda persona desde su sesión, de un solo uso, consumida dentro de la transacción (A09/B14).", dict(arch="src/lib/contabilidad/autorizaciones-contenido-lab.ts", pruebas=_CONS)),
 "D05": (None, "MIL-CONSOL-11: sección Playwright de contado y crédito ESCRITA (acreditación en CI pendiente, ver MIL-CONSOL-12) (condición → emisión → vencimiento → flujo → cobro parcial/saldo → extracto importado → conciliación → Mayor).", dict(arch="", pruebas=_CONS)),
 "D11": (None, "MIL-CONSOL-11: ejecución manual y programable (planificador externo) con exclusión de ejecuciones concurrentes, lotes, historial, inciertos y recuperación de XML; solo proveedor SIMULADO.", dict(arch="src/lib/fel/reconciliacion-laboratorio.ts;src/components/contabilidad/reconciliacion-fiscal-pantalla.tsx", pruebas=_CONS)),
 "D12": (None, "MIL-CONSOL-11: pantalla de numeraciones fiscales simuladas (solo lectura); sin política de correlativo.", dict(arch="src/lib/fel/numeracion.ts", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A29:
        c, txt, extra = _A29[_f["id"]]
        if c is not None:
            _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-11: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-21", "G14", "MIL-CONSOL-11: clase 6 → 3 (proyección informativa con API, pantalla, Excel y pruebas)"),
  ("2026-12-21", "G11", "MIL-CONSOL-11: clase 10 → 3 (importación con mapeo explícito sobre archivos sintéticos; formatos reales siguen sin homologar)"),
  ("2026-12-21", "A09,B14,I03,A15,D05,D11,D12", "MIL-CONSOL-11: evidencia añadida sin cambio de clase"),
]


# ---- MIL-CONSOL-12 ----
_A30 = {
 "C06": (3, "Devoluciones de compra (laboratorio): detalle de compra exacto, devolución con prorrateo en centavos (última unidad = remanente exacto), acreditación mediante la nota de crédito CxP existente (una sola vez, clave determinista), reverso con autorización de segunda persona ligada al contenido (C06_REVERSO), trazabilidad obligación-recepciones-nota y conciliación. Pruebas MariaDB; pantalla; sección Playwright escrita (grupo cxp) SIN acreditar hasta CI verde. Pendiente: política contable de devolución (D-xx), costeo/inventario, integración real.", dict(arch="src/lib/contabilidad/cxp/devolucion-compra.ts;src/components/contabilidad/devoluciones-compra-pantalla.tsx;sql/mil-cxp-devolucion-compra-lab.sql", pruebas=_CONS)),
 "N05": (3, "Estados entre entidades (laboratorio): comparativo individual por entidad/empresa expresamente autorizada (B1 consulta por CADA entidad; sin revelar cuál falla), agregación INFORMATIVA solo de conceptos presentes en todas las entidades y en moneda única del libro, Excel con trazabilidad; la CONSOLIDACIÓN con eliminaciones queda BLOQUEADA (409). Pruebas MariaDB; pantalla; Playwright escrito (grupo consol11) sin acreditar hasta CI verde. Pendiente: política de eliminaciones intercompañía, conversión de moneda, aprobación de Contabilidad.", dict(arch="src/lib/contabilidad/estados/entre-entidades-lab.ts;src/components/contabilidad/estados-entre-entidades-pantalla.tsx", pruebas=_CONS)),
 "D20": (3, "Revisado contra su criterio original de F7 (\"borrador con IVA configurado\"): borrador desde reporte aprobado (huella verificada, idempotente, vínculo por línea, IVA por plantilla con bloqueo si falta), ruta HTTP, permiso facturar_reportes, panel y recorrido de navegador F6→F7→Facturación con evidencia en CI (job facturacion-f7-navegador). Política de importe y tratamiento de IVA siguen sin aprobación de negocio.", dict(arch="", pruebas="src/lib/facturacion/desde-reporte.db.test.ts;src/lib/reportes-semanales/http-factura.test.ts")),
 "A09": (None, "MIL-CONSOL-12: REVOCACIÓN implementada (autorización ligada al contenido A09_REVOCACION, aprobación B1, historial insert-only, bloqueo de escritores sin efectos parciales, restauración); sección Playwright escrita (grupo consol11), acreditación en CI pendiente.", dict(arch="src/lib/contabilidad/cuentas-rol-control-lab.ts", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A30:
        c, txt, extra = _A30[_f["id"]]
        if c is not None:
            _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-12: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-22", "C06", "MIL-CONSOL-12: clase 6 → 3 (laboratorio con pruebas MariaDB; Playwright sin acreditar)"),
  ("2026-12-22", "N05", "MIL-CONSOL-12: clase 6 → 3 (individual + agregación informativa; consolidación con eliminaciones BLOQUEADA)"),
  ("2026-12-22", "D20", "MIL-CONSOL-12: clase 5 → 3 por evidencia ya existente (recorrido F7 en CI) contra su criterio original; sin aprobación de negocio"),
  ("2026-12-22", "A09", "MIL-CONSOL-12: revocación añadida sin cambio de clase"),
  ("2026-12-22", "D05", "MIL-CONSOL-12: corrección de redacción de MIL-CONSOL-11 (la sección Playwright no estaba acreditada en CI)"),
]

# MIL-CONSOL-12: acreditación Playwright en CI (SHA bcc5d10e, 5 grupos verdes; ver MIL-CONSOL-12-ENTREGA.md)
_ACRED = {"A09": "revocación incluida (grupo consol11)", "B14": "consol11", "I03": "consol11", "D05": "consol11", "D11": "consol11", "D12": "consol11", "G14": "consol11 (descarga Excel real del navegador)", "G11": "consol11", "C06": "cxp", "N05": "consol11"}
for _f in FILAS:
    if _f["id"] in _ACRED:
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-12: recorrido Playwright ACREDITADO en CI (SHA bcc5d10e, grupo " + _ACRED[_f["id"]] + "); sigue sin aprobación de negocio ni homologación real.").strip(" |")
CAMBIOS += [("2026-12-22", ",".join(_ACRED), "MIL-CONSOL-12: Playwright acreditado en CI por grupo (bcc5d10e); sin cambio de clase")]

# ---- MIL-CONSOL-13: cierre de controles financieros y ampliación funcional (laboratorio; ver MIL-CONSOL-13-ENTREGA.md) ----
_C13_PAN = "src/components/contabilidad/operaciones-pantalla.tsx"
_A31 = {
 "F06": (3, "Solicitudes y autorización de pago (laboratorio): solicitud → revisión (otra persona) → autorización de una tercera persona LIGADA al hash del contenido (F06_PAGO_AUTORIZAR, un solo uso) → programación → ejecución por Tesorería con clave determinista (sin doble ejecución) → conciliación → Mayor; sin movimientos bancarios ni asientos antes de la ejecución; revocación/cancelación con motivo; permiso retirado tras abrir la pantalla y antes de ejecutar se rechaza. Pruebas MariaDB; API; pantalla; sección Playwright. La política de montos/niveles NO está aprobada (política sintética conservadora).", dict(arch="src/lib/contabilidad/cxp/programacion-pagos.ts;src/lib/contabilidad/autorizaciones-contenido-lab.ts;src/components/contabilidad/cxp-programacion-panel.tsx;sql/mil-cxp-programacion-pagos-lab.sql", pruebas=_CONS)),
 "A10": (None, "MIL-CONSOL-13: reglas fiscales VERSIONADAS por entidad (tasa/redondeo/cuenta, vigencias sin solape, autorización independiente ligada al contenido A10_REGLA_AUTORIZAR, anulación/revocación con motivo, historial insert-only, prevalidación, exigencia por tipo); compras y ventas BLOQUEAN si falta la regla obligatoria y conservan la versión aplicada. Solo tasas SINTÉTICAS: no se habilitan impuestos ni retenciones reales. Sin cambio de clase: faltan notas de crédito/débito y la ratificación contable.", dict(arch="src/lib/contabilidad/reglas-fiscales-lab.ts;src/components/contabilidad/reglas-fiscales-panel.tsx;sql/mil-reglas-fiscales-lab.sql", pruebas=_CONS)),
 "D13": (None, "MIL-CONSOL-13: IVA de compras y de ventas con la versión de regla vigente a la fecha del documento (trazabilidad en cont_regla_fiscal_aplicacion_lab); solo redondeo HALF_UP en ventas. Sin cambio de clase: reglas no aprobadas y notas NC/ND sin enganchar.", dict(arch="src/lib/contabilidad/reglas-fiscales-lab.ts", pruebas=_CONS)),
 "A14": (None, "MIL-CONSOL-13: evidencia de segregación de funciones en F06 (preparador ≠ revisor ≠ autorizador ≠ ejecutor), A10, C02 y B14/A09, con pruebas de revocación entre la apertura de la pantalla y la operación (P0-B). Sigue siendo política sintética conservadora: NO ratificada por la administración.", dict(arch="src/lib/contabilidad/autorizaciones-contenido-lab.ts", pruebas=_CONS)),
 "A15": (None, "MIL-CONSOL-13: operaciones por contenido ampliadas (F06_PAGO_AUTORIZAR, A10_REGLA_AUTORIZAR, C02_OC_AUTORIZAR); el cliente no puede indicar al autorizador (400); la autorización se consume una vez y un cambio posterior del contenido la invalida.", dict(arch="src/lib/contabilidad/autorizaciones-contenido-lab.ts", pruebas=_CONS)),
 "R03": (None, "MIL-CONSOL-13: permiso por empresa/entidad probado con revocación de B1 y de membresía entre la autorización y la ejecución (B14, A10, F06) y con operaciones directas por API. La política de permisos por entidad sigue sin ratificarse (clase 8).", dict(arch="", pruebas=_CONS)),
 "O05": (3, "Constancias INTERNAS de retención de ISR a proveedores (laboratorio): solo desde retenciones ya registradas por escritores acreditados (cxp_facturas con ISR y REGISTRADA), sin recalcular ni crear segunda retención ni asiento; leyenda visible «documento sintético sin validez fiscal»; número CRL-<entidad>-<seq>; control de duplicado; anulación con B1 de aprobación y motivo; conciliación con la retención de origen; descarga. Pruebas MariaDB; API; pantalla; sección Playwright. NO es constancia SAT ni formato oficial.", dict(arch="src/lib/contabilidad/constancias-retencion-lab.ts;src/components/contabilidad/constancias-retencion-panel.tsx;sql/mil-constancias-retencion-lab.sql", pruebas=_CONS)),
 "D24": (3, "Envío controlado de documentos (laboratorio): bandeja de salida con proveedor de correo SIMULADO (no se envía correo real), destinatario explícito, vista previa con adjunto y huella, idempotencia por clave+huella, intentos registrados, reintento manual acotado a 3, nunca reenvía lo ENVIADO, cancelación con motivo; no crea facturas, cobros ni asientos. Pruebas MariaDB; API; pantalla; sección Playwright. SMTP real pendiente (externo).", dict(arch="src/lib/contabilidad/envio-documentos-lab.ts;src/components/contabilidad/envio-documentos-panel.tsx;sql/mil-envio-documentos-lab.sql", pruebas=_CONS)),
 "D04": (3, "Facturación recurrente (laboratorio) como CICLO PERIÓDICO por cliente: definición (periodicidad, vigencia, IVA explícito), vista previa del período, generación MANUAL de un BORRADOR con el escritor existente de facturas (viajes cerrados pendientes del período), un solo borrador por período (UNIQUE + reserva), pausa/reanudación/cancelación con motivo e historial; nunca emite, certifica, contabiliza ni cobra; no hay planificador automático (el escritor de facturas está atado a viajes, por lo que no existen borradores de solo concepto). Pruebas MariaDB; API; pantalla; sección Playwright. La política de uso real en Milenium sigue sin medirse.", dict(arch="src/lib/contabilidad/facturacion-recurrente-lab.ts;src/components/contabilidad/facturacion-recurrente-panel.tsx;sql/mil-facturacion-recurrente-lab.sql", pruebas=_CONS)),
 "C02": (3, "Órdenes de compra (laboratorio): requerimiento autorizado opcional → OC → autorización de otra persona ligada al contenido (C02_OC_AUTORIZAR; modificar la OC la invalida) → recepción parcial/total inmutable e idempotente (nunca por encima de lo pedido) → vínculo con la factura CxP ya registrada hasta el valor recibido; la OC NO crea gasto, obligación, asiento ni compromiso contable. Pruebas MariaDB; API; pantalla; sección Playwright. Falta confirmar con Milenium si emite OC y su volumen.", dict(arch="src/lib/contabilidad/ordenes-compra-lab.ts;src/components/contabilidad/ordenes-compra-panel.tsx;sql/mil-ordenes-compra-lab.sql", pruebas=_CONS)),
 "D11": (3, "MIL-CONSOL-13 (corrección de clasificación documentada): su criterio original («reconsulta idempotente sin doble certificación») ya se cumple en laboratorio con código, pantalla, pruebas MariaDB y Playwright acreditado (bcc5d10e); igual que D08, la fila es «implementada pero no integrada» porque el certificador es SIMULADO. No equivale a homologación con INFILE.", dict(arch="src/lib/fel/reconciliacion-laboratorio.ts", pruebas=_CONS)),
 "D12": (3, "MIL-CONSOL-13 (corrección de clasificación documentada): su criterio original («serie por emisor») ya se cumple en laboratorio (resumen por emisor/ambiente/serie, unicidad por constraints, pantalla, MariaDB y Playwright acreditado en bcc5d10e). Sin política de correlativo ni certificador real; no equivale a homologación con INFILE.", dict(arch="src/lib/fel/numeracion.ts", pruebas=_CONS)),
 "R08": (None, "MIL-CONSOL-13: escenario de carga configurable ampliado (cartera, antigüedad, estados de cuenta, CxP, Mayor de clientes/proveedores/bancos, balance, resultados, flujo de efectivo, extracto y conciliación bancaria). Con 2.000 facturas, 1.200 cobros, 1.000 facturas CxP y 500 líneas de extracto todas las consultas respondieron en ≤ 314 ms; no hubo consultas lentas que corregir. NO representa el volumen real de Milenium: la clase no cambia.", dict(arch="", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A31:
        c, txt, extra = _A31[_f["id"]]
        if c is not None:
            _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-13: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
# Acreditación Playwright en CI de MIL-CONSOL-13 (SHA 3f4c3ff1, los 5 grupos de navegador y el resto del workflow en verde)
_ACRED13 = {"F06": "cxp", "A10": "consol11", "D13": "consol11 (compras y ventas con regla)", "O05": "consol11", "D24": "consol11", "D04": "consol11", "C02": "consol11", "A15": "cxp + consol11 (autorización por contenido de F06, A10 y C02)", "A14": "cxp + consol11 (segregación)", "R03": "cxp + consol11 (permiso retirado tras abrir la pantalla)"}
for _f in FILAS:
    if _f["id"] in _ACRED13:
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-13: recorrido Playwright ACREDITADO en CI (SHA 3f4c3ff1, grupo " + _ACRED13[_f["id"]] + "); sigue sin aprobación de negocio ni homologación.").strip(" |")
# Dependencias genéricas de Codex → hechos concretos (sin tocar el código ni la rama de Codex)
_PRECISION = {
 "B19": ("Falta integrar escritores CxC/CxP (Codex) y política", "CORREGIDO en MIL-CONSOL-14: el cobro de CxC en USD SÍ está permitido en laboratorio (E12, MIL-CONSOL-08/09: perfil de laboratorio + valor histórico acreditado + tasa autorizada; ganancia/pérdida cambiaria, reversión conjunta; prueba MariaDB vigente). Siguen sin soporte USD (MONEDA_NO_SOPORTADA): anticipos de cliente, cheques recibidos, devoluciones, notas de CxC/CxP y obligaciones/pagos de proveedores; los bloquea la política cambiaria (decisión de negocio), no una dependencia técnica de Codex"),
 "B20": ("Falta enlazar los escritores de Codex", "Enlace de escritores resuelto en MIL-CONSOL-04 (trazabilidad asiento→origen)"),
 "B12": ("el cierre del período lo opera Codex (operarPeriodo)", "el cierre del período lo opera operarPeriodo (escritor existente, ya cubierto por el recorrido E6)"),
 "E11": ("Pendiente: aplicación a cobros (Codex), política contable y homologación.", "La aplicación a cobros YA usa el escritor real (cobros.ts con chequeRecibidoId, vínculo cxc_cheque_cobro_lab) y está probada en MariaDB; falta el recorrido de navegador cheque acreditado → cobro → Mayor, la política contable y la homologación."),
}
for _f in FILAS:
    if _f["id"] in _PRECISION:
        a, b = _PRECISION[_f["id"]]
        if a in _f.get("pend", ""):
            _f["pend"] = _f["pend"].replace(a, b)
CAMBIOS += [
  ("2026-12-22", "F06", "MIL-CONSOL-13: clase 8 → 3 (flujo completo de solicitud→autorización por contenido→ejecución en laboratorio; política de montos sin aprobar)"),
  ("2026-12-22", "O05,D24", "MIL-CONSOL-13: clase 6 → 3 (laboratorio con pruebas MariaDB; sin documento fiscal real ni SMTP real)"),
  ("2026-12-22", "D04", "MIL-CONSOL-13: clase 7 → 3 (borradores periódicos manuales; sin planificador ni emisión automática)"),
  ("2026-12-22", "C02", "MIL-CONSOL-13: clase 10 → 3 (OC en laboratorio; falta confirmar uso real en Milenium)"),
  ("2026-12-22", "D11,D12", "MIL-CONSOL-13: clase 5 → 3, corrección documentada contra su criterio original (código + pruebas + Playwright acreditado); certificador simulado, sin homologación INFILE"),
  ("2026-12-22", "A10,D13,A14,A15,R03,R08", "MIL-CONSOL-13: evidencia añadida sin cambio de clase"),
  ("2026-12-22", ",".join(_ACRED13), "MIL-CONSOL-13: Playwright acreditado en CI (3f4c3ff1); sin cambio de clase adicional"),
  ("2026-12-22", "B19,B20,B12,E11", "MIL-CONSOL-13: se retira la dependencia genérica de Codex y se nombra el escritor/recorrido concreto"),
]


# ---- MIL-CONSOL-14: aceleración y cierre funcional prioritario (laboratorio; ver MIL-CONSOL-14-ENTREGA.md) ----
_A32 = {
 "J01": (3, "Caja chica (laboratorio): fondos por entidad con custodio y monto autorizado, gastos con comprobante obligatorio, reposición sin exceder lo autorizado, saldo nunca negativo, movimientos inmutables con reverso único, cierre con último arqueo sin diferencia. Subauxiliar de control SIN asientos (la política contable del fondo es de Contabilidad). Falta confirmar el uso real de Milenium (la cuenta de caja no se usa desde 2023-06).", dict(arch="sql/mil-caja-chica-lab.sql;src/lib/contabilidad/caja-chica-lab.ts;src/components/contabilidad/caja-chica-panel.tsx", pruebas=_CONS)),
 "J05": (3, "Arqueos (laboratorio): contado vs saldo del sistema; la diferencia (faltante o sobrante) SE REGISTRA con observación obligatoria y NO se ajusta automáticamente; evidencia inmutable. Falta la política de tratamiento contable de diferencias.", dict(arch="src/lib/contabilidad/caja-chica-lab.ts", pruebas=_CONS)),
 "J04": (3, "Anticipos a colaboradores (laboratorio) sobre el fondo de caja chica: entrega descuenta del fondo; la liquidación se hace UNA vez y exige comprobado + devuelto = entregado (si no cuadra se rechaza, sin ajuste); concurrencia probada. No cubre reembolsos a terceros ni anticipos de viáticos de TMS (módulo existente aparte).", dict(arch="src/lib/contabilidad/caja-chica-lab.ts", pruebas=_CONS)),
 "B05": (3, "Partidas recurrentes (laboratorio): plantilla balanceada que genera BORRADORES por período (sin duplicados); nunca asienta sola; otra persona con B1 de aprobación los aprueba y el asiento nace con el escritor existente en la misma transacción; contenido copiado, cuentas de control de terceros bloqueadas. Falta confirmar con Contabilidad si se usan.", dict(arch="sql/mil-partidas-recurrentes-lab.sql;src/lib/contabilidad/partidas-recurrentes-lab.ts;src/components/contabilidad/partidas-recurrentes-panel.tsx", pruebas=_CONS)),
 "A14": (None, "MIL-CONSOL-14: diagnóstico de segregación por entidad (solo lectura): asignaciones B1 vigentes + catálogo de operaciones con segunda persona; hallazgos SIN_APROBADORES, SIN_SEGUNDA_PERSONA y GESTION_Y_APROBACION_EN_LA_MISMA_PERSONA. NO configura ni ratifica la política: sigue siendo decisión de la administración.", dict(arch="src/lib/contabilidad/segregacion-diagnostico-lab.ts;src/components/contabilidad/segregacion-panel.tsx", pruebas=_CONS)),
 "R03": (None, "MIL-CONSOL-14: el diagnóstico de segregación se aísla por empresa/entidad y exige consulta B1; sin cambio de política.", dict(arch="src/lib/contabilidad/segregacion-diagnostico-lab.ts", pruebas=_CONS)),
 "D13": (None, "MIL-CONSOL-14 P0-B: las notas de crédito/débito heredan la regla/versión del documento ORIGINAL; IVA proporcional con tope y reversión autorizada por otra persona (NOTA_FISCAL_REVERSO), en la misma transacción que el efecto (CxC y CxP). Notas de débito de proveedor: se mantiene el rechazo (no existe escritor).", dict(arch="sql/mil-notas-reglas-fiscales-lab.sql;src/lib/contabilidad/notas-reglas-fiscales-lab.ts", pruebas=_CONS)),
 "D04": (None, "MIL-CONSOL-14 P0-D: ejecución periódica CONTROLADA (manual, una a la vez por entidad, máximo 12 períodos, idempotente, recuperable tras interrupciones; nunca emite, certifica ni contabiliza). Sin planificador automático.", dict(arch="src/lib/contabilidad/facturacion-recurrente-lab.ts", pruebas=_CONS)),
 "C02": (None, "MIL-CONSOL-14 P0-D: edición de líneas desde la pantalla sobre el API existente; cambiar el contenido invalida autorizaciones anteriores.", dict(arch="src/components/contabilidad/ordenes-compra-panel.tsx", pruebas=_CONS)),
 "E11": (None, "MIL-CONSOL-14 P0-C: recorrido de navegador cheque acreditado → cobro → aplicación a factura → conciliación; el cheque sin acreditar se rechaza; anular con conciliación viva se rechaza. Híbrido: la custodia/consignación se prepara en la base de prueba.", dict(arch="", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A32:
        c, txt, extra = _A32[_f["id"]]
        if c is not None:
            _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-14: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-22", "J01,J05,J04,B05", "MIL-CONSOL-14: clase 10 → 3 (implementación de laboratorio con API, pantalla, MariaDB y Playwright; falta confirmar el uso real y la política contable; sin asientos automáticos)"),
  ("2026-12-22", "D13,D04,C02,E11,A14,R03", "MIL-CONSOL-14: evidencia añadida sin cambio de clase"),
  ("2026-12-22", "B19", "MIL-CONSOL-14: corrección documental (los cobros USD de laboratorio sí están permitidos; lo no soportado se enumera)"),
]


# ---- MIL-CONSOL-15: cierre de brechas técnicas (laboratorio; ver MIL-CONSOL-15-ENTREGA.md) ----
_A33 = {
 "A14": (None, "MIL-CONSOL-15 P0-C: políticas SINTÉTICAS versionadas de autorización por entidad, operación (B14/F06/C02) y rango de importes: exigen 2 o 3 autorizaciones distintas (solo añaden requisitos), se activan con autorización A15 de otra persona (A14_POLITICA_AUTORIZAR), se validan al ejecutar, historial inmutable, revocación y diagnóstico de autorizadores insuficientes. Propuesta de laboratorio pendiente de ratificación empresarial.", dict(arch="src/lib/contabilidad/politicas-autorizacion-lab.ts;src/components/contabilidad/politicas-autorizacion-panel.tsx;sql/mil-politicas-autorizacion-lab.sql", pruebas=_CONS)),
 "A15": (None, "MIL-CONSOL-15 P0-C: el mecanismo de autorización ligada al contenido se reutiliza para activar políticas y para exigir autorizaciones adicionales por importe.", dict(arch="src/lib/contabilidad/autorizaciones-contenido-lab.ts", pruebas=_CONS)),
 "R03": (None, "MIL-CONSOL-15 P0-C: la política configurable nunca reduce el mínimo ni concede permisos; diagnóstico por política de autorizadores disponibles.", dict(arch="src/lib/contabilidad/politicas-autorizacion-lab.ts", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A33:
        c, txt, extra = _A33[_f["id"]]
        if c is not None:
            _f["clase"] = c
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-15: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-22", "A14,A15,R03", "MIL-CONSOL-15 P0-C: evidencia añadida (políticas de autorización versionadas, laboratorio) sin cambio de clase"),
]

# MIL-CONSOL-15B: evidencia añadida SIN cambio de clase (no se reclasifica para subir cobertura).
_A34 = {
 "A09": ("Inventario de roles de cuentas por operación/escritor (configurados, faltantes, evidencia de autorización) en API y pantalla de roles.", dict(arch="src/lib/contabilidad/cuentas-rol-control-lab.ts", pruebas=_CONS)),
 "D04": ("Planificación controlada (solo lectura): próxima ejecución, periodicidad, pendientes cerrados, recuperación y ejecución en curso; planificador automático DESHABILITADO; solo borradores.", dict(arch="src/lib/contabilidad/facturacion-recurrente-lab.ts;src/components/contabilidad/facturacion-recurrente-panel.tsx", pruebas=_CONS)),
 "J01": ("Vínculo REFERENCIAL del fondo con solicitudes de fondos TMS y desembolsos de Tesorería; consulta de autorizado/entregado/utilizado/liquidado; sin asientos (contabilización sigue bloqueada por decisión de negocio).", dict(arch="src/lib/contabilidad/caja-chica-vinculos-lab.ts;sql/mil-caja-vinculos-lab.sql", pruebas=_CONS)),
 "J04": ("Anticipos: correspondencia informativa con orígenes financieros; sin anticipos ni desembolsos paralelos.", dict(arch="src/lib/contabilidad/caja-chica-vinculos-lab.ts", pruebas=_CONS)),
 "J05": ("Diferencias de arqueo registradas y consultadas, sin ajuste automático.", dict(arch="src/lib/contabilidad/caja-chica-vinculos-lab.ts", pruebas=_CONS)),
 "K01": ("Origen referencial de la adquisición (factura CxP / desembolso Tesorería) y reporte por categoría y ubicación con CSV; no duplica el costo.", dict(arch="src/lib/contabilidad/activos-presupuestos/activos-origen-lab.ts;sql/mil-activos-origen-lab.sql", pruebas=_CONS)),
 "K02": ("Reporte de depreciación y valor en libros por categoría/ubicación con exportación; respaldo de origen informativo.", dict(arch="src/lib/contabilidad/activos-presupuestos/activos-origen-lab.ts", pruebas=_CONS)),
 "M01": ("Trazabilidad de la ejecución: partidas registradas que componen el real por cuenta y mes (suma exacta, aislamiento por entidad).", dict(arch="src/lib/contabilidad/activos-presupuestos/presupuestos.ts", pruebas="src/lib/contabilidad/activos-presupuestos/activos-presupuestos.db.test.ts")),
 "A14": ("Falla segura de la política (errno 1146 solo en perfil restringido explícito), límites exactos, 3 autorizaciones independientes, activación concurrente y reversión sin consumo parcial.", dict(arch="src/lib/contabilidad/politicas-autorizacion-lab.ts", pruebas=_CONS)),
 "D05": ("Anulación de factura sin cobros, rechazo con cobros/conciliaciones vigentes, desconciliación autorizada, reversión y refacturación (MariaDB).", dict(arch="src/lib/facturacion/facturas.ts", pruebas=_CONS)),
}
for _f in FILAS:
    if _f["id"] in _A34:
        txt, extra = _A34[_f["id"]]
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-15B: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-22", "A09,A14,D04,D05,J01,J04,J05,K01,K02,M01", "MIL-CONSOL-15B: evidencia añadida (laboratorio) sin cambio de clase; no se reclasifica para subir cobertura"),
]

_A16 = {
 "R02": ("B1 transaccional en toda escritura de Tesorería (conTxTes) y en los escritores CxP legados (registrarFactura/anularFactura/registrarPago/reversarPago); rechazo sin efectos para usuarios sin B1, con solo consulta, de otra entidad, revocados u otra empresa.", dict(arch="src/lib/contabilidad/autorizacion-fiscal-b1.ts;src/lib/tesoreria/nucleo.ts;src/lib/contabilidad/cxp/fiscal-escritura.ts", pruebas=_CONS)),
 "R07": ("Idempotencia verificada sobre los mismos escritores (reintento sin duplicar efectos) y guarda estática: todo escritor de facturas/cobros/viajes exige protocolo B1.", dict(arch="src/lib/contabilidad/autorizacion-fiscal-b1.ts", pruebas=_CONS + ";src/lib/contabilidad/auditoria-escritores-fiscales.test.ts")),
 "D18": ("Auditoría de escritores de facturas/cobros/viajes (3 archivos, todos con B1/transacción fiscal) y guarda estática que impide escritores nuevos sin protocolo.", dict(arch="src/lib/tms/atribucion-fiscal-viaje.ts", pruebas="src/lib/contabilidad/auditoria-escritores-fiscales.test.ts")),
 "D16": ("Rutas indirectas de cartera cubiertas por la misma guarda estática de escritores.", dict(arch="src/lib/facturacion/cobros.ts", pruebas="src/lib/contabilidad/auditoria-escritores-fiscales.test.ts")),
 "K01": ("Playwright (CI, aacc017d): registro desde pantalla, vínculo al documento de adquisición (idempotente, sin asientos/facturas/desembolsos), reporte por categoría y ubicación, CSV, rechazo 403 sin B1 y aislamiento entre entidad/empresa.", dict(arch="src/components/contabilidad/activos-presupuestos-pantalla.tsx", pruebas="scripts/ci/integracion/consolidado-navegador.mjs")),
 "K02": ("Playwright (CI, aacc017d): conciliación registro↔Mayor desde pantalla y API.", dict(arch="src/components/contabilidad/activos-presupuestos-pantalla.tsx", pruebas="scripts/ci/integracion/consolidado-navegador.mjs")),
 "M01": ("Playwright (CI, aacc017d): presupuesto vigente vs ejecución del Mayor, trazabilidad de partidas con suma exacta, filtros por período/cuenta/centro, CSV, comparativo por entidad, rechazos y aislamiento.", dict(arch="src/components/contabilidad/activos-presupuestos-pantalla.tsx", pruebas="scripts/ci/integracion/consolidado-navegador.mjs")),
}
for _f in FILAS:
    if _f["id"] in _A16:
        txt, extra = _A16[_f["id"]]
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-16: " + txt).strip(" |")
        for kk in ("arch", "pruebas"):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + extra[kk]).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-22", "R02,R07,D16,D18,K01,K02,M01", "MIL-CONSOL-16: evidencia añadida (B1 en Tesorería/CxP legado, guarda estática de escritores, Playwright de activos/presupuestos) sin cambio de clase"),
]


# ── MIL-CONSOL-17: evidencia explícita (navegador en CI, recorrido integrado REP-SEM+MILENIUM, A11 y R04). Sin cambio de clase histórica.
import sys as _sys, os as _os
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
import evidencia_17 as _E17
for _f in FILAS:
    if _f["id"] in _E17.E:
        _a, _j, _t = _E17.E[_f["id"]]
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-17: " + _t + " [" + _j + "; SHA " + _E17.SHA_FUNCIONAL + "]").strip(" |")
        _impl = {"A11": "src/lib/contabilidad/parametros-inventario.ts;src/lib/contabilidad/parametros-http.ts;src/components/contabilidad/parametros-pantalla.tsx",
                 "R04": "src/lib/contabilidad/acceso-log.ts;sql/lab-2026-12-acceso-log-migrate.sql"}
        _pr = {"A11": "src/lib/contabilidad/parametros-inventario.test.ts", "R04": "src/lib/contabilidad/acceso-log.db.test.ts"}.get(_f["id"], _a)
        for kk, nuevo in (("arch", _impl.get(_f["id"], "")), ("pruebas", _pr)):
            previo = str(_f.get(kk, "") or "")
            _f[kk] = ";".join(x for x in dict.fromkeys((previo + ";" + nuevo).strip(";").split(";")) if x)
import evidencia_18 as _E18
for _f in FILAS:
    if _f["id"] in _E18.E:
        _a, _j, _t = _E18.E[_f["id"]]
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-18: " + _t + " [" + _j + "; SHA " + _E18.SHA_FUNCIONAL + "]").strip(" |")
        previo = str(_f.get("pruebas", "") or "")
        _f["pruebas"] = ";".join(x for x in dict.fromkeys((previo + ";" + _a).strip(";").split(";")) if x)
import evidencia_19 as _E19
for _f in FILAS:
    if _f["id"] in _E19.E:
        _a, _j, _t = _E19.E[_f["id"]]
        _f["pend"] = (str(_f.get("pend", "")) + " | MIL-CONSOL-19: " + _t + " [" + _j + "; SHA " + _E19.SHA_FUNCIONAL + "]").strip(" |")
        previo = str(_f.get("pruebas", "") or "")
        _f["pruebas"] = ";".join(x for x in dict.fromkeys((previo + ";" + _a).strip(";").split(";")) if x)
CAMBIOS += [
  ("2026-12-23", ",".join(_E17.E), "MIL-CONSOL-17: evidencia explícita (recorrido integrado REP-SEM+MILENIUM, scripts de navegador de Tesorería/estados/cierre/laboratorio, A11 inventario de parámetros, R04 bitácora de accesos) sin cambio de clase histórica"),
  ("2026-12-23", ",".join(_E18.E), "MIL-CONSOL-18: evidencia explícita reutilizando pruebas acreditadas en CI (Tesorería, CxP, adjuntos, FEL-3a) y bloque G08 nuevo; sin cambio de clase histórica"),
  ("2026-12-23", ",".join(_E19.E), "MIL-CONSOL-19: D01, E01, R05 y O07 cerrados técnicamente en laboratorio (recorrido de navegador D01/O07 y escenario de volumen E01/R05 en MariaDB 11.8.9); R12 39→2; sin cambio de clase histórica"),
]


def _verificar_rutas():
    faltan = []
    for f in FILAS:
        for campo in ("arch", "pruebas"):
            for t in re.split(r"[;]", f[campo]):
                t = re.sub(r"\s*\(.*\)$", "", t.strip())
                if not t or " " in t:
                    continue
                if "/" in t or t.endswith((".ts", ".tsx", ".sql", ".md", ".yml")):
                    cand = [os.path.join(RAIZ, t)]
                    if "/" not in t:
                        # nombre de archivo suelto: buscar en src/
                        encontrado = False
                        for d, _, fs in os.walk(os.path.join(RAIZ, "src")):
                            if t in fs:
                                encontrado = True; break
                        if encontrado: continue
                    if not any(os.path.exists(c) for c in cand) and not t.startswith("claude/"):
                        faltan.append((f["id"], t))
    return faltan

def main():
    faltan = _verificar_rutas()
    if faltan:
        print("RUTAS CITADAS QUE NO EXISTEN:", faltan); sys.exit(1)
    ids = [f["id"] for f in FILAS]
    assert len(ids) == len(set(ids)), "IDs duplicados"
    filas = []
    for f in FILAS:
        impl, integ = ESTADOS[f["clase"]]
        en = {1: "Sí", 2: "Parcial", 3: "Parcial", 4: "Sí (bloqueada)", 5: "No (solo diseño/laboratorio)", 6: "No", 7: "No",
              8: "Sin definir", 9: "No aplica", 10: "Sin evidencia"}[f["clase"]]
        filas.append([f["id"], f["mod"], f["nombre"], f["desc"], f["mil"], en, f["arch"], f["tablas"], f["api"], f["ui"], f["pruebas"],
                      f["deps"], impl, integ, f["neg"], f["riesgo"], f["pend"], f["prio"], f["resp"], f["esf"], f["crit"],
                      f["clase"], CLASES[f["clase"]], VERIF_TEC[f["clase"]], APROB_NEG[f["clase"]]])
    with open(os.path.join(SALIDA, "MIL-ACEL-01-02-MATRIZ-COBERTURA.csv"), "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh); w.writerow(CAMPOS); w.writerows(filas)
    # resumen
    por_clase = Counter(f["clase"] for f in FILAS)
    por_prio = Counter(f["prio"] for f in FILAS)
    esf_prio = defaultdict(float); esf_resp = defaultdict(float); esf_mod = defaultdict(float)
    pend_clase_prio = defaultdict(lambda: Counter())
    for f in FILAS:
        esf_prio[f["prio"]] += f["esf"]; esf_resp[f["resp"]] += f["esf"]; esf_mod[f["mod"]] += f["esf"]
        pend_clase_prio[f["prio"]][f["clase"]] += 1
    abiertas = [f for f in FILAS if f["clase"] != 1 and f["clase"] != 9]
    esf_abierto = defaultdict(float)
    for f in abiertas: esf_abierto[f["prio"]] += f["esf"]
    esf_filas = defaultdict(float); esf_mant = defaultdict(float)
    for f in FILAS:
        esf_filas[f["prio"]] += f["esf"]
        if f["clase"] in (1, 9): esf_mant[f["prio"]] += f["esf"]
    for pr in esf_filas:   # control: suma directa de filas = abierto + mantenimiento (clases 1 y 9); si no cuadra, el generador falla
        assert abs(esf_filas[pr] - (esf_abierto[pr] + esf_mant[pr])) < 1e-9, pr
    resumen = {
        "criterio_esfuerzo": "esfuerzo_por_prioridad_filas = suma directa de TODAS las filas; esfuerzo_por_prioridad_abierto = filas con clase distinta de 1 y 9; esfuerzo_mantenimiento = filas clase 1 y 9 (mantener/verificar). filas = abierto + mantenimiento.",
        "esfuerzo_por_prioridad_filas": dict(esf_filas), "esfuerzo_mantenimiento_por_prioridad": dict(esf_mant),
        "total": len(FILAS), "por_clase": {str(k): por_clase.get(k, 0) for k in CLASES}, "por_prioridad": dict(por_prio),
        "esfuerzo_por_prioridad_abierto": dict(esf_abierto), "esfuerzo_total_abierto": sum(esf_abierto.values()),
        "esfuerzo_por_responsable": dict(esf_resp), "esfuerzo_por_modulo": dict(esf_mod),
        "clases_por_prioridad": {p: dict(c) for p, c in pend_clase_prio.items()},
        "p0_total": sum(1 for f in FILAS if f["prio"] == "P0"),
        "p0_clase1": sum(1 for f in FILAS if f["prio"] == "P0" and f["clase"] == 1),
    }

    # ── MIL-ACEL-09 §7: dimensiones separadas (criterios mecánicos y explícitos; NO es un porcentaje de preparación productiva) ──
    util = [f for f in FILAS if f["clase"] != 9]
    n = len(util)
    d_impl = sum(1 for f in util if f["clase"] in (1, 2, 3, 4)); d_impl_c = sum(1 for f in util if f["clase"] in (1, 4))
    d_ver = sum(1 for f in util if f["clase"] in (1, 2, 3, 4)); d_integ = sum(1 for f in util if f["clase"] == 1)
    resumen["mil_acel_09_dimensiones"] = {
        "universo": f"{n} filas (se excluye clase 9, no aplicable)",
        "implementacion_en_laboratorio_o_produccion": {"filas": d_impl, "porcentaje": round(100 * d_impl / n, 1), "criterio": "clase 1–4: existe código (completo o parcial) con evidencia citada"},
        "implementacion_completa": {"filas": d_impl_c, "porcentaje": round(100 * d_impl_c / n, 1), "criterio": "clase 1 o 4"},
        "verificacion_tecnica": {"filas": d_ver, "porcentaje": round(100 * d_ver / n, 1), "criterio": "clase 1–4: código con pruebas citadas (MariaDB/CI/navegador) — no equivale a prueba funcional con Contabilidad"},
        "integracion": {"filas": d_integ, "porcentaje": round(100 * d_integ / n, 1), "criterio": "solo clase 1 (integrada con el resto del sistema y verificada)"},
        "homologacion_contra_milenium": {"filas": 0, "porcentaje": 0.0, "criterio": "requiere comparación firmada contra Milenium; ninguna fila la tiene"},
        "aprobacion_empresarial": {"filas": 0, "porcentaje": 0.0, "criterio": "requiere aprobación registrada de Contabilidad/Gerencia; ninguna fila la tiene"},
        "preparacion_productiva": {"filas": 0, "porcentaje": 0.0, "criterio": "A+B1 NO APROBADO; requiere aprobación, homologación, migración ensayada y autorización de despliegue"},
        "advertencia": "Los porcentajes de implementación/verificación miden código de laboratorio con datos sintéticos; NO son un porcentaje de preparación para producción.",
    }

    # ── MIL-ACEL-18 H: reconciliación del porcentaje histórico (sin cambiar criterios) ──
    _c = lambda *cl: sum(1 for f in util if f["clase"] in cl)
    resumen["mil_acel_18_reconciliacion"] = {
        "universo": f"{n} filas (se excluye clase 9)",
        "criterio_historico": "implementación = clases 1–4 (existe código, completo o parcial, con evidencia citada); es el criterio de MIL-ACEL-09 en adelante",
        "clases_1_a_4": {"filas": _c(1, 2, 3, 4), "porcentaje": round(100 * _c(1, 2, 3, 4) / n, 1)},
        "clases_1_a_3": {"filas": _c(1, 2, 3), "porcentaje": round(100 * _c(1, 2, 3) / n, 1), "nota": "NO es el criterio histórico: el informe de MIL-ACEL-17 citó por error 120/195 (clases 1–3); el valor correcto es el de clases 1–4"},
        "por_clase": {str(k): _c(k) for k in range(1, 11)},
        "implementacion_completa_clases_1_y_4": {"filas": _c(1, 4), "porcentaje": round(100 * _c(1, 4) / n, 1)},
        "integracion_clase_1": {"filas": _c(1), "porcentaje": round(100 * _c(1) / n, 1)},
        "serie_historica_clases_1_a_4": {"inicio_MIL-ACEL-17": {"filas": 117, "porcentaje": 60.0}, "cierre_MIL-CONSOL-03_corte_previo": {"filas": 126, "porcentaje": 64.6}, "cierre_MIL-CONSOL-04_corte_previo": {"filas": 133, "porcentaje": 68.2}, "cierre_MIL-CONSOL-05_corte_previo": {"filas": 135, "porcentaje": 69.2}, "cierre_MIL-CONSOL-06_corte_previo": {"filas": 137, "porcentaje": 70.3}, "corte_actual_MIL-CONSOL-10": {"filas": _c(1, 2, 3, 4), "porcentaje": round(100 * _c(1, 2, 3, 4) / n, 1), "nota": "sube por MIL-CONSOL-07 (I04, H13), MIL-CONSOL-09 (E08, E04, E13, E12, E07) y MIL-CONSOL-10 (E06); en MIL-CONSOL-06 subió por H12 y E11; en MIL-CONSOL-05 subió por F11 y G05; en MIL-CONSOL-04 subió por G04, H11, G07, G13, G06, G08 y B08; la serie previa conserva sus valores"}},
        "advertencia": "Código de laboratorio con datos sintéticos; no es preparación para producción. A+B1 NO APROBADO.",
    }

    # ── MIL-ACEL-10 §8: mismas dimensiones + listas explícitas ──
    def _ids(pred): return sorted(f["id"] for f in util if pred(f))
    _subieron = sorted(i for i in _A10 if _PREV10[i]["clase"] != next(f for f in FILAS if f["id"] == i)["clase"])
    resumen["mil_acel_10_dimensiones"] = {
        "universo": f"{n} filas (se excluye clase 9)",
        "implementacion_en_laboratorio_o_produccion": {"filas": d_impl, "porcentaje": round(100 * d_impl / n, 1)},
        "implementacion_completa": {"filas": d_impl_c, "porcentaje": round(100 * d_impl_c / n, 1), "nota": "clase 1 o 4; no sube por laboratorio con reglas sintéticas"},
        "verificacion_tecnica": {"filas": d_ver, "porcentaje": round(100 * d_ver / n, 1)},
        "integracion": {"filas": d_integ, "porcentaje": round(100 * d_integ / n, 1)},
        "homologacion_contra_milenium": {"filas": 0, "porcentaje": 0.0}, "aprobacion_empresarial": {"filas": 0, "porcentaje": 0.0}, "preparacion_productiva": {"filas": 0, "porcentaje": 0.0},
        "filas_que_cambian_de_clase_en_mil_acel_10": _subieron,
        "requisitos_totalmente_terminados": _ids(lambda f: f["clase"] == 1),
        "implementados_parcialmente_o_en_laboratorio": _ids(lambda f: f["clase"] in (2, 3)),
        "integrados": _ids(lambda f: f["clase"] == 1),
        "dependen_de_decision_de_negocio": _ids(lambda f: f["clase"] == 8),
        "bloqueados_por_terceros_o_externos": _ids(lambda f: f["clase"] == 4),
        "pendientes_de_homologacion": _ids(lambda f: f["clase"] in (1, 2, 3, 4)),
        "advertencia": "Un componente solo de diseño o documentación NO sube de clase. A+B1 sigue NO APROBADO.",
    }
    with open(os.path.join(SALIDA, "resumen-matriz.json"), "w", encoding="utf-8") as fh:
        json.dump(resumen, fh, ensure_ascii=False, indent=2)
    try:
        import openpyxl
        from openpyxl.styles import Font, PatternFill, Alignment
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Matriz"
        ws.append(CAMPOS)
        for fila in filas: ws.append(fila)
        for c in ws[1]:
            c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="1F3864"); c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.freeze_panes = "D2"; ws.auto_filter.ref = ws.dimensions
        for col, ancho in zip("ABCDEFGHIJKLMNOPQRSTUVWXY", [7, 22, 40, 36, 38, 14, 40, 26, 26, 22, 30, 20, 16, 16, 28, 28, 46, 9, 18, 10, 38, 6, 30, 26, 26]):
            ws.column_dimensions[col].width = ancho
        ws3 = wb.create_sheet("Cambios")
        ws3.append(["Fecha", "Filas", "Evidencia del avance"])
        for c in CAMBIOS: ws3.append(list(c))
        ws2 = wb.create_sheet("Resumen")
        ws2.append(["Clase", "Clasificación", "Cantidad"])
        for k, v in CLASES.items(): ws2.append([k, v, por_clase.get(k, 0)])
        ws2.append([]); ws2.append(["Prioridad", "Funcionalidades", "Esfuerzo suma de filas (d-p)", "Esfuerzo abierto (clases 2-8 y 10)", "Mantenimiento (clases 1 y 9)"])
        for p in ("P0", "P1", "P2", "P3"): ws2.append([p, por_prio.get(p, 0), esf_filas.get(p, 0), esf_abierto.get(p, 0), esf_mant.get(p, 0)])
        ws2.append(["Nota: suma de filas = abierto + mantenimiento. «Verificación técnica» y «Aprobación de negocio» son columnas separadas: ninguna fila tiene aprobación de negocio registrada."])
        wb.save(os.path.join(SALIDA, "MIL-ACEL-01-02-MATRIZ-COBERTURA.xlsx"))
    except ImportError:
        print("openpyxl no disponible: solo CSV")
    print(json.dumps(resumen, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    main()
