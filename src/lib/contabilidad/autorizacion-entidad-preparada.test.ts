import { describe, expect, it } from 'vitest';
import { autorizacionFiscalPreparada } from './autorizacion-entidad-preparada';

describe('autorización fiscal preparada, sin conexión productiva', () => {
  const ambito = { empresaId: 1, entidadId: 2, usuarioId: 3 };
  it('deniega sin fuente o ante fallo, revocación y falta de ratificación', async () => {
    expect(await autorizacionFiscalPreparada(ambito)).toBe(false);
    expect(await autorizacionFiscalPreparada(ambito, async () => { throw Error('fallo'); })).toBe(false);
    expect(await autorizacionFiscalPreparada(ambito, async () => ({ ...ambito, vigente: false, ratificada: true }))).toBe(false);
    expect(await autorizacionFiscalPreparada(ambito, async () => ({ ...ambito, vigente: true, ratificada: false }))).toBe(false);
  });
  it('acepta únicamente evidencia ratificada y vigente del ámbito exacto', async () => {
    expect(await autorizacionFiscalPreparada(ambito, async () => ({ ...ambito, vigente: true, ratificada: true }))).toBe(true);
    for (const cambio of [{ empresaId: 4 }, { entidadId: 4 }, { usuarioId: 4 }]) {
      expect(await autorizacionFiscalPreparada(ambito, async () => ({ ...ambito, ...cambio, vigente: true, ratificada: true }))).toBe(false);
    }
  });
});
