import { protegerSaturacion } from "@/lib/saturacion-http";
import { pilotosEquivalenciasHttp } from "@/lib/flota/cb2/pilotos-equivalencias-http";
export const runtime = "nodejs";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return pilotosEquivalenciasHttp(req, (await ctx.params).slug); }
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return pilotosEquivalenciasHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
