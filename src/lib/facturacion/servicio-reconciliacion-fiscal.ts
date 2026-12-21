/**
 * Punto de inyección de la reconciliación fiscal SIMULADA (MIL-CONSOL-11, D11/D12). Facturación NO importa el módulo FEL: solo el arranque del ENTORNO DE PRUEBAS (`src/instrumentation.ts`, con NODE_ENV≠production
 * y FEL_ANULACION_SIMULADA=LABORATORIO) registra aquí un servicio con el contrato estructural `ServicioReconciliacionFiscal`. Sin registro las rutas responden 503. Nunca habla con INFILE.
 */
export type ActorReconciliacion = { empresaId: number; usuarioId: number; usuario: string };
export type ServicioReconciliacionFiscal = {
  ejecutar(actor: ActorReconciliacion, o: { limite?: unknown; entidadId?: number | null }): Promise<unknown>;
  historial(empresaId: number, o: { entidadId?: number | null }): Promise<unknown>;
  inciertos(empresaId: number, entidadId?: number | null): Promise<unknown>;
  programa(empresaId: number): Promise<unknown>;
  guardarPrograma(actor: ActorReconciliacion, d: { intervaloMinutos: unknown; limite?: unknown; habilitado: unknown }): Promise<unknown>;
  ejecutarSiCorresponde(actor: ActorReconciliacion): Promise<unknown>;
  numeracion(empresaId: number, entidadId: number): Promise<unknown>;
};
const CLAVE = "__novalvionServicioReconciliacionFiscal";
type Global = typeof globalThis & { [CLAVE]?: ServicioReconciliacionFiscal | null };
export const registrarServicioReconciliacionFiscal = (s: ServicioReconciliacionFiscal | null) => { (globalThis as Global)[CLAVE] = s; };
export const servicioReconciliacionFiscal = (): ServicioReconciliacionFiscal | null => (globalThis as Global)[CLAVE] ?? null;
