import { protegerSaturacion } from "@/lib/saturacion-http";
import { crearDesembolsoHttp, listarDesembolsosHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return listarDesembolsosHttp(req, p.slug); }
async function POST_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return crearDesembolsoHttp(req, p.slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
