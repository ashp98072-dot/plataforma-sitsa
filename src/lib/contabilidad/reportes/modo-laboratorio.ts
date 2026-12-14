/** El laboratorio sint?tico jam?s se habilita en procesos de producci?n. */
export function modoLaboratorioSintetico(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.MIL06_ESTADOS_LAB === 'si';
}
