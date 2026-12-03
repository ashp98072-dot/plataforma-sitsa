import { describe, expect, it } from 'vitest';
import { calcularEstadosProvisionales } from './estados-provisionales';

describe('estados provisionales con clasificación explícita', () => {
  const cuentas = [
    { cuentaId: 1, debe: '100.10', haber: '0.00' },
    { cuentaId: 2, debe: '0.00', haber: '40.00' },
    { cuentaId: 3, debe: '0.00', haber: '60.10' },
    { cuentaId: 4, debe: '0.00', haber: '20.01' },
    { cuentaId: 5, debe: '7.02', haber: '0.00' },
  ];
  const clasificaciones = [
    { cuentaId: 1, grupo: 'ACTIVO' }, { cuentaId: 2, grupo: 'PASIVO' },
    { cuentaId: 3, grupo: 'PATRIMONIO' }, { cuentaId: 4, grupo: 'INGRESO' }, { cuentaId: 5, grupo: 'GASTO' },
  ] as const;
  it('conserva signos y centavos y no aplica automáticamente el resultado a patrimonio', () => {
    const r = calcularEstadosProvisionales(cuentas, [...clasificaciones]);
    expect(r.grupos).toMatchObject({ ACTIVO: '100.10', PASIVO: '40.00', PATRIMONIO: '60.10', INGRESO: '20.01', GASTO: '7.02' });
    expect(r.resultadoPeriodo).toBe('12.99'); expect(r.diferenciaSinAplicarResultado).toBe('0.00');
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
    const r = calcularEstadosProvisionales([{ cuentaId: 1, debe: '9999999999999999.99', haber: '0.01' }], [clasificaciones[0]]);
    expect(r.grupos.ACTIVO).toBe('9999999999999999.98');
  });
});
