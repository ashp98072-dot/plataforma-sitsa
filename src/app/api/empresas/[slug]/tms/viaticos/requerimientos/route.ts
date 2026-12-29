import { protegerSaturacion } from "@/lib/saturacion-http";
import { reqViaticosGet, reqViaticosGuardar } from "@/lib/tms/viaticos-requerimientos-api";
async function GET_b10(_:Request,{params}:{params:Promise<{slug:string}>}){return reqViaticosGet((await params).slug);}
async function POST_b10(req:Request,{params}:{params:Promise<{slug:string}>}){return reqViaticosGuardar(req,(await params).slug);}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
