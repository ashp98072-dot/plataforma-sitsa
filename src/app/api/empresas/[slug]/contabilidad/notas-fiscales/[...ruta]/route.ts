import { protegerSaturacion } from "@/lib/saturacion-http";
import { notasFiscalesHttp } from "@/lib/facturacion/http-notas";
type Ctx = { params: Promise<{ slug: string; ruta: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const { slug, ruta } = await ctx.params; return notasFiscalesHttp(req, slug, ruta); };
export const GET = protegerSaturacion(h);
export const POST = protegerSaturacion(h);
