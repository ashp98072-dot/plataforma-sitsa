import { migracionNeutraHttp } from "@/lib/contabilidad/migracion/http-neutro";
type Ctx = { params: Promise<{ slug: string; ruta: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const { slug, ruta } = await ctx.params; return migracionNeutraHttp(req, slug, ruta); };
export { h as GET, h as POST };
