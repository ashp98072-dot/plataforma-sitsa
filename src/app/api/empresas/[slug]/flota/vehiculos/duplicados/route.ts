import { protegerSaturacion } from "@/lib/saturacion-http";
import { duplicadosHttp } from "@/lib/flota/vehiculos-duplicados-http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return duplicadosHttp(req, (await ctx.params).slug); }
async function POST_b10(req: Request, ctx: Ctx) { return duplicadosHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
