import { protegerSaturacion } from "@/lib/saturacion-http";
import {regularizacionGet} from '@/lib/contabilidad/regularizacion-http';
async function GET_b10(req:Request,{params}:{params:Promise<{slug:string;id:string}>}){const {slug,id}=await params;return regularizacionGet(req,slug,id,true);}

export const GET = protegerSaturacion(GET_b10);
