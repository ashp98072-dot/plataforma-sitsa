/**
 * Servicio de RECUPERACIÓN de certificación SIMULADO para el entorno aislado de pruebas (MIL-ACEL-CIERRE-02). Solo lo registra `src/instrumentation.ts` con NODE_ENV≠production
 * y FEL_ANULACION_SIMULADA=LABORATORIO (la misma bandera del certificador simulado); sin ella la ruta de recuperación responde 503. MockFelProvider: sin red ni credenciales.
 * Escenario determinista: certifica siempre (el rechazo definitivo y la incertidumbre se prueban con el servicio inyectado en las pruebas de la orquestación).
 */
import { MockFelProvider } from "./providers/mock";
import { crearServicioFel } from "./servicio";

export function servicioRecuperacionSimulado() {
  const mock = new MockFelProvider({ certificar: "CERTIFICA" });
  return crearServicioFel({ proveedores: n => (n === mock.nombre ? mock : null) });
}
