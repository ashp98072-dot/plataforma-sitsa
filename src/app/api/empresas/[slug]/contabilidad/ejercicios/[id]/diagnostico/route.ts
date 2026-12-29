import { protegerSaturacion } from "@/lib/saturacion-http";
import {diagnosticoCierreGet} from '@/lib/contabilidad/cierre-diagnostico-http';
async function GET_b10(req:Request,{params}:{params:Promise<{slug:string;id:string}>}){const {slug,id}=await params;return diagnosticoCierreGet(req,slug,id);}

export const GET = protegerSaturacion(GET_b10);
