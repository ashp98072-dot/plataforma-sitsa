"""MIL-CONSOL-19: registro EXPLÍCITO de evidencia de los requisitos directamente ejecutables de CONSOL-18 (D01, E01, R05, O07) y reclasificación de R12.
Importado por ruta_critica_19.py. Cada aserción citada entre «» es el texto real del `check(...)`/`it(...)` del archivo indicado."""
import evidencia_18 as E18
SHA_FUNCIONAL = "166c5d85"   # se fija con el SHA verificado en CI antes de la entrega
CON = "scripts/ci/integracion/consolidado-navegador.mjs"
RC = "src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts"
J_NAV = "jobs navegador-consolidado (consol11) / (facturacion) — MIL integración amplia"
J_VOL = "job instalacion-consolidada, paso «Volumen E01/R05» (MariaDB 11.8.9 desechable)"
E = {
 "D01": (CON + ";" + RC, J_NAV,
   "«D01: la vista previa responde 200 y NO escribe», «el borrador manual con dos líneas se crea por el escritor real (201)», «la edición de cantidad y precio recalcula en el servidor (base 2,200.00 + IVA 264.00 = 2,464.00)», "
   "«la tercera línea con IVA incluido deja el total exacto en Q2,714.00», «un cliente inexistente / viaje repetido / otra empresa se rechazan sin crear nada», «con la autorización fiscal B1 revocada la emisión se rechaza (4xx) y no deja efectos parciales», "
   "«el vencimiento es emisión + 30 días (2027-01-17)», «sin certificación no hay partida contable (NO_APLICA)», «genera exactamente UN asiento y mueve el Mayor por los importes exactos (Clientes +1,120.00, Ventas −1,000.00, IVA −120.00)» con factura certificada (MOCK), "
   "«repetir la emisión no duplica asiento ni vencimiento», «una factura emitida no se edita retroactivamente», «la anulación fiscal simulada deja la factura Anulada» con UN reverso vinculado (Clientes −784.00) idempotente"),
 "E01": (RC, J_VOL,
   "E01/R05: 5,000 facturas sintéticas (escritores reales: borrador→certificación MOCK→emisión), 12 clientes, 2,502 cobros (parciales/totales/multifactura, 1/9 revertidos), anticipos con una aplicación reversada, 50 notas (NC/ND) con efecto contable, compensaciones CxC↔CxP; "
   "saldo exacto por factura y por cliente contra un modelo independiente (Decimal), estado derivado, cartera abierta, antigüedad por tramo al corte, estado de cuenta por cliente, Mayor de Clientes por mes y delta exacto, aislamiento contra la entidad 11 y la empresa 2"),
 "R05": (RC, J_VOL,
   "E01/R05: paginación estable (páginas de 7 = páginas de 100, sin duplicados), filtros por fecha/estado/cliente/número, exportes = conjunto consultado (cartera y antigüedad), Libro Diario (53 asientos/página-100, todos cuadran, sin repetidos), Libro Mayor por mes (<5,000 líneas) y Libro de ventas (documentos, base+IVA=total)"),
 "O07": (CON, J_NAV,
   "«O07: un documento ANTERIOR al inicio de toda vigencia se bloquea (409 FALTA_REGLA_FISCAL)», «dentro de la vigencia de la versión 1 se registra y conserva la versión 1 (12 %)», «la versión nueva nace en BORRADOR y todavía NO rige», «quien emitió la autorización no puede consumirla», "
   "«92 activa la versión 3 con la autorización de 94 y la versión 1 NO se altera», «cada documento conserva SU versión», «una versión que se solapa se rechaza al activarla (409)», «revocar sin motivo se rechaza (400)», «el documento registrado bajo la versión 3 NO cambia tras revocarla», «el historial muestra altas, autorizaciones, anulación y revocación», «otra empresa no ve ni opera las versiones»"),
}
RECLASIFICAR = {
 "R12": ("Decisión empresarial indispensable", "De 39 fallas heredadas quedan 2 (src/lib/compras/contratos.test.ts y requerimiento-ui.test.ts): guardas que comparan contra el commit base aebfdc1e y fallan porque desde entonces hay migraciones SQL y cambios de RRHH/portales de otros trabajos. Requieren ratificar la NUEVA base de referencia; no se debilitan ni se borran", "negocio"),
}
