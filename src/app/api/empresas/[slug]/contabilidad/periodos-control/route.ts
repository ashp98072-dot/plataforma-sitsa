import { protegerSaturacion } from "@/lib/saturacion-http";
import {controlPeriodosHttp} from '@/lib/contabilidad/periodos-http';
type Ctx={params:Promise<{slug:string}>};
async function GET_b10(req:Request,ctx:Ctx){return controlPeriodosHttp(req,(await ctx.params).slug);}
async function POST_b10(req:Request,ctx:Ctx){return controlPeriodosHttp(req,(await ctx.params).slug,true);}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
