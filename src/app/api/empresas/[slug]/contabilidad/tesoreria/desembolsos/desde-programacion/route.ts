import { desembolsoDesdeProgramacionHttp } from "@/lib/tesoreria/http";
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) { return desembolsoDesdeProgramacionHttp(req, (await ctx.params).slug); }
