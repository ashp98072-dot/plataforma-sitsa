import { protegerSaturacion } from "@/lib/saturacion-http";
import { estacionGuardar, estacionesGet } from "@/lib/flota/combustible-estaciones-http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return estacionesGet(req, (await ctx.params).slug); }
async function POST_b10(req: Request, ctx: Ctx) { return estacionGuardar(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
