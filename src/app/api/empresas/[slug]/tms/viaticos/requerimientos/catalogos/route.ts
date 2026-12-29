import { protegerSaturacion } from "@/lib/saturacion-http";
import { reqViaticosCatalogos } from "@/lib/tms/viaticos-requerimientos-api";
async function GET_b10(_:Request,{params}:{params:Promise<{slug:string}>}){return reqViaticosCatalogos((await params).slug);}

export const GET = protegerSaturacion(GET_b10);
