import { protegerSaturacion } from "@/lib/saturacion-http";
import { requerimientoRrhhCatalogosGet } from "@/lib/rrhh/requerimiento-api";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(_req: Request, ctx: Ctx) { return requerimientoRrhhCatalogosGet((await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
