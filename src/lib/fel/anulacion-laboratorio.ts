/**
 * Servicio de anulación fiscal SIMULADO para el entorno aislado de pruebas (MIL-ACEL-08 §2). Solo lo registra `src/instrumentation.ts` cuando NODE_ENV≠production Y
 * FEL_ANULACION_SIMULADA=LABORATORIO; en producción la ruta de anulación fiscal sigue respondiendo 503. Usa el MockFelProvider (sin red, sin credenciales).
 * Escenario determinista por referencia: «99999999-…» → respuesta INCIERTA; cualquier otra → ANULA. El «certificador» simulado conoce los documentos sembrados en el laboratorio.
 */
import { createHash } from "node:crypto";
import { MockFelProvider } from "./providers/mock";
import { crearServicioFel } from "./servicio";

export function servicioAnulacionSimulado() {
  const mock: MockFelProvider = new MockFelProvider({
    anular: (referencia) => {
      if (!mock.remoto.has(referencia)) {
        const hex = createHash("sha256").update(referencia).digest("hex");
        mock.remoto.set(referencia, { estado: "CERTIFICADO", identidad: { autorizacion: `MOCK-${hex.slice(0, 32).toUpperCase()}`, serie: "MOCK", numero: String(parseInt(hex.slice(0, 7), 16) % 100000000), fechaCertificacion: "2026-12-14T12:00:00.000Z" } });
      }
      return referencia.startsWith("99999999-") ? "INCIERTO" : "ANULA";
    },
  });
  return crearServicioFel({ proveedores: n => (n === mock.nombre ? mock : null) });
}
