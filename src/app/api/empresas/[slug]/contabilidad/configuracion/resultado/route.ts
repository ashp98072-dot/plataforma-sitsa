import { protegerSaturacion } from "@/lib/saturacion-http";
import {cuentaResultadoHttp} from '@/lib/contabilidad/cuenta-resultado-http';
type Contexto={params:Promise<{slug:string}>};
async function GET_b10(req:Request,{params}:Contexto){return cuentaResultadoHttp(req,(await params).slug);}
async function PUT_b10(req:Request,{params}:Contexto){return cuentaResultadoHttp(req,(await params).slug,true);}

export const GET = protegerSaturacion(GET_b10);
export const PUT = protegerSaturacion(PUT_b10);
