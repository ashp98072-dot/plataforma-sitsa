import { crearDesembolsoHttp, listarDesembolsosHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return listarDesembolsosHttp(req, p.slug); }
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return crearDesembolsoHttp(req, p.slug); }
