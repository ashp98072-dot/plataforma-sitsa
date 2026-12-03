// Prototipo aislado para examinar forma de datos. No autentica, persiste ni autoriza.
export function validarHecho(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('ENTRADA_INVALIDA');
  const comunes = ['tipo', 'receptor', 'observaciones'];
  const campos = {
    BIEN_ACEPTADO: [...comunes, 'cantidad', 'unidad'],
    BIEN_RECHAZADO: [...comunes, 'cantidad', 'unidad', 'motivo'],
    SERVICIO_PERIODO: [...comunes, 'desde', 'hasta'],
    SERVICIO_AVANCE: [...comunes, 'avance'],
  }[input.tipo];
  if (!campos || Object.keys(input).some(k => !campos.includes(k))) throw Error('ENTRADA_INVALIDA');
  const texto = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  if (!texto(input.receptor, 200) || (input.observaciones != null && !texto(input.observaciones, 1000))) throw Error('ENTRADA_INVALIDA');
  if (input.tipo.startsWith('BIEN_')) {
    if (typeof input.cantidad !== 'string' || !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/.test(input.cantidad) || !/[1-9]/.test(input.cantidad) || !texto(input.unidad, 50)) throw Error('ENTRADA_INVALIDA');
    if (input.tipo === 'BIEN_RECHAZADO' && !texto(input.motivo, 1000)) throw Error('ENTRADA_INVALIDA');
  } else if (input.tipo === 'SERVICIO_AVANCE') {
    if (!texto(input.avance, 1000)) throw Error('ENTRADA_INVALIDA');
  } else {
    const fecha = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
    if (!fecha(input.desde) || !fecha(input.hasta) || input.desde > input.hasta) throw Error('ENTRADA_INVALIDA');
  }
  return Object.fromEntries(campos.filter(k => input[k] !== undefined).map(k => [k, typeof input[k] === 'string' ? input[k].trim() : input[k]]));
}
