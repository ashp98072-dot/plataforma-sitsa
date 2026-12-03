import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarHecho } from './hechos.mjs';

const bien = { tipo: 'BIEN_ACEPTADO', receptor: 'Receptor declarado', cantidad: '1.2500', unidad: 'kg' };
test('acepta cantidad exacta y conserva identidad declarada', () => assert.deepEqual(validarHecho(bien), bien));
test('rechaza actor y fecha suministrados por el cliente', () => {
  for (const extra of [{ usuarioId: 1 }, { registradoEn: '2026-01-01' }, { empresaId: 2 }]) assert.throws(() => validarHecho({ ...bien, ...extra }));
});
test('no supone cantidad, unidad ni acepta decimales imprecisos', () => {
  for (const entrada of [{ ...bien, cantidad: 1 }, { ...bien, cantidad: '0' }, { ...bien, unidad: '' }, { ...bien, cantidad: '1.00001' }]) assert.throws(() => validarHecho(entrada));
});
test('rechazo requiere motivo y no es aceptación', () => {
  assert.throws(() => validarHecho({ ...bien, tipo: 'BIEN_RECHAZADO' }));
  assert.equal(validarHecho({ ...bien, tipo: 'BIEN_RECHAZADO', motivo: 'Dañado' }).tipo, 'BIEN_RECHAZADO');
});
test('servicio por periodo exige fechas reales y ordenadas', () => {
  const s = { tipo: 'SERVICIO_PERIODO', receptor: 'Verificador', desde: '2026-02-01', hasta: '2026-02-28' };
  assert.equal(validarHecho(s).hasta, '2026-02-28');
  assert.throws(() => validarHecho({ ...s, hasta: '2026-02-30' }));
  assert.throws(() => validarHecho({ ...s, desde: '2026-03-01' }));
});
test('avance declarado no habilita porcentaje ni importe', () => {
  const s = { tipo: 'SERVICIO_AVANCE', receptor: 'Verificador', avance: 'Inspección completada' };
  assert.equal(validarHecho(s).avance, s.avance);
  assert.throws(() => validarHecho({ ...s, porcentaje: 50 }));
});
