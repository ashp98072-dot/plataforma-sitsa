import { guardarTipotrHttp, listarTipotrHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return listarTipotrHttp(req, p.slug); }
export async function PUT(req: Request, ctx: Ctx) { const p = await ctx.params; return guardarTipotrHttp(req, p.slug); }
