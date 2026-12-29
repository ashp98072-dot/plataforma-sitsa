import { protegerSaturacion } from "@/lib/saturacion-http";
import { reqViaticosTransicion } from "@/lib/tms/viaticos-requerimientos-api";
async function POST_b10(req:Request,{params}:{params:Promise<{slug:string;id:string}>}){const p=await params;return reqViaticosTransicion(req,p.slug,p.id);}

export const POST = protegerSaturacion(POST_b10);
