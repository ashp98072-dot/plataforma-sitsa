import { protegerSaturacion } from "@/lib/saturacion-http";
﻿import { unidadCanonicaHttp } from "@/lib/flota/unidad-canonica-http";
export const runtime="nodejs";
async function GET_b10(req:Request,ctx:{params:Promise<{slug:string}>}){return unidadCanonicaHttp(req,(await ctx.params).slug);}

export const GET = protegerSaturacion(GET_b10);
