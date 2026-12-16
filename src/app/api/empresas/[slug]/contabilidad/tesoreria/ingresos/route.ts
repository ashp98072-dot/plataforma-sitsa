import { listarIngresosHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return listarIngresosHttp(req, p.slug); }
