import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarEventosHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return listarEventosHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
