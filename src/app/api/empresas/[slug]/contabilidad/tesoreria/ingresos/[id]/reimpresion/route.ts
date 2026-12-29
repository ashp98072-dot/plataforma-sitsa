import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarReimpresionesIngresoHttp, reimprimirComprobanteIngresoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return listarReimpresionesIngresoHttp(req, p.slug, p.id); }
async function POST_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return reimprimirComprobanteIngresoHttp(req, p.slug, p.id); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
