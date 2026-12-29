import { protegerSaturacion } from "@/lib/saturacion-http";
import { formatosChequeHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; ruta?: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const p = await ctx.params; return formatosChequeHttp(req, p.slug, p.ruta ?? []); };
export const GET = protegerSaturacion(h);
export const POST = protegerSaturacion(h);
