import { listarReimpresionesIngresoHttp, reimprimirComprobanteIngresoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return listarReimpresionesIngresoHttp(req, p.slug, p.id); }
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return reimprimirComprobanteIngresoHttp(req, p.slug, p.id); }
