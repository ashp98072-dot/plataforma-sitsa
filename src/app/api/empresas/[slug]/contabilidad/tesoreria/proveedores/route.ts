import { protegerSaturacion } from "@/lib/saturacion-http";
import { proveedoresDesembolsoHttp } from "@/lib/tesoreria/http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return proveedoresDesembolsoHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
