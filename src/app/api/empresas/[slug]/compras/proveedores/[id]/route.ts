import { protegerSaturacion } from "@/lib/saturacion-http";
import { proveedorGet, proveedorGuardar } from "@/lib/compras/proveedor-api";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return proveedorGet(req, slug, id); }
async function PATCH_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return proveedorGuardar(req, slug, id); }

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
