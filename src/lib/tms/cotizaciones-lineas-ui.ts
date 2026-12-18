/** Helpers de la pantalla de cotizaciones (extraídos de la página: una página de Next solo puede exportar `default`). Sin cambio de comportamiento. */
export type LineaForm = { origenTexto: string; destinoTexto: string; unidadDescripcion: string; tarifaCotizada: string; usarUnidadAnterior: boolean };

export function resolverUnidadAnterior(principal: string, lineas: LineaForm[], indice: number): string {
  if (indice === 0) return principal;
  const anterior = lineas[indice - 1];
  return anterior.usarUnidadAnterior ? resolverUnidadAnterior(principal, lineas, indice - 1) : anterior.unidadDescripcion;
}
