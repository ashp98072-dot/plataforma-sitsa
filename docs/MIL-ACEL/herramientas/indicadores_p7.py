#!/usr/bin/env python3
"""MIL-CONSOL-02 P7 — seis indicadores SEPARADOS por requisito. No altera la serie histórica (columna Clase de la matriz).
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
}
INTEGRADO = {k: v['integ'] for k, v in EVID.items() if v.get('integ')}
NAVEGADOR = {k: v['nav'] for k, v in EVID.items() if v.get('nav')}
# G04 (depósitos y traslados en tránsito) NO tiene recorrido de navegador acreditado: el flujo no existe (clase 6). Corrección de P7 anterior.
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
