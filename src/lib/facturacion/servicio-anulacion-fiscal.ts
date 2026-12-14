/**
 * Punto de inyección del servicio de anulación fiscal (MIL-ACEL-07 §2). Facturación NO importa el módulo FEL (guarda FEL-2A): quien configure el laboratorio registra aquí un servicio
 * con el contrato estructural `ServicioAnulacionFiscal`. Sin registro la anulación fiscal NO está disponible (la ruta responde 503) y una factura certificada no puede anularse.
 */
import type { ServicioAnulacionFiscal } from "./anulacion-fiscal-solicitada";

let servicio: ServicioAnulacionFiscal | null = null;
export const registrarServicioAnulacionFiscal = (s: ServicioAnulacionFiscal | null) => { servicio = s; };
export const servicioAnulacionFiscal = (): ServicioAnulacionFiscal | null => servicio;
