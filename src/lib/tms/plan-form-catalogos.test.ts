import { describe, expect, it } from 'vitest';
import { estadoTrasCarga, puedeGuardarConCatalogos } from './plan-form-catalogos';
import { errorHoraCargaFaltante, horaCargaInicial, MSG_HORA_CARGA_FALTANTE, cambioHoraCarga } from './plan-form-cambios';

describe('PS-H12B estado de carga de catálogos', () => {
  it('con todas las respuestas correctas el formulario queda «listo»', () => {
    expect(estadoTrasCarga({ red: false, respuestas: [{ status: 200 }, { status: 200 }, { status: 200 }, { status: 200 }] })).toBe('listo');
  });
  it('401/403/404 es «este rol no tiene ese catálogo» (comportamiento previo: lista vacía), NO una falla', () => {
    expect(estadoTrasCarga({ red: false, respuestas: [{ status: 200 }, { status: 200 }, { status: 403 }, { status: 404 }] })).toBe('listo');
  });
  it('un 5xx o un error de red deja el estado en «error» (las listas pueden estar incompletas por una falla)', () => {
    expect(estadoTrasCarga({ red: false, respuestas: [{ status: 200 }, { status: 500 }, { status: 200 }, { status: 200 }] })).toBe('error');
    expect(estadoTrasCarga({ red: false, respuestas: [{ status: 503 }] })).toBe('error');
    expect(estadoTrasCarga({ red: true, respuestas: [] })).toBe('error');
  });
  it('solo se puede guardar cuando los catálogos están completos (ni cargando ni con error)', () => {
    expect(puedeGuardarConCatalogos('listo')).toBe(true);
    expect(puedeGuardarConCatalogos('cargando')).toBe(false);
    expect(puedeGuardarConCatalogos('error')).toBe(false);
  });
});

describe('PS-H12A hora de carga: nunca se inventa una hora para un viaje que no la tiene', () => {
  it('viaje NUEVO: conserva la sugerencia histórica 08:00 (regla general del TMS, sin cambios)', () => {
    expect(horaCargaInicial(null)).toBe('08:00'); expect(horaCargaInicial(undefined)).toBe('08:00');
  });
  it('viaje existente CON hora: se muestra la guardada; SIN hora (solicitud de cliente): queda vacía', () => {
    expect(horaCargaInicial({ hora_carga: '06:30:00' })).toBe('06:30');
    expect(horaCargaInicial({ hora_carga: null })).toBe(''); expect(horaCargaInicial({ hora_carga: '' })).toBe(''); expect(horaCargaInicial({})).toBe('');
  });
  it('guardar un viaje existente sin hora exige elegirla; con hora (guardada o elegida) o en alta nueva no estorba', () => {
    expect(errorHoraCargaFaltante(true, null, '')).toBe(MSG_HORA_CARGA_FALTANTE);
    expect(errorHoraCargaFaltante(true, undefined, '  ')).toBe(MSG_HORA_CARGA_FALTANTE);
    expect(errorHoraCargaFaltante(true, null, '09:15')).toBeNull();
    expect(errorHoraCargaFaltante(true, '06:30:00', '')).toBeNull();   // ya tenía hora: el PATCH no la toca (cambioHoraCarga ignora el vacío)
    expect(errorHoraCargaFaltante(false, null, '')).toBeNull();
  });
  it('REGRESIÓN H12A: con el formulario vacío NO se persiste ninguna hora; solo viaja la hora que el operador eligió', () => {
    expect(cambioHoraCarga(null, '')).toBeUndefined();
    expect(cambioHoraCarga(null, '08:00')).toBe('08:00');   // si el operador elige 08:00 a propósito, sí se guarda
  });
});
