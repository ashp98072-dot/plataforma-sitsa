import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarIngresosHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return listarIngresosHttp(req, p.slug); }

export const GET = protegerSaturacion(GET_b10);
