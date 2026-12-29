import { protegerSaturacion } from "@/lib/saturacion-http";
import { facturaVerificarGet } from "@/lib/compras/requerimiento-api";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return facturaVerificarGet(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
