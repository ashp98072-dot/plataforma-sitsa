import { protegerSaturacion } from "@/lib/saturacion-http";
import { handlePriceSmart } from "@/lib/integrations/pricesmart/runtime";

// PRICESMART API-11 — candidato POST /orders/{externalOrderId}/cancellation-requests (método y ruta definitivos: D09 PENDIENTE).
export const dynamic = "force-dynamic";
const POST_b10 = (request: Request) => handlePriceSmart(request);
const GET_b10 = (request: Request) => handlePriceSmart(request);

export const POST = protegerSaturacion(POST_b10);
export const GET = protegerSaturacion(GET_b10);
