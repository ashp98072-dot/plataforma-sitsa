import { listarEventosHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { return listarEventosHttp(req, (await ctx.params).slug); }
