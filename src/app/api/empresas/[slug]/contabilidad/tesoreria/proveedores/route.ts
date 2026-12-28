import { proveedoresDesembolsoHttp } from "@/lib/tesoreria/http";
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) { return proveedoresDesembolsoHttp(req, (await ctx.params).slug); }
