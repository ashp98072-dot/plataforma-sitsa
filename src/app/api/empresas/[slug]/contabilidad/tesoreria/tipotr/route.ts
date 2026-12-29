import { protegerSaturacion } from "@/lib/saturacion-http";
import { guardarTipotrHttp, listarTipotrHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return listarTipotrHttp(req, p.slug); }
async function PUT_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return guardarTipotrHttp(req, p.slug); }

export const GET = protegerSaturacion(GET_b10);
export const PUT = protegerSaturacion(PUT_b10);
