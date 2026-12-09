// PRICESMART API-11/12 — punto de entrada de las rutas HTTP. Cerrado por defecto: sin una composición instalada, TODA solicitud recibe 503 DISABLED.
// Este archivo no lee variables de entorno, no abre conexiones y no contiene ningún verificador criptográfico (D02 PENDIENTE). Una composición administrativa (pool sandbox
// verificado + EvidencePort/EvidenceVerifier ratificados + puertos de seguridad) la instala con `installPriceSmartHandler`. Solo en un laboratorio local aislado, la bandera
// explícita del laboratorio activa la instalación perezosa registrada por `lab-registration.ts` (ver `lab-demo/autoinstall.ts` para las condiciones).
import { rolProceso } from '@/lib/proceso-rol';
import { installPriceSmartHandler, isPriceSmartHandlerInstalled, state, type PriceSmartHandler } from './runtime-state';
export { installPriceSmartHandler, isPriceSmartHandlerInstalled };
export type { PriceSmartHandler };

function disabled(): Response {
  const correlationId = crypto.randomUUID();
  return new Response(JSON.stringify({ code: 'DISABLED', correlationId }), { status: 503, headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, private', Pragma: 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Correlation-Id': correlationId } });
}
function notFound(): Response {
  return new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' } });
}
export async function handlePriceSmart(request: Request): Promise<Response> {
  // CIERRE-02B: el proceso de OPERACIONES (o uno con rol inválido) jamás atiende la API M2M ni instala composición alguna, aunque la ruta llegue hasta aquí.
  if (rolProceso() !== 'GENERAL') return notFound();
  if (!state.handler) {
    // Una sola instalación, compartida por solicitudes simultáneas (si no, la segunda vería «sin manejador» y recibiría 503 durante el arranque).
    // CIERRE-03 E6: la instalación de laboratorio llega por un gancho REGISTRADO al arrancar (lab-registration → lab-demo/lab-entry); sin gancho no hay nada que instalar (503 DISABLED).
    if (state.hooks) { state.lab ??= state.hooks.install().catch(() => false); await state.lab; }
  }
  const handler = state.handler;
  if (!handler) return disabled();
  try { return await handler(request); } catch { return disabled(); }
}
