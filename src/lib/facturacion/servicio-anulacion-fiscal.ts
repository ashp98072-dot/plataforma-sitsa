/**
 * Punto de inyección del servicio de anulación fiscal (MIL-ACEL-07 §2). Facturación NO importa el módulo FEL (guarda FEL-2A): solo el arranque del ENTORNO DE PRUEBAS
 * (`src/instrumentation.ts`, con NODE_ENV≠production y FEL_ANULACION_SIMULADA=LABORATORIO) registra aquí un servicio simulado con el contrato estructural `ServicioAnulacionFiscal`.
 * Sin registro la anulación fiscal NO está disponible (la ruta responde 503) y una factura certificada no puede anularse. Se guarda en globalThis porque Next puede instanciar el módulo
 * por separado en instrumentación y en rutas.
 */
import type { ServicioAnulacionFiscal } from "./anulacion-fiscal-solicitada";

const CLAVE = "__novalvionServicioAnulacionFiscal";
type Global = typeof globalThis & { [CLAVE]?: ServicioAnulacionFiscal | null };
export const registrarServicioAnulacionFiscal = (s: ServicioAnulacionFiscal | null) => { (globalThis as Global)[CLAVE] = s; };
export const servicioAnulacionFiscal = (): ServicioAnulacionFiscal | null => (globalThis as Global)[CLAVE] ?? null;
