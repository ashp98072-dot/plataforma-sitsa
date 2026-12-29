import { protegerSaturacion } from "@/lib/saturacion-http";
import { confirmacionAnular } from "@/lib/facturacion/confirmaciones-bancarias-api";
type Ctx = { params: Promise<{ slug:string; id:string; confirmacionId:string }> };
async function POST_b10(req:Request,ctx:Ctx) { return confirmacionAnular(req,await ctx.params); }
export const runtime = "nodejs";

export const POST = protegerSaturacion(POST_b10);
