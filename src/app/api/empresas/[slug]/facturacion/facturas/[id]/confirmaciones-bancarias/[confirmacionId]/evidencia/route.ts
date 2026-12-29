import { protegerSaturacion } from "@/lib/saturacion-http";
import { confirmacionEvidencia } from "@/lib/facturacion/confirmaciones-bancarias-api";
type Ctx = { params: Promise<{ slug:string; id:string; confirmacionId:string }> };
async function GET_b10(req:Request,ctx:Ctx) { return confirmacionEvidencia(await ctx.params); }
export const runtime = "nodejs";

export const GET = protegerSaturacion(GET_b10);
