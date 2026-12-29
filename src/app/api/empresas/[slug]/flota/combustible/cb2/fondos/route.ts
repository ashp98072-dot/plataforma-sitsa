import { protegerSaturacion } from "@/lib/saturacion-http";
import { cb2Http } from "@/lib/flota/cb2/http";
export const runtime="nodejs";
async function GET_b10(req:Request,ctx:{params:Promise<{slug:string}>}) {return cb2Http(req,(await ctx.params).slug,"fondos");}
async function POST_b10(req:Request,ctx:{params:Promise<{slug:string}>}) {return cb2Http(req,(await ctx.params).slug,"vincular-fondo");}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
