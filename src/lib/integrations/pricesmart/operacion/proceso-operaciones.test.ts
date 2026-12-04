import { describe, expect, it } from 'vitest';
import { rutaPermitidaOperaciones } from '@/lib/proceso-rol';

// PRICESMART-CIERRE-02B — el proceso de OPERACIONES nunca atiende la API M2M de PriceSmart (lista cerrada del servidor). Vive dentro del módulo porque nombra sus rutas.
describe('CIERRE-02B rutas M2M en el proceso de Operaciones', () => {
  it('ninguna ruta, método ni variante de la API M2M está permitida', () => {
    const base = '/api/integrations/pricesmart/v1/orders';
    for (const [m, p] of [['POST', base], ['GET', base], ['GET', `${base}/PS1`], ['POST', `${base}/PS1`], ['POST', `${base}/PS1/cancellation-requests`], ['GET', `${base}/PS1/cancellation-requests`],
      ['HEAD', `${base}/PS1`], ['OPTIONS', base], ['GET', '/api/integrations/pricesmart'], ['GET', `${base}/`]])
      expect(rutaPermitidaOperaciones(m, p), `${m} ${p}`).toBe(false);
  });
});
