import { protegerSaturacion } from "@/lib/saturacion-http";
import { cb2Http } from "@/lib/flota/cb2/http";
async function GET_b10(req:Request,{params}:{params:Promise<{slug:string;id:string}>}){const p=await params;return cb2Http(req,p.slug,"pilotos-nombres",p.id);}

export const GET = protegerSaturacion(GET_b10);
