import { protegerSaturacion } from "@/lib/saturacion-http";
import {registrarOrigenCompraLabHttp} from '@/lib/contabilidad/cxp/origen-compra-http';
type Ctx={params:Promise<{slug:string;requerimiento:string;linea:string}>};
async function POST_b10(req:Request,ctx:Ctx){const p=await ctx.params;return registrarOrigenCompraLabHttp(req,p.slug,p.requerimiento,p.linea);}

export const POST = protegerSaturacion(POST_b10);
