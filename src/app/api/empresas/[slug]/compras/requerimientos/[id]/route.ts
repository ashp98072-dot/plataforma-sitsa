import { protegerSaturacion } from "@/lib/saturacion-http";
import { requerimientoGet, requerimientoGuardar } from "@/lib/compras/requerimiento-api";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return requerimientoGet(req, slug, id); }
async function PATCH_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return requerimientoGuardar(req, slug, id); }

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
