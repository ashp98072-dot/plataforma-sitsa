import { protegerSaturacion } from "@/lib/saturacion-http";
import { identidadFisicaHttp } from "@/lib/flota/identidad-fisica-http";
type Contexto={params:Promise<{slug:string}>};
async function handle(req:Request,ctx:Contexto){return identidadFisicaHttp(req,(await ctx.params).slug);}
const GET_b10 =handle;
const POST_b10 =handle;
const PATCH_b10 =handle;

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
