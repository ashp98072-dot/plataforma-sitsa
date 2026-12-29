import { protegerSaturacion } from "@/lib/saturacion-http";
import { requerimientoGet, requerimientoGuardar } from "@/lib/compras/requerimiento-api";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return requerimientoGet(req, (await ctx.params).slug); }
async function POST_b10(req: Request, ctx: Ctx) { return requerimientoGuardar(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
