import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarC2cHttp, recalcularC2cHttp } from "@/lib/flota/combustible-c2c-http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return listarC2cHttp(req, slug, id); }
async function POST_b10(_req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return recalcularC2cHttp(slug, id); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
