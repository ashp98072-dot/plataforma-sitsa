import { protegerSaturacion } from "@/lib/saturacion-http";
import { comprasCatalogosGet } from "@/lib/compras/requerimiento-api";
async function GET_b10(_req: Request, ctx: { params: Promise<{ slug: string }> }) { return comprasCatalogosGet((await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
