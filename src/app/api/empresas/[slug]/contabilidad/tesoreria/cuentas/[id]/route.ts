import { protegerSaturacion } from "@/lib/saturacion-http";
import { actualizarCuentaHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function PATCH_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return actualizarCuentaHttp(req, p.slug, p.id); }

export const PATCH = protegerSaturacion(PATCH_b10);
