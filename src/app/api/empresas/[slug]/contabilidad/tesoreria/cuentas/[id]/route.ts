import { actualizarCuentaHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function PATCH(req: Request, ctx: Ctx) { const p = await ctx.params; return actualizarCuentaHttp(req, p.slug, p.id); }
