import { protegerSaturacion } from "@/lib/saturacion-http";
import { centrosHttp } from "@/lib/contabilidad/centros-costo/http";
type Ctx = { params: Promise<{ slug: string; ruta: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const { slug, ruta } = await ctx.params; return centrosHttp(req, slug, ruta); };
export const GET = protegerSaturacion(h);
export const POST = protegerSaturacion(h);
export const PUT = protegerSaturacion(h);
