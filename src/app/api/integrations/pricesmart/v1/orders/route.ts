import { protegerSaturacion } from "@/lib/saturacion-http";
import { handlePriceSmart } from "@/lib/integrations/pricesmart/runtime";

// PRICESMART API-11 — candidato POST /orders (D01/D09/D12 pendientes). Autenticación y todo el contrato viven en el transporte aislado; esta ruta solo delega.
export const dynamic = "force-dynamic";
const POST_b10 = (request: Request) => handlePriceSmart(request);
const GET_b10 = (request: Request) => handlePriceSmart(request);

export const POST = protegerSaturacion(POST_b10);
export const GET = protegerSaturacion(GET_b10);
