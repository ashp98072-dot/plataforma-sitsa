import { protegerSaturacion } from "@/lib/saturacion-http";
﻿import { cb2Http } from "@/lib/flota/cb2/http";
export const runtime = "nodejs";
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return cb2Http(req, (await ctx.params).slug, "identificacion-confirmar"); }

export const POST = protegerSaturacion(POST_b10);
