import { protegerSaturacion } from "@/lib/saturacion-http";
import { confirmacionesGet, confirmacionesPost } from "@/lib/facturacion/confirmaciones-bancarias-api";
type Ctx = { params: Promise<{ slug:string; id:string }> };
async function GET_b10(_req:Request,ctx:Ctx) { return confirmacionesGet(await ctx.params); }
async function POST_b10(req:Request,ctx:Ctx) { return confirmacionesPost(req,await ctx.params); }
export const runtime = "nodejs";

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
