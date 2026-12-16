import { listarReimpresionesHttp, reimprimirComprobanteHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return listarReimpresionesHttp(req, p.slug, p.id); }
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return reimprimirComprobanteHttp(req, p.slug, p.id); }
