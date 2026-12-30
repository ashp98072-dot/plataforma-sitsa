import { accesosGet } from "@/lib/contabilidad/parametros-http";
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) { return accesosGet(req, (await ctx.params).slug); }
