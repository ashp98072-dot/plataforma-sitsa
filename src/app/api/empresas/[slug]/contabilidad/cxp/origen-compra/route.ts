import { listarOrigenesCompraHttp } from "@/lib/contabilidad/cxp/origen-compra-http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { return listarOrigenesCompraHttp(req, (await ctx.params).slug); }
