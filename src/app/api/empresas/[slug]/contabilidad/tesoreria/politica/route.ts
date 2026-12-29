import { protegerSaturacion } from "@/lib/saturacion-http";
import { obtenerPoliticaHttp, guardarPoliticaHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return obtenerPoliticaHttp(req, (await ctx.params).slug); }
async function PUT_b10(req: Request, ctx: Ctx) { return guardarPoliticaHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const PUT = protegerSaturacion(PUT_b10);
