import { describe, expect, it } from 'vitest';
import { DIRECTORIO_INDICADOR, leerIndicadorRestauracion, sigueLibre } from './indicador-restauracion';
import { arbolBase, fsSimulado, RUTA_INDICADOR, type Nodo } from '../__tests__/fs-indicador';

// PRICESMART-CIERRE-02 — el indicador de restauración: SOLO un indicador positivo de root habilita escrituras; todo lo demás falla cerrado.
const con = (patch: Record<string, Nodo | undefined>, contenido?: string) => { const a = arbolBase(contenido); for (const [k, v] of Object.entries(patch)) { if (v) a[k] = v; else delete a[k]; } return fsSimulado(a); };

describe('CIERRE-02 indicador de restauración (fallo cerrado)', () => {
  it('LIBRE y EN_CURSO de root, con formato exacto, se leen con su generación; el descriptor siempre se cierra', () => {
    const fs = con({}); expect(leerIndicadorRestauracion(fs)).toEqual({ estado: 'LIBRE', generacion: 7 }); expect(fs.abiertos()).toBe(0);
    expect(leerIndicadorRestauracion(con({}, 'ESTADO=EN_CURSO\nGENERACION=8\n'))).toEqual({ estado: 'EN_CURSO', generacion: 8 });
    expect(leerIndicadorRestauracion(con({}, 'ESTADO=LIBRE\nGENERACION=9'))).toEqual({ estado: 'LIBRE', generacion: 9 });   // sin salto final
  });
  it('AUSENCIA: sin indicador o sin directorio → INCIERTO (un directorio vacío no prueba nada)', () => {
    expect(leerIndicadorRestauracion(con({ [RUTA_INDICADOR]: undefined }))).toMatchObject({ estado: 'INCIERTO', motivo: 'INDICADOR_AUSENTE' });
    expect(leerIndicadorRestauracion(con({ [DIRECTORIO_INDICADOR]: undefined }))).toMatchObject({ estado: 'INCIERTO', motivo: 'DIRECTORIO_AUSENTE' });
  });
  it('SUSTITUCIÓN: directorio (o cualquier antecesor) enlace, ajeno a root o escribible por grupo/otros → INCIERTO', () => {
    for (const [ruta, nodo] of [[DIRECTORIO_INDICADOR, { tipo: 'link' }], [DIRECTORIO_INDICADOR, { tipo: 'dir', uid: 1000 }], [DIRECTORIO_INDICADOR, { tipo: 'dir', mode: 0o777 }],
      [DIRECTORIO_INDICADOR, { tipo: 'dir', mode: 0o775 }], ['/var/lib', { tipo: 'dir', mode: 0o1777 }], ['/var', { tipo: 'link' }], ['/', { tipo: 'dir', uid: 1000 }], [DIRECTORIO_INDICADOR, { tipo: 'file' }]] as const)
      expect(leerIndicadorRestauracion(con({ [ruta]: nodo as Nodo })).estado, `${ruta} ${JSON.stringify(nodo)}`).toBe('INCIERTO');
  });
  it('ARCHIVO no protegido: enlace simbólico, de otro dueño, escribible por grupo/otros, con varios enlaces duros, FIFO, vacío o enorme → INCIERTO', () => {
    for (const nodo of [{ tipo: 'link' }, { tipo: 'file', uid: 1001, contenido: 'ESTADO=LIBRE\nGENERACION=1\n' }, { tipo: 'file', mode: 0o664, contenido: 'ESTADO=LIBRE\nGENERACION=1\n' },
      { tipo: 'file', mode: 0o646, contenido: 'ESTADO=LIBRE\nGENERACION=1\n' }, { tipo: 'file', nlink: 2, contenido: 'ESTADO=LIBRE\nGENERACION=1\n' }, { tipo: 'fifo' },
      { tipo: 'file', contenido: '' }, { tipo: 'file', contenido: 'x'.repeat(300) }] as Nodo[])
      expect(leerIndicadorRestauracion(con({ [RUTA_INDICADOR]: nodo })).estado, JSON.stringify(nodo)).toBe('INCIERTO');
  });
  it('INCONSISTENCIA o estado desconocido: formato distinto, estado desconocido, campos extra, lectura incompleta → INCIERTO', () => {
    for (const c of ['ESTADO=libre\nGENERACION=1\n', 'ESTADO=DESCONOCIDO\nGENERACION=1\n', 'GENERACION=1\nESTADO=LIBRE\n', 'ESTADO=LIBRE\n', 'ESTADO=LIBRE\nGENERACION=-1\n',
      'ESTADO=LIBRE\nGENERACION=1\nEXTRA=1\n', 'ESTADO=LIBRE \nGENERACION=1\n', 'ESTADO=LIBRE\r\nGENERACION=1\r\n'])
      expect(leerIndicadorRestauracion(con({}, c)).estado, JSON.stringify(c)).toBe('INCIERTO');
    expect(leerIndicadorRestauracion(con({ [RUTA_INDICADOR]: { tipo: 'file', contenido: 'ESTADO=LIBRE\nGENERACION=1\n', tamanoDeclarado: 40 } }))).toMatchObject({ estado: 'INCIERTO', motivo: 'INDICADOR_INCONSISTENTE' });
  });
  it('fuera de Linux no hay garantías de propietario: INCIERTO; una ruta alternativa no normalizada o relativa: INCIERTO', () => {
    expect(leerIndicadorRestauracion(fsSimulado(arbolBase(), 'win32'))).toMatchObject({ estado: 'INCIERTO', motivo: 'PLATAFORMA' });
    expect(leerIndicadorRestauracion(con({}), 'var/lib/x')).toMatchObject({ estado: 'INCIERTO', motivo: 'RUTA' });
    expect(leerIndicadorRestauracion(con({}), '/var/lib/../lib/pricesmart-sandbox-estado')).toMatchObject({ estado: 'INCIERTO', motivo: 'RUTA' });
  });
  it('sigueLibre exige LIBRE con la MISMA generación (una restauración entre la comprobación y la confirmación lo invalida)', () => {
    expect(sigueLibre(7, con({}))).toBe(true);
    expect(sigueLibre(6, con({}))).toBe(false);
    expect(sigueLibre(7, con({}, 'ESTADO=EN_CURSO\nGENERACION=8\n'))).toBe(false);
    expect(sigueLibre(7, con({ [RUTA_INDICADOR]: undefined }))).toBe(false);
  });
});
