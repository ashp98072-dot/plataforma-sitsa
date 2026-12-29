import { protegerSaturacion } from "@/lib/saturacion-http";
import { proveedorGet, proveedorGuardar } from "@/lib/compras/proveedor-api";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { return proveedorGet(req, (await ctx.params).slug); }
async function POST_b10(req: Request, ctx: Ctx) { return proveedorGuardar(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
