import { describe, expect, it } from 'vitest';
import { distribuirCobroCuotas } from './distribucion-cuotas';

describe('distribución sintética de cuotas', () => {
  const cuotas = [
    { id: 3, vencimiento: '2027-03-01', saldo: '400.00' },
    { id: 1, vencimiento: '2027-01-01', saldo: '400.00' },
    { id: 2, vencimiento: '2027-02-01', saldo: '400.00' },
  ];
  it('distribuye Q550 por vencimiento sin alterar las cuotas', () => {
    expect(distribuirCobroCuotas(cuotas, '550.00', 'VENCIMIENTO')).toEqual([{ cuotaId: 1, monto: '400.00' }, { cuotaId: 2, monto: '150.00' }]);
    expect(cuotas[0].id).toBe(3);
  });
  it('respeta el orden configurado y los saldos parciales', () => {
    expect(distribuirCobroCuotas([{ ...cuotas[0], saldo: '0.01' }, cuotas[1]], '400.01', 'ORDEN_INDICADO')).toEqual([{ cuotaId: 3, monto: '0.01' }, { cuotaId: 1, monto: '400.00' }]);
  });
  it('rechaza exceso, duplicados, fechas y montos inválidos', () => {
    expect(() => distribuirCobroCuotas(cuotas, '1200.01', 'VENCIMIENTO')).toThrow();
    expect(() => distribuirCobroCuotas([cuotas[0], cuotas[0]], '1', 'VENCIMIENTO')).toThrow();
    expect(() => distribuirCobroCuotas([{ ...cuotas[0], vencimiento: '2027-02-30' }], '1', 'VENCIMIENTO')).toThrow();
    expect(() => distribuirCobroCuotas(cuotas, '1.001', 'VENCIMIENTO')).toThrow();
  });
});
