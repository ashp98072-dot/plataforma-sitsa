import { protegerSaturacion } from "@/lib/saturacion-http";
import { cb2Http } from "@/lib/flota/cb2/http";
export const runtime = "nodejs";
async function GET_b10(req: Request, ctx: {
    params: Promise<{
        slug: string;
        id: string;
    }>;
}) {
    const p = await ctx.params;
    return cb2Http(req, p.slug, "archivo", p.id);
}

export const GET = protegerSaturacion(GET_b10);
