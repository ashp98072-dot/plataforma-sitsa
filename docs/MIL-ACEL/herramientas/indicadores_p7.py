#!/usr/bin/env python3
"""MIL-CONSOL-02 P7 — seis indicadores SEPARADOS por requisito. No altera la serie histórica (columna Clase de la matriz).
Reglas conservadoras: solo se marca SI con evidencia explícita; sin evidencia queda NO. Uso: python3 indicadores_p7.py"""
import csv, collections, os
AQUI = os.path.dirname(os.path.abspath(__file__)); BASE = os.path.join(AQUI, '..')
FUENTE = os.path.join(BASE, 'MIL-ACEL-01-02-MATRIZ-COBERTURA.csv'); SALIDA = os.path.join(BASE, 'MIL-CONSOL-02-INDICADORES-P7.csv')
CONS = 'src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts'
# Evidencia de integración sobre esquema consolidado (instalador de 67 SQL, MariaDB 11.8.9, escritores reales) — SOLO filas respaldadas por un recorrido
INTEGRADO = {
    'E07': f'{CONS} (E5: notas de crédito/débito sobre cartera)', 'E10': f'{CONS} (F1: anularCobro restaura Mayor y saldo)',
    'F11': f'{CONS} (E1: asiento de factura CxP y de pago, conciliación, Mayor)',
}
# Recorrido de navegador acreditado (Next real + guarda REAL + HTTP real) — scripts/ci/integracion/consolidado-navegador.mjs, job navegador-consolidado
NAVEGADOR = {
    'E10': 'consolidado-navegador.mjs: anulación de cobro por HTTP real (restaura 1201)', 'G04': 'consolidado-navegador.mjs: auditoría de lotes + CSV + aislamiento',
}
def estado_impl(c):
    return {'1': 'SI', '3': 'SI', '2': 'PARCIAL', '4': 'BLOQUEADA'}.get(c, 'N/A' if c == '9' else 'NO')
filas = list(csv.DictReader(open(FUENTE, encoding='utf-8-sig'))); out = []
for f in filas:
    i, c = f['ID'], f['Clase'].strip()
    out.append({'ID': i, 'Funcionalidad': f['Funcionalidad'], 'Prioridad': f['Prioridad'], 'Clase histórica (sin cambio)': c,
      'Implementación técnica completa en laboratorio': estado_impl(c),
      'Integración técnica sobre esquema consolidado': 'SI' if i in INTEGRADO else 'SIN EVIDENCIA',
      'Recorrido de navegador acreditado': 'SI' if i in NAVEGADOR else 'NO',
      'Homologación contra Milenium': 'NO (no hay archivos reales de Milenium comparados)',
      'Aprobación empresarial': 'DEPENDE DE DECISIÓN CONTABLE' if c == '8' else 'NO',
      'Preparación productiva': 'NO (A+B1 NO APROBADO)', 'Evidencia': '; '.join(x for x in (INTEGRADO.get(i), NAVEGADOR.get(i)) if x)})
with open(SALIDA, 'w', newline='', encoding='utf-8-sig') as h:
    w = csv.DictWriter(h, fieldnames=list(out[0].keys())); w.writeheader(); w.writerows(out)
def cuenta(k, p=None):
    return collections.Counter(o[k] for o in out if p is None or o['Prioridad'] == p)
print('Requisitos:', len(out), '| P0:', sum(1 for o in out if o['Prioridad'] == 'P0'))
for k in list(out[0].keys())[4:-1]:
    print(f'{k}: total', dict(cuenta(k)), '| P0', dict(cuenta(k, 'P0')))
