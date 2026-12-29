import { protegerSaturacion } from "@/lib/saturacion-http";
import { comprobanteIngresoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return comprobanteIngresoHttp(req, p.slug, p.id); }

export const GET = protegerSaturacion(GET_b10);
