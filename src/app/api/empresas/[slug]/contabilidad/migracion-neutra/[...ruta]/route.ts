import { protegerSaturacion } from "@/lib/saturacion-http";
import { migracionNeutraHttp } from "@/lib/contabilidad/migracion/http-neutro";
type Ctx = { params: Promise<{ slug: string; ruta: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const { slug, ruta } = await ctx.params; return migracionNeutraHttp(req, slug, ruta); };
export const GET = protegerSaturacion(h);
export const POST = protegerSaturacion(h);
