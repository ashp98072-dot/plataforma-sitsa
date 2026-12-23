"""MIL-CONSOL-18 P0-B/P0-C: registro EXPLÍCITO de evidencia por requisito (archivo, aserciones reales, job de CI).
Reutiliza pruebas ya acreditadas en CI antes de escribir otras. Importado por generar_matriz.py y ruta_critica_18.py.
Cada aserción citada entre «» es el texto real del `check(...)`/`it(...)` del archivo indicado."""
import evidencia_17 as E17
SHA_FUNCIONAL = "bc0b749b"   # se fija con el SHA verificado en CI antes de la entrega
CON = "scripts/ci/integracion/consolidado-navegador.mjs"; CONJ = "jobs navegador-consolidado (tesoreria/cxp/contab/facturacion)"
TES = E17.TES; TESJ = E17.TESJ
RC = "src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts"; RCJ = "job instalacion-consolidada / tesoreria-mariadb (recorridos consolidados)"
CXPJ = "job cxp-mariadb (MIL integración amplia)"
D = "src/lib/contabilidad/cxp/"
E = {
 # ── Lote 1 — Tesorería y cheques
 "G04": (CON + ";" + RC, CONJ, "«tránsito: Q1,000 recibidos por la interfaz y contabilizados (tránsito +1000, proveedores −1000, banco sin cambio)», «tránsito: quien recibió y preparó NO puede confirmar», «tránsito: liquidado contra el extracto (tránsito vuelve a su saldo, banco +1000, línea conciliada)», «tránsito: desconciliación y reversión restauran el Mayor y dejan el historial completo»; MariaDB G04 en recorridos consolidados"),
 "G06": (CON, CONJ, "«movimiento: SIN regla vigente la contabilización se rechaza», «movimiento: con la regla configurada se contabiliza (banco −20, gasto +20)», «movimiento: reverso vinculado restaura el Mayor y deja el historial completo», «movimiento: otra empresa no accede»; la regla sigue SINTÉTICA"),
 "G07": (CON + ";" + RC, CONJ, "«transferencia: ejecutada en UNA partida (origen −1250, destino +1250, total sin cambio, sin ingreso/egreso)», «transferencia: ambos extremos conciliados», «transferencia: con extremos conciliados NO se revierte», «transferencia: reversión vinculada restaura ambos saldos»"),
 "G08": (CON, CONJ, "bloque G08 (CONSOL-18): «la regla de comisión (SALIDA→gastos) y la de interés (ENTRADA→ingresos) se configuran», «se contabilizan por el escritor (comisión: banco −35.50, gasto +35.50 · interés: banco +12.25, ingreso −12.25)», «un solo asiento por movimiento (2 en total) y repetir la contabilización no duplica», «el reverso vinculado restaura el Mayor»; reglas SINTÉTICAS, sin política aprobada por Contabilidad"),
 "G09": (CON + ";src/lib/facturacion/confirmaciones-bancarias.db.test.ts", CONJ, "«D05 contado: la confirmación bancaria se registra (201)», «la confirmación es SOLO evidencia — sin ingreso, cobro, asiento ni cambio en Banco», «el cobro (único escritor) crea EXACTAMENTE un ingreso y un cobro; Banco +560», «la confirmación repetida con la misma clave no duplica nada»"),
 "G12": (CON + ";" + TES, CONJ, "«tránsito: el resumen muestra Q1,000 liquidados y nada en tránsito», «disponibilidad: el reporte separa saldo contable, bancario acreditado, egresos en tránsito y compromisos»; conciliación del auxiliar de tránsito contra el Mayor en recorridos consolidados (P4)"),
 "G13": (CON + ";" + RC, CONJ, "«disponibilidad: el reporte separa saldo contable (3000.00), bancario acreditado (3250.00), egresos en tránsito (150.00), compromisos (100.00)», «las cuentas sin extracto no inventan saldo bancario», «CSV filtrado con el banco y sin extractos inventados»; la definición de «disponible» sigue pendiente de Contabilidad"),
 "H06": (TES + ";src/lib/tesoreria/tesoreria-t1.db.test.ts", TESJ + "; job tesoreria-mariadb", "Playwright: «Entregar cheque 200» (ENTREGADO con quien recibe), cobro por conciliación (COBRADO); MariaDB: «concurrencia: 60 emisiones simultáneas sobre 40 números → 40 únicos consecutivos, 20 rechazos, sin duplicados»"),
 "H07": (TES, TESJ, "«reporte de pendientes visible con totales» (pendientes de entrega y de cobro, antigüedad, CSV); concurrencia de correlativos en tesoreria-t1.db.test.ts"),
 # ── Lote 2 — Compras y CxP (MariaDB real en el job cxp-mariadb)
 "C03": (D + "recorrido-compras-tesoreria.db.test.ts;" + D + "recorridos-empresariales-navegador.db.test.ts", CXPJ + "; paso recorrido empresarial", "«B2: recepciones parciales facturadas por línea: saldo pendiente de facturar (Mayor de recepciones por facturar) → obligación → pago parcial → pago final»; «recepción: Dr Gasto 1000.00 / Cr Recepciones por facturar», «recepción repetida no duplica asientos», «obligación: el gasto no se reconoce dos veces»"),
 "C07": (D + "nc-retencion.db.test.ts", CXPJ, "«nota de crédito: reduce la factura, un evento, subledger = Mayor, centro de costo, idempotencia y duplicado», «la nota vigente reduce el saldo y se muestra aparte; al reversarla el saldo se restituye», «bloqueos sin efectos (recepción sin política, USD, anulada, fecha anterior, sin obligación, sin B1)». La nota de DÉBITO de proveedor permanece BLOQUEADA (sin contrato seguro)"),
 "F07": (D + "nc-retencion.db.test.ts;" + D + "compensaciones-reversion.test.ts", CXPJ, "«nota de crédito sobre obligación por RECEPCIÓN: bloqueada y sin efectos», «concurrencia sin interbloqueos: notas de crédito entre sí y notas contra pagos de Tesorería sobre la misma factura nunca sobreaplican»; compensaciones con reversión en orden"),
 "C08": (D + "anticipos-recorrido.db.test.ts;" + D + "anticipos-devolucion.db.test.ts", CXPJ, "«obligación → aplicación PARCIAL del anticipo → pago por Tesorería del resto → saldo 0; Mayor = subledger», «aplicación TOTAL sobre otra factura y devolución del remanente con ingreso de Tesorería (1 evento, 1 asiento)», «concurrencia: 6 aplicaciones simultáneas con anticipo disponible para 2 → exactamente 2», «reversión en orden»"),
 "F05": (D + "programacion-pagos.db.test.ts", CXPJ, "«crear: una previsión BORRADOR sin movimientos bancarios, desembolsos, eventos ni asientos; idempotente», «estados: solicitar → (mismo usuario NO autoriza) → autorizar por otro usuario con B1», «calendario: vencimientos solo con fecha registrada (sin inventar)», «concurrencia: 6 programaciones simultáneas sobre un saldo para una → exactamente 1», «la previsión no altera el Mayor»"),
 # ── Lote 5
 "R06": (CON, "jobs navegador-consolidado (tesoreria)", "«I03: el documento queda con la huella SHA-256 del contenido», «cargar el mismo contenido no duplica el documento», «la descarga se verifica contra el SHA-256 y coincide con el original», «otra empresa no descarga por identificador», «cargar y descargar NO genera asientos, ingresos ni movimientos». Alcance acreditado: adjuntos de Tesorería"),
 "D25": ("src/lib/fel/fel3.db.test.ts", "job facturacion-fiscal-mariadb / MIL integración amplia (fel3.db)", "«FEL-3a: una certificación con XML y PDF los conserva con su huella, en la misma transacción», «idempotente… nunca sobrescribe… solo se inserta», «la lectura verifica la huella; un contenido alterado NO se entrega y el informe lo señala»; proveedor MOCK (sin INFILE real)"),
 # ── P0-C: D01, D05, E05 con criterio completo
 "D05": (CON + ";" + E17.F8, CONJ + "; " + E17.F8J, "crédito: «D05 crédito: el vencimiento es emisión + 30 días», «el cobro parcial de 420.00 responde 201 y deja saldo 700.00», «Mayor — Clientes vuelve al inicial y Banco sube 1,120»; CONTADO: «D05 contado: vence el día de emisión», «el cobro (único escritor) crea EXACTAMENTE un ingreso y un cobro; Banco +560»"),
 "E05": (CON + ";src/lib/contabilidad/cxc/cobro-integrado.db.test.ts;" + E17.F8, CONJ + "; job cobro-integrado-mariadb (MIL-ACEL CxC)", "parcial: «el cobro parcial de 420.00… saldo 700.00», total: «el cobro del saldo (700.00)… cartera queda en 0», multifactura: «un cobro múltiple aplica el mismo ingreso a dos facturas» (+ UI «Cobros a varias facturas»), sobrecobro rechazado, reversión del cobro (f8 I20–I23)"),
}
E["A15"] = (CON + ";" + TES, CONJ + "; " + TESJ, "autorización por tipo de documento con segregación: «A09 revocación: no se puede aplicar sin autorización», «A09 revocación: el rol quedó desactivado y el historial DESACTIVAR (preparó 91, autorizó 94)», «A09 revocación: la API rechaza un autorizador indicado por el cliente (400)», «E04: la revocación (94) deja a la entidad sin política y la emisión vuelve a rechazarse», «transferencia: quien solicita NO puede autorizar», «movimiento: autorización independiente (usuario 94)», «H12/I04: quien crea no aprueba/activa»; sin aprobación de negocio")
# Requisitos cuya clasificación cambia a no ejecutables por falta de decisión/alcance (se acreditan en ruta_critica_18.py)
RECLASIFICAR = {
 "B04": ("Fuera del alcance activo", "Ventas, cobros, pagos, compras y bancos ya tienen partida idempotente acreditada (f8, consolidado, recorridos CxP). El evento de PLANILLA depende de RRHH/SKAS, que no se inicia", "SKAS"),
 "C05": ("Decisión empresarial indispensable", "Compras al contado (factura + pago atómicos) no existe como flujo: requiere decidir cuenta/medio de pago, autorización de Tesorería y tratamiento de la obligación", "negocio"),
 "E09": ("Decisión empresarial indispensable", "El estado de cuenta por cliente existe y concilia con el Mayor (CONSOL-10); falta el FORMATO oficial aprobado por Contabilidad", "negocio"),
 "E12": ("Decisión empresarial indispensable", "Política de diferencias cambiarias en cartera (método, cuentas, momento de reconocimiento) no definida; se conservan las restricciones USD actuales", "negocio"),
 "B19": ("Decisión empresarial indispensable", "Política contable de diferencia cambiaria (ganancia/pérdida) no definida; no se inventa", "negocio"),
 "A08": ("Decisión empresarial indispensable", "Reinicio por ejercicio, reutilización de anulados y formato legal de numeraciones: decisión de Contabilidad", "negocio"),
 "B12": ("Decisión empresarial indispensable", "Expediente de cierre aprobado por Contabilidad (política de cierre pendiente); el mecanismo técnico ya está acreditado (E6)", "negocio"),
 "O04": ("Decisión empresarial indispensable", "Tratamiento de gastos no deducibles y validación del cuadre de IVA por Contabilidad", "negocio"),
 "J02": ("Decisión empresarial indispensable", "Cuenta por categoría y atribución de entidad cuando la solicitud no la trae (regla SINTÉTICA ya probada)", "negocio"),
 "J03": ("Decisión empresarial indispensable", "Anticipo vs gasto y entidad del viático (tms_viaticos no la tiene)", "negocio"),
 "Q04": ("Decisión empresarial indispensable", "Método de costeo y facturación de canecas; la venta queda BLOQUEADA hasta decidir FEL/costeo", "negocio"),
 "B16": ("Migración postergada", "Saldos iniciales requieren datos históricos/migración real (no autorizada)", "migración"),
 "G02": ("Migración postergada", "Saldos iniciales bancarios requieren migración real (no autorizada)", "migración"),
 "S02": ("Migración postergada", "Depende de migración histórica", "migración"),
 "S05": ("Migración postergada", "Depende de migración histórica", "migración"),
 "S08": ("Migración postergada", "Depende de migración histórica", "migración"),
}
CERRADOS_PF = list(E)
