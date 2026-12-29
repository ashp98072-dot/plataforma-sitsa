import { protegerSaturacion } from "@/lib/saturacion-http";
import { reqViaticosGet, reqViaticosGuardar } from "@/lib/tms/viaticos-requerimientos-api";
async function GET_b10(_:Request,{params}:{params:Promise<{slug:string;id:string}>}){const p=await params;return reqViaticosGet(p.slug,p.id);}
async function PATCH_b10(req:Request,{params}:{params:Promise<{slug:string;id:string}>}){const p=await params;return reqViaticosGuardar(req,p.slug,p.id);}

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
