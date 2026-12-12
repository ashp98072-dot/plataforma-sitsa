import { createHash } from 'node:crypto';
// Contrato de laboratorio; no autentica, autoriza ni expone rutas.
const formas = Object.freeze({ BIEN_ACEPTADO: ['cantidad', 'unidad'], BIEN_RECHAZADO: ['cantidad', 'unidad', 'motivo'], SERVICIO_PERIODO: ['desde', 'hasta'], SERVICIO_AVANCE: ['avance'], SERVICIO_RECHAZADO: ['alcance', 'motivo'] });
const invalido = () => { throw Error('ENTRADA_INVALIDA'); };
const texto = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max ? v.trim().normalize('NFC') : invalido();
function fecha(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v < '1000-01-01' || v > '9999-12-31') return invalido();
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.valueOf()) || d.toISOString().slice(0, 10) !== v) return invalido();
  return v;
}
function decimal(v) {
  if (typeof v !== 'string' || !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/.test(v)) return invalido();
  const [entero, fraccion = ''] = v.split('.');
  const result = `${entero}.${fraccion.padEnd(4, '0')}`;
  if (!/[1-9]/.test(result)) return invalido();
  return result;
}
export function validarHecho(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) return invalido();
  if (typeof input.tipo !== 'string' || !Object.hasOwn(formas, input.tipo)) return invalido();
  const permitidos = ['tipo', 'receptor', 'observaciones', ...formas[input.tipo]];
  if (Object.keys(input).some(k => !permitidos.includes(k))) return invalido();
  const r = { tipo: input.tipo, receptor: texto(input.receptor, 200), observaciones: input.observaciones == null ? null : texto(input.observaciones, 1000) };
  for (const k of formas[input.tipo]) r[k] = k === 'cantidad' ? decimal(input[k]) : k === 'desde' || k === 'hasta' ? fecha(input[k]) : texto(input[k], k === 'unidad' ? 50 : 1000);
  if (r.desde && r.desde > r.hasta) return invalido();
  return r;
}
export function canonico(input, ambito) {
  const h = validarHecho(input);
  for (const k of ['empresa', 'requerimiento', 'linea', 'actor', 'version']) if (!Number.isSafeInteger(ambito[k]) || ambito[k] < 1 || ambito[k] > 2147483647) return invalido();
  return JSON.stringify({ formato: 1, empresa: ambito.empresa, requerimiento: ambito.requerimiento, linea: ambito.linea, actor: ambito.actor, version: ambito.version, hecho: h });
}
export const huella = (input, ambito) => createHash('sha256').update(canonico(input, ambito), 'utf8').digest('hex');
