import { protegerSaturacion } from "@/lib/saturacion-http";
import { guardarConfigFiscalHttp, obtenerConfigFiscalHttp } from "@/lib/contabilidad/cxp/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return obtenerConfigFiscalHttp(req, slug, id); }
async function PUT_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return guardarConfigFiscalHttp(req, slug, id); }

export const GET = protegerSaturacion(GET_b10);
export const PUT = protegerSaturacion(PUT_b10);
