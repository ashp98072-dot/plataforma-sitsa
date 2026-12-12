import { describe, expect, it } from 'vitest';
import { calcularEstadosConPeriodos, calcularEstadosProvisionales } from './estados-provisionales';

describe('estados provisionales con clasificación explícita', () => {
  const cuentas = [
    { cuentaId: 1, debe: '100.10', haber: '0.00' },
    { cuentaId: 2, debe: '0.00', haber: '40.00' },
    { cuentaId: 3, debe: '0.00', haber: '60.10' },
    { cuentaId: 4, debe: '0.00', haber: '20.01' },
    { cuentaId: 5, debe: '7.02', haber: '0.00' },
    { cuentaId: 6, debe: '12.99', haber: '0.00' },
  ];
  const clasificaciones = [
    { cuentaId: 1, grupo: 'ACTIVO' }, { cuentaId: 2, grupo: 'PASIVO' },
    { cuentaId: 3, grupo: 'PATRIMONIO' }, { cuentaId: 4, grupo: 'INGRESO' }, { cuentaId: 5, grupo: 'GASTO' }, { cuentaId: 6, grupo: 'ACTIVO' },
  ] as const;
  it('conserva signos y centavos y no aplica automáticamente el resultado a patrimonio', () => {
    const r = calcularEstadosProvisionales(cuentas, [...clasificaciones]);
    expect(r.grupos).toMatchObject({ ACTIVO: '113.09', PASIVO: '40.00', PATRIMONIO: '60.10', INGRESO: '20.01', GASTO: '7.02' });
    expect(r.resultadoPeriodo).toBe('12.99'); expect(r.diferenciaSinAplicarResultado).toBe('12.99');
  });
  it('rechaza clasificación ausente, duplicada, adicional y fuera de lista', () => {
    expect(() => calcularEstadosProvisionales([], [])).toThrow();
    expect(() => calcularEstadosProvisionales(cuentas, [])).toThrow();
    expect(() => calcularEstadosProvisionales(cuentas, [...clasificaciones, clasificaciones[0]])).toThrow();
    expect(() => calcularEstadosProvisionales(cuentas, [...clasificaciones, { cuentaId: 8, grupo: 'ACTIVO' }])).toThrow();
    expect(() => calcularEstadosProvisionales(cuentas, [{ cuentaId: 1, grupo: 'OTRO' } as never])).toThrow();
  });
  it('rechaza duplicados y entradas monetarias inválidas, y conserva importes extremos', () => {
    expect(() => calcularEstadosProvisionales([...cuentas, cuentas[0]], [...clasificaciones])).toThrow();
    expect(() => calcularEstadosProvisionales([{ ...cuentas[0], debe: '1.001' }], [clasificaciones[0]])).toThrow();
    const r = calcularEstadosProvisionales([{ cuentaId: 1, debe: '9999999999999999.99', haber: '0.01' }, { cuentaId: 2, debe: '0.01', haber: '9999999999999999.99' }], [clasificaciones[0], clasificaciones[1]]);
    expect(r.grupos.ACTIVO).toBe('9999999999999999.98');
    expect(() => calcularEstadosProvisionales([{ cuentaId: 1, debe: '1.00', haber: '0.00' }], [clasificaciones[0]])).toThrow(/no cuadra/);
  });
});

describe('saldos anteriores y movimientos del período', () => {
  const grupos = [{ cuentaId: 1, grupo: 'ACTIVO' }, { cuentaId: 2, grupo: 'PATRIMONIO' }, { cuentaId: 3, grupo: 'INGRESO' }, { cuentaId: 4, grupo: 'GASTO' }] as const;
  const filas = [
    { cuentaId: 1, debeAnterior: '100.00', haberAnterior: '0.00', debePeriodo: '20.00', haberPeriodo: '7.00' },
    { cuentaId: 2, debeAnterior: '0.00', haberAnterior: '100.00', debePeriodo: '0.00', haberPeriodo: '0.00' },
    { cuentaId: 3, debeAnterior: '0.00', haberAnterior: '0.00', debePeriodo: '0.00', haberPeriodo: '20.00' },
    { cuentaId: 4, debeAnterior: '0.00', haberAnterior: '0.00', debePeriodo: '7.00', haberPeriodo: '0.00' },
  ];
  it('separa utilidad de movimientos acumulados sin trasladarla al patrimonio', () => {
    const r = calcularEstadosConPeriodos(filas, [...grupos]);
    expect(r.resultadoPeriodo).toBe('13.00'); expect(r.acumulado.grupos.ACTIVO).toBe('113.00');
    expect(r.acumulado.grupos.PATRIMONIO).toBe('100.00'); expect(r.saldosContrarios).toEqual([]);
  });
  it('falla cerrado ante origen no cuadrado o clasificación ausente', () => {
    expect(() => calcularEstadosConPeriodos([{ ...filas[0], debeAnterior: '99.99' }, ...filas.slice(1)], [...grupos])).toThrow(/no cuadra/);
    expect(() => calcularEstadosConPeriodos(filas, [...grupos].slice(1))).toThrow(/clasificación/);
  });
  it('conserva pérdida y señala saldo contrario', () => {
    const perdida = filas.map(f => ({ ...f })); perdida[0].debePeriodo = '0.00'; perdida[0].haberPeriodo = '7.00'; perdida[2].haberPeriodo = '0.00';
    expect(calcularEstadosConPeriodos(perdida, [...grupos]).resultadoPeriodo).toBe('-7.00');
    const contrario = filas.map(f => ({ ...f })); contrario[0].debeAnterior = '0.00'; contrario[0].haberAnterior = '100.00'; contrario[1].debeAnterior = '100.00'; contrario[1].haberAnterior = '0.00';
    expect(calcularEstadosConPeriodos(contrario, [...grupos]).saldosContrarios).toContain(1);
  });
});
