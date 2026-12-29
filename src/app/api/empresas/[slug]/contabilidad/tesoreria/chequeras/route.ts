import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarChequerasHttp, crearChequeraHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return listarChequerasHttp(req, (await ctx.params).slug); }
async function POST_b10(req: Request, ctx: Ctx) { return crearChequeraHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
