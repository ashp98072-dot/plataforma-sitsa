import { protegerSaturacion } from "@/lib/saturacion-http";
import { proveedorRrhhGet, proveedorRrhhGuardar } from "@/lib/rrhh/proveedor-api";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return proveedorRrhhGet(req, slug, id); }
async function PATCH_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return proveedorRrhhGuardar(req, slug, id); }

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
