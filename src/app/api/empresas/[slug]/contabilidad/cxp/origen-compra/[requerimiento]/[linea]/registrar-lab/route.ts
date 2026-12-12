import {registrarOrigenCompraLabHttp} from '@/lib/contabilidad/cxp/origen-compra-http';
type Ctx={params:Promise<{slug:string;requerimiento:string;linea:string}>};
export async function POST(req:Request,ctx:Ctx){const p=await ctx.params;return registrarOrigenCompraLabHttp(req,p.slug,p.requerimiento,p.linea);}
