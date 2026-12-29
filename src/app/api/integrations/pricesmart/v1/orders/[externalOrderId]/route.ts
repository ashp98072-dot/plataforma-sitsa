import { protegerSaturacion } from "@/lib/saturacion-http";
import { handlePriceSmart } from "@/lib/integrations/pricesmart/runtime";

// PRICESMART API-11 — candidato GET /orders/{externalOrderId}. El identificador se valida en el transporte.
export const dynamic = "force-dynamic";
const GET_b10 = (request: Request) => handlePriceSmart(request);
const POST_b10 = (request: Request) => handlePriceSmart(request);

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
