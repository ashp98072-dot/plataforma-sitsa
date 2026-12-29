import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarOrigenesCompraHttp } from "@/lib/contabilidad/cxp/origen-compra-http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return listarOrigenesCompraHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
