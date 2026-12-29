import { protegerSaturacion } from "@/lib/saturacion-http";
import {preparacionHttp} from '@/lib/contabilidad/regularizacion-control-http';
async function GET_b10(req:Request,{params}:{params:Promise<{slug:string;id:string}>}){const {slug,id}=await params;return preparacionHttp(req,slug,id);}
async function POST_b10(req:Request,{params}:{params:Promise<{slug:string;id:string}>}){const {slug,id}=await params;return preparacionHttp(req,slug,id,true);}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
