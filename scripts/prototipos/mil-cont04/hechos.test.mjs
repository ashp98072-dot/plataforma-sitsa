import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarHecho, huella } from './hechos.mjs';
const bien = { tipo: 'BIEN_ACEPTADO', receptor: ' Receptor ', cantidad: '1.25', unidad: 'kg' };
const ambito = { empresa: 1, requerimiento: 2, linea: 3, actor: 4, version: 1 };
test('decimales y opcionales equivalentes producen igual huella', () => {
  assert.equal(huella(bien, ambito), huella({ unidad: 'kg', cantidad: '1.2500', receptor: 'Receptor', observaciones: null, tipo: 'BIEN_ACEPTADO' }, ambito));
  assert.notEqual(huella(bien, ambito), huella({ ...bien, cantidad: '1.2501' }, ambito));
  assert.notEqual(huella(bien, ambito), huella(bien, { ...ambito, version: 2 }));
});
test('lista permitida rechaza prototipos, tipos extraños y campos de actor', () => {
  for (const x of [null, [], {}, { ...bien, tipo: 'toString' }, { ...bien, tipo: 1 }, { ...bien, actor: 1 }, { ...bien, version: 1 }, { ...bien, observaciones: false }]) assert.throws(() => validarHecho(x));
});
test('límites decimales, longitud y entradas malformadas', () => {
  for (const cantidad of [1, '0', '1.00001', '01', '-1', '100000000000000', '1e3']) assert.throws(() => validarHecho({ ...bien, cantidad }));
  assert.equal(validarHecho({ ...bien, cantidad: '99999999999999.9999' }).cantidad, '99999999999999.9999');
  assert.throws(() => validarHecho({ ...bien, receptor: 'x'.repeat(201) }));
});
test('rechazo de bien y servicio requiere motivo y alcance', () => {
  assert.throws(() => validarHecho({ ...bien, tipo: 'BIEN_RECHAZADO' }));
  const s = { tipo: 'SERVICIO_RECHAZADO', receptor: 'a', alcance: 'mantenimiento', motivo: 'incompleto' };
  assert.equal(validarHecho(s).tipo, 'SERVICIO_RECHAZADO');
  assert.throws(() => validarHecho({ ...s, alcance: '' }));
  assert.throws(() => validarHecho({ ...s, motivo: null }));
});
test('fechas válidas en límites MariaDB y rechazo de fechas inexistentes', () => {
  const s = { tipo: 'SERVICIO_PERIODO', receptor: 'a', desde: '1000-01-01', hasta: '9999-12-31' };
  assert.equal(validarHecho(s).hasta, '9999-12-31');
  for (const desde of ['0999-12-31', '0000-01-01', '2026-02-30', '10000-01-01', 1]) assert.throws(() => validarHecho({ ...s, desde }));
  assert.throws(() => validarHecho({ ...s, desde: '2027-01-01', hasta: '2026-01-01' }));
});
test('hash requiere versiones y contexto estrictos', () => {
  for (const version of [0, -1, 1.5, '1', 2147483648, null]) assert.throws(() => huella(bien, { ...ambito, version }));
});
