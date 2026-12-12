import { describe, expect, it } from 'vitest';
import { decidirCambioFiscal, type AutoridadFiscal } from './autoridad-fiscal-reglas';

const autoridad: AutoridadFiscal = { usuarioId: 1, activa: true, usuarioActivo: true, miembroEmpresa: true };
describe('reglas de autoridad fiscal', () => {
  it.each(['otra', '', null, undefined, {}, 1])('deniega la acción desconocida %s', (accion) => {
    expect(decidirCambioFiscal(1, 2, accion, [autoridad], true)).toEqual({ permitido: false, motivo: 'ACCION_INVALIDA' });
  });
  it('exige autoridad activa y pertenencia sin privilegio implícito', () => {
    expect(decidirCambioFiscal(1, 2, 'conceder_consulta', [{ ...autoridad, miembroEmpresa: false }], true)).toEqual({ permitido: false, motivo: 'ACTOR_NO_AUTORIZADO' });
    expect(decidirCambioFiscal(3, 2, 'conceder_consulta', [autoridad], true)).toEqual({ permitido: false, motivo: 'ACTOR_NO_AUTORIZADO' });
  });
  it('impide concederse acceso o autoridad, pero permite revocarse consulta', () => {
    expect(decidirCambioFiscal(1, 1, 'conceder_consulta', [autoridad], true)).toEqual({ permitido: false, motivo: 'AUTOASIGNACION' });
    expect(decidirCambioFiscal(1, 1, 'designar_autoridad', [autoridad], true)).toEqual({ permitido: false, motivo: 'AUTOASIGNACION' });
    expect(decidirCambioFiscal(1, 1, 'revocar_consulta', [autoridad], true)).toEqual({ permitido: true });
    expect(decidirCambioFiscal(1, 2, 'designar_autoridad', [autoridad], true)).toEqual({ permitido: false, motivo: 'REQUIERE_GERENCIA' });
  });
  it('evita revocar la última autoridad válida, aun si hay otra inactiva', () => {
    const otra = { ...autoridad, usuarioId: 2, usuarioActivo: false };
    expect(decidirCambioFiscal(1, 1, 'revocar_autoridad', [autoridad, otra], true)).toEqual({ permitido: false, motivo: 'ULTIMA_AUTORIDAD' });
    expect(decidirCambioFiscal(1, 1, 'revocar_autoridad', [autoridad, { ...otra, usuarioActivo: true }], true)).toEqual({ permitido: true });
    expect(decidirCambioFiscal(1, 2, 'revocar_autoridad', [autoridad, otra], false)).toEqual({ permitido: true });
  });
});
