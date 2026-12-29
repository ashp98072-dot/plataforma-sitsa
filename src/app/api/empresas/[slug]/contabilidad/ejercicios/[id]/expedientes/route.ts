import { protegerSaturacion } from "@/lib/saturacion-http";
import {expedienteHttp} from '@/lib/contabilidad/expediente-http';
type Contexto={params:Promise<{slug:string;id:string}>};
async function GET_b10(req:Request,{params}:Contexto){const {slug,id}=await params;return expedienteHttp(req,slug,id);}
async function POST_b10(req:Request,{params}:Contexto){const {slug,id}=await params;return expedienteHttp(req,slug,id,true);}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
