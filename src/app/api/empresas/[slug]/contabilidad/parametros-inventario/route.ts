import { inventarioParametrosGet } from "@/lib/contabilidad/parametros-http";
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) { return inventarioParametrosGet(req, (await ctx.params).slug); }
