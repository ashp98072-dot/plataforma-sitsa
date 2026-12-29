import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarCobrosAplicadosHttp, registrarCobroAplicadoHttp } from "@/lib/contabilidad/cxc/cobros-http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return listarCobrosAplicadosHttp(req, (await ctx.params).slug); }
async function POST_b10(req: Request, ctx: Ctx) { return registrarCobroAplicadoHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
