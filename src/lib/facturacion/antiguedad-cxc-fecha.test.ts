import { expect, it } from 'vitest';
import { listarAntiguedadCxc } from './antiguedad-cxc';

it.each(['2026-99-99', '2026-02-30', 'fecha'])('rechaza una fecha de corte inválida %s antes de consultar', async (fecha) => {
  await expect(listarAntiguedadCxc(1, {}, fecha)).rejects.toMatchObject({ codigo: 'CORTE_INVALIDO', status: 400 });
});
