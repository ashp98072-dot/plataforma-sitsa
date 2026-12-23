/**
 * Punto de inyección del servicio de RECUPERACIÓN de certificación (MIL-ACEL-CIERRE-02). Facturación NO importa el módulo FEL (guarda FEL-2A): solo `src/instrumentation.ts`
 * (NODE_ENV≠production y FEL_ANULACION_SIMULADA=LABORATORIO) registra aquí el servicio SIMULADO. Sin registro la ruta responde 503. Mismo patrón que servicio-anulacion-fiscal.
 */
import type { ServicioRecuperacionFel } from "./recuperacion-certificacion-lab";

const CLAVE = "__novalvionServicioRecuperacionCertificacion";
type Global = typeof globalThis & { [CLAVE]?: ServicioRecuperacionFel | null };
export const registrarServicioRecuperacionCertificacion = (s: ServicioRecuperacionFel | null) => { (globalThis as Global)[CLAVE] = s; };
export const servicioRecuperacionCertificacion = (): ServicioRecuperacionFel | null => (globalThis as Global)[CLAVE] ?? null;
