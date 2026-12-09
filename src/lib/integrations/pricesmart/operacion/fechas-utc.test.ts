import { afterEach, describe, expect, it } from 'vitest';
import { iso, utcIso } from './fechas-utc';

// PS-H14 — desfase de +6 h: 14:33 UTC se mostraba como 20:33 en un servidor en America/Guatemala.
const TZ_ORIGINAL = process.env.TZ;
afterEach(() => { if (TZ_ORIGINAL === undefined) delete process.env.TZ; else process.env.TZ = TZ_ORIGINAL; });

/** Lo que hacía mysql2 con `timezone: 'local'` y un DATETIME: construir un Date con las partes del reloj en la zona LOCAL del proceso. */
const comoLoLeiaElControlador = (y: number, mo: number, d: number, h: number, mi: number, s: number) => new Date(y, mo - 1, d, h, mi, s);

describe('PS-H14 fechas UTC de PriceSmart', () => {
  it('REPRODUCE la causa: con TZ=America/Guatemala el controlador desplazaba el reloj UTC +6 h (14:33 → 20:33)', () => {
    process.env.TZ = 'America/Guatemala';
    expect(comoLoLeiaElControlador(2026, 12, 7, 14, 33, 0).toISOString()).toBe('2026-12-07T20:33:00.000Z');   // el defecto observado
    process.env.TZ = 'UTC';
    expect(comoLoLeiaElControlador(2026, 12, 7, 14, 33, 0).toISOString()).toBe('2026-12-07T14:33:00.000Z');    // en UTC (CI) no se notaba
  });
  it.each(['UTC', 'America/Guatemala', 'America/Costa_Rica', 'America/New_York', 'Asia/Tokyo', 'Pacific/Kiritimati'])('el texto formateado por SQL da el MISMO instante con TZ=%s (sin restas arbitrarias)', (zona) => {
    process.env.TZ = zona;
    expect(iso('2026-12-07T14:33:00.250000Z')).toBe('2026-12-07T14:33:00.250Z');
    expect(iso('2026-12-07T14:35:09.000000Z')).toBe('2026-12-07T14:35:09.000Z');
  });
  it('un Date (consulta sin formatear en SQL) o un texto de otra forma se RECHAZA: nunca se muestra una hora equivocada', () => {
    process.env.TZ = 'America/Guatemala';
    expect(() => iso(comoLoLeiaElControlador(2026, 12, 7, 14, 33, 0))).toThrow(/PS-H14/);
    expect(() => iso('2026-12-07 14:33:00.000000')).toThrow(/PS-H14/);   // sin zona: ambiguo
    expect(() => iso('2026-12-07T14:33:00Z')).toThrow(/PS-H14/);
    expect(() => iso('2026-13-45T99:99:99.000000Z')).toThrow(/no válida|PS-H14/);
    expect(iso(null)).toBeNull(); expect(iso(undefined)).toBeNull();
  });
  it('utcIso arma el DATE_FORMAT en UTC con alias <columna>_iso y rechaza nombres que no sean una columna simple', () => {
    expect(utcIso('l.cancellation_requested_at')).toBe("DATE_FORMAT(l.cancellation_requested_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS cancellation_requested_at_iso");
    expect(utcIso('ack_at')).toBe("DATE_FORMAT(ack_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS ack_at_iso");
    for (const malo of ['a; DROP TABLE x', "a'b", 'a.b.c', '1abc', '']) expect(() => utcIso(malo)).toThrow();
  });
});
