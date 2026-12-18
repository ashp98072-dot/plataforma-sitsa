#!/usr/bin/env python3
"""MIL-CONSOL-02 P7 (actualizado en MIL-CONSOL-03 y MIL-CONSOL-04) — seis indicadores SEPARADOS por requisito. No altera la serie histórica (columna Clase de la matriz).
Reglas conservadoras: solo se marca SI con evidencia explícita; sin evidencia queda NO. Uso: python3 indicadores_p7.py"""
import csv, collections, os
AQUI = os.path.dirname(os.path.abspath(__file__)); BASE = os.path.join(AQUI, '..')
FUENTE = os.path.join(BASE, 'MIL-ACEL-01-02-MATRIZ-COBERTURA.csv'); SALIDA = os.path.join(BASE, 'MIL-CONSOL-02-INDICADORES-P7.csv')
CONS = 'src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts'
# MAPEO requisito → archivos → prueba → CI. Solo filas con evidencia verificada en código y pruebas. CI: job de MIL integración amplia que ejecuta la prueba.
TES_NAV = 'scripts/ci/integracion/tesoreria-navegador.mjs'; TES = 'src/lib/tesoreria/'; CI_TES = 'tesoreria-mariadb + tesoreria-navegador'
EVID = {
 'G01': dict(archivos=TES+'cuentas.ts; src/components/contabilidad/tesoreria-client.tsx (PanelCuentas)', prueba=TES+'tesoreria-t1.db.test.ts; '+TES_NAV+' («cuenta bancaria persistida»)', ci=CI_TES, impl=True, integ='crearCuentaBancaria en recorridos consolidados', nav='MODULO'),
 'G05': dict(archivos=TES+'desembolsos.ts (instrumento TRANSFERENCIA: solicitar→autorizar→emitir); src/components/contabilidad/tesoreria-pagos.tsx', prueba=TES+'tesoreria-t2t3.db.test.ts (flujo de transferencia); '+TES_NAV+' («transferencia emitida con referencia»); recorridos consolidados E1 (pagarFacturasConDesembolsoCxp, emitirTransferencia)', ci=CI_TES+' + instalacion-consolidada', impl=True, integ='E1: pago de CxP con desembolso y conciliación', nav='MODULO'),
 'H01': dict(archivos=TES+'chequeras.ts; tesoreria-client.tsx (PanelChequeras)', prueba=TES+'tesoreria-t1.db.test.ts; '+TES_NAV+' (creación, traslape rechazado, suspensión)', ci=CI_TES, impl=True, integ='crearChequera en recorridos consolidados (solo alta)', nav='MODULO'),
 'H02': dict(archivos=TES+'chequeras.ts (tomarNumeroTx); UNIQUE cuenta+serie+número', prueba=TES+'tesoreria-t2t3.db.test.ts (60 emisiones concurrentes sin duplicados); '+TES_NAV+' (numeración y anulación sin reutilizar)', ci=CI_TES, impl=True, nav='MODULO'),
 'H03': dict(archivos=TES+'desembolsos.ts (solicitar/autorizar, segunda firma por umbral PROVISIONAL); tesoreria-pagos.tsx', prueba=TES+'tesoreria-t2t3.db.test.ts (segregación y segunda firma); '+TES_NAV+' (403 sin permiso, segregación)', ci=CI_TES, impl=True, integ='E1: solicitarDesembolso/autorizarDesembolso', nav='MODULO'),
 'H04': dict(archivos=TES+'cheques.ts (emitirCheque, imprimirCheque); '+TES+'cheque-pdf.ts (PDF SINTÉTICO identificado); tesoreria-pagos.tsx', prueba=TES+'tesoreria-t2t3.db.test.ts; '+TES_NAV+' (número 200, PDF con huella)', ci=CI_TES, impl=True, nav='MODULO'),
 'H05': dict(archivos=TES+'comprobante-reimpresion.ts; tesoreria-libro-comprobantes.tsx', prueba=TES+'reportes-cheques.db.test.ts (reimpresión: secuencia, motivo, sin asiento ni voucher nuevo, concurrencia); '+TES_NAV, ci=CI_TES, impl=True, nav='MODULO'),
 'H06': dict(archivos=TES+'cheques.ts (entregarCheque; COBRADO por conciliación); tesoreria-pagos.tsx («Entregar cheque»)', prueba=TES+'tesoreria-t2t3.db.test.ts; '+TES_NAV+' (entrega y conciliación)', ci=CI_TES, impl=True, nav='MODULO'),
 'H07': dict(archivos=TES+'reportes-cheques.ts; tesoreria-reportes-cheques.tsx (CSV)', prueba=TES+'reportes-cheques.db.test.ts (4 cheques, totales exactos, CSV sin inyección, aislamiento); '+TES_NAV+' («reporte de pendientes visible con totales»)', ci=CI_TES, impl=True, nav='MODULO'),
 'H08': dict(archivos=TES+'cheques.ts (anularCheque: anula número y desembolso, motivo e historial); tesoreria-pagos.tsx', prueba=TES+'tesoreria-t2t3.db.test.ts (anulación sin reutilizar; doble anulación); '+TES_NAV+' («anular el cheque anula su número y su desembolso»)', ci=CI_TES, impl=True, nav='MODULO'),
 'G10': dict(archivos=TES+'conciliacion.ts; tesoreria-conciliacion.tsx', prueba=TES+'tesoreria-t4.db.test.ts; recorridos consolidados E1 (importarExtracto, conciliarAutomatico/Manual)', ci=CI_TES+' + instalacion-consolidada', integ='E1/F1: conciliación automática y manual', nav='MODULO'),
 'E07': dict(archivos='src/lib/contabilidad/notas/*; cxc_efectos_nota_lab', prueba=CONS+' (E5)', ci='instalacion-consolidada', impl=True, integ='E5: notas sobre cartera'),
 'E10': dict(archivos='anularCobro (cxc/cobros-aplicados/[id]/anular)', prueba=CONS+' (F1); scripts/ci/integracion/consolidado-navegador.mjs (anulación HTTP real)', ci='instalacion-consolidada + navegador-consolidado', integ='F1', nav='CONSOLIDADO'),
 'F11': dict(archivos='src/lib/contabilidad/cxp/* (contabilizarObligacionCxp, asiento de pago)', prueba=CONS+' (E1)', ci='instalacion-consolidada', impl=True, integ='E1'),
 'B02': dict(archivos='src/lib/contabilidad/reportes/balance-jerarquico.ts; cont_cuentas_jerarquia_lab; trigger de agrupadoras (sql/lab-2026-12-agrupadoras-guarda-migrate.sql); reportes-financieros-pantalla.tsx', prueba=CONS+' (B02); consolidado-navegador.mjs (pantalla y CSV)', ci='instalacion-consolidada + navegador-consolidado', integ='B02: subtotales, hojas, CSV, aislamiento', nav='CONSOLIDADO'),
 'G04': dict(archivos=TES+'transitos.ts; sql/tes-t11-transitos-laboratorio.sql; tesoreria-transitos (PanelTransitos); transitosHttp', prueba=CONS+' (G04, caso Q1,000); scripts/ci/integracion/consolidado-navegador.mjs (sección 5)', ci='instalacion-consolidada + navegador-consolidado', impl=True, integ='G04: recibir, confirmar por otra persona, liquidar contra extracto, revertir', nav='CONSOLIDADO'),
 'H11': dict(archivos=TES+'cheques-obligaciones.ts; tesoreria-cheques-obligaciones.tsx; chequesObligacionesHttp', prueba=CONS+' (H11); scripts/ci/integracion/consolidado-navegador.mjs', ci='instalacion-consolidada + navegador-consolidado', impl=True, integ='H11: cheque→desembolso→pago CxP→facturas→asiento→conciliación, origen y diferencia', nav='CONSOLIDADO'),
 'G07': dict(archivos=TES+'transferencias.ts; sql/tes-t12-transferencias-laboratorio.sql; tesoreria-transferencias.tsx; transferenciasHttp', prueba=CONS+' (G07, Banco A 5,000 / B 2,000 → 3,750 / 3,250); scripts/ci/integracion/consolidado-navegador.mjs (sección 5b)', ci='instalacion-consolidada + navegador-consolidado', impl=True, integ='G07: solicitar, autorizar (segregación), ejecutar un asiento, conciliar extremos, revertir', nav='CONSOLIDADO'),
 'G13': dict(archivos=TES+'disponibilidad.ts; tesoreria-disponibilidad.tsx; disponibilidadHttp', prueba=CONS+' (G13); scripts/ci/integracion/consolidado-navegador.mjs (sección 5c)', ci='instalacion-consolidada + navegador-consolidado', impl=True, integ='G13: saldo contable vs bancario acreditado, tránsitos, cheques, compromisos, residuo', nav='CONSOLIDADO'),
 'G06': dict(archivos=TES+'movimientos.ts; sql/tes-t13-movimientos-laboratorio.sql; tesoreria-movimientos.tsx; movimientosHttp', prueba=CONS+' (G06/G08); scripts/ci/integracion/consolidado-navegador.mjs (sección 5d)', ci='instalacion-consolidada + navegador-consolidado', impl=True, integ='G06/G08: regla configurable SINTÉTICA, motivo/evidencia/autorización/idempotencia, sin regla no contabiliza, reverso', nav='CONSOLIDADO'),
 'G08': dict(archivos=TES+'movimientos.ts (comisión, interés, nota, ajuste); tesoreria-movimientos.tsx', prueba=CONS+' (G06/G08); scripts/ci/integracion/consolidado-navegador.mjs (sección 5d)', ci='instalacion-consolidada + navegador-consolidado', impl=True, integ='G06/G08 (mismo escritor)', nav='CONSOLIDADO'),
 'B08': dict(archivos='src/lib/contabilidad/reportes/auxiliares-mayor.ts (proveedoresVsMayor, bancosVsMayor); reportes-financieros-pantalla.tsx', prueba=CONS+' (B08); scripts/ci/integracion/consolidado-navegador.mjs', ci='instalacion-consolidada + navegador-consolidado', impl=True, integ='B08: proveedores y bancos frente al Mayor con explicación del residuo y trazabilidad (cartera: sin cálculo paralelo)', nav='CONSOLIDADO'),
 # MIL-CONSOL-04: evidencia de integración adicional (solo prueba consolidada con MariaDB; sin navegador salvo donde se indica)
 'E11': dict(archivos=TES+'cheques-recibidos.ts; sql/tes-e11-cheques-recibidos-laboratorio.sql; tesoreria-cheques-recibidos.tsx; chequesRecibidosHttp', prueba=CONS+' (E11/H13); scripts/ci/integracion/consolidado-navegador.mjs (5f)', ci='instalacion-consolidada + navegador-consolidado', impl=True),
 'I04': dict(archivos=TES+'vouchers.ts; sql/tes-i04-vouchers-laboratorio.sql; tesoreria-vouchers.tsx; vouchersHttp', prueba=CONS+' (I04); scripts/ci/integracion/consolidado-navegador.mjs (5g)', ci='instalacion-consolidada + navegador-consolidado', impl=True),
 'H13': dict(archivos=TES+'cheques-posfechados.ts; sql/tes-h13-posfechados-emitidos-laboratorio.sql; tesoreria-posfechados.tsx; posfechadosHttp; guardas en cheques.ts y conciliacion.ts', prueba=CONS+' (H13); scripts/ci/integracion/consolidado-navegador.mjs (5h)', ci='instalacion-consolidada + navegador-consolidado', impl=True),
 'H12': dict(archivos=TES+'formatos-cheque.ts; sql/tes-h12-formatos-cheque-laboratorio.sql; cheque-pdf.ts (generarChequePdfConFormato); cheques.ts (imprimirCheque)', prueba=TES+'tesoreria-t2t3.db.test.ts (H12); scripts/ci/integracion/consolidado-navegador.mjs (5e)', ci='tesoreria-mariadb + navegador-consolidado', impl=True),
 'B20': dict(archivos='src/lib/contabilidad/trazabilidad.ts (trazarAsiento); estados/http.ts (GET trazabilidad); reportes-financieros-pantalla.tsx (pestaña «Trazabilidad de asiento»)', prueba=CONS+' (B20/B15)', ci='instalacion-consolidada', impl=True, integ='B20/B15: asiento→origen (motor/escritor propietario/manual), reversos vinculados, aislamiento'),
 'B15': dict(archivos='src/lib/contabilidad/trazabilidad.ts (reversarAsientoManual); sql/cont-b15-reverso-asiento-laboratorio.sql; estados/http.ts (POST reversion)', prueba=CONS+' (B20/B15: espejo exacto, una sola vez en paralelo, B1, escritor propietario rechazado)', ci='instalacion-consolidada', impl=True, integ='B20/B15: reversión de partidas manuales; asientos de motor se revierten por su escritor'),
 'G12': dict(archivos=TES+'transitos.ts (partidas en tránsito con auxiliar de origen)', prueba=CONS+' (G04, G13)', ci='instalacion-consolidada + navegador-consolidado', impl=True, integ='G04/G13: tránsito en rol TRANSITO_BANCARIO, visible en disponibilidad', nav='CONSOLIDADO'),
 'G03': dict(archivos=TES+'libro-bancos.ts', prueba=CONS+' (VAL-REP, G07, G06/G08)', ci='instalacion-consolidada', impl=True, integ='VAL-REP: libro de bancos contra detalle de asientos; G06/G07 aparecen en el libro'),
 'N07': dict(archivos=TES+'libro-bancos.ts; reportes-cheques.ts', prueba=CONS+' (VAL-REP)', ci='instalacion-consolidada', impl=True, integ='VAL-REP: libro de bancos y listado de cheques contra la fuente independiente'),
 'I01': dict(archivos=TES+'comprobante-egreso.ts', prueba=CONS+' (VAL-REP, E1)', ci='instalacion-consolidada', impl=True, integ='VAL-REP: comprobantes de egreso contra asientos'),
 'I02': dict(archivos=TES+'comprobante-ingreso.ts', prueba=CONS+' (VAL-REP, F1)', ci='instalacion-consolidada', impl=True, integ='VAL-REP: comprobantes de ingreso contra asientos'),
 'H10': dict(archivos=TES+'conciliacion.ts', prueba=CONS+' (H11, E1)', ci='instalacion-consolidada', impl=True, integ='H11/E1: cheque conciliado contra extracto'),
 'G09': dict(archivos=TES+'transitos.ts (confirmación independiente); conciliacion-ingresos.ts', prueba=CONS+' (G04, F1)', ci='instalacion-consolidada', integ='G04/F1: confirmación independiente del depósito y conciliación de ingresos (la fila sigue parcial)'),
}
INTEGRADO = {k: v['integ'] for k, v in EVID.items() if v.get('integ')}
NAVEGADOR = {k: v['nav'] for k, v in EVID.items() if v.get('nav')}
# MIL-CONSOL-03: G04, H11, G07, G13, G06, G08 y B08 pasan a tener implementación, prueba consolidada y navegador en CI (run verde 4308ae1a). Sin homologación ni aprobación.
def estado_impl(c, i=''):
    if EVID.get(i, {}).get('impl'): return 'SI'
    return {'1': 'SI', '3': 'SI', '2': 'PARCIAL', '4': 'BLOQUEADA'}.get(c, 'N/A' if c == '9' else 'NO')
filas = list(csv.DictReader(open(FUENTE, encoding='utf-8-sig'))); out = []
for f in filas:
    i, c = f['ID'], f['Clase'].strip()
    out.append({'ID': i, 'Funcionalidad': f['Funcionalidad'], 'Prioridad': f['Prioridad'], 'Clase histórica (sin cambio)': c,
      'Implementación técnica completa en laboratorio': estado_impl(c, i),
      'Integración técnica sobre esquema consolidado': 'SI' if i in INTEGRADO else 'SIN EVIDENCIA',
      'Recorrido de navegador acreditado': NAVEGADOR.get(i, 'NO'),
      'Homologación contra Milenium': 'NO (no hay archivos reales de Milenium comparados)',
      'Aprobación empresarial': 'DEPENDE DE DECISIÓN CONTABLE' if c == '8' else 'NO',
      'Preparación productiva': 'NO (A+B1 NO APROBADO)', 'Archivos': EVID.get(i, {}).get('archivos', ''), 'Prueba': EVID.get(i, {}).get('prueba', ''), 'CI (job)': EVID.get(i, {}).get('ci', '')})
with open(SALIDA, 'w', newline='', encoding='utf-8-sig') as h:
    w = csv.DictWriter(h, fieldnames=list(out[0].keys())); w.writeheader(); w.writerows(out)
def cuenta(k, p=None):
    return collections.Counter(o[k] for o in out if p is None or o['Prioridad'] == p)
print('Requisitos:', len(out), '| P0:', sum(1 for o in out if o['Prioridad'] == 'P0'))
for k in list(out[0].keys())[4:10]:
    print(f'{k}: total', dict(cuenta(k)), '| P0', dict(cuenta(k, 'P0')))
